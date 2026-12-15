# Decision 0015: Android WebView, URL Allowlist, Network Config, and Backup Hardening

## Status
Accepted

## Context
A security review of the Android WebView shell ([MainActivity.kt](file:///c:/Users/ASUS/Desktop/HabbitTracker/app/src/main/java/com/example/habittracker/MainActivity.kt), [AndroidManifest.xml](file:///c:/Users/ASUS/Desktop/HabbitTracker/app/src/main/AndroidManifest.xml), and [network_security_config.xml](file:///c:/Users/ASUS/Desktop/HabbitTracker/app/src/main/res/xml/network_security_config.xml)) found six high-risk flaws:
1. **Over-permissive WebSettings**: `allowFileAccess`, `allowContentAccess`, `allowFileAccessFromFileURLs`, `allowUniversalAccessFromFileURLs`, and `MIXED_CONTENT_ALWAYS_ALLOW` were enabled even though the app serves assets over `https://appassets.androidplatform.net` via `WebViewAssetLoader`.
2. **Release remote debugging**: `WebView.setWebContentsDebuggingEnabled(true)` ran unconditionally in release builds.
3. **Substring URL matching**: `shouldOverrideUrlLoading` used `url.contains("habbittracker-1.onrender.com")` and `url.contains("accounts.google.com")`, allowing attacker URLs like `https://evil.com/?habbittracker-1.onrender.com` to load inside the WebView with `AndroidBridge` exposed.
4. **Backup & cleartext contradictions**: `android:allowBackup="true"` allowed backing up WebView `localStorage` session tokens, and `android:usesCleartextTraffic="true"` contradicted `network_security_config.xml`.
5. **Unverified manual email fallback dialog**: `promptGoogleAccountFallback()` let any user type any arbitrary email address into an `AlertDialog` and establish a local session without cryptographic proof.
6. **Startup cache thrashing**: `webView.clearCache(true)` and `WebSettings.LOAD_NO_CACHE` degraded startup performance unnecessarily.

## Decision
1. **Hardened WebView Settings**: Set `allowFileAccess = false`, `allowContentAccess = false`, removed `allowFileAccessFromFileURLs` and `allowUniversalAccessFromFileURLs`, set `mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW`, and removed `webView.clearCache(true)` / `LOAD_NO_CACHE`.
2. **Debug-Only Remote Debugging**: Gated `WebView.setWebContentsDebuggingEnabled(...)` on `(applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0`.
3. **Exact HTTPS Host Allowlist & Bridge Origin Verification**:
   - `shouldOverrideUrlLoading` parses `Uri`, requires `scheme == "https"` and exact `host in {appassets.androidplatform.net, habbittracker-1.onrender.com}`. All other HTTP/HTTPS links open in the external browser; all other schemes (`file://`, `javascript:`, `intent:`, etc.) are blocked.
   - `AndroidBridge` methods (`signInWithGoogle`, `triggerGoogleSignIn`) verify `isTrustedOrigin(webView.url)` before invoking native sign-in.
4. **Manifest & Split Network Security Config**:
   - Set `android:allowBackup="false"` and removed `android:usesCleartextTraffic="true"` in `AndroidManifest.xml`.
   - Restricted `app/src/main/res/xml/network_security_config.xml` to HTTPS-only (`cleartextTrafficPermitted="false"`), and moved local dev loopback cleartext (`localhost`, `10.0.2.2`) to debug-only `app/src/debug/res/xml/network_security_config.xml`.
5. **Removed Manual Email Fallback Dialog**: Deleted `promptGoogleAccountFallback()` and replaced credential errors with a safe `notifyGoogleSignInError()` toast + web toast notification.

## Consequences
- Untrusted external URLs cannot load inside the WebView or invoke `AndroidBridge`.
- Release APKs disable WebView remote debugging, cleartext HTTP, file-URL universal access, and ADB/cloud backup of `localStorage` tokens.
- Google Sign-In on Android strictly requires a verified `GoogleIdTokenCredential` from Android Credential Manager.
