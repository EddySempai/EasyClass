package com.camaratvaula.phone

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.util.Base64
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

class LocalClassroomServer(
    private val context: Context,
    private val preferredPort: Int = 8765,
    private val discoveryPort: Int = 8766,
) {
    private val running = AtomicBoolean(false)
    private val executor = Executors.newCachedThreadPool()
    private var serverSocket: ServerSocket? = null
    private var udpThread: Thread? = null
    private var acceptThread: Thread? = null
    private var nsdManager: NsdManager? = null
    private var nsdListener: NsdManager.RegistrationListener? = null
    private val viewerSeq = AtomicInteger(0)

    @Volatile
    var actualPort: Int = preferredPort
        private set

    @Volatile
    var activeRoom: String = "mama"

    private val rooms = ConcurrentHashMap<String, RoomData>()

    private class RoomData(val id: String) {
        @Volatile
        var broadcaster: WsClient? = null
        val viewers = ConcurrentHashMap<String, WsClient>()
        var state: JSONObject = defaultState()
        val strokes = CopyOnWriteArrayList<JSONObject>()
        @Volatile
        var lastFrame: ByteArray? = null

        companion object {
            fun defaultState(): JSONObject = JSONObject().apply {
                put("rotation", 0)
                put("mirror", false)
                put("fitMode", "cover")
                put("zoom", 1.0)
                put("digitalZoom", 1.0)
                put("panX", 0.0)
                put("panY", 0.0)
                put("frozen", false)
                put("blank", false)
                put("filter", "normal")
                put("streamMode", "auto")
                put("tvAspect", 16.0 / 9.0)
            }
        }
    }

    private class WsClient(
        val socket: Socket,
        val output: OutputStream,
        val role: String,
        val roomId: String,
        val viewerId: String?,
    ) {
        val writeLock = Any()
        @Volatile
        var closed = false

        fun sendText(text: String) {
            sendFrame(0x01, text.toByteArray(Charsets.UTF_8))
        }

        fun sendJson(obj: JSONObject) {
            sendText(obj.toString())
        }

        fun sendBinary(bytes: ByteArray) {
            sendFrame(0x02, bytes)
        }

        fun closeWithCode(code: Int, reason: String) {
            if (closed) return
            closed = true
            try {
                val reasonBytes = reason.toByteArray(Charsets.UTF_8)
                val payload = ByteArray(2 + reasonBytes.size)
                payload[0] = ((code shr 8) and 0xFF).toByte()
                payload[1] = (code and 0xFF).toByte()
                System.arraycopy(reasonBytes, 0, payload, 2, reasonBytes.size)
                sendFrame(0x08, payload)
            } catch (_: Exception) {}
            try {
                socket.close()
            } catch (_: Exception) {}
        }

        private fun sendFrame(opcode: Int, payload: ByteArray) {
            if (closed && opcode != 0x08) return
            synchronized(writeLock) {
                try {
                    val out = output
                    out.write(0x80 or (opcode and 0x0F))
                    val len = payload.size
                    when {
                        len < 126 -> out.write(len)
                        len <= 65535 -> {
                            out.write(126)
                            out.write((len shr 8) and 0xFF)
                            out.write(len and 0xFF)
                        }
                        else -> {
                            out.write(127)
                            val bb = ByteBuffer.allocate(8).putLong(len.toLong()).array()
                            out.write(bb)
                        }
                    }
                    out.write(payload)
                    out.flush()
                } catch (_: IOException) {
                    closed = true
                    try {
                        socket.close()
                    } catch (_: Exception) {}
                }
            }
        }
    }

    @Synchronized
    fun start(room: String): Int {
        activeRoom = normalizeRoom(room)
        if (running.get()) return actualPort

        val ss = try {
            ServerSocket(preferredPort)
        } catch (_: IOException) {
            ServerSocket(0)
        }
        serverSocket = ss
        actualPort = ss.localPort
        running.set(true)

        acceptThread = Thread({
            while (running.get() && !ss.isClosed) {
                try {
                    val client = ss.accept()
                    executor.execute { handleConnection(client) }
                } catch (_: IOException) {
                    if (!running.get()) break
                }
            }
        }, "LocalHttpAccept").apply { start() }

        startUdpDiscoveryBeacon()
        registerNsdService()
        return actualPort
    }

    @Synchronized
    fun stop() {
        if (!running.getAndSet(false)) return
        unregisterNsdService()
        udpThread?.interrupt()
        udpThread = null

        for (room in rooms.values) {
            room.broadcaster?.closeWithCode(4002, "Server stopped")
            for (v in room.viewers.values) {
                v.closeWithCode(4002, "Server stopped")
            }
        }
        rooms.clear()

        try {
            serverSocket?.close()
        } catch (_: Exception) {}
        serverSocket = null
        acceptThread = null
    }

    fun getPrimaryLocalIp(): String {
        val list = getLocalInterfaces()
        return list.firstOrNull()?.first ?: "127.0.0.1"
    }

    private fun getLocalInterfaces(): List<Triple<String, String, InetAddress?>> {
        val found = mutableListOf<Triple<String, String, InetAddress?>>()
        try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return emptyList()
            while (interfaces.hasMoreElements()) {
                val nif = interfaces.nextElement()
                if (!nif.isUp || nif.isLoopback) continue
                for (ia in nif.interfaceAddresses) {
                    val addr = ia.address
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (!ip.startsWith("169.254.")) {
                            found.add(Triple(ip, nif.name ?: "wifi", ia.broadcast))
                        }
                    }
                }
            }
        } catch (_: Exception) {}

        return found.sortedByDescending { (ip, name, _) ->
            var score = 0
            if (name.contains("wlan", true) || name.contains("ap", true) || name.contains("swlan", true)) score += 50
            if (ip.startsWith("192.168.")) score += 30
            else if (ip.startsWith("10.")) score += 20
            score
        }
    }

    private fun startUdpDiscoveryBeacon() {
        udpThread = Thread({
            var sock: DatagramSocket? = null
            try {
                sock = DatagramSocket().apply { broadcast = true }
                while (running.get()) {
                    val primaryIp = getPrimaryLocalIp()
                    if (primaryIp != "127.0.0.1") {
                        val payload = JSONObject().apply {
                            put("app", "camara-tv-aula")
                            put("ip", primaryIp)
                            put("port", actualPort)
                            put("room", activeRoom)
                        }.toString().toByteArray(Charsets.UTF_8)

                        val targets = mutableSetOf<InetAddress>()
                        try {
                            targets.add(InetAddress.getByName("255.255.255.255"))
                        } catch (_: Exception) {}
                        for ((_, _, bcast) in getLocalInterfaces()) {
                            if (bcast != null) targets.add(bcast)
                        }
                        for (target in targets) {
                            try {
                                sock.send(DatagramPacket(payload, payload.size, target, discoveryPort))
                            } catch (_: Exception) {}
                        }
                    }
                    Thread.sleep(1200)
                }
            } catch (_: InterruptedException) {
                // normal shutdown
            } catch (_: Exception) {
            } finally {
                try {
                    sock?.close()
                } catch (_: Exception) {}
            }
        }, "LocalUdpBeacon").apply { start() }
    }

    private fun registerNsdService() {
        try {
            val mgr = context.getSystemService(Context.NSD_SERVICE) as? NsdManager ?: return
            nsdManager = mgr
            val info = NsdServiceInfo().apply {
                serviceName = "EasyClassCamara"
                serviceType = "_easyclass._tcp."
                port = actualPort
            }
            val listener = object : NsdManager.RegistrationListener {
                override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {}
                override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
                override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {}
                override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
            }
            nsdListener = listener
            mgr.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (_: Exception) {}
    }

    private fun unregisterNsdService() {
        try {
            val mgr = nsdManager
            val listener = nsdListener
            if (mgr != null && listener != null) {
                mgr.unregisterService(listener)
            }
        } catch (_: Exception) {}
        nsdListener = null
    }

    private fun handleConnection(socket: Socket) {
        try {
            socket.tcpNoDelay = true
            val input = BufferedInputStream(socket.getInputStream())
            val output = socket.getOutputStream()

            val headerLines = readHttpHeaders(input) ?: run {
                socket.close()
                return
            }
            if (headerLines.isEmpty()) {
                socket.close()
                return
            }

            val requestLineParts = headerLines[0].split(" ")
            if (requestLineParts.size < 2) {
                socket.close()
                return
            }
            val method = requestLineParts[0].uppercase()
            val rawTarget = requestLineParts[1]
            val qIdx = rawTarget.indexOf('?')
            val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val queryString = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""
            val query = parseQuery(queryString)

            val headers = HashMap<String, String>()
            for (i in 1 until headerLines.size) {
                val colon = headerLines[i].indexOf(':')
                if (colon > 0) {
                    val k = headerLines[i].substring(0, colon).trim().lowercase()
                    val v = headerLines[i].substring(colon + 1).trim()
                    headers[k] = v
                }
            }

            if (path == "/ws" && headers["upgrade"]?.equals("websocket", ignoreCase = true) == true) {
                val key = headers["sec-websocket-key"]
                if (key.isNullOrBlank()) {
                    socket.close()
                    return
                }
                handleWebSocket(socket, input, output, key, query)
                return
            }

            handleHttpRequest(method, path, query, output)
            socket.close()
        } catch (_: Exception) {
            try {
                socket.close()
            } catch (_: Exception) {}
        }
    }

    private fun handleHttpRequest(
        method: String,
        path: String,
        query: Map<String, String>,
        output: OutputStream,
    ) {
        if (path == "/healthz") {
            val body = """{"ok":true,"mode":"offline-phone"}""".toByteArray(Charsets.UTF_8)
            writeHttpResponse(output, 200, "application/json; charset=utf-8", body)
            return
        }

        if (path == "/api/info") {
            val primaryIp = getPrimaryLocalIp()
            val ifaces = JSONArray()
            for ((ip, name, _) in getLocalInterfaces()) {
                ifaces.put(JSONObject().apply {
                    put("name", name)
                    put("address", ip)
                    put("virtual", false)
                })
            }
            val roomSummaries = JSONArray()
            for (r in rooms.values) {
                val hasB = r.broadcaster != null && !(r.broadcaster!!.closed)
                if (!hasB && r.viewers.isEmpty()) continue
                roomSummaries.put(JSONObject().apply {
                    put("id", r.id)
                    put("hasBroadcaster", hasB)
                    put("viewerCount", r.viewers.size)
                })
            }
            val info = JSONObject().apply {
                put("mode", "local")
                put("httpPort", actualPort)
                put("httpsPort", JSONObject.NULL)
                put("primaryIp", primaryIp)
                put("interfaces", ifaces)
                put("urls", JSONObject().apply {
                    put("cam", "http://127.0.0.1:$actualPort/cam?auto=1")
                    put("camSimple", "http://127.0.0.1:$actualPort/cam?auto=1&facil=1")
                    put("tv", "http://$primaryIp:$actualPort/tv")
                    put("panel", "http://$primaryIp:$actualPort/panel")
                    put("cert", JSONObject.NULL)
                })
                put("rooms", roomSummaries)
            }
            writeHttpResponse(output, 200, "application/json; charset=utf-8", info.toString().toByteArray(Charsets.UTF_8))
            return
        }

        if (path == "/api/rooms/close" && method == "POST") {
            val targetRoom = query["room"] ?: activeRoom
            val closed = closeRoom(targetRoom)
            val resp = JSONObject().apply {
                put("ok", true)
                put("closed", closed)
                put("rooms", JSONArray())
            }
            writeHttpResponse(output, 200, "application/json; charset=utf-8", resp.toString().toByteArray(Charsets.UTF_8))
            return
        }

        if (path == "/api/qr") {
            val text = query["text"] ?: "http://${getPrimaryLocalIp()}:$actualPort/tv?room=$activeRoom"
            val svg = generateQrSvg(text)
            writeHttpResponse(output, 200, "image/svg+xml; charset=utf-8", svg.toByteArray(Charsets.UTF_8))
            return
        }

        val assetPath = when (path) {
            "/", "/panel", "/panel/" -> "panel/index.html"
            "/cam", "/cam/" -> "cam/index.html"
            "/tv", "/tv/" -> "tv/index.html"
            else -> path.trimStart('/')
        }

        if (assetPath.contains("..")) {
            writeHttpResponse(output, 403, "text/plain; charset=utf-8", "Prohibido".toByteArray(Charsets.UTF_8))
            return
        }

        val bytes = try {
            context.assets.open(assetPath).use { it.readBytes() }
        } catch (_: Exception) {
            null
        }

        if (bytes == null) {
            writeHttpResponse(output, 404, "text/plain; charset=utf-8", "No encontrado".toByteArray(Charsets.UTF_8))
            return
        }

        val mime = guessMime(assetPath)
        val extra = if (assetPath == "sw.js") "Service-Worker-Allowed: /\r\n" else ""
        writeHttpResponse(output, 200, mime, bytes, extra)
    }

    private fun handleWebSocket(
        socket: Socket,
        input: InputStream,
        output: OutputStream,
        secKey: String,
        query: Map<String, String>,
    ) {
        val acceptHash = MessageDigest.getInstance("SHA-1")
            .digest((secKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(Charsets.UTF_8))
        val accept = Base64.encodeToString(acceptHash, Base64.NO_WRAP)

        val handshake = (
            "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: $accept\r\n\r\n"
            ).toByteArray(Charsets.UTF_8)
        output.write(handshake)
        output.flush()

        val role = if (query["role"] == "broadcaster") "broadcaster" else "viewer"
        val roomId = normalizeRoom(query["room"] ?: activeRoom)
        val room = rooms.getOrPut(roomId) { RoomData(roomId) }
        val viewerId = if (role == "viewer") "tv-${viewerSeq.incrementAndGet()}" else null
        val client = WsClient(socket, output, role, roomId, viewerId)

        if (role == "broadcaster") {
            val prev = room.broadcaster
            if (prev != null && prev !== client && !prev.closed) {
                prev.sendJson(JSONObject().put("type", "replaced"))
                prev.closeWithCode(4001, "Replaced by newer broadcaster")
            }
            room.broadcaster = client
            room.lastFrame = null

            val viewerIds = JSONArray()
            for (vid in room.viewers.keys) viewerIds.put(vid)

            client.sendJson(JSONObject().apply {
                put("type", "welcome")
                put("role", "broadcaster")
                put("room", room.id)
                put("state", room.state)
                put("viewerCount", room.viewers.size)
                put("viewers", viewerIds)
            })

            val strokesArr = JSONArray().apply { room.strokes.forEach { put(it) } }
            for (v in room.viewers.values) {
                v.sendJson(JSONObject().apply {
                    put("type", "broadcaster-online")
                    put("state", room.state)
                    put("strokes", strokesArr)
                })
            }
        } else if (viewerId != null) {
            room.viewers[viewerId] = client
            val hasB = room.broadcaster != null && !(room.broadcaster!!.closed)
            val strokesArr = JSONArray().apply { room.strokes.forEach { put(it) } }

            client.sendJson(JSONObject().apply {
                put("type", "welcome")
                put("role", "viewer")
                put("room", room.id)
                put("viewerId", viewerId)
                put("hasBroadcaster", hasB)
                put("state", room.state)
                put("strokes", strokesArr)
            })

            val cached = room.lastFrame
            if (cached != null && room.state.optBoolean("frozen", false)) {
                client.sendBinary(cached)
            }

            room.broadcaster?.let { b ->
                if (!b.closed) {
                    b.sendJson(JSONObject().apply {
                        put("type", "viewer-joined")
                        put("viewerId", viewerId)
                        put("viewerCount", room.viewers.size)
                    })
                }
            }
        }

        try {
            var fragOpcode = -1
            val fragBuf = ByteArrayOutputStream()
            while (running.get() && !client.closed) {
                val frame = readWsFrame(input) ?: break
                when (frame.opcode) {
                    0x08 -> break
                    0x09 -> client.sendBinaryFrameRawPong(frame.payload)
                    0x0A -> Unit
                    0x01, 0x02 -> {
                        if (frame.fin) {
                            dispatchWsPayload(room, client, frame.opcode == 0x02, frame.payload)
                        } else {
                            fragOpcode = frame.opcode
                            fragBuf.reset()
                            fragBuf.write(frame.payload)
                        }
                    }
                    0x00 -> {
                        if (fragOpcode != -1) {
                            fragBuf.write(frame.payload)
                            if (frame.fin) {
                                val full = fragBuf.toByteArray()
                                val isBin = fragOpcode == 0x02
                                fragOpcode = -1
                                fragBuf.reset()
                                dispatchWsPayload(room, client, isBin, full)
                            }
                        }
                    }
                }
            }
        } catch (_: Exception) {
        } finally {
            client.closed = true
            if (role == "broadcaster") {
                if (room.broadcaster === client) {
                    room.broadcaster = null
                    room.lastFrame = null
                    for (v in room.viewers.values) {
                        v.sendJson(JSONObject().put("type", "broadcaster-offline"))
                    }
                }
            } else if (viewerId != null) {
                room.viewers.remove(viewerId)
                room.broadcaster?.let { b ->
                    if (!b.closed) {
                        b.sendJson(JSONObject().apply {
                            put("type", "viewer-left")
                            put("viewerId", viewerId)
                            put("viewerCount", room.viewers.size)
                        })
                    }
                }
            }
            if (room.broadcaster == null && room.viewers.isEmpty()) {
                rooms.remove(room.id)
            }
            try {
                socket.close()
            } catch (_: Exception) {}
        }
    }

    private fun WsClient.sendBinaryFrameRawPong(payload: ByteArray) {
        synchronized(writeLock) {
            try {
                output.write(0x8A)
                val len = minOf(payload.size, 125)
                output.write(len)
                if (len > 0) output.write(payload, 0, len)
                output.flush()
            } catch (_: IOException) {
                closed = true
            }
        }
    }

    private fun dispatchWsPayload(room: RoomData, client: WsClient, isBinary: Boolean, payload: ByteArray) {
        if (isBinary) {
            if (client.role != "broadcaster" || room.broadcaster !== client) return
            room.lastFrame = payload
            for (v in room.viewers.values) {
                v.sendBinary(payload)
            }
            return
        }

        val msg = try {
            JSONObject(String(payload, Charsets.UTF_8))
        } catch (_: Exception) {
            return
        }
        val type = msg.optString("type", "")
        if (type.isBlank()) return

        if (type == "ping") {
            client.sendJson(JSONObject().apply {
                put("type", "pong")
                put("t", msg.optLong("t", System.currentTimeMillis()))
            })
            return
        }

        if (client.role == "broadcaster") {
            synchronized(room) {
                if (room.broadcaster !== client) return
                handleBroadcasterMsg(room, type, msg)
            }
        } else if (client.viewerId != null) {
            synchronized(room) {
                handleViewerMsg(room, client.viewerId, type, msg)
            }
        }
    }

    private fun handleBroadcasterMsg(room: RoomData, type: String, msg: JSONObject) {
        when (type) {
            "close-room" -> closeRoom(room.id)
            "state-patch" -> {
                val patch = msg.optJSONObject("patch") ?: return
                val keys = patch.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    room.state.put(k, patch.get(k))
                }
                val update = JSONObject().apply {
                    put("type", "state-update")
                    put("state", room.state)
                }
                for (v in room.viewers.values) v.sendJson(update)
            }
            "webrtc-offer", "webrtc-ice" -> {
                val vid = msg.optString("viewerId", "")
                room.viewers[vid]?.sendJson(msg)
            }
            "laser" -> {
                for (v in room.viewers.values) v.sendJson(msg)
            }
            "draw-stroke" -> {
                val stroke = msg.optJSONObject("stroke") ?: return
                val id = stroke.optString("id", "")
                val idx = room.strokes.indexOfFirst { it.optString("id", "") == id }
                if (idx >= 0) room.strokes[idx] = stroke
                else {
                    room.strokes.add(stroke)
                    if (room.strokes.size > 200) room.strokes.removeAt(0)
                }
                for (v in room.viewers.values) v.sendJson(msg)
            }
            "draw-undo" -> {
                if (room.strokes.isNotEmpty()) room.strokes.removeAt(room.strokes.size - 1)
                syncStrokes(room)
            }
            "draw-clear" -> {
                room.strokes.clear()
                syncStrokes(room)
            }
        }
    }

    private fun syncStrokes(room: RoomData) {
        val arr = JSONArray().apply { room.strokes.forEach { put(it) } }
        val sync = JSONObject().apply {
            put("type", "draw-sync")
            put("strokes", arr)
        }
        for (v in room.viewers.values) v.sendJson(sync)
    }

    private fun handleViewerMsg(room: RoomData, viewerId: String, type: String, msg: JSONObject) {
        when (type) {
            "webrtc-answer", "webrtc-ice", "request-fallback", "request-offer" -> {
                val b = room.broadcaster ?: return
                if (!b.closed) {
                    msg.put("viewerId", viewerId)
                    b.sendJson(msg)
                }
            }
            "viewer-meta" -> {
                val aspect = msg.optDouble("aspect", Double.NaN)
                if (!aspect.isNaN() && aspect in 0.4..4.0) {
                    room.state.put("tvAspect", aspect)
                    room.broadcaster?.let { b ->
                        if (!b.closed) {
                            b.sendJson(JSONObject().apply {
                                put("type", "state-update")
                                put("state", room.state)
                            })
                        }
                    }
                }
            }
        }
    }

    private fun closeRoom(roomId: String): Boolean {
        val id = normalizeRoom(roomId)
        val room = rooms.remove(id) ?: return false
        val b = room.broadcaster
        val viewers = room.viewers.values.toList()
        room.broadcaster = null
        room.viewers.clear()
        room.lastFrame = null

        b?.let {
            it.sendJson(JSONObject().put("type", "room-closed").put("room", id))
            it.closeWithCode(4002, "Room closed")
        }
        for (v in viewers) {
            v.sendJson(JSONObject().put("type", "room-closed").put("room", id))
            v.closeWithCode(4002, "Room closed")
        }
        return true
    }

    private class WsFrame(val fin: Boolean, val opcode: Int, val payload: ByteArray)

    private fun readWsFrame(input: InputStream): WsFrame? {
        val b0 = input.read()
        if (b0 < 0) return null
        val b1 = input.read()
        if (b1 < 0) return null

        val fin = (b0 and 0x80) != 0
        val opcode = b0 and 0x0F
        val masked = (b1 and 0x80) != 0
        var len = (b1 and 0x7F).toLong()

        if (len == 126L) {
            val h = input.read()
            val l = input.read()
            if (h < 0 || l < 0) return null
            len = ((h shl 8) or l).toLong()
        } else if (len == 127L) {
            val buf = readExact(input, 8) ?: return null
            len = ByteBuffer.wrap(buf).long
        }

        if (len < 0 || len > 4 * 1024 * 1024) {
            throw IOException("WS frame too large: $len")
        }

        val maskKey = if (masked) (readExact(input, 4) ?: return null) else null
        val payload = readExact(input, len.toInt()) ?: return null
        if (maskKey != null) {
            for (i in payload.indices) {
                payload[i] = (payload[i].toInt() xor maskKey[i % 4].toInt()).toByte()
            }
        }
        return WsFrame(fin, opcode, payload)
    }

    private fun readExact(input: InputStream, count: Int): ByteArray? {
        val buf = ByteArray(count)
        var offset = 0
        while (offset < count) {
            val read = input.read(buf, offset, count - offset)
            if (read < 0) return null
            offset += read
        }
        return buf
    }

    private fun readHttpHeaders(input: InputStream): List<String>? {
        val lines = mutableListOf<String>()
        val sb = StringBuilder()
        var total = 0
        while (total < 16384) {
            val ch = input.read()
            if (ch < 0) return null
            total++
            if (ch == '\n'.code) {
                val line = sb.toString().trimEnd('\r')
                sb.setLength(0)
                if (line.isEmpty()) break
                lines.add(line)
            } else {
                sb.append(ch.toChar())
            }
        }
        return lines
    }

    private fun writeHttpResponse(
        output: OutputStream,
        status: Int,
        contentType: String,
        body: ByteArray,
        extraHeaders: String = "",
    ) {
        val statusText = when (status) {
            200 -> "OK"
            403 -> "Forbidden"
            404 -> "Not Found"
            else -> "OK"
        }
        val header = (
            "HTTP/1.1 $status $statusText\r\n" +
                "Content-Type: $contentType\r\n" +
                "Content-Length: ${body.size}\r\n" +
                "Cache-Control: no-cache\r\n" +
                "Connection: close\r\n" +
                extraHeaders +
                "\r\n"
            ).toByteArray(Charsets.UTF_8)
        output.write(header)
        output.write(body)
        output.flush()
    }

    private fun parseQuery(qs: String): Map<String, String> {
        if (qs.isBlank()) return emptyMap()
        val map = HashMap<String, String>()
        for (pair in qs.split('&')) {
            if (pair.isBlank()) continue
            val idx = pair.indexOf('=')
            val k = URLDecoder.decode(if (idx >= 0) pair.substring(0, idx) else pair, "UTF-8")
            val v = if (idx >= 0) URLDecoder.decode(pair.substring(idx + 1), "UTF-8") else ""
            map[k] = v
        }
        return map
    }

    private fun normalizeRoom(raw: String): String {
        val clean = raw.lowercase().replace(Regex("[^a-z0-9_-]"), "").take(24)
        return clean.ifBlank { "mama" }
    }

    private fun guessMime(path: String): String {
        return when {
            path.endsWith(".html") -> "text/html; charset=utf-8"
            path.endsWith(".css") -> "text/css; charset=utf-8"
            path.endsWith(".js") || path.endsWith(".mjs") -> "application/javascript; charset=utf-8"
            path.endsWith(".json") -> "application/json; charset=utf-8"
            path.endsWith(".webmanifest") -> "application/manifest+json; charset=utf-8"
            path.endsWith(".svg") -> "image/svg+xml"
            path.endsWith(".png") -> "image/png"
            else -> "application/octet-stream"
        }
    }

    private fun generateQrSvg(text: String): String {
        val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0)
        val w = matrix.width
        val h = matrix.height
        val sb = StringBuilder()
        sb.append("""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w + 2} ${h + 2}" width="260" height="260" shape-rendering="crispEdges">""")
        sb.append("""<rect width="100%" height="100%" fill="#ffffff"/>""")
        sb.append("""<path fill="#0f172a" d="""")
        for (y in 0 until h) {
            for (x in 0 until w) {
                if (matrix.get(x, y)) {
                    sb.append("M${x + 1},${y + 1}h1v1h-1z")
                }
            }
        }
        sb.append(""""/></svg>""")
        return sb.toString()
    }
}
