# 本工程未开启混淆（isMinifyEnabled = false），此文件保留占位。
# 若将来开启混淆，WebView 里的 JS 桥需要保留：
# -keepclassmembers class com.roco.capture.MainActivity$NativeBridge {
    public *;
}
-keepattributes JavascriptInterface
