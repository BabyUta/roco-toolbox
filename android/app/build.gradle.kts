import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    // AGP 9 起 Kotlin 编译内置，不再应用 org.jetbrains.kotlin.android
    // （重复应用会报：Cannot add extension with name 'kotlin'）
    id("com.android.application")
}

android {
    namespace = "com.roco.capture"
    compileSdk = 37
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "com.roco.capture"
        minSdk = 24
        targetSdk = 36
        versionCode = 2
        versionName = "4.1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // 网页资源不压缩，避免 assets 里的 js/html 被处理
    androidResources {
        noCompress += listOf("pcap", "json")
    }
}

// AGP 9 已移除 android.kotlinOptions{}，jvmTarget 改由 kotlin 扩展配置
kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
}
