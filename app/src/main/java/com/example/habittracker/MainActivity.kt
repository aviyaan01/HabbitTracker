package com.example.habittracker

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialException
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    companion object {
        private val ALLOWED_WEBVIEW_HOSTS = setOf(
            "appassets.androidplatform.net",
            "habbittracker-2.onrender.com",
            "habbittracker-1.onrender.com"
        )
    }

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

    private fun isTrustedOrigin(urlString: String?): Boolean {
        if (urlString.isNullOrBlank()) return false
        val uri = try {
            Uri.parse(urlString)
        } catch (_: Exception) {
            return false
        }
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        return scheme == "https" && host in ALLOWED_WEBVIEW_HOSTS
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun signInWithGoogle() {
            runOnUiThread {
                if (::webView.isInitialized && isTrustedOrigin(webView.url)) {
                    launchGoogleSignIn()
                }
            }
        }

        @JavascriptInterface
        fun triggerGoogleSignIn() {
            runOnUiThread {
                if (::webView.isInitialized && isTrustedOrigin(webView.url)) {
                    launchGoogleSignIn()
                }
            }
        }
    }

    fun launchGoogleSignIn() {
        val serverClientId = "365378782048-q4e8vqhvta0mo7flstjkqd1ootukvhk6.apps.googleusercontent.com"

        val googleIdOption = GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(serverClientId)
            .setAutoSelectEnabled(false)
            .build()

        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        val credentialManager = CredentialManager.create(this)

        lifecycleScope.launch {
            try {
                val result = credentialManager.getCredential(this@MainActivity, request)
                handleCredentialResponse(result.credential)
            } catch (e: GetCredentialException) {
                android.util.Log.w("HabbitTracker", "Google Sign-In cancelled or failed: ${e.message}")
                notifyGoogleSignInError("Google Sign-In could not be completed. Please try again or sign in with username and password.")
            } catch (e: Exception) {
                android.util.Log.e("HabbitTracker", "Unexpected Google Sign-In error", e)
                notifyGoogleSignInError("Google Sign-In failed. Please try again later.")
            }
        }
    }

    private fun handleCredentialResponse(credential: androidx.credentials.Credential) {
        if (credential is CustomCredential && credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            try {
                val googleIdToken = GoogleIdTokenCredential.createFrom(credential.data)
                val email = googleIdToken.id
                val displayName = googleIdToken.displayName ?: email.substringBefore("@")
                val idToken = googleIdToken.idToken

                val safeEmail = org.json.JSONObject.quote(email)
                val safeDisplayName = org.json.JSONObject.quote(displayName)
                val safeIdToken = org.json.JSONObject.quote(idToken)

                runOnUiThread {
                    if (::webView.isInitialized && isTrustedOrigin(webView.url)) {
                        webView.evaluateJavascript(
                            "if (typeof window.onAndroidGoogleSignInSuccess === 'function') { window.onAndroidGoogleSignInSuccess($safeEmail, $safeDisplayName, $safeIdToken); }",
                            null
                        )
                    }
                }
            } catch (e: Exception) {
                android.util.Log.e("HabbitTracker", "Failed to parse Google ID token credential", e)
                notifyGoogleSignInError("Google Sign-In verification failed. Please try again.")
            }
        } else {
            notifyGoogleSignInError("Unsupported credential type returned by Google Sign-In.")
        }
    }

    private fun notifyGoogleSignInError(message: String) {
        val safeMsg = org.json.JSONObject.quote(message)
        runOnUiThread {
            Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
            if (::webView.isInitialized && isTrustedOrigin(webView.url)) {
                webView.evaluateJavascript(
                    "if (typeof showToast === 'function') { showToast($safeMsg); }",
                    null
                )
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Make window edge-to-edge
        WindowCompat.setDecorFitsSystemWindows(window, false)

        val isDebuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
        WebView.setWebContentsDebuggingEnabled(isDebuggable)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )

            // Register Native JavaScript Bridge for Google Sign-In (origin-checked inside bridge)
            addJavascriptInterface(AndroidBridge(), "AndroidBridge")

            // Real native app behavior: smooth scrolling with dark background
            overScrollMode = android.view.View.OVER_SCROLL_IF_CONTENT_SCROLLS
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            setBackgroundColor(android.graphics.Color.parseColor("#171210"))

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                useWideViewPort = true
                loadWithOverviewMode = true
                builtInZoomControls = false
                displayZoomControls = false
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
                    val uri = request?.url ?: return true
                    val scheme = uri.scheme?.lowercase() ?: ""
                    val host = uri.host?.lowercase() ?: ""

                    // Strictly allow in-WebView navigation ONLY for exact HTTPS allowlisted hosts
                    if (scheme == "https" && host in ALLOWED_WEBVIEW_HOSTS) {
                        return false
                    }

                    // External HTTP/HTTPS links open in the system browser (outside WebView/AndroidBridge)
                    if (scheme == "https" || scheme == "http") {
                        try {
                            val intent = Intent(Intent.ACTION_VIEW, uri)
                            startActivity(intent)
                        } catch (e: Exception) {
                            android.util.Log.e("HabbitTracker", "Failed to open external URL: $uri", e)
                        }
                        return true
                    }

                    // Block all other schemes (file://, javascript:, intent:, etc.)
                    return true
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
