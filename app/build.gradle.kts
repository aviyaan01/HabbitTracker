import java.io.FileInputStream
import java.util.Properties

plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.android)
}

android {
    namespace = "com.example.habittracker"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.example.habittracker"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    val keystorePropertiesFile = rootProject.file("keystore.properties")
    val keystoreProperties = Properties()
    if (keystorePropertiesFile.exists()) {
        keystoreProperties.load(FileInputStream(keystorePropertiesFile))
    }

    signingConfigs {
        create("release") {
            val keyStorePath = System.getenv("KEYSTORE_FILE") ?: keystoreProperties.getProperty("storeFile")
            storeFile = if (!keyStorePath.isNullOrBlank()) {
                val f = file(keyStorePath)
                if (f.exists()) f else file("../$keyStorePath")
            } else {
                val defaultKeystore = file("../habbittracker-release.jks")
                if (defaultKeystore.exists()) defaultKeystore else null
            }
            storePassword = System.getenv("KEYSTORE_STORE_PASSWORD") ?: keystoreProperties.getProperty("storePassword")
            keyAlias = System.getenv("KEYSTORE_KEY_ALIAS") ?: keystoreProperties.getProperty("keyAlias")
            keyPassword = System.getenv("KEYSTORE_KEY_PASSWORD") ?: keystoreProperties.getProperty("keyPassword")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.getByName("release")
        }
    }

    packaging {
      resources {
        excludes += "/META-INF/{AL2.0,LGPL2.1}"
      }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
      compose = false
      aidl = false
      buildConfig = false
      shaders = false
    }
}

tasks.register<Copy>("syncWebAssets") {
    description = "Automatically sync web files into Android assets before build"
    from(rootDir) {
        include(
            "index.html",
            "login.html",
            "sw.js",
            "manifest.json",
            "icon-192.png",
            "icon-512.png",
            "css/tokens.css",
            "css/app.css",
            "css/login.css",
            "fonts/HindSiliguri-400.woff2",
            "fonts/HindSiliguri-600.woff2",
            "assets/icons.svg",
            "js/auth-guard.js",
            "js/app.js",
            "js/login-guard.js",
            "js/auth.js"
        )
    }
    into(file("src/main/assets"))
}

tasks.named("preBuild") {
    dependsOn("syncWebAssets")
}

dependencies {
  // Core Android dependencies
  implementation(libs.androidx.core.ktx)
  implementation(libs.androidx.activity.ktx)
  implementation(libs.androidx.lifecycle.runtime.ktx)

  // Local unit tests
  testImplementation(libs.junit)

  // Google Credential Manager & Identity
  implementation("androidx.credentials:credentials:1.3.0")
  implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
  implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")

  // AndroidX WebKit for WebViewAssetLoader & modern secure WebView asset serving
  implementation("androidx.webkit:webkit:1.12.1")
}
