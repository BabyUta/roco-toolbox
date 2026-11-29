/**
 * 右上角「菜单」—— 首页（index.html）和结果页（result.html）共用
 *
 * 【它解决什么】
 *   原来两个页面的入口长得不一样：首页的功能按钮散在卡片里（「开始获取 / 草系徽章模式 /
 *   导入 PCAP / 查看结果」），结果页右上角是「清空 / 重载」两个并排的小按钮。
 *   这里统一成一个**右上角菜单按钮 + 分组面板**（参考 rococalc.top 右上角「工具箱」的做法）：
 *   点一下在按钮下方展开，组内是「图标 + 文字」的两列网格，点面板外或按 Esc 收起。
 *
 * 【怎么加一项】
 *   RocoAppMenu.mount(host, groups)
 *     · host   —— 把菜单按钮挂进哪个容器（首页是页头右侧、结果页是 .nav-right）
 *     · groups —— 菜单结构，**可以传函数**（打开面板那一刻才算，开关状态才是最新的）：
 *         [ { label: "数据", items: [
 *             { icon:"reload", text:"重载", title:"鼠标悬停提示", run: 函数 },
 *             { icon:"down",  text:"下载", href:"https://…" },   // 有 href 就渲染成新窗口链接
 *             { icon:"broom", text:"清空", run: 函数, danger:true },  // danger=红色（破坏性操作）
 *             { icon:"grass", text:"草系徽章", run: 函数, on:true },  // on=显示成「已开启」
 *         ] } ]
 *     · icon 见下面的 ICONS 表（内联 SVG，**不引外部文件**，热更新体积不变）
 *
 * 【面板为什么挂到 body 上】
 *   页头 / 导航栏可能带 overflow 或 transform，面板塞进它们里面会被裁掉半截。
 *   所以面板一律 append 到 body，再用 position:fixed 贴着按钮摆（`.app-menu`）。
 *
 * 【跨页共用动作也放这儿】
 *   「清空浏览器里保存的全部数据」首页和结果页都要有 —— 实现只留这一份
 *   （这个项目在「同一功能写两份实现」上栽过很多次，结果页那边只做转发）。
 */
(function () {
  "use strict";

  var PANEL_ID = "rocoAppMenu";
  var TRIGGER_CLASS = "app-menu-btn";
  var GAP = 6;              // 面板与按钮之间的间距(px)
  var EDGE = 8;             // 面板与视口边缘的最小留白(px)

  // ---------------------------------------------------------------- 图标
  /** 内联 SVG（stroke 跟着 currentColor 走）。⚠ 一律内联，不引外部图片文件 */
  function svg(body) {
    return '<svg class="app-menu-ico" viewBox="0 0 24 24" width="18" height="18" fill="none" ' +
      'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true">' + body + '</svg>';
  }

  var ICONS = {
    menu: svg('<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>'),
    grass: svg('<path d="M12 21V9"/><path d="M12 10c0-4 3-6.5 8-6.5C20 8.5 17 11 12 10Z"/>' +
      '<path d="M12 14c0-3-2-5.5-6-5.5C6 12.5 8 15 12 14Z"/>'),
    folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'),
    doc: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/>' +
      '<path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h4"/>'),
    reload: svg('<path d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1"/><path d="M20.5 4.5V11h-6.5"/>'),
    broom: svg('<path d="M14.5 3.5 9.5 8.5"/><path d="M11 7 4 14l6 6 7-7Z"/><path d="M3 21h7"/>'),
    help: svg('<circle cx="12" cy="12" r="9"/>' +
      '<path d="M9.6 9.2a2.4 2.4 0 0 1 4.7.6c0 1.6-2.2 2-2.2 3.7"/>' +
      '<circle cx="12" cy="17.1" r=".7" fill="currentColor" stroke="none"/>'),
    down: svg('<path d="M12 3.5v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/>'),
    heart: svg('<path d="M12 20.2S4.5 15.6 4.5 10.4A3.9 3.9 0 0 1 12 8.4a3.9 3.9 0 0 1 7.5 2c0 5.2-7.5 9.8-7.5 9.8Z"/>'),
    json: svg('<path d="M9 4H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h2"/>' +
      '<path d="M15 4h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-2"/>' +
      '<path d="M11 9.5 13.5 12 11 14.5"/>'),
    clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.4 2"/>'),
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  // ---------------------------------------------------------------- 状态
  var trigger = null;   // 触发按钮
  var panel = null;     // 展开中的面板（null = 收起）
  var items = [];       // 面板里按钮对应的条目（按 data-mi 索引）
  var getGroups = null; // () => groups
  var onKeyDown = null;
  var onDocDown = null;
  var onReflow = null;

  // ---------------------------------------------------------------- 面板
  function groupsOf() {
    if (!getGroups) return [];
    try {
      var g = typeof getGroups === "function" ? getGroups() : getGroups;
      return g || [];
    } catch (e) {
      console.error("[app-menu] 取菜单项失败", e);
      return [];
    }
  }

  function buildPanel(groups) {
    items = [];
    var html = "";
    groups.forEach(function (g) {
      if (!g || !g.items || !g.items.length) return;
      html += '<div class="app-menu__group">';
      if (g.label) html += '<div class="app-menu__label">' + esc(g.label) + "</div>";
      html += '<div class="app-menu__grid">';
      g.items.forEach(function (it) {
        if (!it) return;
        var idx = items.push(it) - 1;
        var cls = "app-menu__item" +
          (it.danger ? " is-danger" : "") +
          (it.on ? " is-on" : "");
        var attrs = ' class="' + cls + '" data-mi="' + idx + '"' +
          (it.title ? ' title="' + esc(it.title) + '"' : "") +
          (it.on === undefined || it.on === null ? "" : ' aria-pressed="' + (it.on ? "true" : "false") + '"');
        var inner = (ICONS[it.icon] || "") +
          '<span class="app-menu__text">' + esc(it.text) + "</span>";
        // 外链渲染成 <a target="_blank">：安卓 WebView 里 MainActivity 会把站外链接
        // 交给系统浏览器（window.open 在那边不一定被放行）。
        if (it.href) {
          html += '<a' + attrs + ' href="' + esc(it.href) + '" target="_blank" rel="noopener noreferrer">' +
            inner + "</a>";
        } else {
          html += '<button type="button"' + attrs + ">" + inner + "</button>";
        }
      });
      html += "</div></div>";
    });
    return html;
  }

  /** 贴着触发按钮摆：右边缘对齐，往下 GAP 像素，底部不超出视口 */
  function place() {
    if (!panel || !trigger) return;
    var r = trigger.getBoundingClientRect();
    var top = Math.round(r.bottom + GAP);
    var right = Math.round(window.innerWidth - r.right);
    if (right < EDGE) right = EDGE;
    panel.style.top = top + "px";
    panel.style.maxHeight = Math.max(9.5 * 16, window.innerHeight - top - EDGE) + "px";
    // 先按右边缘对齐摆一次，量出真实宽度后再夹回视口内（窄屏不至于溢出）
    panel.style.right = right + "px";
    var w = panel.offsetWidth || 0;
    if (w && window.innerWidth - right - w < EDGE) {
      panel.style.right = Math.max(EDGE, window.innerWidth - w - EDGE) + "px";
    }
  }

  function close(refocus) {
    if (!panel) return;
    panel.parentNode && panel.parentNode.removeChild(panel);
    panel = null;
    items = [];
    if (onDocDown) document.removeEventListener("pointerdown", onDocDown, true);
    if (onKeyDown) document.removeEventListener("keydown", onKeyDown, true);
    if (onReflow) {
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    }
    onDocDown = onKeyDown = onReflow = null;
    if (trigger) {
      trigger.setAttribute("aria-expanded", "false");
      trigger.classList.remove("is-open");
      if (refocus) { try { trigger.focus(); } catch (e) {} }
    }
  }

  function open() {
    if (panel || !trigger) return;
    var groups = groupsOf();
    if (!groups.length) return;

    var nav = document.createElement("nav");
    nav.id = PANEL_ID;
    nav.className = "app-menu";
    nav.setAttribute("role", "menu");
    nav.setAttribute("aria-label", "菜单");
    nav.innerHTML = buildPanel(groups);
    document.body.appendChild(nav);
    panel = nav;
    trigger.setAttribute("aria-expanded", "true");
    trigger.classList.add("is-open");
    place();

    nav.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest("[data-mi]") : null;
      if (!btn) return;
      var it = items[Number(btn.getAttribute("data-mi"))];
      // 外链不拦：交给浏览器开新窗口（安卓上由原生交给系统浏览器）
      if (btn.tagName === "A") { close(false); return; }
      e.preventDefault();
      close(true);
      if (it && typeof it.run === "function") {
        try { it.run(); } catch (err) { console.error("[app-menu] 菜单项执行失败", err); }
      }
    });

    // 点面板外收起
    onDocDown = function (e) {
      if (!panel) return;
      if (panel.contains(e.target) || (trigger && trigger.contains(e.target))) return;
      close(false);
    };
    document.addEventListener("pointerdown", onDocDown, true);

    // Esc 收起并回到按钮；Tab 在面板内循环
    onKeyDown = function (e) {
      if (!panel) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close(true);
        return;
      }
      if (e.key !== "Tab") return;
      var list = panel.querySelectorAll("button:not(:disabled),a[href]");
      if (!list.length) return;
      var first = list[0], last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);

    // 页面滚动 / 改窗口大小 → 按钮位置变了，重新贴一次
    onReflow = function () { place(); };
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);

    var firstBtn = nav.querySelector("button,a[href]");
    if (firstBtn) { try { firstBtn.focus(); } catch (e) {} }
  }

  function toggle() { panel ? close(false) : open(); }

  // ---------------------------------------------------------------- 对外挂载
  /**
   * 把菜单按钮挂进 host（并记住菜单结构）。
   * ⚠ 结果页每次切页签都会重建导航栏 → host 是**新元素**，本函数会被再调一次；
   *   旧的按钮随旧 DOM 一起没了，所以这里先收掉可能还开着的面板。
   */
  function mount(host, groups) {
    if (!host) return null;
    getGroups = groups;
    close(false);
    var btn = host.querySelector("." + TRIGGER_CLASS);
    if (btn) { trigger = btn; btn.setAttribute("aria-expanded", "false"); return btn; }

    btn = document.createElement("button");
    btn.type = "button";
    btn.className = TRIGGER_CLASS + " flex items-center justify-center";
    btn.setAttribute("aria-label", "菜单");
    btn.setAttribute("aria-haspopup", "true");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", PANEL_ID);
    btn.title = "菜单";
    btn.innerHTML = ICONS.menu;
    btn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      toggle();
    });
    host.appendChild(btn);
    trigger = btn;
    return btn;
  }

  // ---------------------------------------------------------------- 共用动作
  /**
   * 清空浏览器里保存的全部数据。
   * 三处都要清，漏一处刷新后就还会「读出上一次的数据」：
   *   · localStorage / sessionStorage —— 导出原文、PARSED_*、小摘要、跨页抓包标志、
   *     草系模式的已遇见与开关、使用引导标记…**整库清空**
   *     （用户说的是「清空所有浏览器保存的数据」，所以不用白名单 —— 白名单永远会漏）。
   *   · IndexedDB（RocoBigStore）—— 一份完整导出 5.8MB > localStorage 5MB 配额，
   *     大导出必然整份躺在这里；不清它的话刷新后**又会被恢复回来**（看着像「清空没生效」）。
   * ⚠ 必须**等 IndexedDB 删完**再刷新，否则刷新可能赶在删除之前。
   * ⚠ 不会停掉正在跑的抓包服务（那是 cap-bridge.exe / 原生 VpnService，不是浏览器数据），
   *   但跨页的「正在抓包」标志会被清掉 —— 提示里如实说。
   */
  function clearAllBrowserData() {
    function wipeLocal() {
      try { window.localStorage.clear(); } catch (e) { console.error("[app-menu] localStorage 清空失败", e); }
      try { window.sessionStorage.clear(); } catch (e) { console.error("[app-menu] sessionStorage 清空失败", e); }
    }
    var BS = window.RocoBigStore;
    if (!BS || !BS.available || typeof BS.clear !== "function") {
      wipeLocal();
      return Promise.resolve(false);
    }
    return Promise.resolve(BS.clear()).catch(function (e) {
      console.error("[app-menu] IndexedDB 清空失败", e);
      return false;
    }).then(function (r) {
      wipeLocal();
      return !!(r && r.ok);
    });
  }

  /** 「清空数据」菜单项：先确认一次（不可撤销），再清 + 刷新 */
  function confirmClearAll() {
    function go() {
      if (window.RocoToast) window.RocoToast("正在清空浏览器数据...", "none");
      clearAllBrowserData().then(function () { location.reload(); });
    }
    if (!window.RocoConfirm) { go(); return; }
    window.RocoConfirm({
      title: "清空浏览器数据？",
      content: "会清掉本工具在浏览器里保存的全部数据（解析结果、IndexedDB 里的大导出、" +
        "草系已遇见、跨页抓包状态、提示音与通知偏好），然后刷新页面。\n" +
        "此操作不可撤销（数据需要重新抓包或重新导入 JSON）。\n" +
        "⚠ 正在跑的抓包服务不会被停掉。",
      confirmText: "清空并刷新",
      cancelText: "取消",
      onConfirm: go,
    });
  }

  /** 挑一个本地 JSON 文件，把原文交给 onText（读不出来就提示） */
  var jsonInput = null;
  function pickJsonFile(onText) {
    if (!jsonInput) {
      jsonInput = document.createElement("input");
      jsonInput.type = "file";
      jsonInput.accept = ".json,application/json";
      jsonInput.style.display = "none";
      jsonInput.addEventListener("change", function (ev) {
        var f = ev.target.files && ev.target.files[0];
        ev.target.value = "";          // 清空，允许连续选同一个文件
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function (e2) { onText(String((e2.target && e2.target.result) || "")); };
        reader.onerror = function () {
          if (window.RocoAlert) window.RocoAlert({ title: "读取文件失败", content: "没能读出这个文件：" + (f.name || "") });
        };
        reader.readAsText(f);
      });
      document.body.appendChild(jsonInput);
    }
    jsonInput.click();
  }

  /**
   * 首页用：挑一个之前保存的 JSON → 写进存储 → 打开结果页。
   * 大导出（>5MB）会被 CS.persistExport 放进 IndexedDB，所以**等它写完再跳**
   * （早跳会让结果页读到旧数据 / 什么都没有）。
   */
  function importJsonToResult() {
    pickJsonFile(function (text) {
      if (!text) return;
      var d = null;
      try { d = JSON.parse(text); } catch (e) { d = null; }
      if (!d || typeof d !== "object") {
        if (window.RocoAlert) window.RocoAlert({ title: "不是有效的 JSON", content: "这个文件读不出 JSON 内容，请挑本工具保存下来的导出文件。" });
        return;
      }
      var CS = window.Roco && window.Roco.captureSession;
      if (!CS || typeof CS.persistExport !== "function") {
        if (window.RocoAlert) window.RocoAlert({ title: "解析引擎未就绪", content: "请重新打开本页再试一次。" });
        return;
      }
      if (window.RocoToast) window.RocoToast("正在读取 JSON…", "none");
      Promise.resolve(CS.persistExport(text)).then(function () {
        location.href = "result.html";
      }).catch(function (e) {
        if (window.RocoAlert) {
          window.RocoAlert({ title: "导入失败", content: "这个文件没能写入本地存储：" + ((e && e.message) || e) });
        }
      });
    });
  }

  // ---------------------------------------------------------------- 历史版本
  //
  // 「更新记录」弹窗：读 web/data/changelog.js 的 R.CHANGELOG，按日期倒序列出每次更新。
  // ⚠ 用页面**既有**的 .modal-overlay / .modal-content 外观，不另起一套弹窗样式
  //   （另起一套就会出现「两种圆角、两种阴影」的页面）。
  // ⚠ 为什么不做成单独一个页面：安卓 App 里站外链接会被交给系统浏览器打开，
  //   等于看个更新记录要跳出游戏；弹窗留在页面里，两个平台都一样。
  var CLOG_ID = "rocoChangeLog";

  function clogHtml(data) {
    var cur = data && data.current;
    var out = '<div class="clog-head">' +
      '<div class="clog-head-txt"><div class="clog-title">更新记录</div>' +
      '<div class="clog-sub">每次更新带来了什么，都记在这儿' +
      (cur ? '　·　当前版本 <b>' + esc(cur) + "</b>" : "") +
      "</div></div>" +
      '<button type="button" class="clog-close" data-clog="close" aria-label="关闭">✕</button>' +
      '</div><div class="clog-body">';
    var list = (data && data.entries) || [];
    if (!list.length) {
      out += '<div class="clog-empty">暂时还没有记录。</div>';
    }
    list.forEach(function (e) {
      if (!e) return;
      out += '<section class="clog-item">' +
        '<div class="clog-item-head"><span class="clog-date">' + esc(e.date || "") + "</span>" +
        (e.tag ? '<span class="clog-tag">' + esc(e.tag) + "</span>" : "") + "</div>" +
        (e.title ? '<div class="clog-item-title">' + esc(e.title) + "</div>" : "") +
        '<ul class="clog-list">' +
        (e.items || []).map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") +
        "</ul></section>";
    });
    out += '</div><div class="clog-foot">' +
      '<button type="button" class="btn-modal-close" data-clog="close">知道了</button></div>';
    return out;
  }

  function closeChangelog() {
    var ov = document.getElementById(CLOG_ID);
    if (!ov) return;
    if (ov.__onKey) document.removeEventListener("keydown", ov.__onKey, true);
    if (ov.parentNode) ov.parentNode.removeChild(ov);
  }

  function openChangelog() {
    if (document.getElementById(CLOG_ID)) return;
    var data = (window.Roco && window.Roco.CHANGELOG) || null;
    var ov = document.createElement("div");
    ov.id = CLOG_ID;
    ov.className = "modal-overlay clog-overlay";
    ov.innerHTML = '<div class="modal-content clog" role="dialog" aria-modal="true" aria-label="更新记录">' +
      clogHtml(data) + "</div>";

    function onKey(ev) {
      if (ev.key === "Escape") { ev.preventDefault(); closeChangelog(); }
    }
    ov.__onKey = onKey;
    ov.addEventListener("click", function (ev) {
      if (ev.target === ov) { closeChangelog(); return; }          // 点遮罩关
      var b = ev.target.closest ? ev.target.closest('[data-clog="close"]') : null;
      if (b) closeChangelog();
    });
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(ov);

    var c = ov.querySelector(".clog-close");
    if (c) { try { c.focus(); } catch (e) {} }
  }

  window.RocoAppMenu = {
    mount: mount,
    close: close,
    clearAllBrowserData: clearAllBrowserData,
    confirmClearAll: confirmClearAll,
    pickJsonFile: pickJsonFile,
    importJsonToResult: importJsonToResult,
    openChangelog: openChangelog,
    closeChangelog: closeChangelog,
    ICONS: ICONS,
  };
})();
