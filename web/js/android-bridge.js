/**
 * 安卓端专用脚本（PC 浏览器 / Electron 下自动静默退出）
 *
 * 【作用】
 *   让安卓版和 PC 版的操作方式保持一致 —— 用户全程在网页里完成，
 *   不用去碰任何「伴生服务 / 驱动 / 网卡」。具体做五件事：
 *     1. 把原生能力包装成首页的「安卓抓包」卡片：
 *        申请 VPN 授权 → 启停抓包 → 取回 pcap（原生以 /pcap.bin 交给页面）
 *     2. **删掉**安卓上没意义的 PC 专属区块（cap-bridge 服务状态 / Npcap·WinDivert 驱动 /
 *        网卡选择 / 实时字节监控）—— 是整块删除，不是隐藏
 *     3. **实时推流**：把原生按偏移推来的 pcap 字节接进引擎的 liveParser
 *        （= 安卓版的「订阅 SSE」），这样草系徽章才能边玩边解析
 *     4. **游戏内悬浮提示**：本次「3 选 1」是哪几只、哪只没遇见过（没遇见的标红），
 *        由原生系统悬浮窗画在游戏上面（`Overlay.kt`）—— 因为 App 在后台，
 *        网页里的 Notification 与页面元素玩家都看不见
 *     5. 解析完成后把结果 JSON 存到手机本地（钩子 `window.__rocoAfterParse`）
 *
 * 【什么时候需要动它】
 *   · 原生侧新增 / 改名了 `RocoNative.*` 方法 → 这里要跟着改。
 *     ⚠ 本文件**不参与热更新**（它绑死原生接口），改完必须重新发版，
 *       并把 `HotUpdater.NATIVE_API_VERSION` 与 `gen-hot-manifest.js` 里同名常量一起 +1。
 *   · 安卓上要删 / 加某个首页区块 → 改 `removePcOnlyParts()` 里那个列表。
 *
 * 【解析逻辑不在这里】
 *   抓包与 PC 端「导入本地 PCAP」复用同一个 `Roco.importPcapArrayBuffer()`，
 *   实时解析复用引擎的 `liveParser`（PC 端也是它），所以两端结果完全一致 ——
 *   别在这里重复实现解析。
 *
 * 加载顺序：在 web-bridge.js 之后、index-ui.js 之前（见 index.html）。
 */
(function () {
  "use strict";

  var N = window.RocoNative;
  if (!N) {
    // 非安卓环境（PC 浏览器 / Electron）：什么都不做
    return;
  }

  // 安卓上没有 cap-bridge.exe / Npcap / WinDivert，置空以免首页反复报「服务未启动」
  window.CapBridge = null;

  var $ = function (id) { return document.getElementById(id); };
  var TARGET_LABEL = "洛克王国";

  function toast(msg) {
    if (!msg) return;
    try { N.toast(String(msg)); } catch (e) { console.log("[android]", msg); }
  }

  function safeJson(s, fallback) {
    try { return JSON.parse(s); } catch (e) { return fallback; }
  }

  // ---------------------------------------------------------------- 删除 PC 专属区块

  /**
   * 安卓端不需要用户启动伴生服务，也不存在网卡/驱动概念，
   * 这里把对应 DOM **整块删除**（不是隐藏），避免残留死元素与轮询开销。
   *
   * 注意：index-ui.js 里的 $() 对取不到的节点会返回「吞掉读写的替身对象」，
   * 所以删掉这些节点不会让它报错。
   */
  function removePcOnlyParts() {
    [
      "serviceCard",      // cap-bridge 服务状态栏
      "driverCard",       // Npcap / WinDivert 驱动管理
      "statusCard",       // PC 的驱动检测状态（安卓用下面的抓包卡片代替）
      "liveMonitor",      // 实时字节流监控
      "btnToggleCapture"  // PC 的「开始获取」（依赖网卡/端口，安卓走 VPN）
    ].forEach(function (id) {
      var el = $(id);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    });
    var nic = document.querySelector(".nic-box");   // 网卡 + 端口选择
    if (nic && nic.parentNode) nic.parentNode.removeChild(nic);
  }

  function rewriteGuide() {
    var steps = document.querySelectorAll(".guide-step .step-text");
    if (steps.length < 3) return;
    steps[0].innerHTML = '点上面的「<b>开始抓包</b>」并允许 VPN 授权';
    steps[1].innerHTML = '切到游戏<b class="text-main">重新登录</b>，进入大世界后打开 背包 / 仓库 / 蛋仓 / 图鉴';
    steps[2].innerHTML = '回到本页点「<b>停止并解析</b>」，解析结果会保存到手机/Download/Re工具箱目录并自动进入结果页';
  }

  // ---------------------------------------------------------------- 抓包卡片

  var els = {};

  function buildCaptureCard() {
    var card = document.createElement("div");
    card.className = "card";
    card.id = "androidCaptureCard";
    card.innerHTML =
      '<div class="service-header flex items-center">' +
        '<span class="service-dot dot-off" id="adDot"></span>' +
        '<span class="service-title" id="adTitle">抓包状态</span>' +
      '</div>' +
      '<div class="service-detail" id="adDetail">抓包目标：' + TARGET_LABEL + '</div>' +
      '<div class="status-btn-row flex items-center justify-center" id="adBtns">' +
        '<button class="btn-sm-primary" id="adToggle">开始抓包</button>' +
        '<button class="btn-sm-secondary" id="adDiag">诊断信息</button>' +
      '</div>' +
      '<div class="service-detail" id="adStat" style="display:none;margin-top:6px;color:#3B82F6;"></div>' +
      '<div class="service-detail" id="adSaved" style="display:none;margin-top:4px;color:#059669;"></div>';

    els.card = card;
    els.dot = card.querySelector("#adDot");
    els.title = card.querySelector("#adTitle");
    els.detail = card.querySelector("#adDetail");
    els.toggle = card.querySelector("#adToggle");
    els.diag = card.querySelector("#adDiag");
    els.stat = card.querySelector("#adStat");
    els.saved = card.querySelector("#adSaved");

    els.toggle.addEventListener("click", function () { onToggle(); });
    els.diag.addEventListener("click", function () { showDiag(); });
    return card;
  }

  // ---------------------------------------------------------------- 诊断信息

  function copyText(t) {
    var ta = document.createElement("textarea");
    ta.value = t;
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, t.length);
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    if (!ok && navigator.clipboard) {
      try { navigator.clipboard.writeText(t); ok = true; } catch (e) { /* ignore */ }
    }
    toast(ok ? "已复制到剪贴板" : "复制失败，可长按选择文字");
  }

  function showDiag() {
    var st = safeJson(N.getStatus(), {});
    var log = "";
    try { log = N.getLog(); } catch (e) { log = "(读取日志失败)"; }
    var live = "";
    try { live = typeof N.getLiveStats === "function" ? N.getLiveStats() : "(本机 APK 太旧，无此接口)"; } catch (e) { live = "(读取失败)"; }
    var text =
      "抓包中：" + (st.capturing ? "是" : "否") + "\n" +
      "目标应用：" + TARGET_LABEL + " (" + (st.targetPkg || "-") + ")" +
      (st.targetInstalled ? "" : "  ← 未检测到，可能未安装") + "\n" +
      "转发统计：" + (st.stats || "(未启动)") + "\n" +
      "已抓包数：" + (st.packets || 0) + "   字节：" + (st.bytes || 0) + "\n" +
      "实时推流：" + (liveOn ? "开" : "关") + "   悬浮窗许可：" + (st.overlayAllowed ? "有" : "无") + "\n" +
      (live ? ("内部状态：" + live + "\n") : "") +
      (st.savedPath ? ("已保存到：" + st.savedPath + "\n") : "") +
      (st.error ? ("错误：" + st.error + "\n") : "") +
      "\n---------- 日志 ----------\n" + log;

    var ov = document.createElement("div");
    ov.style.cssText = "position:fixed;left:0;right:0;top:0;bottom:0;background:rgba(0,0,0,.45);" +
      "z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;";

    var panel = document.createElement("div");
    panel.style.cssText = "width:100%;max-width:620px;max-height:80vh;background:#fff;border-radius:14px;" +
      "display:flex;flex-direction:column;overflow:hidden;";

    var head = document.createElement("div");
    head.style.cssText = "padding:13px 16px;font-size:15px;font-weight:600;color:#111;" +
      "border-bottom:1px solid #EEE;display:flex;align-items:center;justify-content:space-between;";
    head.appendChild(document.createTextNode("诊断信息"));
    var close = document.createElement("span");
    close.textContent = "✕";
    close.style.cssText = "color:#999;font-weight:400;padding:0 6px;cursor:pointer;font-size:18px;";
    close.onclick = function () { document.body.removeChild(ov); };
    head.appendChild(close);

    var pre = document.createElement("pre");
    pre.textContent = text;
    pre.style.cssText = "margin:0;padding:12px 16px;overflow:auto;flex:1;font-size:11px;line-height:1.55;" +
      "color:#333;background:#FAFAFA;white-space:pre-wrap;word-break:break-all;";

    var btns = document.createElement("div");
    btns.style.cssText = "padding:10px 16px;display:flex;gap:8px;justify-content:flex-end;border-top:1px solid #EEE;";
    var bCopy = document.createElement("button");
    bCopy.textContent = "复制";
    bCopy.style.cssText = "padding:8px 18px;border-radius:8px;border:1px solid #3B82F6;background:#3B82F6;" +
      "color:#fff;font-size:14px;cursor:pointer;";
    bCopy.onclick = function () { copyText(text); };
    btns.appendChild(bCopy);

    panel.appendChild(head);
    panel.appendChild(pre);
    panel.appendChild(btns);
    ov.appendChild(panel);
    ov.onclick = function (e) { if (e.target === ov) document.body.removeChild(ov); };
    document.body.appendChild(ov);
  }

  // ---------------------------------------------------------------- 状态渲染

  function renderState(st) {
    if (!els.card) return;
    var capturing = !!st.capturing;
    els.dot.className = "service-dot " + (capturing ? "dot-on" : "dot-off");
    els.title.textContent = capturing ? "正在抓包…" : "抓包（免 root · VPN）";
    els.toggle.textContent = capturing ? "停止并解析" : "开始抓包";

    if (st.error) {
      els.detail.textContent = st.error;
    } else if (capturing) {
      els.detail.textContent =
        "请切到游戏重新登录，进入大世界后打开 背包 / 仓库 / 蛋仓 / 图鉴；完成后回到本页点「停止并解析」。";
    } else if (st.targetInstalled === false) {
      els.detail.textContent = "没找到「" + (st.targetPkg || TARGET_LABEL) + "」，请确认游戏已安装。";
    } else {
      els.detail.textContent = "抓包目标：" + TARGET_LABEL + "（固定，无需选择）";
    }

    els.stat.style.display = capturing ? "" : "none";
    if (!capturing && st.savedPath) {
      els.saved.style.display = "";
      els.saved.textContent = "上次结果已保存：" + st.savedPath;
    }
  }

  var pollTimer = null;

  function startPoll() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      var st = safeJson(N.getStatus(), {});
      if (!st.capturing) { stopPoll(); renderState(st); return; }
      if (!els.stat) return;                      // 结果页没有这张卡（见 init 里的守卫）
      els.stat.style.display = "";
      els.stat.textContent =
        "已抓 " + (st.packets || 0) + " 包 / " + Math.round((st.bytes || 0) / 1024) + " KB" +
        (st.stats ? ("　·　" + st.stats) : "");
    }, 800);
  }

  function stopPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  // ---------------------------------------------------------------- 抓包流程

  function onToggle() {
    var st = safeJson(N.getStatus(), {});
    if (st.capturing) { stopAndParse(); return; }
    // 先申请 VPN 授权；结果由原生回调 window.__rocoVpnResult(ok)
    N.requestVpn();
  }

  window.__rocoVpnResult = function (ok) {
    if (!ok) { toast("未授权 VPN，无法抓包"); return; }
    var r = safeJson(N.startCapture(), { ok: false });
    if (!r.ok) { toast(r.error || "启动失败"); return; }
    // ⚠⚠ **必须**把「在抓包」这件事告诉 capture-session（PC 端是在 index-ui 的启动路径里做的）。
    //   安卓这套抓包是**桥接自己起的**（上面那张卡片），绕过了 index-ui —— 不补这一步，
    //   结果页的「草系徽章」模块会读 `CS.isActive() === false`：
    //     · 模式条显示「草系徽章模式已开启 · 未在抓包」（其实正在抓 —— 用户报的就是这个）；
    //     · 「⏹ 停止抓包并保存」按钮压根不出现，只能用首页那张卡停。
    var CS = window.Roco.captureSession;
    if (CS && CS.setActive) CS.setActive(true);
    renderState({ capturing: true, targetInstalled: true });
    els.stat.style.display = "";
    els.stat.textContent = "已抓 0 包 / 0 KB";
    els.saved.style.display = "none";
    // 实时推流 + 游戏内悬浮提示：这一轮的开始。
    // ⚠ 与「页面加载时把推流接回来」**共用同一段**（resumeLiveIfCapturing）——
    //   别再写第二份（那种「同一功能两份实现」是这个项目踩得最多的坑）。
    //   ⚠ 先清 overlayAsked：新一轮要能重新申请一次悬浮窗权限。
    capturing = true;
    overlayAsked = false;
    resumeLiveIfCapturing();
    toast("已开始抓包：请切到游戏重新登录并打开面板");
  };

  function stopAndParse() {
    var r = safeJson(N.stopCapture(), { ok: false, size: 0 });
    stopPoll();
    renderState({ capturing: false });
    // 这一轮结束：停推流、收掉悬浮提示（原生也会收，双保险）
    capturing = false;
    stopLiveFeed();
    hideOverlay();
    // 与开始那一步对称：把跨页真源清掉，结果页的模式条才会变成「未在抓包」
    var CS = window.Roco.captureSession;
    if (CS && CS.setActive) CS.setActive(false);

    if (!r.ok) {
      toast("没有抓到有效数据：请确认抓包期间登录过游戏、打开过面板");
      return;
    }
    toast("抓包结束（" + Math.round(r.size / 1024) + " KB），正在解析…");

    // 与 PC 端「导入本地 PCAP」完全同一条解析链路
    fetch("pcap.bin", { cache: "no-store" })
      .then(function (resp) { return resp.arrayBuffer(); })
      .then(function (buf) {
        var R = window.Roco;
        if (R && typeof R.importPcapArrayBuffer === "function") {
          // ⚠ `after` 在「落存储之后、跳结果页之前」跑 —— 停止 = 这一轮结束，
          //   要把本轮的「服务器下发 / 本次已击败 / 本次选项」清掉，与 PC 端两条停止路径
          //   （首页手动停止、结果页「停止抓包并保存」）**完全一致**。
          //   ⚠ 必须等落盘之后：导出的 JSON 里要留着这一轮真正推送过 / 打赢过的记录
          //     （结果页要靠它显示「本次已击败」）。
          //   以前这里不清 → 用户回结果页看到的是**上一轮残留**的击败 / 下发
          //     （用户报的：「停止抓包后解析也会显示本次击败和服务器下发那些」）。
          R.importPcapArrayBuffer(buf, { after: clearRoundAfterStop });
        } else {
          toast("解析引擎未就绪，请重开应用");
        }
      })
      .catch(function (e) {
        toast("读取抓包数据失败：" + ((e && e.message) ? e.message : e));
      });
  }

  /** 停止后清「这一轮的过程数据」（与 capture-session / index-ui 的停止路径同一套语义） */
  function clearRoundAfterStop() {
    try {
      var GT = window.Roco && Roco.grassTrial;
      if (GT && typeof GT.clearRound === "function") GT.clearRound();
    } catch (e) {
      console.error("[android-bridge] 清空本轮记录失败", e);
    }
  }

  // ---------------------------------------------------------------- 实时推流（边玩边解析）
  //
  // PC 端的实时数据来自 cap-bridge 的 SSE；安卓端以前没有这条路 —— 只能把整份 pcap 攒着，
  // 「停止并解析」之后才知道结果，玩游戏时什么都看不到。
  //
  // 现在原生按偏移把新增的 pcap 字节推过来（`LiveFeed.kt` → `window.__rocoPcapChunk`），
  // 这里把它接进**同一个** `electronAPI.onPcapBytes` 接口 —— 引擎与草系模块一行都不用改，
  // 两端走的是同一套解析代码（数据口径天然一致）。
  //
  // ⚠⚠ 四步顺序不能改（与 `captureSession.attachStream` 同一套纪律）：
  //    ① initLiveParser()      先建 liveSession
  //    ② stats.isCapturing=1   过引擎的门禁（字节回调里有这层判断，不置起会被直接丢掉）
  //    ③ _ensureOnPcapBytes()  注册字节回调
  //    ④ N.liveStart(true)     再让原生开始推（页面解析器是新建的 → 从全局头开始）
  var liveCb = null;
  var liveOn = false;

  function b64ToU8(b64) {
    var bin = atob(b64);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  /** 把 web-bridge 里那两个走 HTTP/SSE 的实现换掉（安卓上没有那台伴生服务） */
  function installLiveShim() {
    var api = window.electronAPI || (window.electronAPI = {});
    api.onPcapBytes = function (cb) { liveCb = cb; };
    api.attachStream = function () { return { ok: true }; };   // 推流由 liveStart 启动
    window.__rocoPcapChunk = function (b64) {
      if (!liveCb || !b64) return;
      try {
        liveCb(b64ToU8(b64));
      } catch (e) {
        // 单个块解析异常不该影响后续（引擎那边也有自己的兜底）
        console.warn("[android-bridge] 实时块解析异常：", (e && e.message) || e);
      }
    };
  }

  function startLiveFeed(fromBeginning) {
    var R = window.Roco;
    if (!R || !R.capture) return false;
    try {
      if (R.capture.initLiveParser) R.capture.initLiveParser();
      if (R.capture.stats) R.capture.stats.isCapturing = true;
      // 会话密钥：本页一直在后台，登录握手帧（kind 1002）照样经过这里，顺手存下来
      if (R.captureSession && R.captureSession.keyBridgeTick) R.captureSession.keyBridgeTick();
      if (R.capture._ensureOnPcapBytes) R.capture._ensureOnPcapBytes();
      if (typeof N.liveStart === "function") safeJson(N.liveStart(fromBeginning !== false), {});
      liveOn = true;
      return true;
    } catch (e) {
      console.warn("[android-bridge] 启动实时推流失败：", (e && e.message) || e);
      return false;
    }
  }

  function stopLiveFeed() {
    liveOn = false;
    try {
      if (typeof N.liveStop === "function") N.liveStop();
    } catch (e) { /* 原生没这方法（老 APK）→ 忽略 */ }
    var R = window.Roco;
    if (R && R.capture && R.capture.stats) R.capture.stats.isCapturing = false;
  }

  // ---------------------------------------------------------------- 游戏内悬浮提示
  //
  // 安卓端 App 在**后台**（前台是游戏）：网页里的 Notification 看不见、页面元素也看不见。
  // 所以「本次 3 选 1 是哪几只 / 哪只没遇见过」由原生开一个系统悬浮窗画在游戏上面。
  // 这里只负责**算内容**（哪只没遇见过只有网页知道）并推给原生（`Overlay.kt` 负责画）。
  var capturing = false;        // 本轮是否在抓包（悬浮窗只在抓包时才有意义）
  var overlayAsked = false;     // 本轮是否已经申请过悬浮窗权限（别反复拉设置页）
  var lastOverlayJson = "";

  function overlayEnabled() {
    var R = window.Roco;
    var GT = R && R.grassTrial;
    if (!GT || typeof GT.isActive !== "function" || !GT.isActive()) return false;   // 只在草系徽章模式
    return (typeof GT.overlayOn !== "function") || GT.overlayOn();                  // 且用户没关掉它
  }

  /**
   * 组装给原生的内容 —— **逻辑在草系模块里**（`GT.overlayPayload`）。
   *
   * ⚠⚠ 别在这儿重新实现一遍：本文件是 `LOCAL_ONLY`（永不热更，绑死原生接口），
   *   把「哪只没遇见过 / 已遇见多少」这种口径写在这里 = 每次调文案、改数字都要发版。
   *   而且口径一旦有两份实现就必然走偏（这个项目已经踩过好几次）。
   *   这里只负责「问模块要字符串、推给原生」。
   */
  function buildOverlayJson() {
    var R = window.Roco;
    var GT = R && R.grassTrial;
    if (!GT || typeof GT.overlayPayload !== "function") return null;
    try { return GT.overlayPayload(); } catch (e) { return null; }
  }

  function pushOverlay(force) {
    if (typeof N.overlayUpdate !== "function") return;
    if (!capturing || !overlayEnabled()) { hideOverlay(); return; }
    var json = buildOverlayJson();
    if (!json) { hideOverlay(); return; }
    maybeEnsureOverlay();                                // 需要时申请一次（幂等）
    if (!force && json === lastOverlayJson) return;      // 内容没变就别打扰原生
    lastOverlayJson = json;
    try { N.overlayUpdate(json); } catch (e) {}
  }

  function hideOverlay() {
    lastOverlayJson = "";
    try {
      if (typeof N.overlayHide === "function") N.overlayHide();
    } catch (e) {}
  }

  /** 需要悬浮窗时申请一次权限（拉起系统设置页；结果回调 __rocoOverlayResult） */
  function maybeEnsureOverlay() {
    if (overlayAsked || typeof N.overlayEnsure !== "function") return;
    if (!capturing || !overlayEnabled()) return;
    overlayAsked = true;
    var r = safeJson(N.overlayEnsure(), {});
    if (!r.ok) {
      toast("请打开「显示在其他应用上层」，游戏里才能看到本次选择的提示");
    }
  }

  /** 原生从设置页回来时回调：各 ROM 返回码不可信，它自己实测了 canDrawOverlays */
  window.__rocoOverlayResult = function (ok) {
    if (!ok) {
      toast("没拿到悬浮窗权限，游戏里看不到提示（可到 系统设置 → 应用 → 显示在其他应用上层 打开）");
      return;
    }
    toast("悬浮窗已开启：切到游戏就能看到本次「3 选 1」的名字（没遇见过的是红色）");
    pushOverlay(true);
  };


  // ---------------------------------------------------------------- 解析完成后：保存 JSON 到手机

  /**
   * 由 index-ui.js 的 importPcapArrayBuffer() 在解析完成后调用（PC 端没有这个钩子）。
   * 保存格式与 PC 端落盘一致：紧凑导出格式（只含列式压缩的 `full`，体积小）。
   */
  window.__rocoAfterParse = function (expStr) {
    try {
      var R = window.Roco;
      var raw = JSON.parse(expStr);
      var out = (R && typeof R.buildCombinedExport === "function")
        ? R.buildCombinedExport(raw)
        : raw;
      var text = JSON.stringify(out);
      var name = (R && typeof R.genExportFileName === "function" && R.genExportFileName(out.player))
        || ("洛克王国_全部数据_" + Date.now() + ".json");

      var res = safeJson(N.saveExport(name, text), { ok: false });
      if (res.ok) {
        if (els.saved) {
          els.saved.style.display = "";
          els.saved.textContent = "已保存：" + res.path;
        }
        toast("JSON 已保存到：" + res.path);
      } else {
        toast("JSON 保存失败：" + (res.error || "未知原因"));
      }
    } catch (e) {
      toast("JSON 保存失败：" + ((e && e.message) ? e.message : e));
    }
  };

  // ---------------------------------------------------------------- 初始化

  /**
   * 抓包还在跑就把「实时推流 + 悬浮窗」接回来（幂等，可以反复调）。
   *
   * 用在两个地方：页面刚加载（`init`）和原生每次页面加载完的回调 `__rocoNativeReady`。
   */
  function resumeLiveIfCapturing() {
    var st = safeJson(N.getStatus(), {});
    if (!st.capturing) return false;
    capturing = true;
    renderState(st);
    startPoll();
    // ⚠ 新页面的解析器是空的 → 要从**全局头**重放（原生那边 pushed 也会被 attach 清零）。
    startLiveFeed(true);
    maybeEnsureOverlay();
    pushOverlay(true);     // 接回来时立刻补一次内容，不然会停在上一次那一组
    return true;
  }

  function init() {
    if (init.done) return;
    init.done = true;

    // ⚠ 尽早装上：引擎在「开始抓包」时才去绑 onPcapBytes，这里必须先就位
    installLiveShim();

    // ⚠⚠ 本文件**两个页面都加载**（index.html + result.html），但「抓包卡片」只在首页建：
    //   · 首页有 `#statusCard` 当插入锚点 → 建卡 + 删 PC 专属区块 + 改引导文案。
    //   · 结果页是 result-ui 自己渲染的，塞一张卡进去只会在页面底下多一块（老 APK 上更明显，
    //     它的旧桥接没这层守卫 → 用 css 里的 `body.page-result #androidCaptureCard` 兜住）。
    //   结果页要的是**实时推流 + 悬浮窗**（边玩边看），那部分两个页面都得跑。
    var anchor = $("statusCard");
    if (anchor) {
      var host = anchor.parentNode;
      var card = buildCaptureCard();
      if (host) host.insertBefore(card, anchor);
      else document.body.appendChild(card);
      removePcOnlyParts();     // 卡片就位后再删，避免误删插入点
      rewriteGuide();
    }

    // ⚠ 这里**不**接推流：`onPageFinished` 紧接着就会调 `__rocoNativeReady`，
    //   那才是「原生已经 attach 完、可以从 0 重放」的时刻（见那边的注释）。
    //   两处都接会导致整份 pcap 白重放一遍。
    // 草系徽章：网页一算出「本次 3 选 1」就推给原生（悬浮窗）。这里只订阅，不碰渲染。
    try {
      var GT = window.Roco && Roco.grassTrial;
      if (GT && GT.onChange) GT.onChange(function () { pushOverlay(false); });
    } catch (e) {}

    // 离开本页（跳结果页 / 关页面）→ 停止推流，免得原生对着一个已经不存在的页面发消息。
    // ⚠ 另一页会在自己的 init 里按 `st.capturing` 接回来（见 resumeLiveIfCapturing）。
    window.addEventListener("pagehide", function () { if (liveOn) stopLiveFeed(); });
    // bfcache 恢复（结果页按「返回」回来，同一文档、JS 状态还在）：
    //   解析器状态还在，但中间可能有块丢了 → 索性重建解析器、从全局头重放一遍，
    //   拼不回半个块的问题就没了（草系模块自己的状态在 grass-trial 里，不受影响）。
    window.addEventListener("pageshow", function (ev) {
      if (!ev || !ev.persisted) return;
      resumeLiveIfCapturing();
    });
  }

  /**
   * 原生每次「页面加载完」都会调这里（见 `MainActivity.onPageFinished`）。
   *
   * ⚠⚠ **不能只调 `init()`**：`onPageFinished` 一定跑在页面 `DOMContentLoaded` **之后**，
   *   那时 `init.done` 已置起、`init()` 会直接 return；而原生紧接着刚刚 `LiveFeed.attach()`
   *   把「要推字节」重置过（老版本 APK 还会把 `active` 清成 false）。
   *   所以这里必须**再显式接一次**推流。
   *   漏了的症状（2026-09-29 用户报的）：抓包中打开结果页 → 「草系徽章」**什么都不显示**
   *   —— 一个字节都没收到，页面只能靠 localStorage 里那份恢复。
   */
  window.__rocoNativeReady = function () {
    init();
    resumeLiveIfCapturing();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  console.log("[android-bridge] 已就绪（网页内操作模式，目标应用固定）");
})();
