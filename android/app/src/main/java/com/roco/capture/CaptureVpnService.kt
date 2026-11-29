package com.roco.capture

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor

/**
 * 抓包服务（基于系统 VpnService，免 root）。
 *
 * ## 与 PC 端最大的不同
 *
 * PC 端用 Npcap 做**旁路镜像**：流量照常走网卡，我们只是多拿一份副本，所以游戏毫无感知。
 * Android 没有免 root 的旁路方案，只能用 VpnService —— 它是**接管转发**：
 * 被选中的应用，IP 包会被全部投递到 tun，内核不再替它转发。
 *
 * 因此这里必须做两件事，缺一不可：
 *   1. 把 tun 里的包**真正转发出去**（[TunForwarder]），否则游戏直接断网；
 *   2. 转发的同时把上行/下行报文都灌进 [PcapWriter]，得到与 PC 端等价的 pcap。
 *
 * 解析依旧全部交给网页里的 engine.js（TCP 重组 / 密钥 / AES / protobuf），
 * 原生侧只负责「抓 + 转发 + 落字节」。
 */
class CaptureVpnService : VpnService() {

    companion object {
        /**
         * 固定的抓包目标 —— 安卓端不提供应用选择界面。
         * 需要换游戏时改这里（同时把 MainActivity 里显示的文案一并调整）。
         */
        const val TARGET_PACKAGE = "com.tencent.nrc"

        private const val CHANNEL_ID = "roco_capture"
        private const val NOTI_ID = 1

        const val ACTION_START = "com.roco.capture.action.START"
        const val ACTION_STOP = "com.roco.capture.action.STOP"

        /** 当前正在运行的服务实例（供界面查询状态 / 取数据） */
        @Volatile
        var current: CaptureVpnService? = null

        /** 最近一次启动失败的原因（供界面读取） */
        @Volatile
        var lastFailReason: String? = null

        /** 目标应用是否已安装 */
        fun isTargetInstalled(pm: PackageManager): Boolean = try {
            pm.getPackageInfo(TARGET_PACKAGE, 0)
            true
        } catch (e: Exception) {
            false
        }
    }

    /** pcap 数据累积器（线程安全） */
    val writer = PcapWriter()

    private var tun: ParcelFileDescriptor? = null

    /** 用户态转发器（对外只读，供界面取统计） */
    @Volatile
    var forwarder: TunForwarder? = null

    @Volatile
    var targetPackage: String? = null

    @Volatile
    private var running = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> startCapture()
            ACTION_STOP -> stopCapture()
            else -> if (!running) stopSelf()
        }
        return START_STICKY
    }

    private fun startCapture() {
        if (running) return

        lastFailReason = null
        writer.reset()
        // 实时推流绑定到这一轮的 writer（reset 后第 0 位就是 pcap 全局头）。
        // ⚠ 必须在 reset **之后**绑定：否则 pushed 会对着旧内容算偏移。
        LiveFeed.bind(writer)
        Diag.clear()
        Diag.log("请求启动抓包，目标应用=$TARGET_PACKAGE")

        if (!isTargetInstalled(packageManager)) {
            Diag.log("未安装目标应用 $TARGET_PACKAGE")
            lastFailReason = "没找到「$TARGET_PACKAGE」，请确认游戏已安装"
            stopSelf()
            return
        }

        // 必须限定应用：VpnService 若不做应用过滤，会把整机流量吞进 tun，
        // 而我们的转发只覆盖 TCP/UDP/ICMP，其它协议会失效 —— 表现为整机断网。
        val builder = Builder()
            .setSession("洛克王国抓包")
            .setMtu(1500)
            .addAddress("10.8.0.2", 32)
            .addRoute("0.0.0.0", 0)
            // 国内可达的公共 DNS：这些查询也会走我们的 UDP 中继转发出去
            .addDnsServer("223.5.5.5")
            .addDnsServer("119.29.29.29")

        try {
            builder.addAllowedApplication(TARGET_PACKAGE)
        } catch (e: Exception) {
            Diag.log("addAllowedApplication($TARGET_PACKAGE) 失败: ${e.message}")
            lastFailReason = "无法限定应用（$TARGET_PACKAGE）"
            stopSelf()
            return
        }

        val fd = try {
            builder.establish()
        } catch (e: Exception) {
            Diag.log("establish() 异常: ${e.message}")
            null
        }
        if (fd == null) {
            Diag.log("建立 VPN 失败（可能未授权）")
            lastFailReason = "VPN 授权失败"
            stopSelf()
            return
        }
        tun = fd

        running = true
        targetPackage = TARGET_PACKAGE
        current = this
        try {
            startForeground(NOTI_ID, buildNotification())
        } catch (e: Exception) {
            // 个别 ROM 上前台服务受限；前台通知失败不应导致抓包整体不可用
            Diag.log("startForeground 失败（不影响抓包）: ${e.message}")
        }

        val fwd = TunForwarder(this, fd.fileDescriptor) { bytes, len -> writer.append(bytes, len) }
        forwarder = fwd
        fwd.start()

        Diag.log("VPN 已建立，目标应用=$TARGET_PACKAGE，已开启用户态转发（游戏可正常联网）")
    }

    /** 停止抓包（数据仍保留在 writer 中，供页面解析） */
    fun stopCapture() {
        if (!running && tun == null) {
            if (current === this) current = null
            LiveFeed.stop()
            stopSelf()
            return
        }
        running = false
        LiveFeed.stop()
        forwarder?.stop()
        forwarder = null
        try { tun?.close() } catch (_: Exception) {}
        tun = null
        if (current === this) current = null
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION") stopForeground(true)
            }
        } catch (_: Exception) {}
        Diag.log("抓包已停止：${writer.packetCount()} 个包 / ${writer.size()} 字节")
        stopSelf()
    }

    override fun onRevoke() {
        Diag.log("系统撤销了 VPN 授权")
        stopCapture()
        super.onRevoke()
    }

    override fun onDestroy() {
        running = false
        forwarder?.stop()
        forwarder = null
        try { tun?.close() } catch (_: Exception) {}
        tun = null
        if (current === this) current = null
        super.onDestroy()
    }

    /** 一行转发统计，供网页诊断面板展示 */
    fun statsLine(): String {
        val f = forwarder ?: return "转发器未运行"
        return f.statsLine()
    }

    private fun buildNotification(): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(CHANNEL_ID, "抓包服务", NotificationManager.IMPORTANCE_LOW)
                )
            }
        }
        val pi = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(this)
        }
        return builder
            .setContentTitle("正在抓包")
            .setContentText("请进入游戏并打开 背包/仓库/蛋仓/图鉴")
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentIntent(pi)
            .setOngoing(true)
            .build()
    }
}
