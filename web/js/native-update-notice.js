/**
 * native-update-notice.js —— 安卓端「App 版本过旧，请更新」提示 + 热更新状态读数
 *
 * 【它是给谁看的】
 *   只给**安卓**看（PC / 浏览器上 `if (!window.RocoNative) return`，一行都不执行）。
 *   只在 index.html 加载 —— result.html 的 `#app` 会被 result-ui.js 整段重写，
 *   往里插节点会被冲掉；用户也是从首页进来的，首页提示足够。
 *
 * 【为什么必须由「网页」来喊这嗓子】
 *   安卓端热更新的门禁在原生 `HotUpdater`：清单里 `minNativeVersion` 比本机
 *   `NATIVE_API_VERSION` 大时，它**整块跳过更新**（一个文件都不下），只把理由写进
 *   `lastResult` —— 而**没有任何界面读它**。于是旧 APK 用户的体感是
 *   「App 打开跟以前一模一样，什么都不提示」，根本不知道要重装。
 *   更糟的是：更新被自己挡住了，也就**没有任何渠道**能把提示送进去 —— 死循环。
 *   破法只有一条：把这类版本提示放进**网页**（网页是热更的），
 *   并让清单的 `minNativeVersion` 保持 1（不硬挡），这样旧 APK 也拿得到这份网页。
 *   于是本文件就是那声喊话：读 `getHotStatus()` 的 `nativeApi`，
 *   和网页自己需要的 `NEED_NATIVE_API` 比，不够就在首页顶挂一条醒目横幅。
 *
 * 【⚠ 三处常量必须一起改】
 *   `NEED_NATIVE_API`（本文件） == `HotUpdater.kt` 的 `NATIVE_API_VERSION`
 *                              == `gen-hot-manifest.js` 的 `NATIVE_API_VERSION`
 *   改原生接口（增删 / 改 `RocoNative.*` 方法）时三处一起 +1。
 *   `tools/checks/nativeapi-check.js` 会拦住不一致，别绕过去。
 *
 * 【顺带给出「热更状态读数」】
 *   原生接口 / 网页资源版本 / 内置版本 / 上次检查结果，一行小字常驻首页顶部；
 *   后面挂一个「检查更新」，点了调 `checkHotUpdate()` 强制拉一次清单 ——
 *   以后再问「热更到底有没有生效」，不用连电脑抓日志。
 */
(function () {
  "use strict";

  // PC / 浏览器：没有原生桥，整件事都不存在
  if (!window.RocoNative) return;

  /**
   * 本网页需要的**原生接口版本**。
   * 2 = 实时推流（liveStart/liveStop/__rocoPcapChunk）、游戏内悬浮提示
   *     （overlayEnsure/overlayUpdate/overlayHide）、原生提示音（alertSound）、getLiveStats。
   * ⚠ 与 HotUpdater.kt / gen-hot-manifest.js 的 NATIVE_API_VERSION 同步。
   */
  var NEED_NATIVE_API = 2;

  /** 原生没给 `appUpdateUrl` 时的兜底下载页（与 index.html 引导步骤里那个地址一致） */
  var FALLBACK_URL = "https://roco.lua.hk/download/";

  /** 点了「检查更新」之后等多久再读状态（原生异步拉清单，~21KB；下载大文件时可能要更久） */
  var RECHECK_MS = 3000;

  /** 启动后自动刷两次读数：第一次等清单拉完，第二次等「有东西要下载」也下完了 */
  var AUTO_REFRESH_MS = [3000, 10000];

  var N = window.RocoNative;
  var ID_NOTICE = "natNotice";
  var ID_VER = "natVer";

  // ------------------------------------------------------------ 读原生状态

  /**
   * 取热更新状态。拿不到就返回 null（不要抛 —— 这里出问题不能影响首页）。
   * 老 APK 也有 `getHotStatus`（原生接口 1 就有），但咱们不赌：读不到就返回 null。
   */
  function hotStatus() {
    try {
      var raw = typeof N.getHotStatus === "function" ? N.getHotStatus() : "";
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * 本机原生接口版本。
   * 优先读状态里的 `nativeApi`；读不到就用**能力探测**兜底 ——
   * `liveStart` 是原生接口 2 才有的方法，有它就是 2、没有就是 1。
   */
  function nativeApiOf(st) {
    if (st && typeof st.nativeApi === "number") return st.nativeApi;
    return typeof N.liveStart === "function" ? 2 : 1;
  }

  // ------------------------------------------------------------ 插到哪儿

  /**
   * 首页的插入点：`#app` 里紧跟「顶部安全区占位」之后。
   * 插在 `#app` 内是为了继承 `.container` 的左右内边距 ——
   * ⚠ 宽度只由容器管，别在这里限宽：PC 端那套宽屏规则统一由 `.scroll-inner` 收口，
   *   给单个卡片单独限宽会和它对打架（试过，用户否了）。
   */
  function host() {
    var app = document.getElementById("app");
    if (!app) return null;
    var ph = app.querySelector(".status-bar-placeholder");
    return { app: app, before: ph && ph.nextSibling ? ph.nextSibling : app.firstChild };
  }

  /** 一律插在「安全区占位」的紧后面 → **后插的反而更靠前**（调用顺序见 init） */
  function put(el) {
    var h = host();
    if (!h) return false;
    if (h.before) h.app.insertBefore(el, h.before);
    else h.app.appendChild(el);
    return true;
  }

  // ------------------------------------------------------------ 横幅

  function buildNotice(url) {
    var el = document.createElement("div");
    el.className = "nat-notice";
    el.id = ID_NOTICE;

    var head = document.createElement("div");
    head.className = "nat-notice-head";
    head.textContent = "App 版本过旧，请更新";
    el.appendChild(head);

    var body = document.createElement("div");
    body.className = "nat-notice-body";
    // ⚠ 面向用户的文案一律**说人话**：不出现「原生接口 / 密钥 / 帧」这类术语（用户要求过）
    body.innerHTML =
      "当前 App 版本较旧，有些新功能用不了。<br>" +
      "下载新版 App <b>覆盖安装</b>即可，应用内的数据不会丢。";
    el.appendChild(body);

    var row = document.createElement("div");
    row.className = "nat-notice-actions";

    var a = document.createElement("a");
    a.className = "nat-notice-btn";
    a.setAttribute("href", url);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
    a.textContent = "打开下载页";
    row.appendChild(a);

    // 老 APK 的 WebView 没拦外部链接，点链接会在应用内打开新页面；
    // 万一不合适（或者地址需要在电脑上下载），还有「复制网址」这条路
    var cp = document.createElement("span");
    cp.className = "nat-notice-btn nat-notice-btn-ghost";
    cp.textContent = "复制网址";
    cp.addEventListener("click", function () {
      copyText(url);
    });
    row.appendChild(cp);

    el.appendChild(row);
    return el;
  }

  function copyText(s) {
    var done = function () {
      try { N.toast("已复制：" + s); } catch (e) { /* 没 toast 就算了 */ }
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(s).then(done, function () { legacyCopy(s, done); });
        return;
      }
    } catch (e) { /* 落到兜底 */ }
    legacyCopy(s, done);
  }

  /** WebView 里 `navigator.clipboard` 偶尔不可用（权限 / 上下文），兜底走 execCommand */
  function legacyCopy(s, done) {
    try {
      var ta = document.createElement("textarea");
      ta.value = s;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-1000px";
      ta.style.top = "-1000px";
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, s.length);
      document.execCommand("copy");
      document.body.removeChild(ta);
      done();
    } catch (e) {
      try { N.toast("请手动输入：" + s); } catch (e2) { /* 真的没办法了 */ }
    }
  }

  // ------------------------------------------------------------ 状态读数

  function verLine(st, api, need) {
    if (!st) return "App 版本 " + api + "/" + need + " —— 读不到更新状态";
    var parts = [
      "App 版本 " + api + "/" + need,
      "网页资源 " + (st.version || "（内置）"),
      "内置 " + (st.builtinVersion || "?"),
    ];
    if (st.lastResult) parts.push(st.lastResult);
    return parts.join(" · ");
  }

  function lineOf(el) {
    return el ? el.querySelector(".nat-ver-text") : null;
  }

  function buildVer(st, api, need) {
    var el = document.createElement("div");
    el.className = "nat-ver";
    el.id = ID_VER;

    var span = document.createElement("span");
    span.className = "nat-ver-text";
    span.textContent = verLine(st, api, need);
    el.appendChild(span);

    var btn = document.createElement("span");
    btn.className = "nat-ver-btn";
    btn.textContent = "检查更新";
    btn.addEventListener("click", function () {
      if (typeof N.checkHotUpdate !== "function") {
        try { N.toast("本机 App 太旧，没有这个接口"); } catch (e) { /* 忽略 */ }
        return;
      }
      btn.textContent = "检查中…";
      try { N.checkHotUpdate(); } catch (e) { /* 忽略 */ }
      setTimeout(function () {
        btn.textContent = "检查更新";
        refresh();
      }, RECHECK_MS);
    });
    el.appendChild(btn);
    return el;
  }

  // ------------------------------------------------------------ 主流程

  function dropNotice() {
    var old = document.getElementById(ID_NOTICE);
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }

  /** 重新读一次状态：刷新读数行 + 该不该出现横幅（idempotent，可以反复调） */
  function refresh() {
    var st = hotStatus();
    var api = nativeApiOf(st);
    var line = lineOf(document.getElementById(ID_VER));
    if (line) line.textContent = verLine(st, api, NEED_NATIVE_API);
    dropNotice();
    showNoticeIfNeeded(st, api);
    try {
      console.log("[热更] 原生接口 " + api + " / 网页需要 " + NEED_NATIVE_API + " · " +
        (st ? JSON.stringify(st) : "(读不到状态)"));
    } catch (e) { /* 忽略 */ }
  }

  function showNoticeIfNeeded(st, api) {
    if (api >= NEED_NATIVE_API) return;       // 接口够 → 不提示
    if (document.getElementById(ID_NOTICE)) return;
    if (!document.getElementById(ID_VER)) return;  // 没插进页面（页面结构不认识）→ 别硬插
    put(buildNotice((st && st.appUpdateUrl) || FALLBACK_URL));
  }

  function init() {
    var st = hotStatus();
    var api = nativeApiOf(st);

    // ⚠ 顺序有讲究：**先插读数、再插横幅**。
    //   put() 一律插在「安全区占位」的紧后面，所以后插的更靠前 →
    //   屏幕上从上到下才是「横幅 → 读数」（想要的样子）。
    if (!put(buildVer(st, api, NEED_NATIVE_API))) return;

    showNoticeIfNeeded(st, api);

    // 原生的那一次检查是**异步**的（onCreate 里刚发起），此刻读到的是检查前的快照。
    // 刷两次把结果读回来：一次等清单拉完，一次等「真有文件要下」也下完。
    for (var i = 0; i < AUTO_REFRESH_MS.length; i++) setTimeout(refresh, AUTO_REFRESH_MS[i]);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
