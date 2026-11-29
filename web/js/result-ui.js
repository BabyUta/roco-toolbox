/**
 * Re洛克工具箱 · 结果页（纯 JS，无框架）
 *
 * 【作用】
 *   把存储里那份解析结果渲染出来。共 7 个标签页：
 *   精灵盒子 / 蛋仓 / 炫彩色卡 / 咕噜球 / 果实 / 装扮 / 课题。
 *
 * 【要加东西，改哪里】
 *   · 加一个 tab            → 在 renderTabsBar() 的列表里加一项，并写一个 renderXxx()
 *   · 改某个 tab 的内容      → 找对应的 renderXxx()，只重建 #tab-host
 *   · 加一张卡 / 一个筛选条件 → 状态加进上面的 state，交互按下面「渲染三层」的规矩来
 *   · 加数据（精灵、课题、身高体重…）→ 不在这里，改 web/data/ 下的文件
 *
 * 【渲染三层，别整页重渲染】
 *   外壳 shellHtml() → #tab-host（paintTab()）→ #modal-host（paintModals()）。
 *   ⚠ 写新交互**不要图省事调 render()** —— 一调就丢滚动位置和输入焦点。
 *
 * 依赖 window.Roco（引擎）与 window.RocoStorage / RocoToast / RocoConfirm / RocoClipboard
 */
(function () {
  "use strict";
  var R = window.Roco;
  var S = window.RocoStorage;

  // 数据表快捷引用
  var HeightConfig = R.HeightConfig;       // {speciesId: {name, height:[lo,hi], egg_groups}}
  var WeightConfig = R.WeightConfig;       // {speciesId: [lo, hi]}
  var SkillNames = R.SkillNames;           // {skillId: name}
  var TopicHandbooks = R.TopicHandbooks;   // {topicHandbooksById, ...}
  var PetsConfig = R.PetsConfig;           // {petId: {name, heightLow/High, weightLow/High}}
  var Encyclopedia = R.Encyclopedia;       // [{id, no, name, stage, ...}]
  var EggIconMap = R.EggIconMap;           // {name: filename}
  var DefaultEggIcon = R.DefaultEggIcon;

  // ================= 状态 =================
  var state = {
    currentTab: "boxes",
    grassStopping: false,   // 「停止抓包并保存」进行中（防连点重复保存）
    exportJson: "",
    player: null,
    pets: [],
    boxes: [],
    boxSearch: "",
    brandFilter: [],
    eggGroupFilter: [],   // 已选蛋组 id（最多 EGG_GROUP_MAX 个）
    eggPanelOpen: false,  // 蛋组面板是否展开（常驻 15 个会把筛选栏撑得太挤）
    // 异色 / 炫彩筛选（**各自独立**，已选值数组；空数组 = 全部）
    // ⚠ 两者不互斥：一只精灵可以同时是异色 + 炫彩 → 两个都得能选中
    mutationFilter: [],
    boxHeight: { op: "eq", value: "" },
    boxWeight: { op: "eq", value: "" },
    boxVoice: { op: "eq", value: "" },
    eggs: [],
    eggSearch: "",
    handbooks: [],
    guluInventory: null,
    fruits: [],
    fruitSearch: "",
    fashions: [],
    topics: {},
    // 课题检索：**只搜精灵名**，不搜题目
    topicSearch: "",
    // 课题筛选规则：选中的**任务类别**（多选，字符串）+「仅显示未完成」
    // ⚠ 存的是类别名（捕捉/天分/…/技能），不是题号 —— 题号因精灵而异，见 filteredTopicGroups()
    topicFilterCats: [],
    topicOnlyUndone: false,
    // 每只精灵的课题默认折叠，只有显式点开过的才放进这张表
    topicExpanded: {},
    // 「筛选规则」面板本身也默认收起（点标题行才展开）
    topicFilterOpen: false,
    petGidMap: new Map(),
    selectedPet: null,
    // ⚠ 图片加载失败记录：**带冷却的可重试黑名单**，不是永久黑名单。
    //   实测官方 CDN 在一次性并发请求上百张图时会偶发失败（重跑同一批图，
    //   失败数在 0~55 之间抖动），若一次失败就永久钉成占位图，用户就会看到
    //   「有些图标载不出来、刷新又好了」。
    //   结构：{ url: 失败时间戳(ms) }，冷却期内不重试，过了冷却期允许再试。
    failedImgUrls: {},
    failedItemImgUrls: {},
    // 蛋图加载失败记录：官方 CDN 取不到就退本地表，再退占位图
    failedEggUrls: {},
    // 蛋仓体型筛选：all | 大块头 | 小不点
    eggSizeFilter: "all",
    // 炫彩色卡子页状态
    xuancai: { searchKeyword: "", filterType: "all", viewMode: "group", selectedCardInfo: null }
  };

  var brandFilterOptions = [
    { value: "大块头", label: "大块头", group: "body" },
    { value: "小不点", label: "小不点", group: "body" },
    { value: "婉转声", label: "婉转声", group: "voice" },
    { value: "粗嗓门", label: "粗嗓门", group: "voice" }
  ];

  /**
   * 蛋组（15 组）。`id` 是引擎从抓包数据里解出来的数字（`pet.egg_groups`），
   * 名字取自同一条数据里的 `pet.egg_group_names` —— **不用查图鉴**，抓包本身就有。
   *
   * ⚠ 图鉴表（`R.Encyclopedia`）用的是**另一套译名**：岩石组 / 巨龙组 / 无法孵蛋。
   *   两套指的是同一组东西、只是叫法不同（大地组=岩石组、飞龙组=巨龙组、无=无法孵蛋），
   *   **本功能统一用上面这套（宠物侧的）**，因为筛选本来就是基于宠物数据。
   * ⚠ 只有 id=1 改写成「无法孵蛋」—— 游戏里那组就一个字「无」，当筛选项读起来不清不楚。
   */
  var EGG_GROUPS = [
    { id: 1, label: "无法孵蛋" }, { id: 2, label: "巨灵组" }, { id: 3, label: "两栖组" },
    { id: 4, label: "昆虫组" }, { id: 5, label: "天空组" }, { id: 6, label: "动物组" },
    { id: 7, label: "妖精组" }, { id: 8, label: "植物组" }, { id: 9, label: "拟人组" },
    { id: 10, label: "软体组" }, { id: 11, label: "大地组" }, { id: 12, label: "魔力组" },
    { id: 13, label: "海洋组" }, { id: 14, label: "飞龙组" }, { id: 15, label: "机械组" }
  ];
  /** 蛋组最多同时选几个（用户要求：最多两个） */
  var EGG_GROUP_MAX = 2;

  /** 蛋组 id -> 显示名（找不到返回空串，调用方自己兜底） */
  function eggGroupLabel(id) {
    var n = Number(id);
    for (var i = 0; i < EGG_GROUPS.length; i++) { if (EGG_GROUPS[i].id === n) return EGG_GROUPS[i].label; }
    return "";
  }

  /** 精灵的蛋组（数字 id 数组）。抓包数据里就有；老存档可能缺，缺了返回空数组。 */
  function petEggGroups(pet) {
    var g = pet && pet.egg_groups;
    if (!Array.isArray(g)) return [];
    return g.map(Number).filter(function (n) { return n > 0; });
  }

  /** 精灵蛋组的显示名（详情页用）。⚠ 走 id -> label，保证和筛选栏里的叫法一致。 */
  function eggGroupText(pet) {
    var ids = petEggGroups(pet);
    if (!ids.length) return "—";
    var names = [];
    for (var i = 0; i < ids.length; i++) {
      var lb = eggGroupLabel(ids[i]);
      if (lb && names.indexOf(lb) < 0) names.push(lb);
    }
    return names.length ? names.join("、") : "—";
  }
  var numOps = [
    { value: "eq", label: "=" }, { value: "ge", label: "≥" }, { value: "gt", label: ">" },
    { value: "le", label: "≤" }, { value: "lt", label: "<" }
  ];

  var appEl = document.getElementById("app");

  // ================= 工具 =================
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // ================= 数据加载 =================
  function loadData() {
    // 优先从「原文落盘」的 EXPORT_JSON 读取（setExport 写入，getExport 读出，不双层 JSON.stringify）
    var rawStr = (S.getExport && S.getExport("EXPORT_JSON")) || null;
    state.exportJson = rawStr || "";
    var usedExport = false;
    var data = null;
    try {
      if (state.exportJson) data = JSON.parse(state.exportJson);
      // 判定「这份 JSON 里有数据吗」：原始格式看 pets/boxes…；导出文件看 category
      // （新版导出只有 `full`，既没有 pets 也没有 collections，只靠 category 认得出来）
      if (data && (data.pets || data.boxes || data.eggs || data.handbooks || data.gulu_inventory || data.fruits || data.fashions || data.topics || data.category === "combined" || (data.collections && typeof data.collections === "object"))) {
        if (R.isCombinedExport && R.isCombinedExport(data)) data = R.combinedToRaw(data);
        assignData(data);
        usedExport = true;
      }
    } catch (e) {
      console.error("[result-ui] EXPORT_JSON 解析失败", e, "rawStrLength=" + (rawStr || "").length);
    }
    if (usedExport) return;
    // EXPORT_JSON 读不到 → 退化到 PARSED_* 拆分键
    var pi = S.get("PLAYER_INFO");
    var pets = S.get("PARSED_PETS_LIST");
    var boxes = S.get("PARSED_BOXES_LIST");
    assignData({
      player: pi || null,
      pets: Array.isArray(pets) ? pets : [],
      boxes: Array.isArray(boxes) ? boxes : [],
      eggs: S.get("PARSED_EGGS_LIST") || [],
      handbooks: S.get("PARSED_HANDBOOKS_LIST") || [],
      gulu_inventory: S.get("PARSED_GULU_INVENTORY") || null,
      fruits: S.get("PARSED_FRUITS_LIST") || [],
      fashions: S.get("PARSED_FASHIONS_LIST") || [],
      topics: S.get("PARSED_TOPICS_MAP") || {}
    });
    // ⚠⚠ 判据是「**精灵**有没有」而不是 hasData()。
    //   拆分键里精灵那份（PARSED_PETS_LIST，5MB 级）最可能写不进去 —— 而盒子/蛋仓/图鉴那些
    //   小一些的键往往写成功了，于是 hasData() 为真、这里就 return，
    //   **IndexedDB 里那份完整的导出永远读不到** → 页面停在「有盒子、精灵是空的」的半残状态
    //   （用户报过「精灵箱子等等统计是空的」）。所以：拆分键里没有精灵，就一定要去 IndexedDB 找。
    if (state.pets.length > 0) return;
    // 仍然没有 → 异步从 IndexedDB 恢复（超过 localStorage 5MB 配额的大导出存这里）
    loadFromBigStore();
  }

  function hasAnyExportField(d) {
    // 与上面那条判定保持一致：合并格式（含新版「只有 full」的）靠 category 认得出来
    return !!(d && (d.pets || d.boxes || d.eggs || d.handbooks ||
      d.gulu_inventory || d.fruits || d.fashions || d.topics ||
      d.category === "combined" ||
      (d.collections && typeof d.collections === "object")));
  }

  function loadFromBigStore() {
    if (!window.RocoBigStore || !window.RocoBigStore.available) {
      showNoDataTip();
      return;
    }
    window.RocoBigStore.load().then(function (s) {
      if (!s) { showNoDataTip(); return; }
      try {
        var d = JSON.parse(s);
        if (!hasAnyExportField(d)) { showNoDataTip(); return; }
        // ⚠ 和 loadData / loadFromJsonText **同一条适配**：本工具导出的文件（含紧凑格式）
        //   必须先 combinedToRaw 才能喂给渲染层。少这一步的话，IndexedDB 里若存的是紧凑
        //   导出，页面会「有数据却渲染成空」—— 这种不一致最难查，所以三处都得转。
        if (R.isCombinedExport && R.isCombinedExport(d)) d = R.combinedToRaw(d);
        // ⚠ 只有当它**不比现在已经渲染的少**时才采用。
        //   走到这里的原因可能是「PARSED_* 只有半份，缺精灵」—— 那就该用这份完整的；
        //   但如果页面已经有完整数据了（比如用户手动导入过），别用 IndexedDB 里那份旧的盖回去。
        if (richnessOf(d) >= currentRichness()) {
          assignData(d);
          state.exportJson = s;
          render();
          console.log("[result-ui] 已从 IndexedDB 恢复导出数据（" + (s.length / 1048576).toFixed(2) + " MB）");
        } else {
          console.log("[result-ui] IndexedDB 里那份比当前渲染的更少，忽略（当前 " +
            currentRichness() + " 条 / IndexedDB " + richnessOf(d) + " 条）");
          if (!hasData()) showNoDataTip();
        }
      } catch (e) {
        console.error("[result-ui] IndexedDB 数据解析失败", e);
        showNoDataTip();
      }
    });
  }

  // 页面没读到数据时只在控制台说明，**不再弹那块黄色提示条**。
  // ⚠ 为什么不弹：右上角菜单（☰）里已经有「重载」（挑一个 JSON 文件导进来），
  //   底部再挂一块写着「当前页面未读取到数据 / 可能原因…」的浮层是重复的，
  //   而且它挡住了内容、还容易被当成「出错了」（用户要求删掉）。
  function showNoDataTip() {
    console.warn("[result-ui] 页面无数据。原因可能是：1)浏览器 localStorage 被清理；2)跨域/不同 origin 访问；3)导出数据超过 localStorage 5MB 配额且 IndexedDB 也不可用；4)没有先在首页抓包或导入 PCAP。右上角菜单（☰）里的「重载」可挑一个之前保存的 JSON 恢复。");
  }

  /**
   * 尽力持久化导入的数据：小文件走 localStorage，装不下则走 IndexedDB。
   * 关键点：持久化失败也不影响当前页面 —— 数据已经在内存里渲染出来了。
   *
   * ⚠⚠ **这里必须走 capture-session 的那一份实现**（`CS.persistExport`），只剩一份实现：
   *   · 它还会写那份**几十字节的小摘要** `EXPORT_SUMMARY` —— 首页「📄 查看结果 (N 只就绪)」
   *     在「大导出改存 IndexedDB」时只剩这一个来源；
   *   · 而且摘要是在**清完 localStorage 之后**才写（大导出那条路会 clearLocal()）。
   *   原来这里自己写了一份 → 大导出（>5MB 配额）时 clearLocalExport() 把摘要也清了、
   *   又没人补写 → 返回首页按钮显示「0 只就绪」（用户报过）。
   *   两份实现必然走偏，所以只留一份。
   * @param {object} d 已适配好的内部渲染模型（传给它就不用再解一遍紧凑格式）
   * @param {string} rawText 导出原文
   */
  function persistExport(d, rawText) {
    var CS = window.Roco.captureSession;
    if (CS && typeof CS.persistExport === "function") return CS.persistExport(rawText, d);
    // 兜底（capture-session 没加载时）：至少把原文存下来，别让刷新直接丢数据
    console.error("[result-ui] capture-session 未加载，退化为只写 EXPORT_JSON");
    return Promise.resolve(S.setExport ? S.setExport("EXPORT_JSON", rawText) : null);
  }

  /**
   * 用一段 JSON 文本恢复 / 重载页面数据。
   *
   * 「未读到数据」提示条与右上角菜单里的「重载」共用这一条路径，行为完全一致：
   *   · 支持原始格式与本工具导出的文件（`full` 优先；老文件的 collections 结构会自动适配）
   *   · 直接写内存并渲染，不走「写 localStorage → reload → 再读」
   *     （大导出写不进 5MB 配额，旧流程会读出空数据、页面全 0）
   */
  function loadFromJsonText(rawText) {
    var d;
    try {
      d = JSON.parse(rawText);
    } catch (err) {
      window.RocoAlert && window.RocoAlert({ title: "JSON 解析失败", content: String((err && err.message) || err) });
      return false;
    }
    if (!hasAnyExportField(d)) {
      window.RocoAlert && window.RocoAlert({
        title: "文件结构不符",
        content: "未在该 JSON 中读到 pets / boxes / eggs / fashions 等字段，请确认选择的是「Re洛克工具箱」导出的「全部数据」JSON。"
      });
      return false;
    }
    // 本工具导出的文件（`full` 优先；老导出文件的 collections 结构会自动适配）
    // → 适配成内部渲染模型
    if (R.isCombinedExport && R.isCombinedExport(d)) d = R.combinedToRaw(d);

    assignData(d);
    state.exportJson = rawText;
    state.selectedPet = null;
    state.xuancai.selectedCardInfo = null;

    render();
    window.RocoToast && window.RocoToast("已重新载入数据", "success");
    // 后台尽力持久化（持久化的是原始文件文本，不是适配后的模型）
    persistExport(d, rawText);
    return true;
  }

  /** 打开系统文件选择器挑一个 JSON 导入（导航栏「重载」按钮用） */
  var reloadFileInput = null;
  function openReloadPicker() {
    if (!reloadFileInput) {
      reloadFileInput = document.createElement("input");
      reloadFileInput.type = "file";
      reloadFileInput.accept = ".json,application/json";
      reloadFileInput.style.display = "none";
      reloadFileInput.addEventListener("change", function (ev) {
        var f = ev.target.files && ev.target.files[0];
        ev.target.value = "";        // 清空，允许连续选同一个文件
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function (e2) { loadFromJsonText(String(e2.target.result || "")); };
        reader.readAsText(f);
      });
      document.body.appendChild(reloadFileInput);
    }
    reloadFileInput.click();
  }

  // 「清空 / 重载」这两个动作本身住在 js/app-menu.js —— 首页和结果页**共用一份实现**
  // （这个项目在「同一功能写两份实现」上栽过很多次，不想再添一处）。
  //   · 清空 = **整库**清：localStorage / sessionStorage / IndexedDB(RocoBigStore)，
  //     为什么三处都要清、为什么必须等 IndexedDB 删完再刷新，见 app-menu.js 里的说明。
  // ⚠ _resultUi 上仍然挂着 clearAllBrowserData —— 自测脚本直接验它，别删。
  function clearAllBrowserData() {
    return window.RocoAppMenu ? window.RocoAppMenu.clearAllBrowserData() : Promise.resolve(false);
  }
  function confirmClearAll() {
    if (window.RocoAppMenu) window.RocoAppMenu.confirmClearAll();
  }

  // 让用户自己挑一个之前 index 自动保存到运行目录的 JSON 文件来恢复数据
  //
  // ⚠⚠ 这块「当前页面未读取到数据」的黄色提示条**已经删掉**了 —— 它的作用（挑文件恢复）
  //   与右上角菜单里的「重载」完全重复，而它固定在屏幕底部挡内容、文案里的
  //   「可能原因：配额已满 / 跨 origin / 数据被清理」又容易被当成「程序出错了」。
  //   要恢复数据点右上角菜单（☰）里的「重载」；要重来点同一个菜单里的「清空」。
  //   别再加回来：真需要提示的话写进页面的空态卡，不要浮层。

  function assignData(data) {
    state.player = data.player || null;
    state.pets = data.pets || [];
    state.boxes = data.boxes || [];
    state.eggs = data.eggs || [];
    state.handbooks = data.handbooks || [];
    state.guluInventory = data.gulu_inventory || null;
    state.fruits = data.fruits || [];
    state.fashions = data.fashions || [];
    state.topics = data.topics || {};
    // 服务器下发的**完整课题清单**（含未完成的题），形如
    //   { "月亮砣_上弦的样子": [{id, progress, need, done}, …] }
    // 它是权威：内置图鉴表会缺题、也可能多出服务器还没下发的题，
    // 所以两者都要看，不能只用内置表。
    state.topicList = data.topicList || {};
    // 草系徽章：导出文件里带着「已遇见 / 本次下发 / 已击败」这些运行时状态
    // （`buildCombinedExport` 会附上，见 data-patch.js）。
    // ⚠⚠ **不在这里直接导入** —— 启动时 `loadData()` 跑在 `R.grassTrial.init()` **之前**，
    //   早导会被 init 里那句「从存储恢复」盖掉。所以先存着，init 完再应用。
    state.pendingGrass = data.grass || null;
    if (grassReady) applyPendingGrass();
    buildPetGidMap();
  }

  /** 草系模块是否已经 init 过（决定「文件里的草系数据」能不能立刻应用） */
  var grassReady = false;
  /** 把刚读到的那份草系状态导进模块（只在这份数据**确实带了东西**时才动，见 GT.importState） */
  function applyPendingGrass() {
    var g = state.pendingGrass;
    if (!g) return false;
    state.pendingGrass = null;
    if (R.grassTrial && typeof R.grassTrial.importState === "function") {
      var done = false;
      try { done = R.grassTrial.importState(g); } catch (e) {
        console.error("[result-ui] 导入文件里的草系数据失败", e);
      }
      if (done) console.log("[result-ui] 已从导出文件恢复草系「已遇见」数据");
      return done;
    }
    return false;
  }
  function buildPetGidMap() {
    var m = new Map();
    for (var i = 0; i < state.pets.length; i++) {
      var p = state.pets[i];
      if (p && p.gid != null) m.set(String(p.gid), p);
    }
    state.petGidMap = m;
  }
  function petByGid(gid) {
    if (!state.petGidMap.has(String(gid)) && state.petGidMap.size !== state.pets.length) buildPetGidMap();
    return state.petGidMap.get(String(gid));
  }

  // ================= 计算属性（函数） =================
  function hasData() {
    return state.pets.length > 0 || state.boxes.length > 0 || state.eggs.length > 0 ||
      state.handbooks.length > 0 || guluBalls().length > 0 || state.fruits.length > 0 ||
      state.fashions.length > 0 || topicCount() > 0;
  }
  /** 「数据丰富度」= 几类条数的粗略合计（用来比「哪份更全」）。
   *  两处要用它，都是因为**「变少」在结果页是常态**：
   *    ① 从 IndexedDB 恢复时，别用更少的那份把已经渲染好的盖回去；
   *    ② 草系模式的实时轮询：本页的实时解析器是**中途接上流**的（cap-bridge 不重放历史），
   *       它一开始几乎是空的 —— 无条件拿它覆盖，用户会看到「本来有数据、过几秒全空了」。 */
  function richnessOf(src) {
    if (!src) return 0;
    var n = function (a) { return Array.isArray(a) ? a.length : 0; };
    return n(src.pets) + n(src.boxes) + n(src.eggs) + n(src.handbooks) + n(src.fruits) + n(src.fashions) +
      n(src.gulu_inventory && src.gulu_inventory.balls);
  }
  function currentRichness() {
    return state.pets.length + state.boxes.length + state.eggs.length + state.handbooks.length +
      state.fruits.length + state.fashions.length + guluBalls().length;
  }
  function guluBalls() {
    return state.guluInventory && Array.isArray(state.guluInventory.balls) ? state.guluInventory.balls : [];
  }
  /**
   * 咕噜球是否算「已识别」。
   *   1. 抓包自己标了 recognized；
   *   2. itemConfId 能在补全表里查到名字（例如 100983 → 失重球）。
   * 咕噜球**不显示图标**（列表只要名字与数量），所以这里只判名字。
   */
  function isBallRecognized(ball) {
    if (!ball) return false;
    if (ball.recognized) return true;
    return !!(R.guluBallName && R.guluBallName(ball.itemConfId));
  }

  function recognizedBallCount() { return guluBalls().filter(isBallRecognized).length; }
  function topicCount() { return Object.keys(state.topics || {}).length; }
  function xuancaiCardCount() { return R.computeXuancaiCards(state.handbooks || [], { pets: state.pets }).length; }

  /**
   * 课题分组（按精灵/形态聚合）。
   *
   * 【三份数据合起来才能拼出完整进度】
   *   1. state.topicList —— 服务器下发的完整清单（权威，含未完成的题）；
   *   2. state.topics     —— 已完成的课题，形如 { "迪莫:1": true }，只有编号；
   *   3. R.TopicHandbooks.topicHandbooksById 与 R.topicDesc / R.topicRewards
   *      —— 内置图鉴表与「编号 → 中文题目 + 奖励」，都在 data-patch.js 里挂出。
   *
   * 三者都查不到该精灵时，退回「只按已完成编号列出」，不至于整块消失。
   *
   * ── 同号题（一只精灵有多道同一题号的任务）──
   * 引擎给重复题号分了槽位：`迪莫:11`、`迪莫:11#2`、`迪莫:11#3`…
   * 技能名在 web/data/topic-skill-tasks.js，按「第几条」顺序对应槽位。
   * ⚠ 记录里没有技能字段，这个配对是**按顺序推定**的，技能名可能张冠李戴。
   */
  function topicGroups() {
    // ⚠ 不要再假设「题号 11 就是技能题」。题号是「该精灵任务清单里的第几条」，
    //   因精灵而异 —— 迪莫的技能题是 5/6、鸭吉吉是 8/9/10、月亮砣是 7/8/9。
    //   技能只是任务表里的一个**类别**，靠 category 识别（见下面的 topicTaskOf）。
    // ⚠ **同一只精灵有两套名字**，归组前必须折算到一起，否则会出现两张卡片：
    //   ① `state.topics` / `state.topicList` 的键来自课题图鉴表的 archiveKey
    //      —— 是**形态名**（「鸭吉吉_蓬松的样子」）；
    //   ② 存档里宠物的 `species_name` 来自 HeightConfig —— 是**基础名**（「鸭吉吉」）。
    //   两者指向同一个课题序号。**归组前必须折算到一起**，否则会同时出现
    //   「鸭吉吉 0/10」和「鸭吉吉_蓬松的样子 7/10」两张卡，而玩家看到的正是那张全 0 的。
    //   这里统一折算成「课题序号 → 玩家拥有的名字」，卡片名也因此更好认。
    var ownedByHbId = {};
    (state.pets || []).forEach(function (p) {
      var n = p && p.species_name;
      if (!n || !R.topicHbIdByArchiveKey) return;
      var id = R.topicHbIdByArchiveKey(n);
      if (id != null && !ownedByHbId[id]) ownedByHbId[id] = n;
    });
    var groupNameOf = function (raw) {
      var nm = String(raw == null ? "" : raw);
      if (!R.topicHbIdByArchiveKey) return nm;
      var id = R.topicHbIdByArchiveKey(nm);
      if (id != null && ownedByHbId[id]) return ownedByHbId[id];
      return nm;
    };

    var m = new Map();
    Object.keys(state.topics || {}).forEach(function (key) {
      // 键格式：`<精灵名>:<题号>`，重复题号带槽位后缀 `#2` / `#3`
      var mt = /^(.*):(\d+)(?:#(\d+))?$/.exec(String(key));
      if (!mt) return;
      var group = groupNameOf(mt[1]), tid = Number(mt[2]), slot = mt[3] ? Number(mt[3]) : 1;
      if (!m.has(group)) m.set(group, { done: {}, maxSlot: {} });
      var rec = m.get(group);
      if (!rec.done[tid]) rec.done[tid] = [];
      rec.done[tid].push(slot);
      rec.maxSlot[tid] = Math.max(rec.maxSlot[tid] || 1, slot);
    });

    // 【补】把「存档里拥有、且任务表里有课题数据」的精灵也放进来。
    // 它们可能一道题都没做过（不在 state.topics 里）、服务器也没下发清单
    // （课题还没解锁 / 新精灵），但玩家确实拥有这只精灵 —— 应该能查到它的
    // 课题要求，而不是在列表里根本搜不到。
    if (R.topicTasksOf) {
      (state.pets || []).forEach(function (p) {
        var n = p && p.species_name;
        if (!n || m.has(n)) return;
        if (!R.topicTasksOf(n)) return;   // 任务表里没有 → 不显示，避免凭空造出课题
        m.set(n, { done: {}, maxSlot: {} });
      });
    }

    return Array.from(m.entries()).map(function (kv) {
      var name = kv[0], rec = kv[1];
      var doneList = Object.keys(rec.done).map(Number).sort(function (a, b) { return a - b; });

      // 铺题：优先服务器下发的清单，老存档退回内置图鉴表；
      // 两者都没有（清单和完成记录都查不到的精灵）就用已完成编号兜底。
      var full = topicListFor(name);
      if (!full.length) {
        full = doneList.map(function (n) { return { id: n, count: 1, done: true }; });
      } else {
        // 清单里没有、但 topics 里确实记着做过的题号，也要补上。
        // 典型场景：导入导出文件（没有服务器清单），其中 `N238-11` 表示题号 11 已完成，
        // 而内置图鉴表并不含这道题 —— 不补的话这条真实记录会被整段丢掉。
        var have = {};
        full.forEach(function (t) { have[t.id] = 1; });
        doneList.forEach(function (n) {
          if (!have[n]) full.push({ id: n, count: 1, done: true, onlyDone: true });
        });
      }
      // 按题号排序：服务器清单的下发顺序不保证（题号 11 可能排在 10 前面）
      full.sort(function (a, b) { return a.id - b.id; });

      var items = [];
      full.forEach(function (t) {
        // 文案 / 类别 / 备注一律来自任务表 web/data/topic-tasks.js（按 图鉴id + 题号 查）。
        // 题号是「该精灵任务清单里的第几条」，**因精灵而异** ——
        // 迪莫的技能题是 5/6、鸭吉吉是 8/9/10、月亮砣是 7/8/9，
        // 所以不能再假设「题号 11 = 使用N次技能」，也不该照固定文案表渲染。
        var task = R.topicTaskOf ? R.topicTaskOf(name, t.id) : null;
        var cat = task ? String(task[1]) : '';
        var isSkill = cat === '技能';
        var attr = isSkill && R.topicSkillAttr ? R.topicSkillAttr(name, task ? task[2] : '') : '';
        items.push({
          id: t.id,
          slot: 1,
          count: t.count,
          category: cat,
          isSkill: isSkill,
          attr: attr,
          done: t.fromServer ? !!t.done : !!rec.done[t.id],
          unknown: false,
          locked: false,
          progress: t.progress != null ? t.progress : null,
          need: t.count,
          // 任务表查不到的题号（游戏新加的）退化成「课题 N」，不编造内容
          desc: task ? String(task[2]) : ('课题 ' + t.id),
          remark: task && task[3] ? String(task[3]) : '',
          rewardText: R.topicRewardTextByCategory ? R.topicRewardTextByCategory(cat, { attr: attr }) : '',
          rewardTitle: R.topicRewardTitleByCategory ? R.topicRewardTitleByCategory(cat, { attr: attr }) : ''
        });
      });

      // 「共几道 / 完成几道」只统计能判断的题：
      //   unknown（整份存档无数据）与 locked（还没解锁到）都不该进分母 ——
      //   否则玩家一解锁第 11 题，进度百分比就凭空掉一截。
      var known = items.filter(function (i) { return !i.unknown && !i.locked; });
      return {
        key: name,
        name: name,
        items: items,
        total: known.length,
        doneCount: known.filter(function (i) { return i.done; }).length,
        unknownCount: items.filter(function (i) { return i.unknown; }).length,
        lockedCount: items.filter(function (i) { return i.locked; }).length,
        // 技能题靠类别识别（题号因精灵而异，不能写死 11）
        hasSkillTask: items.some(function (i) { return i.isSkill; }),
        // 兼容旧字段（导出统计等处可能还在读）
        completed: doneList
      };
    }).sort(function (a, b) { return a.name.localeCompare(b.name, "zh-Hans-CN"); });
  }

  /** 找某只精灵的清单（兼容「鸭吉吉」与「鸭吉吉_蓬松的样子」两种写法） */
  function listOf(name) {
    var s = state.topicList || {};
    if (Array.isArray(s[name])) return s[name];
    var base = R.topicBaseName ? R.topicBaseName(name) : name;
    if (base !== name && Array.isArray(s[base])) return s[base];
    // 【反向匹配】上面两条只覆盖「形态名 → 基础名」这一个方向；存档里的宠物名是
    //   **基础名**（「鸭吉吉」），服务器下发的键却是**形态名**（「鸭吉吉_蓬松的样子」），
    //   方向正好相反，两条都会落空 → 整只精灵被当成「没有课题数据」。
    //   走「名字 → 课题序号 → 该序号的 archiveKey」这条确切路径；**不要按字面做
    //   模糊匹配** —— 同一基础名可能对应多个形态，靠字面猜会串数据。
    if (R.topicHbIdByArchiveKey && R.topicArchiveKeyByHbId) {
      var id = R.topicHbIdByArchiveKey(name);
      if (id != null) {
        var key = R.topicArchiveKeyByHbId(id);
        if (key && key !== name && Array.isArray(s[key])) return s[key];
      }
    }
    return null;
  }

  /**
   * 取某个精灵/形态的完整课题清单，每项 `{id, count, done?, progress?, fromServer?}`。
   *
   * **优先用服务器下发的清单**（权威、含未完成的题）；
   * 老存档没有就退回内置图鉴表（只能列出题目，完成状态靠 state.topics 里的键）。
   */
  function topicListFor(group) {
    var v = listOf(group);
    if (v && v.length) {
      return v.map(function (x) {
        return {
          id: Number(x.id),
          // ⚠ 服务器没给要求数量时（序号 443+ 的新精灵，本地没有它的题目要求表）
          //   要**保持 null**，不能兜成 1 —— 兜成 1 会让渲染层的
          //   `need == null || need > 1` 判定不成立，整条进度标签被藏掉；
          //   null 则会显示成 `进度/?`，如实告诉玩家「要求未知」。
          count: x.need != null && Number(x.need) > 0 ? Number(x.need) : null,
          done: !!x.done,
          progress: x.progress,
          fromServer: true
        };
      });
    }
    if (TopicHandbooks && TopicHandbooks.topicHandbooksById) {
      var byId = TopicHandbooks.topicHandbooksById;
      // 先按**课题序号**找（基础名 / 形态名两套写法都能命中），再退回名字精确匹配
      var hbId = R.topicHbIdByArchiveKey ? R.topicHbIdByArchiveKey(group) : null;
      var hit = hbId != null ? byId[String(hbId)] : null;
      if (!hit || !Array.isArray(hit.topics)) {
        hit = null;
        for (var k in byId) {
          if (byId[k] && byId[k].archiveKey === group) { hit = byId[k]; break; }
        }
      }
      if (hit && Array.isArray(hit.topics)) {
        return hit.topics.map(function (t) {
          return { id: Number(t.id), count: Number(t.count) || 1 };
        });
      }
    }
    // ③ 任务表兜底：服务器没下发清单、内置图鉴表里也没有的精灵（课题未解锁 / 新精灵），
    //    用任务表铺题。⚠ **没有 count**（每题要求多少个不知道）→ need = null，
    //    渲染层会显示成 `0/?`；而没做过的题本来就不显示进度标签，所以不影响观感。
    //    任务文案自带「捕捉20只精灵」这类数量，读起来是完整的。
    var tasks = R.topicTasksOf ? R.topicTasksOf(group) : null;
    if (Array.isArray(tasks) && tasks.length) {
      return tasks.map(function (t) { return { id: Number(t[0]), count: null }; });
    }
    return [];
  }

  /**
   * 课题检索 + 筛选。
   *
   *   · 搜索框**只搜精灵名**，不搜题目；
   *   · 筛选条件是**任务类别**（捕捉/天分/…/技能），不是题号 —— 见下；
   *   · 选了类别时：精灵只要有**任意一个**该类别的任务就保留（OR）；
   *   · 选了类别 + 勾了「仅显示未完成」：
   *     把该精灵中**被选中类别**的任务拿出来，还没做完的才留下；
   *   · 没选类别、只勾了「仅显示未完成」：还没全部完成的精灵留下。
   *
   * ⚠ 为什么按类别而不是题号：**题号因精灵而异**（迪莫技能题 5/6、鸭吉吉 8/9/10、
   *   月亮砣 7/8/9）。同一个写着「捕捉20只精灵」的题号，点到月亮砣身上对应的是它的
   *   第 5 题（形态）—— 按题号筛选，选项与结果根本对不上。
   */
  function filteredTopicGroups() {
    var kw = String(state.topicSearch || "").trim().toLowerCase();
    var sel = state.topicFilterCats || [];
    var onlyUndone = !!state.topicOnlyUndone;
    var out = [];
    topicGroups().forEach(function (g) {
      // 检索：只看精灵名
      if (kw && g.name.toLowerCase().indexOf(kw) < 0) return;

      if (sel.length) {
        var picked = g.items.filter(function (it) {
          return sel.indexOf(String(it.category)) >= 0;
        });
        if (onlyUndone) {
          // 选中的类别里还有没做完的 → 留下（数据缺失的题不算「没做完」）
          if (!picked.some(function (it) { return !it.done && !it.unknown && !it.locked; })) return;
        } else if (!picked.length) {
          return;
        }
      } else if (onlyUndone && g.total > 0 && g.doneCount >= g.total) {
        return;
      }
      out.push(g);
    });
    return out;
  }

  /**
   * 筛选面板里要铺出来的条件：**全部 11 个任务类别**（固定顺序，全量列出）。
   *
   * 不像「只列数据里出现过的」——那样用户会以为某个玩法不存在。
   * 本机没有实例的类别照常显示，只用 `.chip-empty` 弱化并在 title 里说明。
   * 每个 chip 带上「有几只精灵有这一类任务」，点之前就知道会剩多少。
   */
  function topicFilterOptions() {
    var petCount = {}, taskCount = {};
    topicGroups().forEach(function (g) {
      var seenCat = {};
      g.items.forEach(function (it) {
        var c = it.category;
        if (!c) return;
        taskCount[c] = (taskCount[c] || 0) + 1;
        if (!seenCat[c]) { seenCat[c] = 1; petCount[c] = (petCount[c] || 0) + 1; }
      });
    });
    var cats = R.topicCategories ? R.topicCategories() : [];
    // 数据里出现了、但不在标准表里的类别（游戏以后加的）也要补进来，别静默丢掉
    Object.keys(petCount).forEach(function (c) { if (cats.indexOf(c) < 0) cats.push(c); });
    return cats.map(function (cat) {
      var n = petCount[cat] || 0;
      return {
        id: cat,
        label: cat,
        pets: n,
        tasks: taskCount[cat] || 0,
        empty: n === 0,
        title: (n ? "共 " + n + " 只精灵有「" + cat + "」任务" : "当前数据里没有这一类任务") +
          (R.topicCategoryHint ? "　·　" + R.topicCategoryHint(cat) : "")
      };
    });
  }

  /** 课题总览：总进度、涉及的精灵数、全部完成 / 还有未完成的只数，以及累计奖励 */
  function topicStats() {
    var groups = topicGroups();
    var done = 0, total = 0, petsDone = 0, rewardMap = {};
    groups.forEach(function (g) {
      done += g.doneCount;
      total += g.total;
      if (g.total > 0 && g.doneCount >= g.total) petsDone++;
      g.items.forEach(function (it) {
        // 奖励按**类别**取，不能按题号 —— 题号是「该精灵任务清单里的第几条」，
        // 同一个题号在不同精灵上可能是不同的任务（迪莫 5 = 技能，鸭吉吉 5 = 形态）。
        if (!it.done || !R.topicRewardsByCategory) return;
        R.topicRewardsByCategory(it.category, { attr: it.attr }).forEach(function (r) {
          rewardMap[r.key] = (rewardMap[r.key] || 0) + (r.count || 0);
        });
      });
    });
    // 奖励按「经验 / 水晶 / 许愿星 / 环印 / 果实 / 技能书 / 技能石 / 点数」的固定顺序排
    var order = ["exp", "crystal", "star", "soul", "fruit", "recipe", "skillRecipe", "skillStone", "point"];
    var rewards = order.filter(function (k) { return rewardMap[k]; }).map(function (k) {
      var names = (R.TOPIC_REWARD_LABELS && R.TOPIC_REWARD_LABELS[k]) || { label: k };
      return { key: k, label: names.label, count: rewardMap[k] };
    });
    return { done: done, total: total, pets: groups.length, petsDone: petsDone, rewards: rewards };
  }
  /**
   * 装扮条目补全：抓包里没名字 / 没部位的，用官方配置表兜底
   * （`R.normalizeFashion` 在 data-patch.js 里，来源 web/data/client-config.js）。
   * ⚠ 分组与渲染**必须**走同一个补全结果 —— 否则会出现「卡片显示的套装名」
   *   和「它被分到的组」对不上。
   */
  function fashionOf(item) {
    return (R.normalizeFashion ? R.normalizeFashion(item) : item) || {};
  }

  function fashionGroups() {
    var groups = [], map = new Map();
    (state.fashions || []).forEach(function (item) {
      if (!item || typeof item !== "object") return;
      var f = fashionOf(item);
      var suit = f.suit_name || "未分类";
      if (!map.has(suit)) { var g = { suit_name: suit, items: [] }; map.set(suit, g); groups.push(g); }
      map.get(suit).items.push(f);
    });
    var un = groups.filter(function (g) { return g.suit_name === "未分类"; });
    return groups.filter(function (g) { return g.suit_name !== "未分类"; }).concat(un);
  }
  function nestEggs() {
    return (state.eggs || []).filter(function (e) { return e && (e.sourceType === "nest" || e.isOrdinaryNest || e.category === 6); });
  }
  function bagPets() {
    var inBox = new Set();
    state.boxes.forEach(function (box) {
      (box.slots || []).forEach(function (slot) { if (slot != null && Number(slot) > 0) inBox.add(String(slot)); });
    });
    if (inBox.size === 0) return state.pets;
    return state.pets.filter(function (p) { return p && !inBox.has(String(p.gid)); });
  }
  function hasBoxFilter() {
    return Boolean(String(state.boxSearch || "").trim() || state.brandFilter.length > 0 ||
      (state.eggGroupFilter || []).length > 0 ||
      (state.mutationFilter || []).length > 0 ||
      String(state.boxHeight.value || "").trim() || String(state.boxWeight.value || "").trim() ||
      String(state.boxVoice.value || "").trim());
  }
  function filteredBagPets() {
    return hasBoxFilter() ? bagPets().filter(petMatchesFilters) : bagPets();
  }
  function filteredBoxes() {
    if (!hasBoxFilter()) return state.boxes;
    var result = [];
    state.boxes.forEach(function (box) {
      var matched = (box.slots || []).filter(function (slot) {
        if (slot == null || Number(slot) <= 0) return false;
        var pet = petByGid(slot);
        return pet && petMatchesFilters(pet);
      });
      if (matched.length > 0) result.push({ box: box.box, slots: matched });
    });
    return result;
  }
  function filteredEggs() {
    var kw = String(state.eggSearch || "").trim().toLowerCase();
    var sizeFilter = state.eggSizeFilter || "all";
    var list = state.eggs;
    if (sizeFilter !== "all") list = list.filter(function (e) { return eggSizeLabel(e) === sizeFilter; });
    if (!kw) return list;
    return list.filter(function (e) {
      var name = eggDisplayName(e) || "";
      return name.toLowerCase().indexOf(kw) >= 0 ||
        String(e.petConfId || "").indexOf(kw) >= 0 ||
        String(e.baseConfId || "").indexOf(kw) >= 0;
    });
  }
  function filteredFruits() {
    var kw = String(state.fruitSearch || "").trim().toLowerCase();
    if (!kw) return state.fruits;
    return state.fruits.filter(function (e) {
      var name = String(e.name || e.id || "").toLowerCase();
      var petNames = Array.isArray(e.pet_names) ? e.pet_names.join(" ").toLowerCase() : "";
      return name.indexOf(kw) >= 0 || petNames.indexOf(kw) >= 0;
    });
  }

  // ================= 精灵展示辅助 =================
  function petDisplayName(pet) {
    if (!pet) return "";
    if (!pet.species_name || pet.species_name.indexOf("未知") === 0 || pet.species_name.indexOf("精灵") === 0)
      return pet.name || "未知精灵";
    return pet.species_name;
  }
  function petGenderText(pet) {
    if (!pet) return "";
    var g = pet.gender;
    return (g === 1 || g === "1" || g === "male" || g === "雄性" || g === "雄" || g === "公") ? "♂" :
      (g === 2 || g === "2" || g === "female" || g === "雌性" || g === "雌" || g === "母") ? "♀" : "";
  }
  function petBrandMedals(pet) {
    if (!pet) return { body: "", voice: "" };
    var names = Array.isArray(pet.medal_names) ? pet.medal_names : [];
    return {
      body: pet.medalBody || petSizeMedalValue(pet) || names.find(function (n) { return n === "大块头" || n === "小不点"; }) || "",
      voice: pet.medalVoice || pet.voice_medal_name || names.find(function (n) { return n === "婉转声" || n === "粗嗓门"; }) || ""
    };
  }
  function petEvsList(pet) {
    if (!pet || !pet.attribute_info || typeof pet.attribute_info !== "object") return [];
    var attrs = [["hp", "生命"], ["attack", "物攻"], ["special_attack", "魔攻"], ["defense", "物防"], ["special_defense", "魔防"], ["speed", "速度"]];
    var list = [];
    attrs.forEach(function (a) {
      var info = pet.attribute_info[a[0]];
      var val = info && Number(info.talent_add_value);
      if (val > 0) list.push({ label: a[1], value: val });
    });
    return list;
  }
  // ================= 异色 / 炫彩（突变形态）=================
  // 抓包里每个精灵都带 `mutation_type`（引擎原样透传，**不是位掩码**）。实测
  // 判定：**权威真值 = 引擎自己算好写在宠物对象上的 `isShiny` / `isColorful`**
  // （2026-09-26 样本 550 只实测，三个字段完全自洽）：
  //
  //     0  → 普通                     307 只
  //     1  → 异色                      62 只   isShiny=121 只中
  //     9  → **异色 + 炫彩**            59 只   isColorful=170 只中
  //     8  → 炫彩（仅炫彩）             111 只
  //    32  → 特殊形态                  11 只   两者都不是（赛季/海神球）
  //
  //   ✓ isShiny    = 121 = 62(mt1) + 59(mt9)
  //   ✓ isColorful = 170 = 111(mt8) + 59(mt9)   ← **59 只在两边的名单里都有**
  //
  // ⚠⚠ **异色与炫彩是两个正交的属性，一只精灵可以同时是两者**（mutation_type=9，59 只）。
  //   所以：① 两个判定函数各自独立、**不能互斥**；② 筛选器必须是两个**独立开关**。
  //   （曾把 9 号只算异色 → 这 59 只被炫彩筛选整批漏掉，用户当场发现。）
  //
  // ⚠ 字段名坑：引擎写在宠物上的是驼峰 **`isShiny` / `isColorful`**；
  //   `is_shiny`（下划线）也有，但 **`is_xuancai` / `is_colorful` 在宠物对象上恒不存在**
  //   （引擎只在 handbooks 那条链路算 `is_xuancai`）→ 拿它当基准会得到 0，别被骗。
  //
  // ⚠ 底层的 `mutation_type` 是位标志：bit0 = 异色、bit3 = 炫彩。
  //   9 = 1001₂ 两位都置 → 两者兼具，**这不是 bug**。3 也是「两者兼有」（样本里还没出现）。
  //   位与本身是对的（引擎也用 `!!(1 & m)` / `!!(8 & m)`）；当年那次「位运算出错」，
  //   错的是**只算异色时却用 `m & 8` 去判炫彩**，把 9 号误判了 —— 属性分开算就没问题。
  var MUT_NORMAL = 0, MUT_YISE = 1, MUT_XUANCAI = 8, MUT_YISE2 = 9, MUT_SPECIAL = 32;

  /** 异色：优先引擎算好的 `isShiny`；缺了就按 bit0 / 枚举值 / 名字兜底 */
  function isPetShiny(pet) {
    if (!pet) return false;
    if (pet.isShiny === true || pet.is_shiny === true) return true;
    var m = mutationTypeOf(pet);
    if (Number.isFinite(m) && m !== MUT_NORMAL && (m & MUT_YISE)) return true;
    if (m === MUT_YISE || m === MUT_YISE2 || m === 3) return true;
    return /异色/.test(petNameText(pet));
  }

  /**
   * 炫彩：优先引擎算好的 `isColorful`；缺了就按 bit3 / 枚举值 / 名字兜底。
   * ⚠⚠ **不要写成「异色之外的炫彩」** —— 9 号同时命中两个函数是**正确的**。
   * ⚠ 宠物自身没有「炫彩配色」数据（色卡全在 handbooks 里）；这里判的是
   *   **宠物条目上的炫彩标记**，与「该精灵存在炫彩色卡」是两件事。
   */
  function isPetXuancai(pet) {
    if (!pet) return false;
    if (pet.isColorful === true || pet.is_colorful === true ||
        pet.is_xuancai === true || pet.isXuancai === true ||
        pet.is_radiant === true || pet.isRadiant === true || pet.colorful === true) return true;
    var m = mutationTypeOf(pet);
    if (Number.isFinite(m) && m !== MUT_NORMAL && (m & MUT_XUANCAI)) return true;
    if (m === 2 || m === MUT_XUANCAI || m === 10 || m === 3) return true;
    return /炫彩/.test(petNameText(pet));
  }

  /** 名字文本（异色/炫彩的文字兜底都看它，两处口径必须一致）*/
  function petNameText(pet) {
    return String((pet && (pet.name || pet.species_name)) || "");
  }

  /** 取 mutation_type（兼容 mutationType 老字段名）*/
  function mutationTypeOf(pet) {
    if (!pet) return NaN;
    var raw = pet.mutation_type != null ? pet.mutation_type : pet.mutationType;
    var m = Number(raw);
    return Number.isFinite(m) ? m : NaN;
  }

  /** 特殊形态（赛季 / 海神球等）：既非异色也非炫彩，但也不是普通形态 */
  function isPetSpecialForm(pet) {
    return mutationTypeOf(pet) === MUT_SPECIAL;
  }
  /**
   * 图片 URL 是否处于「失败冷却期」。
   *
   * ⚠ 这里刻意用**冷却**而不是永久拉黑：官方 CDN 本身很稳，失败几乎都是
   *   一次并发太多导致的瞬时抖动（实测同一批 317 张图，重跑三次失败数是
   *   0 / 55 / 53）。永久拉黑会把「抖一下」放大成「这个图标永远不出来」。
   *   冷却期内不重复请求（避免失败图狂打 CDN），冷却期一过允许再试。
   */
  var IMG_RETRY_COOLDOWN_MS = 30000;
  function isImgCoolingDown(url) {
    if (!url) return false;
    var t = state.failedImgUrls[url];
    if (!t) return false;
    if (Date.now() - t >= IMG_RETRY_COOLDOWN_MS) { delete state.failedImgUrls[url]; return false; }
    return true;
  }
  function markImgFailed(url) {
    if (url) state.failedImgUrls[url] = Date.now();
  }
  function petIconUrl(pet) {
    if (!pet) return "./static/logo.png";
    var shiny = isPetShiny(pet);
    var raw = pet.base_id || pet.base_conf_id || pet.conf_id;
    var id = Number(raw || 0);
    if (id >= 1e5) id = Math.floor(id / 1e3);
    var shinyUrl = id > 0 ? "https://game.gtimg.cn/images/rocom/rocodata/jingling/" + id + "/icon_yise.png" : "";
    var normalUrl = id > 0 ? "https://game.gtimg.cn/images/rocom/rocodata/jingling/" + id + "/icon.png" : (pet.icon_url || "./static/logo.png");
    if (shiny && shinyUrl && !isImgCoolingDown(shinyUrl)) return shinyUrl;
    if (!isImgCoolingDown(normalUrl)) return normalUrl;
    // 两张都在冷却期：退回另一张的 URL（下次渲染/重试仍有机会），实在没有才占位图
    return normalUrl !== "./static/logo.png" ? normalUrl : "./static/logo.png";
  }
  function petHeightText(pet) {
    if (!pet) return "—";
    if (pet.height_m != null) return pet.height_m + "m";
    if (pet.heightCm != null && pet.heightCm > 0) return (pet.heightCm / 100).toFixed(4) + "m";
    return pet.height ? String(pet.height) : "—";
  }
  function petWeightText(pet) {
    if (!pet) return "—";
    if (pet.weight_kg != null) return pet.weight_kg + "kg";
    if (pet.weightGrams != null && pet.weightGrams > 0) return (pet.weightGrams / 1e3).toFixed(4) + "kg";
    return pet.weight ? String(pet.weight) : "—";
  }
  function parseNumValue(v) {
    if (v == null || String(v).trim() === "") return null;
    var n = Number(String(v).trim());
    return Number.isFinite(n) ? n : null;
  }
  function matchesNumFilter(v, filter, tolerance) {
    tolerance = tolerance || 0;
    if (v == null || !filter) return false;
    switch (filter.op) {
      case "gt": return v > filter.value;
      case "ge": return v >= filter.value;
      case "lt": return v < filter.value;
      case "le": return v <= filter.value;
      default: return Math.abs(v - filter.value) <= tolerance;
    }
  }
  function petSpeciesId(pet) {
    var raw = pet.base_conf_id != null ? pet.base_conf_id : pet.base_id != null ? pet.base_id : pet.conf_id != null ? pet.conf_id : pet.baseId != null ? pet.baseId : pet.speciesPetId;
    if (raw == null) return null;
    var id = Number(raw);
    if (!Number.isNaN(id) && id > 0) { if (id >= 1e5) id = Math.floor(id / 1e3); return id; }
    return null;
  }
  /**
   * 身高 / 体重百分比。
   *
   * ⚠ 必须优先用 `R.sizeInfoOf()` 按**修正后**的配置重算 —— 引擎在解析时就用它自己
   *   那份配置把 height_percent / weight_percent 写死在 pet 上了，而 data-patch 修的
   *   正是那份配置（引擎快照里不少 sid 共用同一个填充区间，算出来恒为 0%）。
   *   优先读旧字段会让补丁完全白费；旧字段只作为最后兜底。
   */
  function petHeightPercentValue(pet) {
    if (!pet) return null;
    var info = R.sizeInfoOf ? R.sizeInfoOf(pet) : null;
    if (info && info.heightPercent != null) {
      return Number(Number(info.heightPercent).toFixed(1));
    }
    var pct = pet.height_percent != null ? pet.height_percent : pet.heightPercent;
    return (pct != null && Number.isFinite(Number(pct))) ? Number(pct) : null;
  }
  function petWeightPercentValue(pet) {
    if (!pet) return null;
    var info = R.sizeInfoOf ? R.sizeInfoOf(pet) : null;
    if (info && info.weightPercent != null) {
      return Number(Number(info.weightPercent).toFixed(1));
    }
    var pct = pet.weight_percent != null ? pet.weight_percent : pet.weightPercent;
    return (pct != null && Number.isFinite(Number(pct))) ? Number(pct) : null;
  }
  /**
   * 体型奖牌（大块头 / 小不点）—— 直接委托给 data-patch 里那套「按修正后的配置重算」。
   * ⚠ 只有在完全算不出区间时才退回引擎写好的旧字段，否则「重算结果是普通」会被旧的
   *    「小不点」重新覆盖回来（智辉章脑就是这个坑）。
   */
  function petSizeMedalValue(pet) {
    return (pet && R.sizeMedalOf) ? R.sizeMedalOf(pet) : "";
  }
  function petVoiceDbValue(pet) {
    if (!pet) return null;
    var v = pet.voiceDb !== undefined ? pet.voiceDb : pet.voice;
    if (v == null || v === "") return null;
    var n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function attrName(t) {
    return { hp: "生命", attack: "物攻", special_attack: "魔攻", defense: "物防", special_defense: "魔防", speed: "速度" }[t] || "";
  }
  function equippedSkills(pet) {
    if (!pet || !pet.skill || !Array.isArray(pet.skill.skill_data)) return [];
    return pet.skill.skill_data.filter(function (s) {
      return s && s.is_equipped && (s.type === undefined || s.type === null || Number(s.type) === 1) && SkillNames[String(s.id)];
    }).sort(function (a, b) { return (Number(a.pos) || 0) - (Number(b.pos) || 0); });
  }
  function acquisitionText(pet) {
    if (!pet) return "—";
    var parts = [];
    if (pet.acquisitionType) parts.push(pet.acquisitionType);
    if (pet.acquisitionBallName) parts.push(pet.acquisitionBallName);
    if (pet.acquisitionLevel) parts.push("Lv." + pet.acquisitionLevel);
    if (pet.acquisitionLocationName) parts.push(pet.acquisitionLocationName);
    return parts.length ? parts.join(" · ") : "—";
  }
  function skillName(id) { return SkillNames[String(id)] || ""; }

  function petMatchesFilters(pet) {
    if (!pet) return false;
    var kw = String(state.boxSearch || "").trim().toLowerCase();
    if (kw && String(petDisplayName(pet) || "").toLowerCase().indexOf(kw) < 0) return false;
    var brands = state.brandFilter || [];
    if (brands.length > 0) {
      var medals = petBrandMedals(pet);
      var bodyF = brands.filter(function (b) { return b === "大块头" || b === "小不点"; });
      var voiceF = brands.filter(function (b) { return b === "婉转声" || b === "粗嗓门"; });
      if (bodyF.length > 0 && bodyF.indexOf(medals.body) < 0) return false;
      if (voiceF.length > 0 && voiceF.indexOf(medals.voice) < 0) return false;
    }
    // 异色 / 炫彩筛选（**各自独立多选**）：两个空数组 = 不过滤；
    // ⚠ 异色与炫彩不是互斥属性，一只精灵可以同时是两者（如「异色+炫彩」），
    //   所以必须是两个独立开关、不能塞进一个单选字段（曾因此把异色精灵的炫彩挡掉）。
    var mutF = state.mutationFilter || [];
    if (mutF.length > 0) {
      var mHit = (mutF.indexOf("异色") >= 0 && isPetShiny(pet)) ||
                 (mutF.indexOf("炫彩") >= 0 && isPetXuancai(pet));
      if (!mHit) return false;
    }
    // 蛋组筛选：选中的蛋组里**任意一个**命中即保留（多选之间是「或」）
    var eggF = state.eggGroupFilter || [];
    if (eggF.length > 0) {
      var eg = petEggGroups(pet);
      var hit = false;
      for (var gi = 0; gi < eggF.length; gi++) {
        if (eg.indexOf(eggF[gi]) >= 0) { hit = true; break; }
      }
      if (!hit) return false;
    }
    var h = parseNumValue(state.boxHeight.value);
    if (h !== null) {
      var hp = petHeightPercentValue(pet);
      if (hp === null || !matchesNumFilter(hp, { op: state.boxHeight.op, value: h }, 0.05)) return false;
    }
    var w = parseNumValue(state.boxWeight.value);
    if (w !== null) {
      var wp = petWeightPercentValue(pet);
      if (wp === null || !matchesNumFilter(wp, { op: state.boxWeight.op, value: w }, 0.05)) return false;
    }
    var v = parseNumValue(state.boxVoice.value);
    if (v !== null) {
      var db = petVoiceDbValue(pet);
      if (db === null || !matchesNumFilter(db, { op: state.boxVoice.op, value: v }, 0.5)) return false;
    }
    return true;
  }

  // ================= 蛋仓 =================
  function eggDisplayName(egg) {
    if (!egg) return "神奇的蛋";
    // 走一层 R.eggDisplayNameOf：异色形态在配置表里缺条目时，它会在前面补「异色」。
    // 抓包解析与导入导出文件两条路都显示在这里，所以兜底放这一层最省事。
    var name = String(R.eggDisplayNameOf ? R.eggDisplayNameOf(egg) : (egg.name || "")).trim();
    return name && name !== "神秘蛋" ? name : "神奇的蛋";
  }
  function eggSourceName(t) {
    return { nest: "培育", activity: "活动", boss: "首领", trade: "交易", random: "随机", normal: "常规", special: "特殊" }[t] || t || "";
  }
  function eggSizeLabel(egg) {
    if (!egg) return "";
    var cfg = PetsConfig[String(egg.petConfId)];
    if (!cfg) return "";
    var cm = egg.heightCm != null && Number.isFinite(Number(egg.heightCm)) ? Number(egg.heightCm) :
      (egg.heightM != null && Number.isFinite(Number(egg.heightM)) ? Number(egg.heightM) * 100 : null);
    var g = egg.weightG != null && Number.isFinite(Number(egg.weightG)) ? Number(egg.weightG) :
      (egg.weightKg != null && Number.isFinite(Number(egg.weightKg)) ? Number(egg.weightKg) * 1e3 : null);
    if (cm == null || g == null) return "";
    var hR = Number(cfg.heightHigh) - Number(cfg.heightLow);
    var wR = Number(cfg.weightHigh) - Number(cfg.weightLow);
    if (!(hR > 0 && wR > 0)) return "";
    var hPct = (cm - Number(cfg.heightLow)) / hR * 100;
    var wPct = (g - Number(cfg.weightLow)) / wR * 100;
    return hPct >= 98 && wPct >= 98 ? "大块头" : (hPct <= 2 && wPct <= 2 ? "小不点" : "");
  }
  // ---------------- 蛋图地址 ----------------
  //
  // 主来源是官方 CDN，与头像同一套目录：`jingling/<id>/egg.png`
  //（`<id>` = petConfId ÷ 1000，与 `icon.png` 的算法完全一致）。
  // 凡是有 id 的精灵都有蛋图，新精灵不用手工补。
  //
  // 【要换某只精灵的蛋图 / 加本地图，改哪里】
  //   · 改单只精灵的蛋图 → web/data/egg-icons.js 的 R.EGG_ICON_ADD（本地优先）
  //   ⚠ 本地 `static/eggs/` 现在只留占位图，其余全靠 CDN；断网时全部退成占位图。
  //
  // 取值顺序（逐级回退，失败的 URL 记进 state.failedEggUrls 不再重试）：
  //   ① 手工表 R.EGG_ICON_ADD 显式登记的名字 —— 本地优先（用途正是「修正官方错图」）
  //   ② **异色蛋**才有：官方异色蛋图 `egg_yise.png` → 退异色头像 `icon_yise.png`
  //   ③ 普通蛋图 `egg.png`（官方 CDN）
  //   ④ 引擎自带 EggIconMap（现只剩占位图，一般用不到）
  //   ⑤ 通用占位图 DefaultEggIcon
  var EGG_CDN_BASE = "https://game.gtimg.cn/images/rocom/rocodata/jingling/";
  function eggCdnId(raw) {
    var id = Number(raw || 0);
    if (!Number.isFinite(id) || id <= 0) return 0;
    return id >= 1e5 ? Math.floor(id / 1e3) : id;
  }
  function eggCdnUrl(raw) {
    var id = eggCdnId(raw);
    return id > 0 ? EGG_CDN_BASE + id + "/egg.png" : "";
  }
  /** 异色蛋图（官方专为异色形态放的那张）。<id> 与 egg.png 同一套算法。 */
  function eggYiseCdnUrl(raw) {
    var id = eggCdnId(raw);
    return id > 0 ? EGG_CDN_BASE + id + "/egg_yise.png" : "";
  }
  function eggManualFile(name) {
    var manual = R.EGG_ICON_ADD || {};
    var bare = String(name || "").replace(/的蛋$/, "");
    return manual[name] || manual[name + "的蛋"] || manual[bare] || "";
  }
  function eggLocalFile(name) {
    var bare = String(name || "").replace(/的蛋$/, "");
    return EggIconMap[name] || EggIconMap[name + "的蛋"] || EggIconMap[bare] || "";
  }
  function eggPlaceholderUrl() { return "./static/eggs/" + DefaultEggIcon; }
  function eggUrlChain(egg) {
    var name = eggDisplayName(egg);
    var chain = [];
    var manual = eggManualFile(name);
    if (manual) chain.push("./static/eggs/" + manual);
    // 异色蛋有**官方专属蛋图** `egg_yise.png`（与 egg.png 同一套 id），优先用它；
    // 该精灵只有异色头像、没放异色蛋图时，退一步用头像顶替（总比看不出区别强）。
    if (egg && isYiseEggLoose(egg)) {
      var rawId = egg.petConfId || egg.petId || egg.conf_id || egg.base_id;
      var yiseEgg = eggYiseCdnUrl(rawId);
      if (yiseEgg) chain.push(yiseEgg);
      var yiseIcon = R.yiseIconUrl ? R.yiseIconUrl(rawId) : "";
      if (yiseIcon) chain.push(yiseIcon);
    }
    var cdn = eggCdnUrl(egg && (egg.petConfId || egg.petId || egg.conf_id || egg.base_id));
    if (cdn) chain.push(cdn);
    var local = eggLocalFile(name);
    if (local) chain.push("./static/eggs/" + local);
    chain.push(eggPlaceholderUrl());
    return chain;
  }
  function eggIconUrl(egg) {
    var chain = eggUrlChain(egg);
    for (var i = 0; i < chain.length; i++) {
      if (!state.failedEggUrls[chain[i]]) return chain[i];
    }
    return chain[chain.length - 1];
  }
  /**
   * 判「这颗蛋是不是异色蛋」的宽松版 —— 供蛋图回退链用。
   * `R.isYiseEgg` 需要 `itemConfId`（判特殊蛋区间），而 onerror 回调里重建的蛋对象
   * 只有 petConfId + name，拿不到它；这里用「后缀不为 001 + base 在 YISE_SPRITES 里」顶上，
   * 结论一致（那个区间本来就只用来过滤「这是不是特殊蛋」，而蛋卡片上的蛋都是）。
   */
  function isYiseEggLoose(egg) {
    if (!egg) return false;
    if (R.isYiseEgg && R.isYiseEgg(egg)) return true;
    var pet = Number(egg.petConfId || egg.petId || egg.conf_id || egg.base_id);
    if (!isFinite(pet) || pet <= 0) return false;
    var base = Math.floor(pet / 1000);
    if (pet - base * 1000 === 1) return false;
    return !!(R.YISE_SPRITES || {})[String(base)];
  }

  // ================= 渲染 =================
  //
  // 页面被拆成互不干扰的三块，避免「搜一个字就整页重建」：
  //   · 外壳 shellHtml() —— 导航栏 / 角色条 / tab 栏。只在首次加载和切 tab 时重建；
  //   · tab 内容 #tab-host —— 各 tab 自己的列表。检索、筛选、展开、打开详情都只重建这一块；
  //   · 弹窗 #modal-host —— 精灵详情。
  //
  // ⚠ 为什么不能图省事整页重建：滚动发生在 .main-scroll（flex:1; overflow-y:auto）上，
  //   一旦把整个 #app 的 innerHTML 换一遍，这个容器就被销毁重建、scrollTop 归零 ——
  //   表现就是「搜索 / 点详情 / 展开课题后自动跳回顶端」。
  //   只要 .main-scroll 不被销毁，滚动位置自然就保住了。
  function shellHtml() {
    return renderNav() +
      '<div class="main-scroll"><div class="scroll-inner">' +
      renderPlayerStrip() + renderTabsBar() + '<div id="tab-host"></div>' +
      '</div></div>' +
      '<div id="modal-host"></div>';
  }

  /** 重建 tab 内容区（滚动容器不受影响，所以滚动位置天然保留） */
  function paintTab() {
    var host = appEl.querySelector("#tab-host");
    if (host) host.innerHTML = renderTabContent();
  }

  /** 重建弹窗层 */
  function paintModals() {
    var host = appEl.querySelector("#modal-host");
    if (host) host.innerHTML = renderModals();
  }

  /** 整页重建。只有首次加载和切 tab 需要；opts.resetScroll 时把列表拉回顶端。 */
  function render(opts) {
    var keepTop = 0;
    var prev = appEl.querySelector(".main-scroll");
    if (prev) keepTop = prev.scrollTop;

    appEl.innerHTML = shellHtml();
    paintTab();
    paintModals();
    mountMenu();      // 导航栏被重建了 → 右上角菜单要跟着重挂（见 mountMenu）

    var sc = appEl.querySelector(".main-scroll");
    if (!sc) return;
    if (opts && opts.resetScroll) {
      sc.scrollTop = 0;
    } else if (keepTop > 0) {
      // 内容高度可能比上次矮，先设一次、布局稳定后再补一次，避免被浏览器钳制住
      sc.scrollTop = keepTop;
      if (sc.scrollTop < keepTop) {
        requestAnimationFrame(function () { sc.scrollTop = keepTop; });
      }
    }
  }

  // 导航栏：左侧「返回」绝对定位（top:50% 居中），右侧是右上角菜单（.nav-right）。
  // 「重载 / 清空」这些原来并排挂在右边的按钮，现在都收进菜单里了 —— 两个页面同一套入口。
  // 按钮的高度、留白统一交给 css/style.css 的 .nav-bar / .btn-back / .app-menu-btn 控制，
  // 这里不要再写行内 padding（行内样式会盖掉样式表，导致两处尺寸打架）。
  function renderNav() {
    return '<div class="nav-bar relative">' +
      '<div class="btn-back flex items-center justify-center" data-action="go-back"><span class="back-arrow">‹</span><span class="back-text">返回</span></div>' +
      '<div class="flex justify-center w-100%"><span class="nav-title">详细数据</span></div>' +
      '<div class="nav-right flex items-center" id="navRight"></div>' +
      "</div>";
  }

  /**
   * 把右上角菜单挂进导航栏（js/app-menu.js）。
   * ⚠ 每次 render() 都会重建导航栏 → 必须跟着重挂一次（app-menu.js 里会先收掉旧面板）。
   * ⚠ 菜单项传的是**函数**：面板打开那一刻才算，草系模式开没开这类状态才是最新的。
   */
  function mountMenu() {
    var host = appEl.querySelector("#navRight");
    var M = window.RocoAppMenu;
    if (!host || !M) return;
    M.mount(host, function () {
      return [
        { label: "数据", items: [
          { icon: "reload", text: "重载", title: "挑一个之前保存的 JSON 文件恢复数据", run: openReloadPicker },
          { icon: "broom", text: "清空", title: "清空浏览器里保存的全部数据并刷新页面",
            danger: true, run: confirmClearAll },
        ] },
        { label: "帮助", items: [
          { icon: "clock", text: "更新记录", title: "看看每次更新都带来了什么", run: M.openChangelog },
          { icon: "help", text: "功能介绍", title: "打开在线功能说明（必看）", href: "https://roco.lua.hk/about.html" },
          { icon: "down", text: "下载安装包", title: "安卓端 / 电脑端 cap-bridge 下载地址", href: "https://roco.lua.hk/download/" },
        ] },
      ];
    });
  }
  // ------------------------------------------------------------------------
  // 状态栏报数：精灵 / 盒子 / 蛋仓 / 咕噜球 / 果实 / 装扮 / 课题 / 草系徽章
  //
  // 覆盖引擎的 R.prettyJson：引擎那版只读 stats.pet_count 之类字段，
  // 遇到没有 stats 的存档就会显示「精灵:0｜盒子:0｜…(未收到)」这种假象。
  //
  // ⚠⚠ 判据要按「这份文件里到底哪一份数据是真的」分三档，**不能只看顶层字段名**：
  //   ① 紧凑导出（`category: "combined"`，数据在 `full` 里）：`full.pets` 是**列式压缩**
  //      过的对象（**不是数组**），所以 `Array.isArray(d.full.pets)` 为假 →
  //      会掉进 ② 的 `counts` 分支，而那一支里 `boxes` 是硬编码 0
  //      → 状态栏**永远显示「盒子:0」**（用户报的「重载加载 json 时状态栏盒子显示 0」）。
  //      现在用 `R.combinedToRaw()` 解回来 —— 与页面渲染用的是**同一份数据**，天然一致。
  //   ② 老版合并导出（只有 `counts` / `collections`，没有 `full`）：按导出时算好的 counts。
  //   ③ 原始导出 / 别的工具导的：数顶层数组。
  // ⚠ 解 `full` 有点贵（几百只精灵）→ 用「文本 → 结果」的记忆化，同一份文本只解一次
  //   （一次载入内 state.exportJson 是稳定的）；不然每次重绘都白解一遍。
  // ⚠ 草系徽章那段**不能进缓存**：文本没变它也会涨（已遇见是抓包过程中慢慢攒出来的）。
  var prettyCache = { text: null, out: "" };
  function statusBaseOf(jsonString) {
    if (prettyCache.text === jsonString) return prettyCache.out;
    var out = computeStatusBase(jsonString);
    prettyCache = { text: jsonString, out: out };
    return out;
  }
  function computeStatusBase(jsonString) {
    try {
      var d = JSON.parse(jsonString);
      var pets, boxes, eggs, gulu, fruits, fashions, topics;
      // ① 本工具导出的紧凑文件（新旧都算：新版 `full` 列式压缩、老版 `collections`）
      //    → 交给 combinedToRaw 解回原始模型，与页面渲染用的是**同一份数据**
      var combinedLike = !!(d && (d.full || d.collections || d.counts));
      if (combinedLike && typeof R.combinedToRaw === "function") {
        var raw = null;
        try { raw = R.combinedToRaw(d); } catch (e2) { console.error("[result-ui] 状态栏解导出文件失败", e2); }
        if (raw && Array.isArray(raw.pets)) {
          pets = raw.pets.length;
          boxes = (raw.boxes || []).length;
          eggs = (raw.eggs || []).length;
          gulu = (raw.gulu_inventory && Array.isArray(raw.gulu_inventory.balls)) ? raw.gulu_inventory.balls.length : 0;
          fruits = (raw.fruits || []).length;
          fashions = (raw.fashions || []).length;
          topics = (raw.topics && typeof raw.topics === "object") ? Object.keys(raw.topics).length : 0;
          return joinCounts(pets, boxes, eggs, gulu, fruits, fashions, topics);
        }
      }
      if (d.full && Array.isArray(d.full.pets)) {
        // 内嵌完整数据（旧版紧凑导出是明文数组）→ 直接用原始数据统计
        var fu = d.full;
        pets = fu.pets.length;
        boxes = (fu.boxes || []).length;
        eggs = (fu.eggs || []).length;
        gulu = (fu.gulu_inventory && Array.isArray(fu.gulu_inventory.balls)) ? fu.gulu_inventory.balls.length : 0;
        fruits = (fu.fruits || []).length;
        fashions = (fu.fashions || []).length;
        topics = (fu.topics && typeof fu.topics === "object") ? Object.keys(fu.topics).length : 0;
      } else if ((d.counts && typeof d.counts === "object") || (d.collections && typeof d.collections === "object")) {
        // ② 兜底（combinedToRaw 抛异常才会走到）：只能用导出时算好的 `counts`。
        //    ⚠ `counts.boxes` 是 collectBoxes() 的条数（那个字段在导出侧的含义就是「精灵」），
        //      不是「几个盒子」—— 所以这里**不给「盒子」编个数**（原来硬编码 0 也是这个原因）。
        var c = d.collections || {}, ct = d.counts || {};
        pets = (ct.boxes != null ? ct.boxes : (Array.isArray(c.boxes) ? c.boxes.length : 0));
        boxes = 0; // 这个格式里没有「盒子分组」信息，别拿精灵数冒充
        eggs = (ct.eggs != null ? ct.eggs : (Array.isArray(c.eggs) ? c.eggs.length : 0));
        gulu = (ct.gulu != null ? ct.gulu : (Array.isArray(c.gulu) ? c.gulu.length : 0));
        fruits = (ct.fruits != null ? ct.fruits : (Array.isArray(c.fruits) ? c.fruits.length : 0));
        fashions = (ct.fashions && ct.fashions.parts != null ? ct.fashions.parts : (c.fashions && Array.isArray(c.fashions.parts) ? c.fashions.parts.length : 0));
        topics = (ct.topics != null ? ct.topics : (Array.isArray(c.topics) ? c.topics.length : 0));
      } else {
        // ③ 原始格式
        pets = (Array.isArray(d.pets) ? d.pets.length : 0) || (d.stats && d.stats.pet_count) || 0;
        boxes = (Array.isArray(d.boxes) ? d.boxes.length : 0) || (d.stats && d.stats.box_count) || 0;
        eggs = (Array.isArray(d.eggs) ? d.eggs.length : 0) || (d.stats && d.stats.egg_count) || 0;
        gulu = (d.gulu_inventory && Array.isArray(d.gulu_inventory.balls) ? d.gulu_inventory.balls.length : 0)
          || (d.stats && d.stats.gulu_ball_count) || 0;
        fruits = (Array.isArray(d.fruits) ? d.fruits.length : 0) || (d.stats && d.stats.fruit_count) || 0;
        fashions = (Array.isArray(d.fashions) ? d.fashions.length : 0) || (d.stats && d.stats.fashion_count) || 0;
        topics = (d.topics && typeof d.topics === "object" ? Object.keys(d.topics).length : 0) || (d.stats && d.stats.topic_count) || 0;
      }
      return joinCounts(pets, boxes, eggs, gulu, fruits, fashions, topics);
    } catch (e) {
      return "数据未加载";
    }
  }
  function joinCounts(pets, boxes, eggs, gulu, fruits, fashions, topics) {
    var t = "精灵:" + pets + "｜盒子:" + boxes + "｜蛋仓:" + eggs + "｜咕噜球:" + gulu +
      "｜果实:" + fruits + "｜装扮:" + fashions + "｜课题:" + topics;
    return (pets > 0 || eggs > 0) ? t : t + "(数据为空)";
  }
  // 状态栏 = 上面那串 + 「草系徽章:已遇见/需要」（三个地区之和；没有草系数据就不加这一段）
  R.prettyJson = function prettyJsonSafe(jsonString) {
    var out = statusBaseOf(jsonString);
    var g = grassSeenTotals();
    if (g.total > 0) out += "｜草系徽章:" + g.seen + "/" + g.total;
    return out;
  };

  function renderPlayerStrip() {
    if (!state.player) return "";
    var statusText = R.prettyJson(state.exportJson || "{}");
    return '<div class="player-strip"><span class="eyebrow">当前角色</span>' +
      '<span class="player-name">' + esc(state.player.name || "—") + '</span>' +
      '<span class="player-meta">游戏ID ' + esc(state.player.game_id) + '</span>' +
      '<span class="nav-status">' + esc(statusText) + '</span></div>';
  }
  function renderTabsBar() {
    var tabs = [
      ["boxes", "精灵盒子", state.pets.length],
      ["eggs", "蛋仓", state.eggs.length],
      ["handbooks", "炫彩色卡", xuancaiCardCount()],
      ["gulu", "咕噜球", guluBalls().length],
      ["fruits", "果实", state.fruits.length],
      ["fashions", "装扮", state.fashions.length],
      ["topics", "课题", topicCount()],
      ["grass", "草系徽章", grassSeenTotals().seen]
    ];
    var html = '<div class="tabs-bar flex">';
    tabs.forEach(function (t) {
      // 名字与数量拆成两个 span：手机上才能把数量压到 9px、腾出宽度让 7 个 tab 一行排开
      html += '<div class="tab-item' + (state.currentTab === t[0] ? " active" : "") +
        '" data-action="switch-tab" data-tab="' + t[0] + '">' +
        '<span class="tab-label">' + t[1] + '</span>' +
        '<span class="tab-count">' + t[2] + "</span></div>";
    });
    return html + "</div>";
  }

  function renderTabContent() {
    switch (state.currentTab) {
      case "boxes": return renderBoxes();
      case "eggs": return renderEggs();
      case "handbooks": return renderXuancai();
      case "gulu": return renderGulu();
      case "fruits": return renderFruits();
      case "fashions": return renderFashions();
      case "topics": return renderTopics();
      case "grass": return renderGrass();
      default: return "";
    }
  }

  // ================================================================
  // 草系徽章 · 精灵足迹
  // 上半：草系徽章模式下实时显示「服务器这次刷出了哪些精灵」+ 标出还没遇见的
  // 下半：三个冒险日志页（100/101/102）的已遇见精灵（图标 + 名字）
  // ================================================================
  function grassIconUrl(baseId) {
    var n = Number(baseId || 0);
    // ⚠ 官方 CDN 只有 3xxx/5xxx 有图；BOSS（8101~8122）等专用编号会 404 → onerror 兜底成 logo.png。
    //   先查 R.GRASS_TRIAL.iconIds（生成端按「同名合法 id」固化的别名表）拿到能出图的 id。
    var aliases = R.GRASS_TRIAL && R.GRASS_TRIAL.iconIds;
    if (aliases && aliases[n]) n = aliases[n];
    if (n >= 1e5) n = Math.floor(n / 1e3);
    return n > 0 ? "https://game.gtimg.cn/images/rocom/rocodata/jingling/" + n + "/icon.png" : "./static/logo.png";
  }
  /**
   * 草系徽章：三个地区的「已遇见 / 需要遇见」之和。
   *
   * 状态栏（`草系徽章:123/456`）与页签徽标（只显示已遇见数）**共用这一份口径**，
   * 别各算一份 —— 两处对不上用户会当成 bug。
   *
   * ⚠ 以前页签显示的是 `st.newCount`（本轮**服务器下发里还没遇见过**的数量）。
   *   那个数只在「模式开着 + 刚刷出怪」时才有意义，平时显示成 2 之类的小数字，
   *   用户完全看不懂（原话：「分类导航栏的草系徽章现在显示 2 不知道什么意思」）。
   *   现在统一成「已遇见数量的和」，与状态栏一致。
   */
  /**
   * 三地区「已遇见 / 需要遇见」合计。
   * ⚠ 口径在草系模块里（`GT.seenTotals`），**别在这儿自己数 `r.count`**：
   *   `r.count` 只是冒险日志下发的旧值，服务器**不在击败那一刻**重推日志 ——
   *   刚打赢的那只不在里面，数字会半天不动。模块那边的口径并上了「本地已击败」，
   *   打完一场立刻 +1（悬浮窗副标题用的也是同一份，两边不会打架）。
   */
  function grassSeenTotals() {
    var GT = R.grassTrial;
    if (!GT || typeof GT.getState !== "function") return { seen: 0, total: 0 };
    if (typeof GT.seenTotals === "function") return GT.seenTotals();
    var st = GT.getState() || {};                      // 老版本兜底
    var seen = 0, total = 0;
    (st.regions || []).forEach(function (r) {
      seen += Number(r && r.count) || 0;
      total += Number(r && r.total) || 0;
    });
    return { seen: seen, total: total };
  }
  /** 一张精灵小卡：图标 + 名字 */
  /**
   * 小卡右上角的角标。`b` = `{ kind: 'new'|'part'|'done', text, title }`（草系模块给的，
   * **一处口径**）—— 没角标时传 null，这里直接什么都不输出。
   */
  function grassBadgeEl(b) {
    if (!b || !b.kind || !b.text) return "";
    return '<span class="gt-badge gt-badge-' + b.kind + '"' +
      (b.title ? ' title="' + esc(b.title) + '"' : "") + ">" + esc(b.text) + "</span>";
  }
  function grassPetCell(baseId, extraClass, badgeHtml) {
    var name = grassPetName(baseId);
    // ⚠ 名字行是**单行省略**（卡片在手机上就 4.5rem 宽）—— 带形态的长名字会被截成
    //   「蹦蹦种子·彩…」，所以再挂一个 title 把全名兜住（PC 悬停能看全）。
    return '<div class="gt-cell' + (extraClass ? " " + extraClass : "") + '">' +
      '<div class="gt-thumb"><img class="gt-icon" loading="lazy" decoding="async" src="' + esc(grassIconUrl(baseId)) +
      '" data-icon-id="' + esc(String(baseId)) + '" alt="' + esc(name) +
      '" onerror="App.onXuancaiImgError(this)"></div>' +
      (badgeHtml || "") +
      '<div class="gt-name" title="' + esc(name) + '">' + esc(name) + "</div></div>";
  }
  function grassPetName(baseId) {
    // ⚠ 名字口径在草系模块里（`GT.labelOf`）—— 同名多形态的会带上形态名
    //   （「迷你乌·极昼」），别在这里自己拼 petNames（否则卡片和通知会一个带形态一个不带）。
    var GT = R.grassTrial;
    if (GT && typeof GT.labelOf === "function") return GT.labelOf(baseId);
    var n = R.GRASS_TRIAL && R.GRASS_TRIAL.petNames;
    return (n && n[baseId]) || ("精灵 " + baseId);
  }

  function renderGrass() {
    var GT = R.grassTrial;
    if (!GT) {
      return '<div class="list-container"><div class="empty-card flex flex-col items-center">' +
        '<div class="empty-icon">🌿</div><div class="empty-title">草系徽章模块未加载</div></div></div>';
    }
    var st = GT.getState();
    // ⚠⚠ 页面显示分两档，别混（用户明确要求过）：
    //   · **模式开着**（实时抓包）→ 已遇见 + 本次选项 + 本次已击败 + 服务器下发，全套。
    //   · **模式没开**（手动停止 / 自动停止 / 导入 pcap）→ **只显示「已遇见」**。
    //     已遇见是账号的静态档案（冒险日志下发），跟战斗无关；
    //     「服务器下发 / 本次选项 / 本次已击败」全是战斗过程数据，模式没开就不该出现。
    //   所以下面三个区块的判据仍然是 `st.active`，**不要**再放宽成「有数据就显示」。
    var hasGrassData = !!(st.hasLog || (st.spawned && st.spawned.length) ||
      (st.defeated && st.defeated.length) || (st.picks && st.picks.length));
    var html = '<div class="list-container">';

    // ---------- 模式条 ----------
    // ⚠「模式开着」和「真的在抓」是两件事：抓包可以从这一页停掉，模式还是开着。
    //   所以要分开显示，别让用户看到「持续抓包中」其实早就停了。
    var capturing = !!(R.captureSession && R.captureSession.isActive());
    var barLeft = !st.active
      ? (capturing ? "草系徽章模式未开启 · 正在抓包"
        : (hasGrassData ? "草系徽章模式未开启 · 仅显示已遇见（开启模式才看实时下发）"
          : "草系徽章模式未开启"))
      : (capturing ? "草系徽章模式 · 持续抓包中" : "草系徽章模式已开启 · 未在抓包");
    // 右侧按钮：模式相关的那几个只在模式开着时给；
    // 「停止抓包」只要**真的在抓包**就给 —— 模式中途被关掉、抓包还在跑时也得能停
    //（否则用户只能回首页停，正是那个「不好停止抓包」的老问题）。
    // ⚠ 「提示音 / 通知」是**两个独立的开关**（互不干扰也互不排斥，用户开哪个用哪个）；
    //   安卓端多一个「悬浮窗」开关、并且**不显示通知按钮** ——
    //   那边 App 在后台（前台是游戏），网页的 Notification 根本弹不出来（用户确认过），
    //   能起作用的只有：原生提示音 + 游戏内悬浮提示（见 android-bridge.js + Overlay.kt）。
    var isAndroid = !!window.RocoNative;
    var barRight = "";
    if (st.active) {
      barRight += '<span class="gt-btn" data-action="grass-clear">清空本轮</span>' +
        '<span class="gt-btn' + (GT.soundOn() ? " gt-btn-on" : "") +
        '" data-action="grass-sound" title="刷出没遇见过的精灵时播放提示音">' +
        (GT.soundOn() ? "🔊 提示音：开" : "🔈 开启提示音") + "</span>";
      if (isAndroid && typeof GT.overlayOn === "function") {
        barRight += '<span class="gt-btn' + (GT.overlayOn() ? " gt-btn-on" : "") +
          '" data-action="grass-overlay" title="游戏里在屏幕上方显示本次「3 选 1」的名字（没遇见过的是红色）">' +
          (GT.overlayOn() ? "悬浮窗：开" : "开启悬浮窗") + "</span>";
      } else {
        barRight += '<span class="gt-btn' + (GT.notifyOn() ? " gt-btn-on" : "") +
          '" data-action="grass-notify" title="刷出没遇见过的精灵时发浏览器通知">' +
          (GT.notifyOn() ? "🔔 通知：开" : "🔕 开启通知") + "</span>";
      }
    }
    if (capturing) {
      barRight += '<span class="gt-btn gt-btn-stop" data-action="grass-stop">⏹ 停止抓包并保存</span>';
    } else if (st.active) {
      barRight += '<span class="gt-btn gt-btn-dim">未在抓包</span>';
    } else {
      barRight += '<span class="gt-hint">回首页点「🌿 草系徽章模式」再开始获取</span>';
    }
    html += '<div class="gt-bar' + (st.active ? " gt-bar-on" : "") + '">' +
      '<div class="gt-bar-left"><span class="gt-dot"></span>' + barLeft + "</div>" +
      '<div class="gt-bar-right">' + barRight + "</div></div>";

    // ---------- 没有会话密钥就别让人干等 ----------
    // ⚠⚠ 密钥只在**登录握手帧**（kind 1002）里下发一次 —— 本页是**中途接上流**的，
    //   没有它时引擎会把每一帧都丢掉（`if ("4013" !== t2 || !e.aesKey) return`），
    //   表现是「一直在收字节、下发列表就是不动」。跨页复用的那份已经补过了（capture-session），
    //   所以这里还亮着 = 这一次抓包从头到尾都没拿到过密钥（多半是没在抓包期间重新登录）。
    if (capturing && st.active && R.captureSession && R.captureSession.hasSessionKey &&
        !R.captureSession.hasSessionKey()) {
      html += '<div class="gt-warn">⚠ 这次没抓到登录时的数据，所以实时内容刷不出来：' +
        '请回首页点「开始获取」后重新登录一次游戏（或退回选服界面再进）。</div>';
    }

    // ---------- 统计 ----------
    html += '<div class="gt-stats">';
    if (!st.hasLog || !st.regions.length) {
      html += '<div class="gt-stat"><span class="gt-stat-k">暂无数据</span>' +
        '<span class="gt-stat-v">打开游戏里的「冒险日志」就会下发你的数据</span></div>';
    } else {
      st.regions.forEach(function (r) {
        // ⚠ 用 `GT.seenOf`（= 日志 ∪ 本地已击败）而不是 `r.count`：
        //   否则刚打赢一只、服务器还没重推日志时，这里的数字比悬浮窗 / 状态栏少一只。
        var seen = (typeof GT.seenOf === "function") ? GT.seenOf(r) : (Number(r.count) || 0);
        var total = Number(r.total) || 0;
        html += '<div class="gt-stat"><span class="gt-stat-k">' + esc(r.name || ("日志页 " + r.logId)) + "</span>" +
          '<span class="gt-stat-v"><b>' + seen + "</b> / " + total + "</span>" +
          '<span class="gt-stat-bar"><i style="width:' +
          (total > 0 ? Math.min(100, (seen / total) * 100).toFixed(1) : 0) + '%"></i></span></div>';
      });
    }
    html += "</div>";

    // ---------- 本次选项（进关卡 / 点刷新时下发的这一组）----------
    // ⚠ 与下面的「服务器下发（历史累积）」不同：这里只显示**最近一次**下发的 N 个选项，
    //   刷新后整组替换 —— 这样用户点刷新时能立刻看出「换成了哪几只」。
    if (st.active && st.picks && st.picks.length) {
      html += '<div class="gt-section"><div class="gt-section-h">' +
        "<span>本次选项（" + st.picks.length + " 个）</span></div>" +
        '<div class="gt-grid">';
      st.picks.forEach(function (p) {
        if (p.kind === "event") {
          html += '<div class="gt-cell gt-cell-event"><div class="gt-thumb gt-thumb-ev">' +
            '<span class="gt-ev-mark">事件</span></div>' +
            '<div class="gt-name">' + esc(p.name) + "</div></div>";
          return;
        }
        var pi = GT.infoFor(p.id);
        html += grassPetCell(p.id, pi.isNew ? "gt-cell-new" : "", grassBadgeEl(pi.badge));
      });
      html += "</div></div>";
    }

    // ---------- 本次已击败（本地记录，击败即生效）----------
    // ⚠ 服务器**不在击败那一刻**重推冒险日志（实测往往到「退出活动」才更新一次清单），
    //   所以这里按「挑战结算帧」本地记下 —— 后面的关卡就不会再把它当「未遇见」提示。
    if (st.active && st.defeated && st.defeated.length) {
      html += '<div class="gt-section"><div class="gt-section-h">' +
        "<span>本次已击败（" + st.defeated.length + " 只，本地记录）</span></div>" +
        '<div class="gt-grid">';
      st.defeated.forEach(function (d) {
        var rn = "";
        st.regions.forEach(function (r) { if (r.logId === d.logId) rn = r.name; });
        // ⚠ 角标那块地方只放得下四五个字：地区名去掉「记忆中的」前缀，全名放 title。
        //   不去前缀的话「记忆中的索米亚草原」比卡片还宽（nowrap 之后会糊到旁边那格上）。
        var shortRn = String(rn || "已遇见").replace(/^记忆中的/, "");
        html += grassPetCell(d.id, "gt-cell-done",
          '<span class="gt-badge gt-badge-done" title="' + esc(rn || "已遇见") + '">' +
          esc(shortRn) + "</span>");
      });
      html += "</div></div>";
    }

    // ---------- 服务器下发（实时） ----------
    if (st.active) {
      html += '<div class="gt-section"><div class="gt-section-h">' +
        "<span>服务器下发（本次 " + st.spawned.length + " 项，" +
        '<b class="gt-new-n">' + st.newCount + "</b> 只未遇见)</span></div>";
      if (!st.spawned.length) {
        // ⚠ 空列表有两种含义，别都写成「正在抓包……」：停止抓包时我们**会清一次**下发列表
        //   （用户要求：那是「一轮」的过程数据）。没在抓了还写「正在抓包」会让人以为没停掉。
        var capNow = !!(R.captureSession && R.captureSession.isActive());
        html += '<div class="gt-empty">' + (capNow
          ? "正在抓包…… 服务器刷出精灵时会出现在这里"
          : "未在抓包 · 这里显示本轮服务器下发的精灵（停止抓包时会自动清一次）") + '</div>';
      } else {
        html += '<div class="gt-grid">';
        st.spawned.slice(0, 120).forEach(function (it) {
          // 非精灵选项（如「魔力之源」补给点）：显示成一条不带图的「事件」卡，不标「新」
          if (it.kind === "event") {
            html += '<div class="gt-cell gt-cell-event"><div class="gt-thumb gt-thumb-ev">' +
              '<span class="gt-ev-mark">事件</span></div>' +
              '<div class="gt-name">' + esc(it.name) + "</div></div>";
            return;
          }
          // ⚠ 角标文案由草系模块给（`GT.infoFor().badge` / spawned 项的 `.badge`）——
          //   本文件**不再自己拼**。原来这里写的是「差N区」，用户当成地名看不懂
          //   （「显示差1区差2区类似让用户有困扰」），口径已统一到 `GT.badgeFor`。
          html += grassPetCell(it.id, it.isNew ? "gt-cell-new" : "", grassBadgeEl(it.badge));
        });
        html += "</div>";
      }
      html += "</div>";
    }

    // ---------- 已遇见（按地区）----------
    // ⚠ 只有抓到冒险日志帧（hasLog）才渲染：这里的「已遇见清单 / 总数」是**个人存档数据**，
    //   每个人的都不一样，绝不能用解包基线冒充；没抓到就什么都不显示。
    if (st.hasLog) {
      st.regions.forEach(function (r) {
        var ids = Object.keys(r.encountered).map(Number).sort(function (a, b) { return a - b; });
        // ⚠ 本地已击败并进网格**只在模式开着**时做：那是为了消除「卡片写着已击败、
        //   下面的网格里却没有它」的矛盾，而那个矛盾只在模式开着的界面上会出现。
        //   模式没开时（停止 / 导入 pcap）用户要的是**纯已遇见清单**，
        //   别把战斗记录混进去（用户明确说过：没开模式就只显示已遇见）。
        var local = (st.active && typeof GT.localForRegion === "function") ? GT.localForRegion(r.logId) : [];
        html += '<div class="gt-section"><div class="gt-section-h"><span>已遇见 · ' + esc(r.name) +
          " (" + (ids.length + local.length) + ")</span></div>";
        html += '<div class="gt-grid">';
        ids.forEach(function (id) { html += grassPetCell(id); });
        local.forEach(function (d) {
          html += grassPetCell(d.id, "gt-cell-done", '<span class="gt-badge gt-badge-done">已击败</span>');
        });
        html += "</div></div>";
      });
    }

    if (!st.hasLog) {
      html += '<div class="gt-tip">还没有你的数据：在首页点「🌿 草系徽章模式」开始抓包，' +
        '并打开游戏里的「冒险日志」界面，服务器就会下发你的已遇见清单，实时显示在这里。</div>';
    }
    return html + "</div>";
  }

  function emptyCard(icon, title, actionHtml) {
    return '<div class="list-container"><div class="empty-card flex flex-col items-center">' +
      '<span class="empty-icon">' + icon + '</span><span class="empty-title">' + esc(title) + "</span>" +
      (actionHtml || '<button class="btn-empty-action" data-action="go-back">返回重新获取</button>') +
      "</div></div>";
  }

  function renderBoxes() {
    if (state.pets.length === 0) return emptyCard("📭", "暂未捕获到精灵数据");
    var html = '<div class="list-container">';
    // 筛选栏
    html += '<div class="pet-filter-bar">';
    html += '<div class="filter-search-row">' +
      '<input class="pet-search-input" data-input="boxSearch" placeholder="搜索精灵名字" value="' + esc(state.boxSearch) + '" />' +
      (hasBoxFilter() ? '<span class="filter-reset" data-action="reset-box-filter">重置</span>' : "") + "</div>";
    html += '<div class="filter-chips">';
    brandFilterOptions.forEach(function (opt) {
      var active = state.brandFilter.indexOf(opt.value) >= 0;
      html += '<span class="filter-chip ' + (opt.group === "body" ? "chip-body" : "chip-voice") + (active ? " active" : "") + '" data-action="toggle-brand" data-val="' + opt.value + '">' + opt.label + "</span>";
    });
    // 异色 / 炫彩：各一个 chip，**互相独立**（可以同时选中 —— 一只精灵可能既是异色
    // 又是炫彩；两个都选 = 命中任一即保留，与蛋组多选的「或」一致）。
    // 放在蛋组左边 —— 三者视觉上一组，用金（异色）/ 紫（炫彩）与体型的蓝、声音的粉分开。
    var mutArr = state.mutationFilter || [];
    [
      { val: "异色", cls: "chip-yise", count: state.pets.filter(isPetShiny).length },
      { val: "炫彩", cls: "chip-xuancai", count: state.pets.filter(isPetXuancai).length }
    ].forEach(function (opt) {
      html += '<span class="filter-chip ' + opt.cls + (mutArr.indexOf(opt.val) >= 0 ? " active" : "") +
        '" data-action="toggle-mutation" data-val="' + opt.val + '">' + opt.val +
        " (" + opt.count + ")</span>";
    });
    // 蛋组：只放一个「蛋组 N/2」按钮（N = 已选），点开才展开 15 个组 ——
    // 15 个 chip 常驻会把筛选栏撑成三行，太占地方。
    var eggSel = state.eggGroupFilter || [];
    html += '<span class="filter-chip chip-egg' + (state.eggPanelOpen ? " active" : "") +
      '" data-action="toggle-egg-panel">蛋组 ' + eggSel.length + "/" + EGG_GROUP_MAX + "</span>";
    html += "</div>";
    if (state.eggPanelOpen) {
      html += '<div class="egg-group-panel">';
      EGG_GROUPS.forEach(function (g) {
        var on = eggSel.indexOf(g.id) >= 0;
        html += '<span class="egg-chip' + (on ? " active" : "") + '" data-action="toggle-egg-group" data-val="' + g.id + '">' + esc(g.label) + "</span>";
      });
      html += '<span class="egg-group-tip">最多同时选 ' + EGG_GROUP_MAX + ' 个</span></div>';
    }
    // 数值筛选
    var fields = [["boxHeight", "身高", "%"], ["boxWeight", "体重", "%"], ["boxVoice", "声音", "dB"]];
    html += '<div class="filter-num-row">';
    fields.forEach(function (f) {
      var fv = state[f[0]];
      html += '<div class="num-field"><div class="num-head"><span class="num-label">' + f[1] + '</span><span class="op-group">';
      numOps.forEach(function (op) {
        html += '<span class="op-chip' + (fv.op === op.value ? " active" : "") + '" data-action="set-op" data-field="' + f[0] + '" data-op="' + op.value + '">' + op.label + "</span>";
      });
      html += '</span></div><div class="num-body"><input class="num-input" data-input="' + f[0] + '" placeholder="100" value="' + esc(fv.value) + '" /><span class="num-unit">' + f[2] + "</span></div></div>";
    });
    html += "</div>";
    html += '<div class="filter-num-hint">先点符号再输入数值，例如 ≥ 96</div>';
    if (filteredBagPets().length === 0 && filteredBoxes().length === 0) html += '<div class="filter-empty-hint"> 没有匹配的精灵 </div>';
    html += "</div>";
    // 列表
    html += '<div class="boxes-grid">';
    if (filteredBagPets().length > 0) {
      html += '<div class="box-card"><div class="box-header"><span class="box-name">背包精灵</span><span class="box-count">' + filteredBagPets().length + '</span></div><div class="box-slots">';
      filteredBagPets().forEach(function (pet) {
        html += renderPetSlot(pet);
      });
      html += "</div></div>";
    }
    filteredBoxes().forEach(function (box) {
      var cnt = box.slots.filter(function (s) { return Number(s) > 0; }).length;
      html += '<div class="box-card"><div class="box-header"><span class="box-name">' + esc(box.box) + ' 号仓库</span><span class="box-count">' + cnt + '/30</span></div><div class="box-slots">';
      box.slots.forEach(function (slot) {
        var pet = petByGid(slot);
        html += pet ? renderPetSlot(pet) : '<div class="box-slot"><div class="slot-empty"></div></div>';
      });
      html += "</div></div>";
    });
    html += "</div></div>";
    return html;
  }
  function renderPetSlot(pet) {
    return '<div class="box-slot" data-action="open-pet" data-gid="' + esc(pet.gid) + '">' +
      // loading=lazy：一个盒子 30 格、多盒子轻松上百张图，屏外的先不请求
      '<img src="' + esc(petIconUrl(pet)) + '" class="slot-pet-img" loading="lazy" decoding="async" onerror="App.onPetImgError(this)" data-pet="' + esc(pet.gid) + '" />' +
      (isPetShiny(pet) ? '<span class="slot-shiny-badge">✦</span>' : "") +
      (isPetXuancai(pet) ? '<img src="./static/xuancai.webp" class="slot-xuancai-badge" loading="lazy" decoding="async" />' : "") +
      '<span class="slot-pet-lv">Lv.' + esc(pet.level || 1) + "</span>" +
      '<div class="slot-pet-info"><span class="slot-pet-name">' + esc(petDisplayName(pet)) + "</span></div></div>";
  }

  function renderEggs() {
    if (state.eggs.length === 0) return emptyCard("🥚", "暂未捕获到蛋仓数据");
    // 蛋仓筛选数据：统计大块头/小不点数量用于展示
    var sizeStats = { all: state.eggs.length, big: 0, small: 0 };
    state.eggs.forEach(function (e) {
      var s = eggSizeLabel(e);
      if (s === "大块头") sizeStats.big++;
      else if (s === "小不点") sizeStats.small++;
    });
    var html = '<div class="list-container">';
    html += '<div class="pet-filter-bar">';
    html += '<div class="filter-search-row egg-search-row">' +
      '<input class="pet-search-input" data-input="eggSearch" placeholder="搜索蛋名称 / 编号" value="' + esc(state.eggSearch) + '" />' +
      (state.eggSearch.trim() ? '<span class="filter-reset" data-action="reset-egg-search">重置</span>' : "") + "</div>";
    // 体型筛选 chips：全部 / 大块头 / 小不点
    html += '<div class="filter-chips">';
    [
      { val: "all", label: "全部", count: sizeStats.all, cls: "chip-all" },
      { val: "大块头", label: "大块头", count: sizeStats.big, cls: "chip-big" },
      { val: "小不点", label: "小不点", count: sizeStats.small, cls: "chip-small" }
    ].forEach(function (opt) {
      var active = state.eggSizeFilter === opt.val;
      html += '<span class="filter-chip ' + opt.cls + (active ? " active" : "") + '" data-action="reset-egg-size" data-val="' + opt.val + '">' + opt.label + " (" + opt.count + ")</span>";
    });
    html += "</div></div>";
    if (filteredEggs().length === 0) html += '<div class="filter-empty-hint">没有匹配的蛋</div>';
    html += '<div class="eggs-grid">';
    filteredEggs().forEach(function (egg) {
      var size = eggSizeLabel(egg);
      html += '<div class="egg-card flex flex-col items-center">' +
        (size ? '<span class="egg-size-tag ' + (size === "大块头" ? "egg-size-big" : "egg-size-small") + '">' + size + "</span>" : "") +
        '<img src="' + esc(eggIconUrl(egg)) + '" class="egg-img" onerror="App.onEggImgError(this)"' +
        ' data-egg-conf="' + esc(String(egg.petConfId || egg.petId || "")) + '"' +
        ' data-egg-name="' + esc(eggDisplayName(egg)) + '" />' +
        '<span class="egg-name">' + esc(eggDisplayName(egg)) + "</span>" +
        (egg.sourceType ? '<span class="egg-source">' + esc(eggSourceName(egg.sourceType)) + "</span>" : "") +
        '<span class="egg-detail">' + (egg.heightM != null ? egg.heightM + "m" : "") + (egg.weightKg != null ? " · " + egg.weightKg + "kg" : "") + "</span></div>";
    });
    html += "</div></div>";
    return html;
  }

  function renderGulu() {
    if (guluBalls().length === 0) return emptyCard("🏀", "暂未捕获到咕噜球数据");
    var html = '<div class="list-container"><div class="simple-card">' +
      '<div class="box-header"><span class="box-name">咕噜球背包</span><span class="box-count">已识别 ' + recognizedBallCount() + "/" + guluBalls().length + '</span></div><div class="simple-list">';
    guluBalls().forEach(function (ball) {
      html += '<div class="simple-row"><div class="simple-main">' +
        '<span class="simple-name">' + esc(R.resolveGuluBallName(ball)) + "</span>" +
        '<span class="simple-sub">' + esc(ball.quantity) + " 个" + (ball.updatedAt ? " · " + esc(String(ball.updatedAt).slice(0, 10)) : "") + "</span></div>" +
        (!isBallRecognized(ball) ? '<span class="simple-tag">未识别</span>' : "") + "</div>";
    });
    html += "</div></div></div>";
    return html;
  }

  function renderFruits() {
    if (state.fruits.length === 0) return emptyCard("🍎", "暂未捕获到果实数据");
    var html = '<div class="list-container"><div class="simple-card">' +
      '<div class="box-header"><span class="box-name">果实</span><span class="box-count">' + state.fruits.length + ' 种</span></div>' +
      '<div class="filter-search-row fruit-search-row">' +
      '<input class="pet-search-input" data-input="fruitSearch" placeholder="搜索果实名称" value="' + esc(state.fruitSearch) + '" />' +
      (state.fruitSearch.trim() ? '<span class="filter-reset" data-action="reset-fruit-search">重置</span>' : "") + "</div>" +
      '<div class="item-grid">';
    filteredFruits().forEach(function (fruit) {
      var icon = fruit.icon && !state.failedItemImgUrls[fruit.icon];
      html += '<div class="item-cell">' +
        (icon ? '<img src="' + esc(fruit.icon) + '" class="item-img" onerror="App.onItemImgError(this)" data-url="' + esc(fruit.icon) + '" />' : '<div class="item-img-placeholder">🍎</div>') +
        '<span class="item-name">' + esc(fruit.name || fruit.id) + "</span>" +
        (fruit.pet_names && fruit.pet_names.length ? '<span class="item-sub pet-sub">' + esc(fruit.pet_names.join(" / ")) + "</span>" : "") +
        (!fruit.name ? '<span class="simple-tag">未识别</span>' : "") + "</div>";
    });
    html += "</div></div></div>";
    return html;
  }

  function renderFashions() {
    if (state.fashions.length === 0) return emptyCard("👗", "暂未捕获到装扮数据");
    var html = '<div class="list-container"><div class="simple-card">' +
      '<div class="box-header"><span class="box-name">装扮</span><span class="box-count">' + state.fashions.length + ' 件</span></div><div class="suit-groups">';
    fashionGroups().forEach(function (group) {
      html += '<div class="suit-card"><div class="box-header"><span class="box-name">' + esc(group.suit_name) + '</span><span class="box-count">' + group.items.length + ' 件</span></div><div class="item-grid">';
      group.items.forEach(function (item) {
        // 装扮表里查不到名字时，仍可凭 id 长度拼出官方图标地址，避免退化成占位 emoji
        var icon = item.icon || (R.fashionIconUrl ? R.fashionIconUrl(item.id) : "");
        if (icon && state.failedItemImgUrls[icon]) icon = "";
        html += '<div class="item-cell">' +
          (icon ? '<img src="' + esc(icon) + '" class="item-img" onerror="App.onItemImgError(this)" data-url="' + esc(icon) + '" />' : '<div class="item-img-placeholder">👗</div>') +
          '<span class="item-name">' + esc(item.name || item.id) + "</span>" +
          (item.type_name ? '<span class="item-sub">' + esc(item.type_name) + "</span>" : "") +
          (!item.name ? '<span class="simple-tag">未识别</span>' : "") + "</div>";
      });
      html += "</div></div>";
    });
    html += "</div></div></div>";
    return html;
  }

  function renderTopics() {
    if (topicCount() === 0) return emptyCard("📖", "暂未捕获到课题数据");

    var stats = topicStats();
    var groups = filteredTopicGroups();
    var pct = stats.total ? Math.round((stats.done / stats.total) * 100) : 0;
    var selCount = state.topicFilterCats.length;
    var hasFilter = selCount > 0 || state.topicOnlyUndone;
    var html = '<div class="list-container">';

    // ---- 概览：进度条 + 关键数字 + 累计奖励 ----
    html += '<div class="simple-card">' +
      '<div class="box-header"><span class="box-name">课题进度</span>' +
      '<span class="box-count">' + stats.done + " / " + stats.total + "（" + pct + '%）</span></div>' +
      '<div class="topic-progress"><div class="topic-progress-bar" style="width:' + pct + '%"></div></div>' +
      '<div class="topic-stat-row">' +
      '<span class="topic-stat-chip">涉及 ' + stats.pets + ' 只精灵</span>' +
      '<span class="topic-stat-chip ok">全部完成 ' + stats.petsDone + ' 只</span>' +
      (stats.pets - stats.petsDone > 0
        ? '<span class="topic-stat-chip warn">还有未完成 ' + (stats.pets - stats.petsDone) + ' 只</span>' : "") +
      "</div>";
    if (stats.rewards.length) {
      html += '<div class="topic-reward-row"><span class="topic-reward-title">已完成课题累计奖励</span>' +
        stats.rewards.map(function (r) {
          return '<span class="topic-reward-chip">' + esc(r.label) + " ×" + r.count + "</span>";
        }).join("") + "</div>";
    }
    html += "</div>";

    // ---- 检索：单独一张卡，放在「筛选规则」上面（两件事分开，不要混在一起）----
    html += '<div class="simple-card">' +
      '<div class="filter-search-row topic-search-row">' +
      '<input class="pet-search-input" data-input="topicSearch" placeholder="搜索精灵名字" value="' + esc(state.topicSearch) + '" />' +
      (state.topicSearch.trim()
        ? '<span class="filter-reset" data-action="reset-topic-search">清除</span>' : "") +
      "</div></div>";

    // ---- 筛选规则：默认收起，点标题行才展开 ----
    var options = topicFilterOptions();
    var summary = [];
    if (selCount) summary.push("已选 " + selCount + " 个类别");
    if (state.topicOnlyUndone) summary.push("仅显示未完成");
    html += '<div class="simple-card topic-filter-card">' +
      '<div class="box-header topic-filter-head" data-action="toggle-topic-filter">' +
      '<span class="topic-caret">' + (state.topicFilterOpen ? "▼" : "▶") + "</span>" +
      '<span class="box-name">筛选规则</span>' +
      '<span class="topic-filter-summary' + (hasFilter ? " on" : "") + '">' +
      (summary.length ? esc(summary.join(" · ")) : "未启用") + "</span>" +
      "</div>";
    if (state.topicFilterOpen) {
      html += '<div class="topic-filter-body">' +
        '<div class="topic-filter-group">' +
        '<div class="topic-filter-group-title"><span>任务类别</span>' +
        '<label class="topic-undone-toggle" data-action="toggle-topic-undone">' +
        '<span class="topic-undone-text">仅显示未完成</span>' +
        '<span class="topic-checkbox' + (state.topicOnlyUndone ? " checked" : "") + '"></span>' +
        "</label></div>" +
        '<div class="filter-chips">' +
        options.map(function (o) {
          var on = state.topicFilterCats.indexOf(String(o.id)) >= 0;
          return '<span class="filter-chip chip-topic' + (on ? " active" : "") + (o.empty ? " chip-empty" : "") +
            '" data-action="toggle-topic-cat" data-val="' + esc(o.id) + '" title="' + esc(o.title) + '">' +
            esc(o.label) + '<span class="chip-count">' + o.pets + "</span></span>";
        }).join("") +
        "</div>" +
        '<div class="topic-filter-tip">选「技能」可以只看有技能课题的精灵；再勾「仅显示未完成」，' +
        "就只剩技能还没练完的那些。</div>" +
        "</div>" +
        (hasFilter
          ? '<div class="topic-filter-actions"><span class="filter-reset" data-action="reset-topic-filter">重置筛选规则</span></div>'
          : "") +
        "</div>";
    }
    html += "</div>";

    // ---- 列表：每只精灵一张卡，默认折叠 ----
    if (!groups.length) {
      // 常见的「筛空了」组合是「选了条件 + 仅显示未完成」，给一句可操作的提示
      var hint = state.topicOnlyUndone
        ? "没有符合条件的精灵 —— 现在勾着「仅显示未完成」，可以取消它或换个课题条件试试"
        : "没有符合条件的精灵";
      html += emptyCard("🔍", hint);
    } else {
      html += '<div class="topic-grid">';
      groups.forEach(function (group) {
        var full = group.total > 0 && group.doneCount >= group.total;
        var open = !!state.topicExpanded[group.name];
        html += '<div class="topic-card' + (full ? " topic-card-full" : "") + (open ? " open" : "") + '">' +
          '<div class="topic-card-head" data-action="toggle-topic-expand" data-key="' + esc(group.name) + '">' +
          '<span class="topic-caret">' + (open ? "▼" : "▶") + "</span>" +
          '<span class="box-name">' + esc(group.name) + "</span>" +
          '<span class="box-count' + (full ? " ok" : "") + '">' + group.doneCount + "/" + group.total +
          "</span>" +
          "</div>";
        if (open) {
          html += '<div class="topic-list">';
          group.items.forEach(function (it) {
            var idxText = String(it.id);
            var cls = "topic-item" + (it.done ? " done" : "") + (it.isSkill ? " topic-item-skill" : "");
            html += '<div class="' + cls + '">' +
              '<span class="topic-dot"></span>' +
              '<span class="topic-idx">' + esc(idxText) + "</span>" +
              '<span class="topic-desc"' + (it.remark ? ' title="' + esc(it.remark) + '"' : "") + ">" +
              esc(it.desc) + "</span>" +
              (it.attr ? '<span class="topic-attr" title="技能属性：' + esc(it.attr) + '">' + esc(it.attr) + "</span>" : "") +
              // 未完成的题把「进度/要求」显出来，方便和游戏里的数字对照。
              // ⚠ need 未知（序号 443+ 的新精灵，本地没有它的题目要求表）时，
              //   只在**真的有进展**（progress > 0）时才显示 `进度/?` ——
              //   否则一整排 `0/?` 会把卡片淹掉，反而看不出重点。
              (!it.done && it.progress != null &&
                (it.need != null ? it.need > 1 : it.progress > 0)
                ? '<span class="topic-progress-tag">' + it.progress + "/" + (it.need != null ? it.need : "?") + "</span>" : "") +
              (it.rewardText ? '<span class="topic-rewards"' +
                (it.rewardTitle ? ' title="' + esc(it.rewardTitle) + '"' : "") + ">" +
                esc(it.rewardText) + "</span>" : "") +
              "</div>";
          });
          html += "</div>";
        }
        html += "</div>";
      });
      html += "</div>";
    }

    html += "</div>";
    return html;
  }

  // ================= 弹窗 =================
  function renderModals() {
    var html = "";
    if (state.selectedPet) html += renderPetDetail();
    return html;
  }
  function renderPetDetail() {
    var pet = state.selectedPet;
    var html = '<div class="modal-overlay" data-action="close-pet"><div class="modal-content">' +
      '<div class="detail-header flex items-center">' +
      '<div class="relative"><img src="' + esc(petIconUrl(pet)) + '" class="detail-img" onerror="App.onPetImgError(this)" data-pet="' + esc(pet.gid) + '" /></div>' +
      '<div class="detail-titles flex flex-col"><div class="flex items-center gap-[10rpx] flex-wrap">' +
      '<span class="detail-name">' + esc(petDisplayName(pet)) + "</span>" +
      (petGenderText(pet) ? '<span class="detail-gender ' + (petGenderText(pet) === "♂" ? "gender-male" : "gender-female") + '">' + petGenderText(pet) + "</span>" : "") +
      (isPetShiny(pet) ? '<span class="badge-shiny">异色</span>' : "") +
      (isPetXuancai(pet) ? '<img src="./static/xuancai.webp" class="badge-xuancai-img" />' : "") +
      '</div><span class="detail-sub">Lv.' + esc(pet.level || 1) + " · " + esc(pet.nature_name || "无性格") + "</span></div>" +
      '<span class="detail-close" data-action="close-pet">×</span></div>' +
      '<div class="detail-grid">' +
      '<div class="detail-item"><span class="detail-k">身高</span><span class="detail-v">' + esc(petHeightText(pet)) + "</span>" + (petHeightPercentValue(pet) !== null ? '<span class="detail-pct">' + petHeightPercentValue(pet).toFixed(1) + "%</span>" : "") + "</div>" +
      '<div class="detail-item"><span class="detail-k">体重</span><span class="detail-v">' + esc(petWeightText(pet)) + "</span>" + (petWeightPercentValue(pet) !== null ? '<span class="detail-pct">' + petWeightPercentValue(pet).toFixed(1) + "%</span>" : "") + "</div>" +
      '<div class="detail-item"><span class="detail-k">声音</span><span class="detail-v">' + (pet.voice != null ? esc(pet.voice) + "dB" + (pet.voice_medal_name ? " (" + esc(pet.voice_medal_name) + ")" : "") : "—") + "</span></div>" +
      '<div class="detail-item"><span class="detail-k">勋章</span><span class="detail-v">' + esc((pet.medal_names || []).join("、") || "无") + "</span></div>" +
      '<div class="detail-item"><span class="detail-k">血脉</span><span class="detail-v">' + esc(pet.bloodline || "—") + "</span></div>" +
      '<div class="detail-item"><span class="detail-k">特性</span><span class="detail-v">' + esc(pet.specialityText || "—") + "</span></div>" +
      '<div class="detail-item"><span class="detail-k">获取途径</span><span class="detail-v">' + esc(acquisitionText(pet)) + "</span></div>" +
      // 蛋组与「获取途径」并排（.detail-grid 是 2 列，右边原本空着）
      '<div class="detail-item"><span class="detail-k">蛋组</span><span class="detail-v">' + esc(eggGroupText(pet)) + "</span></div></div>";
    var evsList = petEvsList(pet);
    if (evsList.length) {
      html += '<div class="detail-attr"><span class="detail-sec">个体加点</span><div class="attr-row">';
      evsList.forEach(function (ev) { html += '<span class="attr-cell">' + esc(ev.label) + "+" + esc(ev.value) + "</span>"; });
      html += "</div></div>";
    } else if (pet.evsText) {
      // 导入的紧凑格式只有加点属性名、没有数值，降级显示（不伪造数值）
      html += '<div class="detail-attr"><span class="detail-sec">个体加点</span><div class="attr-row">';
      String(pet.evsText).split(/\s+/).forEach(function (name) {
        if (name) html += '<span class="attr-cell">' + esc(name) + "</span>";
      });
      html += "</div></div>";
    }
    if (pet.evolutionEvents && pet.evolutionEvents.length) {
      html += '<div class="detail-attr"><span class="detail-sec">进化历程</span><div class="evo-list">';
      pet.evolutionEvents.forEach(function (ev) {
        html += '<div class="evo-row"><span class="evo-text">' + esc(ev.fromPetName || ev.fromPetId) + " → " + esc(ev.toPetName || ev.toPetId) + "</span>" + (ev.occurredAt ? '<span class="evo-time">' + esc(String(ev.occurredAt).slice(0, 10)) + "</span>" : "") + "</div>";
      });
      html += "</div></div>";
    }
    if (pet.attribute_info) {
      html += '<div class="detail-attr"><span class="detail-sec">六维属性</span><div class="attr-row">';
      Object.keys(pet.attribute_info).forEach(function (key) {
        var info = pet.attribute_info[key];
        if (attrName(key) && info && (info.base_value != null || info.talent != null || info.total_race != null))
          html += '<span class="attr-cell">' + attrName(key) + " " + (info.base_value != null ? info.base_value : (info.talent != null ? info.talent : info.total_race)) + "</span>";
      });
      html += "</div></div>";
    }
    if (equippedSkills(pet).length > 0) {
      html += '<div class="detail-skill"><span class="detail-sec">技能 (' + equippedSkills(pet).length + ')</span><div class="skill-list">';
      equippedSkills(pet).forEach(function (s) { html += '<div class="skill-item"><span class="skill-name">' + esc(skillName(s.id)) + "</span></div>"; });
      html += "</div></div>";
    }
    html += '<button class="btn-modal-close" data-action="close-pet">关闭</button></div></div>';
    return html;
  }

  // ================= 事件 =================
  //
  // render 的用法约定：
  //   · render({resetScroll:true}) —— 只在切 tab 时用（换了一屏内容，回到顶端才合理）；
  //   · paintTab()    —— 检索 / 筛选 / 展开 / 色卡详情等「列表内部」的变化；
  //   · paintModals() —— 精灵详情弹窗的开合。
  // 三者都不会销毁滚动容器，所以列表位置不会丢。
  function handleClick(e) {
    var el = e.target.closest("[data-action]");
    if (!el) return;
    var action = el.getAttribute("data-action");
    switch (action) {
      case "go-back": leaveResult(); break;
      case "switch-tab": state.currentTab = el.getAttribute("data-tab"); render({ resetScroll: true }); break;
      case "grass-clear": if (R.grassTrial) R.grassTrial.clearRound(); paintTab(); break;
      case "grass-sound": toggleGrassSound(); break;
      case "grass-notify": toggleGrassNotify(); break;
      case "grass-overlay": toggleGrassOverlay(); break;
      case "grass-stop": stopCaptureFromResult(); break;
      case "toggle-brand": toggleBrand(el.getAttribute("data-val")); break;
      case "toggle-mutation": toggleMutationFilter(el.getAttribute("data-val")); break;
      case "toggle-egg-panel": state.eggPanelOpen = !state.eggPanelOpen; paintTab(); break;
      case "toggle-egg-group": toggleEggGroup(el.getAttribute("data-val")); break;
      case "set-op": state[el.getAttribute("data-field")].op = el.getAttribute("data-op"); paintTab(); break;
      case "reset-box-filter": state.boxSearch = ""; state.brandFilter = []; state.mutationFilter = []; state.eggGroupFilter = []; state.eggPanelOpen = false; state.boxHeight = { op: "eq", value: "" }; state.boxWeight = { op: "eq", value: "" }; state.boxVoice = { op: "eq", value: "" }; paintTab(); break;
      case "reset-egg-search": state.eggSearch = ""; paintTab(); break;
      case "reset-fruit-search": state.fruitSearch = ""; paintTab(); break;
      case "toggle-topic-cat": toggleTopicCat(el.getAttribute("data-val")); break;
      case "toggle-topic-undone": state.topicOnlyUndone = !state.topicOnlyUndone; paintTab(); break;
      case "toggle-topic-expand": toggleTopicExpand(el.getAttribute("data-key")); break;
      case "toggle-topic-filter": state.topicFilterOpen = !state.topicFilterOpen; paintTab(); break;
      case "reset-topic-search": state.topicSearch = ""; paintTab(); break;
      case "reset-topic-filter":
        state.topicFilterCats = []; state.topicOnlyUndone = false; paintTab(); break;
      case "open-pet": openPet(el.getAttribute("data-gid")); break;
      case "close-pet": state.selectedPet = null; paintModals(); break;
      case "reset-egg-size": state.eggSizeFilter = el.getAttribute("data-val"); paintTab(); break;
      case "xuancai-filter": setXuancaiFilter(el.getAttribute("data-val")); break;
      case "xuancai-view": state.xuancai.viewMode = state.xuancai.viewMode === "group" ? "flat" : "group"; paintTab(); break;
      case "xuancai-reset": state.xuancai.searchKeyword = ""; state.xuancai.filterType = "all"; paintTab(); break;
      case "open-card": openCardDetail(el.getAttribute("data-uid")); break;
      case "close-card": state.xuancai.selectedCardInfo = null; paintTab(); break;
      case "copy-color": RocoClipboard(el.getAttribute("data-color")); break;
    }
  }
  // ================= 输入处理（IME 中文拼音） =================
  // 关键：在 IME composition 期间（拼音 m/ma/miao → 喵），不要 render 也不要 focus 重设。
  // 原因：每次 input 都 render 会重建 input 元素，把 IME composition state 打断，导致拼音字母和上屏中文被错乱地拼接、整个搜索框变成 mmimi'amiaomiao 等乱码。
  var imeComposing = false;
  function onCompositionStart(e) {
    imeComposing = true;
    if (e.target) e.target.__imeComposing = true;
  }
  function onCompositionEnd(e) {
    imeComposing = false;
    if (e.target) e.target.__imeComposing = false;
    // compositionend 后立即触发一次刷新（用户已经选了词）
    syncFromInput(e);
  }
  function syncFromInput(e) {
    var el = e.target;
    var key = el.getAttribute("data-input");
    if (!key) return;
    if (key === "boxHeight" || key === "boxWeight" || key === "boxVoice") state[key].value = el.value;
    else if (key === "xuancaiSearch") state.xuancai.searchKeyword = el.value;
    else state[key] = el.value;
    // 只重建列表区，不动滚动容器 —— 边打字边跳回顶端就是这么修掉的
    paintTab();
    // 但输入框在列表区里、会被上面这次重建换掉，所以要把焦点和光标接回去
    var sel = el.selectionStart;
    var newEl = appEl.querySelector('[data-input="' + key + '"]');
    if (newEl) {
      newEl.focus();
      try { newEl.setSelectionRange(sel, sel); } catch (err) {}
    }
  }
  function handleInput(e) {
    // IME（中文/日文/韩文）拼音输入的中间状态 —— 不处理，让浏览器继续 composition
    if (e.isComposing || e.inputType === "insertCompositionText" || imeComposing) {
      return;
    }
    var el = e.target;
    if (el && el.__imeComposing) return;
    syncFromInput(e);
  }
  // 兜底：CompositionEvent 兼容层（多数浏览器原生支持）
  appEl.addEventListener("compositionstart", onCompositionStart);
  appEl.addEventListener("compositionend", onCompositionEnd);

  function toggleBrand(val) {
    var i = state.brandFilter.indexOf(val);
    if (i >= 0) state.brandFilter.splice(i, 1); else state.brandFilter.push(val);
    paintTab();
  }
  /**
   * 异色 / 炫彩开关：**互相独立**，点一下切换自身选中状态（与蛋组的 toggle 同款）。
   * ⚠ 不要写成互斥/单选 —— 一只精灵可能**既是异色又是炫彩**
   *   （`mutation_type` 只给一个主值，但异色与炫彩是两个正交的属性）。
   *   两个都选 = 命中任一即保留（「或」），与蛋组多选一致。
   */
  function toggleMutationFilter(val) {
    var arr = state.mutationFilter || (state.mutationFilter = []);
    var i = arr.indexOf(val);
    if (i >= 0) arr.splice(i, 1); else arr.push(val);
    paintTab();
  }
  /**
   * 蛋组多选（最多 EGG_GROUP_MAX 个）。
   * ⚠ 选满之后再点新的**直接忽略并提示**，不「挤掉」最早选的那个 ——
   *   用户要的是「最多两个」，静默替换会让人不知道发生了什么。
   */
  function toggleEggGroup(val) {
    var id = Number(val);
    if (!id) return;
    var i = state.eggGroupFilter.indexOf(id);
    if (i >= 0) { state.eggGroupFilter.splice(i, 1); paintTab(); return; }
    if (state.eggGroupFilter.length >= EGG_GROUP_MAX) {
      if (window.RocoToast) window.RocoToast("蛋组最多同时选 " + EGG_GROUP_MAX + " 个", "none");
      return;
    }
    state.eggGroupFilter.push(id);
    paintTab();
  }
  /** 课题「任务类别」多选：命中任意一个类别的任务即保留该精灵 */
  function toggleTopicCat(val) {
    var v = String(val);
    var i = state.topicFilterCats.indexOf(v);
    if (i >= 0) state.topicFilterCats.splice(i, 1); else state.topicFilterCats.push(v);
    paintTab();
  }
  /** 展开/收起某只精灵的课题清单（默认全部收起） */
  function toggleTopicExpand(key) {
    if (!key) return;
    if (state.topicExpanded[key]) delete state.topicExpanded[key];
    else state.topicExpanded[key] = true;
    paintTab();
  }
  function openPet(gid) { var pet = petByGid(gid); if (pet) { state.selectedPet = pet; paintModals(); } }

  // 图片加载失败兜底（供内联 onerror 调用）
  window.App = {
    /**
     * 精灵头像加载失败。
     *
     * ⚠ 旧实现不读当前 src，一律「先试异色图、再试普通图」——
     *   结果**普通精灵**图片挂掉时也会去请求一次 `icon_yise.png`（那是别的形态的图），
     *   白费一次请求、还可能把一只普通精灵显示成异色样子。
     *   现在按「当前用的哪张 → 退到另一张 → 再退占位图」走。
     *
     * ⚠ 也不再把失败 URL **永久**记死：CDN 偶发瞬时失败很常见（并发太多时更明显），
     *   一失败就永久占位会让用户看到「有些图标载不出来」。这里只记冷却时间戳，
     *   并**安排一次稍后自动重试**，抖动过去后图标会自己恢复。
     */
    onPetImgError: function (img) {
      var cur = String(img.getAttribute("src") || "");
      markImgFailed(cur);
      var gid = img.getAttribute("data-pet");
      var pet = petByGid(gid);
      if (!pet) { img.src = "./static/logo.png"; return; }
      var raw = pet.base_id || pet.base_conf_id || pet.conf_id;
      var id = Number(raw || 0);
      if (id >= 1e5) id = Math.floor(id / 1e3);
      if (!(id > 0)) { img.src = "./static/logo.png"; return; }
      var base = "https://game.gtimg.cn/images/rocom/rocodata/jingling/" + id + "/";
      // 按「该精灵最该显示的形态」排好顺序，跳过刚失败的那张
      var order = isPetShiny(pet) ? ["icon_yise.png", "icon.png"] : ["icon.png", "icon_yise.png"];
      for (var i = 0; i < order.length; i++) {
        var u = base + order[i];
        if (u !== cur && !isImgCoolingDown(u)) { img.src = u; return; }
      }
      // 两张图都刚失败过：先垫占位图，冷却结束后自动重试（只重试一次，避免无限循环）
      img.src = "./static/logo.png";
      if (img.getAttribute("data-img-retried") === "1") return;
      img.setAttribute("data-img-retried", "1");
      var self = img;
      var wantShiny = isPetShiny(pet);
      setTimeout(function () {
        if (!self.isConnected) return;
        // 冷却已过，重新指向该形态的正图
        var retryUrl = base + (wantShiny ? "icon_yise.png" : "icon.png");
        delete state.failedImgUrls[retryUrl];
        self.src = retryUrl;
      }, IMG_RETRY_COOLDOWN_MS + 500);
    },
    /**
     * 色卡页头像加载失败。
     * ⚠ 旧写法是内联 `this.src='./static/logo.png'` —— 一失败就**直接钉死占位图**，
     *   连「这个 id 其实该用异色图」都不试。这里按 id 把两张图都试一遍再退占位图。
     */
    onXuancaiImgError: function (img) {
      if (!img) return;
      var cur = String(img.getAttribute("src") || "");
      markImgFailed(cur);
      var id = String(img.getAttribute("data-icon-id") || "");
      var n = Number(id);
      if (Number.isFinite(n) && n >= 1e5) n = Math.floor(n / 1e3);
      if (n > 0) {
        var base = "https://game.gtimg.cn/images/rocom/rocodata/jingling/" + n + "/";
        var order = ["icon.png", "icon_yise.png"];
        for (var i = 0; i < order.length; i++) {
          var u = base + order[i];
          if (u !== cur && !isImgCoolingDown(u)) { img.src = u; return; }
        }
      }
      if (!/logo\.png$/.test(cur)) img.src = "./static/logo.png";
    },
    // 蛋图失败：按 ①手工表 ②官方 CDN ③本地表 ④占位图 依次退
    onEggImgError: function (img) {
      if (!img) return;
      var cur = String(img.getAttribute("src") || "");
      if (cur) state.failedEggUrls[cur] = true;
      var chain = eggUrlChain({
        petConfId: img.getAttribute("data-egg-conf") || "",
        name: img.getAttribute("data-egg-name") || ""
      });
      for (var i = 0; i < chain.length; i++) {
        if (chain[i] !== cur && !state.failedEggUrls[chain[i]]) { img.src = chain[i]; return; }
      }
      var ph = eggPlaceholderUrl();
      if (ph !== cur) img.src = ph;
    },
    onItemImgError: function (img) {
      var url = img.getAttribute("data-url");
      if (url) state.failedItemImgUrls[url] = true;
      img.style.display = "none";
      img.parentNode.insertBefore(placeholder(), img);
      function placeholder() { var d = document.createElement("div"); d.className = "item-img-placeholder"; d.textContent = "🍎"; return d; }
    }
  };

  // ================= 炫彩色卡 =================
  function renderXuancai() {
    var xc = state.xuancai;
    var groups = xuancaiPetGroups();
    var rawCount = groups.reduce(function (n, g) { return n + g.cards.length; }, 0);
    if (rawCount === 0) {
      return '<div class="list-container"><div class="empty-card flex flex-col items-center">' +
        '<span class="empty-icon">🎨</span><span class="empty-title">暂未捕获到色卡数据</span>' +
        '<button class="btn-empty-action" data-action="go-back">返回重新获取</button></div></div>';
    }
    var filtered = xuancaiFiltered(groups);
    var html = '<div class="list-container"><div class="xuancai-container">';
    // 工具栏
    html += '<div class="filter-toolbar">' +
      '<div class="search-wrap"><span class="search-icon">🔍</span><input class="search-input" data-input="xuancaiSearch" placeholder="搜索精灵 / 配色" value="' + esc(xc.searchKeyword) + '" />' +
      (xc.searchKeyword.trim() ? '<span class="btn-clear" data-action="xuancai-reset">×</span>' : "") + "</div>" +
      '<div class="filter-row"><div class="season-scroll"><div class="season-chips">' +
      xuancaiFilterChips().map(function (chip) {
        return '<span class="chip-item ' + chip.cls + (xc.filterType === chip.val ? " active" : "") + '" data-action="xuancai-filter" data-val="' + chip.val + '">' + (chip.dot ? '<span class="chip-color-dot" style="background:' + chip.dot + '"></span>' : "") + esc(chip.label) + "</span>";
      }).join("") +
      '</div></div><div class="view-toggle" data-action="xuancai-view"><span class="toggle-icon">' + (xc.viewMode === "group" ? "▦" : "☰") + '</span><span class="toggle-text">' + (xc.viewMode === "group" ? "分组" : "平铺") + "</span></div></div></div>";
    // 列表
    if (filtered.length === 0) {
      html += '<div class="empty-card flex flex-col items-center"><span class="empty-title">没有找到匹配的色卡</span><button class="btn-empty-action" data-action="xuancai-reset">重置筛选</button></div>';
    } else if (xc.viewMode === "group") {
      html += '<div class="pet-group-list">';
      filtered.forEach(function (g) {
        html += '<div class="pet-card"><div class="pet-header"><div class="pet-info-left">' +
          '<img src="' + esc(g.petIcon) + '" class="pet-avatar" loading="lazy" decoding="async" onerror="App.onXuancaiImgError(this)" data-icon-id="' + esc(g.petBaseId) + '" />' +
          '<div class="pet-names"><div class="pet-title-row"><span class="pet-main-name">' + esc(g.petName) + '</span><span class="pet-id-tag">#' + esc(g.petBaseId) + '</span></div>' +
          '<span class="pet-handbook-tag">图鉴 #' + esc(g.handbookId) + " · 共 " + g.cards.length + ' 款配色</span></div></div>' +
          '<span class="cards-count-pill">' + g.cards.length + ' 张色卡</span></div>' +
          '<div class="cards-grid">';
        g.cards.forEach(function (c) {
          html += '<div class="card-item-wrapper" data-action="open-card" data-uid="' + esc(c.uid) + '">' +
            '<div class="card-preview" style="background-image:' + esc(c.cardSvg) + '">' +
            '<span class="card-particle-badge"><span class="particle-badge-text">' + esc(c.particleIcon || "") + "</span></span>" +
            '<img src="' + esc(g.petIcon) + '" class="card-mini-avatar" loading="lazy" decoding="async" />' +
            '</div><div class="card-meta"><div class="card-name-row"><span class="card-name-text">' + esc(c.cardName) + "</span></div>" +
            (c.confName ? '<span class="card-conf-text">' + esc(c.confName) + "</span>" : "") + "</div></div>";
        });
        html += "</div></div>";
      });
      html += "</div>";
    } else {
      html += '<div class="flat-cards-grid">';
      filtered.forEach(function (g) {
        g.cards.forEach(function (c) {
          html += '<div class="flat-card-cell" data-action="open-card" data-uid="' + esc(c.uid) + '">' +
            '<div class="card-preview" style="background-image:' + esc(c.cardSvg) + '"></div>' +
            '<div class="flat-card-info"><span class="flat-pet-name">' + esc(g.petName) + '</span><span class="flat-card-name">' + esc(c.cardName) + "</span></div></div>";
        });
      });
      html += "</div>";
    }
    // 统计
    html += renderXuancaiStats(groups);
    html += "</div></div>";
    if (xc.selectedCardInfo) html += renderCardDetail(xc.selectedCardInfo);
    return html;
  }

  // 紧凑格式导入时 handbooks 是「结算后的卡片」（无 records / 配色数据），
  // 引擎的 records 结算逻辑用不上，这里走一个简版分组。
  function isCardModeHandbooks() {
    var hb = state.handbooks || [];
    if (hb.length === 0) return false;
    var f = hb[0];
    return !!(f && typeof f === "object" && !f.records && !f.record && f.cardName);
  }
  // 紧凑卡片只留了 cardName（"No.20" / "S1赛季" / "黑白"），但编号足以
  // 反查出配色：复用 parseGlass 还原颜色，粒子类型用手上记录的 particleType。
  function cardModeParseGlass(card) {
    var s = String(card.cardName || "");
    var n = 0, a = 1;
    if (s.indexOf("黑白") >= 0) { n = 1000; a = 1; }
    else {
      var ms = /^S(\d+)/.exec(s);
      if (ms) { n = Number(ms[1]); a = 2; }
      else { var mn = /(\d+)/.exec(s); if (mn) { n = Number(mn[1]); a = 1; } }
    }
    if (!n) return null;
    var base = parseGlass(n, a, !!card.isShiny);
    if (!base) return null;
    if (card.particleType) {
      var p = xuancaiResolveParticle(card.particleType, !!card.isShiny, 0, 1);
      base.particleType = p.type;
      base.particleName = p.name;
      base.particleIcon = p.icon;
      base.cardSvg = R.renderCardSvg(base.color1, base.color2, p.type, base.cardName);
    }
    return base;
  }
  function xuancaiCardModeGroups() {
    var map = new Map(), order = [];
    (state.handbooks || []).forEach(function (c) {
      if (!c || !c.cardName) return;
      var name = c.petName || "未知精灵";
      if (!map.has(name)) { map.set(name, []); order.push(name); }
      var list = map.get(name);
      var uid = String(c.id || (name + "_" + c.cardName + "_" + list.length));
      var parsed = cardModeParseGlass(c);
      if (parsed) {
        list.push(Object.assign({}, parsed, { uid: uid }));
      } else {
        var particle = xuancaiResolveParticle(c.particleType, c.isShiny, 0, 1);
        list.push({
          uid: uid,
          cardName: c.cardName,
          particleType: particle.type,
          particleName: particle.name,
          particleIcon: particle.icon,
          confName: c.isShiny ? "异色" : "",
          cardSvg: (R.renderCardSvg ? R.renderCardSvg("#3B82F6", "#81d156", particle.type, "袖珍") : "")
        });
      }
    });
    return order.map(function (name) {
      var sid = 0, iconUrl = "";
      for (var i = 0; i < state.handbooks.length; i++) {
        var hb = state.handbooks[i];
        if (hb && hb.petName === name) {
          sid = hb.petBaseId || 0;
          iconUrl = hb.petIcon || "";
          if (sid || iconUrl) break;
        }
      }
      return {
        petBaseId: sid,
        handbookId: "—",
        petName: name,
        petIcon: iconUrl || xuancaiResolvePetIcon(sid),
        cards: map.get(name)
      };
    }).sort(function (a, b) { return b.cards.length - a.cards.length; });
  }
  function xuancaiPetGroups() {
    if (isCardModeHandbooks()) return xuancaiCardModeGroups();
    var familyIndex = R.xuancaiFamilyIndex(Encyclopedia);
    var stageSet = R.xuancaiStageSet;
    var byId = new Map(Encyclopedia.map(function (t) { return [String(t.id), t]; }));
    var groupMap = new Map();
    (state.handbooks || []).forEach(function (hb) {
      var records = hb.records || hb.record || [];
      records.forEach(function (rec) {
        if (!rec) return;
        var baseId = rec.pet_base_id;
        if (baseId == null) return;
        var c = String(baseId), i = Number(baseId), r = i >= 1e5 ? Math.floor(i / 1e3) : i;
        var entry = byId.get(String(i)) || byId.get(String(r));
        if (!entry) return;
        var stage = familyIndex.stageById.get(String(entry.id)) || "";
        var stageOrder = familyIndex.stageOrderById.get(String(entry.id)) || 0;
        if (stage === "首领形态") return;
        var familyNo = familyIndex.familyNoById.get(String(entry.id)) || 0;
        var groupKey = familyNo > 0 && stageSet.has(stage) ? "fam-" + familyNo : "raw-" + c;
        var cards = [];
        (rec.glass_infos || []).forEach(function (gi) {
          var v = Number(gi.glass_value || 0), t = gi.glass_type != null ? gi.glass_type : 1;
          if (v > 0) { var card = parseGlass(v, t, false, gi.glass_extra); if (card) cards.push(card); }
        });
        (rec.shine_glass_infos || []).forEach(function (gi) {
          var v = Number(gi.glass_value || 0), t = gi.glass_type != null ? gi.glass_type : 1;
          if (v > 0) { var card = parseGlass(v, t, true, gi.glass_extra); if (card) cards.push(card); }
        });
        if (cards.length === 0) return;
        if (!groupMap.has(groupKey)) groupMap.set(groupKey, { cardsMap: new Map(), order: [] });
        var grp = groupMap.get(groupKey);
        cards.forEach(function (card) {
          var k = card.glassValue + "_" + card.particleType + "_" + (card.isShiny ? "shiny" : "norm");
          if (!grp.cardsMap.has(k)) { grp.cardsMap.set(k, []); grp.order.push(k); }
          grp.cardsMap.get(k).push({ stage: stage, stageOrder: stageOrder, petBaseId: baseId, handbookId: hb.handbook_id, petName: xuancaiResolvePetName(baseId), petIcon: xuancaiResolvePetIcon(baseId), card: card });
        });
      });
    });
    var result = [];
    groupMap.forEach(function (grp) {
      var cards = [];
      var best = null;
      grp.order.forEach(function (o) {
        var arr = R.xuancaiSortHelper(grp.cardsMap.get(o));
        var s = arr[0];
        if (!s) return;
        if (!best || (Number(s.stageOrder) || 0) > (Number(best.stageOrder) || 0)) best = s;
        cards.push(Object.assign({}, s.card, { uid: "uid_" + o.replace(/[^0-9a-zA-Z]/g, "_") }));
      });
      if (cards.length !== 0 && best) {
        result.push({ petBaseId: best.petBaseId, handbookId: best.handbookId, petName: best.petName, petIcon: best.petIcon, cards: cards });
      }
    });
    return result.sort(function (a, b) { return b.cards.length - a.cards.length; });
  }
  function xuancaiFiltered(groups) {
    var kw = state.xuancai.searchKeyword.trim().toLowerCase();
    var ft = state.xuancai.filterType;
    var out = [];
    groups.forEach(function (g) {
      var petHit = !kw || g.petName.toLowerCase().indexOf(kw) >= 0 || String(g.petBaseId).indexOf(kw) >= 0;
      var cards = g.cards.filter(function (c) {
        var textHit = !kw || petHit || c.cardName.toLowerCase().indexOf(kw) >= 0 ||
          (c.confName && c.confName.toLowerCase().indexOf(kw) >= 0) ||
          (c.particleName && c.particleName.toLowerCase().indexOf(kw) >= 0) ||
          (c.category && c.category.toLowerCase().indexOf(kw) >= 0);
        var typeHit = true;
        if (["sparkle", "heart", "diamond", "fatStar"].indexOf(ft) >= 0) typeHit = c.particleType === ft;
        else if (ft !== "all") typeHit = c.category === ft || c.season === ft || c.seasonName === ft;
        return textHit && typeHit;
      });
      if (cards.length > 0) out.push({ petBaseId: g.petBaseId, handbookId: g.handbookId, petName: g.petName, petIcon: g.petIcon, cards: cards });
    });
    return out;
  }
  function xuancaiFilterChips() {
    var groups = xuancaiPetGroups();
    var particles = { sparkle: 0, heart: 0, diamond: 0, fatStar: 0 };
    var colors = { "深蓝": 0, "绿": 0, "青": 0, "紫": 0, "粉": 0, "黄": 0 };
    var special = new Map();
    groups.forEach(function (g) {
      g.cards.forEach(function (c) {
        if (particles[c.particleType] !== undefined) particles[c.particleType]++;
        if (colors[c.category] !== undefined) colors[c.category]++;
        if (c.season && c.season !== "常规") special.set(c.category || c.seasonName || c.season, (special.get(c.category || c.seasonName || c.season) || 0) + 1);
      });
    });
    var chips = [{ val: "all", label: "全部", cls: "" }];
    [{ type: "sparkle", name: "四角星", icon: "✦" }, { type: "heart", name: "爱心", icon: "♥" }, { type: "diamond", name: "方片", icon: "◆" }, { type: "fatStar", name: "空心星", icon: "☆" }].forEach(function (p) {
      if (particles[p.type] > 0) chips.push({ val: p.type, label: p.icon + " " + p.name, cls: "particle-chip" });
    });
    [["深蓝", "#3b32cf"], ["绿", "#81d156"], ["青", "#3ed6d5"], ["紫", "#b869ed"], ["粉", "#e35770"], ["黄", "#f7ca23"]].forEach(function (c) {
      if (colors[c[0]] > 0) chips.push({ val: c[0], label: c[0], cls: "color-chip", dot: c[1] });
    });
    special.forEach(function (count, name) { chips.push({ val: name, label: name, cls: "special-chip" }); });
    return chips;
  }
  function renderXuancaiStats(groups) {
    var particles = { sparkle: 0, heart: 0, diamond: 0, fatStar: 0 };
    var colors = { "深蓝": 0, "绿": 0, "青": 0, "紫": 0, "粉": 0, "黄": 0 };
    var special = new Map();
    groups.forEach(function (g) {
      g.cards.forEach(function (c) {
        if (particles[c.particleType] !== undefined) particles[c.particleType]++;
        if (colors[c.category] !== undefined) colors[c.category]++;
        if (c.season && c.season !== "常规") special.set(c.category || c.seasonName || c.season, (special.get(c.category || c.seasonName || c.season) || 0) + 1);
      });
    });
    var html = '<div class="xuancai-stats" style="display:flex;flex-wrap:wrap;gap:.5rem;">';
    [{ type: "sparkle", name: "四角星", icon: "✦" }, { type: "heart", name: "爱心", icon: "♥" }, { type: "diamond", name: "方片", icon: "◆" }, { type: "fatStar", name: "空心星", icon: "☆" }].forEach(function (p) {
      if (particles[p.type] > 0) html += statPill(p.icon + " " + p.name + " " + particles[p.type]);
    });
    [["深蓝", "#3b32cf"], ["绿", "#81d156"], ["青", "#3ed6d5"], ["紫", "#b869ed"], ["粉", "#e35770"], ["黄", "#f7ca23"]].forEach(function (c) {
      if (colors[c[0]] > 0) html += statPill('<span class="chip-color-dot" style="background:' + c[1] + '"></span>' + c[0] + " " + colors[c[0]]);
    });
    special.forEach(function (count, name) { html += statPill("⭐ " + name + " " + count); });
    html += "</div>";
    return html;
    function statPill(inner) {
      return '<span style="display:inline-flex;align-items:center;gap:.25rem;background:#f8fafc;border:1px solid #e2e8f0;border-radius:999px;padding:.25rem .625rem;font-size:.6875rem;color:#475569;">' + inner + "</span>";
    }
  }
  function renderCardDetail(info) {
    var card = info.card;
    return '<div class="modal-overlay" data-action="close-card"><div class="card-modal-content">' +
      '<div class="modal-header"><div class="modal-title-wrap"><span class="modal-title">' + esc(card.fullName || card.cardName) + "</span></div><span class='modal-close' data-action='close-card'>×</span></div>" +
      '<div class="modal-card-preview" style="background-image:' + esc(card.cardSvg) + '"></div>' +
      '<div class="modal-detail-grid">' +
      '<div class="modal-info-item"><span class="modal-lbl">配色名称</span><span class="modal-val-bold">' + esc(card.cardName) + "</span></div>" +
      '<div class="modal-info-item"><span class="modal-lbl">所属赛季</span><span class="modal-val-bold">' + esc(card.seasonName || "常规") + "</span></div>" +
      '<div class="modal-info-item"><span class="modal-lbl">粒子特效</span><span class="modal-val-bold">' + esc(card.particleName || "—") + "</span></div>" +
      '<div class="modal-info-item"><span class="modal-lbl">所属精灵</span><span class="modal-val-pet"><img src="' + esc(info.group.petIcon) + '" class="val-pet-img" /><span class="modal-val-bold">' + esc(info.group.petName) + "</span></span></div>" +
      "</div>" +
      '<div class="modal-colors-sec"><span class="modal-sec-title">色彩方案 (16进制色值)</span><div class="color-swatches">' +
      '<div class="color-swatch" data-action="copy-color" data-color="' + esc(card.color1) + '"><span class="swatch-circle" style="background:' + esc(card.color1) + '"></span><div class="swatch-text"><span class="swatch-lbl">主色 (上部)</span><span class="swatch-val">' + esc(card.color1) + " 📋</span></div></div>" +
      '<div class="color-swatch" data-action="copy-color" data-color="' + esc(card.color2) + '"><span class="swatch-circle" style="background:' + esc(card.color2) + '"></span><div class="swatch-text"><span class="swatch-lbl">副色 (波浪)</span><span class="swatch-val">' + esc(card.color2) + " 📋</span></div></div>" +
      "</div></div>" +
      '<button class="btn-modal-close" data-action="close-card">关闭</button></div></div>';
  }

  // 炫彩色卡：粒子 / 颜色解析（与炫彩色卡页同一套取值口径）
  function xuancaiGetColorCategory(t) {
    var e = Number(t);
    return e >= 1 && e <= 6 ? { name: "深蓝", color: "#3b32cf" } :
      e >= 7 && e <= 12 ? { name: "绿", color: "#81d156" } :
      e >= 13 && e <= 18 ? { name: "青", color: "#3ed6d5" } :
      e >= 19 && e <= 24 ? { name: "紫", color: "#b869ed" } :
      e >= 25 && e <= 30 ? { name: "粉", color: "#e35770" } :
      e >= 31 && e <= 39 ? { name: "黄", color: "#f7ca23" } :
      { name: "常规", color: "#3B82F6" };
  }
  function xuancaiResolveParticle(t, isShiny, o, s) {
    if (o === 1000 || s === 1000) return { type: isShiny ? "sparkle" : "star", name: "黑白星芒", icon: "★" };
    if ((s === 2 && o >= 1 && o <= 4) || (s !== 1 && o >= 1 && o <= 4)) return { type: "moon", name: "S" + o + "专属粒子", icon: "🌙" };
    if (typeof t === "string") {
      var e = t.toLowerCase();
      if (e.indexOf("heart") >= 0 || e.indexOf("心") >= 0) return { type: "heart", name: "爱心", icon: "♥" };
      if (e.indexOf("diamond") >= 0 || e.indexOf("方") >= 0 || e.indexOf("菱") >= 0) return { type: "diamond", name: "方片", icon: "◆" };
      if (e.indexOf("fat") >= 0 || e.indexOf("空心") >= 0 || e.indexOf("镂空") >= 0 || e.indexOf("五角") >= 0) return { type: "fatStar", name: "空心星", icon: "☆" };
      if (e.indexOf("sparkle") >= 0 || e.indexOf("四角") >= 0) return { type: "sparkle", name: "四角星", icon: "✦" };
      if (e.indexOf("star") >= 0 || e.indexOf("星") >= 0) return { type: "star", name: "星芒", icon: "★" };
      if (e.indexOf("moon") >= 0 || e.indexOf("月") >= 0) return { type: "moon", name: "弯月", icon: "🌙" };
      if (e.indexOf("flower") >= 0 || e.indexOf("花") >= 0) return { type: "flower", name: "花朵", icon: "🌸" };
    }
    var n = Number(t);
    return n === 2 ? { type: "heart", name: "爱心", icon: "♥" } :
      n === 3 ? { type: "diamond", name: "方片", icon: "◆" } :
      n === 4 ? { type: "fatStar", name: "空心星", icon: "☆" } :
      { type: "sparkle", name: "四角星", icon: "✦" };
  }
  function parseGlass(t, glassType, isShiny, extra) {
    var n = Number(t) || 0, a = Number(glassType) || 1;
    if (n <= 0) return null;
    if (n === 1000 || a === 1000) {
      var bw = R.glassColors.find(function (x) { return x.name === "黑白"; }) || { color1: "#bebfb8", color2: "#272524" };
      var particle = xuancaiResolveParticle("star", isShiny, n, a);
      return {
        glassValue: n, glassType: a, isShiny: isShiny, colorId: 1000,
        cardName: "黑白", fullName: "黑白专属配色", confName: "黑白专属",
        season: "黑白专属", seasonName: "黑白专属", category: "黑白专属",
        color1: bw.color1, color2: bw.color2,
        particleType: particle.type, particleName: particle.name, particleIcon: particle.icon,
        cardSvg: R.renderCardSvg(bw.color1, bw.color2, particle.type, "黑白")
      };
    }
    if ((a === 2 && n >= 1 && n <= 4) || (a !== 1 && n >= 1 && n <= 4)) {
      var t2 = n;
      var seasonName = "S" + t2 + "赛季专属", season = "S" + t2 + "专属", category = "S" + t2 + "专属";
      var particle2 = xuancaiResolveParticle("moon", isShiny, n, a);
      var found = R.glassColors.find(function (x) { return x.name === "S" + t2 + "赛季"; }) || R.glassColors.find(function (x) { return x.name.indexOf("S" + t2) >= 0; });
      var c1 = found ? found.color1 : (t2 === 1 ? "#eebf31" : t2 === 2 ? "#b23a2b" : t2 === 3 ? "#eef285" : "#dae0ec");
      var c2 = found ? found.color2 : (t2 === 1 ? "#2e0d4a" : t2 === 2 ? "#360707" : t2 === 3 ? "#ffd3dc" : "#a6b5c8");
      return {
        glassValue: n, glassType: a, isShiny: isShiny, colorId: t2,
        cardName: category, fullName: "S" + t2 + "赛季 主题配色", confName: seasonName,
        season: season, seasonName: seasonName, category: category,
        color1: c1, color2: c2,
        particleType: particle2.type, particleName: particle2.name, particleIcon: particle2.icon,
        cardSvg: R.renderCardSvg(c1, c2, "moon", "S" + t2 + "赛季")
      };
    }
    var c = 1, i = n;
    if (n > 255) { var v = n >>> 20; if (v >= 1 && v <= 4) c = v; i = 65535 & n; }
    else if (n >= 1 && n <= 39) { i = n; c = 1; }
    if (extra && extra[3]) { var v2 = Number(extra[3]); if (v2 >= 1 && v2 <= 4) c = v2; }
    var particle3 = xuancaiResolveParticle(c, isShiny, n, a);
    var no = "No." + String(i).padStart(2, "0");
    var row = R.rocoDataRows && R.rocoDataRows.RocoDataRows ? R.rocoDataRows.RocoDataRows[String(i)] : null;
    var gs = R.glassColors.find(function (x) { return x.name === no; });
    var c1b = gs ? gs.color1 : (row ? row.ui_color_1 : "#3b32cf");
    var c2b = gs ? gs.color2 : (row ? row.ui_color_2 : "#81d156");
    var cat = xuancaiGetColorCategory(i).name;
    var k = row ? row.name : "";
    var fullName = k ? no + " " + k : no;
    return {
      glassValue: n, glassType: a, isShiny: isShiny, colorId: i,
      cardName: no, fullName: fullName, confName: k,
      season: "常规", seasonName: "常规配色", category: cat,
      color1: c1b, color2: c2b,
      particleType: particle3.type, particleName: particle3.name, particleIcon: particle3.icon,
      cardSvg: R.renderCardSvg(c1b, c2b, particle3.type, no)
    };
  }
  function xuancaiResolvePetName(t) {
    var e = String(t);
    if (R.HeightConfig[e] && R.HeightConfig[e].name) return R.HeightConfig[e].name;
    if (R.petNameMap[e]) return R.petNameMap[e];
    var o = state.pets.find(function (p) { return String(p.base_id || p.base_conf_id || p.conf_id) === e; });
    if (o && o.name) return o.name;
    var s = Number(t);
    if (s >= 1e5) s = Math.floor(s / 1e3);
    return R.HeightConfig[String(s)] && R.HeightConfig[String(s)].name ? R.HeightConfig[String(s)].name : "精灵 " + t;
  }
  /**
   * 色卡页的头像 URL。
   *
   * ⚠ 这里有两条来源，**优先用第一条**：
   *   ① 盒子里真有这只精灵 → 直接用它的 `icon_url`（引擎算好的，异色会走 icon_yise.png）；
   *   ② 盒子里没有（色卡来自图鉴/别人存档）→ 按 id 拼官方 CDN。
   *
   * ⚠⚠ 拼 URL 之前**必须确认这个 id 是真实精灵**：`handbooks` 里混着少量
   *   不是精灵的 id（如 4064 / 4085 / 13000 —— 既不在图鉴里也没有精灵条目），
   *   硬拼出来就是 404 → 界面上显示成默认图标（用户报的「载入不出来」）。
   *   判据：图鉴里查得到 **或** 本地精灵表里有 —— 两条都不中就返回占位图，
   *   不发起注定失败的请求。
   */
  function xuancaiResolvePetIcon(t) {
    var found = state.pets.find(function (p) { return String(p.base_id || p.base_conf_id || p.conf_id) === String(t); });
    if (found && found.icon_url) return found.icon_url;
    var e = Number(t);
    if (e >= 1e5) e = Math.floor(e / 1e3);
    if (!(e > 0)) return "./static/logo.png";
    // ② 按 id 拼 —— 先确认这确实是个精灵
    if (!isRealSpriteId(e) && !isRealSpriteId(String(t))) return "./static/logo.png";
    // 异色形态在色卡里是独立卡片，但头像按基础形态取（色卡本身已表达配色差异）
    return "https://game.gtimg.cn/images/rocom/rocodata/jingling/" + e + "/icon.png";
  }

  /**
   * 这个 id 是不是「官方 CDN 上真有图」的精灵。
   *
   * ⚠ 不能只查引擎的配置表 —— `HeightConfig` 里躺着一批**官方没出图**的 id
   *   （实测 4050~4114 整段、3700/3800/3900 段都是 404），拿它当判据会拼出必挂的 URL。
   * ⚠ 实测（2026-09-26）官方 CDN 的有效区间：
   *     · 3xxx —— 只覆盖到 ~3699（3700 起就 404）
   *     · 5xxx —— 5001 起有效（5000 本身 404）
   *     · 4000~4999 —— **整段没有图**，是环境/道具类 id 混进来的
   *   所以先按区间筛掉不可能有图的，再查表确认。
   */
  function isRealSpriteId(id) {
    if (id == null || id === "") return false;
    var s = String(id);
    var n = Number(s);
    if (Number.isFinite(n) && n >= 1e5) { n = Math.floor(n / 1e3); s = String(n); }
    if (!Number.isFinite(n) || n <= 0) return false;
    // ① 官方 CDN 上确定没有图的区间 —— 直接否掉，别发注定 404 的请求
    if (n >= 4000 && n <= 4999) return false;
    if (n >= 3700 && n <= 3999) return false;
    // ② 区间内再查表确认（图鉴 / 精灵 / 身高体重任一张表里有就算）
    if ((R.Encyclopedia || []).some(function (e) { return String(e.id) === s; })) return true;
    if (R.PetsConfig && R.PetsConfig[s]) return true;
    if (R.HeightConfig && R.HeightConfig[s]) return true;
    if (state.pets.some(function (p) { return String(p.base_id || p.base_conf_id || p.conf_id) === s; })) return true;
    return false;
  }
  function setXuancaiFilter(val) { state.xuancai.filterType = val; paintTab(); }
  function openCardDetail(uid) {
    var groups = xuancaiFiltered(xuancaiPetGroups());
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      for (var j = 0; j < g.cards.length; j++) {
        var c = g.cards[j];
        if (c.uid === uid) { state.xuancai.selectedCardInfo = { card: c, group: g }; paintTab(); return; }
      }
    }
  }

  // ================= 草系徽章模式 · 会话控制 =================

  /**
   * 提示音开关（**独立**于浏览器通知：两个都开就是「通知 + 声音」都来）。
   * ⚠ 打开时顺手放一次 —— 用户立刻能听到确认，也顺手把那一次「自动播放策略」的手势用掉
   *   （不然等第一次刷出精灵时才放，可能因为没交互而被拦）。
   */
  function toggleGrassSound() {
    var GT = R.grassTrial;
    if (!GT || typeof GT.setSound !== "function") return;
    var on = !GT.soundOn();
    GT.setSound(on);
    if (on && typeof GT.previewSound === "function") GT.previewSound();
    if (window.RocoToast) {
      window.RocoToast(on ? "提示音已开启：刷出没遇见过的精灵时响" : "提示音已关闭", "none");
    }
    paintTab();
  }

  /**
   * 浏览器通知开关。**允许关闭**（用户报过「开启通知好像不能关闭」）。
   * 打开时才申请权限；被拒 / 环境不支持就如实说明，且不把开关置成开。
   */
  function toggleGrassNotify() {
    var GT = R.grassTrial;
    if (!GT || typeof GT.setNotify !== "function") return;
    if (GT.notifyOn()) {
      GT.setNotify(false);
      if (window.RocoToast) window.RocoToast("浏览器通知已关闭", "none");
      paintTab();
      return;
    }
    GT.requestNotifyPermission(function (res) {
      var reason = (res && res.reason) || "error";
      if (res && res.ok) {
        GT.setNotify(true);
        if (window.RocoToast) window.RocoToast("浏览器通知已开启：刷出没遇见过的精灵时通知你", "none");
      } else if (reason === "denied") {
        if (window.RocoToast) window.RocoToast("浏览器通知被拒绝了：需要在浏览器/系统设置里允许本站通知", "none");
      } else if (reason === "unsupported") {
        if (window.RocoToast) window.RocoToast("当前环境不支持浏览器通知（可以用「开启提示音」代替）", "none");
      } else {
        if (window.RocoToast) window.RocoToast("没能打开浏览器通知，请稍后再试", "none");
      }
      paintTab();
    });
  }

  /**
   * 安卓端专用：游戏内悬浮提示开关（PC 上没有这个按钮）。
   *
   * 真正的申请权限 / 推送内容在 `android-bridge.js`（它订阅了 grassTrial.onChange），
   * 这里只翻开关 —— 翻完 notify() 会让它自己去补权限、推最新内容。
   */
  function toggleGrassOverlay() {
    var GT = R.grassTrial;
    if (!GT || typeof GT.setOverlay !== "function") return;
    var on = GT.setOverlay(!GT.overlayOn());
    if (window.RocoToast) {
      window.RocoToast(on
        ? "悬浮窗已开启：切到游戏即可看到本次「3 选 1」（没遇见过的是红色）"
        : "悬浮窗已关闭", "none");
    }
    paintTab();
  }

  /**
   * 结果页「⏹ 停止抓包并保存」。
   *
   * 为什么要放在结果页：草系徽章模式**不会自动停止**，而用户这时人就在结果页 ——
   * 让他为了停一次还得先回首页不方便。
   *
   * ⚠ 落盘走 captureSession.stopAndSave()，它挑「更全的那份」再存：
   *   本页是**中途接上 SSE** 的（cap-bridge 只补发 pcap 全局头、不重放历史），
   *   实时解析可能比首页/存储里少，直接拿本页的数据存会把好数据覆盖掉。
   *
   * 停止之后还要做两件事（用户要求）：
   *   ① **把「最全的那份」重新渲染到本页** —— 本页的引擎是靠中途接流慢慢攒的，
   *      停止那一刻它可能几乎是空的（背包 / 蛋仓 / 图鉴全 0），而首页解析好的那份
   *      就在存储里。不重载的话用户看到的是「停完反而啥都没有」。
   *   ② **清空「服务器下发」列表一次** —— 那是**一轮**的过程数据（进关卡时服务器推的），
   *      不是账号档案；不清的话下一轮还挂着上一轮的清单。
   *      「已遇见」是冒险日志下发的静态档案，**不清**。
   */
  function stopCaptureFromResult() {
    var CS = window.Roco.captureSession;
    if (!CS) { if (window.RocoToast) window.RocoToast("抓包会话模块未加载", "none"); return; }
    if (!CS.isActive()) { if (window.RocoToast) window.RocoToast("当前没有在抓包", "none"); return; }
    if (state.grassStopping) return;              // 防连点
    state.grassStopping = true;
    if (window.RocoToast) window.RocoToast("正在停止并解析...", "none");
    CS.stopAndSave({ toast: window.RocoToast }).then(function (res) {
      state.grassStopping = false;
      // ① 用「最全的那份」重刷本页（存储里那份是首页解析出来的完整数据）。
      //    ⚠ 「清空下发列表」不在这里做 —— 它归 stopAndSave 管（保存之后清一次，
      //      首页/结果页任何一条停止路径都一致）。
      reloadFullest().then(function () {
        paintTab();                                 // 重绘 → 按钮回到「未在抓包」
        if (res && res.ok && window.RocoConfirm) {
          window.RocoConfirm({
            title: "已停止抓包",
            // ⚠ 平台文案不一样：PC 落「运行目录」，安卓落手机（Downloads/Re工具箱）。
            content: "数据已保存：\n" + (res.path || res.filename || ""),
            confirmText: "知道了", cancelText: "关闭"
          });
        }
      });
    }).catch(function (e) {
      state.grassStopping = false;
      console.error("[result-ui] 停止抓包失败", e);
      if (window.RocoToast) window.RocoToast("停止抓包失败：" + ((e && e.message) || e), "none");
    });
  }

  /**
   * 把「最全的那份导出」重新读进来渲染（引擎 / localStorage / IndexedDB 三处挑最全）。
   *
   * ⚠ 必须走 fullestExportJson（异步、含 IndexedDB）：>5MB 的导出必然整份躺在 IndexedDB 里，
   *   只看 localStorage 会挑到本页那个几乎空的引擎数据。
   * ⚠ 只在「更全」时才覆盖当前渲染 —— 别把已经渲染好的数据换成更少的那份。
   */
  function reloadFullest() {
    var CS = window.Roco.captureSession;
    if (!CS || !CS.fullestExportJson) return Promise.resolve(false);
    return CS.fullestExportJson().then(function (s) {
      if (!s) return false;
      var d;
      try { d = JSON.parse(s); } catch (e) { return false; }
      if (R.isCombinedExport && R.isCombinedExport(d)) d = R.combinedToRaw(d);
      if (richnessOf(d) < currentRichness()) {
        console.log("[result-ui] 停止后重载：存储里那份比当前更少，保留当前渲染");
        return false;
      }
      // ⚠ 只换「项目数据」（精灵 / 盒子 / 蛋仓 / 图鉴 / …），**不碰草系状态**：
      //   本页内存里的草系状态是**本次实时**的，而导出里那份可能是更早某一刻的快照，
      //   importState 是整份替换 → 反而会把刚抓到的「已遇见」换成旧的。
      assignData(d);
      state.exportJson = s;
      render();
      console.log("[result-ui] 停止后已用「最全的那份」重载（" + (s.length / 1048576).toFixed(2) + " MB）");
      return true;
    }).catch(function (e) {
      console.error("[result-ui] 停止后重载失败", e);
      return false;
    });
  }

  /**
   * 返回首页。抓包还在进行时**先把数据写一份进存储**再走：
   * 首页返回后是重新加载的，它的实时解析从零开始（cap-bridge 不重放历史），
   * 等它在首页点「停止」时才有存储里这份更全的数据可存。
   */
  function leaveResult() {
    function go() { history.length > 1 ? history.back() : (location.href = "index.html"); }
    var CS = window.Roco.captureSession;
    if (CS && CS.isActive()) {
      // ⚠ 挑「最全的那份」必须能把 IndexedDB 里那份算进来（>5MB 导出必然在那儿），
      //   否则会把本页那个近乎空的引擎数据写进存储、把好数据覆盖掉。
      var picked = (CS.fullestExportJson ? CS.fullestExportJson() : Promise.resolve(CS.bestExportJson()));
      picked.then(function (jsonStr) {
        if (!jsonStr) { go(); return; }
        CS.persistExport(jsonStr).then(go).catch(go);
      }).catch(go);
      return;
    }
    go();
  }

  // ---------- 草系徽章模式下，让「其它页签」也拿到实时解析结果 ----------
  // 草系模式要一直抓着、首页不再自动停止/自动落盘，跳转后首页的 SSE 也断了 ——
  // 于是**本页的实时解析器就是唯一的解析方**。这里定期把引擎的实时结果取回来渲染，
  // 让「精灵盒子 / 蛋仓 / 炫彩色卡 / …」正常出数据，而不是停在跳转那一刻的空数据。
  var liveSig = "";
  var liveDrawnAt = 0;
  function pollLiveData() {
    if (!R.grassTrial || !R.grassTrial.isActive()) return;
    var cap = R.capture;
    if (!cap || typeof cap.getStats !== "function") return;
    var st = cap.getStats();
    var sig = [st.petsParsed, st.boxesParsed, st.eggsParsed, st.handbooksParsed,
      st.guluParsed, st.fruitsParsed, st.fashionsParsed, st.topicsParsed].join("|");
    if (sig === liveSig) return;                       // 数据没变，不动
    if (Date.now() - liveDrawnAt < 8000) return;        // 限流：整页重排别太频繁
    // ⚠ 整页重排会丢输入框焦点 —— 用户正在筛选框里打字时先跳过
    var ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
    var jsonStr = (typeof cap.getExportJson === "function" && cap.getExportJson()) || "";
    if (!jsonStr) return;
    liveSig = sig;
    liveDrawnAt = Date.now();
    try {
      var d = JSON.parse(jsonStr);
      if (R.isCombinedExport && R.isCombinedExport(d)) d = R.combinedToRaw(d);
      // ⚠⚠ 别让「实时的那份」把已经渲染好的全量数据**覆盖成更少**的：
      //   本页的实时解析器是中途接上流的（cap-bridge 只补发 pcap 全局头、不重放历史），
      //   跳转那一刻它几乎是空的 —— 无条件 assignData 会让「精灵盒子 / 蛋仓 / 图鉴」
      //   从满的变成空的（用户报过「result.html 没有实时解析其他项目的数据」）。
      //   判据取「不到当前一半」才算退化：正常的新增/小幅波动照旧采用，
      //   等用户在游戏里重新打开面板、引擎追平之后又自然恢复实时。
      if (richnessOf(d) * 2 < currentRichness()) {
        console.log("[result-ui] 实时数据比当前更少（" + richnessOf(d) + " < " + currentRichness() +
          " / 2），先不覆盖 —— 等引擎追平");
        return;
      }
      assignData(d);
      state.exportJson = jsonStr;
      // 在草系页签上时**不**整页重绘（那一页有自己的局部重绘，整页重排会丢滚动位置），
      // 但 state 已经刷新了 —— 用户切到别的页签时 paintTab() 直接就是新数据。
      if (state.currentTab !== "grass") render();
    } catch (e) { console.error("[result-ui] 实时数据渲染失败", e); }
  }

  // ================= 启动 =================
  appEl.addEventListener("click", handleClick);
  appEl.addEventListener("input", handleInput);
  loadData();
  // 草系徽章：初始化解析模块，并订阅实时更新（只在当前页签是它时局部重绘，
  // 避免每次刷怪都整页重排、丢滚动位置）
  if (R.grassTrial) {
    R.grassTrial.init();
    grassReady = true;
    R.grassTrial.onChange(function () {
      if (state.currentTab === "grass" && paintTab) paintTab();
    });
    // ⚠ 顺序：onChange 先注册，再导入文件里的草系数据 —— 否则 importState 里的 notify()
    //   没人接，「已遇见」要等用户切页签才出现。
    if (applyPendingGrass()) render();
    // 从首页开过来的草系徽章模式：跳转（location.href）会把首页的 SSE 断掉，
    // 但 cap-bridge 仍在抓。这里自己再订阅一条流接着收 —— 只订阅，不重启抓包。
    // 内部会先让引擎注册字节回调、并把 stats.isCapturing 置真（引擎有这道门禁）。
    if (R.grassTrial.isActive()) R.grassTrial.attachLive();
  }
  render();
  // 草系徽章模式下的「其它页签也实时更新」：轻量轮询引擎的实时统计（3s 一次，
  // 只有数据真的变了、且距上次重绘 ≥8s 才动 DOM，见 pollLiveData）
  setInterval(pollLiveData, 3000);

  // 调试出口：下划线前缀 = 内部实现，给自测脚本直接调用（不用等 3s 轮询）。
  // 别在业务里调 —— 正式路径只有 click 分发那一处。
  R._resultUi = {
    pollLiveData: pollLiveData,
    stopCaptureFromResult: stopCaptureFromResult,
    leaveResult: leaveResult,
    reloadFullest: reloadFullest,
    // 导航栏那两个按钮走的路径 —— 文件选择框没法脚本化，「清空」还要过确认弹窗，
    // 所以把真正的动作暴露出来（自测脚本直接调，别在业务里用）
    loadFromJsonText: loadFromJsonText,
    clearAllBrowserData: clearAllBrowserData,
    statusText: function () { return R.prettyJson(state.exportJson || "{}"); }
  };
})();
