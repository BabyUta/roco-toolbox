/**
 * 数据补丁：把 engine.js 里那些内置映射表修正 / 补齐成正确的样子。
 *
 * 【作用】
 *   引擎自带一批映射表（身高体重、图鉴、课题、色卡、蛋图…），它们只是打包快照，
 *   会有写错的、也会有缺的。这个文件在页面启动时把这些表修好。
 *   它**不动 engine.js**（引擎本体保持只读），只做「修正」和「补充」，
 *   不删除任何原有条目。
 *
 * 【要加 / 改数据，改哪里】
 *   ⚠ **不要往这个文件里塞数据** —— 这里只放合并逻辑。
 *   数据全在 `web/data/` 下，一张表一个文件（各自的添加方法见文件头部）：
 *     size-weight-patch.js   身高体重 · 自动生成
 *     size-fixes.js          身高体重 · 手工，优先
 *     encyclopedia-patch.js  图鉴 · 自动生成
 *     encyclopedia-fixes.js  图鉴 · 手工，优先
 *     gulu-ball-names.js     咕噜球名字
 *     glass-colors.js        炫彩色卡配色
 *     egg-icons.js           蛋图 · 手工覆盖
 *     topic-tasks.js         课题任务表 · 自动生成
 *     topic-skill-tasks.js   技能类课题用哪些技能
 *     topic-meta.js          课题文案 / 类别 / 奖励
 *   本文件读的就是这些表挂在 `R.*` 上的结果。
 *
 * 【加载位置】
 *   必须在 engine.js 之后、index-ui.js / result-ui.js 之前。
 */
(function () {
  "use strict";

  var R = window.Roco;
  if (!R) { console.warn("[data-patch] window.Roco 未就绪，补丁已跳过"); return; }

  // 控制台便利别名：引擎挂在 window 上的全局叫 `Roco`，但各数据文件头部与排查说明
  // 写的都是 `R.xxx`（R.sizeAudit() / R.petSid() / R.sizeInfoOf() …）。
  // 这里补一个 `window.R = window.Roco`，两种写法都能在控制台直接跑 ——
  // 否则照文档敲 `R.xxx` 会得到 "R is not defined"。
  window.R = R;

  // ---------------------------------------------------------------
  // 一、身高 / 体重修正
  // ---------------------------------------------------------------
  // 引擎自带的 HeightConfig / WeightConfig 是打包快照：一部分精灵还是占位值
  // [10, 100]（会让「大块头 / 小不点」判定完全失真），新精灵则常常整条继承了
  // 同进化链**最终形态**的数据（例：诅咒狼灵被写成银月狼王的 1.70~2.06M）。
  //
  // 数据在 web/data/size-weight-patch.js（自动生成，别手改；手工补录见 size-fixes.js）。
  // 单位：身高 = 厘米(cm)，体重 = 克(g)。
  //
  // ⚠ 引擎里还有一些 sid 仍是占位值，但它们的名字在任何数据表里都查不到
  //   （历史 / 内部条目，如 赤毛鸡仔、伊丽莎白、煤球憨憨）。**无源可补** ——
  //   不要凭感觉编数据，那只会让体型判断更不可信。
  var sizeApplied = 0;
  var autoSize = {};   // sid -> 自动补丁写入的 [身高, 体重]；手工表据此提示「冗余 / 覆盖」
  (function applySizeWeightPatch() {
    var patch = R.SIZE_WEIGHT_PATCH;
    if (!patch || typeof patch !== "object") return;
    Object.keys(patch).forEach(function (sid) {
      var v = patch[sid];
      if (!Array.isArray(v) || v.length < 2 || !Array.isArray(v[0]) || !Array.isArray(v[1])) return;
      var hc = R.HeightConfig && R.HeightConfig[sid];
      // 引擎配置里没有这条（新精灵：果实立方人 / 烈焰狂战士 / 满月砣 …）→ 建一条空壳。
      // 名字留空，引擎会退回宠物自己的名字（species_name = r2.name || e.name）。
      if (!hc && R.HeightConfig) {
        hc = R.HeightConfig[sid] = { name: "", egg_groups: [] };
      }
      if (hc) hc.height = v[0].slice();
      if (R.WeightConfig) R.WeightConfig[sid] = v[1].slice();
      autoSize[sid] = [v[0].slice(), v[1].slice()];
      sizeApplied++;
    });
  })();

  // ---- 客户端配置表（web/data/client-config.js 的 R.SIZE_WEIGHT_OFFICIAL）----
  // 来源与 size-weight-patch.js 不同：那份是小程序 v114 体测表，这份是**解包的客户端配置表**
  // （游戏 1.111.0.152 的 PETBASE_CONF），更全也更新。生成时**只收「项目没有这条 sid」
  // 与「项目值仍是占位 [10,100]」的**，所以在这里应用不会覆盖任何已有的真实值。
  // 顺序：v114 补丁 → 本表 → 手工表（size-fixes.js），后面的永远压得住前面的。
  // 单位同样是 cm / g。格式 `[身高, 体重]`，任一项为 `null` = 这条没有该项数据
  // （生成时已排除官方自己的占位值 [10,100] —— 那种等于没数据）。
  var okR = function (v) { return Array.isArray(v) && v.length === 2 && v[1] > v[0]; };
  // 新建条目时的基础名（R.PETBASE_NAMES）：引擎只在图鉴里也查得到时才兜底
  // （`species_name = r2.name || e.name`），图鉴里没有的那几只不补名就会显示空白。
  var OFFICIAL_NAMES = R.PETBASE_NAMES || {};
  var newShell = function (sid) {
    // 名字留空是本项目的老约定（引擎会退回宠物自己的名字）；这里是**更优先的一层**：
    // 官方配置表有基础名就用它，没有才留空。
    return { name: OFFICIAL_NAMES[sid] || "", egg_groups: [] };
  };
  var officialSizeApplied = 0;
  (function applyOfficialSizeWeight() {
    var patch = R.SIZE_WEIGHT_OFFICIAL;
    if (!patch || typeof patch !== "object") return;
    Object.keys(patch).forEach(function (sid) {
      var v = patch[sid];
      if (!Array.isArray(v)) return;
      var hh = okR(v[0]) ? v[0] : null, ww = okR(v[1]) ? v[1] : null;
      if (!hh && !ww) return;
      var hc = R.HeightConfig && R.HeightConfig[sid];
      if (!hc && R.HeightConfig) {
        hc = R.HeightConfig[sid] = newShell(sid);
      }
      if (!hc) return;
      if (hh) hc.height = hh.slice();
      if (ww && R.WeightConfig) R.WeightConfig[sid] = ww.slice();
      officialSizeApplied++;
    });
  })();

  // ---- 蛋组（R.EGG_GROUP_OFFICIAL）----
  // 引擎快照里新精灵的蛋组被**整批默认成了 [6]**（实测 16 条：诅咒狼灵 / 章脑丸 /
  // 云梦豚…官方其实是 [1] / [7,10] / [13]），另有一批精灵压根没有蛋组。
  // 这里按官方配置补齐 / 订正 —— 只写数字 id，中文名由引擎自己按 id 映射
  // （pet.egg_group_names 是引擎解析时算的，我们不用管）。
  var eggGroupApplied = 0, eggGroupFixed = 0;
  (function applyOfficialEggGroups() {
    var patch = R.EGG_GROUP_OFFICIAL;
    if (!patch || typeof patch !== "object" || !R.HeightConfig) return;
    Object.keys(patch).forEach(function (sid) {
      var groups = patch[sid];
      if (!Array.isArray(groups) || !groups.length) return;
      var hc = R.HeightConfig[sid];
      var wasEmpty = !hc || !Array.isArray(hc.egg_groups) || !hc.egg_groups.length;
      if (!hc) hc = R.HeightConfig[sid] = newShell(sid);
      hc.egg_groups = groups.slice();
      eggGroupApplied++;
      if (!wasEmpty) eggGroupFixed++;
    });
  })();

  // ---- 手工补录（web/data/size-fixes.js）—— 在自动补丁**之后**执行，所以永远优先 ----
  // 自动数据查不到的（名字在体测表 / 图鉴里都不存在）就写在那张表里。
  // 支持两种写法：按 name 匹配（作用于同名条目），或直接给 sid。
  // 给了 sid + name 时：条目不存在 → 用它当新条目的名字；已存在 → 把名字订正成它
  // （用来修「云梦豚-占位」这类引擎占位名）。
  //
  // ⚠ 手工表里如果写了自动数据**已经有**的条目，值一样就是「冗余备份」——
  //   本身无害，但自动数据更新时它**会优先**、不会自动跟着变，所以下面会提示一下。
  var manualApplied = 0, manualMissed = [], manualCreated = [], manualRenamed = [];
  var manualRedundant = [], manualOverridden = [];
  (function applyManualSizeFixes() {
    var list = R.SIZE_FIXES;
    if (!Array.isArray(list) || !list.length) return;
    var sidsOfName = {};
    Object.keys(R.HeightConfig || {}).forEach(function (sid) {
      var nm = R.HeightConfig[sid] && R.HeightConfig[sid].name;
      if (nm) (sidsOfName[nm] = sidsOfName[nm] || []).push(sid);
    });
    // 区间必须「上限 > 下限」，否则引擎的百分比公式分母为 0
    var okRange = function (v) {
      return Array.isArray(v) && v.length === 2 &&
        typeof v[0] === "number" && typeof v[1] === "number" && v[1] > v[0];
    };
    list.forEach(function (f) {
      if (!f) return;
      var label = f.name != null ? f.name : ("sid " + f.sid);
      var targets = f.sid != null ? [String(f.sid)] : (sidsOfName[f.name] || []);
      if (!targets.length) { manualMissed.push(label + "（查无此名）"); return; }
      // 只看「写了但写得不对」的字段：这样「身高写错、体重写对」不会静默吞掉身高
      var badFields = [];
      if (f.height === undefined && f.weight === undefined) badFields.push("height/weight 都没填");
      else {
        if (f.height !== undefined && !okRange(f.height)) badFields.push("height");
        if (f.weight !== undefined && !okRange(f.weight)) badFields.push("weight");
      }
      var hit = 0;
      targets.forEach(function (sid) {
        // 显式给了 sid、而配置里没有这条（新精灵、官方数据还没出）→ 建一条空壳，
        // 名字留空，引擎会退回宠物自己的名字（species_name = r2.name || e.name）
        if (f.sid != null && R.HeightConfig && !R.HeightConfig[sid]) {
          R.HeightConfig[sid] = { name: f.name || "", egg_groups: [] };
          manualCreated.push(sid + (f.name ? ":" + f.name : ""));
        } else if (f.sid != null && f.name && R.HeightConfig[sid] &&
                   R.HeightConfig[sid].name !== f.name) {
          // 条目已存在、又明确写了名字 → 订正名字（修引擎的「XX-占位」这类占位名）
          manualRenamed.push(sid + ":" + (R.HeightConfig[sid].name || "(空)") + "→" + f.name);
          R.HeightConfig[sid].name = f.name;
        }
        if (okRange(f.height) && R.HeightConfig[sid]) { R.HeightConfig[sid].height = f.height.slice(); hit++; }
        if (okRange(f.weight) && R.WeightConfig) { R.WeightConfig[sid] = f.weight.slice(); hit++; }
        // 和官方自动补丁比一比：值相同 = 冗余备份；不同 = 覆盖了官方值
        if (autoSize[sid]) {
          var sameH = JSON.stringify(autoSize[sid][0]) ===
            JSON.stringify(R.HeightConfig[sid] && R.HeightConfig[sid].height);
          var sameW = JSON.stringify(autoSize[sid][1]) ===
            JSON.stringify(R.WeightConfig && R.WeightConfig[sid]);
          (sameH && sameW ? manualRedundant : manualOverridden).push(sid);
        }
      });
      if (badFields.length) {
        manualMissed.push(label + "（" + badFields.join("、") + " 要写成 [下限,上限] 且上限>下限）");
      }
      if (hit) manualApplied++;
    });
    if (manualMissed.length) {
      console.warn("[data-patch] size-fixes.js 里有 " + manualMissed.length + " 条没生效：" +
        manualMissed.join("、"));
    }
    if (manualCreated.length) {
      console.log("[data-patch] size-fixes.js 新建了 " + manualCreated.length +
        " 条配置（原配置里没有的 sid）：" + manualCreated.join("、"));
    }
    if (manualRenamed.length) {
      console.log("[data-patch] size-fixes.js 订正了 " + manualRenamed.length +
        " 条名字：" + manualRenamed.join("、"));
    }
    if (manualRedundant.length) {
      console.log("[data-patch] size-fixes.js 里有 " + manualRedundant.length +
        " 条与自动数据的值**相同**（冗余备份，删掉也不影响当前显示；" +
        "但自动数据更新后它们会优先、不会自动跟着变）：" + manualRedundant.join("、"));
    }
    if (manualOverridden.length) {
      console.log("[data-patch] size-fixes.js 有 " + manualOverridden.length +
        " 条**覆盖**了自动数据的值：" + manualOverridden.join("、"));
    }
  })();

  /**
   * 排查用：列出「身高或体重仍是占位值 [10,100]」的条目 —— 也就是还需要手工补数据的。
   * 结果页控制台里跑 `R.sizeAudit()`；带关键字可过滤，如 `R.sizeAudit("赤毛")`。
   */
  R.sizeAudit = function (keyword) {
    var H = R.HeightConfig || {}, W = R.WeightConfig || {};
    return Object.keys(H).filter(function (sid) {
      var ph = JSON.stringify(H[sid] && H[sid].height) === "[10,100]" ||
        JSON.stringify(W[sid]) === "[10,100]";
      if (!ph) return false;
      if (!keyword) return true;
      return String(H[sid] && H[sid].name).indexOf(String(keyword)) >= 0;
    }).map(function (sid) {
      return { sid: sid, name: (H[sid] && H[sid].name) || "", height: H[sid] && H[sid].height, weight: W[sid] };
    });
  };

  /** 查某个精灵名对应的 sid（手工补录要写 sid 的情况） */
  R.petSid = function (name) {
    var H = R.HeightConfig || {};
    return Object.keys(H).filter(function (sid) { return H[sid] && H[sid].name === name; });
  };

  /** 看某只精灵当前生效的身高/体重（cm / g），确认手填有没有生效 */
  R.petSize = function (name) {
    var H = R.HeightConfig || {}, W = R.WeightConfig || {};
    return Object.keys(H).filter(function (sid) { return H[sid] && H[sid].name === name; })
      .map(function (sid) {
        return { sid: sid, name: name, height: H[sid].height, weight: W[sid] };
      });
  };

  // ---------------------------------------------------------------
  // 一·五、按【修正后】的配置重算身高 / 体重百分比与体型
  // ---------------------------------------------------------------
  // ⚠ **必须重算**，不能直接用 pet 上现成的 height_percent / weight_percent /
  //   size_medal_name —— 那三个字段是引擎在「解析抓包那一刻」用它**自己那份（未修正的）**
  //   配置算好、写死在 pet 上的；本文件改了配置，它们也不会跟着变。
  //   结果就是「数据补对了、页面还是显示 0%」。
  //   所以展示统一走 `R.sizeInfoOf(pet)` / `R.sizeMedalOf(pet)`，由这里按修正后的区间重算。
  //
  // 规则与引擎一致：percent = clamp((值 - 下限) / (上限 - 下限) * 100, 0, 100)
  //   体型只看体重：≥ 98 大块头，≤ 2 小不点，其余不标。
  //   （公式要求 上限 > 下限，这也是区间必须写成 [小, 大] 的原因）
  var SIZE_BIG = "大块头", SIZE_SMALL = "小不点";

  /** 精灵对象 -> 图鉴 id（取值顺序与 result-ui 的 petSpeciesId 一致）*/
  function petSidOf(pet) {
    var raw = pet.base_conf_id != null ? pet.base_conf_id
      : pet.base_id != null ? pet.base_id
      : pet.conf_id != null ? pet.conf_id
      : pet.baseId != null ? pet.baseId : pet.speciesPetId;
    if (raw == null) return null;
    var id = Number(raw);
    if (!Number.isFinite(id) || id <= 0) return null;
    return id >= 1e5 ? Math.floor(id / 1e3) : id;
  }

  /** 精灵对象 -> 身高（厘米）；解析不出返回 null。
   *  抓包的原始形态是字符串 `"1.66M"`，引擎另外给了 heightCm / height_m；
   *  合并导出里的裸数字是**米**（见 buildCombinedExport），这里按大小自动区分。*/
  function petCmOf(pet) {
    if (pet.heightCm != null && Number.isFinite(Number(pet.heightCm))) return Number(pet.heightCm);
    if (pet.height_m != null && Number.isFinite(Number(pet.height_m))) return 100 * Number(pet.height_m);
    var h = pet.height;
    if (typeof h === "number") return Number.isFinite(h) ? (h < 10 ? h * 100 : h) : null;
    var s = String(h == null ? "" : h);
    var m = /([\d.]+)/.exec(s);
    if (!m) return null;
    var n = Number(m[1]);
    if (!Number.isFinite(n)) return null;
    return /[mM]/.test(s) ? n * 100 : n;      // "1.66M" → 166
  }

  /** 精灵对象 -> 体重（克）；解析不出返回 null。裸数字是**千克**。*/
  function petGramOf(pet) {
    if (pet.weightGrams != null && Number.isFinite(Number(pet.weightGrams))) return Number(pet.weightGrams);
    if (pet.weight_kg != null && Number.isFinite(Number(pet.weight_kg))) return 1000 * Number(pet.weight_kg);
    var g = pet.weight;
    if (typeof g === "number") return Number.isFinite(g) ? (g < 100 ? g * 1000 : g) : null;
    var s = String(g == null ? "" : g);
    var m = /([\d.]+)/.exec(s);
    if (!m) return null;
    var n = Number(m[1]);
    if (!Number.isFinite(n)) return null;
    return /[kK]/.test(s) ? n * 1000 : n;     // "8.862KG" → 8862
  }

  /** 百分比：clamp((值 - 下限) / (上限 - 下限) * 100, 0, 100)；区间无效返回 null */
  function ratioPct(v, range) {
    if (v == null || !Array.isArray(range) || !(Number(range[1]) > Number(range[0]))) return null;
    var r = (v - Number(range[0])) / (Number(range[1]) - Number(range[0])) * 100;
    return Math.round(Math.max(0, Math.min(100, r)) * 1e4) / 1e4;
  }

  /**
   * 按当前（已修正的）配置重算体测信息 —— 结果页的身高 / 体重百分比与体型奖牌都用它。
   * 返回 `{ heightPercent, weightPercent, sizeMedalName }`，算不出的项为 null。
   * 体型奖牌规则与引擎一致：只看体重百分比，≤2 → 小不点，≥98 → 大块头，其余 null。
   */
  R.sizeInfoOf = function (pet) {
    if (!pet) return { heightPercent: null, weightPercent: null, sizeMedalName: null };
    var sid = petSidOf(pet);
    var key = sid != null ? String(sid) : "";
    var hc = R.HeightConfig && R.HeightConfig[key];
    var wc = R.WeightConfig && R.WeightConfig[key];
    var hp = ratioPct(petCmOf(pet), hc && hc.height);
    var wp = ratioPct(petGramOf(pet), wc);
    var medal = wp == null ? null : (wp <= 2 ? SIZE_SMALL : (wp >= 98 ? SIZE_BIG : null));
    return { heightPercent: hp, weightPercent: wp, sizeMedalName: medal };
  };

  /** 体型奖牌（按修正后的配置重算）：""=普通或算不出，算不出时才退回精灵自带字段 */
  R.sizeMedalOf = function (pet) {
    if (!pet) return "";
    var i = R.sizeInfoOf(pet);
    if (i && i.weightPercent != null) return i.sizeMedalName || "";
    return pet.size_medal_name || "";
  };

  // ---------------------------------------------------------------
  // 二、图鉴字段修正
  // ---------------------------------------------------------------
  // 数据在 web/data/encyclopedia-fixes.js（手工维护）。
  // 这一段只负责把它套到 R.Encyclopedia 上 —— 加数据请改那个文件，别改这里。
  var ENC_FIXES = R.ENC_FIXES || [];

  // ---------------------------------------------------------------
  // 二·五、先用自动数据补齐引擎那份旧快照
  // ---------------------------------------------------------------
  // 引擎自带的 R.Encyclopedia 是打包快照，条目会缺、字段会旧。
  // 数据在 web/data/encyclopedia-patch.js（自动生成）。
  //
  // ⚠ 必须**先于**上面的 ENC_FIXES 执行 —— 手工表是人工核对过的、优先级最高，
  //   顺序反过来会被自动数据盖回旧值。
  var v114Applied = null;
  (function applyV114Encyclopedia() {
    var patch = R.ENCYCLOPEDIA_PATCH;
    if (!Array.isArray(R.Encyclopedia) || !Array.isArray(patch) || !patch.length) return;
    var byId = {};
    R.Encyclopedia.forEach(function (e, i) { byId[String(e.id)] = i; });
    var added = 0, updated = 0;
    patch.forEach(function (p) {
      if (!p || p.id == null) return;
      var k = String(p.id);
      var i = byId[k];
      if (i === undefined) { R.Encyclopedia.push(p); byId[k] = R.Encyclopedia.length - 1; added++; }
      else {
        // 已有的条目：只在字段真的有变化时覆盖，旧记录独有的字段保留
        var row = R.Encyclopedia[i], changed = false;
        Object.keys(p).forEach(function (f) {
          if (JSON.stringify(row[f]) === JSON.stringify(p[f])) return;
          row[f] = p[f]; changed = true;
        });
        if (changed) updated++;
      }
    });
    v114Applied = { added: added, updated: updated };
  })();

  var encApplied = 0, encCreated = [], encMissed = [];
  if (Array.isArray(R.Encyclopedia)) {
    var byId = {};
    R.Encyclopedia.forEach(function (r) { byId[r.id] = r; });
    ENC_FIXES.forEach(function (f) {
      if (!f || f.id == null) return;
      var row = byId[f.id];
      if (!row) {
        // 图鉴里根本没有这个 id —— 只要带 name 就当成「手写新增一只精灵」。
        // 用途：新精灵的自动数据还没出时，整条自己写在这里。
        // 字段含义与 R.Encyclopedia 的条目一致（见 data/encyclopedia-fixes.js 头部示例）。
        if (!f.patch || f.patch.name == null) {
          encMissed.push((f.name || ("id " + f.id)) +
            "（图鉴里没有这个 id，新增条目时 patch 里必须带 name）");
          return;
        }
        row = { id: f.id };
        R.Encyclopedia.push(row);
        byId[f.id] = row;
        encCreated.push(f.id + ":" + f.patch.name);
      }
      Object.keys(f.patch).forEach(function (k) { row[k] = f.patch[k]; });
      encApplied++;
    });
    if (encMissed.length) {
      console.warn("[data-patch] encyclopedia-fixes.js 里有 " + encMissed.length +
        " 条没生效：" + encMissed.join("、"));
    }
    if (encCreated.length) {
      console.log("[data-patch] encyclopedia-fixes.js 新建了 " + encCreated.length +
        " 条图鉴条目（引擎里没有的 id）：" + encCreated.join("、"));
    }
  }

  // ---------------------------------------------------------------
  // 三、装扮图标 URL 兜底规则
  // ---------------------------------------------------------------
  // 目的：装扮图标不必依赖映射表 —— **id 的位数就唯一决定资源类型**：
  //     2~3 位   -> beauty（发型 / 面部组件）
  //     6 位     -> bonds （华丽徽章）
  //     8 位以上 -> items （服装部件）
  // 映射表里查不到名字的装扮，仍能凭 id 拼出图标地址，不至于退化成一个占位 emoji。
  // ⚠ 基址是第三方 wiki（非官方）。要换域名只改下面这个常量。
  var FASHION_ICON_BASE =
    "https://wegame.shallow.ink/api/v1/resources/wiki/assets/fashion/";

  function fashionIconUrl(id) {
    var s = String(id == null ? "" : id).trim();
    if (!/^\d+$/.test(s)) return "";
    var kind = s.length <= 3 ? "beauty" : s.length === 6 ? "bonds" : "items";
    return FASHION_ICON_BASE + kind + "/" + s + ".png";
  }

  R.fashionIconUrl = fashionIconUrl;

  // ---------------------------------------------------------------
  // 三·四、装扮名字兜底（客户端配置表）
  // ---------------------------------------------------------------
  // 抓包里的装扮条目大部分自带 name / type_name / suit_name，但**有 35 件是空的**
  // （实测 3 份抓包 / 407 件装扮），界面只能显示成裸 id + 一个「未识别」标签。
  // 官方客户端 FASHION_ITEM_CONF 有全部 1724 件的名字与部位，这里做兜底。
  //
  // 数据在 web/data/client-config.js 的 R.FASHION_ITEMS：`id -> [名, 部位, 套装名]`。
  // ⚠ 只做**兜底**：抓包自带的字段永远优先，这里只在缺的时候补。
  // ⚠ 图标不在这里管 —— 装扮图标另有来源（见上面 fashionIconUrl），
  //   本表**不带任何图片地址**。
  var FASHION_ITEMS = R.FASHION_ITEMS || {};

  /** 取一件装扮的 [名, 部位, 套装名]；查不到返回 null（调用方自行兜底成 id）*/
  R.fashionInfo = function (id) {
    if (id == null) return null;
    var v = FASHION_ITEMS[String(id)];
    return Array.isArray(v) ? v : null;
  };

  /**
   * 把抓包给的装扮条目补全成统一形状（渲染与分组共用一套口径，避免两处不一致）。
   * 优先级：抓包自带字段 > 官方配置表 > 原样（名退化成 id）。
   */
  R.normalizeFashion = function (item) {
    item = item || {};
    var fi = R.fashionInfo(item.id);
    return {
      id: item.id,
      name: item.name || (fi && fi[0]) || "",
      type_name: item.type_name || (fi && fi[1]) || "",
      suit_name: item.suit_name || (fi && fi[2]) || "",
      icon: item.icon || ""
    };
  };

  // ---------------------------------------------------------------
  // 三·五、咕噜球名称补全
  // ---------------------------------------------------------------
  // 抓包数据里个别咕噜球「有 itemConfId 但没有 name」，界面只能显示成「未知球 100983」。
  // 这里按 itemConfId 查名字补上。
  // 加数据：往 web/data/gulu-ball-names.js 加一条 `itemConfId: "球名"`，两端自动生效。
  var GULU_BALL_NAMES = R.GULU_BALL_NAMES || {};

  /** itemConfId -> 球名；查不到返回空串 */
  R.guluBallName = function (itemConfId) {
    if (itemConfId == null) return "";
    return GULU_BALL_NAMES[String(itemConfId)] || "";
  };

  /**
   * 取一个咕噜球最合适的显示名（渲染与导出共用同一套逻辑，避免两边不一致）：
   *   1. 先按 itemConfId 查补全表（修掉「未知球 100983」这类）
   *   2. 再用抓包数据里原本的 name
   *   3. 都没有才退化成「未知球 <id>」
   */
  R.resolveGuluBallName = function (ball) {
    ball = ball || {};
    var byId = R.guluBallName(ball.itemConfId);
    if (byId) return byId;
    if (ball.name) return String(ball.name);
    return ball.itemConfId != null ? "未知球 " + ball.itemConfId : "未知球";
  };

  // ---------------------------------------------------------------
  // 三·三、技能名补全（客户端配置表）
  // ---------------------------------------------------------------
  // 引擎自带的 R.SkillNames 是打包快照，只有 553 条；官方客户端 SKILL_CONF 有 1988 条技能。
  // 缺的后果（实测抓包 3 份 / 1203 只宠物）：
  //   · 196 个技能 id 在宠物身上出现过，但表里查不到名字 → 技能槽显示空白；
  //   · 课题「使用 N 次〈技能〉」里 25 个技能名反查不到 id（skillNameToId）→ id 落成空串。
  // 补进官方那批（只补引擎没有的 id，已有的绝不覆盖）。
  //
  // 数据在 web/data/client-config.js 的 R.SKILL_NAMES_PATCH（自动生成）。
  // ⚠ 必须**就地合并**进 R.SkillNames —— result-ui.js 在加载时就把这个对象抓走了
  //   （`var SkillNames = R.SkillNames`），整个替换成新对象会让它拿到旧的那份。
  var skillNameAdded = 0;
  (function mergeSkillNames() {
    var patch = R.SKILL_NAMES_PATCH;
    var tbl = R.SkillNames;
    if (!patch || typeof patch !== "object" || !tbl || typeof tbl !== "object") return;
    Object.keys(patch).forEach(function (id) {
      if (tbl[id]) return;                 // 引擎已有 → 不覆盖
      var nm = patch[id];
      if (!nm) return;
      tbl[id] = nm;
      skillNameAdded++;
    });
  })();

  // ---------------------------------------------------------------
  // 三·五、课题图鉴快照补全（不补，新精灵的课题进度会被引擎整条丢掉）
  // ---------------------------------------------------------------
  // 引擎里的课题图鉴表 TopicHandbooks.topicHandbooksById 只有序号 1~442；
  // 而服务器下发的课题快照正是按**这个序号**索引的 —— 序号在表里查不到，
  // 引擎就把整条数据 `return` 掉（engine.js 里 `if (!s3 || !t3) return;`）。
  //
  // 后果：游戏新加的精灵（序号 443 往后）**即使玩家已经做完了课题**，
  // `state.topicList` / `state.topics` 里也一条都没有，前端一律显示「未完成」。
  //
  // 这里用任务表的精灵名表（R.TOPIC_SPRITE_NAMES，同一套序号空间）把缺的序号补上名字。
  // ⚠ 两条硬约束，动这段之前先看明白：
  //   ① **只补快照里没有的序号**。442 以内两套表的命名有 52 处不同
  //      （快照写「鸭吉吉_蓬松的样子」，任务表写「鸭吉吉」），覆盖会破坏匹配；
  //   ② **只挂 archiveKey，不挂 topics**。不要编造「每题要求多少个」——
  //      完成判定只信服务器自己的标记（字段 6 == 1）。
  var topicHbFilled = 0, topicHbRange = "";
  (function fillTopicHandbooksExtra() {
    var th = R.TopicHandbooks, names = R.TOPIC_SPRITE_NAMES;
    if (!th || !th.topicHandbooksById || !names) return;
    var extra = {}, lo = null, hi = null;
    Object.keys(names).forEach(function (hbId) {
      if (th.topicHandbooksById[hbId]) return;      // 快照已有 → 绝不覆盖
      var nm = names[hbId];
      if (!nm) return;
      extra[hbId] = { archiveKey: String(nm) };
      var n = Number(hbId);
      if (lo === null || n < lo) lo = n;
      if (hi === null || n > hi) hi = n;
    });
    topicHbFilled = Object.keys(extra).length;
    if (!topicHbFilled) return;
    th.topicHandbooksByIdExtra = extra;
    topicHbRange = lo + "~" + hi;
  })();

  // ---------------------------------------------------------------
  // 三·六、课题（topic）元数据
  // ---------------------------------------------------------------
  // 抓包得到的课题只有一个编号（`"迪莫:1" => true`），靠图鉴表能知道「这只精灵有
  // 几道课题」，但**看不出第 N 题要做什么、给什么奖励**。
  // 这里补上「编号 → 中文题目 + 奖励」的映射，结果页的课题 tab 直接用。
  //
  // 加数据 / 改文案：改 web/data/topic-meta.js（见该文件头部）。
  // 奖励代号：exp 魔法经验 / crystal 分光水晶 / star 许愿星 / soul 灵魂环印 /
  //           fruit 精灵果实 / recipe 技能书 / point 课题点数
  var TOPIC_META = R.TOPIC_META || {};

  // label 用于汇总（写得全一点），short 用于每条课题右侧（要省地方）
  // 数据在 web/data/topic-meta.js
  var TOPIC_REWARD_LABELS = R.TOPIC_REWARD_LABELS || {};

  // ---------------------------------------------------------------
  // 筛选规则：按「类别」而不是「题号」
  // ---------------------------------------------------------------
  // ⚠ 题号**因精灵而异** —— 迪莫的技能题是 5/6、鸭吉吉是 8/9/10、月亮砣是 7/8/9。
  //   所以「按题号筛选」是错的：面板上写「捕捉 20 只精灵」的那个条件，
  //   在月亮砣身上其实会选中它的第 5 题（形态）。
  //   类别（category）才是全局一致的语义 —— 按它筛选，选项与结果才对得上。
  //
  // 类别的**显示顺序**在 web/data/topic-meta.js 的 TOPIC_CATEGORY_ORDER 里。
  // 数据在 web/data/topic-meta.js
  var TOPIC_CATEGORY_ORDER = R.TOPIC_CATEGORY_ORDER || [];
  // 面板上的一句话说明（与具体精灵无关）
  // 数据在 web/data/topic-meta.js
  var TOPIC_CATEGORY_HINT = R.TOPIC_CATEGORY_HINT || {};

  /** 课题类别（全量、固定顺序） */
  R.topicCategories = function () { return TOPIC_CATEGORY_ORDER.slice(); };
  /** 类别 -> 面板说明；未知类别返回空串 */
  R.topicCategoryHint = function (cat) { return TOPIC_CATEGORY_HINT[String(cat)] || ""; };

  /** 课题编号 -> 元数据；没收录的返回 null（调用方自行兜底） */
  R.topicMeta = function (id) {
    return TOPIC_META[Number(id)] || null;
  };

  /**
   * 课题编号 -> 中文题目。
   * ctx.petName 填「精灵名」，ctx.count 填该题的要求数量；
   * ctx.skill 只在第 11 题用（「使用 N 次〈技能〉」）。没收录的编号退化成「课题 N」。
   */
  R.topicDesc = function (id, ctx) {
    var meta = TOPIC_META[Number(id)];
    if (!meta) return "课题 " + id;
    ctx = ctx || {};
    return meta.desc
      .replace("{pet}", ctx.petName || "该精灵")
      .replace("{count}", ctx.count != null ? String(ctx.count) : "N")
      .replace("{skill}", ctx.skill || "技能");
  };

  /**
   * 课题编号 -> 奖励列表 [{ key, label, short, count }]。
   * label / short 查不到就退回 key 本身，保证不会渲染出 undefined。
   */
  R.topicRewards = function (id, ctx) {
    var meta = TOPIC_META[Number(id)];
    if (!meta) return [];
    // 第 11 题的技能石 / 技能书要带属性（哪个系的）：技能自带属性优先，
    //   技能没写就用精灵主属性。写法见 web/data/topic-meta.js 里第 11 题的奖励。
    var attr = ctx && ctx.attr ? String(ctx.attr) : "";
    return meta.rewards.map(function (r) {
      var names = TOPIC_REWARD_LABELS[r[0]] || { label: r[0], short: r[0] };
      var withAttr = attr && (r[0] === "skillStone" || r[0] === "skillRecipe");
      return {
        key: r[0],
        label: withAttr ? names.label + "·" + attr : names.label,
        short: withAttr ? names.short + "·" + attr : names.short,
        attr: withAttr ? attr : "",
        count: r[1]
      };
    });
  };

  /** 把一组奖励聚合成「文字」——用于每条课题右侧，例如「经验150 · 点数5」 */
  R.topicRewardText = function (id, ctx) {
    return R.topicRewards(id, ctx).map(function (r) {
      return r.short + (r.count > 1 ? "×" + r.count : "");
    }).join(" · ");
  };

  // ---------------------------------------------------------------
  // 三·七、第 11 题「使用 N 次技能」
  // ---------------------------------------------------------------
  // 这道题与别的不同：**技能因精灵而异**。迪莫是「使用 1 次闪光 / 光刃」，
  // 魔力猫是「使用 2 次棘突 / 3 次光合作用」…… 所以题号 11 下面挂着 N 条子任务，
  // 每条有自己的（次数, 技能名），还可能带一个属性（技能石 / 技能书用哪个属性的图标）。
  //
  // 数据在 web/data/topic-skill-tasks.js（手工维护）。
  //
  // ⚠ 两个已知限制 —— 实际效果是「能显示，但可能标错」，别当权威：
  //   1. 抓包记录里**没有技能字段**（只有 进度 / 任务id / 题号 / 完成），所以只能按
  //      「同一只精灵出现的第 N 条题号 11」与技能表**按顺序配对**，顺序错就配错。
  //   2. 这张表的题序与当前游戏版本不完全一致（技能名可靠，顺序未必对得上）。
  //
  // ⚠ 不要往引擎的课题图鉴表里补条目 —— 引擎只认服务器给的题号，
  //   补条目会造出游戏里根本不存在的题。
  var TOPIC_SKILL_TASKS = R.TOPIC_SKILL_TASKS || {};

  /** 「鸭吉吉_蓬松的样子」-> 「鸭吉吉」：技能表是按基础名字记的 */
  R.topicBaseName = function (name) {
    return String(name == null ? "" : name).split("_")[0];
  };

  /** 某只精灵的第 11 题技能表 [[次数, 技能名, 属性?], ...]；没有就返回 null */
  R.topicSkillTasks = function (name) {
    return TOPIC_SKILL_TASKS[R.topicBaseName(name)] || null;
  };

  // ---------------------------------------------------------------
  // 三·八、课题奖励：按**类别**给，不按题号
  // ---------------------------------------------------------------
  // 题号是「该精灵任务清单里的第几条」，因精灵而异（迪莫的技能题是 5/6、
  // 鸭吉吉是 8/9/10、月亮砣是 7/8/9）；**类别**才是稳定的。
  // 所以奖励一律挂到类别上，题号怎么变都不会错。
  // 数据在 web/data/topic-meta.js 的 TOPIC_CATEGORY_REWARDS。
  var TOPIC_CATEGORY_REWARDS = R.TOPIC_CATEGORY_REWARDS || {};

  /**
   * 按类别取奖励。ctx.attr 只对「技能」类有意义（技能石/技能书是哪个属性的）。
   */
  R.topicRewardsByCategory = function (cat, ctx) {
    var list = TOPIC_CATEGORY_REWARDS[String(cat || "")];
    if (!list) return [];
    var attr = ctx && ctx.attr ? String(ctx.attr) : "";
    return list.map(function (r) {
      var names = TOPIC_REWARD_LABELS[r[0]] || { label: r[0], short: r[0] };
      var withAttr = attr && (r[0] === "skillStone" || r[0] === "skillRecipe");
      return {
        key: r[0],
        label: withAttr ? names.label + "·" + attr : names.label,
        short: withAttr ? names.short + "·" + attr : names.short,
        attr: withAttr ? attr : "",
        count: r[1]
      };
    });
  };

  /** 按类别取奖励文字，如「技能石·萌 · 技能书·萌 · 点数×10」 */
  R.topicRewardTextByCategory = function (cat, ctx) {
    return R.topicRewardsByCategory(cat, ctx).map(function (r) {
      return r.short + (r.count > 1 ? "×" + r.count : "");
    }).join(" · ");
  };

  /** 按类别取奖励的完整说明（悬停用） */
  R.topicRewardTitleByCategory = function (cat, ctx) {
    return R.topicRewardsByCategory(cat, ctx).map(function (r) {
      return r.label + (r.count > 1 ? " ×" + r.count : " ×1");
    }).join("、");
  };

  /**
   * 取某只精灵的**全部**任务：`[[题号, 类别, 内容, 备注?], ...]`；查不到返回 null。
   * 与 [topicTaskOf] 同源，区别是取整张表 —— 供「服务器没下发清单时按任务表铺题」用。
   */
  R.topicTasksOf = function (archiveKey) {
    var id = hbIdByArchiveKey(archiveKey);
    if (id == null) return null;
    var list = R.TOPIC_TASKS ? R.TOPIC_TASKS[id] : null;
    return Array.isArray(list) ? list : null;
  };

  /**
   * 查某只精灵某题号的任务定义：`[题号, 类别, 内容, 备注?]`。
   * 数据在 `data/topic-tasks.js`，按 **图鉴 id** 索引 ——
   * 同一进化链的形态共享同一张任务表。
   * 查不到返回 null（游戏新加的题，那张表还没有）。
   */
  R.topicTaskOf = function (archiveKey, tid) {
    var list = R.topicTasksOf(archiveKey);
    if (!list) return null;
    for (var i = 0; i < list.length; i++) {
      if (Number(list[i][0]) === Number(tid)) return list[i];
    }
    return null;
  };

  /**
   * 技能类题目的属性：从内容里取技能名（`使用N次【技能名】`），
   * 到技能表里查它自带的属性；查不到就退回精灵主属性。
   */
  R.topicSkillAttr = function (archiveKey, content) {
    var tasks = R.topicSkillTasks(archiveKey);
    var petAttr = (tasks && tasks[0] && tasks[0][2]) ? String(tasks[0][2]) : "";
    var m = /【([^】]+)】/.exec(String(content || ""));
    if (!m || !tasks) return petAttr;
    for (var i = 0; i < tasks.length; i++) {
      if (String(tasks[i][1]) === m[1]) return String(tasks[i][2] || petAttr);
    }
    return petAttr;
  };

  // ⚠ **不要往引擎的课题图鉴表里补条目**（本文件也不写）。
  //   引擎的判定是「图鉴表不认的题号照常收进 topicList，只用服务器自己的完成标记判完成」，
  //   所以图鉴表既不需要、也不应该被写入 —— 补进去只会让精灵凭空长出并不存在的题。
  //   某只精灵有没有某道题，一律以服务器下发的清单为准。

  // ---------------------------------------------------------------
  // 四、导出文件（紧凑格式）
  // ---------------------------------------------------------------
  // 抓包完成、保存 JSON 文件时用的导出逻辑。产出顶层结构：
  //   { app, category, exported_at, player, counts, stats, full }
  // 相比原始数据做了三件事，只为压体积、不改语义：
  //   1. 只保留已装备技能（去掉未装备的 skill_data）；
  //   2. 技能 / 性格 / 特性等一律翻译成中文名；
  //   3. 列式压缩（见「四·五」）。
  // ⚠ 数据载体只有 `full` 一个，导入时 combinedToRaw 也只读它 ——
  //   不要再往里加第二份格式，多一份就多一份体积，而且没人读。
  //
  // 下面这段是压缩用的索引表（名字 → id、id → 名），不需要手改。
  var encyByName = {};
  if (Array.isArray(R.Encyclopedia)) {
    R.Encyclopedia.forEach(function (e) {
      if (e && e.name && !(e.name in encyByName)) encyByName[e.name] = e;
    });
  }
  // ---- 索引：名字 -> speciesId（取最小 id，即基础形态）----
  var nameToSid = {};
  Object.keys(R.HeightConfig || {}).forEach(function (sid) {
    var nm = R.HeightConfig[sid] && R.HeightConfig[sid].name;
    if (!nm) return;
    var n = Number(sid);
    if (!(nm in nameToSid) || n < nameToSid[nm]) nameToSid[nm] = n;
  });
  // ---- 索引：名字 -> petConfId（取最小 id）----
  var nameToPetConfId = {};
  Object.keys(R.PetsConfig || {}).forEach(function (cid) {
    var nm = R.PetsConfig[cid] && R.PetsConfig[cid].name;
    if (!nm) return;
    var n = Number(cid);
    if (!(nm in nameToPetConfId) || n < nameToPetConfId[nm]) nameToPetConfId[nm] = n;
  });
  // ---- 索引：技能名 -> id ----
  var skillNameToId = {};
  Object.keys(R.SkillNames || {}).forEach(function (id) {
    var nm = R.SkillNames[id];
    if (nm && !(nm in skillNameToId)) skillNameToId[nm] = id;
  });
  // ---- 索引：性格 id -> 名 ----
  var natureById = (R.TopicHandbooks && R.TopicHandbooks.natureNamesById) || {};

  function parseRange(s) {
    var m = /(\d+(?:\.\d+)?)\s*[-~]\s*(\d+(?:\.\d+)?)/.exec(String(s || ""));
    return m ? [parseFloat(m[1]), parseFloat(m[2])] : null;
  }
  function trimBloodline(v) {
    return String(v || "").replace(/系血脉$/, "").replace(/血脉$/, "").trim();
  }
  // 匹配图鉴名（含「（形态）」括号），找不到就退回原名
  function resolveEncyName(name) {
    if (!name) return "";
    if (encyByName[name]) return name;
    var base = String(name).split(/[（(]/)[0].trim();
    for (var n in encyByName) {
      if (n === base || n.indexOf(base + "（") === 0) return n;
    }
    return name;
  }
  // 蛋的大块头 / 小不点判定（2% 阈值，与旧版一致）
  function eggSizeFlags(name, size, weight) {
    var enc = encyByName[name] || encyByName[resolveEncyName(name)];
    if (!enc) return { bigSize: false, smallSize: false };
    var hR = parseRange(enc.size), wR = parseRange(enc.weight);
    if (!hR || !wR) return { bigSize: false, smallSize: false };
    var s = parseFloat(size), w = parseFloat(weight);
    var hasS = s === s && String(size || "").trim() !== "";
    var hasW = w === w && String(weight || "").trim() !== "";
    if (!hasS && !hasW) return { bigSize: false, smallSize: false };
    var eps = 1e-5;
    // 大块头：身高体重都 ≥ 上限的 98% 位置（缺一维则只判有值的那维）
    var big = (hasS || hasW) && (!hasS || s >= 0.02 * (hR[0] - hR[1]) + hR[1] - eps) &&
      (!hasW || w >= 0.02 * (wR[0] - wR[1]) + wR[1] - eps);
    // 小不点：身高体重都 ≤ 下限的 2% 位置
    var small = (hasS || hasW) && (!hasS || s <= hR[0] - 0.02 * (hR[0] - hR[1]) + eps) &&
      (!hasW || w <= wR[0] - 0.02 * (wR[0] - wR[1]) + eps);
    if (big && small) return { bigSize: false, smallSize: false };
    if (big) return { bigSize: true, smallSize: false };
    if (small) return { bigSize: false, smallSize: true };
    return { bigSize: false, smallSize: false };
  }
  function isShinyPet(t) {
    var m = Number(t.mutation_type != null ? t.mutation_type : t.mutationType);
    var has = Number.isFinite(m) && m !== 0;
    var nm = String(t.species_name || t.name || "");
    return Boolean(t.is_shiny || t.isShiny || (has && (m & 1)) || m === 1 || m === 9 || m === 3 || /异色/.test(nm));
  }
  function isXuancaiPet(t) {
    var m = Number(t.mutation_type != null ? t.mutation_type : t.mutationType);
    var has = Number.isFinite(m) && m !== 0;
    var nm = String(t.species_name || t.name || "");
    return Boolean(t.is_xuancai || t.isXuancai || t.is_radiant || t.isRadiant || t.colorful || (has && (m & 8)) || m === 2 || m === 8 || m === 10 || m === 3 || /炫彩/.test(nm));
  }
  function petDisplayBaseName(t) {
    if (!t.species_name || t.species_name.indexOf("未知") === 0 || t.species_name.indexOf("精灵") === 0) {
      return String(t.name || "").trim();
    }
    return t.species_name;
  }
  function petCardName(t) {
    var e = petDisplayBaseName(t);
    if (!e) return "";
    var c2 = "", fromSprite = false;
    var sp = String(t.spriteName || "").trim();
    if (sp) {
      var us = sp.indexOf("_");
      if (us > 0) { c2 = sp.slice(us + 1).trim(); fromSprite = true; }
      else {
        var m2 = sp.match(/^(.+?)[（(]([^）)]+)[）)]$/);
        if (m2 && m2[1] && m2[2] && m2[1] !== e) { c2 = m2[2].trim(); fromSprite = true; }
      }
      if (c2 === "本来的样子") c2 = "";
      if (c2 && e.indexOf(c2) >= 0) c2 = "";
    }
    var p = e + (c2 ? "（" + c2 + "）" : "");
    if (!fromSprite && t.speciesPetId != null) {
      // 按 id 精确查图鉴，拿到标准名
      var byIdRow = null;
      if (Array.isArray(R.Encyclopedia)) {
        for (var k = 0; k < R.Encyclopedia.length; k++) {
          if (String(R.Encyclopedia[k].id) === String(t.speciesPetId)) { byIdRow = R.Encyclopedia[k]; break; }
        }
      }
      if (byIdRow && byIdRow.name) p = byIdRow.name;
    }
    if (!encyByName[p]) {
      var hit = resolveEncyName(e);
      if (hit !== e) p = hit;
    }
    p = p.replace(/[(（]异色[)）]/g, "").trim();
    return p;
  }
  function petNatureName(t) {
    if (t.nature_name) return t.nature_name;
    if (t.nature != null && natureById[String(t.nature)]) return natureById[String(t.nature)];
    if (typeof t.nature === "string") return t.nature;
    return "";
  }
  function petHeightM(t) {
    if (t.heightCm != null) return Math.round(Number(t.heightCm) / 100 * 1e4) / 1e4;
    if (t.height_m != null) return Math.round(1e4 * Number(t.height_m)) / 1e4;
    if (t.height != null) { var v = Number(t.height); if (Number.isFinite(v)) return Math.round(v / 100 * 1e4) / 1e4; }
    return null;
  }
  function petWeightKg(t) {
    if (t.weightKg != null) return Math.round(1e4 * Number(t.weightKg)) / 1e4;
    if (t.weight_kg != null) return Math.round(1e4 * Number(t.weight_kg)) / 1e4;
    if (t.weightGrams != null) return Math.round(Number(t.weightGrams) / 1e3 * 1e4) / 1e4;
    if (t.weight != null) { var v = Number(t.weight); if (Number.isFinite(v)) return Math.round(v / 1e3 * 1e4) / 1e4; }
    return null;
  }
  // 技能：只取已装备，按 pos 1~4 排，翻译成名字，返回固定 4 槽数组
  function petSkillSlots(t) {
    var slots = ["", "", "", ""];
    if (t.skill && Array.isArray(t.skill.skill_data)) {
      var eq = t.skill.skill_data.filter(function (s) { return s && s.is_equipped; });
      var typed = eq.filter(function (s) {
        return (s.type === undefined || s.type === null || Number(s.type) === 1) &&
          Number(s.pos) >= 1 && Number(s.pos) <= 4;
      });
      if (typed.length === 0) {
        eq.slice().sort(function (a, b) { return (Number(a.pos) || 0) - (Number(b.pos) || 0); })
          .forEach(function (s, i) {
            if (i < 4) { var nm = R.SkillNames[String(s.id)] || s.name || ""; if (nm) slots[i] = nm; }
          });
      } else {
        typed.forEach(function (s) {
          var nm = R.SkillNames[String(s.id)] || s.name || "";
          if (nm) slots[Number(s.pos) - 1] = nm;
        });
      }
    }
    return slots;
  }
  function petEvsText(t) {
    var order = [["hp", "生命"], ["attack", "物攻"], ["special_attack", "魔攻"], ["defense", "物防"], ["special_defense", "魔防"], ["speed", "速度"]];
    var out = [];
    if (t.attribute_info && typeof t.attribute_info === "object") {
      order.forEach(function (pair) {
        var info = t.attribute_info[pair[0]];
        if (info && Number(info.talent_add_value) > 0) out.push(pair[1]);
      });
    }
    return out.join(" ");
  }

  // 宠物 speciesId：取法与渲染层 petIconUrl 一致，>= 1e5 时按 /1000 归一化
  function speciesIdOf(t) {
    var raw = t.base_id != null ? t.base_id : (t.base_conf_id != null ? t.base_conf_id : t.conf_id);
    var id = Number(raw);
    if (!Number.isFinite(id) || id <= 0) return null;
    if (id >= 1e5) id = Math.floor(id / 1e3);
    return id;
  }
  // 按图鉴名查图鉴 id（形态名会退回基础名匹配）。
  // ⚠ 图鉴表里没有图片地址字段 —— 这里只查得到 id，取不到图。
  //   图片一律走官方 CDN 或本地表（见 result-ui.js 的 petIconUrl / eggUrlChain）。
  function encyIdByName(name) {
    if (!name) return 0;
    var row = encyByName[name] || encyByName[resolveEncyName(name)];
    return row && row.id ? Number(row.id) : 0;
  }

  function collectBoxes(raw) {
    var pets = raw.pets || [], boxes = raw.boxes || [];
    var boxOfGid = new Map(), anyBox = new Set();
    boxes.forEach(function (b) {
      if (!b) return;
      var no = b.box != null ? b.box : (b.box_id != null ? b.box_id : b.id);
      var label = no != null ? no + "号仓" : "仓库";
      (b.slots || []).forEach(function (slot) {
        if (slot != null && Number(slot) > 0) { boxOfGid.set(String(slot), label); anyBox.add(String(slot)); }
      });
    });
    var out = [];
    pets.forEach(function (a) {
      if (!a) return;
      var name = petCardName(a);
      if (!name) return;
      var gender = "";
      if (a.gender === 1 || a.gender === "1" || a.gender === "male" || a.gender === "雄性" || a.gender === "雄" || a.gender === "公") gender = "male";
      else if (a.gender === 2 || a.gender === "2" || a.gender === "female" || a.gender === "雌性" || a.gender === "雌" || a.gender === "母") gender = "female";
      var gid = a.gid != null ? String(a.gid) : "";
      var categories = [];
      if (gid && boxOfGid.has(gid)) categories.push(boxOfGid.get(gid));
      else if (anyBox.size > 0 && gid && !anyBox.has(gid)) categories.push("背包");
      var tags = [];
      (Array.isArray(a.medal_names) ? a.medal_names : []).forEach(function (n) { if (n && tags.indexOf(n) < 0) tags.push(n); });
      [R.sizeMedalOf(a), a.voice_medal_name, a.wear_medal_name].forEach(function (n) { if (n && tags.indexOf(n) < 0) tags.push(n); });
      var techang = a.specialityText || "";
      if (techang === "无") techang = "";
      // 个体加点数值（attribute_info 里的 talent_add_value > 0 项），
      // 供导入时完整还原详情页「个体加点」，旧文件没有此字段则降级用 evs 文本。
      var evBonus = {};
      if (a.attribute_info && typeof a.attribute_info === "object") {
        [["hp", "生命"], ["attack", "物攻"], ["special_attack", "魔攻"],
          ["defense", "物防"], ["special_defense", "魔防"], ["speed", "速度"]].forEach(function (pair) {
          var info = a.attribute_info[pair[0]];
          var v = info && Number(info.talent_add_value);
          if (v > 0) evBonus[pair[1]] = v;
        });
      }
      out.push({
        id: gid || a.externalInstanceId || a.instance_id || (Date.now() + "_" + Math.random().toString(36).slice(2, 9)),
        name: name,
        level: Number(a.level || 1),
        gender: gender,
        nature: petNatureName(a),
        height: petHeightM(a),
        weight: petWeightKg(a),
        voice: a.voice != null ? Number(a.voice) : null,
        bloodline: trimBloodline(a.bloodline),
        techang: techang,
        evs: petEvsText(a),
        evBonus: evBonus,
        isShiny: isShinyPet(a),
        isXuancai: isXuancaiPet(a),
        categories: categories,
        tags: tags,
        skills: petSkillSlots(a),
        count: 1,
        // ↓ 渲染还原用（旧版紧凑格式没有这几个字段，导入时会自动降级）
        speciesId: speciesIdOf(a),
        icon: a.icon_url || ""
      });
    });
    return out;
  }

  function collectEggs(raw) {
    return (raw.eggs || []).filter(function (e) {
      return e && (e.sourceType === "nest" || e.isOrdinaryNest || e.category === 6);
    }).map(function (e) {
      var base = String(e.name || "").replace(/的蛋$/, "").trim();
      if (!base) return null;
      var name = base;
      if (e.petConfId != null) {
        var id = String(Math.floor(Number(e.petConfId) / 1e3));
        var enc = encyByName[resolveEncyName(id)];
        // 按 id 精确查图鉴：
        var row = null;
        if (Array.isArray(R.Encyclopedia)) {
          for (var k = 0; k < R.Encyclopedia.length; k++) {
            if (String(R.Encyclopedia[k].id) === id) { row = R.Encyclopedia[k]; break; }
          }
        }
        if (row && row.name) name = row.name;
      }
      if (!encyByName[name]) {
        var hit = resolveEncyName(base);
        if (hit !== base) name = hit;
      }
      name = name.replace(/[(（]异色[)）]/g, "").trim();
      var size = e.heightM != null ? String(e.heightM) : (e.heightCm != null ? String(Math.round(e.heightCm / 100 * 1e4) / 1e4) : "");
      var weight = e.weightKg != null ? String(e.weightKg) : (e.weightG != null ? String(Math.round(e.weightG / 1e3 * 1e4) / 1e4) : "");
      var date = "";
      if (e.obtainedAt && typeof e.obtainedAt === "string") date = e.obtainedAt.slice(0, 10);
      else if (e.detailTimestamp && typeof e.detailTimestamp === "string") date = e.detailTimestamp.slice(0, 10);
      else { var d = new Date(), p2 = function (x) { return String(x).padStart(2, "0"); }; date = d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()); }
      var flags = eggSizeFlags(name, size, weight);
      return {
        id: e.id != null ? String(e.id) : (e.instanceId != null ? String(e.instanceId) : (e.externalEggId != null ? String(e.externalEggId) : "")),
        name: name,
        date: date,
        size: size,
        weight: weight,
        nature: e.nature || "",
        bigSize: flags.bigSize,
        smallSize: flags.smallSize,
        melodiousVoice: false,
        roughVoice: false,
        notes: e.notes || "",
        // ↓ 渲染还原用（旧版紧凑格式无此字段）
        petConfId: e.petConfId != null ? Number(e.petConfId) : null
      };
    }).filter(Boolean);
  }

  function collectGulu(raw) {
    var inv = raw.gulu_inventory || null;
    if (!inv || !Array.isArray(inv.balls)) return [];
    var m = new Map();
    inv.balls.forEach(function (b) {
      if (!b || typeof b !== "object") return;
      var name = R.resolveGuluBallName(b);
      if (!m.has(name)) m.set(name, { name: name, quantity: 0 });
      m.get(name).quantity += Number(b.quantity || 0);
    });
    return Array.from(m.values());
  }

  function collectFruits(raw) {
    var out = [], seen = new Set();
    (raw.fruits || []).forEach(function (f) {
      if (!f || typeof f !== "object") return;
      var names = Array.isArray(f.pet_names) ? f.pet_names : [];
      names.forEach(function (n) { if (n && !seen.has(n)) { seen.add(n); out.push(n); } });
    });
    return out;
  }

  // 果实图标：fruits 必须保持「字符串数组」（导入端对元素做 String()），
  // 所以图标放在并列的 fruitIcons 映射里，不动 fruits 本身。
  // 仓库槽位：完整保存「仓号 -> 槽位数组（0 表示空槽）」，
  // 这样导入时能像自动解析那样显示空仓库卡与正确的槽位顺序。
  // ⚠ **果实 / 装扮的图标不要写进导出** —— 同样的数据已经在 `full.fruits` /
  //   `full.fashions` 里，再并列存一份只是把体积翻倍（约 +108KB），
  //   而导入端 `combinedToRaw` 优先走 `full`，那些字段根本读不到。
  //   旧导出文件（带 `collections`）仍能正常导入，兼容分支保留。
  function collectBoxSlots(raw) {
    var out = {};
    (raw.boxes || []).forEach(function (b) {
      if (!b) return;
      var no = b.box != null ? b.box : (b.box_id != null ? b.box_id : b.id);
      if (no == null) return;
      out[String(no)] = (b.slots || []).map(function (x) { return Number(x) > 0 ? String(x) : 0; });
    });
    return out;
  }

  function collectFashions(raw) {
    var suits = [], parts = [], sSeen = new Set(), pSeen = new Set();
    (raw.fashions || []).forEach(function (f) {
      if (!f || typeof f !== "object") return;
      if (f.suit_name && f.suit_name !== "未分类" && !sSeen.has(f.suit_name)) { sSeen.add(f.suit_name); suits.push(f.suit_name); }
      if (f.id != null) { var n = Number(f.id); if (Number.isFinite(n) && !pSeen.has(n)) { pSeen.add(n); parts.push(n); } }
    });
    return { suits: suits, parts: parts };
  }

  // ---- 索引：图鉴 id <-> archiveKey ----
  // 课题键有两种写法，必须能双向翻译：
  //   · 内部 / 引擎：`<精灵名>:<题号>`        如 "鸭吉吉_蓬松的样子:1"
  //   · 导出文件用的：`N<3位图鉴id>-<题号>`  如 "N011-1"
  // 两种都要认；只认前者的话，导入导出文件时课题会被整段忽略。
  function archiveKeyByHbId(id) {
    var th = R.TopicHandbooks;
    if (!th || !th.topicHandbooksById) return null;
    var hb = th.topicHandbooksById[String(Number(id))];
    return (hb && hb.archiveKey) ? hb.archiveKey : null;
  }
  var _hbIdByKey = null;
  var _hbIdByTaskName = null;
  function hbIdByArchiveKey(key) {
    var th = R.TopicHandbooks;
    if (th && th.topicHandbooksById) {
      if (!_hbIdByKey) {
        _hbIdByKey = {};
        Object.keys(th.topicHandbooksById).forEach(function (k) {
          var hb = th.topicHandbooksById[k];
          if (hb && hb.archiveKey && _hbIdByKey[hb.archiveKey] === undefined) {
            _hbIdByKey[hb.archiveKey] = Number(k);
          }
        });
      }
      if (_hbIdByKey[key] !== undefined) return _hbIdByKey[key];
    }
    // 【兜底】引擎的图鉴快照只有 442 条，而任务表有 468 只 —— 有 78 只
    // （星星眼、智辉章脑、卡洛儿…）在快照里查不到，会让它们的课题
    // **连任务定义都取不到**，界面上只剩「课题 N」这种占位文案。
    // 这里用任务表自带的精灵名表补一张「名字 → 图鉴 id」索引。
    // ⚠ 形态名（`鸭吉吉_松蓬的样子`）先归一到基础名再查。
    if (!_hbIdByTaskName) {
      _hbIdByTaskName = {};
      var names = R.TOPIC_SPRITE_NAMES;
      if (names) Object.keys(names).forEach(function (id) {
        var nm = names[id];
        if (typeof nm === "string" && _hbIdByTaskName[nm] === undefined) {
          _hbIdByTaskName[nm] = Number(id);
        }
      });
    }
    var base = R.topicBaseName ? R.topicBaseName(key) : key;
    if (_hbIdByTaskName[base] !== undefined) return _hbIdByTaskName[base];
    return null;
  }
  R.topicArchiveKeyByHbId = archiveKeyByHbId;
  R.topicHbIdByArchiveKey = hbIdByArchiveKey;

  /** `N<3位图鉴id>-<题号>` → `<精灵名>:<题号>`；不是这个格式就返回 null */
  R.topicKeyFromExport = function (s) {
    var m = /^N(\d+)-(\d+)$/.exec(String(s || ""));
    if (!m) return null;
    var name = archiveKeyByHbId(m[1]);
    return name ? name + ":" + Number(m[2]) : null;
  };

  /** `<精灵名>:<题号>` → `N<3位图鉴id>-<题号>`；查不到图鉴 id 就原样返回 */
  R.topicKeyToExport = function (s) {
    var m = /^(.*):(\d+)(?:#\d+)?$/.exec(String(s || ""));
    if (!m) return String(s || "");
    var id = hbIdByArchiveKey(m[1]);
    if (id == null) return String(s || "");
    return "N" + String(id).padStart(3, "0") + "-" + Number(m[2]);
  };

  function collectTopics(raw) {
    // 导出成 `N<图鉴id>-<题号>`（图鉴 id 补零到 3 位）—— 导入 / 导出两端约定的格式。
    // 只写 `<名字>:<题号>` 的话，外部工具读不了这份课题数据。
    // ⚠ 格式本身区分不了「同一只精灵的多条题号 11」（都写成 N238-11），
    //   所以完整信息另外放在 full.topicList 里，我们自己的工具优先用那份。
    var out = [], seen = new Set();
    var topics = raw.topics && typeof raw.topics === "object" ? raw.topics : {};
    Object.keys(topics).forEach(function (k) {
      if (!k) return;
      var key = R.topicKeyToExport(k);
      if (!seen.has(key)) { seen.add(key); out.push(key); }
    });
    return out;
  }

  // 对外：把原始大格式导出数据（liveAgg.build() 的结果）转成导出文件格式。
  //
  // 格式说明（v3，向后兼容）：
  //   顶层**只有一个数据载体 `full`** —— 内嵌一份「原始格式数据」（技能只留已装备、
  //   宠物只留渲染用字段，再列式压缩）。导入时 `combinedToRaw` 直接按原始格式还原，
  //   效果与抓包自动解析**完全一致**。
  //   ⚠ 只有 `full` 一份数据载体；另有几百字节的 `counts` 摘要（人类可读，不参与渲染）。
  //   ⚠ `isCombinedExport` 的判据已从「有 collections」改为「`category === "combined"`」，
  //     result-ui 的 `hasAnyExportField` 也补了同一条 —— 否则新文件会被认成「没有数据」。
  //
  //   v1/v2 老文件的 `collections` 分支仍**完整保留**在 `combinedToRaw` 里
  //   （老导出文件照常能导入）：
  //     · collections.boxSlots    { 仓号: [gid...] }  空仓 / 槽位顺序
  //     · boxes[]    += speciesId / icon / evBonus
  //     · eggs[]     += petConfId
  //     · handbooks[]+= petBaseId / petIcon
  //
  // 渲染所需的宠物字段白名单（从 result-ui.js 的字段访问提取）。
  // 只保留这些字段，是 `full` 能大幅瘦身（8MB → ~2MB）的关键。
  var RENDER_PET_FIELDS = [
    "gid", "name", "species_name", "level", "gender", "nature", "nature_name", "nature_desc_id",
    "base_id", "base_conf_id", "conf_id", "baseId", "speciesPetId", "icon_url", "id",
    "externalInstanceId", "instance_id", "spriteName",
    "height", "heightCm", "height_m", "height_percent", "heightPercent", "height_low", "height_high",
    "weight", "weightGrams", "weight_kg", "weightKg", "weight_percent", "weightPercent", "weight_low", "weight_high",
    "voice", "voiceDb", "voice_percent", "voice_medal_name",
    "medal_names", "medalBody", "medalVoice", "size_medal_name", "medal_complete_cnt",
    "mutation_type", "mutationType", "is_shiny", "isShiny", "is_xuancai", "isXuancai",
    "is_radiant", "isRadiant", "colorful",
    "bloodline", "bloodlineId", "specialityText", "speciality_id", "specialityId",
    "realSpecialityIds", "hasSpeciality", "specialityRecognized",
    "attribute_info", "individualStats", "individualText",
    "acquisitionType", "acquisitionBallName", "acquisitionLevel", "acquisitionLocationName",
    "evolutionEvents", "skill", "obtainedAt", "obtainedAtUnix", "add_time",
    "boxNumber", "slotOrder", "catch_lv", "catch_base_id", "is_first_catch", "catch_status",
    "egg_groups", "egg_group_names"
  ];
  // ---------------------------------------------------------------
  // 四·五、紧凑编码（列式 + 扁平化）—— 只压体积，不改语义
  // ---------------------------------------------------------------
  // 落盘 JSON 里 `full` 占了约 3/4 体积，而它本质上是「同一批字段名重复几百遍」
  // 加上「同一批值重复几百遍」。三种手段叠加：
  //
  //   1. 列式编码：数组套对象 → { '#c': 列名, '#r': 行, '#d': 整列都相同的值 }
  //      必须区分「这个键不存在」和「这个键的值是 null」，否则解码会给对象
  //      凭空补上 null —— 所以用哨兵 ABSENT 表示缺失。
  //   2. attribute_info 拍平：{hp:{…},attack:{…},…} → [[总种族,天分,基础值,加点] × 6]
  //      只保留 result-ui 真正读的 4 个值；effort_lv/effort_exp/effort_add/
  //      break_enhance_enum 在 js/result-ui.js、js/data-patch.js 里**零引用**。
  //   3. skill_data 拍平：全项目只有 equippedSkills() 读它，用到的只有
  //      id / type / pos / is_equipped。未装备的已在 slimPet 里滤掉，
  //      剩下的 is_equipped 恒为 true。改成「全局键组合表 + 组合号 + 值」，
  //      省掉每条技能重复的键名。
  //
  // 实测（537 只精灵 / 1625 条课题的存档）：整份导出 2.36MB → 约 1.0MB（-57%）。
  // 解码在 combinedToRaw 里做，结果页拿到的仍是**原始形状**，渲染逐字节一致。
  var ABSENT = "\u0000";   // 缺失哨兵；真实数据不可能含 NUL
  var ENC_VERSION = 1;     // full.__enc，用来区分「已编码」与「旧的明文 full」
  var ATTR_STATS = ["hp", "attack", "special_attack", "defense", "special_defense", "speed"];
  var ATTR_KEYS = ["total_race", "talent", "base_value", "talent_add_value"];

  // 技能键组合表（每次导出重建；同一份文件里所有宠物共用）
  var SK_COMBOS = null;
  var SK_COMBO_IDX = null;

  function isPlainObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }
  var hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  /** 保守的深比较：不确定就返回 false（只会少压一点，不会压错） */
  function deepSame(a, b) {
    if (a === b) return true;
    if (a === null || b === null) return false;
    if (typeof a !== "object" || typeof b !== "object") return false;
    try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; }
  }

  /** 数组套对象 → 列式；列名以 `#` 开头，真实数据不会撞上。 */
  function columnize(items) {
    var cols = [], seen = {};
    items.forEach(function (it) {
      Object.keys(it).forEach(function (k) { if (!seen[k]) { seen[k] = 1; cols.push(k); } });
    });
    if (!cols.length) return items;
    var consts = {}, keep = [];
    cols.forEach(function (k) {
      var first = hasOwn(items[0], k) ? items[0][k] : ABSENT;
      var allSame = items.every(function (it) {
        return deepSame(hasOwn(it, k) ? it[k] : ABSENT, first);
      });
      if (allSame) consts[k] = first; else keep.push(k);
    });
    return {
      "#c": keep,
      "#r": items.map(function (it) {
        return keep.map(function (k) { return hasOwn(it, k) ? it[k] : ABSENT; });
      }),
      "#d": consts
    };
  }

  function packValue(v) {
    if (Array.isArray(v)) {
      var items = v.map(packValue);
      if (items.length >= 2 && items.every(isPlainObject)) return columnize(items);
      return items;
    }
    if (isPlainObject(v)) {
      var o = {};
      Object.keys(v).forEach(function (k) { o[k] = packValue(v[k]); });
      return o;
    }
    return v;
  }

  function unpackValue(v) {
    if (Array.isArray(v)) return v.map(unpackValue);
    if (isPlainObject(v)) {
      if (hasOwn(v, "#r") && hasOwn(v, "#c")) {
        var cols = v["#c"], consts = v["#d"] || {};
        return v["#r"].map(function (row) {
          var o = {};
          for (var j = 0; j < cols.length; j++) {
            var x = unpackValue(row[j]);
            if (x !== ABSENT) o[cols[j]] = x;
          }
          Object.keys(consts).forEach(function (k) {
            var y = unpackValue(consts[k]);
            if (y !== ABSENT) o[k] = y;
          });
          return o;
        });
      }
      var o = {};
      Object.keys(v).forEach(function (k) { o[k] = unpackValue(v[k]); });
      return o;
    }
    return v;
  }

  /** attribute_info → [[总种族, 天分, 基础值, 加点] × 6]；非六维的杂项键单独放末尾 */
  function flatAttr(ai) {
    if (!isPlainObject(ai)) return ai;
    var rows = ATTR_STATS.map(function (s) {
      var v = ai[s];
      return isPlainObject(v) ? ATTR_KEYS.map(function (k) {
        return k in v ? v[k] : null;
      }) : null;
    });
    var extra = null;
    Object.keys(ai).forEach(function (k) {
      if (ATTR_STATS.indexOf(k) < 0) { (extra = extra || {})[k] = ai[k]; }
    });
    return extra ? [rows, extra] : rows;
  }
  function unflatAttr(v) {
    if (isPlainObject(v) || !Array.isArray(v)) return v;   // 旧文件已是原形状
    var rows = v, extra = {};
    if (v.length === 2 && Array.isArray(v[0]) && isPlainObject(v[1])) { rows = v[0]; extra = v[1]; }
    var out = {};
    Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
    ATTR_STATS.forEach(function (s, i) {
      var r = rows[i];
      if (!r) return;                                       // 该精灵没有这一维
      var o = {};
      ATTR_KEYS.forEach(function (k, j) {
        if (r[j] !== null && r[j] !== undefined) o[k] = r[j];
      });
      out[s] = o;
    });
    return out;
  }

  /** skill → { d: [[组合号, 值…]], o: 其它键 } */
  function flatSkill(sk) {
    if (!isPlainObject(sk) || !Array.isArray(sk.skill_data)) return sk;
    var rows = [];
    sk.skill_data.forEach(function (it) {
      if (!isPlainObject(it)) return;
      var keys = Object.keys(it);
      var sig = "\u0001" + keys.join("\u0001");
      var ci = SK_COMBO_IDX[sig];
      if (ci === undefined) {
        ci = SK_COMBOS.length;
        SK_COMBO_IDX[sig] = ci;
        SK_COMBOS.push(keys);
      }
      rows.push([ci].concat(keys.map(function (k) { return it[k]; })));
    });
    var others = {};
    Object.keys(sk).forEach(function (k) { if (k !== "skill_data") others[k] = sk[k]; });
    return Object.keys(others).length ? { d: rows, o: others } : { d: rows };
  }
  function unflatSkill(v, combos) {
    if (!isPlainObject(v) || !Array.isArray(v.d)) return v;   // 旧文件已是原形状
    var out = {};
    var others = v.o || {};
    Object.keys(others).forEach(function (k) { out[k] = others[k]; });
    out.skill_data = v.d.map(function (r) {
      var keys = combos[r[0]] || [];
      var o = {};
      keys.forEach(function (k, j) { o[k] = r[j + 1]; });
      return o;
    });
    return out;
  }

  function slimPet(p) {
    var out = {};
    RENDER_PET_FIELDS.forEach(function (k) { if (p[k] !== undefined) out[k] = p[k]; });
    // 技能只留已装备，再拍平（未装备的 skill_data 是文件体积的大头）
    if (out.skill && typeof out.skill === "object" && Array.isArray(out.skill.skill_data)) {
      var kept = out.skill.skill_data.filter(function (s) { return s && s.is_equipped; });
      var sk = {};
      Object.keys(out.skill).forEach(function (k) { sk[k] = out.skill[k]; });
      sk.skill_data = kept;
      out.skill = flatSkill(sk);
    }
    if (out.attribute_info) out.attribute_info = flatAttr(out.attribute_info);
    return out;
  }
  // 内嵌原始数据：结果页读到它即可按原始格式渲染，效果与抓包自动解析完全一致
  function buildFull(raw) {
    SK_COMBOS = [];
    SK_COMBO_IDX = {};
    return {
      player: raw.player || null,
      pets: (raw.pets || []).map(slimPet),
      boxes: raw.boxes || [],
      eggs: raw.eggs || [],
      handbooks: raw.handbooks || [],
      gulu_inventory: raw.gulu_inventory || null,
      fruits: raw.fruits || [],
      fashions: raw.fashions || [],
      topics: raw.topics || {},
      // 服务器下发的完整课题清单（含未完成的题）。
      // 引擎只在 raw 上挂它；不进这里的话，导出再导入就会丢，
      // 网页只能退回内置图鉴表 —— 而那张表会缺题、也会多出还没有的题。
      topicList: raw.topicList || {},
      stats: raw.stats || {}
    };
  }
  /** full -> 列式编码后的 full（带 __enc / __skCombos 标记） */
  function packFull(full) {
    var packed = packValue(full);
    packed.__skCombos = SK_COMBOS;
    packed.__enc = ENC_VERSION;
    return packed;
  }
  /** 列式编码后的 full -> 原始形状 */
  function unpackFull(packed) {
    var combos = packed.__skCombos || [];
    var f = unpackValue(packed);
    delete f.__enc;
    delete f.__skCombos;
    (f.pets || []).forEach(function (p) {
      if (p && p.attribute_info) p.attribute_info = unflatAttr(p.attribute_info);
      if (p && p.skill) p.skill = unflatSkill(p.skill, combos);
    });
    return f;
  }
  R.buildCombinedExport = function (raw) {
    raw = raw || {};
    // 只产出 `full` 这一份数据载体（导入端也只读它）。
    //   不要额外产出「扁平 + 人类可读」的副本 —— 没人读，却占约 1/4 体积。
    //   ⚠ 三处判定必须认顶层 `category === "combined"`，否则新文件会被当成
    //     「没有数据」：`R.isCombinedExport`、result-ui 的 `hasAnyExportField`、
    //     result-ui 的 `prettyJson` 分支。**少改一处就会显示成 0。**
    //   ⚠ 旧导出文件（带 collections）仍可正常导入 —— 兼容分支全部保留。
    //
    //   `counts` 保留：只有几百字节，是「这份文件里有什么」的一眼摘要。
    var counts = {
      boxes: collectBoxes(raw).length,
      eggs: collectEggs(raw).length,
      handbooks: ((R.computeXuancaiCards && R.computeXuancaiCards(raw.handbooks || [], raw)) || []).length,
      gulu: collectGulu(raw).length,
      fruits: collectFruits(raw).length,
      fashions: (function () {
        var f = collectFashions(raw);
        return { suits: f.suits.length, parts: f.parts.length };
      })(),
      topics: collectTopics(raw).length
    };
    return {
      app: "Re洛克工具箱",
      category: "combined",
      category_name: "全部数据",
      version: "1.0.0",
      exported_at: new Date().toISOString(),
      player: raw.player || null,
      counts: counts,
      stats: raw.stats || {},
      // 草系徽章「已遇见 / 本次下发 / 已击败」这些**运行时状态**：文件里也要带。
      //   ⚠ 它们来自冒险日志帧，是抓包过程中攒出来的，**不属于引擎的解析结果** ——
      //     不带上，用户重新载入这份 JSON（或换台机器打开）时「已遇见」就永远是空的（用户报过）。
      //   ⚠ 放在**顶层**（和 counts/stats 一样）：`full` 是列式压缩的固定结构，
      //     塞进去要改编码器；顶层字段 combinedToRaw 里补一行就能带回来。
      //   ⚠ 模块不在（老页面 / 单测）时为 null，不报错。
      grass: raw.grass ||
        ((R.grassTrial && R.grassTrial.exportState) ? R.grassTrial.exportState() : null),
      // 内嵌完整原始数据（技能已瘦身 + 列式压缩）：**唯一的数据载体**，
      // 导入后渲染效果与抓包自动解析逐字节一致。
      full: packFull(buildFull(raw))
    };
  };

  // ---------------------------------------------------------------
  // 五、紧凑格式 -> 内部渲染模型（供 result 页导入合并格式文件时适配）
  // ---------------------------------------------------------------
  R.combinedToRaw = function (d) {
    d = d || {};
    // 内嵌完整数据（新版导出）：直接按原始格式返回，渲染结果与抓包自动解析完全一致。
    //   · 新版（__enc=1）是列式编码过的 `pets`，得先解回来；
    //   · 旧版是明文数组，原样用（向后兼容）。
    if (d.full && typeof d.full === "object" &&
        (Array.isArray(d.full.pets) || d.full.__enc)) {
      var f = (d.full.__enc === ENC_VERSION) ? unpackFull(d.full) : d.full;
      return {
        player: f.player || d.player || null,
        pets: f.pets,
        boxes: f.boxes || [],
        eggs: f.eggs || [],
        handbooks: f.handbooks || [],
        gulu_inventory: f.gulu_inventory || null,
        fruits: f.fruits || [],
        fashions: f.fashions || [],
        topics: f.topics || {},
        // 服务器下发的完整课题清单（含未完成的题）—— 缺了它就只能退回内置图鉴表，
        // 而那张表会缺题、也会多出服务器还没下发的题
        topicList: f.topicList || {},
        // ⚠ 草系徽章的运行时状态在**顶层**（buildCombinedExport 写在那儿）——
        //   这里必须显式带回来，否则「导入的 JSON 里明明有已遇见、页面却是空的」。
        grass: d.grass || f.grass || null
      };
    }
    var c = d.collections || {};
    function petFromCard(card) {
      // speciesId 优先用卡片自带的准确值（v2 格式），旧文件退回按名字反查
      var sid = (card.speciesId != null && Number(card.speciesId) > 0)
        ? Number(card.speciesId)
        : (nameToSid[card.name] != null ? nameToSid[card.name] : null);
      // 图标只认卡片自带的那份（图鉴表里没有图片地址可用）
      var icon = card.icon || null;
      var skills = (Array.isArray(card.skills) ? card.skills : []).filter(Boolean).map(function (n, i) {
        return { id: skillNameToId[n] || "", type: 1, is_equipped: true, pos: i + 1, name: n };
      });
      var pet = {
        gid: card.id != null ? String(card.id) : "",
        name: card.name,
        species_name: card.name,
        level: card.level,
        gender: card.gender,
        nature_name: card.nature,
        nature: card.nature,
        bloodline: card.bloodline,
        specialityText: card.techang || "",
        is_shiny: !!card.isShiny,
        isShiny: !!card.isShiny,
        is_xuancai: !!card.isXuancai,
        isXuancai: !!card.isXuancai,
        medal_names: Array.isArray(card.tags) ? card.tags.slice() : [],
        voice: card.voice,
        skill: { skill_data: skills }
      };
      if (card.height != null) { pet.height_m = card.height; pet.heightCm = Math.round(Number(card.height) * 100 * 1e4) / 1e4; }
      if (card.weight != null) { pet.weight_kg = card.weight; pet.weightGrams = Math.round(Number(card.weight) * 1e3 * 1e4) / 1e4; }
      if (sid != null) pet.base_conf_id = sid;
      if (icon) pet.icon_url = icon;
      // 个体加点：v2 格式带数值（evBonus）→ 还原成 attribute_info；
      // 旧文件只有属性名（evs 文本）→ 挂到 evsText，渲染层降级显示。
      var evMap = { "生命": "hp", "物攻": "attack", "魔攻": "special_attack", "物防": "defense", "魔防": "special_defense", "速度": "speed" };
      if (card.evBonus && typeof card.evBonus === "object") {
        var attrInfo = {};
        Object.keys(card.evBonus).forEach(function (cn) {
          var key = evMap[cn];
          if (key) attrInfo[key] = { talent_add_value: Number(card.evBonus[cn]) || 0 };
        });
        if (Object.keys(attrInfo).length) pet.attribute_info = attrInfo;
      }
      if (card.evs) pet.evsText = String(card.evs);
      if (Array.isArray(card.categories) && card.categories.length) pet.categories = card.categories.slice();
      return pet;
    }
    function eggFromCard(card) {
      var e = {
        id: card.id != null ? String(card.id) : "",
        name: card.name,
        sourceType: "nest",
        nature: card.nature || ""
      };
      if (card.size != null && String(card.size).trim() !== "") e.heightM = Number(card.size);
      if (card.weight != null && String(card.weight).trim() !== "") e.weightKg = Number(card.weight);
      var cid = (card.petConfId != null && Number(card.petConfId) > 0)
        ? Number(card.petConfId)
        : nameToPetConfId[card.name];
      if (cid != null) e.petConfId = cid;
      return e;
    }
    // 卡片里没有 attribute_info 数值，evs 文本已在 petFromCard 里挂到 evsText。
    var cards = Array.isArray(c.boxes) ? c.boxes : [];
    var eggs = Array.isArray(c.eggs) ? c.eggs : [];
    var guluBalls = Array.isArray(c.gulu) ? c.gulu.map(function (b) { return { name: b.name, quantity: b.quantity, recognized: true }; }) : [];
    var fruitIcons = (c.fruitIcons && typeof c.fruitIcons === "object") ? c.fruitIcons : {};
    var fruits;
    if (Array.isArray(c.fruitItems) && c.fruitItems.length) {
      // v2：完整果实列表，与自动解析一致
      fruits = c.fruitItems.map(function (it) {
        return { name: it.name, pet_names: Array.isArray(it.pet_names) ? it.pet_names.slice() : [], icon: it.icon || "" };
      });
    } else {
      // 旧文件：只有宠物名数组，按「XX的果实」还原，图标用图鉴果实图兜底
      fruits = Array.isArray(c.fruits) ? c.fruits.map(function (n) {
        return { name: n + "的果实", pet_names: [n], icon: fruitIcons[n] || "" };
      }) : [];
    }
    var fashions = [];
    if (Array.isArray(c.fashionItems) && c.fashionItems.length) {
      // v2：完整装扮列表（保留 suit_name / type_name / icon），与自动解析一致
      c.fashionItems.forEach(function (it) {
        fashions.push({
          id: it.id || null,
          name: it.name || "",
          type_name: it.type_name || "",
          suit_name: it.suit_name || "未分类",
          icon: it.icon || ""
        });
      });
    } else {
      var fs = c.fashions || {};
      (Array.isArray(fs.parts) ? fs.parts : []).forEach(function (id) { fashions.push({ id: String(id), suit_name: "未分类" }); });
      (Array.isArray(fs.suits) ? fs.suits : []).forEach(function (s) { fashions.push({ id: null, name: s, suit_name: s }); });
    }
    var topics = {};
    (Array.isArray(c.topics) ? c.topics : []).forEach(function (k) {
      var s = String(k || "");
      if (!s) return;
      // 导出文件的写法是 `N<3位图鉴id>-<题号>`，要翻译回 `<名字>:<题号>`；
      // 已经是 `<名字>:<题号>` 的（我们自己导出的）原样保留。
      var conv = R.topicKeyFromExport(s);
      topics[conv || s] = true;
    });
    // 重建盒子分组。
    //   · v2 格式：collections.boxSlots 完整保存了「仓号 -> 槽位（含空槽）」，
    //     直接还原，空仓库卡与槽位顺序都与自动解析一致。
    //   · 旧格式：卡片 categories 只记了归属仓号，退化为按仓号分组（丢空仓/槽位顺序）。
    var rebuiltBoxes = (function () {
      var bs = (c.boxSlots && typeof c.boxSlots === "object") ? c.boxSlots : null;
      if (bs && Object.keys(bs).length > 0) {
        var keys = Object.keys(bs).map(Number).filter(function (n) { return Number.isFinite(n); })
          .sort(function (a, b) { return a - b; });
        return keys.map(function (n) {
          var slots = (bs[String(n)] || []).map(function (x) { return Number(x) > 0 ? String(x) : 0; });
          while (slots.length < 30) slots.push(0);
          return { box: n, slots: slots };
        });
      }
      var map = {}, order = [];
      cards.forEach(function (card) {
        var cats = Array.isArray(card.categories) ? card.categories : [];
        cats.forEach(function (cat) {
          var m = /^(\d+)\s*号仓$/.exec(String(cat || ""));
          if (!m) return;
          var n = Number(m[1]);
          if (!map[n]) { map[n] = []; order.push(n); }
          if (card.id != null) map[n].push(String(card.id));
        });
      });
      order.sort(function (a, b) { return a - b; });
      return order.map(function (n) {
        var slots = map[n].slice(0, 30);
        while (slots.length < 30) slots.push(0);   // 补足 30 槽，与原始布局一致
        return { box: n, slots: slots };
      });
    })();
    // 炫彩色卡：紧凑格式存的是「结算后的卡片」（无 records / 配色），
    // 无法还原成原始 glass 记录；这里原样透传，并补齐 petBaseId / petIcon。
    var handbooks = (Array.isArray(c.handbooks) ? c.handbooks : []).map(function (hb) {
      if (!hb || typeof hb !== "object") return hb;
      var copy = {};
      Object.keys(hb).forEach(function (k) { copy[k] = hb[k]; });
      if (!copy.petBaseId) copy.petBaseId = encyIdByName(copy.petName) || nameToSid[copy.petName] || 0;
      // 图标优先用数据自带的那份；图鉴表里没有图片地址可用。
      return copy;
    });
    return {
      player: d.player || null,
      pets: cards.map(petFromCard),
      boxes: rebuiltBoxes,
      eggs: eggs.map(eggFromCard),
      handbooks: handbooks,
      gulu_inventory: guluBalls.length ? { balls: guluBalls } : null,
      fruits: fruits,
      fashions: fashions,
      topics: topics,
      // 完整课题清单，来自 full.topicList；旧文件没有就留空（降级为内置图鉴表）
      topicList: (d.full && d.full.topicList && typeof d.full.topicList === "object")
        ? d.full.topicList : {},
      // 草系徽章运行时状态（顶层，与 buildCombinedExport 对应）—— 旧文件没有就是 null
      grass: d.grass || null
    };
  };

  // 判断一个对象是否是「合并格式」（本工具导出的那份）。
  //   · 判据是顶层 `category === "combined"` —— 新旧导出文件都带这个字段。
  R.isCombinedExport = function (d) {
    return !!(d && typeof d === "object" && d.category === "combined");
  };

  // 炫彩色卡：紧凑格式导入时 handbooks 已是「结算后的卡片」（无 records / 配色数据），
  // 引擎原版 computeXuancaiCards 是按原始 glass 记录结算的，这里加一层透传：
  // 入参已是卡片就直接返回，避免结果页色卡计数显示为 0。
  if (typeof R.computeXuancaiCards === "function") {
    var _origComputeXuancaiCards = R.computeXuancaiCards;
    R.computeXuancaiCards = function (handbooks, ctx) {
      if (Array.isArray(handbooks) && handbooks.length > 0 &&
        !handbooks[0].records && !handbooks[0].record && handbooks[0].cardName) {
        return handbooks.slice();
      }
      return _origComputeXuancaiCards.apply(this, arguments);
    };
  }

  // ---------------------------------------------------------------
  // 六、色卡配色表补充
  // ---------------------------------------------------------------
  // 引擎内置的 glassColors 配色不全，缺的在这里补上。
  // ⚠ **只追加、不覆盖** —— 已有同名配色会跳过，想改内置配色这张表做不到。
  // 数据在 web/data/glass-colors.js
  var GLASS_COLOR_ADD = R.GLASS_COLOR_ADD || [];
  var glassAdded = 0;
  if (Array.isArray(R.glassColors)) {
    var glassNameSet = {};
    R.glassColors.forEach(function (c) { if (c && c.name) glassNameSet[c.name] = true; });
    GLASS_COLOR_ADD.forEach(function (c) {
      if (!glassNameSet[c.name]) { R.glassColors.push(c); glassAdded++; }
    });
  }

  // ---------------------------------------------------------------
  // 六·五、蛋图补充表（手工维护）
  // ---------------------------------------------------------------
  // 蛋图**主来源是官方 CDN**（`jingling/<id>/egg.png`，见 result-ui.js 的 eggUrlChain）。
  // 这张本地表只在两种情况用得上：① 官方 CDN 取不到；② 想覆盖官方给错的蛋图。
  // 引擎自带的 EggIconMap 里只剩占位图那一条，所以这里并进去的每条基本都算「新增」。
  // 数据在 web/data/egg-icons.js
  //
  // ⚠ 与色卡配色补充表不同，这张表**优先级最高**（在 eggUrlChain 里排第一）——
  //   它的用途就是「修正官方给错的蛋图」。覆盖时打日志点名，免得无意间改掉。
  var EGG_ICON_ADD = R.EGG_ICON_ADD || {};
  var eggIconAdded = 0, eggIconOverrode = [];
  if (R.EggIconMap && typeof R.EggIconMap === "object") {
    Object.keys(EGG_ICON_ADD).forEach(function (k) {
      var file = EGG_ICON_ADD[k];
      if (!k || !file) return;
      if (R.EggIconMap[k]) eggIconOverrode.push(k);
      else eggIconAdded++;
      R.EggIconMap[k] = file;
    });
    if (eggIconOverrode.length) {
      console.log("[data-patch] 蛋图补充表覆盖了引擎已有的 " + eggIconOverrode.length +
        " 条：" + eggIconOverrode.slice(0, 8).join("、") +
        (eggIconOverrode.length > 8 ? " 等" : "") +
        "（如果这不是本意，检查 web/data/egg-icons.js）");
    }
  }

  // ---------------------------------------------------------------
  // 六·六、异色蛋名兜底（新出的异色形态配置表里没有 → 名字退化成基础形态）
  // ---------------------------------------------------------------
  // 【为什么会退化】引擎拿**完整的 petConfId**（如 3752008）去查内置配置
  //   R.PetsConfig 取蛋名。这份配置是打包时的快照，新出的异色形态不在里面 →
  //   名字退回基础形态名（「叮叮卯」），玩家看到的和游戏里对不上。
  //
  // 【⚠ 特殊蛋 ≠ 异色蛋，别混】
  //   · `itemConfId ∈ [150000, 151000)` 是**特殊蛋**（异色 / 赛季 / 活动…），
  //     普通巢穴蛋是 107xxx。
  //   · 特殊蛋里**不全是异色**：S4 赛季宠物「诅咒狼灵」（3761002）也在区间里，
  //     但它压根没有异色形态。
  //   · 所以判异色要再加两条：`petConfId` 后缀不为 001（基础形态）、
  //     且 `R.YISE_SPRITES` 里有它的 base id（该精灵确有异色形态）。
  //
  // 【R.YISE_SPRITES 是什么】数据在 web/data/yise-sprites.js，是官方 CDN 上
  //   `jingling/<base>/icon_yise.png` 的存在性探测结果（有异色形态的精灵才在表里）。
  //
  // 【兜底规则】只在「配置表里查不到这个 petConfId」时才补「异色」前缀；
  //   配置表里有的一律以配置表为准（官方名可能是「异色XX的蛋」，不替它猜）。
  var SPECIAL_EGG_MIN = 150000, SPECIAL_EGG_MAX = 151000;

  function isSpecialEggItem(egg) {
    var n = Number(egg && egg.itemConfId);
    return isFinite(n) && n >= SPECIAL_EGG_MIN && n < SPECIAL_EGG_MAX;
  }

  /**
   * 这颗蛋是不是异色蛋。三个条件同时成立才算：
   *   ① 道具 id 落在特殊蛋区间；
   *   ② `petConfId` 的后三位不是 001（001 = 基础形态）；
   *   ③ `R.YISE_SPRITES` 命中其 base id（= petConfId ÷ 1000）→ 该精灵有异色形态。
   * ⚠ ③ 不能省：光看 ①② 会把 S4 赛季宠物「诅咒狼灵」也判成异色。
   */
  R.isYiseEgg = function (egg) {
    if (!isSpecialEggItem(egg)) return false;
    var pet = Number(egg && egg.petConfId);
    if (!isFinite(pet) || pet <= 0) return false;
    var base = Math.floor(pet / 1000);
    if (pet - base * 1000 === 1) return false;
    return !!(R.YISE_SPRITES || {})[String(base)];
  };

  /**
   * 异色精灵头像（官方 CDN 的 `icon_yise.png`）。
   * 传 base id 或完整的 petConfId 都行；该精灵没有异色形态就返回空串。
   */
  R.yiseIconUrl = function (rawId) {
    var n = Number(rawId);
    if (!isFinite(n) || n <= 0) return "";
    var base = n >= 1e5 ? Math.floor(n / 1e3) : n;
    if (!(R.YISE_SPRITES || {})[String(base)]) return "";
    return "https://game.gtimg.cn/images/rocom/rocodata/jingling/" + base + "/icon_yise.png";
  };

  /**
   * 取蛋的显示名；异色形态在配置表里缺条目时补上「异色」前缀。
   * 抓包解析与导入导出文件两条路都会经过它 —— 见 result-ui.js 的 eggDisplayName()。
   */
  R.eggDisplayNameOf = function (egg) {
    if (!egg) return "";
    var name = String(egg.name == null ? "" : egg.name).trim();
    if (!name || name === "神奇的蛋" || name === "神秘蛋") return name;
    // ⚠ 配置表优先，不能只看 egg.name：egg.name 是引擎**解析那一刻**查表得到的旧值，
    //   而下面 patchYiseEggConfig() 会往配置表里补异色条目，只有重查才能拿到「异色XX」。
    //   （实测 252 个蛋里，除被补的那条外，配置表名与 egg.name 完全一致，不会误伤。）
    var cfg = (R.PetsConfig || {})[String(egg.petConfId)];
    if (cfg && cfg.name) return String(cfg.name);
    return R.isYiseEgg(egg) ? "异色" + name : name;
  };

  // 顺带把缺的异色条目补进 R.PetsConfig，身高/体重区间沿用基础形态。
  // 依据：异色只是换配色，体型区间一致（实测 37520001 / 3752001 完全相同）——
  // 不补的话蛋仓的「大块头 / 小不点」判定会因为查不到配置而整个失效。
  function patchYiseEggConfig(eggs) {
    var P = R.PetsConfig, added = [];
    if (!P) return added;
    (eggs || []).forEach(function (e) {
      if (!e || !R.isYiseEgg(e)) return;
      var key = String(e.petConfId);
      var baseId = Math.floor(Number(e.petConfId) / 1000);
      var base = P[String(baseId * 1000 + 1)];
      if (!key || P[key] || !base) return;
      P[key] = {
        name: "异色" + (base.name || e.name || ""),
        petId: Number(e.petConfId) || null,
        preciousEggType: base.preciousEggType == null ? null : base.preciousEggType,
        heightLow: base.heightLow, heightHigh: base.heightHigh,
        weightLow: base.weightLow, weightHigh: base.weightHigh
      };
      added.push(key + " → 异色" + base.name);
    });
    return added;
  }

  // 抓包解析出口：把解析结果里的异色蛋补进配置表。
  // ⚠ 只改内存里的 R.PetsConfig，不改 exportJson —— 名字统一由显示层兜底，
  //   免得每次抓包都要把几 MB 的 JSON 重新序列化一遍。
  if (R.capture && typeof R.capture.parsePcapBuffer === "function") {
    var origParse = R.capture.parsePcapBuffer;
    R.capture.parsePcapBuffer = function () {
      var ret = origParse.apply(this, arguments);
      try {
        var out = ret && ret.exportJson;
        var data = typeof out === "string" ? JSON.parse(out) : out;
        var added = patchYiseEggConfig(data && data.eggs);
        if (added.length) {
          console.log("[data-patch] 补齐异色蛋配置 " + added.length + " 条：" + added.join("、"));
        }
      } catch (err) { /* 兜底失败不影响主流程 */ }
      return ret;
    };
  }

  var sizeLeft = R.sizeAudit().length;
  console.log("[data-patch] 已应用：身高/体重 " + sizeApplied + " 条（自动）" +
    (manualApplied ? " + " + manualApplied + " 条（手工）" : "") +
    "，图鉴字段 " + encApplied + " 条" +
    (encCreated.length ? "（其中新建 " + encCreated.length + " 条）" : "") +
    "，色卡配色 " + glassAdded + " 条" +
    (eggIconAdded ? "，蛋图 " + eggIconAdded + " 条" : "") +
    (topicHbFilled ? "，课题图鉴补全 " + topicHbFilled + " 只新精灵（序号 " + topicHbRange + "）" : "") +
    (v114Applied
      ? "；自动数据 +" + v114Applied.added + " 只精灵 / 更新 " + v114Applied.updated + " 条"
      : ""));
  if (sizeLeft) {
    console.log("[data-patch] 另有 " + sizeLeft + " 条身高/体重仍是占位值 [10,100]" +
      "（官方数据里没有这些名字）。手工补录见 web/data/size-fixes.js，清单用 R.sizeAudit() 查看。");
  }
})();
