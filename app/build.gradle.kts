import java.io.FileInputStream
import java.util.Properties

plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.android)
  alias(libs.plugins.compose.compiler)
  alias(libs.plugins.kotlin.serialization)
  alias(libs.plugins.kotlin.kapt)
  alias(libs.plugins.hilt.android)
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
      compose = true
      aidl = false
      buildConfig = false
      shaders = false
    }
}

tasks.register<Copy>("syncWebAssets") {
    description = "Automatically sync web files into Android assets before build"
    from(rootDir) {
        include("index.html", "login.html", "sw.js", "manifest.json", "icon-192.png", "icon-512.png")
    }
    into(file("src/main/assets"))
}

tasks.named("preBuild") {
    dependsOn("syncWebAssets")
}


dependencies {
  val composeBom = platform(libs.androidx.compose.bom)
  implementation(composeBom)
  androidTestImplementation(composeBom)

  // Core Android dependencies
  implementation(libs.androidx.core.ktx)
  implementation(libs.androidx.lifecycle.runtime.ktx)
  implementation(libs.androidx.activity.compose)

  // Arch Components
  implementation(libs.androidx.lifecycle.runtime.compose)
  implementation(libs.androidx.lifecycle.viewmodel.compose)

  // Compose
  implementation(libs.androidx.compose.ui)
  implementation(libs.androidx.compose.ui.tooling.preview)
  implementation(libs.androidx.compose.material3)
  // Tooling
  debugImplementation(libs.androidx.compose.ui.tooling)
  // Instrumented tests
  androidTestImplementation(libs.androidx.compose.ui.test.junit4)
  debugImplementation(libs.androidx.compose.ui.test.manifest)

  // Local tests: jUnit, coroutines, Android runner
  testImplementation(libs.junit)
  testImplementation(libs.kotlinx.coroutines.test)

  // Instrumented tests: jUnit rules and runners
  androidTestImplementation(libs.androidx.test.core)
  androidTestImplementation(libs.androidx.test.ext.junit)
  androidTestImplementation(libs.androidx.test.runner)
  androidTestImplementation(libs.androidx.test.espresso.core)

  // Navigation
  implementation(libs.androidx.navigation.compose)

  // Room DB
  implementation(libs.room.runtime)
  implementation(libs.room.ktx)
  add("kapt", libs.room.compiler)

  // Hilt DI
  implementation(libs.hilt.android)
  add("kapt", libs.hilt.compiler)
  implementation(libs.androidx.hilt.navigation.compose)

  // WorkManager
  implementation(libs.work.runtime.ktx)

  // DataStore
  implementation(libs.datastore.preferences)

  // Kotlinx Serialization
  implementation(libs.kotlinx.serialization.json)

  // Material Icons Extended
  implementation(libs.androidx.compose.material.icons.extended)


  // Google Credential Manager & Identity
  implementation("androidx.credentials:credentials:1.3.0")
  implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
  implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")

  // AndroidX WebKit for WebViewAssetLoader & modern secure WebView asset serving
  implementation("androidx.webkit:webkit:1.12.1")
}
