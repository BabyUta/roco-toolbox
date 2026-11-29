package com.roco.capture

import android.content.ContentValues
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException

/**
 * 纯外壳：整个界面就是网页（与 PC 端「打开网页操作」完全一致）。
 *
 * 原生侧只提供 5 件事，其余全部交给 assets/web 里的同一套 H5：
 *   1. 全屏 WebView + 资产加载（WebViewAssetLoader）
 *   2. VPN 授权（VpnService.prepare 必须从 Activity 发起）
 *   3. 抓包服务的启停 + 把抓到的 pcap 以 /pcap.bin 交给页面
 *   4. **抓包字节实时推给网页**（[LiveFeed]）—— 网页才能边玩边解析（草系徽章悬浮提示）
 *   5. **游戏内悬浮提示**（[Overlay]）+ 提示音，以及把解析结果 JSON 保存到手机
 *
 * 抓包目标固定为 [CaptureVpnService.TARGET_PACKAGE]，不再需要用户选择应用。
 */
class MainActivity : AppCompatActivity() {

    companion object {
        private const val HOME_URL = "https://appassets.androidplatform.net/assets/web/index.html"

        /**
         * `HOME_URL` 的 host —— 用来区分「站内页面」与「站外链接」。
         * 站内的一律留在 WebView 里（要走热更新覆盖层），站外的交给系统浏览器。
         */
        private const val HOME_HOST = "appassets.androidplatform.net"

        /** `HOME_URL` 里那段路径前缀 —— 热更新做路径分发时用来剥离 */
        private const val WEB_PATH_PREFIX = "/assets/web/"

        /** 保存到公共目录时的子文件夹名 */
        private const val EXPORT_DIR_NAME = "Re洛克工具箱"
    }

    private lateinit var webView: WebView

    /** 抓包结束后暂存的 pcap 字节（供页面通过 /pcap.bin 取走） */
    @Volatile
    private var pcapBytes: ByteArray? = null

    /** 最近一次保存的 JSON 路径（供界面展示） */
    @Volatile
    private var lastSavedPath: String? = null

    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    /** 提示音播放器（一次一个；播完自动释放） */
    private var alertPlayer: MediaPlayer? = null

    /** 申请「悬浮窗」权限（系统设置页）；返回时**重新查一遍**实际结果 */
    private val overlayLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { _ ->
        // ⚠ 这个设置页**不保证**回 RESULT_OK（各 ROM 不一），所以只认 canDrawOverlays 的实测值
        val ok = Overlay.canDraw(this)
        Diag.log("[overlay] 授权返回：canDrawOverlays=$ok")
        eval("window.__rocoOverlayResult && window.__rocoOverlayResult($ok);")
    }

    private val assetLoader: WebViewAssetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    private val vpnLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val ok = result.resultCode == RESULT_OK
        eval("window.__rocoVpnResult && window.__rocoVpnResult($ok);")
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = filePathCallback
        filePathCallback = null
        var uris: Array<Uri>? = null
        if (result.resultCode == RESULT_OK) {
            val data = result.data
            val single = data?.data
            val clip = data?.clipData
            uris = when {
                single != null -> arrayOf(single)
                clip != null -> Array(clip.itemCount) { clip.getItemAt(it).uri }
                else -> null
            }
        }
        cb?.onReceiveValue(uris)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        webView = findViewById(R.id.webView)
        applySystemBarInsets()
        setupWebView()
        HotUpdater.init(this)
        LiveFeed.attach(webView)
        webView.loadUrl(HOME_URL)
        // 后台检查一次网页资源更新（不挡首屏；**下次启动生效**）。见 HotUpdater 的类注释。
        HotUpdater.checkAsync(this, force = false)
    }

    /**
     * 本 App 在前台时不用悬浮窗（结果页自己就看得见那些信息）。
     * ⚠ 用 onResume/onPause 而不是 onStart/onStop：弹权限设置页时也要让位。
     */
    override fun onResume() {
        super.onResume()
        Overlay.setAppForeground(this, true)
    }

    override fun onPause() {
        Overlay.setAppForeground(this, false)
        super.onPause()
    }

    /**
     * 处理系统栏遮挡（顶部不要被通知栏压住）。
     *
     * Android 15（API 35）起，只要 targetSdk ≥ 35 就**强制 edge-to-edge**：
     * 窗口会延伸到状态栏与导航栏下面，`setDecorFitsSystemWindows(true)` 会被系统忽略。
     * 因此必须自己把系统栏的 insets 变成留白，否则网页最上面一段就被通知栏盖住了。
     *
     * 做法：把「状态栏 + 导航栏 + 刘海」的 insets 作为根布局的 padding，
     * 让 WebView 落在安全区内；底部同时考虑输入法 insets，避免键盘遮住搜索框。
     */
    private fun applySystemBarInsets() {
        val root = findViewById<View>(R.id.root)

        // 显式声明由我们自己处理 insets（低版本也保持一致行为）
        WindowCompat.setDecorFitsSystemWindows(window, false)

        // 网页是浅色底，状态栏/导航栏图标要用深色才看得清
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = true
        controller.isAppearanceLightNavigationBars = true

        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            insets   // 不消费，继续向下分发
        }
        ViewCompat.requestApplyInsets(root)
    }

    // ------------------------------------------------------------ WebView

    private fun setupWebView() {
        WebView.setWebContentsDebuggingEnabled(true)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true                   // result 页依赖 localStorage
            allowFileAccess = true
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false

            // 关掉 HTTP 缓存。
            // 本页是经 WebViewAssetLoader 以 https://appassets.androidplatform.net/…
            // 这个**伪 HTTPS 源**加载的，所以 WebView 会像对待普通网站一样缓存 js/css。
            // 改了 assets 里的 js 而 index.html 里的 ?v= 版本号没跟着改时，
            // URL 不变 → 命中缓存 → APK 里明明是新代码，App 里却是旧的（极难排查）。
            // 资源全在包里，缓存没有任何收益，直接关掉，省掉这一整类问题。
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        webView.addJavascriptInterface(NativeBridge(), "RocoNative")
        webView.webViewClient = object : WebViewClient() {

            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url ?: return null
                val path = url.path
                if (path != null && path.endsWith("/pcap.bin")) {
                    val bytes = pcapBytes ?: ByteArray(0)
                    return WebResourceResponse(
                        "application/octet-stream", null, ByteArrayInputStream(bytes)
                    )
                }
                // 热更新覆盖层优先，没命中就回退内置 assets。
                // ⚠ js/android-bridge.js 在 HotUpdater.LOCAL_ONLY 里被永久排除
                //   （它与原生接口版本绑定，热更会崩）。
                if (path != null) hotResponse(path)?.let { return it }
                return assetLoader.shouldInterceptRequest(url)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                // ⚠ 换了页面（index ↔ result / 刷新）就重置实时推流：新页面的 liveParser 是空的，
                //   要让它从头（含 pcap 全局头）拿一遍，否则缺头部会整段解析不出来。
                LiveFeed.attach(webView)
                eval("window.__rocoNativeReady && window.__rocoNativeReady();")
            }

            /**
             * 站外链接（下载页、功能介绍、打赏说明里的外链）交给系统浏览器打开。
             *
             * 不拦的话 WebView 会在**应用内**导航过去，用户看着就像「软件被换掉了」；
             * 而且首页那条「App 版本过旧」横幅的下载按钮正好是站外链接 ——
             * 用户点了要能真的去下载，而不是在本 App 里打开一个网页。
             *
             * ⚠ 站内的 `appassets.androidplatform.net` 一律放行（放行了才走
             *   [shouldInterceptRequest] 的热更新覆盖层），否则整套热更新会当场失效。
             */
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                if (uri.host == HOME_HOST) return false
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                    true
                } catch (e: Exception) {
                    // 没浏览器（极简系统 / 被禁用）→ 老老实实让 WebView 自己开，
                    // 至少用户还能看，按返回键也回得来（见 onBackPressed）
                    false
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                wv: WebView?,
                cb: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = cb
                return try {
                    fileChooserLauncher.launch(params!!.createIntent())
                    true
                } catch (e: Exception) {
                    filePathCallback = null
                    false
                }
            }
        }
    }

    /**
     * 热更新覆盖层：把 `/assets/web/js/engine.js` 映射到
     * `filesDir/hot/<当前版本>/js/engine.js`，命中就返回该文件。
     *
     * 返回 null = 「我这里没有」→ 调用方回退内置 assets。
     * 因为 URL 前缀和相对路径都不变，**网页侧一行都不用改**。
     */
    private fun hotResponse(path: String): WebResourceResponse? {
        if (!path.startsWith(WEB_PATH_PREFIX)) return null
        val rel = path.substring(WEB_PATH_PREFIX.length)
        if (rel.isEmpty()) return null
        val f = HotUpdater.resolve(this, rel) ?: return null
        val mime = mimeOf(rel)
        return try {
            WebResourceResponse(mime, if (isTextual(mime)) "utf-8" else null, FileInputStream(f))
        } catch (_: Exception) {
            null
        }
    }

    private fun mimeOf(name: String): String =
        when (name.substringAfterLast('.', "").lowercase()) {
            "html", "htm" -> "text/html"
            "js", "mjs" -> "application/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "ico" -> "image/x-icon"
            "woff" -> "font/woff"
            "woff2" -> "font/woff2"
            "ttf" -> "font/ttf"
            else -> "application/octet-stream"
        }

    private fun isTextual(mime: String): Boolean =
        mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json"

    private fun eval(js: String) {
        runOnUiThread { try { webView.evaluateJavascript(js, null) } catch (_: Exception) {} }
    }

    // ------------------------------------------------------------ JS 桥

    private inner class NativeBridge {

        /** 申请 VPN 授权；结果通过 window.__rocoVpnResult(ok) 异步回调 */
        @JavascriptInterface
        fun requestVpn() {
            runOnUiThread {
                val prepare = VpnService.prepare(this@MainActivity)
                if (prepare == null) {
                    eval("window.__rocoVpnResult && window.__rocoVpnResult(true);")
                } else {
                    try {
                        vpnLauncher.launch(prepare)
                    } catch (e: Exception) {
                        eval("window.__rocoVpnResult && window.__rocoVpnResult(false);")
                    }
                }
            }
        }

        @JavascriptInterface
        fun startCapture(): String {
            if (!CaptureVpnService.isTargetInstalled(packageManager)) {
                return JSONObject()
                    .put("ok", false)
                    .put("error", "没找到游戏（${CaptureVpnService.TARGET_PACKAGE}），请确认已安装")
                    .toString()
            }
            CaptureVpnService.lastFailReason = null
            pcapBytes = null
            lastSavedPath = null
            val intent = Intent(this@MainActivity, CaptureVpnService::class.java).apply {
                action = CaptureVpnService.ACTION_START
            }
            return try {
                ContextCompat.startForegroundService(this@MainActivity, intent)
                JSONObject().put("ok", true).toString()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("error", "启动失败：" + e.message).toString()
            }
        }

        /** 停止抓包；先把字节快照下来（服务 stopSelf 后实例可能被回收） */
        @JavascriptInterface
        fun stopCapture(): String {
            val svc = CaptureVpnService.current
            pcapBytes = try {
                svc?.writer?.toByteArray()
            } catch (e: Exception) {
                null
            }
            // 这一轮结束了：停实时推流、收掉悬浮提示（免得切回游戏时还挂着上一轮的信息）
            LiveFeed.stop()
            Overlay.hide(this@MainActivity)
            try {
                startService(Intent(this@MainActivity, CaptureVpnService::class.java).apply {
                    action = CaptureVpnService.ACTION_STOP
                })
            } catch (_: Exception) {
            }
            val size = pcapBytes?.size ?: 0
            return JSONObject()
                .put("ok", size > 24)
                .put("size", size)
                .toString()
        }

        @JavascriptInterface
        fun getStatus(): String {
            val svc = CaptureVpnService.current
            return JSONObject()
                .put("capturing", svc != null)
                .put("packets", svc?.writer?.packetCount() ?: 0)
                .put("bytes", svc?.writer?.size() ?: 0)
                .put("pcapSize", pcapBytes?.size ?: 0)
                .put("stats", svc?.statsLine() ?: "")
                .put("targetPkg", CaptureVpnService.TARGET_PACKAGE)
                .put("targetInstalled", CaptureVpnService.isTargetInstalled(packageManager))
                .put("savedPath", lastSavedPath ?: "")
                .put("error", CaptureVpnService.lastFailReason ?: "")
                .put("live", LiveFeed.stats())
                .put("overlay", Overlay.stats())
                .put("overlayAllowed", Overlay.canDraw(this@MainActivity))
                .toString()
        }

        /**
         * 把解析结果 JSON 保存到手机本地。
         *
         * Android 10+ 走 MediaStore 存到「下载/Re洛克工具箱」（免存储权限，文件管理器可见）；
         * 更低版本写到应用外部私有目录（同样免权限）。
         */
        @JavascriptInterface
        fun saveExport(filename: String?, json: String?): String {
            if (json.isNullOrEmpty()) {
                return JSONObject().put("ok", false).put("error", "内容为空").toString()
            }
            val name = sanitizeName(filename)
            return try {
                val path = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    saveToDownloads(name, json)
                } else {
                    saveToAppExternal(name, json)
                }
                lastSavedPath = path
                Diag.log("已保存 JSON：$path（${json.length} 字符）")
                JSONObject().put("ok", true).put("path", path).toString()
            } catch (e: Exception) {
                Diag.log("保存 JSON 失败: ${e.message}")
                JSONObject().put("ok", false).put("error", e.message ?: "写入失败").toString()
            }
        }

        /** 诊断日志（用于把问题现象贴回来定位） */
        @JavascriptInterface
        fun getLog(): String = Diag.dump()

        // ------------------------------------------------------ 实时推流（边玩边解析）

        /**
         * 开始把抓到的字节实时推给网页（安卓版的「订阅 SSE」）。
         *
         * @param fromBeginning true = 网页的解析器是**新建的**，要从 pcap 全局头开始推。
         *                      网页重建了解析器（开始新一轮抓包）时必须传 true；
         *                      只是页面恢复（bfcache）时传 false —— 否则字节会重复喂。
         */
        @JavascriptInterface
        fun liveStart(fromBeginning: Boolean): String {
            LiveFeed.start(fromBeginning)
            Diag.log("[live] 网页开始接收实时数据（fromBeginning=$fromBeginning）")
            return JSONObject().put("ok", true).put("stats", LiveFeed.stats()).toString()
        }

        @JavascriptInterface
        fun liveStop(): String {
            LiveFeed.stop()
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun getLiveStats(): String =
            JSONObject()
                .put("live", LiveFeed.stats())
                .put("overlay", Overlay.stats())
                .put("overlayAllowed", Overlay.canDraw(this@MainActivity))
                .toString()

        // ------------------------------------------------------ 游戏内悬浮提示

        /**
         * 确保有「悬浮窗」权限。没有就拉起系统设置页，结果用
         * `window.__rocoOverlayResult(ok)` 回调（各 ROM 的返回码不可信，回去后实测）。
         */
        @JavascriptInterface
        fun overlayEnsure(): String {
            val ok = Overlay.canDraw(this@MainActivity)
            if (!ok) {
                runOnUiThread {
                    if (!launchOverlaySettings()) {
                        eval("window.__rocoOverlayResult && window.__rocoOverlayResult(false);")
                    }
                }
            }
            return JSONObject().put("ok", ok).put("canDraw", ok).toString()
        }

        /** 更新悬浮提示内容；`{"show":false}` = 隐藏 */
        @JavascriptInterface
        fun overlayUpdate(json: String?) {
            Overlay.update(this@MainActivity, json)
        }

        @JavascriptInterface
        fun overlayHide() {
            Overlay.hide(this@MainActivity)
        }

        /**
         * 播一次提示音。⚠ 网页里的 `<audio>` 在**后台页面会被 WebView 停掉**，
         * 所以安卓端固定用原生播放（前台是游戏，提示音必须可靠）。
         */
        @JavascriptInterface
        fun alertSound(url: String?) {
            val u = url?.trim()
            if (u.isNullOrEmpty() || !u.startsWith("http")) return
            runOnUiThread { playAlert(u) }
        }

        @JavascriptInterface
        fun clearLog() {
            Diag.clear()
        }

        /** 网页资源热更新的状态：版本 / 是否在用覆盖层 / 上次检查结果 */
        @JavascriptInterface
        fun getHotStatus(): String = HotUpdater.statusJson(this@MainActivity)

        /**
         * 手动检查一次更新（忽略 1 小时节流）。
         * 异步的 —— 返回的是**检查前**的状态快照，结果要稍后再读 [getHotStatus]。
         */
        @JavascriptInterface
        fun checkHotUpdate(): String {
            HotUpdater.checkAsync(this@MainActivity, force = true)
            return HotUpdater.statusJson(this@MainActivity)
        }

        @JavascriptInterface
        fun toast(msg: String?) {
            if (msg.isNullOrBlank()) return
            runOnUiThread { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show() }
        }
    }

    // ------------------------------------------------------------ 悬浮窗 / 提示音

    /** 拉起「显示在其他应用上层」的设置页；都拉不起来返回 false */
    private fun launchOverlaySettings(): Boolean {
        val tries = listOf(
            Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")),
            Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION),
            Intent(Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS)
        )
        for (intent in tries) {
            try {
                overlayLauncher.launch(intent)
                Diag.log("[overlay] 已拉起授权页：${intent.action}")
                return true
            } catch (_: Exception) {
            }
        }
        Diag.log("[overlay] 本机没有可用的悬浮窗授权页")
        return false
    }

    /**
     * 播一次提示音（原生 MediaPlayer，走通知音量）。
     * ⚠ 用 `prepareAsync()`：网络音频准备要时间，绝不能卡 UI 线程。
     */
    private fun playAlert(url: String) {
        try { alertPlayer?.release() } catch (_: Exception) {}
        alertPlayer = null
        try {
            val mp = MediaPlayer()
            mp.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
            mp.setDataSource(url)
            mp.setOnPreparedListener { p -> try { p.start() } catch (_: Exception) {} }
            mp.setOnCompletionListener { p ->
                try { p.release() } catch (_: Exception) {}
                if (alertPlayer === p) alertPlayer = null
            }
            mp.setOnErrorListener { p, _, _ ->
                try { p.release() } catch (_: Exception) {}
                if (alertPlayer === p) alertPlayer = null
                Diag.log("[sound] 播放出错：$url")
                true
            }
            mp.prepareAsync()
            alertPlayer = mp
        } catch (e: Exception) {
            Diag.log("[sound] 播放失败：${e.message}")
        }
    }

    override fun onDestroy() {
        try { alertPlayer?.release() } catch (_: Exception) {}
        alertPlayer = null
        super.onDestroy()
    }

    // ------------------------------------------------------------ 文件保存

    private fun sanitizeName(raw: String?): String {
        var n = (raw ?: "").trim()
        if (n.isEmpty()) n = "洛克王国_全部数据_" + System.currentTimeMillis() + ".json"
        // 去掉路径分隔符与 Windows/Android 都不允许的字符
        n = n.replace(Regex("[\\\\/:*?\"<>|]"), "_")
        if (!n.endsWith(".json", ignoreCase = true)) n += ".json"
        return n
    }

    /** Android 10+：写入公共「下载」目录，不需要任何存储权限 */
    private fun saveToDownloads(name: String, content: String): String {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, "application/json")
            put(
                MediaStore.MediaColumns.RELATIVE_PATH,
                Environment.DIRECTORY_DOWNLOADS + File.separator + EXPORT_DIR_NAME
            )
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val resolver = contentResolver
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IOException("无法在下载目录创建文件")
        try {
            resolver.openOutputStream(uri)?.use { it.write(content.toByteArray(Charsets.UTF_8)) }
                ?: throw IOException("无法打开输出流")
        } catch (e: Exception) {
            try { resolver.delete(uri, null, null) } catch (_: Exception) {}
            throw e
        }
        values.clear()
        values.put(MediaStore.MediaColumns.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
        return "下载/$EXPORT_DIR_NAME/$name"
    }

    /** Android 9 及以下：写到应用外部私有目录（免权限，路径随卸载清除） */
    private fun saveToAppExternal(name: String, content: String): String {
        val dir = File(getExternalFilesDir(null), EXPORT_DIR_NAME)
        if (!dir.exists() && !dir.mkdirs()) throw IOException("无法创建目录")
        val f = File(dir, name)
        f.writeText(content, Charsets.UTF_8)
        return f.absolutePath
    }

    @Deprecated("旧版返回键处理保留为兜底")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }
}
