package com.example.habittracker

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewAssetLoader

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (filePathCallback != null) {
            val intentData = result.data
            val results: Array<Uri>? = if (result.resultCode == RESULT_OK && intentData != null) {
                val dataString = intentData.dataString
                if (dataString != null) {
                    arrayOf(Uri.parse(dataString))
                } else null
            } else null
            filePathCallback?.onReceiveValue(results)
            filePathCallback = null
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Make window edge-to-edge
        WindowCompat.setDecorFitsSystemWindows(window, false)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )

            // Real native app behavior: smooth scrolling with dark background
            overScrollMode = android.view.View.OVER_SCROLL_IF_CONTENT_SCROLLS
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            setBackgroundColor(android.graphics.Color.parseColor("#171210"))

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = true
                allowContentAccess = true
                // Strictly enabled WebSettings as required for cross-origin and file:// access
                @Suppress("DEPRECATION")
                allowFileAccessFromFileURLs = true
                @Suppress("DEPRECATION")
                allowUniversalAccessFromFileURLs = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                useWideViewPort = true
                loadWithOverviewMode = true
                builtInZoomControls = false
                displayZoomControls = false
                cacheMode = WebSettings.LOAD_NO_CACHE
                mediaPlaybackRequiresUserGesture = false
                // Standard chrome UA supports modern Web features.
                userAgentString = userAgentString.replace("; wv", "")
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val url = request?.url ?: return null
                    val intercepted = assetLoader.shouldInterceptRequest(url)
                    if (intercepted != null) {
                        return intercepted
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val url = request?.url?.toString() ?: return false
                    // Only redirect to external browser if:
                    // 1. It's a real external URL (not our backend or app assets)
                    // 2. It's a user-initiated navigation (not a fetch/XHR resource load)
                    val isOurBackend = url.contains("habbittracker-1.onrender.com")
                    val isAssetNavigation = url.startsWith("file://") || url.startsWith("https://appassets.androidplatform.net")
                    if (isOurBackend || isAssetNavigation) {
                        return false // Let WebView handle it internally
                    }
                    // External link → open in system browser
                    if (url.startsWith("http://") || url.startsWith("https://")) {
                        try {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                            startActivity(intent)
                            return true
                        } catch (e: Exception) {
                            android.util.Log.e("HabbitTracker", "Failed to open external URL: $url", e)
                        }
                    }
                    return false
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    // LOG applied WebSettings at runtime — visible in chrome://inspect > Console
                    val s = view?.settings
                    android.util.Log.d("HabbitTracker", "[WebSettings] onPageFinished url=$url")
                    android.util.Log.d("HabbitTracker", "[WebSettings] allowUniversalAccessFromFileURLs=${s?.allowUniversalAccessFromFileURLs}")
                    android.util.Log.d("HabbitTracker", "[WebSettings] allowFileAccessFromFileURLs=${s?.allowFileAccessFromFileURLs}")
                    android.util.Log.d("HabbitTracker", "[WebSettings] javaScriptEnabled=${s?.javaScriptEnabled}")
                    android.util.Log.d("HabbitTracker", "[WebSettings] mixedContentMode=${s?.mixedContentMode}")
                    // Inject a console.log visible in chrome://inspect so we can confirm
                    view?.evaluateJavascript(
                        """console.log('[HabbitTracker Native] Page loaded: $url | allowUniversal=${s?.allowUniversalAccessFromFileURLs} | JS=${s?.javaScriptEnabled}');""",
                        null
                    )
                }

                @Suppress("DEPRECATION")
                override fun onReceivedError(
                    view: WebView?,
                    errorCode: Int,
                    description: String?,
                    failingUrl: String?
                ) {
                    super.onReceivedError(view, errorCode, description, failingUrl)
                    android.util.Log.e("HabbitTracker", "[WebViewError] code=$errorCode desc=$description url=$failingUrl")
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = filePathCallback

                    val intent = fileChooserParams?.createIntent()
                    try {
                        if (intent != null) {
                            fileChooserLauncher.launch(intent)
                        } else {
                            val defaultIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                                addCategory(Intent.CATEGORY_OPENABLE)
                                type = "*/*"
                            }
                            fileChooserLauncher.launch(defaultIntent)
                        }
                    } catch (e: Exception) {
                        this@MainActivity.filePathCallback = null
                        return false
                    }
                    return true
                }
            }
        }

        // Enable chrome://inspect remote debugging (safe — only debug builds use it,
        // but enabled here temporarily to diagnose the "Could not reach server" issue.
        // Remove or gate on BuildConfig.DEBUG before final release.)
        WebView.setWebContentsDebuggingEnabled(true)

        webView.clearCache(true)
        setContentView(webView)

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl("https://appassets.androidplatform.net/assets/index.html")
        }

        // Handle Back button for WebView history navigation
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val currentUrl = if (::webView.isInitialized) webView.url ?: "" else ""
                if (currentUrl.contains("login.html")) {
                    finish()
                } else if (::webView.isInitialized && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::webView.isInitialized) {
            webView.saveState(outState)
        }
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            // Prevent Activity Context leak by properly detaching and destroying WebView
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.stopLoading()
            webView.clearHistory()
            webView.removeAllViews()
            webView.destroy()
        }
        super.onDestroy()
    }
}
