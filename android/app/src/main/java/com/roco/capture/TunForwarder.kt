package com.roco.capture

import android.net.VpnService
import java.io.FileDescriptor
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlin.math.min
import kotlin.random.Random

/**
 * 用户态流量转发器（tun2socks 思路的最小实现）。
 *
 * ## 为什么必须要有它
 *
 * Android 的 VpnService 与 PC 端的 Npcap 有本质区别：
 *
 *   - Npcap 是「旁路镜像」：游戏流量照常从真实网卡进出，我们只是**额外收到一份副本**。
 *   - VpnService 是「接管转发」：被选中的应用，它的 IP 包会被**改写路径**全部投递到 tun，
 *     内核不再替它转发。如果我们读完不送出去，这个应用的网络就断了 —— 表现就是
 *     「一抓包游戏就提示网络异常」。
 *
 * 所以这里必须把 tun 里的包真正转发出去，并把回包再写回 tun：
 *
 *   tun → 解析 → UDP：用一个被 protect() 的 DatagramSocket 转发
 *                    → TCP：用一个被 protect() 的 Socket 终结 TCP（自己实现客户端侧的
 *                           序列号 / ACK / FIN 状态机），再回写伪造的报文给游戏
 *                    → ICMP：直接回 echo reply
 *
 * ## 抓包在哪一步完成
 *
 * 上行（游戏发出的原包）与下行（我们合成的回包）都会走 [writeTun] / readLoop 里的回调，
 * 交给 PcapWriter 落成 pcap —— 与 PC 端 Npcap 抓到的是同一段会话（4 元组一致、
 * 序列号连续），因此 engine.js 的 TCP 重组 / 解密能照常工作。
 */
class TunForwarder(
    private val vpn: VpnService,
    fd: FileDescriptor,
    /** 采集回调：完整 IP 报文 + 有效长度（双向都会回调） */
    private val onTap: (ByteArray, Int) -> Unit
) {

    companion object {
        /** 我们向对端声明的 MSS（刚好 4 字节选项，无其它选项） */
        private const val ADVERTISE_MSS = 1400

        /** 我们向对端声明的接收窗口 */
        private const val WINDOW = 65535

        /**
         * 在途数据上限。
         *
         * 我们**不做重传**，所以绝不能把对端的接收缓冲打爆 ——
         * 一旦丢包就没人补，连接会永久卡死。这里取一个远小于
         * 常见接收窗口的保守值（本地链路 RTT 极小，这点在途量足够跑满）。
         */
        private const val IN_FLIGHT_CAP = 16 * 1024

        private const val TCP_IDLE_MS = 120_000L
        private const val UDP_IDLE_MS = 60_000L
        private const val SEQ_MASK = 0xFFFFFFFFL
    }

    private val tunIn = FileInputStream(fd)
    private val tunOut = FileOutputStream(fd)
    private val writeLock = Any()

    private val pool = Executors.newCachedThreadPool()

    private val tcpConns = ConcurrentHashMap<String, TcpConn>()
    private val udpSessions = ConcurrentHashMap<String, UdpSession>()

    @Volatile
    private var running = false

    // ---- 统计（供网页「诊断信息」展示）----

    @Volatile var rxPackets = 0L; private set        // 从 tun 读到的包
    @Volatile var txPackets = 0L; private set        // 写回 tun 的包
    @Volatile var tcpOpened = 0L; private set        // TCP 连接成功数
    @Volatile var tcpFailed = 0L; private set        // TCP 连接失败数
    @Volatile var udpOpened = 0L; private set        // UDP 会话数
    @Volatile var dnsQueries = 0L; private set       // 见到的 DNS 查询数
    private var udpLogged = HashSet<String>()

    // ---------------------------------------------------------------- 生命周期

    fun start() {
        if (running) return
        running = true
        Thread({ readLoop() }, "tun-read").apply { isDaemon = true }.start()
        Thread({ housekeeping() }, "tun-house").apply { isDaemon = true }.start()
    }

    fun stop() {
        running = false
        tcpConns.values.forEach { it.close() }
        tcpConns.clear()
        udpSessions.values.forEach { it.close() }
        udpSessions.clear()
        try { tunIn.close() } catch (_: Exception) {}
        try { tunOut.close() } catch (_: Exception) {}
        try { pool.shutdownNow() } catch (_: Exception) {}
    }

    private fun readLoop() {
        val buf = ByteArray(32767)
        Diag.log("转发器已启动，开始读 tun")
        while (running) {
            val n = try {
                tunIn.read(buf)
            } catch (e: Exception) {
                if (running) Diag.log("读 tun 失败: ${e.message}")
                break
            }
            if (n <= 0) continue
            rxPackets++
            if (rxPackets == 1L) Diag.log("收到第一个 tun 包，长度=$n")
            val pkt = buf.copyOf(n)
            tap(pkt, n)
            try {
                route(pkt, n)
            } catch (e: Exception) {
                Diag.log("转发异常: ${e.message}")
            }
        }
        Diag.log("转发器读取循环结束")
    }

    private fun housekeeping() {
        var ticks = 0
        while (running) {
            try { Thread.sleep(5_000) } catch (_: InterruptedException) { break }
            val now = System.currentTimeMillis()
            // 先快照再关闭：close() 会自行把自己从 map 里摘掉
            tcpConns.values.toList()
                .filter { now - it.lastActive > TCP_IDLE_MS }
                .forEach { it.close() }
            udpSessions.values.toList()
                .filter { now - it.lastActive > UDP_IDLE_MS }
                .forEach { it.close() }

            if (++ticks % 6 == 0) {   // 每 30 秒一条统计
                Diag.log(
                    "统计: 收=$rxPackets 发=$txPackets TCP活动=${tcpConns.size}(累计成功$tcpOpened 失败$tcpFailed) " +
                        "UDP活动=${udpSessions.size}(累计$udpOpened) DNS查询=$dnsQueries"
                )
            }
        }
    }

    // ---------------------------------------------------------------- 出/入 tun

    /** 把一个完整的 IPv4 报文写回 tun（游戏会像收到服务端回包一样收到它）。 */
    private fun writeTun(packet: ByteArray) {
        txPackets++
        tap(packet, packet.size)
        synchronized(writeLock) {
            if (!running) return
            try {
                tunOut.write(packet)
            } catch (e: Exception) {
                Diag.log("写 tun 失败: ${e.message}")
            }
        }
    }

    private fun tap(packet: ByteArray, len: Int) {
        try { onTap(packet, len) } catch (_: Exception) {}
    }

    // ---------------------------------------------------------------- 分发

    private fun route(p: ByteArray, len: Int) {
        if (len < 20) return
        if (((p[0].toInt() and 0xF0) ushr 4) != 4) return              // 只处理 IPv4
        val ihl = (p[0].toInt() and 0x0F) * 4
        if (ihl < 20 || len < ihl) return
        val total = Packets.u16(p, 2)
        val effective = if (total in ihl..len) total else len
        val payloadLen = effective - ihl
        if (payloadLen < 0) return

        val src = p.copyOfRange(12, 16)
        val dst = p.copyOfRange(16, 20)
        when (Packets.u8(p, 9)) {
            Packets.PROTO_TCP -> routeTcp(p, ihl, payloadLen, src, dst)
            Packets.PROTO_UDP -> routeUdp(p, ihl, payloadLen, src, dst)
            Packets.PROTO_ICMP -> Packets.buildIcmpEchoReply(p, ihl, payloadLen)?.let { writeTun(it) }
        }
    }

    // ---------------------------------------------------------------- UDP

    private fun routeUdp(p: ByteArray, ipOff: Int, payloadLen: Int, src: ByteArray, dst: ByteArray) {
        if (payloadLen < 8) return
        val sport = Packets.u16(p, ipOff)
        val dport = Packets.u16(p, ipOff + 2)
        val dataLen = payloadLen - 8
        if (dataLen <= 0) return
        val dataOff = ipOff + 8

        if (dport == 53 || sport == 53) dnsQueries++

        val key = keyOf(src, sport, dst, dport)
        val session = udpSessions.getOrPut(key) {
            val s = UdpSession(src, sport, dst, dport)
            udpOpened++
            if (udpLogged.size < 20 && udpLogged.add(Packets.ipToStr(dst) + ":" + dport)) {
                Diag.log("UDP 新目标 -> ${Packets.ipToStr(dst)}:$dport")
            }
            s.start()
            s
        }
        session.lastActive = System.currentTimeMillis()
        session.sendToServer(p.copyOfRange(dataOff, dataOff + dataLen))
    }

    /**
     * 一条 UDP 会话 = 一个到固定服务端的 socket。
     *
     * ⚠ 注意：socket 的 protect / bind / connect 必须在**构造函数里同步完成**。
     * 如果把 bind 放到后台线程，第一个 sendToServer 会抢先触发内核隐式绑定，
     * 后台线程再 bind 就抛 "Already bound"，读取循环随即退出 —— 表现为 DNS 全部超时。
     */
    private inner class UdpSession(
        val clientIp: ByteArray, val clientPort: Int,
        val serverIp: ByteArray, val serverPort: Int
    ) {
        private val sock = DatagramSocket(null)
        private val sendLock = Any()
        private val ready: Boolean

        @Volatile var lastActive = System.currentTimeMillis()
        @Volatile private var closed = false

        init {
            ready = try {
                vpn.protect(sock)
                sock.reuseAddress = true
                sock.bind(InetSocketAddress(0))
                sock.connect(InetAddress.getByAddress(serverIp), serverPort)
                true
            } catch (e: Exception) {
                Diag.log("UDP socket 初始化失败: ${e.message}")
                false
            }
        }

        fun start() {
            if (!ready) return
            pool.execute { loop() }
        }

        fun sendToServer(data: ByteArray) {
            if (closed || !ready) return
            try {
                synchronized(sendLock) {
                    sock.send(DatagramPacket(data, data.size))
                }
            } catch (e: Exception) {
                Diag.log("UDP 发送失败(${Packets.ipToStr(serverIp)}:$serverPort): ${e.message}")
            }
        }

        private fun loop() {
            val buf = ByteArray(65535)
            try {
                while (running && !closed) {
                    val dp = DatagramPacket(buf, buf.size)
                    sock.receive(dp)
                    lastActive = System.currentTimeMillis()
                    writeTun(
                        Packets.buildUdp(
                            serverIp, serverPort, clientIp, clientPort,
                            dp.data, dp.offset, dp.length
                        )
                    )
                }
            } catch (e: Exception) {
                // socket 被关闭时 receive 抛异常，属正常路径
            } finally {
                close()
            }
        }

        fun close() {
            if (closed) return
            closed = true
            try { sock.close() } catch (_: Exception) {}
        }
    }

    // ---------------------------------------------------------------- TCP

    private fun routeTcp(p: ByteArray, ipOff: Int, payloadLen: Int, src: ByteArray, dst: ByteArray) {
        val sport = Packets.u16(p, ipOff)
        val dport = Packets.u16(p, ipOff + 2)
        val seq = Packets.u32(p, ipOff + 4)
        val ack = Packets.u32(p, ipOff + 8)
        val headerLen = (Packets.u8(p, ipOff + 12) ushr 4) * 4
        if (headerLen < 20 || payloadLen < headerLen) return
        val flags = Packets.u8(p, ipOff + 13)
        val win = Packets.u16(p, ipOff + 14)
        val dataLen = payloadLen - headerLen
        val dataOff = ipOff + headerLen

        val key = keyOf(src, sport, dst, dport)
        val conn = tcpConns[key]

        if (conn == null) {
            if (flags and Packets.SYN == 0) return      // 没有 SYN 的孤儿包：丢弃
            val c = TcpConn(src, sport, dst, dport, seq, parseMss(p, ipOff + 20, ipOff + headerLen))
            tcpConns[key] = c
            c.start()
            return
        }

        if (flags and Packets.SYN != 0) { conn.resendSynAck(); return }   // 客户端重发 SYN
        if (dataLen > 0) conn.onData(seq, ack, win, flags, p, dataOff, dataLen)
        else conn.onControl(seq, ack, win, flags)
    }

    private fun parseMss(p: ByteArray, optStart: Int, optEnd: Int): Int {
        var i = optStart
        while (i < optEnd) {
            val kind = Packets.u8(p, i)
            if (kind == 0) break
            if (kind == 1) { i += 1; continue }
            if (i + 1 >= optEnd) break
            val len = Packets.u8(p, i + 1)
            if (len < 2) break
            if (kind == 2 && len == 4) return Packets.u16(p, i + 2).coerceIn(536, ADVERTISE_MSS)
            i += len
        }
        return ADVERTISE_MSS
    }

    /**
     * 一条被终结的 TCP 连接：对游戏我们扮演服务端（自己维护 seq/ack），
     * 对真实服务器我们就是一个普通客户端 Socket。
     *
     * 序号约定（与 RFC 9293 一致）：
     *   isn    我们的初始序列号，**固定不变**，重发 SYN-ACK 时必须用它
     *   sndNxt 下一个要发的序列号；sndUna 已被对端确认的序列号
     *   rcvNxt 期望客户端发来的下一个序列号
     * 只有真正发送了「消耗序列号的东西」（数据 / 首次 SYN / FIN）才推进 sndNxt。
     */
    private inner class TcpConn(
        val clientIp: ByteArray, val clientPort: Int,
        val serverIp: ByteArray, val serverPort: Int,
        val irs: Long, val clientMss: Int
    ) {
        private val socket = Socket()
        private val key = keyOf(clientIp, clientPort, serverIp, serverPort)
        private val seqLock = Any()

        @Volatile private var closed = false
        @Volatile private var synAckSent = false

        @Volatile var lastActive = System.currentTimeMillis()

        private var isn = 0L
        private var sndNxt = 0L
        private var sndUna = 0L
        private var sndWnd = WINDOW.toLong()
        private var rcvNxt = (irs + 1) and SEQ_MASK

        private var out: OutputStream? = null
        private val pending = ArrayList<ByteArray>()

        private val segSize = min(clientMss, ADVERTISE_MSS)

        fun start() {
            pool.execute { connectAndPump() }
        }

        // -------- 造包（不推进序号） --------

        private fun transmit(seq: Long, ack: Long, flags: Int, payload: ByteArray?, off: Int, len: Int) {
            if (closed || !running) return
            val pkt = Packets.buildTcp(
                serverIp, serverPort, clientIp, clientPort,
                seq, ack, flags, WINDOW,
                if (flags and Packets.SYN != 0) Packets.mssOption(ADVERTISE_MSS) else null,
                payload, off, len
            )
            lastActive = System.currentTimeMillis()
            writeTun(pkt)
        }

        private fun sendSynAck() = synchronized(seqLock) {
            transmit(isn, rcvNxt, Packets.SYN or Packets.ACK, null, 0, 0)
        }

        private fun ackOnly() = synchronized(seqLock) {
            transmit(sndNxt, rcvNxt, Packets.ACK, null, 0, 0)
        }

        private fun sendRst() = synchronized(seqLock) {
            transmit(sndNxt, rcvNxt, Packets.RST or Packets.ACK, null, 0, 0)
        }

        private fun push(payload: ByteArray, off: Int, len: Int) = synchronized(seqLock) {
            transmit(sndNxt, rcvNxt, Packets.PSH or Packets.ACK, payload, off, len)
            sndNxt = (sndNxt + len) and SEQ_MASK
        }

        private fun sendFin() = synchronized(seqLock) {
            transmit(sndNxt, rcvNxt, Packets.FIN or Packets.ACK, null, 0, 0)
            sndNxt = (sndNxt + 1) and SEQ_MASK
        }

        /** 客户端重发 SYN：用同一个 isn 再发一次，**不推进** sndNxt */
        fun resendSynAck() {
            if (synAckSent) sendSynAck()
        }

        // -------- 上游连接与拉流 --------

        private fun connectAndPump() {
            try {
                socket.tcpNoDelay = true
                val prot = vpn.protect(socket)
                socket.connect(
                    InetSocketAddress(InetAddress.getByAddress(serverIp), serverPort), 10_000
                )
                out = socket.getOutputStream()

                synchronized(seqLock) {
                    isn = Random.nextLong(1, SEQ_MASK)
                    sndNxt = (isn + 1) and SEQ_MASK
                    sndUna = sndNxt
                }
                sendSynAck()
                synAckSent = true
                tcpOpened++
                Diag.log("TCP 已连上 ${Packets.ipToStr(serverIp)}:$serverPort (protect=$prot)")

                flushPending()

                val ins = socket.getInputStream()
                val buf = ByteArray(segSize)
                while (running && !closed) {
                    val n = ins.read(buf)
                    if (n < 0) break
                    if (n == 0) continue
                    lastActive = System.currentTimeMillis()
                    var off = 0
                    while (off < n && running && !closed) {
                        awaitWindow()
                        val chunk = min(n - off, segSize)
                        push(buf, off, chunk)
                        off += chunk
                    }
                }
                if (!closed) sendFin()
            } catch (e: Exception) {
                tcpFailed++
                Diag.log("TCP 连接失败 ${Packets.ipToStr(serverIp)}:$serverPort - ${e.message}")
                if (!closed) try { sendRst() } catch (_: Exception) {}
            } finally {
                close()
            }
        }

        private fun flushPending() {
            synchronized(pending) {
                val o = out ?: return
                pending.forEach {
                    try { o.write(it); o.flush() } catch (_: Exception) {}
                }
                pending.clear()
            }
        }

        /** 同时受「在途上限」与「对端接收窗口」限制，避免把对端缓冲区打爆 */
        private fun awaitWindow() {
            var spins = 0
            while (running && !closed) {
                val unacked = (sndNxt - sndUna) and SEQ_MASK
                val wnd = min(sndWnd, IN_FLIGHT_CAP.toLong())
                val limit = if (wnd < 2048L) 2048L else wnd
                if (unacked < limit) return
                try { Thread.sleep(5) } catch (_: InterruptedException) { return }
                if (++spins > 4000) return
            }
        }

        // -------- 来自游戏：收报文 --------

        fun onData(seq: Long, ack: Long, win: Int, flags: Int, p: ByteArray, off: Int, len: Int) {
            if (closed) return
            lastActive = System.currentTimeMillis()
            synchronized(seqLock) { sndUna = ack; sndWnd = win.toLong() }

            if (seq != rcvNxt) { ackOnly(); return }        // 乱序 / 重传：只回 ACK，让对端重发
            rcvNxt = (rcvNxt + len) and SEQ_MASK

            val o = out
            if (o == null) {
                // 上游还没连上：先缓存（已经 ACK 了，不能丢）
                synchronized(pending) { pending.add(p.copyOfRange(off, off + len)) }
            } else {
                try {
                    o.write(p, off, len)
                    o.flush()
                } catch (e: Exception) {
                    if (!closed) try { sendRst() } catch (_: Exception) {}
                    close()
                    return
                }
            }

            if (flags and Packets.FIN != 0) {
                rcvNxt = (rcvNxt + 1) and SEQ_MASK
                closeUpstream()
            }
            ackOnly()
        }

        fun onControl(seq: Long, ack: Long, win: Int, flags: Int) {
            if (closed) return
            lastActive = System.currentTimeMillis()
            if (flags and Packets.RST != 0) { close(); return }
            synchronized(seqLock) { sndUna = ack; sndWnd = win.toLong() }
            if (flags and Packets.FIN != 0) {
                if (seq == rcvNxt) rcvNxt = (rcvNxt + 1) and SEQ_MASK
                closeUpstream()
                ackOnly()
            }
        }

        private fun closeUpstream() {
            try { socket.shutdownOutput() } catch (_: Exception) {}
        }

        fun close() {
            if (closed) return
            closed = true
            try { socket.close() } catch (_: Exception) {}
            tcpConns.remove(key)
        }
    }

    // ---------------------------------------------------------------- 工具

    private fun keyOf(clientIp: ByteArray, clientPort: Int, serverIp: ByteArray, serverPort: Int): String =
        Packets.ipToStr(clientIp) + ":" + clientPort + ">" + Packets.ipToStr(serverIp) + ":" + serverPort

    /** 供网页诊断展示的一段摘要 */
    fun statsLine(): String =
        "收=$rxPackets 发=$txPackets TCP=${tcpConns.size}(成功$tcpOpened 失败$tcpFailed) " +
            "UDP=${udpSessions.size}(累计$udpOpened) DNS=$dnsQueries"
}
