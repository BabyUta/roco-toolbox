package com.roco.capture

/**
 * IPv4 / TCP / UDP / ICMP 报文的解析与构造工具。
 *
 * 网络字节序一律是大端（Big Endian），所以用 p16/p32 写入时要注意位移方向。
 * 校验和按 RFC 1071（16 位反码求和再取反）实现。
 */
object Packets {

    const val PROTO_ICMP = 1
    const val PROTO_TCP = 6
    const val PROTO_UDP = 17

    // ---- TCP 标志位 ----
    const val FIN = 0x01
    const val SYN = 0x02
    const val RST = 0x04
    const val PSH = 0x08
    const val ACK = 0x10

    // ---- 读取（大端） ----

    fun u8(b: ByteArray, i: Int): Int = b[i].toInt() and 0xFF

    fun u16(b: ByteArray, i: Int): Int =
        ((b[i].toInt() and 0xFF) shl 8) or (b[i + 1].toInt() and 0xFF)

    fun u32(b: ByteArray, i: Int): Long =
        ((b[i].toLong() and 0xFF) shl 24) or
        ((b[i + 1].toLong() and 0xFF) shl 16) or
        ((b[i + 2].toLong() and 0xFF) shl 8) or
        (b[i + 3].toLong() and 0xFF)

    // ---- 写入（大端） ----

    fun p16(b: ByteArray, i: Int, v: Int) {
        b[i] = ((v ushr 8) and 0xFF).toByte()
        b[i + 1] = (v and 0xFF).toByte()
    }

    fun p32(b: ByteArray, i: Int, v: Long) {
        b[i] = ((v ushr 24) and 0xFF).toByte()
        b[i + 1] = ((v ushr 16) and 0xFF).toByte()
        b[i + 2] = ((v ushr 8) and 0xFF).toByte()
        b[i + 3] = (v and 0xFF).toByte()
    }

    // ---- IP 地址字符串 ↔ 4 字节 ----

    fun ipToBytes(ip: String): ByteArray {
        val parts = ip.split('.')
        val out = ByteArray(4)
        for (i in 0 until 4) out[i] = (parts.getOrNull(i)?.toIntOrNull() ?: 0).toByte()
        return out
    }

    fun ipToStr(b: ByteArray, off: Int = 0): String =
        "${u8(b, off)}.${u8(b, off + 1)}.${u8(b, off + 2)}.${u8(b, off + 3)}"

    // ---- 校验和 ----

    /** 16 位反码求和校验和；initial 用于把「伪首部」的累加值带进来。 */
    fun checksum(b: ByteArray, offset: Int, length: Int, initial: Long = 0L): Int {
        var sum = initial
        var i = offset
        val end = offset + length
        while (i + 1 < end) {
            sum += (((b[i].toInt() and 0xFF) shl 8) or (b[i + 1].toInt() and 0xFF)).toLong()
            i += 2
        }
        if (i < end) sum += ((b[i].toInt() and 0xFF) shl 8).toLong()
        while ((sum shr 16) != 0L) sum = (sum and 0xFFFF) + (sum shr 16)
        return (sum.inv() and 0xFFFF).toInt()
    }

    /** TCP/UDP 伪首部累加值（源 IP + 目的 IP + 协议号 + 长度）。 */
    private fun pseudoSum(src: ByteArray, dst: ByteArray, proto: Int, len: Int): Long {
        var sum = 0L
        var i = 0
        while (i < 4) {
            sum += (((src[i].toInt() and 0xFF) shl 8) or (src[i + 1].toInt() and 0xFF)).toLong()
            sum += (((dst[i].toInt() and 0xFF) shl 8) or (dst[i + 1].toInt() and 0xFF)).toLong()
            i += 2
        }
        sum += proto.toLong()
        sum += len.toLong()
        return sum
    }

    // ---- 构造 IPv4 报文 ----

    private var ipId = 1

    @Synchronized
    fun nextIpId(): Int {
        ipId = (ipId + 1) and 0xFFFF
        if (ipId == 0) ipId = 1
        return ipId
    }

    /**
     * 组装一个完整的 IPv4 报文（20 字节头 + payload）。
     * 不做分片（DF 位已置位，且我们发出的包都不会超过 MTU）。
     */
    private fun buildIpv4(
        src: ByteArray,
        dst: ByteArray,
        protocol: Int,
        payload: ByteArray,
        payloadOff: Int,
        payloadLen: Int
    ): ByteArray {
        val total = 20 + payloadLen
        val out = ByteArray(total)
        out[0] = 0x45                      // version 4, IHL 5
        out[1] = 0x00
        p16(out, 2, total)                 // total length
        p16(out, 4, nextIpId())            // identification
        p16(out, 6, 0x4000)                // flags: DF
        out[8] = 64                        // TTL
        out[9] = protocol.toByte()
        p16(out, 10, 0)                    // checksum（先置 0 再算）
        System.arraycopy(src, 0, out, 12, 4)
        System.arraycopy(dst, 0, out, 16, 4)
        p16(out, 10, checksum(out, 0, 20))
        if (payloadLen > 0) System.arraycopy(payload, payloadOff, out, 20, payloadLen)
        return out
    }

    /**
     * 构造一个由 srcIp 发往 dstIp 的 TCP 报文。
     * options 传 null 表示 20 字节裸头；否则长度必须是 4 的倍数（如 SYN-ACK 里的 MSS 选项）。
     */
    fun buildTcp(
        srcIp: ByteArray, srcPort: Int,
        dstIp: ByteArray, dstPort: Int,
        seq: Long, ack: Long, flags: Int, window: Int,
        options: ByteArray?,
        payload: ByteArray?, payloadOff: Int, payloadLen: Int
    ): ByteArray {
        val optLen = options?.size ?: 0
        val hdrLen = 20 + optLen
        val tcpLen = hdrLen + payloadLen
        val seg = ByteArray(tcpLen)
        p16(seg, 0, srcPort)
        p16(seg, 2, dstPort)
        p32(seg, 4, seq)
        p32(seg, 8, ack)
        seg[12] = (((hdrLen / 4) shl 4) and 0xF0).toByte()   // data offset
        seg[13] = flags.toByte()
        p16(seg, 14, window)
        p16(seg, 16, 0)                    // checksum 占位
        p16(seg, 18, 0)                    // urgent pointer
        if (optLen > 0) System.arraycopy(options!!, 0, seg, 20, optLen)
        if (payload != null && payloadLen > 0) {
            System.arraycopy(payload, payloadOff, seg, hdrLen, payloadLen)
        }
        val ck = checksum(seg, 0, tcpLen, pseudoSum(srcIp, dstIp, PROTO_TCP, tcpLen))
        p16(seg, 16, ck)
        return buildIpv4(srcIp, dstIp, PROTO_TCP, seg, 0, tcpLen)
    }

    /** MSS 选项（kind=2, len=4）+ NOP 填充到 4 字节。 */
    fun mssOption(mss: Int): ByteArray {
        val o = ByteArray(4)
        o[0] = 2; o[1] = 4
        p16(o, 2, mss)
        return o
    }

    /** 构造一个由 srcIp 发往 dstIp 的 UDP 报文。 */
    fun buildUdp(
        srcIp: ByteArray, srcPort: Int,
        dstIp: ByteArray, dstPort: Int,
        payload: ByteArray, payloadOff: Int, payloadLen: Int
    ): ByteArray {
        val udpLen = 8 + payloadLen
        val seg = ByteArray(udpLen)
        p16(seg, 0, srcPort)
        p16(seg, 2, dstPort)
        p16(seg, 4, udpLen)
        p16(seg, 6, 0)
        if (payloadLen > 0) System.arraycopy(payload, payloadOff, seg, 8, payloadLen)
        var ck = checksum(seg, 0, udpLen, pseudoSum(srcIp, dstIp, PROTO_UDP, udpLen))
        if (ck == 0) ck = 0xFFFF           // UDP 校验和为 0 时用 0xFFFF 表示「已计算」
        p16(seg, 6, ck)
        return buildIpv4(srcIp, dstIp, PROTO_UDP, seg, 0, udpLen)
    }

    /**
     * 把 ICMP Echo Request 变成 Echo Reply（只做类型转换与校验和重算）。
     * 返回 null 表示不处理（非 echo request）。
     */
    fun buildIcmpEchoReply(request: ByteArray, ipHeaderLen: Int, payloadLen: Int): ByteArray? {
        if (payloadLen < 8) return null
        if (u8(request, ipHeaderLen) != 8) return null   // 8 = echo request
        val icmp = request.copyOfRange(ipHeaderLen, ipHeaderLen + payloadLen)
        icmp[0] = 0                                      // 0 = echo reply
        icmp[1] = 0                                      // code
        p16(icmp, 2, 0)
        p16(icmp, 2, checksum(icmp, 0, icmp.size))
        val src = request.copyOfRange(16, 20)            // 原目的 IP 变源
        val dst = request.copyOfRange(12, 16)
        return buildIpv4(src, dst, PROTO_ICMP, icmp, 0, icmp.size)
    }
}
