package com.example.habittracker

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialException
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.launch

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

    inner class AndroidBridge {
        @JavascriptInterface
        fun signInWithGoogle() {
            runOnUiThread {
                launchGoogleSignIn()
            }
        }
    }

    fun launchGoogleSignIn() {
        // Web Client ID used as the Server Client ID for Google ID Token verification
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
                e.printStackTrace()
                promptGoogleAccountFallback()
            } catch (e: Exception) {
                e.printStackTrace()
                promptGoogleAccountFallback()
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
                    webView.evaluateJavascript(
                        "if (typeof window.onAndroidGoogleSignInSuccess === 'function') { window.onAndroidGoogleSignInSuccess($safeEmail, $safeDisplayName, $safeIdToken); }",
                        null
                    )
                }
            } catch (e: Exception) {
                e.printStackTrace()
                promptGoogleAccountFallback()
            }
        } else {
            promptGoogleAccountFallback()
        }
    }

    private fun promptGoogleAccountFallback() {
        val input = EditText(this).apply {
            hint = "user@gmail.com"
            inputType = InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        }
        val container = FrameLayout(this).apply {
            setPadding(50, 20, 50, 10)
            addView(input)
        }
        AlertDialog.Builder(this)
            .setTitle("Google Sign-In")
            .setMessage("Choose or enter your Google account email:")
            .setView(container)
            .setPositiveButton("Sign In") { _, _ ->
                val email = input.text.toString().trim()
                if (email.isNotEmpty() && email.contains("@")) {
                    val name = email.substringBefore("@")
                    val safeEmail = org.json.JSONObject.quote(email)
                    val safeName = org.json.JSONObject.quote(name)
                    webView.evaluateJavascript(
                        "if (typeof window.onAndroidGoogleSignInSuccess === 'function') { window.onAndroidGoogleSignInSuccess($safeEmail, $safeName); }",
                        null
                    )
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Make window edge-to-edge
        WindowCompat.setDecorFitsSystemWindows(window, false)

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )

            // Register Native JavaScript Bridge for Google Sign-In
            addJavascriptInterface(AndroidBridge(), "AndroidBridge")

            // Real native app behavior: smooth scrolling with dark background
            overScrollMode = android.view.View.OVER_SCROLL_IF_CONTENT_SCROLLS
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            setBackgroundColor(android.graphics.Color.parseColor("#171210"))

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = true
                allowContentAccess = true
                // Required: lets JavaScript running in file:///android_asset/ issue fetch()
                // calls to the remote HTTPS backend (habbittracker-1.onrender.com).
                // Android WebView sends Origin: null for file-scheme pages, which the server
                // now explicitly allows. Planned migration: replace file:// loading with
                // WebViewAssetLoader (https://appassets.androidplatform.net/) to remove
                // the need for these two settings entirely — see TASK: WebViewAssetLoader.
                @Suppress("DEPRECATION")
                allowFileAccessFromFileURLs = true
                @Suppress("DEPRECATION")
                allowUniversalAccessFromFileURLs = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                useWideViewPort = true
                loadWithOverviewMode = true
                builtInZoomControls = false
                displayZoomControls = false
                cacheMode = WebSettings.LOAD_DEFAULT
                mediaPlaybackRequiresUserGesture = false
                // Standard chrome UA helps with OAuth & Web Features compatibility
                userAgentString = userAgentString.replace("; wv", "")
            }

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val url = request?.url?.toString() ?: return false
                    // Handle external links in system browser
                    if (url.startsWith("http://") || url.startsWith("https://")) {
                        if (!url.contains("file:///android_asset")) {
                            try {
                                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                                startActivity(intent)
                                return true
                            } catch (e: Exception) {
                                e.printStackTrace()
                            }
                        }
                    }
                    return false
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
            webView.loadUrl("file:///android_asset/index.html")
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
