import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val keystoreProps = Properties()
val keystorePropsFile = sequenceOf(
    System.getenv("NEXUS_KEYSTORE_PROPERTIES")?.let { file(it) },
    file("${System.getProperty("user.home")}/.nexus-signing/keystore.properties"),
    rootProject.file("keystore.properties"),
).firstOrNull { it != null && it.exists() }
if (keystorePropsFile != null) {
    FileInputStream(keystorePropsFile).use { keystoreProps.load(it) }
}

android {
    namespace = "com.nexus.brawl"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.nexus.brawl"
        minSdk = 26
        targetSdk = 34
        versionCode = 278
        versionName = "1.404.02"
    }

    signingConfigs {
        create("release") {
            val sf = System.getenv("NEXUS_KEYSTORE_FILE") ?: keystoreProps.getProperty("storeFile")
            val sp = System.getenv("NEXUS_KEYSTORE_PASSWORD") ?: keystoreProps.getProperty("storePassword")
            val ka = System.getenv("NEXUS_KEY_ALIAS") ?: keystoreProps.getProperty("keyAlias")
            val kp = System.getenv("NEXUS_KEY_PASSWORD") ?: keystoreProps.getProperty("keyPassword")
            if (!sf.isNullOrBlank() && file(sf).exists() && !sp.isNullOrBlank() && !ka.isNullOrBlank() && !kp.isNullOrBlank()) {
                storeFile = file(sf)
                storePassword = sp
                keyAlias = ka
                keyPassword = kp
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            val rel = signingConfigs.findByName("release")
            val requireSigning = System.getenv("REQUIRE_RELEASE_SIGNING") == "true"
            if (rel?.storeFile != null) {
                signingConfig = rel
            } else if (requireSigning) {
                throw GradleException(
                    "Release signing secrets are required when REQUIRE_RELEASE_SIGNING=true. " +
                        "Configure NEXUS_KEYSTORE_FILE, NEXUS_KEYSTORE_PASSWORD, NEXUS_KEY_ALIAS, and NEXUS_KEY_PASSWORD."
                )
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    androidResources {
        noCompress += listOf("wasm")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.webkit:webkit:1.11.0")
}
