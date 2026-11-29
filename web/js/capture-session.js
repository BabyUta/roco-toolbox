/**
 * 抓包会话 · 跨页面共享逻辑（index.html / result.html **都加载**）
 *
 * 干什么：
 *   ① 「正在抓包」这个状态**跨页面存活**。
 *      首页 → 结果页 → 返回首页 时首页是**重新加载**的，内存里什么都没了；
 *      只靠内存的 state.isCapturing 会显示成「▶ 开始获取」，用户点了反而又重启一轮
 *      （抓包服务本来就在跑，这个按钮就再也停不下来了）。所以状态落 localStorage，
 *      回来时按它 + 伴生服务的真实状态恢复按钮。
 *   ② 停止抓包 → 落成 JSON 文件。首页与结果页**共用这一条路径**，
 *      保证不管是哪一页点的「停止」，行为与文件内容完全一致。
 *   ③ 「两份数据谁更全用谁」。
 *      ⚠ 结果页是**中途接上 SSE** 的（cap-bridge 只补发一次 pcap 全局头，不重放历史），
 *        所以它的实时解析可能比首页/存储里的少。停的时候要挑更全的那份，
 *        否则会把一份残缺数据存成 JSON 文件、把存储里好数据覆盖掉。
 *
 * 挂到：Roco.captureSession
 */
(function () {
  "use strict";
  var R = window.Roco;
  var S = window.RocoStorage;
  if (!R || !S) return;

  var KEY_ACTIVE = "ROCO_CAPTURE_ACTIVE";   // "1" = 正在抓包
  var CS = (R.captureSession = {});
  // 给「监听 storage 事件」的页面用（别自己写字符串）。
  // ⚠⚠ 只能在**这一行之后**挂：写在上面会 `CS is not defined` —— 而这里 "use strict"，
  //   抛出去的是整个 IIFE 直接中断 → `Roco.captureSession` **整个不存在**
  //   （表现：结果页停止、跨页状态、停止保存全失效，而且只在运行期才看得出来）。
  CS.KEY_ACTIVE = KEY_ACTIVE;

  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) {
    try { if (v) window.localStorage.setItem(k, v); else window.localStorage.removeItem(k); return true; }
    catch (e) { return false; }
  }

  CS.isActive = function () { return lsGet(KEY_ACTIVE) === "1"; };
  CS.setActive = function (on) { lsSet(KEY_ACTIVE, on ? "1" : ""); };

  /** 是不是安卓端（那边没有 cap-bridge 服务，抓包走原生 VpnService） */
  CS.isAndroid = function () { return !!window.RocoNative; };

  /**
   * 让引擎的「数据收集完成」回调在**安卓那条路**上也生效。
   *
   * ⚠⚠ 引擎只在 `startCapture(onStats, onComplete)` 里设 `onCompleteCallback`，
   *   而 `initLiveParser()` 又会把它**清成 null**。安卓端抓包是**原生起的**——
   *   桥接直接调 `initLiveParser()` + `_ensureOnPcapBytes()`，从不走 `startCapture`，
   *   于是那个回调永远是 null → **不会像 PC 端那样自动停止并保存 JSON**（用户报过）。
   *   这里包住 `initLiveParser`，建完解析器再把首页提供的回调（`R.onCollectionComplete`）挂回去。
   *   ⚠ 结果页没有这个回调，也不该有 —— 那边已经停在结果页了，不存在「自动停止」。
   *   ⚠ PC 端 `startCapture` 自己会设同一个函数，这里重挂一遍无害（幂等）。
   */
  CS.hookLiveComplete = function () {
    var cap = R.capture;
    if (!cap || cap.__csCompleteHooked || typeof cap.initLiveParser !== "function") return false;
    var orig = cap.initLiveParser;
    cap.initLiveParser = function () {
      var r = orig.apply(this, arguments);
      try {
        if (R.onCollectionComplete) cap.onCompleteCallback = R.onCollectionComplete;
      } catch (e) { /* 挂不上就算了，别影响建解析器 */ }
      return r;
    };
    cap.__csCompleteHooked = true;
    return true;
  };

  /**
   * 安卓端：把导出 JSON 存到**手机**（原生写 Downloads/Re工具箱；写不了就退到应用外部目录）。
   * ⚠ 与 PC 的 [saveExportToRunDir] 是**同一件事的两个后端** —— 页面里所有「停止并保存」
   *   都必须走 [stopAndSave] 这一个入口，别自己判平台各写一份（这个项目在这上面栽过好几次）。
   */
  CS.saveExportToPhone = function (jsonStr, player) {
    var N = window.RocoNative;
    if (!N || typeof N.saveExport !== "function") {
      return Promise.resolve({ ok: false, error: "本机 App 太旧，没有 saveExport 接口" });
    }
    var name = (typeof R.genExportFileName === "function" && R.genExportFileName(player))
      || ("洛克王国_全部数据_" + Date.now() + ".json");
    try {
      return Promise.resolve(JSON.parse(N.saveExport(name, jsonStr)));
    } catch (e) {
      return Promise.resolve({ ok: false, error: String((e && e.message) || e) });
    }
  };

  /**
   * 问伴生服务「现在真的在抓吗」。返回 true/false；问不到返回 null（别拿 null 当「没在抓」）。
   * 用途：首页返回时如果标志说在抓、但服务其实早就停了，就把标志清掉、按钮回到初始态。
   */
  CS.serviceCapturing = function () {
    var CB = window.CapBridge;
    if (!CB || typeof CB.status !== "function") return Promise.resolve(null);
    try {
      return CB.status().then(function (s) {
        return (s && typeof s.capturing === "boolean") ? s.capturing : null;
      }).catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }   // 同步抛（没有 fetch）也要兜住
  };

  /** 用伴生服务的真实状态校正标志；返回校正后的 isActive() */
  CS.syncFromService = function () {
    if (!CS.isActive()) return Promise.resolve(false);
    return CS.serviceCapturing().then(function (cap) {
      if (cap === false) CS.setActive(false);        // 服务早停了 → 标志清掉
      return CS.isActive();
    });
  };

  // ---------------------------------------------------------------- 数据挑选
  /** 数一份导出 JSON 里有多少精灵（用来判断「哪份更全」；解析失败按 0） */
  function countPets(jsonStr) {
    if (!jsonStr) return 0;
    try {
      var d = JSON.parse(jsonStr);
      if (!d) return 0;
      if (d.full && Array.isArray(d.full.pets)) return d.full.pets.length;      // 紧凑导出
      if (Array.isArray(d.pets)) return d.pets.length;                          // 原始导出
      if (d.counts && typeof d.counts.boxes === "number") return d.counts.boxes;
      if (d.collections && Array.isArray(d.collections.boxes)) return d.collections.boxes.length;
      return 0;
    } catch (e) { return 0; }
  }
  CS.countPets = countPets;

  /** 数一份导出里的各类条数（给「解析完成」弹窗报数用；兼容紧凑导出 `full`） */
  CS.countsOf = function (jsonStr) {
    var o = { pets: 0, boxes: 0, eggs: 0, handbooks: 0, gulu: 0, fruits: 0, fashions: 0, topics: 0 };
    if (!jsonStr) return o;
    try {
      var d = JSON.parse(jsonStr);
      if (!d) return o;
      var src = (d.full && typeof d.full === "object") ? d.full : d;   // 紧凑导出把数据放在 full 里
      if (Array.isArray(src.pets)) o.pets = src.pets.length;
      if (Array.isArray(src.boxes)) o.boxes = src.boxes.length;
      if (Array.isArray(src.eggs)) o.eggs = src.eggs.length;
      if (Array.isArray(src.handbooks)) o.handbooks = src.handbooks.length;
      if (src.gulu_inventory && Array.isArray(src.gulu_inventory.balls)) o.gulu = src.gulu_inventory.balls.length;
      if (Array.isArray(src.fruits)) o.fruits = src.fruits.length;
      if (Array.isArray(src.fashions)) o.fashions = src.fashions.length;
      if (src.topics && typeof src.topics === "object") o.topics = Object.keys(src.topics).length;
      if (!o.pets && o.boxes) o.pets = o.boxes;      // 盒子里的精灵也算「精灵」
    } catch (e) { /* 解析失败就报 0 */ }
    return o;
  };

  function engineJson() {
    var cap = R.capture;
    return (cap && typeof cap.getExportJson === "function" && cap.getExportJson()) || "";
  }

  /**
   * 「本页引擎现在这份数据」——⚠ 实时抓包期间**必须先把导出建出来**。
   *
   * 引擎的 `exportJson` 只在两个时刻生成：`parsePcapBuffer()`（导入文件）与
   * `buildExportFromLive()`（`stopCapture()` 里调、以及这里显式调）。
   * 也就是说**实时抓包过程中它一直是空串** —— 直接 `getExportJson()` 会拿到 `""`：
   *   首页草系模式那句「收集完整就写一次存储」于是写进一个**空串**
   *   （`persistExport` 见空直接返回）→ **存储里什么都没有** → 结果页停止保存时
   *   三个源（本页引擎 / localStorage / IndexedDB）全空 → 存出 0.01MB 的
   *   「只有已遇见」的残文件（用户报的：`counts` 全 0、`grass` 却有三个地区）。
   * ⚠ `buildExportFromLive()` 内部会顺带 `saveResult()`（把这份写进 localStorage 的
   *   EXPORT_JSON / PARSED_*），所以**只在 `exportJson` 为空时才调**，
   *   而且**别在 `fullestExportJson()` 里调** —— 那会拿本页（结果页）那份少的
   *   盖掉首页写进去的好数据（见那边的注释）。
   */
  CS.liveExportJson = function () {
    var plain = engineJson();
    if (plain) return plain;
    var cap = R.capture;
    if (!cap || typeof cap.buildExportFromLive !== "function") return plain;
    try {
      if (!cap.buildExportFromLive()) return plain;      // 没有 liveAgg/liveSession → 保持原样
    } catch (e) { return plain; }
    return engineJson();
  };

  // ---------------------------------------------------------------- 会话密钥（跨页 / 跨轮）
  //
  // ⚠⚠ 为什么必须存它：AES 密钥只在**登录握手帧**（s2c、kind `1002`，raw[23..39] 共 16 字节）
  //   里下发 —— 而且只发给**当时那个会话**。而：
  //     · 结果页是**中途接上流**的（cap-bridge 每次连接只补发一次 pcap 全局头，**不重放历史**）
  //       → 那个握手帧早就过去了 → 本页会话的 aesKey 永远是 null；
  //     · 引擎的每一帧都卡在 `if ("4013" !== t2 || !e.aesKey) return;` 上。
  //   实测（用户报的 debug）：结果页 `calls: 216 / noKey: 216 / decrypted: 0` ——
  //   所有帧都在「没有密钥」处被丢掉，于是「实时下发 / 其它页签实时更新」全都不发生。
  //
  //   所以：**谁先拿到就存下来，谁没有就用存下来的那份**。
  //   ⚠ 存的只是 16 字节密钥（很小）；游戏重新登录下发的 1002 会**覆盖**它，所以不会一直用错的。
  var KEY_LS = "ROCO_AES_KEY";
  CS.KEY_LS = KEY_LS;
  var KEY_LEN = 16;

  function keyToStr(k) {
    var out = [];
    for (var i = 0; i < k.length; i++) out.push(k[i]);
    return out.join(",");
  }
  function strToKey(s) {
    if (!s || typeof s !== "string") return null;
    var parts = s.split(",");
    if (parts.length !== KEY_LEN) return null;
    var a = new Uint8Array(KEY_LEN);
    for (var i = 0; i < KEY_LEN; i++) {
      var n = parseInt(parts[i], 10);
      if (!(n >= 0 && n <= 255)) return null;
      a[i] = n;
    }
    return a;
  }
  function storedKey() {
    try { return strToKey(S.get(KEY_LS)); } catch (e) { return null; }
  }

  /** 本页会话里有没有拿到密钥（任何一个 flow 有就算） */
  CS.hasSessionKey = function () {
    var s = R.capture && R.capture.liveSession;
    if (!s || !s.flows || typeof s.flows.forEach !== "function") return false;
    var found = false;
    s.flows.forEach(function (f) { if (!found && f && f.aesKey && f.aesKey.length === KEY_LEN) found = true; });
    return found;
  };
  /** 存下来那份是否可用（给界面提示用） */
  CS.storedKeyAvailable = function () { return !!storedKey(); };

  /** 把本页会话里学到的密钥存下来（已有且相同就跳过） */
  CS.rememberSessionKey = function () {
    var s = R.capture && R.capture.liveSession;
    if (!s || !s.flows || typeof s.flows.forEach !== "function") return false;
    var k = null;
    s.flows.forEach(function (f) { if (!k && f && f.aesKey && f.aesKey.length === KEY_LEN) k = f.aesKey; });
    if (!k) return false;
    var str = keyToStr(k);
    if (S.get(KEY_LS) === str) return true;
    try { S.set(KEY_LS, str); } catch (e) { return false; }
    console.log("[capture-session] 已记住本轮会话密钥（供结果页 / 下一轮直接复用）");
    return true;
  };

  /**
   * 让**每一个新建的 flow**自动带上存下来的密钥。
   * ⚠ 挂在**原型**上（每页只挂一次）：flow 是在收到第一个包时才建的，等它建出来再补
   *   「可能已经漏掉几帧」；挂在 newFlow 上就没有这个窗口。引擎自己的 1002 会覆盖它。
   */
  function patchFlowKey() {
    var s = R.capture && R.capture.liveSession;
    var proto = s && Object.getPrototypeOf(s);
    if (!proto || proto.__rocoFlowKeyPatched || typeof proto.newFlow !== "function") return false;
    var orig = proto.newFlow;
    proto.newFlow = function () {
      var f = orig.apply(this, arguments);
      try {
        var k = storedKey();
        if (f && k && (!f.aesKey || f.aesKey.length !== KEY_LEN)) {
          f.aesKey = k;
          console.log("[capture-session] 新会话没有握手帧，先用记住的密钥（否则每一帧都会被丢掉）");
        }
      } catch (e) {}
      return f;
    };
    proto.__rocoFlowKeyPatched = true;
    return true;
  }

  /** 一次「双向对表」：本页有密钥就存下来；新建的 flow 没密钥就补上。很便宜（1~3 个 flow）。 */
  CS.keyBridgeTick = function () {
    try { patchFlowKey(); } catch (e) {}
    try { CS.rememberSessionKey(); } catch (e) {}
    try { CS.hookLiveComplete(); } catch (e) {}      // 每次对表顺手补上「收集完成」回调的挂载
    return CS.hasSessionKey();
  };

  // 模块一加载就挂一次：安卓那条路在建 liveParser 之前就得包好 initLiveParser
  try { CS.hookLiveComplete(); } catch (e) { /* R.capture 还没就绪的话交给 keyBridgeTick */ }

  /** 取「更全」的那份导出原文：引擎内存里的（本页解析的） vs 存储里的（别的页面写的） */
  CS.bestExportJson = function () {
    var local = engineJson();
    var stored = (S.getExport && S.getExport("EXPORT_JSON")) || "";
    return countPets(stored) > countPets(local) ? stored : local;
  };

  /** 读 IndexedDB 里那份导出原文（没有就 null）。⚠ localStorage 装不下的导出都在这儿。 */
  CS.bigStoreJson = function () {
    var BS = window.RocoBigStore;
    if (!BS || !BS.available || typeof BS.load !== "function") return Promise.resolve(null);
    try {
      return Promise.resolve(BS.load()).then(function (s) { return s || null; })
        .catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  };

  /**
   * 「最全的那份」——引擎内存 / localStorage / **IndexedDB** 三处挑精灵数最多的。
   *
   * ⚠⚠ 为什么必须看 IndexedDB：一份完整导出 **5.8MB > localStorage 5MB 配额** → 必然改存 IndexedDB，
   *   而这时 localStorage 里的 EXPORT_JSON 是**空的**（或清掉后残留的旧那份）。
   *   旧写法（bestExportJson）只看 localStorage → 停止保存时会挑到**本页那个几乎空的引擎数据**
   *   → 存出来的 JSON 里只剩草系那点信息（用户报的「json 里只有遇见精灵的数据其他数据都没有」）。
   *   结果页是中途接上流的（cap-bridge 不重放历史），它的引擎数据本来就近乎空 —— 更会命中。
   */
  CS.fullestExportJson = function () {
    // ⚠ 这里**故意**用 engineJson()（不让 liveExportJson 去 build）：buildExportFromLive()
    //   会顺带 saveResult()，把**本页这份（可能很小）**写进 localStorage 的 EXPORT_JSON ——
    //   结果页那份数据本来就少，一 build 就会盖掉首页写进去的好数据。
    //   停止路径不需要它：`stopCapture()` 自己会 buildExportFromLive()，那时 engineJson 已经有值。
    var local = engineJson();
    var stored = (S.getExport && S.getExport("EXPORT_JSON")) || "";
    return CS.bigStoreJson().then(function (big) {
      var best = local, n = countPets(local);
      if (countPets(stored) > n) { best = stored; n = countPets(stored); }
      if (countPets(big) > n) { best = big; n = countPets(big); }
      return best;
    });
  };

  // ---------------------------------------------------------------- 写入
  // localStorage 装不下时的兜底：改存 IndexedDB，并清掉残留的旧导出键，
  // 避免结果页读到一份上一次的 / 写了一半的数据。
  function fallbackSaveToBigStore(jsonStr) {
    var BS = window.RocoBigStore;
    if (!BS || !BS.available) return Promise.resolve(false);
    return BS.save(jsonStr).then(function (res) {
      if (res && res.ok) {
        try { BS.clearLocal(); } catch (e) {}
        console.log("[capture-session] 导出数据超过 localStorage 配额，已改存 IndexedDB（" +
          (jsonStr.length / 1048576).toFixed(2) + " MB）");
        return true;
      }
      return false;
    }).catch(function (e) {
      console.error("[capture-session] IndexedDB 兜底写入失败", e);
      return false;
    });
  }

  /**
   * 写一份**极小**的摘要（几十字节），只给首页「📄 查看结果 (N 只就绪)」用。
   *
   * 为什么需要它：一份完整导出可能装不进 localStorage 而改存 IndexedDB。这时用户从结果页
   * 返回首页，首页是**重新加载**的 —— 内存里的引擎 stats 归零，localStorage 里也没有
   * EXPORT_JSON / PARSED_*（都被 clearLocal 清掉了），按钮就显示「0 只就绪」，
   * 看着像「解析失败 / 什么都没解析到」（真踩过）。摘要只有几十字节，任何情况下都写得进去。
   */
  var SUMMARY_KEY = "EXPORT_SUMMARY";
  CS.SUMMARY_KEY = SUMMARY_KEY;
  function writeSummary(data) {
    if (!data || typeof data !== "object") return;
    var n = function (arr) { return Array.isArray(arr) ? arr.length : 0; };
    try {
      S.set(SUMMARY_KEY, { pets: n(data.pets), boxes: n(data.boxes), eggs: n(data.eggs), ts: Date.now() });
    } catch (e) { /* 连摘要都写不进去就算了，不能影响主流程 */ }
  }

  /**
   * 把导出原文写进浏览器存储（localStorage，超配额改 IndexedDB），并维护 PARSED_* 拆分键。
   * 返回解析后的对象（没有数据返回 null）。
   * ⚠ 跨页面只能靠存储：result.html 的另外 7 个页签全靠 EXPORT_JSON。
   *
   * @param {string} jsonStr 导出原文（**原样**存，不要先 JSON.stringify）
   * @param {object} [adapted] 可选：调用方已经把这份数据适配成了「内部渲染模型」时传进来。
   *   ⚠ 为什么需要它：紧凑导出（`category: "combined"`）的数据在 `full` 里，顶层没有
   *     `pets` / `boxes` —— 直接解原文写 PARSED_* 会**一个键都写不出来**
   *     （而 PARSED_* 是「EXPORT_JSON 读不到时」的退化读取来源）。结果页导入文件时
   *     手上正好有适配后的对象，传进来就不用再解一遍 full（还省一次几百只精灵的展开）。
   */
  CS.persistExport = function (jsonStr, adapted) {
    if (!jsonStr) return Promise.resolve(null);
    var lsRes = S.setExport("EXPORT_JSON", jsonStr);
    var chain = Promise.resolve(true);
    if (lsRes && !lsRes.ok) {
      console.error("[capture-session] localStorage EXPORT_JSON 写入失败 size=" + (lsRes.size || -1) +
        " - " + (lsRes.error && lsRes.error.name));
      chain = fallbackSaveToBigStore(jsonStr);
    }
    var data = (adapted && typeof adapted === "object") ? adapted : null;
    if (!data) { try { data = JSON.parse(jsonStr); } catch (e) { data = null; } }
    if (data && typeof data === "object") {
      var setList = function (key, arr) { if (Array.isArray(arr) && arr.length > 0) S.set(key, arr); };
      setList("PARSED_PETS_LIST", data.pets);
      setList("PARSED_BOXES_LIST", data.boxes);
      setList("PARSED_EGGS_LIST", data.eggs);
      setList("PARSED_HANDBOOKS_LIST", data.handbooks);
      setList("PARSED_FRUITS_LIST", data.fruits);
      setList("PARSED_FASHIONS_LIST", data.fashions);
      if (data.gulu_inventory) S.set("PARSED_GULU_INVENTORY", data.gulu_inventory);
      if (data.topics) S.set("PARSED_TOPICS_MAP", data.topics);
      if (data.player) S.set("PLAYER_INFO", data.player);
    }
    // ⚠ 摘要必须写在 chain **之后**：走 IndexedDB 那条路时，fallback 里会 clearLocal()
    //   把 localStorage 的导出键清掉，早写就被一起清走了、首页照样显示 0 只。
    return chain.then(function () {
      writeSummary(data);
      return data;
    });
  };

  /**
   * 把一段 pcap 字节**当场解析**成导出原文（同步）。
   *
   * ⚠ 全项目只有这一处调 `parsePcapBuffer` —— 首页「导入本地 PCAP」、安卓「停止并解析」、
   *   安卓结果页「停止抓包并保存」都走它（「同一功能两份实现」是这个项目踩得最多的坑）。
   */
  CS.parsePcapBufferToExport = function (buffer, onProgress) {
    var cap = R.capture;
    if (!cap || typeof cap.parsePcapBuffer !== "function") return "";
    if (!buffer || (buffer.byteLength !== undefined && buffer.byteLength <= 24)) return "";
    cap.parsePcapBuffer(buffer, onProgress || function () {});
    return (cap.getExportJson && cap.getExportJson()) || "";
  };

  /**
   * 安卓端：把原生攒着的**整份** pcap 取回来解析，返回导出原文（没有数据返回 ""）。
   *
   * 为什么需要它：安卓的实时数据是**增量推**过来的，而结果页是**中途接上**的 ——
   *   它本页的引擎未必完整；存储里那份也只在「数据收集完整」或「数字变了且距上次 ≥60 秒」
   *   时才写过一次，很可能压根没写过。于是停止时挑不出数据 → 用户看到
   *   「没有可保存的数据」（用户报过：草系徽章里停止抓包时说没有任何数据）。
   *   原生那边的 `/pcap.bin` 一直存着**整份**，取回来解析就什么都有了。
   *
   * ⚠ 必须在**原生已经停止抓包之后**调（那时 pcap 才是最终版）。
   */
  CS.pullPcapAndParse = function () {
    if (!CS.isAndroid() || typeof window.fetch !== "function") return Promise.resolve("");
    return window.fetch("pcap.bin", { cache: "no-store" })
      .then(function (resp) { return resp.arrayBuffer(); })
      .then(function (buf) { return CS.parsePcapBufferToExport(buf); })
      .catch(function (e) {
        console.error("[capture-session] 取回抓包数据失败", e);
        return "";
      });
  };

  /** 把导出**文件**落到运行目录（cap-bridge 的 /api/save），返回 {ok, path, filename} */
  CS.saveExportToRunDir = function (jsonStr, player) {
    jsonStr = jsonStr || "";
    if (!jsonStr) return Promise.resolve({ ok: false, error: "没有可保存的数据" });
    var data = null;
    try { data = JSON.parse(jsonStr); } catch (e) { data = null; }
    var p = player || (data && data.player) || null;
    var filename = (R.genExportFileName && R.genExportFileName(p)) ||
      ("洛克王国_全部数据_" + Date.now() + ".json");
    // 落盘用**紧凑导出格式**（约 8MB → 0.8MB）；存储里仍放原始大格式，结果页照常渲染。
    // ⚠ 紧凑化失败（数据结构意外）就退回原始数据 —— 宁可文件大，也别存不出来。
    var fileData = data;
    if (data && typeof R.buildCombinedExport === "function") {
      try { fileData = R.buildCombinedExport(data) || data; } catch (e) {
        console.error("[capture-session] 紧凑化导出失败，改用原始数据", e);
        fileData = data;
      }
    }
    return R.saveExportFile({ filename: filename, data: fileData }).then(function (res) {
      if (res && res.success) {
        try { S.set("LAST_SAVED_PATH", res.fullPath || res.displayPath || ""); } catch (e) {}
        return { ok: true, path: res.fullPath || res.displayPath || "", filename: filename };
      }
      return { ok: false, error: (res && res.error) || "保存失败", filename: filename };
    }).catch(function (e) {
      return { ok: false, error: String((e && e.message) || e), filename: filename };
    });
  };

  // ---------------------------------------------------------------- 订阅现有流
  /**
   * 只订阅「当前正在进行的」抓包流，**不重启抓包**。
   * 给首页「从结果页返回」用（结果页的 GT.attachLive 是同一套四步纪律）。
   *
   * ⚠ 四步顺序不能改：
   *   ① initLiveParser()      先建 liveSession（hook 在这里挂上）
   *   ② stats.isCapturing=1   过引擎的门禁（字节回调里有这层判断，不置起字节会被直接丢掉）
   *   ③ _ensureOnPcapBytes()  注册字节回调（只有一个回调变量，必须在开流之前）
   *   ④ api.attachStream()    再开 SSE
   * ⚠ 安卓端走 VpnService 直采，没有可订阅的 HTTP/SSE 流，直接返回 false。
   */
  CS.attachStream = function () {
    if (window.RocoNative) return false;
    var api = window.electronAPI;
    if (!api || typeof api.attachStream !== "function" || !R.capture) return false;
    try {
      if (R.capture.initLiveParser) R.capture.initLiveParser();
      if (R.capture.stats) R.capture.stats.isCapturing = true;
      // ⚠ 紧跟着做一次密钥对表：新会话的 flow 建出来时就直接带上记住的密钥
      //   （结果页永远等不到登录握手帧，不补的话每一帧都在 noKey 处被丢掉）
      CS.keyBridgeTick();
      if (R.capture._ensureOnPcapBytes) R.capture._ensureOnPcapBytes();
      api.attachStream();
      return true;
    } catch (e) { return false; }
  };

  // ---------------------------------------------------------------- 停止 + 保存
  /**
   * 停止抓包 → 挑更全的那份数据 → 写存储 → 落 JSON 文件。
   * 首页「停止获取并解析」与结果页「停止抓包」共用它。
   *
   * @param {object} [opts]
   *   opts.toast {function} 可选：Toast 输出（没传就不弹）
   * 返回 { ok, json, path, filename, error }
   */
  CS.stopAndSave = function (opts) {
    opts = opts || {};
    var toast = opts.toast || function () {};
    console.log("[capture-session] 停止抓包：开始");
    return Promise.resolve()
      .then(function () {
        // ⚠ 停止抓包这件事**分两个后端**：
        //   · 安卓：原生 VpnService（`RocoNative.stopCapture()`），那边没有 cap-bridge 服务，
        //     `cap.stopCapture()` 是 web-bridge 里那个走 HTTP 的实现 → 在安卓上打不通。
        //   · PC：`cap.stopCapture()`（引擎 + 伴生服务）。
        //   不分支的后果：结果页点「停止抓包并保存」在安卓上**根本没把抓包停掉**，
        //   只是把存储写了一遍（数据还在涨，用户看着莫名其妙）。
        if (CS.isAndroid()) {
          var N = window.RocoNative;
          var rn = null;
          try { rn = (typeof N.stopCapture === "function") ? JSON.parse(N.stopCapture()) : null; }
          catch (e) { rn = null; }
          // 推流与悬浮窗一并收掉：首页那张卡停的时候会做这两件事，
          // 但从结果页停时它不在场（结果页也加载了桥接，可它管的是自己那页）。
          try { if (typeof N.liveStop === "function") N.liveStop(); } catch (e2) {}
          try { if (typeof N.overlayHide === "function") N.overlayHide(); } catch (e3) {}
          return rn;
        }
        var cap = R.capture;
        return (cap && typeof cap.stopCapture === "function") ? cap.stopCapture() : null;
      })
      .catch(function (e) { console.error("[capture-session] stopCapture error", e); })
      .then(function () {
        CS.setActive(false);
        if (R.capture && R.capture.stats) R.capture.stats.isCapturing = false;
        return null;
      })
      .then(function () {
        // ⚠⚠ 安卓：**先把整份 pcap 取回来解析一遍**，再去挑数据。
        //   本页（结果页）是中途接上推流的，引擎未必完整；存储里那份也常常压根没写过
        //   （草系模式下只有「数据收集完整」或「数字变了且距上次 ≥60 秒」才写）——
        //   不补这一步，用户在这里点停止只会得到「没有可保存的数据」（用户报过）。
        if (!CS.isAndroid()) return "";
        return CS.pullPcapAndParse();
      })
      .then(function (fresh) {
        if (fresh) return fresh;                 // 刚解析出来的这份就是最全的
        // ⚠ 要用**异步**的那个：数据可能整份躺在 IndexedDB 里（>5MB 导出必然如此），
        //   只看 localStorage 会挑到本页那个几乎空的引擎数据（真踩过）。
        return CS.fullestExportJson();
      })
      .then(function (jsonStr) {
        if (!jsonStr) { toast("没有可保存的数据", "none"); return { ok: false, json: "", error: "没有可保存的数据" }; }
        // ⚠ 保存前把「挑中的是哪一份」说清楚：出问题时一眼能看出是挑错了源，而不是「没数据」
        console.log("[capture-session] 停止抓包：挑中的导出 " + jsonStr.length + " 字符 / " +
          countPets(jsonStr) + " 只精灵");
        return CS.persistExport(jsonStr).then(function (data) {
          var p = (data && data.player) || null;
          // ⚠ 落盘后端也分平台：安卓写手机（Downloads/Re工具箱），PC 写运行目录。
          var save = CS.isAndroid()
            ? CS.saveExportToPhone(jsonStr, p)
            : CS.saveExportToRunDir(jsonStr, p);
          return save.then(function (res) {
            if (res.ok) toast(CS.isAndroid() ? "已保存到手机" : "已自动保存到运行目录", "success");
            else toast("已停止抓包，但保存文件失败：" + (res.error || ""), "none");
            // ⚠ 保存**之后**再清「这一轮的过程数据」：停止 = 这一轮结束。
            //   清的是三样 —— 服务器下发 / 本次已击败 / 本次选项（都是本轮的，用户要求一起清）；
            //   「已遇见」是冒险日志下发的**账号静态档案**，不清。
            //   ⚠ 必须在保存之后 —— 文件里要留着这一轮真正推送过 / 打赢过的东西。
            if (R.grassTrial && typeof R.grassTrial.clearRound === "function") {
              try { R.grassTrial.clearRound(); } catch (e) {
                console.error("[capture-session] 清空本轮记录失败", e);
              }
            }
            return { ok: res.ok, json: jsonStr, path: res.path, filename: res.filename, error: res.error };
          });
        });
      });
  };
  // ---------------------------------------------------------------- 定时对表
  // 700ms 一次，只遍历 1~3 个 flow，很便宜。做两件事：
  //   · 本页学到了密钥 → 存下来（给结果页 / 下一轮用）
  //   · 本页出现没有密钥的新 flow → 补上存下来的那份
  if (window.setInterval) {
    window.setInterval(function () {
      try { CS.keyBridgeTick(); } catch (e) {}
    }, 700);
  }
})();
