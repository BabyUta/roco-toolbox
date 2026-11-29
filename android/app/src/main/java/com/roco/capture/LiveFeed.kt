package com.roco.capture

import android.util.Base64
import android.webkit.WebView
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 实时把抓到的 pcap 字节推给网页（安卓版的「cap-bridge SSE」）。
 *
 * ## 为什么需要它
 *
 * PC 端有伴生服务 cap-bridge，通过 SSE 把抓包字节实时喂给 engine.js 的 liveParser，
 * 于是草系徽章能**边玩边看**（本次 3 选 1 是那几只、哪些没见过）。
 * 安卓端原来只把整份 pcap 攒在内存里，**停止后才交给网页解析** —— 玩游戏时什么都不知道。
 *
 * 现在：`PcapWriter` 攒字节的同时，这里按偏移把新增的那段推给网页，
 * 网页 `window.__rocoPcapChunk(base64)` 解出来喂给同一个 liveParser。
 * 于是两端**走的是同一套解析代码**，数据口径天然一致。
 *
 * ## 三条纪律
 *
 * 1. ⚠ 从偏移 0 开始推时**必须带上 24 字节 pcap 全局头**（`reset()` 后就在第 0 位），
 *    否则 liveParser 找不到魔数、整段丢弃。
 * 2. ⚠ 只推「还没推过的那一段」：`pushed` 是**已经交给当前页面的字节数**。
 *    新页面（onPageFinished → [attach]）会把它清零，于是新页面拿到完整回放；
 *    同一页面中途重启抓包（`bind` 新 writer）也清零。
 * 3. ⚠ 一次只允许一条在途消息（[inFlight]）—— 网页解析跟不上时自动降速，
 *    不会把 WebView 的消息队列灌爆。超时（[ACK_TIMEOUT_MS]）强行放行，避免卡死。
 */
object LiveFeed {

    /** 单条消息最多多少原始字节（base64 后约 4/3，别把 JS 字符串撑太大） */
    private const val CHUNK = 32 * 1024

    /** 轮询间隔：批量攒一点再推，别每包一次 evaluateJavascript */
    private const val POLL_MS = 120L

    /** 等 JS 回调的最长时间，超了就继续推（防止一次异常把推流卡死） */
    private const val ACK_TIMEOUT_MS = 5000L

    @Volatile
    private var writer: PcapWriter? = null

    @Volatile
    private var webRef: WeakReference<WebView>? = null

    /** 网页是否正在收（由页面的 liveStart / liveStop 控制） */
    @Volatile
    private var active = false

    /** 已经推给当前页面的字节数 */
    @Volatile
    private var pushed = 0

    private val inFlight = AtomicBoolean(false)

    @Volatile
    private var ackAt = 0L

    @Volatile
    private var thread: Thread? = null

    /** 抓包重新开始时绑定新的 writer（内容已 reset 到只剩全局头） */
    fun bind(w: PcapWriter) {
        writer = w
        pushed = 0
        inFlight.set(false)
    }

    /**
     * 网页换了（`onPageFinished`）：换绑 WebView、把 `pushed` 清零 —— 让新页面拿到**完整回放**。
     *
     * ⚠⚠ **不要在这里清 `active`**（2026-09-29 踩过，症状：结果页草系徽章一个字节都收不到、整页空白）：
     *   `onPageFinished` 一定跑在**页面自己的 `DOMContentLoaded` 之后**，而页面正是在那时按
     *   `getStatus().capturing` 调 `liveStart(true)` 把推流接回来的 —— 这里一清，刚接上的又被掐掉；
     *   而紧接着原生调的那次 `__rocoNativeReady()` 因为页面里 `init.done` 已置起、不会再接一次。
     *   → 抓包中打开结果页 = 推流永远起不来。
     *
     *   「要不要收」这件事归**页面**管（`liveStart` / `liveStop`），导航只负责换绑与清零。
     *   ⚠ 页面没接时多推几帧是无害的：`evaluateJavascript("window.__rocoPcapChunk && …")` 空跑。
     */
    fun attach(wv: WebView) {
        webRef = WeakReference(wv)
        pushed = 0
        inFlight.set(false)
    }

    /** 网页开始收。[fromBeginning] = 页面的解析器是**新建的**（要从全局头开始） */
    fun start(fromBeginning: Boolean) {
        if (fromBeginning) pushed = 0
        active = true
        ensureThread()
    }

    fun stop() {
        active = false
    }

    fun reset() {
        active = false
        pushed = 0
        inFlight.set(false)
        writer = null
    }

    fun stats(): String =
        "active=$active pushed=$pushed total=${try { writer?.size() ?: 0 } catch (_: Throwable) { -1 }}"

    // ---------------------------------------------------------------- 内部

    private fun ensureThread() {
        if (thread?.isAlive == true) return
        val t = Thread {
            while (!Thread.currentThread().isInterrupted) {
                try {
                    tick()
                } catch (t: Throwable) {
                    Diag.log("[live] 推流异常：${t.message}")
                }
                try {
                    Thread.sleep(POLL_MS)
                } catch (_: InterruptedException) {
                    return@Thread
                }
            }
        }
        t.isDaemon = true
        t.name = "roco-live-feed"
        t.start()
        thread = t
    }

    private fun tick() {
        if (!active) return
        val wv = webRef?.get() ?: return
        val w = writer ?: return

        // 背着一条还没回话 → 等它（背压）；超时说明回调没来，放行继续
        if (inFlight.get()) {
            if (System.currentTimeMillis() - ackAt < ACK_TIMEOUT_MS) return
            inFlight.set(false)
        }

        val end = try { w.size() } catch (_: Throwable) { return }
        if (end <= pushed) return
        val chunk = w.copyRange(pushed, minOf(end, pushed + CHUNK))
        if (chunk.isEmpty()) return

        pushed += chunk.size
        val b64 = Base64.encodeToString(chunk, Base64.NO_WRAP)
        inFlight.set(true)
        ackAt = System.currentTimeMillis()

        wv.post {
            try {
                wv.evaluateJavascript("window.__rocoPcapChunk && window.__rocoPcapChunk(\"$b64\");") { _ ->
                    ackAt = System.currentTimeMillis()
                    inFlight.set(false)
                }
            } catch (t: Throwable) {
                // WebView 已经没了 / 正在销毁 —— 页面反正也收不到，不用管
                inFlight.set(false)
            }
        }
    }
}
