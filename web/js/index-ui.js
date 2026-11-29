/**
 * Re洛克工具箱 · 首页（纯 JS，无框架）
 *
 * 【作用】
 *   首页负责「把数据拿到手」这一段：检测抓包环境（服务 / 驱动 / 网卡）→ 开始抓包 →
 *   解析 pcap → 把结果写进存储 → 跳到结果页 result.html。展示由 result-ui.js 负责。
 *
 * 【页面上有什么】
 *   服务状态栏、驱动管理、网卡选择、实时字节监控 —— 都是 PC 专属。
 *   安卓端 android-bridge.js 会把这些区块**整块删掉**，所以本文件的 `$()` 在取不到
 *   节点时返回一个「吞掉所有读写」的替身对象（见下面 els / $ 的注释）。
 *
 * 【什么时候需要动它】
 *   · 要加 / 改抓包环境的检测项 → 「检测环境」那一段
 *   · 要改「解析完成后做什么」→ `importPcapArrayBuffer()`（PC 与安卓共用这条路径）
 *   · ⚠ 数据不在这里：要加数据请改 `web/data/` 下的文件
 *
 * 【依赖】
 *   window.Roco（引擎）、window.CapBridge（web-bridge）、
 *   window.RocoStorage / RocoToast / RocoConfirm / RocoClipboard（shim）
 */
(function () {
  "use strict";
  var R = window.Roco;
  var S = window.RocoStorage;
  var cap = R.capture;
  var CapBridge = window.CapBridge || null;

  var state = {
    pcapInstalled: false,
    isCapturing: false,
    dataCollected: false,
    capReady: false,
    capError: "",
    devices: [],
    autoPickedDevice: "",   // 自动选中的网卡名（用来判断「用户有没有手动改过」）
    selectedDeviceIndex: 0,
    gamePortInput: "8195",
    captureStats: cap.getStats()
  };

  // 服务状态栏状态
  var serviceState = {
    running: null, ready: false, baseDir: "", error: "",
    engine: "", npcapInstalled: null, npcapDownloadUrl: "https://npcap.com/#download"
  };

  // 驱动管理状态
  var driverState = { loaded: false, loading: false, npcap: null, windivert: null, lastError: "" };

  /**
   * 元素替身。
   *
   * 安卓端（android-bridge.js 会先于本文件执行）会把 PC 专属区块整块移除：
   * cap-bridge 服务状态栏、Npcap/WinDivDrive 驱动管理、网卡选择、实时字节监控。
   * 那些区块对应的 els.xxx 在安卓上就是 null。
   *
   * 与其在业务代码里到处判空，不如让 $() 在取不到节点时返回一个「吞掉所有读写」的替身对象，
   * 于是 els.someCard.textContent = ... / els.someBtn.addEventListener(...) 都会静默失效。
   * PC 端元素齐全，替身永远不会被用到。
   */
  function stubEl() {
    return {
      style: {}, dataset: {}, options: [], children: [],
      classList: {
        add: function () {}, remove: function () {}, toggle: function () {},
        contains: function () { return false; }
      },
      appendChild: function () { return null; }, removeChild: function () { return null; },
      insertBefore: function () { return null; }, remove: function () {},
      setAttribute: function () {}, getAttribute: function () { return null; },
      addEventListener: function () {}, removeEventListener: function () {},
      click: function () {}, focus: function () {},
      querySelector: function () { return null; }, querySelectorAll: function () { return []; },
      textContent: "", innerHTML: "", value: "", className: "",
      disabled: false, checked: false
    };
  }

  var $ = function (id) { return document.getElementById(id) || stubEl(); };
  var pollTimer = null;
  var serviceTimer = null;
  var autoStopping = false;
  var npcapDlTimer = null;

  // ---------- DOM 引用 ----------
  var els = {
    statusCard: $("statusCard"), statusIcon: $("statusIcon"), statusTitle: $("statusTitle"),
    statusBtnRow: $("statusBtnRow"), statusErrRow: $("statusErrRow"), statusErr: $("statusErr"),
    deviceSelect: $("deviceSelect"), portInput: $("portInput"), nicHint: $("nicHint"),
    liveMonitor: $("liveMonitor"), liveDot: $("liveDot"), liveStatusTxt: $("liveStatusTxt"),
    doneBadge: $("doneBadge"), liveBytes: $("liveBytes"), liveConn: $("liveConn"),
    liveErr: $("liveErr"), liveLog: $("liveLog"),
    btnToggleCapture: $("btnToggleCapture"), btnImportPcap: $("btnImportPcap"),
    btnGrassMode: $("btnGrassMode"),
    btnGoResult: $("btnGoResult"), donateModal: $("donateModal"),
    pcapFileInput: $("pcapFileInput"),
    serviceDot: $("serviceDot"), serviceTitle: $("serviceTitle"), serviceBadge: $("serviceBadge"),
    serviceDetail: $("serviceDetail"), serviceBtnRow: $("serviceBtnRow"),
    btnStartService: $("btnStartService"), btnRecheckService: $("btnRecheckService"), btnExitService: $("btnExitService"),
    driverCard: $("driverCard"), driverDot: $("driverDot"),
    npcapBadge: $("npcapBadge"), npcapDetail: $("npcapDetail"),
    wdBadge: $("wdBadge"), wdDetail: $("wdDetail"),
    btnNpcapInstall: $("btnNpcapInstall"), btnNpcapUninstall: $("btnNpcapUninstall"),
    btnWdInstall: $("btnWdInstall"), btnWdUninstall: $("btnWdUninstall"),
    btnDriverRefresh: $("btnDriverRefresh")
  };

  // ---------- 状态卡 ----------
  function renderStatus() {
    var ok = state.pcapInstalled && state.capReady;
    els.statusCard.className = "card " + (ok ? "card-status-ok" : "card-status-warning");
    els.statusIcon.textContent = ok ? "🛡️" : "⚠️";
    els.statusTitle.textContent = ok ? "环境已就绪" : state.pcapInstalled ? "抓包驱动未就绪" : "缺少 Npcap 抓包驱动";
    els.statusBtnRow.style.display = state.pcapInstalled ? "none" : "flex";
    els.statusErrRow.style.display = state.capReady ? "none" : "flex";
    els.statusErr.textContent = "⚠️ 抓包环境未就绪：" + (state.capError || "未知");
  }

  // ---------- 检测环境 ----------
  function checkPcapSilent() {
    state.pcapInstalled = cap.isInstalled();
  }

  async function initCapEnv() {
    var e = await cap.checkCapReady().catch(function () { return { ready: false, error: "检测失败" }; });
    state.capReady = !!(e && e.ready);
    state.capError = (e && e.ready) ? "" : (e && e.error) || "抓包环境未就绪";
    renderStatus();
    loadDevices();
  }

  // ---------- 网卡：自动选中「正在上网」的那张 ----------
  // 正常由服务端探测后标在 `default` 字段上（cap-bridge 用 UDP 出口 IP 判定，见其
  // `_default_local_ip()`）。下面是**兜底**：网页走热更新、而用户的 cap-bridge.exe 还是旧版时
  // 拿不到这个字段，就按地址特征尽量推断，实在没把握就不猜。

  /** 虚拟 / 回环 / 蓝牙类网卡的名字特征 —— 这些不该被自动选中 */
  var VIRTUAL_NIC_RE = /virtual|vmware|virtualbox|hyper-?v|loopback|bluetooth|\btap\b|\btun\b|vpn|docker|wsl|npcap|环回|虚拟|蓝牙|隧道/i;

  function isPrivateV4(ip) {
    var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip || ""));
    if (!m) return false;
    var a = Number(m[1]), b = Number(m[2]);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }

  /**
   * 服务端没给 `default` 时的兜底推断。
   * ⚠ **只在有把握时才返回**：候选里只剩一张，或只剩一张带私网 IPv4 的。
   *   有多张候选就返回 null、交给用户自己选 —— 猜错比不猜更糟（选错网卡抓不到任何数据）。
   */
  function guessDeviceByHeuristic() {
    var real = state.devices.filter(function (d) {
      return !VIRTUAL_NIC_RE.test(String(d.name || "") + " " + String(d.label || ""));
    });
    var pool = real.length ? real : state.devices;
    var priv = pool.filter(function (d) {
      return (d.addresses || []).some(isPrivateV4);
    });
    if (priv.length === 1) return priv[0];
    if (pool.length === 1) return pool[0];
    return null;
  }

  function showNicHint(text) {
    if (!els.nicHint) return;
    els.nicHint.textContent = text || "";
    els.nicHint.style.display = text ? "block" : "none";
  }

  async function loadDevices() {
    var prev = els.deviceSelect.value || "";
    var list = await cap.listDevices();
    state.devices = (Array.isArray(list) ? list : []).map(function (d) {
      var addrs = Array.isArray(d.addresses) ? d.addresses : [];
      return {
        name: d.name,
        addresses: addrs,
        isDefault: !!d.default,          // 服务端标记的「正在上网」网卡
        label: (d.description || d.name || "网卡") + (addrs.length ? " (" + addrs.join(",") + ")" : "")
      };
    });
    els.deviceSelect.innerHTML = "";
    var opt0 = document.createElement("option");
    opt0.value = "";
    opt0.textContent = state.devices.length ? "点击选择网卡" : "未发现网卡";
    els.deviceSelect.appendChild(opt0);
    state.devices.forEach(function (d) {
      var o = document.createElement("option");
      o.value = d.name;
      o.textContent = d.label + (d.isDefault ? " · 正在上网" : "");
      els.deviceSelect.appendChild(o);
    });

    // ① 用户自己选过的、且这张网卡还在 → 原样保留，绝不覆盖他的选择
    var kept = false;
    if (prev) {
      for (var k = 0; k < els.deviceSelect.options.length; k++) {
        if (els.deviceSelect.options[k].value === prev) {
          els.deviceSelect.value = prev;
          kept = true;
          break;
        }
      }
    }
    // ② 没选过 / 原来选的那张已不在列表（拔了网线、换了 Wi-Fi）→ 自动选中「正在上网」的那张
    if (!kept && state.devices.length) {
      var auto = null, probed = false;
      for (var m = 0; m < state.devices.length; m++) {
        if (state.devices[m].isDefault) { auto = state.devices[m]; probed = true; break; }
      }
      if (!auto) auto = guessDeviceByHeuristic();
      if (auto) {
        els.deviceSelect.value = auto.name;
        state.autoPickedDevice = auto.name;
        showNicHint("已自动选中正在上网的网卡" + (probed ? "" : "（按地址推断）") + "；若抓不到数据可手动改选。");
      } else {
        showNicHint("检测到多张网卡在联网，请手动选一张（选平时上网用的那张）。");
      }
    }
  }

  // ---------- 服务状态栏 ----------
  function renderServiceBar() {
    var dot = els.serviceDot, title = els.serviceTitle, badge = els.serviceBadge,
        detail = els.serviceDetail, btnRow = els.serviceBtnRow,
        btnStart = els.btnStartService, btnRecheck = els.btnRecheckService, btnExit = els.btnExitService;

    if (serviceState.running === null) {
      dot.className = "service-dot dot-pending";
      title.textContent = "正在检测 cap-bridge 服务...";
      badge.style.display = "none";
      detail.textContent = "";
      btnRow.style.display = "none";
      return;
    }
    if (serviceState.running === false) {
      dot.className = "service-dot dot-off";
      title.textContent = "cap-bridge 服务未启动";
      badge.style.display = "none";
      detail.textContent = "请运行 cap-bridge.exe（右键「以管理员身份运行」）或双击启动脚本。";
      btnRow.style.display = "flex";
      btnStart.style.display = "inline-block";
      btnRecheck.style.display = "inline-block";
      btnExit.style.display = "none";
      return;
    }
    if (serviceState.ready) {
      dot.className = "service-dot dot-on";
      title.textContent = "cap-bridge 服务运行中";
      badge.textContent = "运行中";
      badge.className = "service-badge badge-ok";
      badge.style.display = "inline-block";
      // 抓包引擎 + 运行目录；没装 Npcap 时给一个可选的安装入口（我们不分发 Npcap）
      var parts = [];
      if (serviceState.engine) parts.push("抓包引擎：" + serviceState.engine);
      if (serviceState.baseDir) parts.push("运行目录：" + serviceState.baseDir);
      detail.textContent = parts.join("　");
      if (serviceState.npcapInstalled === false) {
        var tip = document.createElement("div");
        tip.style.marginTop = "4px";
        tip.appendChild(document.createTextNode("可选："));
        var a = document.createElement("a");
        a.href = serviceState.npcapDownloadUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = "安装 Npcap 可提升抓包质量";
        tip.appendChild(a);
        tip.appendChild(document.createTextNode("（本机当前用零驱动方案，不影响使用）"));
        detail.appendChild(tip);
      }
      btnRow.style.display = "flex";
      btnStart.style.display = "none";
      btnRecheck.style.display = "none";
      btnExit.style.display = "inline-block";
    } else {
      dot.className = "service-dot dot-warn";
      title.textContent = "cap-bridge 已启动，抓包驱动未就绪";
      badge.textContent = "驱动异常";
      badge.className = "service-badge badge-warn";
      badge.style.display = "inline-block";
      detail.textContent = serviceState.error || "抓包环境未就绪，请右键 cap-bridge.exe → 以管理员身份运行后重试。";
      btnRow.style.display = "flex";
      btnStart.style.display = "none";
      btnRecheck.style.display = "inline-block";
      btnExit.style.display = "inline-block";
    }
  }

  function checkService() {
    if (!CapBridge) { serviceState.running = false; renderServiceBar(); els.driverCard.style.display = "none"; return; }
    CapBridge.health(1500).then(function (h) {
      var prevRunning = serviceState.running;
      var prevReady = serviceState.ready;
      serviceState.running = h.running;
      serviceState.ready = h.ready;
      serviceState.baseDir = h.baseDir;
      serviceState.error = h.error;
      if (typeof h.engine === "string") serviceState.engine = h.engine;
      if (typeof h.npcapInstalled === "boolean") serviceState.npcapInstalled = h.npcapInstalled;
      if (h.npcapDownloadUrl) serviceState.npcapDownloadUrl = h.npcapDownloadUrl;
      renderServiceBar();
      // 驱动管理面板：仅服务运行时可显示与操作
      if (h.running) {
        els.driverCard.style.display = "block";
        if (!driverState.loaded && !driverState.loading) fetchDriverStatus();
      } else {
        els.driverCard.style.display = "none";
        driverState.loaded = false;
        driverState.npcap = null;
        driverState.windivert = null;
      }
      // 注意：所有「启动成功 / 退出 / 失败」的系统级弹窗（电脑信息框 + 浏览器自动打开）
      // 全部由 cap-bridge.exe 进程自己负责（看 cap-bridge.py / _show_msg / _open_help）。
      // 这里只在前端做轻量 toast 提示，不重复弹窗，避免打扰用户。
      if (h.running && prevRunning !== true) {
        RocoToast("cap-bridge 启动成功，电脑已弹窗提示", "success");
        loadDevices();
      } else if (!h.running && prevRunning === true) {
        RocoToast("cap-bridge 服务已停止", "none");
      }
    });
  }

  function startServicePoll() {
    if (serviceTimer) clearInterval(serviceTimer);
    serviceTimer = setInterval(checkService, 2000);
  }

  function showStartGuide() {
    var dl = (CapBridge && CapBridge.downloadUrl) || "";
    var content = "本地抓包服务 cap-bridge.exe 未启动。\n\n请：\n1. 找到 cap-bridge.exe；\n2. 右键选择「以管理员身份运行」；\n3. 运行后本页会自动检测到服务（也可点「重新检测」）。";
    if (dl && dl.indexOf("your-server.com") < 0) content += "\n\n下载地址：" + dl;
    RocoAlert({ title: "如何启动服务", content: content });
  }

  function exitService() {
    if (!CapBridge) return;
    RocoConfirm({
      title: "退出服务",
      content: "确定要退出本地抓包服务（cap-bridge.exe）吗？\n退出后需重新启动才能抓包。",
      confirmText: "退出服务", cancelText: "取消",
      onConfirm: function () {
        // 退出结果用网页弹窗提示（不用后端的原生弹窗）
        CapBridge.shutdown().then(function (ok) {
          if (ok) {
            RocoAlert({
              title: "服务已退出",
              content: "本地抓包服务（cap-bridge.exe）已退出。\n\n如需继续抓包，请重新以管理员身份运行 cap-bridge.exe。"
            });
          } else {
            RocoToast("退出失败，请重试", "none");
          }
        }).catch(function () {
          RocoToast("退出失败，请重试", "none");
        });
      }
    });
  }

  // ---------- 驱动管理 ----------
  function checkDriversReady() {
    if (!CapBridge) {
      return Promise.resolve({ ok: false, msg: "本地抓包服务（cap-bridge.exe）未启动。\n\n请先运行 cap-bridge.exe（右键以管理员身份运行）。" });
    }
    if (!CapBridge.driverStatus) {
      return Promise.resolve({ ok: false, msg: "本地抓包服务版本过旧，请更新 cap-bridge.exe。" });
    }
    return CapBridge.driverStatus().then(function (d) {
      if (!d) {
        return { ok: false, msg: "无法连接本地抓包服务。\n\n请确认 cap-bridge.exe 正在运行（右键以管理员身份运行）。" };
      }
      var npcapOk = !!(d.npcap && d.npcap.installed);
      var wdOk = !!(d.windivert && d.windivert.installed);
      if (npcapOk || wdOk) {
        return { ok: true, msg: "" };
      }
      var msg = "Npcap 和 WinDivert 都未安装，无法抓包。\n\n请到下方「驱动管理」面板安装其一：\n  · Npcap（推荐，最稳）：点「安装」→ 联网下载官方包 → 安装向导点「下一步」\n  · WinDivert：点「安装」注册内置驱动（可能被安全软件拦截）\n\n安装完成后回到本页点「开始获取」即可。";
      if (d.windivert && d.windivert.state === "unknown") {
        msg += "\n\n提示：当前无法查询 WinDivert 服务状态，通常是权限不足。请右键 cap-bridge.exe → 以管理员身份运行后重试。";
      }
      return { ok: false, msg: msg };
    }).catch(function (e) {
      return { ok: false, msg: "检测驱动状态失败：" + String((e && e.message) || e) };
    });
  }

  function fetchDriverStatus() {
    if (!CapBridge || !CapBridge.driverStatus) return;
    driverState.loading = true;
    driverState.lastError = "";
    CapBridge.driverStatus().then(function (d) {
      driverState.loading = false;
      if (!d) { renderDriverPanel(); return; }
      driverState.npcap = d.npcap || null;
      driverState.windivert = d.windivert || null;
      driverState.loaded = true;
      renderDriverPanel();
    }).catch(function (e) {
      driverState.loading = false;
      driverState.lastError = String((e && e.message) || e || "未知错误");
      driverState.npcap = null;
      driverState.windivert = null;
      renderDriverPanel();
    });
  }

  function renderDriverPanel() {
    var anyOk = (driverState.npcap && driverState.npcap.installed)
      || (driverState.windivert && driverState.windivert.state === "running");
    els.driverDot.className = "service-dot " + (anyOk ? "dot-on" : "dot-pending");

    // Npcap
    var np = driverState.npcap;
    if (np) {
      var installed = !!np.installed;
      els.npcapBadge.textContent = installed ? "已安装" : "未安装";
      els.npcapBadge.className = "driver-badge " + (installed ? "badge-ok" : "badge-warn");
      els.npcapDetail.textContent = np.detail || "";
      els.btnNpcapInstall.style.display = installed ? "none" : "inline-block";
      els.btnNpcapUninstall.style.display = installed ? "inline-block" : "none";
    } else {
      els.npcapBadge.textContent = driverState.loading ? "查询中" : (driverState.lastError ? "查询失败" : "检测中");
      els.npcapBadge.className = "driver-badge " + (driverState.lastError ? "badge-off" : "badge-pending");
      els.npcapDetail.textContent = driverState.lastError
        ? ("无法连接 cap-bridge 驱动接口：" + driverState.lastError + "。请确认以管理员身份运行 cap-bridge.exe，并刷新页面。")
        : (driverState.loading ? "正在查询驱动状态…" : "驱动状态未知（服务可能未响应）");
      els.btnNpcapInstall.style.display = "inline-block";
      els.btnNpcapUninstall.style.display = "none";
    }

    // WinDivert
    var wd = driverState.windivert;
    if (wd) {
      var running = wd.state === "running";
      var registered = running || wd.state === "stopped";
      els.wdBadge.textContent = running ? "已运行" : (registered ? "已注册未运行" : "未注册");
      els.wdBadge.className = "driver-badge " + (running ? "badge-ok" : (registered ? "badge-warn" : "badge-off"));
      els.wdDetail.textContent = wd.detail || "";
      els.btnWdInstall.style.display = running ? "none" : "inline-block";
      els.btnWdUninstall.style.display = registered ? "inline-block" : "none";
    } else {
      els.wdBadge.textContent = driverState.loading ? "查询中" : (driverState.lastError ? "查询失败" : "检测中");
      els.wdBadge.className = "driver-badge " + (driverState.lastError ? "badge-off" : "badge-pending");
      els.wdDetail.textContent = driverState.lastError
        ? ("无法连接 cap-bridge 驱动接口：" + driverState.lastError + "。请确认以管理员身份运行 cap-bridge.exe，并刷新页面。")
        : (driverState.loading ? "正在查询驱动状态…" : "驱动状态未知（服务可能未响应）");
      els.btnWdInstall.style.display = "inline-block";
      els.btnWdUninstall.style.display = "none";
    }
  }

  function fmtBytes(n) {
    if (!n && n !== 0) return "";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1024 / 1024).toFixed(2) + " MB";
  }

  function startNpcapWatch() {
    if (!CapBridge || !CapBridge.npcapDownloadProgress) return;
    if (npcapDlTimer) clearInterval(npcapDlTimer);
    els.btnNpcapInstall.style.display = "none";
    els.btnNpcapUninstall.style.display = "none";
    els.npcapBadge.textContent = "下载中";
    els.npcapBadge.className = "driver-badge badge-warn";
    els.npcapDetail.textContent = "正在连接 npcap.com 下载安装包…";
    npcapDlTimer = setInterval(function () {
      CapBridge.npcapDownloadProgress().then(function (p) {
        if (!p) return;
        if (p.state === "downloading") {
          var txt = "下载中";
          if (p.total > 0) {
            txt += " " + p.percent + "%（" + fmtBytes(p.downloaded) + " / " + fmtBytes(p.total) + "）";
          } else {
            txt += "（已下载 " + fmtBytes(p.downloaded) + "）";
          }
          els.npcapBadge.textContent = "下载中";
          els.npcapBadge.className = "driver-badge badge-warn";
          els.npcapDetail.textContent = txt;
        } else if (p.state === "done") {
          clearInterval(npcapDlTimer); npcapDlTimer = null;
          els.npcapBadge.textContent = "待安装";
          els.npcapBadge.className = "driver-badge badge-warn";
          els.npcapDetail.textContent = "下载完成（" + fmtBytes(p.total || p.downloaded) + "），已启动安装向导，请在弹出的向导里点「下一步」完成安装。";
        } else if (p.state === "error") {
          clearInterval(npcapDlTimer); npcapDlTimer = null;
          els.npcapBadge.textContent = "下载失败";
          els.npcapBadge.className = "driver-badge badge-off";
          els.npcapDetail.textContent = "下载失败：" + (p.error || "未知错误") + "。请点「安装」重试，或手动前往 npcap.com 下载。";
          els.btnNpcapInstall.style.display = "inline-block";
        }
      }).catch(function () {});
    }, 500);
  }

  function installDriver(kind) {
    if (!CapBridge || !CapBridge.driverInstall) return;
    var name = kind === "npcap" ? "Npcap" : "WinDivert";
    var desc = kind === "npcap"
      ? "将联网下载 Npcap 官方安装包并弹出安装向导，请在弹出的向导里点「下一步」完成安装。"
      : "将把内置的 WinDivert64.sys 注册为内核服务。注意：该驱动可能被安全软件判定为「漏洞驱动」并拦截。";
    RocoConfirm({
      title: "安装驱动",
      content: "确定要安装 " + name + " 抓包驱动吗？\n\n" + desc,
      confirmText: "安装", cancelText: "取消",
      onConfirm: function () {
        RocoToast("正在准备安装 " + name + " 驱动…", "none");
        CapBridge.driverInstall(kind).then(function (r) {
          if (r && r.ok) {
            if (kind === "npcap") {
              if (r.local) {
                els.npcapBadge.textContent = "待安装";
                els.npcapBadge.className = "driver-badge badge-warn";
                els.npcapDetail.textContent = "已直接启动安装向导（本地已有安装包），请在弹出的向导里点「下一步」完成安装。";
                RocoToast(r.message || "已启动安装向导", "success");
              } else {
                startNpcapWatch();
              }
            } else {
              RocoToast(r.message || ("已提交 " + name + " 安装"), "success");
            }
          } else {
            RocoToast((r && r.error) || ("安装 " + name + " 失败"), "none");
          }
          setTimeout(fetchDriverStatus, 1500);
        });
      }
    });
  }

  function uninstallDriver(kind) {
    if (!CapBridge || !CapBridge.driverUninstall) return;
    var name = kind === "npcap" ? "Npcap" : "WinDivert";
    RocoConfirm({
      title: "卸载驱动",
      content: "确定要卸载 " + name + " 抓包驱动吗？\n\n卸载后本工具将无法用该驱动抓包。",
      confirmText: "卸载", cancelText: "取消",
      onConfirm: function () {
        RocoToast("正在卸载 " + name + " 驱动…", "none");
        CapBridge.driverUninstall(kind).then(function (r) {
          if (r && r.ok) RocoToast(r.message || ("已提交 " + name + " 卸载"), "success");
          else RocoToast((r && r.error) || ("卸载 " + name + " 失败"), "none");
          setTimeout(fetchDriverStatus, 1500);
        });
      }
    });
  }

  // 从 localStorage 中估算宠物数（避免依赖 PARSED_PETS_LIST 在 quota 失败时被吞的情况）
  function petsFromLocalStorage() {
    // 1) 优先读 PARSED_PETS_LIST
    var list = S.get("PARSED_PETS_LIST");
    if (Array.isArray(list) && list.length > 0) return list.length;
    // 2) 退化：解析 EXPORT_JSON 原文（直接用 getExport/getRaw 避免 shim 的 JSON.parse 中断）
    var raw = S.getExport && S.getExport("EXPORT_JSON");
    if (raw) {
      try {
        var d = JSON.parse(raw);
        if (d && Array.isArray(d.pets)) return d.pets.length;
        if (d && Array.isArray(d.boxes)) return d.boxes.reduce(function (n, b) { return n + (Array.isArray(b.pets) ? b.pets.length : 0); }, 0);
      } catch (e) {}
    }
    // 3) 最后退到那份**小摘要** —— 完整导出装不进 localStorage、改存 IndexedDB 时，
    //    localStorage 里就只剩它（由 capture-session 的 persistExport 写）。
    //    不读它的话：从结果页返回首页（页面重新加载、内存 stats 归零、EXPORT_JSON 已被清）
    //    按钮会显示「0 只就绪」，看着像解析失败（用户报过）。
    var sum = S.get("EXPORT_SUMMARY");
    if (sum && typeof sum.pets === "number" && sum.pets > 0) return sum.pets;
    return 0;
  }

  // ---------- 实时监控刷新 ----------
  function syncStats() {
    var s = cap.getStats();
    var pets = petsFromLocalStorage();
    // 引擎内存值 + localStorage 回写值，谁有数据用谁
    var total = s.petsParsed || pets;
    els.btnGoResult.textContent = "📄 查看结果 (" + total + " 只就绪)";
  }

  function refreshLive() {
    var s = cap.getStats();
    state.captureStats = s;
    var bytes = (s.bytesReceived || 0) / 1024;
    els.liveBytes.textContent = bytes.toFixed(1) + " KB";
    els.liveConn.textContent = "连接: " + (s.connected ? "已连接" : "未连接") + (s.retryCount > 0 ? " · 重试 " + s.retryCount + " 次" : "");
    els.liveLog.textContent = s.lastLog || "";
    if (s.downloadError) { els.liveErr.style.display = "block"; els.liveErr.textContent = s.downloadError; }
    // ⚠⚠ **收着字节却没有会话密钥 = 每一帧都会被引擎丢掉**（`if ("4013" !== t2 || !e.aesKey) return`）。
    //   以前这种情况只在「停止后发现没数据」时才提示，用户看到的只是「一直在收、就是没东西」。
    //   这里提前、显眼地说出来 —— 密钥只在**登录握手帧**里下发一次，所以必须「先开抓包、再登录」。
    else if (s.isCapturing && (s.packetCount || 0) > 0 && !s.keyCaptured) {
      els.liveErr.style.display = "block";
      // ⚠ 面向用户的文案**不许出现「密钥 / 加密 / 帧」**这类词（用户明确要求过）——
      //   说人话：这次没抓到登录时的数据，再登一次就好。
      els.liveErr.textContent = "⚠ 这次没抓到登录时的数据：请先点「开始获取」，再登录一次游戏（或退回选服界面重新进）";
    } else els.liveErr.style.display = "none";
    els.doneBadge.style.display = state.dataCollected ? "inline-block" : "none";
    els.liveDot.className = "live-dot " + (s.isCapturing ? "dot-active" : "dot-idle");
    els.liveStatusTxt.textContent = s.isCapturing ? "正在获取游戏数据..." : "数据收集已完成";
    // 正在等「已遇见」下发：把倒计时写在状态行上。
    //   ⚠ 只发一条 Toast 是不够的（几秒就没了）—— 用户会以为「卡住不自动停止」了（报过）。
    if (pendingGrassStop) {
      var left = Math.max(0, Math.ceil((pendingGrassDeadline - Date.now()) / 1000));
      els.liveStatusTxt.textContent = "数据已收集完整 · 正在等草系徽章「已遇见」下发（最长再等 " + left + " 秒，到了会立刻停止）";
    } else {
      maybePersistGrass(s);      // 草系模式：抓包期间定期把数据写一份进存储（见下）
    }
  }

  /**
   * 草系徽章模式：抓包**期间**也定期把数据写一份进存储（限流 60s + 只在数据真的变了时）。
   *
   * 为什么需要：草系模式不会自动停止，用户会在**结果页**点「停止抓包并保存」；
   *   而结果页是中途接上 SSE 的（cap-engine 不重放历史），它的引擎几乎是空的 ——
   *   停止时这份数据只能从**存储**里挑。这条链路以前只有一个写入点：
   *   「数据收集完整」那一次（`onCollectionComplete` 的草系分支）。可那个判据要
   *   `player + 盒子 + 蛋仓 + 图鉴`**全齐**才算 —— 玩家只进了草系试炼区、没把面板都开一遍
   *   就**永远不会写**，于是停止保存出来的是一份空文件（用户报的：counts 全 0）。
   * ⚠ 写一份要 build 8MB 的导出，所以：只在**统计数字变了**（`sig` 变）且距上次 ≥60s 时才写。
   *   实战里玩家在试炼区跑时这些数字基本不动 → 实际上很少写。
   */
  var grassWriteSig = "", grassWriteAt = 0;
  function maybePersistGrass(s) {
    if (!s || !s.isCapturing || !isGrassMode()) return;
    var sig = [s.petsParsed, s.boxesParsed, s.eggsParsed, s.handbooksParsed, s.guluParsed,
      s.fruitsParsed, s.fashionsParsed, s.topicsParsed].join("|");
    if (sig === grassWriteSig) return;                    // 数据没变 → 不写
    if (Date.now() - grassWriteAt < 60000) return;        // 限流 60 秒
    var CSx = window.Roco.captureSession;
    var live = (CSx && CSx.liveExportJson) ? CSx.liveExportJson() : "";
    // ⚠ 建不出数据时**不要**占用限流窗口（否则「刚开抓包、数据还没到」那一下会把
    //   接下来 60 秒的写入机会一起吃掉，真正有数据时反而写不进去）
    if (!live) return;
    grassWriteSig = sig;
    grassWriteAt = Date.now();
    persistExportToStorage(live).then(function () {
      console.log("[草系] 抓包期间已写一份存储（" + sig + "）");
    });
  }

  function startPoll() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(refreshLive, 1000);
  }
  function stopPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  // ---------- 数据收集完成回调：自动停止 → 自动保存 → 跳转结果页 ----------
  //
  // ⚠⚠ **「数据收集完整」≠「草系徽章的『已遇见』也到了」**：
  //   前者是背包 / 蛋仓 / 图鉴那些面板（几百毫秒内就齐了），后者来自**冒险日志帧**。
  //   实测（capture-normal-20260928.pcap，逐包喂）日志帧在第 707 个包、收集完整在第 1134 个，
  //   也就是**日志通常更早**；但玩家若是先开完面板、再进草系试炼区，日志就会**更晚**。
  //   一收集完就停，那段就丢掉 → 导出的 JSON 里没有「已遇见」（用户报过）。
  //   所以这里等一等：日志帧一到就停；⚠ 但不能无限等（没做草系的人会一直不保存），超时按已收集到的停。
  var GRASS_LOG_WAIT_MS = 30000;   // 最多再等这么久
  //   ⚠ 别调大：**有些会话根本没有日志帧**（实测 tools/pcaps/sample.pcap 里一帧都没有），
  //     那种情况下这个值就是「收集完之后的干等时间」。30 秒足够 —— 日志帧正常是**跟着登录**
  //     下来的（实测比「收集完整」还早），要来的话几秒内就来了。
  var captureStartedAt = 0;        // 本次抓包开始的时间戳（用来判日志帧是不是**这一轮**的）
  var pendingGrassStop = false;    // 正在等日志帧
  var pendingGrassTimer = null;
  var pendingGrassDeadline = 0;

  /** 这一轮抓包里「已遇见」到了没有。
   *  ⚠ 判据必须是 **lastLogAt ≥ captureStartedAt**，不能用 GT.hasLogData()：
   *    那个会从 localStorage 恢复成 true（上一次会话的），拿它判会**立刻**放行、等于没等。
   *  ⚠ 判据本体在草系模块里（GT.shouldWaitForLog）：lastLogAt 是它的状态，只在这里读得到，
   *    而且做成纯函数才好被检查脚本直接断言。
   *  ⚠ 模块不在 / 没有开始时间（比如从结果页返回后才恢复的会话）→ 一律当「到了」，不做无谓等待。 */
  function grassLogArrived() {
    var GT = window.Roco && Roco.grassTrial;
    if (!GT || typeof GT.shouldWaitForLog !== "function") return true;
    return !GT.shouldWaitForLog(captureStartedAt);
  }

  /** 收工：无论是等到了还是超时，先把等待状态清干净（否则定时器会在手动停止后又跑一遍） */
  function endGrassWait() {
    if (pendingGrassTimer) { clearInterval(pendingGrassTimer); pendingGrassTimer = null; }
    pendingGrassStop = false;
  }

  function waitForGrassLog(e) {
    pendingGrassStop = true;
    state.captureStats = e;
    refreshLive();
    RocoToast("数据已收集完整，正在等草系徽章「已遇见」下发（最多 " +
      Math.round(GRASS_LOG_WAIT_MS / 1000) + " 秒，等到了会立刻停止）", "none");
    pendingGrassDeadline = Date.now() + GRASS_LOG_WAIT_MS;
    pendingGrassTimer = setInterval(function () {
      if (grassLogArrived()) {
        endGrassWait();
        RocoToast("已等到「已遇见」，正在停止并保存...", "success");
        doAutoStop(e);
        return;
      }
      if (Date.now() >= pendingGrassDeadline) {
        endGrassWait();
        RocoToast("没等到「已遇见」下发，先按已收集到的数据停止保存", "none");
        doAutoStop(e);
      }
    }, 500);
  }

  // ⚠ 给 capture-session 用：它包住 `initLiveParser`，把「数据收集完成」回调挂回引擎
  //   （安卓那条路不走 startCapture，引擎自己不会设 → 就不会自动停止，见 CS.hookLiveComplete）
  R.onCollectionComplete = onCollectionComplete;

  async function onCollectionComplete(e) {
    // 草系徽章模式：**不自动停止**。这个模式就是要一直抓、实时看服务器刷出什么精灵，
    // 一停就没得看了。用户想停自己点按钮。
    //   但数据要**写一次存储**（不落盘文件、不跳转）：result.html 是另一个页面，
    //   它的另外 7 个页签全靠存储里的 EXPORT_JSON —— 不写就全是 0，看着像坏了。
    //   只写一次是因为捕获完整这件事会反复上报，每次都写太浪费（8MB 级别）。
    if (isGrassMode()) {
      state.captureStats = e;
      refreshLive();
      if (!grassPersisted) {
        // ⚠⚠ 必须先把引擎的**实时导出**建出来再写：实时抓包期间 `exportJson` 一直是空串
        //   （它只在 parsePcapBuffer / stopCapture 里生成），直接 `cap.getExportJson()`
        //   拿到的是 ""，`persistExport` 见空就返回 → **存储里一个字节都没有**。
        //   后果：用户从结果页点「停止抓包并保存」时，三个源（本页引擎 / localStorage /
        //   IndexedDB）全空 → 存出一个 0.01MB 的「只有已遇见」的残文件（用户报的：
        //   counts 全 0、grass 却有三个地区）。
        var CSx = window.Roco.captureSession;
        var live = (CSx && CSx.liveExportJson) ? CSx.liveExportJson()
          : ((cap.getExportJson && cap.getExportJson()) || "");
        // 拿不到就**不置** grassPersisted：留着下一次「完整上报 / 停止」再写（那时一定有）
        if (live) { grassPersisted = true; await persistExportToStorage(live); }
        else console.warn("[草系] 收集完整时还没建出实时导出，先不写存储（停止时会再写一次）");
      }
      if (!grassKeepRunningHinted) {
        grassKeepRunningHinted = true;
        RocoToast("草系徽章模式：抓包继续中 —— 去结果页「草系徽章」看实时下发", "none");
      }
      return;
    }
    if (autoStopping || state.dataCollected || pendingGrassStop) return;
    // 「已遇见」还没到 → 等它（模式关着也一样，导出文件里应当有这份数据）
    if (!grassLogArrived()) { waitForGrassLog(e); return; }
    doAutoStop(e);
  }

  /** 真正的自动停止 + 落盘 + 跳结果页（等「已遇见」等到之后也走这里） */
  async function doAutoStop(e) {
    if (autoStopping || state.dataCollected) return;
    autoStopping = true;
    state.dataCollected = true;
    state.captureStats = e;
    refreshLive();
    RocoToast("数据已收集完整，正在自动停止并保存...", "none");

    // ⚠⚠ 安卓：停止 + 取数据 + 落盘的后端**和 PC 完全不同**（那边没有 cap-bridge 服务），
    //   而下面那套 `cap.stopCapture()` / `autoSaveToRunDir()` 都是 PC 后端 ——
    //   在这边调只会失败（被 try/catch 吃掉）→ 表现就是「不会自动停止、也没保存文件」。
    //   所以整段复用 `CS.stopAndSave` 的安卓分支（原生 stopCapture + 取回整份 pcap 解析
    //   + 存到手机 + 清本轮），与结果页那条停止路径**同一份实现**。
    var CSx = window.Roco.captureSession;
    if (CSx && CSx.isAndroid && CSx.isAndroid() && CSx.stopAndSave) {
      var res = null;
      try { res = await CSx.stopAndSave({ toast: window.RocoToast }); }
      catch (err) { console.error("[auto stop] 安卓停止失败", err); }
      state.isCapturing = false;
      if (R.capture && R.capture.stats) R.capture.stats.isCapturing = false;
      stopPoll();
      syncStats();
      refreshLive();
      setBtnRunning(false);
      if (res && res.ok) {
        RocoConfirm({
          title: "解析完成",
          content: "数据已自动保存：\n" + (res.path || res.filename || ""),
          confirmText: "查看结果", cancelText: "留在本页",
          onConfirm: goToResult
        });
      } else {
        RocoAlert({
          title: "停止后没拿到数据",
          content: "这次没有解析出内容。请确认抓包期间登录过游戏，并打开过 背包/蛋仓/图鉴 面板。"
        });
      }
      return;
    }

    try { await cap.stopCapture(); } catch (err) { console.error("auto stop error", err); }
    state.isCapturing = false;
    if (window.Roco.captureSession) Roco.captureSession.setActive(false);
    stopPoll();
    syncStats();
    refreshLive();
    setBtnRunning(false);
    var s = cap.getStats();
    if (s.petsParsed > 0 || s.boxesParsed > 0) {
      await autoSaveToRunDir();
      setTimeout(goToResult, 700);
    } else {
      var diag = cap.diagnostics();
      var report = diag.stopReport || "（无停止报告，说明用的不是最新包）";
      var hint = "";
      if ((diag.packetCount || 0) === 0) {
        hint = "\n\n未收到任何数据包：请确认网卡选择正确，并以管理员身份运行抓包服务。";
      } else if (!diag.keyCaptured) {
        hint = "\n\n这次没抓到登录时的数据：游戏只在登录 / 进服那一下把关键数据发出来。\n请先点「开始获取」，再登录一次游戏（或退回选择服务器界面重新进），然后打开背包/蛋仓/图鉴面板。";
      }
      RocoAlert({ title: "停止后无数据", content: "停止报告：\n" + report + hint + "\n\n请把上面这行内容发给开发者。" });
      autoStopping = false;
    }
  }

  // localStorage 装不下时改存 IndexedDB 的兜底、以及 PARSED_* 拆分键的维护，
  // 都搬到了 js/capture-session.js（首页与结果页**共用一份**，免得两处逻辑走偏）。
  // 这里保留这个名字，是因为 grassmode-check 直接断言「草系分支里调用了它」。
  async function persistExportToStorage(jsonStr) {
    var CS = window.Roco.captureSession;
    if (!CS) return null;
    return CS.persistExport(jsonStr);
  }

  // 自动把解析结果 JSON 保存到运行目录（cap-bridge.exe 所在目录）
  // ⚠ 存的是「更全的那份」：结果页是**中途接上 SSE** 的，它的实时解析可能比存储里的少
  //   （cap-bridge 只补发 pcap 全局头、不重放历史），所以从结果页返回后再停止时，
  //   要用存储里那份，别拿本页的残缺数据把好数据覆盖掉。
  async function autoSaveToRunDir() {
    var CS = window.Roco.captureSession;
    // ⚠ 用 fullestExportJson（异步、会去看 IndexedDB）：超过 localStorage 配额的大导出必然
    //   躺在 IndexedDB 里，只看本页引擎 / localStorage 会挑到近乎空的那份。
    var jsonStr = (CS && CS.fullestExportJson)
      ? await CS.fullestExportJson()
      : ((CS && CS.bestExportJson && CS.bestExportJson()) || (cap.getExportJson && cap.getExportJson()) || "");
    if (!jsonStr) { RocoToast("没有可保存的数据", "none"); return false; }
    // 落盘之前**必须**先把数据回写存储：result.html 是另一个页面，跨页面只能靠存储读到数据。
    var data = await persistExportToStorage(jsonStr);
    var player = (data && data.player) || null;
    var res = await CS.saveExportToRunDir(jsonStr, player);
    if (res && res.ok) {
      RocoToast("已自动保存到运行目录", "success");
      return true;
    }
    RocoToast("数据已就绪，正在进入结果页", "none");
    return false;
  }

  // ---------- 草系徽章模式 ----------
  // 开着时：抓包不自动停止；result.html 的「草系徽章」页签显示服务器实时刷出的精灵，
  // 并标出还没遇见的（新精灵会通知 + 提示音）。
  var grassKeepRunningHinted = false;
  var grassPersisted = false;              // 草系徽章模式下是否已把数据写进存储
  function isGrassMode() {
    return !!(window.Roco && Roco.grassTrial && Roco.grassTrial.isActive());
  }
  /** 按钮外观跟着模块状态走（模式状态会跨页面存活，不能只靠点击时改一次） */
  function applyGrassBtn() {
    if (!els.btnGrassMode) return;
    var on = isGrassMode();
    els.btnGrassMode.classList.toggle("btn-grass-on", on);
    els.btnGrassMode.textContent = on ? "🌿 草系徽章模式（开）" : "🌿 草系徽章模式";
  }
  function toggleGrassMode() {
    var GT = window.Roco && Roco.grassTrial;
    if (!GT) { RocoToast("草系徽章模块未加载", "none"); return; }
    var on = !GT.isActive();
    GT.setActive(on);
    grassKeepRunningHinted = false;
    grassPersisted = false;
    if (on) {
      // ⚠ 开了模式就**不该再自动停止**：把「等已遇见」那个定时器撤掉。
      //   不撤的话，用户在等待期间把模式打开、以为会一直抓下去 —— 60 秒后那个定时器
      //   照样把抓包停掉、存一份不完整的数据（表现就是「开了模式反而抓不到下发数据」）。
      endGrassWait();
      // ⚠ 这里**不再**自动申请浏览器通知权限：通知与提示音现在是结果页草系页签上
      //   **两个独立的开关**（用户开哪个用哪个），申请权限归「开启通知」那次点击的手势。
      //   自动弹一次权限框反而是打扰 —— 用户报过「开启通知好像不能关闭」。
      RocoToast("草系徽章模式已开启：抓包不会自动停止，去结果页看实时下发", "none");
    } else {
      RocoToast("草系徽章模式已关闭", "none");
    }
    applyGrassBtn();
  }

  // ---------- 开始/停止 ----------
  async function toggleCapture() {
    await initCapEnv();
    var drv = await checkDriversReady();
    if (!drv.ok) {
      RocoAlert({ title: "抓包驱动未就绪", content: drv.msg });
      return;
    }
    if (state.isCapturing) {
      RocoToast("正在停止并解析...", "none");
      // ⚠ 手动停止要**取消**「等已遇见」：那个定时器不知道用户已经手动停了，
      //   会在超时后又跑一遍自动停止（再存一次、再跳一次结果页）。
      endGrassWait();
      try { await cap.stopCapture(); } catch (e) { console.error("stopCapture error", e); }
      state.isCapturing = false;
      if (window.Roco.captureSession) Roco.captureSession.setActive(false);
      stopPoll();
      syncStats();
      refreshLive();
      var s = cap.getStats();
      // ⚠ 本页的实时解析**不一定最全**：从结果页返回时它是从零开始的
      //   （cap-bridge 只补发 pcap 全局头、不重放历史），存储里那份才是完整的。
      //   判定「有没有数据」必须看「更全的那份」，否则会误报「停止后无数据」且不保存。
      var CSx = window.Roco.captureSession;
      // ⚠ 报数也要按「最全的那份」（含 IndexedDB 里那份）：只看引擎会把「精灵 0 只」报出来，
      //   而实际存了几百只 —— 看着像坏了（真踩过）。所以这里等异步结果。
      var bestStr = (CSx && CSx.fullestExportJson) ? await CSx.fullestExportJson() : "";
      var best = CSx && CSx.countsOf ? CSx.countsOf(bestStr) : null;
      var bestIsFuller = !!(best && best.pets > s.petsParsed);
      if (s.petsParsed > 0 || s.boxesParsed > 0 || (best && (best.pets > 0 || best.eggs > 0))) {
        // 手动停止同样要落盘到运行目录 + 写 localStorage（result 页要靠它读数据）
        await autoSaveToRunDir();
        // ⚠ 停止 = 这一轮结束：把「本轮的过程数据」（服务器下发 / 本次已击败 / 本次选项）
        //   清掉，跟结果页那条停止路径**保持一致**；「已遇见」是账号档案，不清。
        //   ⚠ 必须在落盘之后（文件里要留着这一轮真正推送过 / 打赢过的记录）。
        if (Roco.grassTrial && typeof Roco.grassTrial.clearRound === "function") {
          try { Roco.grassTrial.clearRound(); } catch (e2) { console.error("clearRound error", e2); }
        }
        var parts;
        if (bestIsFuller) {
          // 报数也按更全的那份（否则会显示「精灵 0 只」但实际存了几百只，看着像坏了）
          parts = ["精灵 " + best.pets + " 只", "盒子 " + best.boxes + " 个", "蛋 " + best.eggs + " 个"];
          if (best.handbooks > 0) parts.push("图鉴 " + best.handbooks + " 条");
        } else {
          parts = ["精灵 " + s.petsParsed + " 只", "盒子 " + s.boxesParsed + " 个", "蛋 " + s.eggsParsed + " 个"];
          var hb = S.get("PARSED_HANDBOOKS_LIST") || [];
          if (hb.length > 0) parts.push("图鉴 " + hb.length + " 条");
        }
        var savedPath = S.get("LAST_SAVED_PATH") || "";
        if (savedPath) parts.push("\n已自动保存到：" + savedPath);
        if (!bestIsFuller && s.boxesParsed === 0 && s.eggsParsed === 0) {
          var diag = cap.diagnostics().stopReport || "";
          if (diag) { parts.push(""); parts.push("诊断信息（请发给开发者）："); parts.push(diag); }
        }
        RocoConfirm({
          title: "解析完成", content: parts.join("\n"),
          confirmText: "查看结果", cancelText: "留在本页",
          onConfirm: goToResult
        });
      } else {
        var diag = cap.diagnostics();
        var report = diag.stopReport || "（无停止报告，说明用的不是最新包）";
        var hint = "";
        if ((diag.packetCount || 0) === 0) {
          hint = "\n\n未收到任何数据包：请确认网卡选择正确，并以管理员身份运行抓包服务。";
        } else if (!diag.keyCaptured) {
          hint = "\n\n这次没抓到登录时的数据：游戏只在登录 / 进服那一下把关键数据发出来。\n请先点「开始获取」，再登录一次游戏（或退回选择服务器界面重新进），然后打开背包/蛋仓/图鉴面板。";
        }
        RocoAlert({ title: "停止后无数据", content: "停止报告：\n" + report + hint + "\n\n请把上面这行内容发给开发者。" });
      }
      setBtnRunning(false);
      return;
    }
    // 开始前清空旧数据
    ["PARSED_PETS_LIST", "PARSED_BOXES_LIST", "PARSED_EGGS_LIST", "PARSED_HANDBOOKS_LIST",
      "PARSED_GULU_INVENTORY", "PARSED_FRUITS_LIST", "PARSED_FASHIONS_LIST", "PARSED_TOPICS_MAP",
      "EXPORT_JSON", "EXPORT_STATS",
      // ⚠ 小摘要也要清：否则新一轮抓包还没出数据时，按钮会显示**上一轮**的只数
      "EXPORT_SUMMARY"].forEach(function (k) { S.remove(k); });
    var dev = els.deviceSelect.value || "";
    cap.setCaptureDevice(dev);
    cap.setCapturePort(els.portInput.value);
    // ⚠ 记下开始时刻：「这一轮有没有等到日志帧」靠 lastLogAt ≥ 这个值来判
    //   （不能只看「有没有日志帧」—— localStorage 里可能还留着上一次会话的）
    captureStartedAt = Date.now();
    endGrassWait();                      // 上一轮的等待状态清干净
    var ok = await cap.startCapture(function (s) { state.captureStats = s; refreshLive(); }, onCollectionComplete);
    if (ok) {
      state.isCapturing = true;
      if (window.Roco.captureSession) Roco.captureSession.setActive(true);   // 跨页面存活
      // ⚠ 立刻把「新 flow 自动带上记住的密钥」挂上（同一个游戏会话内重开抓包时，
      //   登录握手帧不会再发一遍；不补的话这一轮会一帧都解不开）
      if (window.Roco.captureSession) Roco.captureSession.keyBridgeTick();
      // ⚠⚠ 这三个「本轮只做一次」的标志一定要在这儿清干净：
      //   autoStopping 以前只在上面的「停止后无数据」分支里被清 —— 于是**成功自动停止过一轮之后**，
      //   它在同一个文档里永远是 true → 之后再点「开始获取」，onCollectionComplete 一进门就 return
      //   → **再也不自动停止**（用户报的正是这个：「点开始获取…也不会自动停止」）。
      //   首页从 bfcache 恢复（结果页按「返回」= history.back）时 JS 状态是留着的，就会撞上。
      state.dataCollected = false;
      autoStopping = false;
      grassPersisted = false;
      grassKeepRunningHinted = false;
      els.liveMonitor.style.display = "flex";
      startPoll();
      setBtnRunning(true);
      RocoToast("抓包已启动！请在 PC 端游戏打开 背包/仓库/蛋仓/图鉴 面板", "none");
    } else {
      RocoToast("调起驱动失败，请检查权限", "none");
    }
  }

  function setBtnRunning(running) {
    els.btnToggleCapture.textContent = running ? "⏹ 停止获取并解析" : "▶ 开始获取";
    els.btnToggleCapture.classList.toggle("btn-running", running);
    if (!running) {
      els.liveMonitor.style.display = (cap.getStats().packetCount > 0) ? "flex" : "none";
    }
  }

  function goToResult() { location.href = "result.html"; }

  // ---------- 右上角菜单（js/app-menu.js 把 ☰ 按钮挂进页头右侧）----------
  /**
   * ⚠ 菜单项是**函数**而不是写死的数组：面板打开那一刻才算一次。
   *   草系徽章模式的开/关状态会变，写死的话面板上那个「已开启」会永远停在
   *   页面刚加载时的样子（用户开了模式、菜单里还显示没开）。
   */
  function mountAppMenu() {
    var M = window.RocoAppMenu;
    var host = $("headerActions");
    if (!M || !host) return;
    M.mount(host, function () {
      var GT = window.Roco && Roco.grassTrial;
      var grassOn = !!(GT && typeof GT.isActive === "function" && GT.isActive());
      return [
        { label: "抓包", items: [
          { icon: "grass", text: "草系徽章模式", on: grassOn,
            title: "抓包不会自动停止，实时看服务器刷出哪些精灵、哪些还没遇见",
            run: toggleGrassMode },
          { icon: "folder", text: "导入 PCAP", title: "导入本地 PCAP 抓包文件解析", run: importPcapFile },
        ] },
        { label: "数据", items: [
          { icon: "doc", text: "查看结果", title: "打开数据解析结果页", run: goToResult },
          { icon: "json", text: "导入 JSON", title: "挑一个之前保存的 JSON 文件，直接看结果", run: M.importJsonToResult },
        ] },
        { label: "帮助", items: [
          { icon: "clock", text: "更新记录", title: "看看每次更新都带来了什么", run: M.openChangelog },
          { icon: "help", text: "功能介绍", title: "打开在线功能说明（必看）", href: "https://roco.lua.hk/about.html" },
          { icon: "down", text: "下载安装包", title: "安卓端 / 电脑端 cap-bridge 下载地址", href: "https://roco.lua.hk/download/" },
          { icon: "heart", text: "打赏", title: "支持作者", run: openDonate },
        ] },
        { label: "其他", items: [
          { icon: "broom", text: "清空数据", title: "清空浏览器里保存的全部数据并刷新页面",
            danger: true, run: M.confirmClearAll },
        ] },
      ];
    });
  }

  /**
   * 页头的版本徽章。
   * ⚠ 版本号只有**一处**真源 = `web/data/changelog.js` 的 `R.CHANGELOG.current`；
   *   index.html 里写的那串只是「数据文件没加载出来」时的兜底，别去改它当发版动作。
   */
  function applyAppVersion() {
    var el = $("appMeta");
    var cur = window.Roco && Roco.CHANGELOG && Roco.CHANGELOG.current;
    if (el && cur) el.textContent = cur;
  }

  /**
   * 首页是**重新加载**的（从结果页按「返回」= 又一次页面加载），内存里什么都没了。
   * 只靠内存的 state.isCapturing，按钮会显示成「▶ 开始获取」——
   * 用户点下去反而又调一次 /api/start（服务本来就在抓），这个按钮就再也停不下来了。
   *   所以：状态存 localStorage（js/capture-session.js），回来时按它把界面恢复成
   *   「⏹ 停止获取并解析」，并重新接上正在进行的抓包流（否则实时监控一直停在 0 KB）。
   *   再问一次伴生服务的真实状态，服务其实早停了就把标志清掉、回到初始态。
   */
  async function restoreCaptureSession() {
    var CS = window.Roco.captureSession;
    if (!CS || !CS.isActive()) return false;
    state.isCapturing = true;
    els.liveMonitor.style.display = "flex";
    setBtnRunning(true);
    startPoll();
    refreshLive();
    if (CS.attachStream()) RocoToast("检测到抓包仍在进行，已继续接收数据", "none");
    var still = await CS.syncFromService();
    if (still) return true;
    // 服务其实已经停了（比如上次是别的页面停的、或服务被关过）
    state.isCapturing = false;
    if (R.capture && R.capture.stats) R.capture.stats.isCapturing = false;   // 门禁一并复原
    stopPoll();
    setBtnRunning(false);
    refreshLive();
    RocoToast("上次的抓包已经结束了", "none");
    return false;
  }

  /**
   * 把界面**收成「没在抓包」**。给「抓包在别的页面被停掉了」用（现在只有结果页那条路）。
   *
   * 为什么需要：`ROCO_CAPTURE_ACTIVE`（capture-session）是跨页真源，结果页点「停止抓包并保存」
   *   会把它清掉；而首页是从结果页按「返回」回来的 —— 首页**没有注册 `unload`/`beforeunload`**，
   *   所以浏览器会走 **bfcache 恢复同一个文档**：内存里的 `state.isCapturing` 还是 true，
   *   按钮就一直停在「⏹ 停止获取并解析」，看着像还在抓（用户报过：
   *   「result 停止的时候 index 界面也应该显示停止」）。
   */
  function applyStoppedUi(msg) {
    if (!state.isCapturing && !pendingGrassStop) return;
    endGrassWait();                                   // 有可能停在「等已遇见」的窗口里
    state.isCapturing = false;
    if (window.Roco.captureSession) Roco.captureSession.setActive(false);
    if (R.capture && R.capture.stats) R.capture.stats.isCapturing = false;   // 引擎门禁一并复原
    stopPoll();
    syncStats();
    setBtnRunning(false);
    refreshLive();
    if (msg) RocoToast(msg, "none");
  }

  /**
   * 抓包会话是**跨页 / 跨窗口**的：别的页面（结果页）停了它，这一页也得跟着变。
   * 两条路都要接：
   *   · `storage` 事件 —— 首页还活着（没被冻结）时立刻收到；
   *   · `pageshow(persisted)` —— 首页被 bfcache 冻结过（从结果页按「返回」就是这条路），
   *     冻结期间的事件收不到，恢复时补一次。
   */
  function watchCaptureSession() {
    var CS = window.Roco.captureSession;
    if (window.addEventListener) {
      window.addEventListener("storage", function (ev) {
        if (!ev || (ev.key && ev.key !== (CS && CS.KEY_ACTIVE))) return;
        if (CS && CS.isActive()) return;              // 别人**开始**抓包：本页不用动
        if (state.isCapturing || pendingGrassStop) applyStoppedUi("抓包已在别处停止");
      });
      window.addEventListener("pageshow", function (ev) {
        if (!ev || !ev.persisted) return;             // 只有 bfcache 恢复才补这一刀
        if (CS && CS.isActive()) return;              // 还在抓 → 交给 restoreCaptureSession
        applyStoppedUi("抓包已在结果页停止");
      });
    }
  }

  // ---------- 导入 PCAP ----------

  /**
   * 用一段 pcap 字节完成「解析 → 回写存储 → 跳结果页」。
   *
   * PC 端「导入本地 PCAP」与安卓端「停止并解析」**共用这一条路径**，
   * 保证两个入口的解析结果与展示完全一致。
   *
   * @param {ArrayBuffer} buffer
   * @param {object} [opts]
   *   opts.after {function} 落存储之后、跳结果页之前跑一次。
   *     安卓端用它在**保存完之后**清「这一轮的过程数据」（下发 / 本次已击败 / 本次选项）——
   *     与 PC 端两条停止路径同一套语义（`CS.stopAndSave` / 首页手动停止都清了），
   *     不清的话用户回结果页看到的是**上一轮残留**（用户报过「停止抓包后解析也会显示
   *     本次击败和服务器下发那些」）。⚠ 顺序不能反：文件里要留着这一轮真正打赢 / 推送过的东西。
   */
  function importPcapArrayBuffer(buffer, opts) {
    var after = (opts && typeof opts.after === "function") ? opts.after : null;
    if (!buffer || (buffer.byteLength !== undefined && buffer.byteLength <= 24)) {
      RocoToast("没有可解析的数据", "none");
      return;
    }
    // ⚠⚠ 解析**之前**先把上一轮留下的导出键清掉。
    //   为什么必须清：一份完整导出 5.8MB > localStorage 5MB 配额 → 下面那次回写**必然失败**
    //   （数据改存 IndexedDB），于是 localStorage 里那份**上一次的** EXPORT_JSON 会留下来。
    //   而结果页 loadData() 是「先读 localStorage、读到了就直接 return」→ 它会拿**旧数据**渲染
    //   （各页签看着有数据、其实不是这次的），还会把旧文件里的草系状态当成这次的导进去
    //   → 刚抓到的「下发 / 已击败」被冲掉（用户报过「只有遇见精灵、其他都没有」）。
    //   与「开始获取」按钮那条路径保持同一套清理清单。
    ["PARSED_PETS_LIST", "PARSED_BOXES_LIST", "PARSED_EGGS_LIST", "PARSED_HANDBOOKS_LIST",
      "PARSED_GULU_INVENTORY", "PARSED_FRUITS_LIST", "PARSED_FASHIONS_LIST", "PARSED_TOPICS_MAP",
      "EXPORT_JSON", "EXPORT_STATS", "EXPORT_SUMMARY"].forEach(function (k) { S.remove(k); });
    RocoToast("正在解析 PCAP 数据...", "none");
    // ⚠ 解析这一步**只走 capture-session**（`CS.parsePcapBufferToExport`）——
    //   安卓结果页停止保存时用的是同一个入口，两处各写一份必然走偏。
    var CSx = window.Roco.captureSession;
    var expStr = "";
    if (CSx && CSx.parsePcapBufferToExport) {
      expStr = CSx.parsePcapBufferToExport(buffer, function (s) { state.captureStats = s; });
    } else {
      cap.parsePcapBuffer(buffer, function (s) { state.captureStats = s; });
      expStr = (cap.getExportJson && cap.getExportJson()) || "";
    }
    // 解析完再显式回写一次存储：跨页面（result.html）只能靠存储读数据，
    // 而引擎内部那层写在配额超限时是**静默失败**的。
    //
    // ⚠⚠ 必须走 capture-session 的 persistExport（首页与结果页共用的一条路径）——
    //   它内部会在 localStorage 装不下时**改存 IndexedDB**。
    //   别在这里另写一份：曾经这份拷贝只写了 localStorage 分支、又把 IndexedDB
    //   兜底函数的名字留在原地（函数已搬走）→ 抛 ReferenceError → 整条导入流程中断
    //   （存储没写、也不跳转）→ 结果页读不到任何数据，全页显示「数据为空」。
    // ⚠ expStr 已经在上面那次解析里拿好了（见 CS.parsePcapBufferToExport），别再取一遍
    // ⚠ 等存储写完再跳：超大导出走 IndexedDB 是**异步**的，早跳会让结果页
    //   读到的还是旧数据 / 什么都没有。
    var stored = expStr ? persistExportToStorage(expStr) : null;
    // 安卓端：顺手把这份 JSON 存到手机本地（PC 端由伴生服务写运行目录，不需要这个钩子）
    if (typeof window.__rocoAfterParse === "function") {
      try { window.__rocoAfterParse(expStr); } catch (e3) { console.error("[importPcap] 本地保存失败:", e3); }
    }
    Promise.resolve(stored).then(function () {
      // ⚠ 顺序：先把这一轮的过程数据清掉（调用方要求的），再跳 —— 存储里那份已经写完，
      //   导出的 JSON 里也留着这一轮真正打赢 / 推送过的记录。
      if (after) { try { after(); } catch (e4) { console.error("[importPcap] after 钩子失败:", e4); } }
      syncStats();
      refreshLive();
      var stats = cap.getStats();
      RocoToast("解析成功！共 " + stats.petsParsed + " 只精灵", "success");
      setTimeout(goToResult, 600);
    });
  }
  // 供安卓桥接脚本复用（android-bridge.js）
  R.importPcapArrayBuffer = importPcapArrayBuffer;

  function importPcapFile() {
    els.pcapFileInput.value = "";
    els.pcapFileInput.click();
  }
  // 用户手动改选网卡后，撤掉「已自动选中…」那行提示（避免和实际选择对不上）
  els.deviceSelect.addEventListener("change", function () {
    if (els.deviceSelect.value !== state.autoPickedDevice) showNicHint("");
  });
  els.pcapFileInput.addEventListener("change", function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) { RocoToast("已取消选择文件", "none"); return; }
    var reader = new FileReader();
    reader.onload = function (ev) { importPcapArrayBuffer(ev.target.result); };
    reader.readAsArrayBuffer(f);
  });

  // ---------- 其它 ----------
  function openInstallGuide() {
    RocoAlert({ title: "Npcap 驱动安装指引", content: "本工具靠 Npcap 抓取游戏流量。请先安装 Npcap（默认勾选「同时安装 WinPcap 兼容模式」），安装后重启本工具再点「重新检测」。仍失败请以管理员身份运行。" });
  }
  function checkPcap() {
    state.pcapInstalled = cap.isInstalled();
    initCapEnv().then(function () {
      if (state.pcapInstalled) {
        if (state.capReady) RocoToast("抓包驱动已就绪", "success");
        else RocoToast("Npcap 驱动未就绪：" + state.capError, "none");
      } else RocoToast("未检测到 Electron 环境，请用打包好的 exe 运行", "none");
    });
  }

  // ---------- 事件绑定 ----------
  // 打赏弹窗（菜单里的「打赏」与页头那颗心走的是同一个函数 —— 一处实现）
  function openDonate() { els.donateModal.style.display = "flex"; }
  function closeDonate() { els.donateModal.style.display = "none"; }
  $("btnDonate").addEventListener("click", openDonate);
  $("btnCloseDonate").addEventListener("click", closeDonate);
  els.donateModal.addEventListener("click", function (e) { if (e.target === els.donateModal) closeDonate(); });

  mountAppMenu();
  applyAppVersion();
  $("btnInstallGuide").addEventListener("click", openInstallGuide);
  $("btnCheckPcap").addEventListener("click", checkPcap);
  els.btnToggleCapture.addEventListener("click", toggleCapture);
  if (els.btnGrassMode) els.btnGrassMode.addEventListener("click", toggleGrassMode);
  els.btnImportPcap.addEventListener("click", importPcapFile);
  els.btnGoResult.addEventListener("click", goToResult);
  els.btnStartService.addEventListener("click", showStartGuide);
  els.btnRecheckService.addEventListener("click", checkService);
  els.btnExitService.addEventListener("click", exitService);
  els.btnNpcapInstall.addEventListener("click", function () { installDriver("npcap"); });
  els.btnNpcapUninstall.addEventListener("click", function () { uninstallDriver("npcap"); });
  els.btnWdInstall.addEventListener("click", function () { installDriver("windivert"); });
  els.btnWdUninstall.addEventListener("click", function () { uninstallDriver("windivert"); });
  els.btnDriverRefresh.addEventListener("click", fetchDriverStatus);

  // ---------- 初始化 ----------
  // 草系徽章模式：**放在最前面**（不依赖网络）。它后面的 checkService / startServicePoll
  // 会走 fetch，一旦环境没有 fetch（或伴生服务异常）就会抛未捕获异常、把本段带掉 ——
  // 那样按钮永远停在未开态。先做它，保证按钮状态一定跟模块一致。
  if (window.Roco && Roco.grassTrial) {
    Roco.grassTrial.init();
    // ⚠⚠ 按钮必须**一直跟着模块状态**走，不能只在「初始化」和「点击」这两处刷。
    //   模式状态还能被**别的页面/窗口**改：grass-trial 的 onStorage 收到 storage 事件时会把
    //   内存里的 active 改掉（并 notify），但首页以前没订阅 → 出现「按钮显示开着、模块其实是关的」。
    //   这时用户点一下反而把它**打开**（不变量：点击 = 取反当前状态）→ 他得连点两次才关得掉
    //   （用户报过「在开启状态下有时候连续点击两次才关闭」）。已用 storage 事件复现。
    var lastModeShown = Roco.grassTrial.isActive();
    Roco.grassTrial.onChange(function () {
      var on = Roco.grassTrial.isActive();
      // ⚠ 只在**模式真的变了**时才重置那两个「只提示一次 / 只写一次」的标志：
      //   notify() 在每次刷怪时都会响，无条件重置会让 grassPersisted 永远为 false
      //   → 每次「收集完整」都重写一遍 8MB 级导出（白烧几百毫秒）。
      if (on !== lastModeShown) {
        lastModeShown = on;
        grassKeepRunningHinted = false;
        grassPersisted = false;
      }
      applyGrassBtn();
    });
    applyGrassBtn();
  }
  checkPcapSilent();
  syncStats();
  restoreCaptureSession();     // 从结果页返回时把「正在抓包」的界面恢复回来
  watchCaptureSession();       // 抓包在别处被停掉时，本页跟着收成「没在抓包」
  initCapEnv();
  renderServiceBar();
  checkService();
  startServicePoll();
})();
