# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.kts.

# =============================================
# WebView JavaScript Bridge (CRITICAL)
# =============================================
# Keep the AndroidBridge class and all its @JavascriptInterface methods
# so the JS in index.html can call them via window.AndroidBridge.*
-keepclassmembers class com.example.habittracker.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface *;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface *;
}

# =============================================
# Kotlin & Coroutines
# =============================================
-keepclassmembers class kotlinx.coroutines.** { *; }
-dontwarn kotlinx.coroutines.**

# =============================================
# Hilt / Dagger
# =============================================
-keepclassmembers class dagger.** { *; }
-keep class dagger.** { *; }
-dontwarn dagger.**

# =============================================
# Room Database
# =============================================
-keep class * extends androidx.room.RoomDatabase
-keep @androidx.room.Entity class *
-dontwarn androidx.room.**

# =============================================
# Kotlinx Serialization
# =============================================
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keepclasseswithmembers class kotlinx.serialization.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# =============================================
# General Android
# =============================================
-keepattributes SourceFile,LineNumberTable
-keep public class * extends android.app.Activity
-keep public class * extends android.app.Application
-keep public class * extends android.app.Service
-keep public class * extends android.content.BroadcastReceiver
