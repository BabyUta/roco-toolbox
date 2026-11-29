package com.roco.capture

/**
 * 把 VpnService 读到的「裸 IP 包」组装成经典 pcap 字节流。
 *
 * 关键点：链路层类型用 DLT_RAW(101) —— 每条记录里直接放 IP 包，不补以太网头。
 * 项目的前端解析器（engine.js 的 PcapParser）对链接层是宽容的，
 * DLT_RAW(101) 与 DLT_EN10MB(1) 都能解析（已实测：两种格式均能解析出完整数据）。
 *
 * 输出格式（全部小端）：
 *   全局头 24 字节 + 每条记录 16 字节头 + 帧数据
 *
 * ## 为什么是「手写增长缓冲」而不是 ByteArrayOutputStream
 *
 * 网页里要**边抓边解析**（悬浮窗实时显示本次「3 选 1」的精灵），
 * 而实时推流需要「从任意偏移读一小段」（见 [copyRange]）——
 * ByteArrayOutputStream 只能整份 `toByteArray()`，每推一小段就拷一次几 MB，
 * 高流量下会明显卡顿。这里改成裸数组 + 长度，按偏移读只拷要发的那一段。
 */
class PcapWriter {

    /** 数据缓冲区（容量按需翻倍，只增不减；reset 只把长度归零） */
    private var buf = ByteArray(1 shl 20)

    /** 有效字节数 */
    private var len = 0

    private var count = 0

    init {
        writeGlobalHeader()
    }

    /** 全局头 24 字节（实时推流从 0 开始时正好带上它） */
    private fun writeGlobalHeader() {
        val h = ByteArray(24)
        // magic 0xA1B2C3D4（小端存储 = 字节 D4 C3 B2 A1）
        h[0] = 0xD4.toByte(); h[1] = 0xC3.toByte(); h[2] = 0xB2.toByte(); h[3] = 0xA1.toByte()
        putLe16(h, 4, 2)          // version major
        putLe16(h, 6, 4)          // version minor
        putLe32(h, 8, 0)          // thiszone
        putLe32(h, 12, 0)         // sigfigs
        putLe32(h, 16, 65535)     // snaplen
        putLe32(h, 20, 101)       // network = DLT_RAW（裸 IP）
        write(h, h.size)
    }

    /** 追加一个裸 IP 包（不含以太网头）。 */
    @Synchronized
    fun append(packet: ByteArray, length: Int) {
        if (length <= 0 || length > packet.size) return
        // 时间戳：写这一条记录时取当前时间（与 PC 端「收到即记录」一致）
        val nowMs = System.currentTimeMillis()
        val rec = ByteArray(16)
        putLe32(rec, 0, (nowMs / 1000).toInt())            // ts_sec
        putLe32(rec, 4, ((nowMs % 1000) * 1000).toInt())   // ts_usec
        putLe32(rec, 8, length)                            // incl_len
        putLe32(rec, 12, length)                           // orig_len
        write(rec, rec.size)
        write(packet, length)
        count++
    }

    @Synchronized
    fun packetCount(): Int = count

    @Synchronized
    fun size(): Int = len

    @Synchronized
    fun toByteArray(): ByteArray = buf.copyOf(len)

    /**
     * 取 `[from, to)` 这一段（自动夹到有效范围内）。
     * 给实时推流用：只拷这一小段，不碰整份缓冲。
     */
    @Synchronized
    fun copyRange(from: Int, to: Int): ByteArray {
        val a = from.coerceIn(0, len)
        val b = to.coerceIn(a, len)
        return if (b <= a) ByteArray(0) else buf.copyOfRange(a, b)
    }

    @Synchronized
    fun reset() {
        len = 0
        count = 0
        writeGlobalHeader()
    }

    // ---------------------------------------------------------------- 内部

    private fun write(src: ByteArray, n: Int) {
        ensure(len + n)
        System.arraycopy(src, 0, buf, len, n)
        len += n
    }

    private fun ensure(need: Int) {
        if (need <= buf.size) return
        var cap = buf.size
        while (cap < need) cap = cap shl 1
        buf = buf.copyOf(cap)
    }

    private fun putLe16(dst: ByteArray, off: Int, v: Int) {
        dst[off] = (v and 0xFF).toByte()
        dst[off + 1] = ((v ushr 8) and 0xFF).toByte()
    }

    private fun putLe32(dst: ByteArray, off: Int, v: Int) {
        dst[off] = (v and 0xFF).toByte()
        dst[off + 1] = ((v ushr 8) and 0xFF).toByte()
        dst[off + 2] = ((v ushr 16) and 0xFF).toByte()
        dst[off + 3] = ((v ushr 24) and 0xFF).toByte()
    }
}
