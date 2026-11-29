package com.roco.capture

import android.content.Context
import android.os.Build
import android.system.Os
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 网页资源热更新：**不用重新发 APK 就能更新网页部分**（数据 / UI / engine.js）。
 *
 * ## 它解决的矛盾
 *
 * 网页资源以前全在 `assets/web/` 里，改一行 js 也得让所有人重装 APK。
 * 而 `Home_URL` 是 `https://appassets.androidplatform.net/…` 这个**伪 HTTPS 源**，
 * 想靠 WebView 的 HTTP 缓存自动更新是不可能的 —— 版本对不上就永远命中旧缓存。
 *
 * ## 做法：assets 兜底 + 远程差量覆盖层
 *
 * ```
 * 启动 → 先用 assets 渲染（秒开、离线可用）
 *      → 后台拉 https://roco.lua.hk/version.json 比对版本
 *      → 只把「和内置版本不一样」的文件下到 filesDir/hot/<版本>/
 *      → 全部下载 + 校验通过才写 current 指针（原子切换）
 *      → 下次启动生效；失败则回滚，继续用旧目录
 * ```
 *
 * `filesDir/hot/<版本>/` 是**覆盖层**：里面只放「与内置 assets 不同」的文件。
 * 读取时优先它、没有再回退 assets（见 [resolve]），所以
 * **与内置一致的文件既不下载、也不复制**，一次更新通常只有几百 KB。
 *
 * ## 三条硬约束
 *
 * 1. **`js/android-bridge.js` 永不热更**（见 [LOCAL_ONLY]）—— 它调 `RocoNative.*`，
 *    与原生接口版本强绑定；远程下发了新版而本机 APK 还没有那个方法 → 直接崩。
 * 2. 远程必须 **https**（本页是 https 伪源，http 会被 mixed content 拦掉）。
 * 3. **加原生方法时只 +1 [NATIVE_API_VERSION]，别去抬清单里的 `minNativeVersion`。**
 *    后者是**硬门禁**：一旦 > 本机 [NATIVE_API_VERSION]，[checkNow] 会**整块 return、
 *    一个文件都不下**，只把理由写进 `lastResult` —— 而旧 APK 的界面**没有任何地方读它**，
 *    用户那边就是「App 打开跟以前一模一样，什么都不提示」。更要命的是：更新被自己挡住了，
 *    就再没有渠道把提示送进去（死循环）。所以「请更新 App」这句话只能由**网页**来说 ——
 *    见 `web/js/native-update-notice.js`（读 [statusJson] 的 `nativeApi` 自己判断）。
 *    ⚠ 2026-09-29 之前两者混用一个常量，一次原生接口 +1 就让所有旧 APK 静默冻死、
 *      连数据 / 样式 / UI 修复都拿不到 —— 用户的原话是「安卓端热更好像失效」。
 *
 * ## 安全边界（说明白，别当它是万能的）
 *
 * 走的是 https + 清单里的 md5 校验。md5 与文件来自**同一个响应**，所以它能防
 * 「传输损坏 / 半截文件」，**防不住服务器被入侵或 CDN 投毒**。
 * 对个人工具够用；若要防篡改，需要给清单加签名（未实现）。
 */
object HotUpdater {

    /** 网页资源站 —— 与 PC 端是同一套 `web/`，目录结构完全一致 */
    private const val BASE_URL = "https://roco.lua.hk/"

    /**
     * 本 APK 提供的**原生接口版本**。
     * ⚠ **改动 NativeBridge 的方法签名 / 增删方法时必须 +1**，并同步改
     * `gen-hot-manifest.js` 的 `NATIVE_API_VERSION` 与
     * `web/js/native-update-notice.js` 的 `NEED_NATIVE_API`（三处必须一致；
     * `tools/checks/nativeapi-check.js` 会拦住不一致）。
     * ⚠ 只 +1 这里，**不要**跟着抬清单里的 `minNativeVersion`（见类注释第 3 条）。
     *
     * 2 = 新增实时推流（`liveStart` / `liveStop` / `__rocoPcapChunk`）、
     *     游戏内悬浮提示（`overlayEnsure` / `overlayUpdate` / `overlayHide` / `__rocoOverlayResult`）、
     *     原生提示音（`alertSound`）、`getLiveStats`。
     */
    const val NATIVE_API_VERSION = 2

    /**
     * App 下载页 —— 给网页那条「App 版本过旧」横幅用（也兜底 `statusJson` 里的 `appUpdateUrl`）。
     */
    const val APP_UPDATE_URL = "https://roco.lua.hk/download/"

    /** 与原生接口绑定、**永不热更**的文件（改了必须发版） */
    private val LOCAL_ONLY = setOf("js/android-bridge.js")

    private const val MANIFEST = "version.json"
    private const val HOT_DIR = "hot"
    private const val CURRENT_FILE = "current"
    private const val LAST_CHECK_FILE = ".last-check"

    /** 每个版本目录里留一份当时的远程清单，用来跟「内置清单」比时间戳 */
    private const val HOT_MANIFEST = ".manifest.json"

    private const val CURRENT_FILE_TMP = "$CURRENT_FILE.tmp"
    private const val ASSET_WEB_DIR = "web"

    /**
     * 检查节流：这段时间内不重复拉清单。
     *
     * 清单只有 ~21KB，请求很轻，所以刻意设得短 —— **改完网页重启 App 就能生效**。
     * 设成 1 小时的话，「我刚改完怎么没变」会变成一个反复出现的困惑。
     */
    private const val CHECK_INTERVAL_MS = 60L * 1000L
    private const val CONNECT_TIMEOUT_MS = 10_000
    private const val READ_TIMEOUT_MS = 20_000

    private val running = AtomicBoolean(false)

    /** 当前生效的热更新版本号；null = 用内置 assets */
    @Volatile
    var currentVersion: String? = null
        private set

    /** 最近一次检查/更新的结果（给人看的一句话） */
    @Volatile
    var lastResult: String = "尚未检查"
        private set

    /** 最近一次实际下载的字节数 */
    @Volatile
    var lastBytes: Long = 0
        private set

    /**
     * 线上网页要求的原生接口版本 > 本机时的标记（清单里的 `minNativeVersion` 命中硬门禁）。
     * 正常情况下永远是 false —— 见类注释第 3 条。
     */
    @Volatile
    var needsAppUpdate: Boolean = false
        private set

    /** 硬门禁命中的话，线上要的是几（给网页显示用） */
    @Volatile
    var requiredNativeApi: Int = 0
        private set

    /** App 下载页：先给常量，拉到清单后改用清单里的 `appUpdateUrl` */
    @Volatile
    var appUpdateUrl: String = APP_UPDATE_URL
        private set

    @Volatile
    private var builtinCache: JSONObject? = null

    // ------------------------------------------------------------ 对外接口

    /** 在 `onCreate` 里调一次：把 current 指针读进内存 */
    fun init(ctx: Context) {
        val app = ctx.applicationContext
        val v = readCurrent(app)
        // 内置版本比覆盖层新时（用户刚装了新 APK）直接忽略它 —— 只判断、不删文件，
        // 因为这里是主线程；真正的清理交给后台的 checkNow()。
        currentVersion = when {
            v == null -> null
            isStaleHot(app, v) -> null
            else -> v
        }
        lastResult = currentVersion?.let { "正在使用热更新版本 $it" } ?: "正在使用内置版本"
    }

    /**
     * 路径分发：把 `/assets/web/<rel>` 的请求交给热更新目录（若命中）。
     *
     * 返回 null 表示「我这里没有」→ 调用方回退给 `WebViewAssetLoader`（内置 assets）。
     * 因此覆盖层不需要完整文件集，缺什么就回退什么。
     */
    fun resolve(ctx: Context, rel: String): File? {
        if (rel in LOCAL_ONLY) return null
        val dir = activeDir(ctx) ?: return null
        val f = File(dir, rel)
        return if (f.isFile) f else null
    }

    /** 给网页看的状态（挂在 NativeBridge 上） */
    fun statusJson(ctx: Context): String {
        val app = ctx.applicationContext
        return JSONObject()
            .put("version", currentVersion ?: "")
            .put("builtinVersion", builtinManifest(app)?.optString("version", "") ?: "")
            .put("baseUrl", BASE_URL)
            .put("usingHot", activeDir(app) != null)
            .put("nativeApi", NATIVE_API_VERSION)
            .put("lastResult", lastResult)
            .put("lastBytes", lastBytes)
            // 下面三个给 `web/js/native-update-notice.js` 用（旧 APK 的 statusJson 里没有，
            // 那边会退化成「凭 nativeApi 判断 + 常量下载页」，所以不许删 nativeApi）
            .put("needsAppUpdate", needsAppUpdate)
            .put("requiredNativeApi", requiredNativeApi)
            .put("appUpdateUrl", appUpdateUrl)
            .toString()
    }

    /** 后台检查一次（不阻塞 UI）；[force] = true 时忽略节流（见 [CHECK_INTERVAL_MS]） */
    fun checkAsync(ctx: Context, force: Boolean) {
        if (!running.compareAndSet(false, true)) return
        val app = ctx.applicationContext
        Thread {
            try {
                checkNow(app, force)
            } catch (e: Exception) {
                lastResult = "检查失败：" + (e.message ?: e.javaClass.simpleName)
                Diag.log("[hot] $lastResult")
            } finally {
                running.set(false)
            }
        }.apply { isDaemon = true; name = "roco-hot-update" }.start()
    }

    // ------------------------------------------------------------ 主流程

    private fun checkNow(ctx: Context, force: Boolean) {
        // 0. 用户可能刚装了新 APK —— 内置版本比覆盖层还新时，覆盖层反而是「倒退」，
        //    必须整块丢弃、回退内置（否则新 APK 一装上去就显示旧的网页）。
        dropStaleHot(ctx)

        val root = hotRoot(ctx)
        if (!root.exists() && !root.mkdirs()) {
            lastResult = "无法创建热更新目录"
            return
        }
        if (!force && !shouldCheck(root)) {
            lastResult = "距上次检查不到 " + (CHECK_INTERVAL_MS / 60000) + " 分钟，跳过"
            return
        }
        markChecked(root)

        val remote = fetchManifest()
        if (remote == null) {
            lastResult = "拿不到远程清单（离线或服务器不可达），继续用当前版本"
            Diag.log("[hot] $lastResult")
            return
        }
        val remoteVersion = remote.optString("version")
        if (remoteVersion.isEmpty()) {
            lastResult = "远程清单缺少 version 字段"
            return
        }

        val builtin = builtinManifest(ctx)
        if (builtin == null) {
            Diag.log("[hot] 警告：assets/$ASSET_WEB_DIR/$MANIFEST 不存在，只能全量下载")
        }

        // 清单里的下载页（没有就用常量）—— 网页那条「App 版本过旧」横幅要用
        remote.optString("appUpdateUrl").takeIf { it.isNotEmpty() }?.let { appUpdateUrl = it }

        // ⚠ 门禁**必须**排在「版本相同」判断**之前**（2026-09-29 修的）：
        //   反过来的话，一旦本机版本恰好等于线上，就会先报「已是最新」、
        //   永远轮不到「需要更新 App」这句 —— 用户那边还是一句提示都没有。
        val minNative = remote.optInt("minNativeVersion", 0)
        if (minNative > NATIVE_API_VERSION) {
            needsAppUpdate = true
            requiredNativeApi = minNative
            lastResult = "线上网页需要更新的 App（要原生接口 $minNative，本机只有 " +
                "$NATIVE_API_VERSION），已跳过网页更新 —— 请在首页横幅里下载新版 App"
            Diag.log("[hot] $lastResult")
            return
        }
        needsAppUpdate = false
        requiredNativeApi = 0

        // 当前生效的版本：优先覆盖层，其次内置清单里的版本
        val localVersion = currentVersion
            ?: builtin?.optString("version", "")?.takeIf { it.isNotEmpty() }
        if (remoteVersion == localVersion) {
            lastResult = "已是最新（$remoteVersion）"
            return
        }

        val target = File(root, remoteVersion)
        if (target.exists()) target.deleteRecursively()
        if (!target.mkdirs()) {
            lastResult = "无法创建版本目录"
            return
        }

        val base = activeDir(ctx)
        val filesObj = remote.optJSONObject("files") ?: JSONObject()

        var downloaded = 0
        var reused = 0
        var skipped = 0
        var bytes = 0L

        try {
            for (rel in filesObj.keys().asSequence().sorted().toList()) {
                if (rel in LOCAL_ONLY) continue
                val meta = filesObj.optJSONObject(rel) ?: continue
                val wantMd5 = meta.optString("md5")
                if (wantMd5.isEmpty()) continue

                // ① 与内置 assets 一致 → 覆盖层里不需要它（读取时会回退到 assets）
                if (wantMd5 == builtinMd5(ctx, rel)) {
                    skipped++
                    continue
                }

                val dst = File(target, rel)
                dst.parentFile?.mkdirs()

                // ② 与上一版覆盖层一致 → 硬链接复用，零拷贝
                if (base != null) {
                    val src = File(base, rel)
                    if (src.isFile && md5Of(src) == wantMd5 && linkOrCopy(src, dst)) {
                        reused++
                        continue
                    }
                }

                // ③ 真需要下载
                if (!download(BASE_URL + rel, dst, wantMd5)) {
                    throw IOException("下载或校验失败：$rel")
                }
                downloaded++
                bytes += dst.length()
            }

            // 留一份当时的远程清单，供下次启动判断「内置是不是已经比它新」
            try {
                File(target, HOT_MANIFEST).writeText(remote.toString(), Charsets.UTF_8)
            } catch (_: Exception) {
            }

            writeCurrent(root, remoteVersion)
            currentVersion = remoteVersion
            lastBytes = bytes
            lastResult = "已更新到 $remoteVersion（下载 $downloaded 个 / 复用 $reused 个 / " +
                "内置已含 $skipped 个 / ${bytes / 1024} KB），下次启动生效"
            Diag.log("[hot] $lastResult")
        } catch (e: Exception) {
            target.deleteRecursively()
            lastResult = "更新失败（已回滚，继续用原版本）：" + (e.message ?: "?")
            Diag.log("[hot] $lastResult")
            return
        }

        // 清理放在 try 之外：此时已经切换成功，清旧版本失败不该触发回滚
        cleanOldVersions(root, remoteVersion)
    }

    // ------------------------------------------------------------ 目录与指针

    private fun hotRoot(ctx: Context): File = File(ctx.filesDir, HOT_DIR)

    private fun activeDir(ctx: Context): File? {
        val v = currentVersion ?: return null
        val d = File(hotRoot(ctx.applicationContext), v)
        return if (d.isDirectory) d else null
    }

    private fun readCurrent(ctx: Context): String? {
        val root = hotRoot(ctx)
        val f = File(root, CURRENT_FILE)
        if (!f.isFile) return null
        val v = f.readText().trim()
        return if (v.isNotEmpty() && File(root, v).isDirectory) v else null
    }

    /** 原子切换：先写临时文件再改名，避免中途断电留下半个指针 */
    private fun writeCurrent(root: File, version: String) {
        val tmp = File(root, CURRENT_FILE_TMP)
        tmp.writeText(version, Charsets.UTF_8)
        val cur = File(root, CURRENT_FILE)
        if (cur.exists()) cur.delete()
        if (!tmp.renameTo(cur)) throw IOException("无法写入 current 指针")
    }

    /**
     * 覆盖层是不是「已过时」—— 判定依据是它记的远程清单 `generatedAt`
     * 比内置清单还旧（或干脆没有清单）。
     *
     * 典型场景：用户装了新 APK（内置网页更新了），但手机上还留着上一版的覆盖层；
     * 不丢的话，**新 APK 一打开反而是旧网页**。
     */
    private fun isStaleHot(ctx: Context, version: String): Boolean {
        val dir = File(hotRoot(ctx), version)
        val hotAt = manifestGeneratedAt(File(dir, HOT_MANIFEST)) ?: return true
        val builtinAt = builtinManifest(ctx)?.optString("generatedAt")?.takeIf { it.isNotEmpty() }
            ?: return false
        return hotAt < builtinAt
    }

    /** 后台清理：丢弃过时的覆盖层（`init` 里已经不再使用它了，这里只是删文件） */
    private fun dropStaleHot(ctx: Context) {
        val v = currentVersion ?: return
        if (!isStaleHot(ctx, v)) return
        currentVersion = null
        try { File(hotRoot(ctx), CURRENT_FILE).delete() } catch (_: Exception) {}
        try { File(hotRoot(ctx), v).deleteRecursively() } catch (_: Exception) {}
        lastResult = "内置版本已更新，已丢弃过期的覆盖层（改用内置）"
        Diag.log("[hot] $lastResult")
    }

    /** 读清单里的 `generatedAt`（ISO8601 字符串，字典序即时间序） */
    private fun manifestGeneratedAt(f: File): String? = try {
        if (!f.isFile) null
        else JSONObject(f.readText(Charsets.UTF_8))
            .optString("generatedAt")
            .takeIf { it.isNotEmpty() }
    } catch (_: Exception) {
        null
    }

    private fun cleanOldVersions(root: File, keep: String) {
        root.listFiles()?.forEach { f ->
            if (f.isDirectory && f.name != keep) {
                try { f.deleteRecursively() } catch (_: Exception) {}
            }
        }
    }

    private fun shouldCheck(root: File): Boolean {
        val f = File(root, LAST_CHECK_FILE)
        if (!f.isFile) return true
        return System.currentTimeMillis() - f.lastModified() > CHECK_INTERVAL_MS
    }

    private fun markChecked(root: File) {
        try { File(root, LAST_CHECK_FILE).writeText(System.currentTimeMillis().toString()) } catch (_: Exception) {}
    }

    // ------------------------------------------------------------ 内置清单

    private fun builtinManifest(ctx: Context): JSONObject? {
        builtinCache?.let { return it }
        val o = try {
            ctx.assets.open("$ASSET_WEB_DIR/$MANIFEST").use {
                JSONObject(it.readBytes().toString(Charsets.UTF_8))
            }
        } catch (_: Exception) {
            null
        }
        builtinCache = o
        return o
    }

    /** 内置 assets 里该文件的 md5（取自内置清单，不用重新算哈希） */
    private fun builtinMd5(ctx: Context, rel: String): String? {
        val v = builtinManifest(ctx)
            ?.optJSONObject("files")
            ?.optJSONObject(rel)
            ?.optString("md5")
        return if (v.isNullOrEmpty()) null else v
    }

    // ------------------------------------------------------------ 网络与文件

    private fun fetchManifest(): JSONObject? {
        // 带时间戳参数，避开中间层/CDN 把清单缓存住
        val conn = openConnection("$BASE_URL$MANIFEST?t=${System.currentTimeMillis()}")
        return try {
            if (conn.responseCode != 200) null
            else conn.inputStream.use { JSONObject(it.readBytes().toString(Charsets.UTF_8)) }
        } catch (_: Exception) {
            null
        } finally {
            try { conn.disconnect() } catch (_: Exception) {}
        }
    }

    private fun download(url: String, dst: File, wantMd5: String): Boolean {
        val conn = openConnection(url)
        try {
            if (conn.responseCode != 200) return false
            val tmp = File(dst.parentFile, dst.name + ".part")
            conn.inputStream.use { input -> tmp.outputStream().use { input.copyTo(it) } }
            if (md5Of(tmp) != wantMd5) {
                tmp.delete()
                return false
            }
            if (dst.exists()) dst.delete()
            return tmp.renameTo(dst)
        } catch (_: Exception) {
            return false
        } finally {
            try { conn.disconnect() } catch (_: Exception) {}
        }
    }

    private fun openConnection(url: String): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "RocoCapture/hot-$NATIVE_API_VERSION")
            setRequestProperty("Cache-Control", "no-cache")
        }

    /** 先试硬链接（同分区、零拷贝），失败再退回复制 */
    private fun linkOrCopy(src: File, dst: File): Boolean {
        if (!src.isFile) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            try {
                Os.link(src.absolutePath, dst.absolutePath)
                return true
            } catch (_: Exception) {
            }
        }
        return try {
            src.copyTo(dst, overwrite = true)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun md5Of(f: File?): String? {
        if (f == null || !f.isFile) return null
        return try {
            val d = MessageDigest.getInstance("MD5")
            f.inputStream().use { ins ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = ins.read(buf)
                    if (n <= 0) break
                    d.update(buf, 0, n)
                }
            }
            d.digest().joinToString("") { "%02x".format(it) }
        } catch (_: Exception) {
            null
        }
    }
}
