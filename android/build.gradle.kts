// 顶层构建脚本。
// 版本组合说明：AGP 9.2.1 + Gradle 9.4.1 + JDK 17（AS 绑定的是 JBR 21）。
//
// 为什么必须用 AGP 9.x：本机 SDK 只装了 platforms;android-37.0。
// Android 16 之后 SDK 引入次版本号，基础平台的目录名带 ".0" 后缀，
// 而 AGP 8.x 的 AndroidVersion 没有次版本号字段，只会去找
// platforms;android-37，于是报 "Failed to find Platform SDK with path: platforms;android-37"。
// 官方要求：API 37.0 最低 AGP 9.1.1 + Gradle 9.3.1；AGP 9.2 最低 Gradle 9.4.1。
//
// 另外 AGP 9 起 Kotlin 支持内置（KGP 2.3.10 由 AGP 自带），
// 不再声明 org.jetbrains.kotlin.android。
plugins {
    id("com.android.application") version "9.2.1" apply false
}
