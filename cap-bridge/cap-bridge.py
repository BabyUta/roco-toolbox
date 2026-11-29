# -*- coding: utf-8 -*-
"""
Re洛克工具箱 · Web 端伴生服务 (cap-bridge)

抓包引擎：Npcap（首选，需安装）→ WinDivert（兜底，内置免安装）。
两个引擎都不可用时，网页会在「开始获取」时弹窗提示用户先装驱动。

引擎优先级：
  1) Npcap      —— 机器已装就用（装了 Wireshark / Nmap 的用户），质量最好
  2) WinDivert  —— 兜底，内置 sys 免下载（但可能被安全软件拦）

工作流：
  1. 用户在浏览器打开网页（线上入口见下面的 HELP_URL；也可本地打开 web/index.html）
  2. 页面通过 http://127.0.0.1:8765 访问本机 API
  3. 本服务抓包，把 pcap 字节流 SSE 推给页面
  4. 页面里的 web-bridge.js 把它伪装成 window.electronAPI

启动：
  python cap-bridge.py            # 默认 127.0.0.1:8765
  python cap-bridge.py --port 9000

启动成功 / 失败会在子线程里弹系统 MessageBox，并自动打开 HELP_URL。
退出**不弹原生框**（退出提示由网页负责，见 _notify_exited 的注释）。

注意：抓包需要管理员权限（Npcap / WinDivert 驱动加载都要求）。
"""

import argparse
import base64
import ctypes
import json
import os
import queue
import re
import shutil
import socket
import struct
import subprocess
import sys
import threading
import time
from ctypes import byref, c_char_p, c_int, c_uint, c_void_p
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# 运行目录：脚本运行时是脚本所在目录；PyInstaller 打包后是 exe 所在目录。
if getattr(sys, "frozen", False):
    BASE_DIR = os.path.dirname(os.path.abspath(sys.executable))
    MEIPASS = getattr(sys, "_MEIPASS", BASE_DIR)
else:
    BASE_DIR = os.path.dirname(os.path.abspath(__file__))
    MEIPASS = BASE_DIR

# WinDivert 资源（dll + sys 驱动）的根目录。
# PyInstaller onefile 模式下，MEIPASS 是 exe 解压的临时目录
WINDIVERT_DIR = MEIPASS

ALLOW_ORIGIN = os.environ.get("CAP_BRIDGE_ALLOW_ORIGIN", "*")

# ---------------------------------------------------------------------------
# WinDivert ctypes 绑定
# ---------------------------------------------------------------------------

class WINDIVERT_DATA_NETWORK(ctypes.Structure):
    _fields_ = [
        ("IfIdx", ctypes.c_uint32),
        ("SubIfIdx", ctypes.c_uint32),
    ]


class WINDIVERT_ADDRESS(ctypes.Structure):
    """WinDivert 2.x 地址结构。头 8 字节是 Timestamp (INT64, 微秒)。"""
    _fields_ = [
        ("Timestamp", ctypes.c_int64),
        ("Layer", ctypes.c_uint8),
        ("Event", ctypes.c_uint8),
        ("Sniffed", ctypes.c_uint8),
        ("Outbound", ctypes.c_uint8),
        ("Loopback", ctypes.c_uint8),
        ("Impostor", ctypes.c_uint8),
        ("IPv6", ctypes.c_uint8),
        ("IPChecksum", ctypes.c_uint8),
        ("TCPChecksum", ctypes.c_uint8),
        ("UDPChecksum", ctypes.c_uint8),
        ("Reserved1", ctypes.c_uint8),
        ("Reserved2", ctypes.c_uint32),
        ("Network", WINDIVERT_DATA_NETWORK),
        ("_pad", ctypes.c_uint8 * 56),  # 填充至 80 字节
    ]


WINDIVERT_LAYER_NETWORK = 0
WINDIVERT_FLAG_SNIFF = 0x0001     # 嗅探模式：捕获但不丢包
WINDIVERT_FLAG_RECV_ONLY = 0x0004
INVALID_HANDLE_VALUE = c_void_p(-1).value

_windivert = None
HAS_WINDIVERT = False
WINDIVERT_ERROR = ""


def _resource_path(name):
    """在多个候选目录里找 DLL/驱动/安装包文件。
    优先级：1) 当前工作目录  2) PyInstaller MEIPASS  3) exe 同目录
            4) windivert_lib 子目录  5) npcap_setup / npcap_lib 子目录
    """
    candidates = [
        os.path.join(os.getcwd(), name),
        os.path.join(WINDIVERT_DIR, name),
        os.path.join(BASE_DIR, name),
        os.path.join(BASE_DIR, "windivert_lib", name),
        os.path.join(BASE_DIR, "npcap_setup", name),
        os.path.join(WINDIVERT_DIR, "npcap_setup", name),
        os.path.join(BASE_DIR, "npcap_lib", name),
    ]
    for p in candidates:
        if p and os.path.exists(p):
            return p
    return name


def load_windivert():
    """加载 WinDivert.dll 并设置 API 绑定。"""
    global _windivert, HAS_WINDIVERT, WINDIVERT_ERROR
    path = _resource_path("WinDivert.dll")
    if not os.path.exists(path):
        WINDIVERT_ERROR = "找不到 WinDivert.dll（应在 %s 旁边）" % BASE_DIR
        HAS_WINDIVERT = False
        return False
    try:
        _windivert = ctypes.WinDLL(path)
        HAS_WINDIVERT = True
    except OSError as exc:
        WINDIVERT_ERROR = str(exc)
        HAS_WINDIVERT = False
        return False

    try:
        _windivert.WinDivertOpen.restype = c_void_p
        _windivert.WinDivertOpen.argtypes = [c_char_p, c_int, ctypes.c_int16, ctypes.c_uint64]
        _windivert.WinDivertRecv.restype = ctypes.c_bool
        _windivert.WinDivertRecv.argtypes = [
            c_void_p, c_void_p, c_uint,
            ctypes.POINTER(c_uint),
            ctypes.POINTER(WINDIVERT_ADDRESS),
        ]
        _windivert.WinDivertClose.restype = ctypes.c_bool
        _windivert.WinDivertClose.argtypes = [c_void_p]
    except AttributeError as exc:
        WINDIVERT_ERROR = "WinDivert.dll 接口签名不匹配：" + str(exc)
        HAS_WINDIVERT = False
        return False
    return True


load_windivert()


def wd_last_error():
    """获取最后一次 Win32 错误码的可读文本。"""
    code = ctypes.windll.kernel32.GetLastError()
    if not code:
        return ""
    buf = ctypes.create_unicode_buffer(512)
    n = ctypes.windll.kernel32.FormatMessageW(
        0x1300,  # FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS
        None, code, 0, buf, len(buf), None
    )
    if n > 0:
        return "[%d] %s" % (code, buf.value.strip())
    return "[%d]" % code


# ---------------------------------------------------------------------------
# Npcap（wpcap.dll）ctypes 绑定 —— 仅在「系统里已经装了」时复用
# ---------------------------------------------------------------------------
# Npcap 抓包能力和 Wireshark 同源：用户态 wpcap.dll + 内核态 npf.sys。
# wpcap.dll / Packet.dll 只是用户态外壳，真正收包的是 npf.sys —— Windows 不允许
# 用户态程序直接加载 .sys，必须由服务控制管理器注册并启动，所以「复制 dll 免安装」
# 在 Windows 上不成立。
#
# ⚠ 为什么这里【不自动安装】Npcap：
#   1) 免费版 Npcap **不支持静默安装**，/S 只有 Npcap OEM 才有
#      （见 https://npcap.com/oem/ 与 https://nmap.org/nmap-silent-install）
#   2) 免费版授权：最多 5 台安装，且 **明确禁止再分发** —— 把安装包打进我们的
#      exe 本身就违规
#   3) OEM 重定向授权 5,000 台起 $39,980，对这个工具不现实
#
# 所以策略是：机器上有 Npcap（装了 Wireshark / Nmap 的用户）就优先用它；
# 没有就退回内置的 WinDivert 引擎。想用 Npcap 的用户自己到官网装，或
# 在网页的「驱动管理」面板一键安装。

NPCAP_DOWNLOAD_URL = "https://npcap.com/#download"
PCAP_ERRBUF_SIZE = 256

DLT_NULL = 0
DLT_EN10MB = 1
DLT_RAW = 101
DLT_LOOP = 108

AF_INET = 2

_wpcap = None
HAS_NPCAP = False
NPCAP_ERROR = ""
# ready/installing/installed_now 供 /api/health 与启动线程共享
NPCAP_STATE = {"ready": False, "installing": False, "note": ""}


class _pcap_addr(ctypes.Structure):
    """struct pcap_addr（只需要 next + addr 两个字段，其余用 void* 占位）。"""
    pass


_pcap_addr._fields_ = [
    ("next", ctypes.POINTER(_pcap_addr)),
    ("addr", c_void_p),
    ("netmask", c_void_p),
    ("broadaddr", c_void_p),
    ("dstaddr", c_void_p),
]


class _pcap_if(ctypes.Structure):
    """struct pcap_if：name 形如 \\Device\\NPCAP_{GUID}。"""
    pass


_pcap_if._fields_ = [
    ("next", ctypes.POINTER(_pcap_if)),
    ("name", c_char_p),
    ("description", c_char_p),
    ("addresses", ctypes.POINTER(_pcap_addr)),
    ("flags", c_uint),
]


class _timeval(ctypes.Structure):
    """Windows 上 long 恒为 32 位（LLP64），所以 timeval 固定 8 字节。"""
    _fields_ = [("tv_sec", ctypes.c_int32), ("tv_usec", ctypes.c_int32)]


class _pcap_pkthdr(ctypes.Structure):
    _fields_ = [("ts", _timeval), ("caplen", c_uint), ("len", c_uint)]


class _bpf_program(ctypes.Structure):
    _fields_ = [("bf_len", c_uint), ("bf_insns", c_void_p)]


def _sockaddr_ipv4(addr_ptr):
    """从 struct sockaddr* 里取 IPv4 字符串；非 AF_INET 返回 None。

    sockaddr_in 布局：sin_family(u16,0) / sin_port(u16,2) / sin_addr(4,4)
    """
    if not addr_ptr:
        return None
    try:
        fam = ctypes.cast(addr_ptr, ctypes.POINTER(ctypes.c_uint16)).contents.value
        if fam != AF_INET:
            return None
        return socket.inet_ntoa(ctypes.string_at(addr_ptr + 4, 4))
    except Exception:
        return None


_DLL_DIR_HANDLES = []   # os.add_dll_directory 返回的句柄必须留着，被 GC 会失效


def _add_dll_dir(d):
    try:
        ctypes.windll.kernel32.SetDllDirectoryW(d)
    except Exception:
        pass
    try:
        if hasattr(os, "add_dll_directory"):
            _DLL_DIR_HANDLES.append(os.add_dll_directory(d))
    except Exception:
        pass


def _wpcap_candidates():
    windir = os.environ.get("SystemRoot") or os.environ.get("windir") or r"C:\Windows"
    return [
        os.path.join(BASE_DIR, "npcap_lib", "wpcap.dll"),
        os.path.join(BASE_DIR, "wpcap.dll"),
        os.path.join(WINDIVERT_DIR, "wpcap.dll"),
        os.path.join(windir, "System32", "Npcap", "wpcap.dll"),
        os.path.join(windir, "System32", "wpcap.dll"),
        os.path.join(windir, "SysWOW64", "Npcap", "wpcap.dll"),
        "wpcap.dll",
    ]


def load_wpcap():
    """加载 wpcap.dll（cdecl）并绑定 pcap_* API。成功返回 True。"""
    global _wpcap, HAS_NPCAP, NPCAP_ERROR
    if _wpcap is not None:
        return HAS_NPCAP

    err = ""
    for path in _wpcap_candidates():
        if not os.path.exists(path):
            continue
        d = os.path.dirname(os.path.abspath(path))
        # wpcap.dll 依赖同目录的 Packet.dll，显式把目录加进 DLL 搜索路径
        _add_dll_dir(d)
        try:
            _wpcap = ctypes.CDLL(path)
        except OSError as exc:
            err = "%s 加载失败：%s" % (path, exc)
            _wpcap = None
            continue
        try:
            _wpcap.pcap_findalldevs.argtypes = [
                ctypes.POINTER(ctypes.POINTER(_pcap_if)), c_char_p]
            _wpcap.pcap_findalldevs.restype = c_int
            _wpcap.pcap_freealldevs.argtypes = [ctypes.POINTER(_pcap_if)]
            _wpcap.pcap_open_live.argtypes = [c_char_p, c_int, c_int, c_int, c_char_p]
            _wpcap.pcap_open_live.restype = c_void_p
            _wpcap.pcap_close.argtypes = [c_void_p]
            _wpcap.pcap_next_ex.argtypes = [
                c_void_p,
                ctypes.POINTER(ctypes.POINTER(_pcap_pkthdr)),
                ctypes.POINTER(ctypes.POINTER(ctypes.c_ubyte))]
            _wpcap.pcap_next_ex.restype = c_int
            _wpcap.pcap_datalink.argtypes = [c_void_p]
            _wpcap.pcap_datalink.restype = c_int
            _wpcap.pcap_compile.argtypes = [
                c_void_p, ctypes.POINTER(_bpf_program), c_char_p, c_int, c_uint]
            _wpcap.pcap_compile.restype = c_int
            _wpcap.pcap_setfilter.argtypes = [c_void_p, ctypes.POINTER(_bpf_program)]
            _wpcap.pcap_setfilter.restype = c_int
            _wpcap.pcap_freecode.argtypes = [ctypes.POINTER(_bpf_program)]
            _wpcap.pcap_geterr.argtypes = [c_void_p]
            _wpcap.pcap_geterr.restype = c_char_p
            _wpcap.pcap_lib_version.restype = c_char_p
        except AttributeError as exc:
            err = "wpcap.dll 接口签名不匹配：%s" % exc
            _wpcap = None
            continue
        HAS_NPCAP = True
        NPCAP_ERROR = ""
        return True

    HAS_NPCAP = False
    NPCAP_ERROR = err or "未找到 wpcap.dll（Npcap 未安装）"
    return False


def npcap_error(handle=None):
    """取 Npcap 最后一次错误文本。"""
    try:
        if _wpcap is None:
            return ""
        p = _wpcap.pcap_geterr(handle) if handle else None
        if p:
            return p.decode("utf-8", "replace").strip()
    except Exception:
        pass
    return ""


def npcap_devices():
    """枚举 Npcap 设备 → [{"npf", "desc", "ips"}, ...]"""
    if not load_wpcap():
        return []
    errbuf = ctypes.create_string_buffer(PCAP_ERRBUF_SIZE)
    head = ctypes.POINTER(_pcap_if)()
    if _wpcap.pcap_findalldevs(ctypes.byref(head), errbuf) != 0:
        global NPCAP_ERROR
        try:
            NPCAP_ERROR = "pcap_findalldevs 失败：" + errbuf.value.decode(
                "utf-8", "replace").strip()
        except Exception:
            pass
        return []
    out = []
    try:
        p = head
        while p:
            dev = p.contents
            name = (dev.name or b"").decode("utf-8", "replace")
            desc = (dev.description or b"").decode("utf-8", "replace")
            ips = []
            a = dev.addresses
            while a:
                ip = _sockaddr_ipv4(a.contents.addr)
                if ip and ip != "0.0.0.0" and ip not in ips:
                    ips.append(ip)
                a = a.contents.next
            if name:
                out.append({"npf": name, "desc": desc, "ips": ips})
            p = dev.next
    except Exception as exc:
        _log("npcap_devices 解析异常: %r" % exc)
    finally:
        try:
            _wpcap.pcap_freealldevs(head)
        except Exception:
            pass
    return out


def npcap_available():
    """系统里已经装了可用的 Npcap 才返回 True —— 不安装、不分发。"""
    if load_wpcap() and npcap_devices():
        NPCAP_STATE["ready"] = True
        return True
    NPCAP_STATE["ready"] = False
    return False


# ---------------------------------------------------------------------------
# 网卡枚举
# ---------------------------------------------------------------------------
# 用 `route print` 拿 ifIndex + 描述，用 `ipconfig` 拿 IPv4 地址。
# 跨 Win7/10/11/Server，本地化文案容错好；不依赖任何第三方库。
# 每次调用要起两个子进程（约 100ms），所以缓存 3 秒。

_ADAPTER_CACHE = {"ts": 0.0, "list": []}
_ADAPTER_TTL = 3.0


def _run(cmd, timeout=5):
    """运行命令并返回 stdout（自动识别编码：先 UTF-8，再 GBK，再 ACP）。

    Windows 下加 CREATE_NO_WINDOW：cap-bridge.exe 是 console=False 打包的，
    没有控制台可继承；起 netsh 这类控制台子进程时系统会为新控制台开一个窗口，
    表现为「网页一操作（刷新/开始抓包）就有 cmd 窗口一闪而过」。
    """
    creationflags = 0
    if os.name == "nt":
        # subprocess.CREATE_NO_WINDOW 仅 Python 3.7+，用 getattr 兜底到数值常量。
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=timeout, creationflags=creationflags)
    except Exception:
        return ""
    raw = r.stdout
    if not raw:
        return ""
    # 现代 Python（3.6+）在 Windows 默认 console code page 是 UTF-8，
    # 老 Windows 中文系统默认 GBK。挨个试。
    for enc in ("utf-8", "gbk", "mbcs", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _parse_netsh_interfaces(text):
    """解析 `netsh interface ipv4 show interfaces` → [(ifIndex, name), ...]

    输出格式（中文系统）：
      Idx     Met         MTU          状态                名称
      ---  ----------  ----------  ------------  ---------------------------
       1          75  4294967295  connected     Loopback Pseudo-Interface 1
      14          25        1500  connected     以太网
    """
    out = []
    for line in text.splitlines():
        s = line.lstrip()
        if not s or s.startswith(("Idx", "Id", "---", "==")):
            continue
        m = re.match(r"^(\d+)\s+\d+\s+\d+\s+\S+\s+(.+)$", s)
        if not m:
            continue
        idx = int(m.group(1))
        name = m.group(2).strip()
        if name:
            out.append((idx, name))
    return out


def _parse_netsh_addresses(text):
    """解析 `netsh interface ipv4 show addresses` → [{name, ips}, ...]

    输出格式：
      接口 "以太网" 的配置
          IP 地址:                           192.168.2.2
          子网前缀:                        192.168.2.0/24
      接口 "Loopback Pseudo-Interface 1" 的配置
          IP 地址:                           127.0.0.1
    """
    out = []
    current = None
    for line in text.splitlines():
        s = line.strip()
        if not s:
            continue
        # 新段落头：「接口 "XXX" 的配置」
        m = re.match(r'^接口\s+"([^"]+)"\s+的配置', s)
        if m:
            if current and current["name"]:
                out.append(current)
            current = {"name": m.group(1).strip(), "ips": []}
            continue
        if current is None:
            continue
        m = re.search(r"IP\s*地址:\s*(\d+\.\d+\.\d+\.\d+)", s)
        if m:
            ip = m.group(1)
            if ip not in current["ips"]:
                current["ips"].append(ip)
    if current and current["name"]:
        out.append(current)
    return out


def _norm(s):
    """规范化字符串用于匹配（去空格、转小写）。"""
    return re.sub(r"\s+", "", s or "").lower()


def _list_adapters_netsh():
    """返回 [{name, description, addresses, ifIndex}, ...]。

    数据源：
      - `netsh interface ipv4 show interfaces` 给 (ifIndex, friendly name)
      - `netsh interface ipv4 show addresses`  给 (name, IPv4 list)
    两者按名字（中文 / 英文都行）直接匹配。
    """
    ifs_text = _run(["netsh", "interface", "ipv4", "show", "interfaces"], timeout=4)
    addr_text = _run(["netsh", "interface", "ipv4", "show", "addresses"], timeout=4)
    ifs = _parse_netsh_interfaces(ifs_text)             # [(idx, name), ...]
    addrs = _parse_netsh_addresses(addr_text)          # [{name, ips}, ...]

    # 以 ipconfig 给的「name」为权威键（中文 "以太网" / 英文 "Wi-Fi"）
    # 用 idx_to_name 反向索引做匹配
    name_to_idx = {}
    for idx, name in ifs:
        name_to_idx[_norm(name)] = idx
        name_to_idx[name] = idx

    out = []
    seen_idx = set()
    for a in addrs:
        nname = _norm(a["name"])
        idx = name_to_idx.get(nname) or name_to_idx.get(a["name"]) or 0

        # 兜底：宽松匹配（包含关系）
        if not idx:
            for k, v in name_to_idx.items():
                if k and nname and (k in nname or nname in k):
                    idx = v
                    break

        if idx and idx in seen_idx:
            continue
        if idx:
            seen_idx.add(idx)

        ips = [ip for ip in a["ips"] if ip != "0.0.0.0"]
        if not ips:
            continue

        out.append({
            "name": a["name"],            # 给前端回传用
            "description": a["name"],      # 显示用
            "addresses": ips,
            "ifIndex": idx,
        })

    # 兜底：如果上面没拿到（netsh 输出被精简了），至少把 ifIndex 列出来
    if not out:
        for idx, name in ifs:
            out.append({
                "name": name,
                "description": name,
                "addresses": [],
                "ifIndex": idx,
            })

    return out


def _merge_npcap(base):
    """把 netsh 的网卡列表和 Npcap 的 \\Device\\NPCAP_{GUID} 设备拼起来。

    匹配优先级：IPv4 地址命中 → 名字/描述互相包含。
    没匹配上的 Npcap 设备（例如 Npcap Loopback Adapter）也一并列出。
    """
    for a in base:
        a.setdefault("npf", "")
    if not (HAS_NPCAP or load_wpcap()):
        return base
    pdevs = npcap_devices()
    used = set()
    for a in base:
        ips = [ip for ip in a.get("addresses", []) if ip and ip != "0.0.0.0"]
        best = None
        for d in pdevs:
            if d["npf"] in used:
                continue
            if ips and any(ip in d["ips"] for ip in ips):
                best = d
                break
        if best is None:
            na = _norm(a.get("name", ""))
            for d in pdevs:
                if d["npf"] in used:
                    continue
                nd = _norm(d["desc"])
                if na and nd and (na in nd or nd in na):
                    best = d
                    break
        if best is not None:
            used.add(best["npf"])
            a["npf"] = best["npf"]
    for d in pdevs:
        if d["npf"] in used:
            continue
        base.append({
            "name": d["npf"],
            "description": d["desc"] or d["npf"],
            "addresses": d["ips"],
            "ifIndex": 0,
            "npf": d["npf"],
        })
    return base


def _default_local_ip():
    """探出「系统当前上网用的那张网卡」的本机 IP。

    做法：UDP socket 只 connect、**不发包** —— 内核按路由表挑出口网卡（多条默认路由时取度量最优的），
    getsockname() 返回的就是那张网卡的本机地址。比解析 `netsh … show route` 简单得多，
    也不需要管理员权限。

    ⚠ 这件事**必须在服务端做**：网页只能拿到网卡列表，拿不到本机出口 IP。
    ⚠ 完全没网（没有任何默认路由）时返回 "" —— 调用方要能接受空值。
    """
    for host, port in (("8.8.8.8", 80), ("223.5.5.5", 53), ("114.114.114.114", 53)):
        s = None
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.settimeout(0.25)
            s.connect((host, port))
            ip = s.getsockname()[0]
            if ip and ip != "0.0.0.0":
                return ip
        except Exception:
            continue
        finally:
            if s is not None:
                try:
                    s.close()
                except Exception:
                    pass
    return ""


def list_adapters():
    """返回 [{name, description, addresses, ifIndex, npf, default}, ...]（带 3 秒缓存）。

    `default=True` 的那张 = **系统当前上网用的网卡**，网页据此自动选中（见 `index-ui.js` 的
    `loadDevices()`），省掉用户自己挑网卡这一步 —— 挑错网卡是抓不到数据最常见的原因。
    """
    now = time.time()
    if now - _ADAPTER_CACHE["ts"] < _ADAPTER_TTL and _ADAPTER_CACHE["list"]:
        return _ADAPTER_CACHE["list"]
    try:
        out = _merge_npcap(_list_adapters_netsh())
    except Exception as exc:
        _log("网卡枚举异常: %r" % exc)
        out = []
    # 标记默认出口网卡。跟着同一份缓存走 —— 最多 3 秒才重探一次，不会拖慢列表刷新。
    dip = ""
    try:
        dip = _default_local_ip()
    except Exception:
        pass
    for a in out:
        a["default"] = bool(dip) and dip in (a.get("addresses") or [])
    _ADAPTER_CACHE["ts"] = now
    _ADAPTER_CACHE["list"] = out
    return out


def find_adapter(name_or_desc):
    """根据前端传来的 device 字段找网卡（含 Npcap 设备路径）。"""
    for a in list_adapters():
        if a["name"] == name_or_desc or a["description"] == name_or_desc:
            return a
    return None


# ---------------------------------------------------------------------------
# pcap 字节流封装
# ---------------------------------------------------------------------------

# WinDivert 单包最大 65535 字节（IP 层），加上以太网帧头 14 字节 = 65549。
MAX_SNAPLEN = 65549

GLOBAL_HEADER = struct.pack("<IHHiIII", 0xA1B2C3D4, 2, 4, 0, 0, MAX_SNAPLEN, 1)


def _wrap_ip(payload):
    """把裸 IP 包封装成以太网帧（linktype=1），与前端解析器行为一致。"""
    if not payload:
        return None
    version = payload[0] >> 4
    if version == 4:
        return b"\x00" * 6 + b"\x00" * 6 + b"\x08\x00" + payload
    if version == 6:
        return b"\x00" * 6 + b"\x00" * 6 + b"\x86\xdd" + payload
    return None


def _ensure_ethernet(frame, dlt=DLT_EN10MB):
    """把 Npcap 给的帧统一成 DLT_EN10MB（以太网）格式。

    - DLT_EN10MB(1)      ：已是完整以太网帧，原样返回
    - DLT_RAW(101)/12    ：裸 IP 包，补一个假的以太网头
    - DLT_NULL(0)/LOOP   ：4 字节地址族头，剥掉后当裸 IP 处理
    - 其它                ：靠以太类型 / IP 版本号猜
    """
    if not frame:
        return None
    if dlt == DLT_EN10MB and len(frame) >= 14:
        return frame
    if dlt in (DLT_RAW, 12):
        return _wrap_ip(frame)
    if len(frame) >= 14:
        try:
            if struct.unpack("!H", frame[12:14])[0] in (0x0800, 0x86DD, 0x0806):
                return frame
        except Exception:
            pass
    if dlt in (DLT_NULL, DLT_LOOP) and len(frame) > 4:
        return _wrap_ip(frame[4:])
    return _wrap_ip(frame)


def make_record(frame, ts=None):
    """pcap record: 16字节头 + 帧数据。"""
    if ts is None:
        ts = time.time()
    sec = int(ts)
    usec = int(round((ts - sec) * 1e6)) % 1000000
    return struct.pack("<IIII", sec, usec, len(frame), len(frame)) + frame


# ---------------------------------------------------------------------------
# 抓包线程（WinDivert 实现）
# ---------------------------------------------------------------------------

class Capture:
    def __init__(self):
        self.handle = None
        self.thread = None
        self.running = False
        self.lock = threading.Lock()
        self.last_error = ""
        self.device = ""
        self.if_index = 0
        self.port = 0
        self.engine = ""            # "Npcap" | "WinDivert" | ""
        self.datalink = DLT_EN10MB  # Npcap 设备的数据链路类型
        self.packets = 0
        self.bytes = 0
        self.clients = set()
        self._q = queue.Queue(maxsize=4096)
        # 原始 pcap 存档（见 _open_dump）：抓包时每一帧同时落盘一份，
        # 便于事后复现「某个数据没显示出来」这类问题 —— 否则只能重抓。
        self.dump_file = None
        self.dump_path = ""
        self.dump_records = 0
        self.dump_bytes = 0

    def _open_dump(self):
        """开始抓包时在运行目录开一个 capture-<时间>.pcap"""
        self._close_dump()
        try:
            name = "capture-" + time.strftime("%Y%m%d-%H%M%S") + ".pcap"
            path = os.path.join(BASE_DIR, name)
            f = open(path, "wb")
            f.write(GLOBAL_HEADER)
            self.dump_file = f
            self.dump_path = path
            self.dump_records = 0
            self.dump_bytes = 0
            _log("pcap 存档开始：%s" % path)
        except Exception as exc:
            self.dump_file = None
            self.dump_path = ""
            _log("pcap 存档打开失败：%r" % (exc,))

    def _close_dump(self):
        f = self.dump_file
        if f is None:
            return
        self.dump_file = None
        try:
            f.flush()
            f.close()
        except Exception:
            pass
        if self.dump_records:
            _log("pcap 存档结束：%s（%d 帧 / %.1f KB）"
                 % (self.dump_path, self.dump_records, self.dump_bytes / 1024.0))

    def _emit(self, rec):
        """一帧收上来：先写进本地存档，再推给所有网页客户端。

        存档和推流用同一份字节（都是以太网帧 + 经典 pcap 记录头），
        所以导出的文件可以直接拖回网页「导入」里复现。
        """
        self.packets += 1
        self.bytes += len(rec)
        f = self.dump_file
        if f is not None:
            try:
                f.write(rec)
                self.dump_records += 1
                self.dump_bytes += len(rec)
                if self.dump_records % 64 == 0:
                    f.flush()
            except Exception:
                pass
        try:
            self._q.put_nowait(rec)
        except queue.Full:
            pass

    def add_client(self):
        q = queue.Queue(maxsize=2048)
        with self.lock:
            self.clients.add(q)
        return q

    def remove_client(self, q):
        with self.lock:
            self.clients.discard(q)

    def _fanout(self):
        while True:
            data = self._q.get()
            with self.lock:
                targets = list(self.clients)
            for q in targets:
                try:
                    q.put_nowait(data)
                except queue.Full:
                    pass

    def start_dispatcher(self):
        threading.Thread(target=self._fanout, daemon=True).start()

    def start(self, device, port):
        with self.lock:
            if self.running:
                return {"ok": True, "error": "", "engine": self.engine}

        ad = find_adapter(device)
        if not ad:
            return {"ok": False, "error": "找不到网卡：" + device + "（请在网页下拉里重新选择）"}
        port = int(port or 8195)
        errs = []
        seen = []

        # 固定顺序：已装 Npcap 优先 → WinDivert（兜底）
        for name in ("npcap", "windivert"):
            if name == "npcap":
                # 机器已装 Npcap 才用（装了 Wireshark / Nmap 的用户），我们不安装也不分发
                if not npcap_available():
                    errs.append("Npcap 不可用：" + (NPCAP_ERROR or "本机未安装"))
                    continue
                npf = ad.get("npf") or ""
                if not npf:
                    errs.append("网卡「%s」没能映射到 Npcap 设备" % device)
                    continue
                ok, err = self._start_npcap(npf, device, port)
                if ok:
                    self.engine = "Npcap"
                    return {"ok": True, "error": "", "engine": "Npcap"}
                errs.append(err)
                seen.append("Npcap")

            elif name == "windivert":
                if not HAS_WINDIVERT:
                    errs.append("WinDivert 不可用：" + (WINDIVERT_ERROR or "未找到 WinDivert.dll"))
                    continue
                ok, err = self._start_windivert(ad, device, port)
                if ok:
                    self.engine = "WinDivert"
                    return {"ok": True, "error": "", "engine": "WinDivert"}
                errs.append(err)
                seen.append("WinDivert")

        errs.append("（已依次尝试：%s，全部失败）" % " → ".join(seen or ["无可用引擎"]))
        errs.append("想获得更好的抓包质量（含回环流量 / 802.11 原始帧），"
                    "可自行安装 Npcap：%s" % NPCAP_DOWNLOAD_URL)
        msg = "\n\n".join(errs)[:1200]
        self.last_error = msg
        _log("抓包启动失败: %s" % msg.replace("\n", " | "))
        return {"ok": False, "error": msg}

    def _start_npcap(self, npf, device, port):
        errbuf = ctypes.create_string_buffer(PCAP_ERRBUF_SIZE)
        h = _wpcap.pcap_open_live(npf.encode("utf-8"), MAX_SNAPLEN, 1, 100, errbuf)
        if not h:
            msg = errbuf.value.decode("utf-8", "replace").strip()
            return False, ("Npcap 打开网卡失败：%s\n"
                           "请右键 cap-bridge.exe → 以管理员身份运行" % (msg or "未知错误"))
        prog = _bpf_program()
        filt = ("tcp port %d or udp port %d" % (port, port)).encode("utf-8")
        if _wpcap.pcap_compile(h, byref(prog), filt, 1, 0) != 0:
            e = npcap_error(h)
            _wpcap.pcap_close(h)
            return False, "Npcap 过滤规则编译失败：%s" % (e or "未知错误")
        if _wpcap.pcap_setfilter(h, byref(prog)) != 0:
            e = npcap_error(h)
            _wpcap.pcap_close(h)
            return False, "Npcap 设置过滤器失败：%s" % (e or "未知错误")
        try:
            _wpcap.pcap_freecode(byref(prog))
        except Exception:
            pass

        self.handle = h
        self.datalink = _wpcap.pcap_datalink(h)
        self.device = device
        self.port = port
        self.packets = 0
        self.bytes = 0
        self.running = True
        self.last_error = ""
        self._open_dump()
        self.thread = threading.Thread(target=self._loop_npcap, daemon=True)
        self.thread.start()
        _log("抓包启动 Npcap device=%s npf=%s port=%d dlt=%d" % (device, npf, port, self.datalink))
        return True, ""

    def _start_windivert(self, ad, device, port):
        if_index = ad.get("ifIndex") or 0
        if not if_index:
            return False, "网卡「%s」没有有效的接口索引（可能未启用）" % device

        filt = (
            "ifIdx == %d and "
            "(tcp.SrcPort == %d or tcp.DstPort == %d or "
            "udp.SrcPort == %d or udp.DstPort == %d)"
        ) % (if_index, port, port, port, port)

        handle = _windivert.WinDivertOpen(
            filt.encode("utf-8"),
            WINDIVERT_LAYER_NETWORK,
            0,
            WINDIVERT_FLAG_SNIFF,
        )
        if not handle or handle == INVALID_HANDLE_VALUE:
            msg = "WinDivertOpen 失败：" + (wd_last_error() or "未知错误")
            err = ctypes.windll.kernel32.GetLastError()
            if err == 5:
                msg += "\n请右键 cap-bridge.exe → 以管理员身份运行"
            elif err == 2:
                msg += "\n请确认 WinDivert.dll / WinDivert64.sys / WinDivert32.sys 都在 exe 同目录"
            elif err in (577, 1275):
                msg += ("\n该驱动被安全软件判定为「漏洞驱动」并拦截（WinDivert 是知名 BYOVD 驱动）。"
                        "\n已自动改用 Npcap，若仍失败请在安全软件里放行，或卸载安全软件后重试。")
            return False, msg

        self.handle = handle
        self.if_index = if_index
        self.device = device
        self.port = port
        self.packets = 0
        self.bytes = 0
        self.running = True
        self.last_error = ""
        self._open_dump()
        self.thread = threading.Thread(target=self._loop_windivert, daemon=True)
        self.thread.start()
        _log("抓包启动 WinDivert device=%s ifIndex=%s port=%d" % (device, if_index, port))
        return True, ""

    def _loop_npcap(self):
        hdr = ctypes.POINTER(_pcap_pkthdr)()
        data = ctypes.POINTER(ctypes.c_ubyte)()
        while self.running:
            rc = _wpcap.pcap_next_ex(self.handle, byref(hdr), byref(data))
            if rc == 0:
                continue          # 100ms 读超时，继续轮询
            if rc != 1:
                break             # -1 出错 / -2 EOF
            try:
                h = hdr.contents
                caplen = int(h.caplen)
                if caplen <= 0 or caplen > MAX_SNAPLEN:
                    continue
                frame = ctypes.string_at(data, caplen)
                eth = _ensure_ethernet(frame, self.datalink)
                if not eth:
                    continue
                ts = float(h.ts.tv_sec) + float(h.ts.tv_usec) / 1e6
                if ts < 1e9 or ts > 4.2e9:
                    ts = time.time()
                rec = make_record(eth, ts)
            except Exception:
                continue
            self._emit(rec)
        self.running = False

    def _loop_windivert(self):
        packet_buf = ctypes.create_string_buffer(MAX_SNAPLEN)
        recv_len = c_uint(0)
        addr = WINDIVERT_ADDRESS()

        while self.running:
            ok = _windivert.WinDivertRecv(
                self.handle,
                packet_buf,
                MAX_SNAPLEN,
                byref(recv_len),
                byref(addr),
            )
            if not ok:
                err = ctypes.windll.kernel32.GetLastError()
                # 6 = ERROR_INVALID_HANDLE（已被关闭）；995 = ERROR_OPERATION_ABORTED
                if err in (0, 6, 995):
                    break
                continue

            caplen = recv_len.value
            if caplen <= 0:
                continue
            if caplen > MAX_SNAPLEN:
                caplen = MAX_SNAPLEN

            frame = packet_buf.raw[:caplen]
            eth = _wrap_ip(frame)
            if not eth:
                continue

            # WinDivert Timestamp 是 Unix 微秒（since 1970-01-01）
            ts = float(addr.Timestamp) / 1e6
            if ts < 1e9:
                ts = time.time()

            rec = make_record(eth, ts)
            self._emit(rec)
        self.running = False

    def stop(self):
        if not self.running:
            return {"ok": True, "packets": self.packets}
        self.running = False
        if self.handle:
            try:
                if self.engine == "Npcap":
                    _wpcap.pcap_close(self.handle)
                else:
                    _windivert.WinDivertClose(self.handle)
            except Exception:
                pass
            self.handle = None
        if self.thread:
            self.thread.join(timeout=3)
        self.thread = None
        self.engine = ""
        self._close_dump()
        return {"ok": True, "packets": self.packets, "bytes": self.bytes,
                "pcap": self.dump_path, "pcapRecords": self.dump_records}

    def status(self):
        try:
            n_clients = len(self.clients)
        except Exception:
            n_clients = 0
        return {
            "capturing": self.running,
            "packets": self.packets,
            "bytes": self.bytes,
            "device": self.device,
            "port": self.port,
            "error": self.last_error,
            "engine": self.engine,
            "clients": n_clients,
        }


CAP = Capture()
CAP.start_dispatcher()

HTTP_SERVER = None

LOG_FILE = os.path.join(BASE_DIR, "cap-bridge.log")
HELP_URL = "https://roco.lua.hk/"
MAIN_ARGS = {}


def _log(msg):
    try:
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(time.strftime("[%Y-%m-%d %H:%M:%S] ") + msg + "\n")
    except Exception:
        pass


_EXIT_NOTIFIED = {"done": False}   # 退出弹窗只弹一次（网页触发退出和 finally 收尾会各调一次）


def _show_msg_async(title, content, open_url=None):
    """在子线程里弹原生 MessageBox（系统信息框），不阻塞 HTTP server；可选自动打开 URL。"""
    def _run():
        try:
            ctypes.windll.user32.MessageBoxW(0, content, title, 0x40 | 0x1000)
        except Exception as exc:
            _log("MessageBox 失败: %s" % exc)
        if open_url:
            try:
                os.startfile(open_url)
            except Exception as exc:
                _log("startfile 打开帮助页失败 (%s): %s" % (open_url, exc))
                try:
                    import webbrowser
                    webbrowser.open(open_url)
                except Exception as exc2:
                    _log("webbrowser.open 也失败: %s" % exc2)
    threading.Thread(target=_run, daemon=True).start()


def _notify_started(port):
    npcap_ok = bool((HAS_NPCAP or load_wpcap()) and npcap_devices())
    wd_ok = HAS_WINDIVERT
    eng = " / ".join(k for k, ok in (("Npcap", npcap_ok),
                                      ("WinDivert", wd_ok)) if ok) or "无"
    content = (
        "Re洛克工具箱 · 本地抓包服务启动成功\n\n"
        "可用引擎: %s\n"
        "本机地址: http://127.0.0.1:%d\n"
        "运行目录: %s\n\n"
        "现在可以在网页上开始抓包。\n\n"
        "详细使用说明已自动打开网页。" % (eng, port, BASE_DIR)
    )
    _log("启动成功弹窗 + 打开 %s" % HELP_URL)
    _show_msg_async("cap-bridge.exe 启动成功", content, open_url=HELP_URL)


def _notify_failed(reason, port):
    content = (
        "Re洛克工具箱 · cap-bridge.exe 启动失败\n\n"
        "原因: %s\n\n"
        "可能原因:\n"
        "  • 没有以管理员身份运行\n"
        "  • WinDivert 驱动加载失败（缺 .sys 文件）\n"
        "  • 端口 %d 被其它程序占用\n\n"
        "修复方法已自动打开网页，关闭此弹窗后请按指引处理。" % (reason, port)
    )
    _log("启动失败弹窗: %s" % reason)
    _show_msg_async("cap-bridge.exe 启动失败", content, open_url=HELP_URL)


def _notify_exited(reason=""):
    # 退出提示改由网页弹窗负责：前端「退出服务」确认后自己弹网页提示，
    # 这里不再弹原生 MessageBox（避免「电脑弹窗」打扰）。
    if _EXIT_NOTIFIED["done"]:
        return
    _EXIT_NOTIFIED["done"] = True
    _log("服务已退出: %s" % reason)


def _cleanup_mei_dir():
    """静默清理 PyInstaller 解压出来的 _MEIxxxxxx 临时目录。

    为什么需要：PyInstaller onefile 启动时会把所有脚本 + DLL + 资源解压到
    runtime_tmpdir 指定的位置（这里我们设的是 cap-bridge-mei/_MEIxxxxxx）。
    bootloader 在进程退出时会尝试递归删除这个目录，但如果该目录里还有
    文件被占用（典型场景：安全软件正在扫描刚释放的 dll、被另一个进程持有、
    WinDivert64.sys 还没完全卸载），就会触发 Windows 的
    "Failed to remove temporary directory" 警告弹窗。

    修法：在我们自己脚本的退出点（在弹退出弹窗之后），先用 os.chmod 解开
    所有文件，再 ignore_errors 删一遍。这样 PyInstaller bootloader 看到
    目录已经空了就不会再报错。
    """
    # 注意：onefile 模式下 bootloader 设置的是 sys._MEIPASS，而环境变量
    # _MEIPASS / _MEIPASS2 在子进程里通常已经被清掉了。只查环境变量会直接
    # 空手而归（这也是之前一直报 "Failed to remove temporary directory" 的原因）。
    mei = getattr(sys, "_MEIPASS", None)
    if not (mei and os.path.isdir(mei)):
        mei = None
        for k in ("_MEIPASS", "_MEIPASS2"):
            v = os.environ.get(k)
            if v and os.path.isdir(v):
                mei = v
                break
    if not mei:
        _log("MEI 清理跳过：取不到 _MEIPASS")
        return

    # 别删自己所在的脚本目录（极少触发，但保险）
    try:
        here = os.path.dirname(os.path.abspath(sys.argv[0] if sys.argv else __file__))
        if os.path.normcase(mei) == os.path.normcase(here):
            return
    except Exception:
        pass

    # 1) 解开所有文件的只读 / 系统属性
    for root, dirs, files in os.walk(mei):
        for name in files + dirs:
            p = os.path.join(root, name)
            try:
                # 去掉只读
                os.chmod(p, 0o777)
                # 去掉系统属性（attrib -s -h）
                try:
                    import ctypes
                    FILE_ATTRIBUTE_NORMAL = 0x80
                    ctypes.windll.kernel32.SetFileAttributesW(p, FILE_ATTRIBUTE_NORMAL)
                except Exception:
                    pass
            except Exception:
                pass

    # 2) 删除（吞错）
    try:
        shutil.rmtree(mei, ignore_errors=True)
    except Exception:
        pass

    # 3) 如果 cap-bridge-mei 父目录也空了，把它也删了
    parent = os.path.dirname(mei)
    try:
        if os.path.isdir(parent) and not os.listdir(parent):
            os.rmdir(parent)
    except Exception:
        pass

    _log("MEI 临时目录清理: %s" % mei)
    # 同步写一个 .cleanup-marker 文件标记清理完成（让用户能看到我们确实跑了）
    try:
        marker = os.path.join(os.path.dirname(__file__) or os.getcwd(), "_mei-cleaned.txt")
        with open(marker, "a", encoding="utf-8") as f:
            f.write("%s  cleaned MEI=%s\n" % (time.strftime("%H:%M:%S"), mei))
    except Exception:
        pass
    # 同时 stdout 打一份（PyInstaller bootloader 退出时可能 flush 不到 stderr）
    try:
        sys.stdout.write("[cap-bridge] MEI cleaned: %s\n" % mei)
        sys.stdout.flush()
    except Exception:
        pass


# ---------------------------------------------------------------------------
# 驱动管理（安装 / 卸载）
# ---------------------------------------------------------------------------
# Npcap    ：官方 EV + WHQL 签名驱动，不在安全软件黑名单。安装 = 联网下载官方
#            安装包再跑官方安装向导（有 UI，用户点几下）；卸载 = 运行官方卸载程序。
# WinDivert：内置 .sys，用 SCM（服务控制管理器）注册成内核服务 / 删除服务，免下载；
#            但 WinDivert64.sys 在安全软件 BYOVD 黑名单里，可能仍被拦。

NPCAP_DIST_URL = "https://npcap.com/dist/npcap-1.81.exe"

# Npcap 下载进度（供 /api/npcap/download/progress 与前端轮询共享）
_NPCAP_DL = {
    "state": "idle",      # idle / downloading / done / error
    "downloaded": 0,      # 已下载字节
    "total": 0,           # 总字节（Content-Length，未知为 0）
    "percent": 0,         # 0-100
    "error": "",          # 错误信息
    "path": "",           # 下载到的本地路径
}
WD_SERVICE_NAME = "WinDivert"
WD_SERVICE_DISPLAY = "WinDivert Packet Capture Driver"

SERVICE_KERNEL_DRIVER = 0x00000001
SERVICE_DEMAND_START = 0x00000003
SERVICE_ERROR_NORMAL = 0x00000001
SERVICE_RUNNING = 0x00000004
SERVICE_STOPPED = 0x00000001
SERVICE_STOP = 0x00000001
SERVICE_ALL_ACCESS = 0xF01FF
SC_MANAGER_ALL_ACCESS = 0xF003F
ERROR_SERVICE_EXISTS = 1073
ERROR_SERVICE_DOES_NOT_EXIST = 1060
ERROR_SERVICE_ALREADY_RUNNING = 1056


class _SERVICE_STATUS(ctypes.Structure):
    _fields_ = [
        ("dwServiceType", ctypes.c_uint32),
        ("dwCurrentState", ctypes.c_uint32),
        ("dwControlsAccepted", ctypes.c_uint32),
        ("dwWin32ExitCode", ctypes.c_uint32),
        ("dwServiceSpecificExitCode", ctypes.c_uint32),
        ("dwCheckPoint", ctypes.c_uint32),
        ("dwWaitHint", ctypes.c_uint32),
    ]


def _scm():
    """返回配置好签名 / 返回值的 advapi32（保证 64 位句柄不截断）。"""
    a = ctypes.windll.advapi32
    a.OpenSCManagerW.restype = ctypes.c_void_p
    a.OpenSCManagerW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint32]
    a.OpenServiceW.restype = ctypes.c_void_p
    a.OpenServiceW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_uint32]
    a.CreateServiceW.restype = ctypes.c_void_p
    a.CreateServiceW.argtypes = [
        ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint32,
        ctypes.c_uint32, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_wchar_p,
        ctypes.c_wchar_p, ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_wchar_p,
        ctypes.c_wchar_p,
    ]
    a.DeleteService.restype = ctypes.c_bool
    a.DeleteService.argtypes = [ctypes.c_void_p]
    a.StartServiceW.restype = ctypes.c_bool
    a.StartServiceW.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p]
    a.ControlService.restype = ctypes.c_bool
    a.ControlService.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_void_p]
    a.CloseServiceHandle.restype = ctypes.c_bool
    a.CloseServiceHandle.argtypes = [ctypes.c_void_p]
    a.QueryServiceStatus.restype = ctypes.c_bool
    a.QueryServiceStatus.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
    # 失败后 ctypes.windll.kernel32.GetLastError() 必须拿到本次调用的错误码，否则会取到过期值
    for _fn in (a.OpenSCManagerW, a.OpenServiceW, a.CreateServiceW, a.DeleteService,
                a.StartServiceW, a.ControlService, a.QueryServiceStatus):
        try:
            _fn.use_last_error = True
        except Exception:
            pass
    return a


_WINERROR_MAP = {
    2: "系统找不到指定的文件",
    5: "拒绝访问（权限不足，需要管理员身份）",
    87: "参数错误",
    1056: "服务已在运行",
    1060: "指定的服务未安装",
    1062: "服务启动失败",
    1073: "指定的服务已存在",
    1077: "服务从未启动",
}


def _winerror():
    code = ctypes.windll.kernel32.GetLastError()
    if not code:
        return "未知错误"
    if code in _WINERROR_MAP:
        return "%d: %s" % (code, _WINERROR_MAP[code])
    try:
        buf = ctypes.create_unicode_buffer(256)
        ctypes.windll.kernel32.FormatMessageW(0x1000, None, code, 0, buf, 256, None)
        txt = buf.value.strip()
        if txt:
            return "%d: %s" % (code, txt)
    except Exception:
        pass
    return "%d" % code


def _wd_sys_path():
    name = "WinDivert64.sys" if sys.maxsize > 2**32 else "WinDivert32.sys"
    p = _resource_path(name)
    return p if os.path.exists(p) else ""


def _wd_service_state():
    """返回 (state, error)，state ∈ not_installed / running / stopped / unknown。"""
    a = _scm()
    h = a.OpenSCManagerW(None, None, SC_MANAGER_ALL_ACCESS)
    if not h:
        return "unknown", "OpenSCManager 失败（需要管理员权限）：" + _winerror()
    try:
        svc = a.OpenServiceW(h, WD_SERVICE_NAME, SERVICE_ALL_ACCESS)
        if not svc:
            err = ctypes.windll.kernel32.GetLastError()
            if err == ERROR_SERVICE_DOES_NOT_EXIST:
                return "not_installed", ""
            return "unknown", "OpenService 失败：" + _winerror()
        try:
            st = _SERVICE_STATUS()
            if not a.QueryServiceStatus(svc, ctypes.byref(st)):
                return "unknown", "QueryServiceStatus 失败：" + _winerror()
            if st.dwCurrentState == SERVICE_RUNNING:
                return "running", ""
            return "stopped", ""
        finally:
            a.CloseServiceHandle(svc)
    finally:
        a.CloseServiceHandle(h)


def install_windivert():
    """把内置的 WinDivert64/32.sys 注册成内核服务并启动（需管理员）。"""
    path = _wd_sys_path()
    if not path:
        return {"ok": False, "error": "找不到 WinDivert 驱动文件（WinDivert64.sys / WinDivert32.sys 应在 exe 同目录）"}
    a = _scm()
    h = a.OpenSCManagerW(None, None, SC_MANAGER_ALL_ACCESS)
    if not h:
        return {"ok": False, "error": "OpenSCManager 失败（需要管理员权限）：" + _winerror()}
    try:
        svc = a.OpenServiceW(h, WD_SERVICE_NAME, SERVICE_ALL_ACCESS)
        if not svc:
            svc = a.CreateServiceW(
                h, WD_SERVICE_NAME, WD_SERVICE_DISPLAY, SERVICE_ALL_ACCESS,
                SERVICE_KERNEL_DRIVER, SERVICE_DEMAND_START, SERVICE_ERROR_NORMAL,
                path, None, None, None, None, None,
            )
            if not svc:
                err = ctypes.windll.kernel32.GetLastError()
                if err == ERROR_SERVICE_EXISTS:
                    svc = a.OpenServiceW(h, WD_SERVICE_NAME, SERVICE_ALL_ACCESS)
                else:
                    return {"ok": False, "error": "创建驱动服务失败：" + _winerror()}
        if not svc:
            return {"ok": False, "error": "打开驱动服务失败：" + _winerror()}
        try:
            if not a.StartServiceW(svc, 0, None):
                err = ctypes.windll.kernel32.GetLastError()
                if err != ERROR_SERVICE_ALREADY_RUNNING:
                    return {"ok": False, "error": "启动驱动服务失败：" + _winerror()}
            return {"ok": True, "message": "WinDivert 驱动已注册并启动（服务名 %s）" % WD_SERVICE_NAME}
        finally:
            a.CloseServiceHandle(svc)
    finally:
        a.CloseServiceHandle(h)


def uninstall_windivert():
    """停止并删除 WinDivert 内核服务（需管理员）。"""
    a = _scm()
    h = a.OpenSCManagerW(None, None, SC_MANAGER_ALL_ACCESS)
    if not h:
        return {"ok": False, "error": "OpenSCManager 失败（需要管理员权限）：" + _winerror()}
    try:
        svc = a.OpenServiceW(h, WD_SERVICE_NAME, SERVICE_ALL_ACCESS)
        if not svc:
            err = ctypes.windll.kernel32.GetLastError()
            if err == ERROR_SERVICE_DOES_NOT_EXIST:
                return {"ok": True, "message": "WinDivert 驱动本来就没注册"}
            return {"ok": False, "error": "打开驱动服务失败：" + _winerror()}
        try:
            st = _SERVICE_STATUS()
            a.QueryServiceStatus(svc, ctypes.byref(st))
            if st.dwCurrentState == SERVICE_RUNNING:
                a.ControlService(svc, SERVICE_STOP, ctypes.byref(st))
                time.sleep(0.4)
            if not a.DeleteService(svc):
                return {"ok": False, "error": "删除驱动服务失败：" + _winerror()}
            return {"ok": True, "message": "WinDivert 驱动服务已删除"}
        finally:
            a.CloseServiceHandle(svc)
    finally:
        a.CloseServiceHandle(h)


def _npcap_uninstaller():
    """定位 Npcap 的官方卸载程序。"""
    pf = os.environ.get("ProgramFiles", r"C:\Program Files")
    pfx = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
    for c in (os.path.join(pf, "Npcap", "uninstall.exe"),
              os.path.join(pfx, "Npcap", "uninstall.exe")):
        if os.path.exists(c):
            return c
    try:
        import winreg
        for sub in (r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\NpcapInst",
                    r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\NpcapInst"):
            try:
                k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, sub)
                v, _ = winreg.QueryValueEx(k, "UninstallString")
                winreg.CloseKey(k)
                if v:
                    return v.strip().strip('"')
            except OSError:
                pass
    except Exception:
        pass
    return ""


def _download_npcap(dst):
    import urllib.request
    _NPCAP_DL["state"] = "downloading"
    _NPCAP_DL["downloaded"] = 0
    _NPCAP_DL["total"] = 0
    _NPCAP_DL["percent"] = 0
    _NPCAP_DL["error"] = ""
    _NPCAP_DL["path"] = dst
    req = urllib.request.Request(NPCAP_DIST_URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=180) as r:
        total = int(r.headers.get("Content-Length") or 0)
        _NPCAP_DL["total"] = total
        done = 0
        with open(dst, "wb") as f:
            while True:
                chunk = r.read(65536)
                if not chunk:
                    break
                f.write(chunk)
                done += len(chunk)
                _NPCAP_DL["downloaded"] = done
                if total > 0:
                    _NPCAP_DL["percent"] = int(done * 100 / total)
    _NPCAP_DL["state"] = "done"
    _NPCAP_DL["percent"] = 100
    return dst


def install_npcap():
    """本地已有安装包就直接装，没有才联网下载（下载到运行目录）。"""
    if npcap_available():
        return {"ok": True, "message": "Npcap 已安装，无需重复安装"}
    dst = os.path.join(BASE_DIR, "npcap-1.81.exe")

    # 本地已有安装包（大小 > 1MB，排除残缺文件），直接启动安装向导，不重复下载
    if os.path.exists(dst) and os.path.getsize(dst) > 1024 * 1024:
        _log("检测到本地已有 Npcap 安装包: %s，直接启动安装向导" % dst)
        _NPCAP_DL["state"] = "done"
        _NPCAP_DL["path"] = dst
        _NPCAP_DL["downloaded"] = os.path.getsize(dst)
        _NPCAP_DL["total"] = os.path.getsize(dst)
        _NPCAP_DL["percent"] = 100
        _NPCAP_DL["error"] = ""
        try:
            os.startfile(dst)
        except Exception as exc:
            return {"ok": False, "error": "启动本地安装包失败：" + str(exc)}
        return {"ok": True, "message": "检测到本地已有安装包，已直接启动安装向导", "local": True}

    def _job():
        try:
            _log("开始下载 Npcap 安装包: %s -> %s" % (NPCAP_DIST_URL, dst))
            _download_npcap(dst)
            _log("Npcap 安装包下载完成: %s" % dst)
            os.startfile(dst)
            _log("已启动 Npcap 安装向导")
        except Exception as exc:
            _log("Npcap 下载/启动失败: %r" % exc)
            _NPCAP_DL["state"] = "error"
            _NPCAP_DL["error"] = str(exc)
            _show_msg_async(
                "cap-bridge.exe",
                "Npcap 安装包下载失败：%s\n\n请手动前往官网下载：%s"
                % (exc, NPCAP_DOWNLOAD_URL),
                open_url=NPCAP_DOWNLOAD_URL,
            )

    threading.Thread(target=_job, daemon=True).start()
    return {"ok": True, "message": "开始下载 Npcap 官方安装包，完成后会自动弹出安装向导"}


def uninstall_npcap():
    un = _npcap_uninstaller()
    if not un:
        return {"ok": False, "error": "找不到 Npcap 卸载程序（可能未安装，或请在「控制面板 → 程序和功能」里手动卸载）"}
    try:
        os.startfile(un)
        return {"ok": True, "message": "已启动 Npcap 卸载程序"}
    except Exception as exc:
        return {"ok": False, "error": "启动卸载程序失败：" + str(exc)}


def driver_status():
    np_ok = npcap_available()
    wd_state, wd_err = _wd_service_state()
    return {
        "npcap": {
            "installed": np_ok,
            "detail": "已安装" if np_ok else ("未安装（%s）" % (NPCAP_ERROR or "可在线安装")),
        },
        "windivert": {
            "installed": (wd_state in ("running", "stopped")),
            "state": wd_state,
            "detail": wd_err or ("已注册并运行" if wd_state == "running"
                                 else ("已注册但未运行" if wd_state == "stopped"
                                       else "未注册")),
        },
    }


# ---------------------------------------------------------------------------
# HTTP 服务
# ---------------------------------------------------------------------------

class BridgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", ALLOW_ORIGIN)
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Type")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers",
                         "Content-Type, Access-Control-Request-Private-Network")
        self.send_header("Access-Control-Max-Age", "86400")
        self.end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            return {}

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/health":
            if not HAS_NPCAP:
                load_wpcap()
            npcap_ok = bool(HAS_NPCAP and npcap_devices())
            wd_ok = HAS_WINDIVERT
            ready = bool(npcap_ok or wd_ok)
            eng = []
            if npcap_ok:
                eng.append("Npcap")
            if wd_ok:
                eng.append("WinDivert(备用)")
            err = ""
            if not ready:
                err = ("抓包环境未就绪。请先在网页「驱动管理」面板安装 Npcap 或 WinDivert，"
                       "并右键 cap-bridge.exe → 以管理员身份运行。")
            return self._json({
                "ready": ready,
                "error": err,
                "baseDir": BASE_DIR,
                "engine": " / ".join(eng) or "无",
                "npcapInstalled": npcap_ok,
                "npcapDownloadUrl": NPCAP_DOWNLOAD_URL,
            })
        if path == "/api/devices":
            return self._json({"devices": list_adapters()})
        if path == "/api/status":
            return self._json(CAP.status())
        if path == "/api/stream":
            return self._stream()
        if path == "/api/driver/status":
            return self._json(driver_status())
        if path == "/api/npcap/download/progress":
            return self._json(_NPCAP_DL)
        return self._json({
            "ok": False,
            "error": "此服务只提供本地 API (/api/*)。请通过你的服务器访问网页。",
        }, 404)

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        payload = self._read_json()
        if path == "/api/driver/install":
            kind = (payload.get("type") or "npcap").lower()
            if kind == "npcap":
                return self._json(install_npcap())
            if kind == "windivert":
                return self._json(install_windivert())
            return self._json({"ok": False, "error": "未知驱动类型：" + kind}, 400)
        if path == "/api/driver/uninstall":
            kind = (payload.get("type") or "npcap").lower()
            if kind == "npcap":
                return self._json(uninstall_npcap())
            if kind == "windivert":
                return self._json(uninstall_windivert())
            return self._json({"ok": False, "error": "未知驱动类型：" + kind}, 400)
        if path == "/api/start":
            device = payload.get("device") or ""
            try:
                port = int(payload.get("port") or 8195)
            except (TypeError, ValueError):
                port = 8195
            return self._json(CAP.start(device, port))
        if path == "/api/stop":
            return self._json(CAP.stop())
        if path == "/api/notify":
            sys.stderr.write("[notify] %s\n" % payload.get("body", ""))
            return self._json({"ok": True})
        if path == "/api/save":
            filename = os.path.basename((payload.get("filename") or "export.json").strip())
            if not filename or filename in (".", ".."):
                filename = "export.json"
            json_str = payload.get("jsonStr") or ""
            out_path = os.path.join(BASE_DIR, filename)
            try:
                with open(out_path, "w", encoding="utf-8") as f:
                    f.write(json_str)
                return self._json({"ok": True, "path": out_path, "size": len(json_str)})
            except OSError as exc:
                return self._json({"ok": False, "error": str(exc)}, 500)
        if path == "/api/shutdown":
            def _do_shutdown():
                try:
                    CAP.stop()
                except Exception:
                    pass
                if HTTP_SERVER is not None:
                    HTTP_SERVER.shutdown()
                _notify_exited("通过网页触发的优雅退出")
            threading.Thread(target=_do_shutdown, daemon=True).start()
            return self._json({"ok": True, "message": "服务正在关闭…"})
        return self._json({"ok": False, "error": "unknown endpoint"}, 404)

    def _stream(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        q = CAP.add_client()
        try:
            self._send_event(base64.b64encode(GLOBAL_HEADER).decode("ascii"))
            while True:
                try:
                    data = q.get(timeout=15)
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    continue
                self._send_event(base64.b64encode(data).decode("ascii"))
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            CAP.remove_client(q)

    def _send_event(self, b64):
        self.wfile.write(("data: %s\n\n" % b64).encode("ascii"))
        self.wfile.flush()


def _try_shutdown_existing(host, port):
    import urllib.request
    url = "http://%s:%d/api/health" % (host, port)
    try:
        with urllib.request.urlopen(url, timeout=0.8) as r:
            r.read()
    except Exception:
        return
    msg = "检测到端口 %d 上已有实例运行，发送关闭指令..." % port
    print("[cap-bridge] " + msg)
    _log(msg)
    try:
        req = urllib.request.Request(
            "http://%s:%d/api/shutdown" % (host, port),
            data=b"{}",
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=2).read()
    except Exception:
        pass

    deadline = time.time() + 4
    while time.time() < deadline:
        try:
            with socket.create_connection((host, port), timeout=0.2):
                time.sleep(0.2)
        except OSError:
            ok = "旧实例已退出，端口已释放"
            print("[cap-bridge] " + ok)
            _log(ok)
            return
    warn = "旧实例未在 4 秒内退出，新实例将尝试 bind"
    print("[cap-bridge] 警告：" + warn)
    _log(warn)




def main():
    global ALLOW_ORIGIN, MAIN_ARGS
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--allow-origin", default=ALLOW_ORIGIN,
                    help="允许访问本服务的页面来源，例如 https://tool.example.com；默认 *")
    args = ap.parse_args()
    ALLOW_ORIGIN = args.allow_origin
    MAIN_ARGS = {"port": args.port, "host": args.host}

    ThreadingHTTPServer.allow_reuse_address = True

    _try_shutdown_existing(args.host, args.port)

    handler = lambda *a, **kw: BridgeHandler(*a, **kw)
    try:
        httpd = ThreadingHTTPServer((args.host, args.port), handler)
    except OSError as exc:
        err = "无法绑定 %s:%d —— %s" % (args.host, args.port, exc)
        sys.stderr.write("[cap-bridge] %s\n"
                         "  可能端口被其他程序占用，或旧实例未正常退出。\n"
                         "  解决：换个端口（如 --port 8766）或在任务管理器结束占用进程。\n"
                         % err)
        _log(err)
        _notify_failed("端口绑定失败：" + str(exc), args.port)
        time.sleep(0.5)
        sys.exit(1)

    # --------------------------------------------------------------
    # 抓包引擎探测（只读，不安装、不下载任何东西）
    #   已装 Npcap → 优先用；否则 WinDivert 兜底。
    #   这里不 sys.exit —— 就算都不可用也要继续提供 HTTP 服务，
    #   好让网页能拿到明确的错误原因。
    # --------------------------------------------------------------
    npcap_ok = bool((HAS_NPCAP or load_wpcap()) and npcap_devices())
    wd_ok = HAS_WINDIVERT
    if not (npcap_ok or wd_ok):
        err = ("抓包环境未就绪：\n"
               "  Npcap     : %s\n"
               "  WinDivert : %s\n"
               "请先在网页「驱动管理」面板安装驱动，并右键 cap-bridge.exe → 以管理员身份运行。"
               % (NPCAP_ERROR or "未安装",
                  WINDIVERT_ERROR or "未找到"))
        sys.stderr.write("[cap-bridge] %s\n" % err)
        _log(err)

    global HTTP_SERVER
    HTTP_SERVER = httpd

    _log("服务启动 port=%d host=%s allow_origin=%s npcap=%s windivert=%s"
         % (args.port, args.host, ALLOW_ORIGIN, npcap_ok, wd_ok))

    threading.Timer(1.5, _notify_started, args=[args.port]).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        try:
            httpd.shutdown()
        except Exception:
            pass
        try:
            httpd.server_close()
        except Exception:
            pass
        try:
            CAP.stop()
        except Exception:
            pass
        _log("服务停止")
        _notify_exited("服务已停止")
        # 静默清理 PyInstaller 解压出来的 _MEIxxxxxx 临时目录
        # 放在最后执行，避免被安全软件后台扫描锁住导致弹 "Failed to remove temporary directory" 警告
        try:
            _cleanup_mei_dir()
        except Exception as exc:
            try:
                _log("MEI cleanup exception: %r" % exc)
            except Exception:
                pass


if __name__ == "__main__":
    main()