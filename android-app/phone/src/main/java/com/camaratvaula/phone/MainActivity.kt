package com.camaratvaula.phone

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

class MainActivity : Activity() {

    companion object {
        private const val PREFS = "camara_tv_prefs"
        private const val KEY_URL = "server_url"
        private const val KEY_ROOM = "room_name"
        private const val KEY_EASY = "easy_mode"
        private const val REQ_CAMERA = 101
    }

    private lateinit var webView: WebView
    private lateinit var setupContainer: LinearLayout
    private lateinit var urlInput: EditText
    private lateinit var roomInput: EditText
    private lateinit var easyCheck: CheckBox
    private var pendingWebPermission: PermissionRequest? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#070B14"))
        }

        webView = createConfiguredWebView()
        setupContainer = createSetupScreen()

        // Discrete corner button for initial/son configuration (hold or tap)
        val configBtn = Button(this).apply {
            text = "⚙"
            textSize = 14f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.argb(120, 15, 23, 42))
            setPadding(18, 8, 18, 8)
            alpha = 0.55f
            setOnClickListener { showSetupScreen() }
        }
        val btnParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM or Gravity.START
        ).apply {
            setMargins(16, 16, 16, 16)
        }

        root.addView(webView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))
        root.addView(configBtn, btnParams)
        root.addView(setupContainer, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))

        setContentView(root)

        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val savedUrl = prefs.getString(KEY_URL, "") ?: ""
        if (savedUrl.isBlank()) {
            showSetupScreen()
        } else {
            hideSetupAndStart()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createConfiguredWebView(): WebView {
        return WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true

            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) {
                    runOnUiThread {
                        if (hasCameraPermission()) {
                            request.grant(request.resources)
                        } else {
                            pendingWebPermission = request
                            requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_CAMERA)
                        }
                    }
                }
            }

            webViewClient = object : WebViewClient() {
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

    private fun createSetupScreen(): LinearLayout {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B1120"))
            setPadding(56, 56, 56, 56)
        }

        val title = TextView(this).apply {
            text = "Configurar Cámara Clase"
            textSize = 24f
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 18)
        }

        val subtitle = TextView(this).apply {
            text = "Configúralo una sola vez. Después, al abrir la app entrará directo a la cámara en vivo."
            textSize = 15f
            setTextColor(Color.parseColor("#CBD5E1"))
            setPadding(0, 0, 0, 32)
        }

        val urlLabel = TextView(this).apply {
            text = "Dirección HTTPS del servidor (nube o Wi-Fi):"
            textSize = 14f
            setTextColor(Color.parseColor("#93C5FD"))
        }

        urlInput = EditText(this).apply {
            hint = "https://tu-app.onrender.com"
            setText(prefs.getString(KEY_URL, "") ?: "")
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setBackgroundColor(Color.parseColor("#17223A"))
            setPadding(28, 24, 28, 24)
        }

        val roomLabel = TextView(this).apply {
            text = "Nombre fijo de la sala:"
            textSize = 14f
            setTextColor(Color.parseColor("#93C5FD"))
            setPadding(0, 28, 0, 6)
        }

        roomInput = EditText(this).apply {
            hint = "mama"
            setText(prefs.getString(KEY_ROOM, "mama") ?: "mama")
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setBackgroundColor(Color.parseColor("#17223A"))
            setPadding(28, 24, 28, 24)
        }

        easyCheck = CheckBox(this).apply {
            text = "Activar Modo Mamá (solo 4 botones grandes)"
            isChecked = prefs.getBoolean(KEY_EASY, true)
            setTextColor(Color.WHITE)
            setPadding(8, 28, 8, 28)
        }

        val saveBtn = Button(this).apply {
            text = "Guardar y abrir cámara"
            textSize = 17f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#2563EB"))
            setPadding(36, 28, 36, 28)
            setOnClickListener { saveAndOpen() }
        }

        layout.addView(title)
        layout.addView(subtitle)
        layout.addView(urlLabel)
        layout.addView(urlInput)
        layout.addView(roomLabel)
        layout.addView(roomInput)
        layout.addView(easyCheck)
        layout.addView(saveBtn)
        return layout
    }

    private fun saveAndOpen() {
        var rawUrl = urlInput.text.toString().trim().trimEnd('/')
        if (rawUrl.isBlank()) {
            AlertDialog.Builder(this)
                .setTitle("Falta dirección")
                .setMessage("Escribe la dirección del servidor, por ejemplo https://tu-app.onrender.com")
                .setPositiveButton("OK", null)
                .show()
            return
        }
        if (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
            rawUrl = "https://$rawUrl"
        }
        val room = roomInput.text.toString().trim().lowercase()
            .replace(Regex("[^a-z0-9_-]"), "")
            .ifBlank { "mama" }

        getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_URL, rawUrl)
            .putString(KEY_ROOM, room)
            .putBoolean(KEY_EASY, easyCheck.isChecked)
            .apply()

        hideSetupAndStart()
    }

    private fun showSetupScreen() {
        setupContainer.visibility = View.VISIBLE
    }

    private fun hideSetupAndStart() {
        setupContainer.visibility = View.GONE
        if (!hasCameraPermission()) {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_CAMERA)
            return
        }
        loadCameraUrl()
    }

    private fun loadCameraUrl() {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val baseUrl = (prefs.getString(KEY_URL, "") ?: "").trimEnd('/')
        val room = prefs.getString(KEY_ROOM, "mama") ?: "mama"
        val easy = if (prefs.getBoolean(KEY_EASY, true)) "1" else "0"
        val target = "$baseUrl/cam?auto=1&room=${Uri.encode(room)}&facil=$easy"
        webView.loadUrl(target)
    }

    private fun hasCameraPermission(): Boolean {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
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

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_CAMERA) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            val pending = pendingWebPermission
            pendingWebPermission = null
            if (granted) {
                pending?.grant(pending.resources)
                if (webView.url == null) loadCameraUrl()
            } else {
                pending?.deny()
                AlertDialog.Builder(this)
                    .setTitle("Permiso de cámara")
                    .setMessage("La aplicación necesita permiso de cámara para mostrar la imagen en el televisor.")
                    .setPositiveButton("Reintentar") { _, _ ->
                        requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_CAMERA)
                    }
                    .setNegativeButton("Cerrar", null)
                    .show()
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (setupContainer.visibility == View.VISIBLE &&
            !(getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_URL, "").isNullOrBlank())
        ) {
            setupContainer.visibility = View.GONE
            return
        }
        super.onBackPressed()
    }
}
