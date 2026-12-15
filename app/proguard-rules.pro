# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.kts.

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
# Android WebView JavaScript Bridge (R8 Keep)
# =============================================
-keepattributes JavascriptInterface
-keep class com.example.habittracker.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class com.example.habittracker.MainActivity$AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}

# =============================================
# General Android
# =============================================
-keepattributes SourceFile,LineNumberTable
-keep public class * extends android.app.Activity
-keep public class * extends android.app.Application
-keep public class * extends android.app.Service
-keep public class * extends android.content.BroadcastReceiver
