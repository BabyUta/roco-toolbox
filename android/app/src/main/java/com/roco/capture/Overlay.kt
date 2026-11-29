package com.roco.capture

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject

/**
 * 游戏内的悬浮提示（黑底白字，屏幕上方居中）。
 *
 * ## 为什么要原生画
 *
 * 安卓端 App 在**后台**（前台是游戏），网页里的 `Notification` / 页面元素都看不见、
 * 也点不到。所以本次「3 选 1」要提示给正在玩的人，只能由原生开一个
 * `TYPE_APPLICATION_OVERLAY` 的系统悬浮窗画在游戏上面。
 *
 * 内容由网页算好（它才知道哪些没遇见过），这里只管**画**：
 *   `{"show":true,"title":"本次选择","items":[{"t":"嘟嘟煲","c":"r"}],"sub":"索米亚草原 · 已遇见 12/210"}`
 *   - `c` = 颜色：`r` 红（没遇见过）/ `w` 白（已遇见）/ `y` 黄（非精灵选项）/ `g` 绿
 *
 * ## 三条纪律
 *
 * 1. ⚠ **必须 `FLAG_NOT_TOUCHABLE`**：悬浮窗绝不能挡住游戏操作。
 * 2. ⚠ 只在「网页要求显示 **且** 本 App 不在前台」时显示 ——
 *    在本 App 里看结果页时再飘一块出来纯属多余（[setAppForeground]）。
 * 3. ⚠ 渲染可能从**任意线程**被调（JS 桥、抓包线程）；统一 `post` 到主线程，
 *    并且合并更新（同一帧内多次 update 只画最后一次）。
 */
object Overlay {

    /** 黑底（带一点透明，别把游戏画面全糊住） */
    private const val BG_COLOR = 0xD9000000.toInt()

    private val COLOR_MAP = mapOf(
        "r" to 0xFFFF5252.toInt(),   // 没遇见过 → 红
        "w" to Color.WHITE,          // 已遇见 → 白
        "y" to 0xFFFFD54F.toInt(),   // 非精灵选项 → 黄
        "g" to 0xFF69F0AE.toInt(),   // 备用（已击败之类）
        "d" to 0x99FFFFFF.toInt()    // 弱化
    )

    private val main = Handler(Looper.getMainLooper())

    private var appCtx: Context? = null
    private var root: LinearLayout? = null
    private var tvMain: TextView? = null
    private var tvSub: TextView? = null
    private var params: WindowManager.LayoutParams? = null

    /** 网页要求显示 */
    @Volatile
    private var want = false

    /** 本 App 是否在前台（前台时不用悬浮窗 —— 页面自己就看得见） */
    @Volatile
    private var appForeground = true

    /** 最近一次 payload（渲染前合并，避免高频刷新卡主线程） */
    @Volatile
    private var latestJson: String? = null

    @Volatile
    private var renderPending = false

    /** 界面上的开关状态（给诊断面板看） */
    @Volatile
    var lastError: String? = null
        private set

    fun canDraw(ctx: Context): Boolean = try {
        Settings.canDrawOverlays(ctx)
    } catch (_: Throwable) {
        false
    }

    fun setAppForeground(ctx: Context, fg: Boolean) {
        appCtx = ctx.applicationContext
        appForeground = fg
        schedule()
    }

    /**
     * 网页推来的状态。
     * - `{"show":true, ...}` 显示并更新内容
     * - `{"show":false}` 或 null 隐藏
     */
    fun update(ctx: Context, json: String?) {
        appCtx = ctx.applicationContext
        latestJson = json
        want = json != null && json.contains("\"show\":true")
        schedule()
    }

    fun hide(ctx: Context) {
        appCtx = ctx.applicationContext
        want = false
        schedule()
    }

    fun stats(): String =
        "want=$want fg=$appForeground attached=${root?.parent != null} err=${lastError ?: "-"}"

    // ---------------------------------------------------------------- 内部

    private fun schedule() {
        if (renderPending) return
        renderPending = true
        main.post {
            renderPending = false
            try {
                render()
            } catch (t: Throwable) {
                lastError = t.message ?: t.javaClass.simpleName
                Diag.log("[overlay] 渲染失败：$lastError")
            }
        }
    }

    private fun render() {
        val ctx = appCtx ?: return
        val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return

        val show = want && !appForeground && canDraw(ctx)
        if (!show) {
            detach(wm)
            return
        }
        val view = ensureView(ctx)
        applyContent(ctx, view, latestJson)
        if (view.parent == null) {
            try {
                wm.addView(view, buildParams(ctx))
                Diag.log("[overlay] 已显示悬浮提示")
            } catch (t: Throwable) {
                lastError = t.message ?: t.javaClass.simpleName
                Diag.log("[overlay] addView 失败：$lastError")
            }
        } else {
            try {
                params?.let { wm.updateViewLayout(view, it) }
            } catch (_: Throwable) {
            }
        }
    }

    private fun detach(wm: WindowManager) {
        val v = root ?: return
        if (v.parent != null) {
            try { wm.removeViewImmediate(v) } catch (_: Throwable) {}
        }
    }

    private fun ensureView(ctx: Context): LinearLayout {
        root?.let { return it }
        val box = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            // 圆角 + 半透明黑底；描边让它在亮色画面上也能看清
            background = GradientDrawable().apply {
                cornerRadius = dp(ctx, 12f).toFloat()
                setColor(BG_COLOR)
                setStroke(dp(ctx, 1f), 0x33FFFFFF)
            }
            setPadding(dp(ctx, 14f), dp(ctx, 8f), dp(ctx, 14f), dp(ctx, 8f))
        }
        tvMain = TextView(ctx).apply {
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = Typeface.DEFAULT_BOLD
            includeFontPadding = false
            maxLines = 2
        }
        tvSub = TextView(ctx).apply {
            setTextColor(0xB3FFFFFF.toInt())
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            includeFontPadding = false
            maxLines = 2
            visibility = View.GONE
        }
        box.addView(tvMain)
        box.addView(tvSub)
        root = box
        return box
    }

    private fun buildParams(ctx: Context): WindowManager.LayoutParams {
        val p = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            windowType(),
            // ⚠ 不能点：不然会挡住游戏操作。不抢焦点：不然会影响手柄/输入法
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT
        )
        // 「中间上方」：横屏时也在屏幕水平中央、贴顶部一段距离
        p.gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        p.y = dp(ctx, 26f)
        params = p
        return p
    }

    /** 把 payload 画进两个 TextView（主行 = 名字，副行 = 地区/进度） */
    private fun applyContent(ctx: Context, view: LinearLayout, json: String?) {
        val mainTv = tvMain ?: return
        val subTv = tvSub ?: return
        val o = try { JSONObject(json ?: "{}") } catch (_: Throwable) { JSONObject() }

        val title = o.optString("title", "")
        val sb = SpannableStringBuilder()
        if (title.isNotEmpty()) {
            sb.append(title).append("：")
            sb.setSpan(
                ForegroundColorSpan(0x99FFFFFF.toInt()), 0, sb.length,
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
        val items = o.optJSONArray("items")
        if (items != null) {
            for (i in 0 until items.length()) {
                val it = items.optJSONObject(i) ?: continue
                val name = it.optString("t", "")
                if (name.isEmpty()) continue
                val color = COLOR_MAP[it.optString("c", "w")] ?: Color.WHITE
                if (sb.isNotEmpty()) sb.append("  ")
                val start = sb.length
                sb.append(name)
                sb.setSpan(
                    ForegroundColorSpan(color), start, sb.length,
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
                )
                // 没遇见过的那只额外加个星标，颜色之外再给一层信息（色弱也能分）
                if (it.optString("c", "") == "r") sb.append("★")
            }
        }
        mainTv.text = sb

        val sub = o.optString("sub", "")
        if (sub.isEmpty()) {
            subTv.visibility = View.GONE
        } else {
            subTv.text = sub
            subTv.visibility = View.VISIBLE
        }

        // 宽度上限跟着当前屏幕（横竖屏切换后也能重算），否则长名字会顶到屏幕外
        val w = screenWidth(ctx)
        if (w > 0) {
            val max = (w * 0.9f).toInt()
            mainTv.maxWidth = max
            subTv.maxWidth = max
        }
        view.requestLayout()
    }

    private fun windowType(): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

    private fun screenWidth(ctx: Context): Int = try {
        val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val dm = android.util.DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(dm)
        dm.widthPixels
    } catch (_: Throwable) {
        ctx.resources.displayMetrics.widthPixels
    }

    private fun dp(ctx: Context, v: Float): Int =
        (v * ctx.resources.displayMetrics.density + 0.5f).toInt()
}
