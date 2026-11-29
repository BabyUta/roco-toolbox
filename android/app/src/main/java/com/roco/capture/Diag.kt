package com.roco.capture

import android.util.Log
import java.text.SimpleDateFormat
import java.util.ArrayDeque
import java.util.Date
import java.util.Locale

/**
 * 应用内诊断日志（环形缓冲）。
 *
 * 为什么要它：真机上出问题时，用户不一定方便连 adb / 抓 logcat。
 * 把关键事件（VPN 建立、TCP 连接成败、UDP 目标、周期统计）记在这里，
 * 网页上的「诊断信息」按钮可以直接展示并复制，方便把现象贴回来定位。
 */
object Diag {

    private const val CAP = 300
    private val fmt = SimpleDateFormat("HH:mm:ss", Locale.US)
    private val lines = ArrayDeque<String>()

    @Synchronized
    fun log(msg: String) {
        val line = fmt.format(Date()) + "  " + msg
        lines.addLast(line)
        while (lines.size > CAP) lines.removeFirst()
        Log.i("RocoCapture", msg)
    }

    @Synchronized
    fun dump(): String = lines.joinToString("\n")

    @Synchronized
    fun clear() = lines.clear()
}
