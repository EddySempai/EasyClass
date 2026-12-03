package com.camaratvaula.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Bundle
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

class TvActivity : Activity() {

    companion object {
        private const val PREFS = "camara_tv_receiver_prefs"
        private const val KEY_URL = "server_url"
        private const val KEY_ROOM = "room_name"
        private const val KEY_CONN_MODE = "conn_mode" // "auto" | "offline" | "cloud"
        private const val DISCOVERY_PORT = 8766
    }

    private lateinit var webView: WebView
    private lateinit var setupContainer: LinearLayout
    private lateinit var searchingOverlay: LinearLayout
    private lateinit var searchingStatus: TextView
    private lateinit var urlInput: EditText
    private lateinit var roomInput: EditText
    private lateinit var connModeSpinner: Spinner

    private val discovering = AtomicBoolean(false)
    private var udpSocket: DatagramSocket? = null
    private var udpThread: Thread? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var nsdManager: NsdManager? = null
    private var nsdDiscoveryListener: NsdManager.DiscoveryListener? = null
    private var connectedOffline = false
    private var launchSeq = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        webView = createConfiguredWebView()
        searchingOverlay = createSearchingOverlay()
        setupContainer = createSetupScreen()

        root.addView(webView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))
        root.addView(searchingOverlay, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))
        root.addView(setupContainer, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))

        setContentView(root)
        hideSystemBars()

        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val savedUrl = prefs.getString(KEY_URL, "") ?: ""
        val connMode = prefs.getString(KEY_CONN_MODE, "auto") ?: "auto"
        if (savedUrl.isBlank() && connMode != "offline") {
            setupContainer.visibility = View.VISIBLE
            searchingOverlay.visibility = View.GONE
            urlInput.requestFocus()
        } else {
            setupContainer.visibility = View.GONE
            startConnecting()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createConfiguredWebView(): WebView {
        return WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true

            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    if (url != null && url != "about:blank") {
                        searchingOverlay.visibility = View.GONE
                    }
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    if (request?.isForMainFrame == true) {
                        val mode = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                            .getString(KEY_CONN_MODE, "auto") ?: "auto"
                        if (mode != "cloud") {
                            runOnUiThread {
                                startOfflineDiscovery("Sin Internet — buscando el celular en el Wi-Fi / Hotspot...")
                            }
                        }
                    }
                }

                override fun onReceivedSslError(
                    view: WebView?,
                    handler: SslErrorHandler,
                    error: SslError
                ) {
                    val host = Uri.parse(error.url ?: "").host.orEmpty()
                    if (isLocalPrivateHost(host)) {
                        handler.proceed()
                    } else {
                        handler.cancel()
                    }
                }
            }
        }
    }

    private fun createSearchingOverlay(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#070B14"))
            setPadding(96, 64, 96, 64)
            visibility = View.GONE
        }

        val title = TextView(this).apply {
            text = "Cámara TV — Modo Sin Internet"
            textSize = 30f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 18)
        }

        searchingStatus = TextView(this).apply {
            text = "Buscando automáticamente el celular de clase en tu Wi-Fi o Zona Wi-Fi (Hotspot)..."
            textSize = 20f
            setTextColor(Color.parseColor("#93C5FD"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 32)
        }

        val tip = TextView(this).apply {
            text = "Abre la app 'Cámara Clase' en el celular. En unos segundos se conectará sola sin escribir nada.\n(Pulsa Menú o Atrás si quieres cambiar la configuración)"
            textSize = 15f
            setTextColor(Color.parseColor("#CBD5E1"))
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, 28)
        }

        val cfgBtn = Button(this).apply {
            text = "Configurar manualmente"
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#1E293B"))
            setPadding(32, 18, 32, 18)
            setOnClickListener {
                stopOfflineDiscovery()
                setupContainer.visibility = View.VISIBLE
            }
        }

        layout.addView(title)
        layout.addView(searchingStatus)
        layout.addView(tip)
        layout.addView(cfgBtn)
        return layout
    }

    private fun createSetupScreen(): LinearLayout {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#070B14"))
            setPadding(120, 48, 120, 48)
        }

        val title = TextView(this).apply {
            text = "Receptor TV — Cámara Clase"
            textSize = 26f
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 10)
        }

        val subtitle = TextView(this).apply {
            text = "Si hay Internet usa la nube; si se va el Internet, busca el celular directo en tu Wi-Fi o Hotspot."
            textSize = 15f
            setTextColor(Color.parseColor("#CBD5E1"))
            setPadding(0, 0, 0, 20)
        }

        val offlineBtn = Button(this).apply {
            text = "📡 Buscar celular Sin Internet ahora"
            textSize = 16f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#15803D"))
            setPadding(32, 20, 32, 20)
            setOnClickListener { saveAndOpen(forceMode = "offline", requireUrl = false) }
        }

        connModeSpinner = Spinner(this).apply {
            adapter = ArrayAdapter(
                this@TvActivity,
                android.R.layout.simple_spinner_dropdown_item,
                listOf(
                    "Automático (Nube + Sin Internet)",
                    "Solo Sin Internet (Wi-Fi / Hotspot)",
                    "Solo Nube"
                )
            )
            val savedMode = prefs.getString(KEY_CONN_MODE, "auto") ?: "auto"
            setSelection(
                when (savedMode) {
                    "offline" -> 1
                    "cloud" -> 2
                    else -> 0
                }
            )
            setBackgroundColor(Color.parseColor("#17223A"))
        }

        urlInput = EditText(this).apply {
            hint = "https://tu-app.onrender.com"
            setText(prefs.getString(KEY_URL, "") ?: "")
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setBackgroundColor(Color.parseColor("#17223A"))
            setPadding(24, 18, 24, 18)
        }

        roomInput = EditText(this).apply {
            hint = "mama"
            setText(prefs.getString(KEY_ROOM, "mama") ?: "mama")
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setBackgroundColor(Color.parseColor("#17223A"))
            setPadding(24, 18, 24, 18)
        }

        val saveBtn = Button(this).apply {
            text = "Guardar y abrir pantalla TV"
            textSize = 17f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#2563EB"))
            setPadding(36, 20, 36, 20)
            setOnClickListener {
                val chosenMode = when (connModeSpinner.selectedItemPosition) {
                    1 -> "offline"
                    2 -> "cloud"
                    else -> "auto"
                }
                saveAndOpen(forceMode = chosenMode, requireUrl = chosenMode != "offline")
            }
        }

        val spacing = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = 14 }

        layout.addView(title)
        layout.addView(subtitle)
        layout.addView(offlineBtn, spacing)
        layout.addView(connModeSpinner, spacing)
        layout.addView(urlInput, spacing)
        layout.addView(roomInput, spacing)
        layout.addView(saveBtn, spacing)
        return layout
    }

    private fun saveAndOpen(forceMode: String, requireUrl: Boolean) {
        var rawUrl = urlInput.text.toString().trim().trimEnd('/')
        if (requireUrl && rawUrl.isBlank()) {
            AlertDialog.Builder(this)
                .setTitle("Falta dirección")
                .setMessage("Ingresa la dirección del servidor o usa 'Buscar celular Sin Internet ahora'.")
                .setPositiveButton("OK", null)
                .show()
            return
        }
        if (rawUrl.isNotBlank() && !rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
            rawUrl = "https://$rawUrl"
        }
        val room = roomInput.text.toString().trim().lowercase()
            .replace(Regex("[^a-z0-9_-]"), "")
            .ifBlank { "mama" }

        getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_URL, rawUrl)
            .putString(KEY_ROOM, room)
            .putString(KEY_CONN_MODE, forceMode)
            .apply()

        setupContainer.visibility = View.GONE
        hideSystemBars()
        startConnecting()
    }

    private fun startConnecting() {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val baseUrl = (prefs.getString(KEY_URL, "") ?: "").trimEnd('/')
        val room = prefs.getString(KEY_ROOM, "mama") ?: "mama"
        val connMode = prefs.getString(KEY_CONN_MODE, "auto") ?: "auto"

        if (connMode == "offline" || baseUrl.isBlank()) {
            startOfflineDiscovery("Buscando el celular de clase en tu Wi-Fi / Hotspot...")
            return
        }

        if (connMode == "cloud") {
            stopOfflineDiscovery()
            connectedOffline = false
            searchingOverlay.visibility = View.GONE
            webView.loadUrl("$baseUrl/tv?room=${Uri.encode(room)}")
            return
        }

        // Auto mode: verify cloud reachability within 2.5s; if offline, switch immediately to LAN discovery
        val currentSeq = ++launchSeq
        searchingStatus.text = "Conectando a la clase..."
        searchingOverlay.visibility = View.VISIBLE

        Thread {
            val reachable = isCloudReachable(baseUrl)
            runOnUiThread {
                if (currentSeq != launchSeq || setupContainer.visibility == View.VISIBLE) return@runOnUiThread
                if (reachable) {
                    stopOfflineDiscovery()
                    connectedOffline = false
                    searchingOverlay.visibility = View.GONE
                    webView.loadUrl("$baseUrl/tv?room=${Uri.encode(room)}")
                } else {
                    startOfflineDiscovery("Sin Internet — buscando el celular de clase en el Wi-Fi / Hotspot...")
                }
            }
        }.start()
    }

    private fun isCloudReachable(baseUrl: String): Boolean {
        return try {
            val conn = URL("$baseUrl/healthz").openConnection() as HttpURLConnection
            conn.connectTimeout = 2500
            conn.readTimeout = 2500
            conn.requestMethod = "GET"
            val code = conn.responseCode
            conn.disconnect()
            code in 200..399
        } catch (_: Exception) {
            false
        }
    }

    private fun startOfflineDiscovery(statusMessage: String) {
        searchingStatus.text = statusMessage
        searchingOverlay.visibility = View.VISIBLE
        if (discovering.getAndSet(true)) return
        connectedOffline = false

        try {
            val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            multicastLock = wifi?.createMulticastLock("EasyClassTvDiscovery")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {}

        udpThread = Thread({
            try {
                val sock = DatagramSocket(DISCOVERY_PORT).apply {
                    reuseAddress = true
                    broadcast = true
                }
                udpSocket = sock
                val buf = ByteArray(1024)
                while (discovering.get() && !connectedOffline) {
                    val pkt = DatagramPacket(buf, buf.size)
                    sock.receive(pkt)
                    val raw = String(pkt.data, 0, pkt.length, Charsets.UTF_8)
                    val obj = try {
                        JSONObject(raw)
                    } catch (_: Exception) {
                        null
                    }
                    if (obj?.optString("app") == "camara-tv-aula") {
                        val ip = obj.optString("ip", "")
                        val port = obj.optInt("port", 8765)
                        val room = obj.optString("room", "mama")
                        if (ip.isNotBlank() && port > 0) {
                            connectToLocalPhone(ip, port, room)
                        }
                    }
                }
            } catch (_: Exception) {
            } finally {
                try {
                    udpSocket?.close()
                } catch (_: Exception) {}
                udpSocket = null
            }
        }, "TvUdpDiscovery").apply { start() }

        startNsdDiscovery()
    }

    private fun startNsdDiscovery() {
        try {
            val mgr = getSystemService(Context.NSD_SERVICE) as? NsdManager ?: return
            nsdManager = mgr
            val listener = object : NsdManager.DiscoveryListener {
                override fun onDiscoveryStarted(regType: String) {}
                override fun onServiceFound(service: NsdServiceInfo) {
                    if (!discovering.get() || connectedOffline) return
                    if (service.serviceType.contains("_easyclass")) {
                        try {
                            @Suppress("DEPRECATION")
                            mgr.resolveService(service, object : NsdManager.ResolveListener {
                                override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
                                override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                                    @Suppress("DEPRECATION")
                                    val ip = serviceInfo.host?.hostAddress ?: return
                                    val port = serviceInfo.port
                                    val savedRoom = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                                        .getString(KEY_ROOM, "mama") ?: "mama"
                                    connectToLocalPhone(ip, port, savedRoom)
                                }
                            })
                        } catch (_: Exception) {}
                    }
                }
                override fun onServiceLost(service: NsdServiceInfo) {}
                override fun onDiscoveryStopped(serviceType: String) {}
                override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
                override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            }
            nsdDiscoveryListener = listener
            mgr.discoverServices("_easyclass._tcp.", NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (_: Exception) {}
    }

    private fun connectToLocalPhone(ip: String, port: Int, discoveredRoom: String) {
        if (connectedOffline) return
        connectedOffline = true
        val savedRoom = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_ROOM, discoveredRoom) ?: discoveredRoom
        val room = savedRoom.ifBlank { discoveredRoom }
        runOnUiThread {
            stopOfflineDiscovery()
            searchingOverlay.visibility = View.GONE
            webView.loadUrl("http://$ip:$port/tv?room=${Uri.encode(room)}")
        }
    }

    private fun stopOfflineDiscovery() {
        if (!discovering.getAndSet(false)) return
        try {
            udpSocket?.close()
        } catch (_: Exception) {}
        udpSocket = null
        udpThread?.interrupt()
        udpThread = null

        try {
            val mgr = nsdManager
            val listener = nsdDiscoveryListener
            if (mgr != null && listener != null) {
                mgr.stopServiceDiscovery(listener)
            }
        } catch (_: Exception) {}
        nsdDiscoveryListener = null

        try {
            if (multicastLock?.isHeld == true) {
                multicastLock?.release()
            }
        } catch (_: Exception) {}
        multicastLock = null
    }

    override fun onStart() {
        super.onStart()
        webView.onResume()
        if (setupContainer.visibility != View.VISIBLE && searchingOverlay.visibility == View.VISIBLE && !connectedOffline) {
            startConnecting()
        }
    }

    override fun onStop() {
        super.onStop()
        stopOfflineDiscovery()
        webView.onPause()
    }

    override fun onDestroy() {
        stopOfflineDiscovery()
        webView.destroy()
        super.onDestroy()
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_INFO) {
            stopOfflineDiscovery()
            setupContainer.visibility =
                if (setupContainer.visibility == View.VISIBLE) View.GONE else View.VISIBLE
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    private fun isLocalPrivateHost(host: String): Boolean {
        if (host == "localhost" || host == "127.0.0.1") return true
        if (host.startsWith("192.168.") || host.startsWith("10.")) return true
        val match = Regex("^172\\.(\\d+)\\.").find(host)
        if (match != null) {
            val second = match.groupValues[1].toIntOrNull() ?: return false
            return second in 16..31
        }
        return false
    }

    private fun hideSystemBars() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            )
    }
}
