package com.camaratvaula.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.SslErrorHandler
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

class TvActivity : Activity() {

    companion object {
        private const val PREFS = "camara_tv_receiver_prefs"
        private const val KEY_URL = "server_url"
        private const val KEY_ROOM = "room_name"
    }

    private lateinit var webView: WebView
    private lateinit var setupContainer: LinearLayout
    private lateinit var urlInput: EditText
    private lateinit var roomInput: EditText

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }

        webView = createConfiguredWebView()
        setupContainer = createSetupScreen()

        root.addView(webView, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))
        root.addView(setupContainer, FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ))

        setContentView(root)
        hideSystemBars()

        val savedUrl = getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_URL, "") ?: ""
        if (savedUrl.isBlank()) {
            setupContainer.visibility = View.VISIBLE
            urlInput.requestFocus()
        } else {
            setupContainer.visibility = View.GONE
            loadTvUrl()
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
            setBackgroundColor(Color.parseColor("#070B14"))
            setPadding(120, 64, 120, 64)
        }

        val title = TextView(this).apply {
            text = "Receptor TV — Cámara Clase"
            textSize = 28f
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 14)
        }

        val subtitle = TextView(this).apply {
            text = "Configura una sola vez la dirección del servidor y el nombre de sala. Luego pulsa el botón Menú del control si necesitas cambiarlo."
            textSize = 16f
            setTextColor(Color.parseColor("#CBD5E1"))
            setPadding(0, 0, 0, 28)
        }

        urlInput = EditText(this).apply {
            hint = "https://tu-app.onrender.com"
            setText(prefs.getString(KEY_URL, "") ?: "")
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setBackgroundColor(Color.parseColor("#17223A"))
            setPadding(28, 22, 28, 22)
        }

        roomInput = EditText(this).apply {
            hint = "mama"
            setText(prefs.getString(KEY_ROOM, "mama") ?: "mama")
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            setBackgroundColor(Color.parseColor("#17223A"))
            setPadding(28, 22, 28, 22)
        }

        val saveBtn = Button(this).apply {
            text = "Guardar y abrir pantalla TV"
            textSize = 18f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#2563EB"))
            setPadding(36, 24, 36, 24)
            setOnClickListener { saveAndOpen() }
        }

        layout.addView(title)
        layout.addView(subtitle)
        layout.addView(urlInput)
        layout.addView(roomInput)
        layout.addView(saveBtn)
        return layout
    }

    private fun saveAndOpen() {
        var rawUrl = urlInput.text.toString().trim().trimEnd('/')
        if (rawUrl.isBlank()) {
            AlertDialog.Builder(this)
                .setTitle("Falta dirección")
                .setMessage("Ingresa la dirección del servidor, por ejemplo https://tu-app.onrender.com")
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
            .apply()

        setupContainer.visibility = View.GONE
        hideSystemBars()
        loadTvUrl()
    }

    private fun loadTvUrl() {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val baseUrl = (prefs.getString(KEY_URL, "") ?: "").trimEnd('/')
        val room = prefs.getString(KEY_ROOM, "mama") ?: "mama"
        webView.loadUrl("$baseUrl/tv?room=${Uri.encode(room)}")
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_INFO) {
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
