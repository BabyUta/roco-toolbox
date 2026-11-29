/**
 * 草系徽章 · 精灵足迹（实时抓包解析）
 *
 * 干什么：
 *   草系徽章模式下，一边抓包一边看服务器在**「3 选 1」挑战下发哪些候选精灵**，
 *   拿它们跟「冒险日志的已遇见清单」比对，标出还没遇见的，并提醒用户。
 *
 * 协议依据（来自解包配置表 + 多份真实抓包对拍，已实测验证）：
 *   · s2c「3 选 1」候选（★ 真正要抓的）：进关卡时**一次性下发 3 个选项**
 *       f1 { f1 = 0 }
 *       f2 { f1 { f1=1, f2=<事件 id>, f6=<技能×5>, f7=<等级> }
 *            f1 { f1=2, f2=<事件 id>, … }
 *            f1 { f1=3, f2=<事件 id>, … } }
 *       判据：顶层 f2（bytes）下是一串 f1（bytes）条目，条目的 f2 = 事件 id；
 *       再走 R.GRASS_TRIAL.events 把事件 id 换算成 petbase id。
 *   · s2c「挑战结算」（★ 击败后立刻标记「已遇见」）：
 *       顶层 f3 = <本场精灵 petbase id>，f9 × 19 = 奖励条目，f19 × 10 = 奖励标记
 *       （f1 里另有 f6=18 与 f7=<外观 id>）。判据见 tryParseSettle。
 *       地区靠选项里的**节点等级**反推（章节节点表：Lv40~45 索米亚 / 46~55 巨石阵 /
 *       56~65 普拉塔；见 data 的 levelLog）。
 *   · ⚠⚠ 三套「长得像候选但不是」的结构（都踩过坑，别回头）：
 *       1) `f1.f11.f14.f2`        = 大世界野外精灵（试炼地图里 0 帧 / 大世界 212 帧）
 *       2) `f1.f390.f2` 的 f4 条目 = 玩家点开查看某只选项时才下发的单只详情
 *       3) `f1.f2.f1 == f18 == 顶层 f5` = 进入战斗时下发的「携带 + 已选」精灵
 *   · s2c 冒险日志：大帧（约 30KB）
 *       顶层 f2 → f2 → f4[]（3 条 = GRASS_TRIAL_LOG_CONF 的 100/101/102 三页）
 *           f1 = logId，f3[] = 已遇见 base id，f6 = 总数，f7[]×12 = 里程碑
 *       ⚠ 服务器**不主动推送**——实测整份包往往到「退出活动」才更新一次清单，
 *         所以「击败即标记」靠结算帧本地补，两者取并集。
 *
 * ⚠ 本模块**不改动 engine.js**，只在运行时包一层 `liveSession.processFrame`。
 *   这依赖引擎内部结构；引擎大改时本模块的解析会失效（表现为「一直没刷出精灵」），
 *   此时应重跑 tools/audit/probe-trial-decode.js 核对帧结构。
 *
 * 数据：web/data/grass-trial.js（名字/地区名/图标别名，个人已遇见只从抓包来）
 * 挂到：Roco.grassTrial
 */
(function () {
  var R = (window.Roco = window.Roco || {});

  // ================================================================
  // AES-128-CBC（同步）。引擎内部有同款实现，但不对外暴露；
  // 而 crypto.subtle 在 file:// / http:// 这类非安全上下文不可用（安卓 WebView、
  // Electron 都可能命中），所以这里自带一份，保证到处都能解。
  // ================================================================
  var SBOX = [
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16];
  var INV_SBOX = (function () {
    var t = new Array(256);
    for (var i = 0; i < 256; i++) t[SBOX[i]] = i;
    return t;
  })();
  var RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

  function xtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff; }
  function mul(a, b) {
    var r = 0;
    for (var i = 0; i < 8; i++) {
      if (b & 1) r ^= a;
      a = xtime(a);
      b >>= 1;
    }
    return r & 0xff;
  }

  /** 密钥扩展：16 字节 → 44 个 32 位字（= 11 轮密钥） */
  function expandKey(key) {
    var w = [];
    for (var i = 0; i < 4; i++) w[i] = (key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3];
    for (var j = 4; j < 44; j++) {
      var t = w[j - 1];
      if (j % 4 === 0) {
        t = ((t << 8) | (t >>> 24)) >>> 0;
        t = ((SBOX[(t >>> 24) & 0xff] << 24) | (SBOX[(t >>> 16) & 0xff] << 16) |
          (SBOX[(t >>> 8) & 0xff] << 8) | SBOX[t & 0xff]) >>> 0;
        // RCON 从 1 起算：j=4 用 RCON[0]=0x01 … j=40 用 RCON[9]=0x36
        t = (t ^ (RCON[(j >> 2) - 1] << 24)) >>> 0;
      }
      w[j] = (w[j - 4] ^ t) >>> 0;
    }
    return w;
  }

  /** 解一个 16 字节块。state 按列优先存：s[i] 的 row = i&3、col = i>>2 */
  function decryptBlock(b, off, w) {
    var s = [];
    var i, r;
    for (i = 0; i < 16; i++) s[i] = b[off + i];

    // 初始轮：AddRoundKey(10)
    addRoundKey(s, w, 40);
    // 主轮：r = 9 → 1
    for (r = 9; r >= 1; r--) {
      s = invShiftRows(s);
      for (i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
      addRoundKey(s, w, r * 4);
      s = invMixColumns(s);
    }
    // 末轮：没有 InvMixColumns
    s = invShiftRows(s);
    for (i = 0; i < 16; i++) s[i] = INV_SBOX[s[i]];
    addRoundKey(s, w, 0);

    for (i = 0; i < 16; i++) b[off + i] = s[i];
  }

  function addRoundKey(s, w, base) {
    for (var i = 0; i < 16; i++) {
      s[i] ^= (w[base + (i >> 2)] >>> (24 - 8 * (i & 3))) & 0xff;
    }
  }

  function invShiftRows(s) {
    var o = new Array(16);
    for (var c = 0; c < 4; c++) {
      for (var r = 0; r < 4; r++) {
        o[c * 4 + r] = s[(((c - r + 4) % 4) * 4) + r];
      }
    }
    return o;
  }

  function invMixColumns(s) {
    var o = new Array(16);
    for (var c = 0; c < 4; c++) {
      var a0 = s[c * 4], a1 = s[c * 4 + 1], a2 = s[c * 4 + 2], a3 = s[c * 4 + 3];
      o[c * 4] = mul(a0, 14) ^ mul(a1, 11) ^ mul(a2, 13) ^ mul(a3, 9);
      o[c * 4 + 1] = mul(a0, 9) ^ mul(a1, 14) ^ mul(a2, 11) ^ mul(a3, 13);
      o[c * 4 + 2] = mul(a0, 13) ^ mul(a1, 9) ^ mul(a2, 14) ^ mul(a3, 11);
      o[c * 4 + 3] = mul(a0, 11) ^ mul(a1, 13) ^ mul(a2, 9) ^ mul(a3, 14);
    }
    return o;
  }

  /** AES-128-CBC 解密，IV 固定为 16 个零（与引擎一致）。返回 Uint8Array 或 null */
  function aesCbcDecrypt(data, key) {
    try {
      var w = expandKey(key);
      var out = new Uint8Array(data.length);
      var prev = new Uint8Array(16);      // IV = 全零
      for (var off = 0; off + 16 <= data.length; off += 16) {
        var blk = new Uint8Array(16);
        for (var i = 0; i < 16; i++) blk[i] = data[off + i];
        decryptBlock(blk, 0, w);
        for (i = 0; i < 16; i++) out[off + i] = blk[i] ^ prev[i];
        prev = data.subarray(off, off + 16);
      }
      return out;
    } catch (e) {
      return null;
    }
  }

  // ================================================================
  // protobuf 极简解析（宽容：解到不合法字节就停）
  // ================================================================
  function readVarint(b, i) {
    var v = 0, sh = 0, n = 0;
    while (i < b.length) {
      var c = b[i++];
      v += (c & 0x7f) * Math.pow(2, sh);
      sh += 7; n++;
      if (!(c & 0x80)) return [v, i];
      if (n > 9) return null;
    }
    return null;
  }
  function parse(b) {
    var F = [], i = 0;
    while (i < b.length) {
      var t = readVarint(b, i);
      if (!t) break;
      var fn = t[0] >> 3, wt = t[0] & 7;
      if (fn < 1) break;
      i = t[1];
      if (wt === 0) {
        var r = readVarint(b, i);
        if (!r) break;
        F.push([fn, 0, r[0]]); i = r[1];
      } else if (wt === 2) {
        var l = readVarint(b, i);
        if (!l) break;
        if (l[1] + l[0] > b.length) break;
        F.push([fn, 2, b.subarray(l[1], l[1] + l[0])]); i = l[1] + l[0];
      } else if (wt === 1) {
        if (i + 8 > b.length) break;
        F.push([fn, 1, b.subarray(i, i + 8)]); i += 8;
      } else if (wt === 5) {
        if (i + 4 > b.length) break;
        F.push([fn, 5, b.subarray(i, i + 4)]); i += 4;
      } else break;
    }
    return F;
  }
  var M = function (F, fn) { return F.filter(function (x) { return x[0] === fn && x[1] === 2; }).map(function (x) { return x[2]; }); };
  var V = function (F, fn) { return F.filter(function (x) { return x[0] === fn && x[1] === 0; }).map(function (x) { return x[2]; }); };

  // ================================================================
  // 状态
  // ================================================================
  var GT = R.grassTrial = {};
  var active = false;              // 草系徽章模式（实时抓包用）
  var importing = false;           // 正在解析「导入的 pcap 文件」→ 不看模式开关也解析
  var hooked = false;
  var regions = [];                // [{logId,name,total,encountered:{id:true},count}]
  var spawned = [];                // [{id,name,ts,regions:[未遇见的 logId]}]
  var spawnedIds = {};             // 去重：本次抓包下发过的
  var newCount = 0;                // 本次「全新」（三地区都没遇见）的只数
  // 「最近一次」下发的 3 选 1 选项（进关卡 / 点刷新都会整组重发）。
  // ⚠ 与 spawned（历史累积去重）不同：这里是**当前这一组**，刷新后会整体替换，
  //   所以用户一点刷新就能立刻看到「换成了哪几只」（即使那几只以前出现过）。
  var picks = [];
  // 「本次已击败」（本地乐观记录）：{ **形态 id**: { name, logId, ts } }。
  //
  // ⚠⚠ 键必须是**形态 id**，不能是名字。游戏里有大量**同名不同形态**的精灵
  //   （蹦蹦种子 = 3017/3297/3298/3299、迷你乌 = 3537/3540、鸭吉吉 = 3012/3036/3452…，
  //   实测同名多 id 的有 160+ 组）。按名字做键的话，打赢 A 形态会把同名的 B 形态
  //   也一起算成「已击败 / 已遇见」，下次 B 出现就不再提示「未遇见」——正是用户报的：
  //   「ab 都没遇见，先遇到 a 形态，再遇见 b 形态就不会提示 b 未遇见」。
  //
  // ⚠⚠ **一切按形态 id 比，不要按名字**（这里和 `encounteredIn` 是同一套口径）。
  //   游戏里有大量**同名不同形态**的精灵（蹦蹦种子 = 3017/3297/3298/3299、迷你乌 = 3537/3540、
  //   鸭吉吉 = 3012/3036/3452…，实测同名多 id 的有 135 组名字 / 443 个 id），
  //   服务器「已遇见」清单里**每个形态分开记**。按名字做键的话，打赢（或遇见过）A 形态会把
  //   同名的 B 形态也一起算成「已遇见」，B 下次出现就不再提示 —— 正是用户报的：
  //   「ab 都没遇见，先遇到 a 形态，再遇见 b 形态就不会提示 b 未遇见」。
  //
  // ⚠⚠ 曾经为了绕开「迷你乌 3537/3540 误报」而在**和服务器清单比对**那边留了按名字的兜底，
  //   结果是同名形态互相盖掉（用户二次反馈「还是识别不了多形态」）。那个误报的真正原因是
  //   **事件→形态换算挑错了形态**（按名字取到 3537，真实是 3540），已在
  //   `tools/audit/gen-grass-trial.js` 里改成走 event → 战斗配置 → 怪物 → base_id 的精确链路。
  //   所以现在两边都是**按精确形态 id**，别再恢复任何按名字的兜底。
  //
  // ⚠ 为什么要在本地记：服务器**不会**在击败的那一刻重推冒险日志帧（实测整份包只在
  //   退出活动时才更新「已遇见」），只等日志帧的话，用户在后面的关卡还会被提示
  //   「未遇见」——所以结算帧一到就立刻本地记下（按节点等级推出地区），
  //   服务器稍后推真清单时两者取并集，自动收敛。
  var defeated = {};
  var nodeLevel = 0;               // 最近一次「3 选 1」选项的节点等级（用来推地区）
  var listeners = [];
  var logSeen = false;             // 是否已抓到过日志帧（用来提示用户）
  // ⚠⚠ 「**这一次**抓包抓到日志帧没有」必须与 logSeen 分开记：
  //   logSeen 会从存储里恢复成 true（上一次会话的数据），拿它判「到了没」，
  //   首页的自动停止就会**立刻**触发 —— 等的意义全没了。
  var logFrames = 0;               // 本次运行收到的、能解析出地区的日志帧数
  var lastLogAt = 0;               // 最近一次日志帧的时间戳（首页靠它判断「这一轮到了没」）

  /** 占位条目：这些 id 是「随机精灵 / 测试用」，不是真精灵，别显示也别提醒 */
  var PLACEHOLDER_NAME = /随机精灵|测试|无敌鸭吉吉|技能鸭吉吉|技能魔力喵/;

  function baseData() {
    return (R.GRASS_TRIAL && R.GRASS_TRIAL.regionNames) ? R.GRASS_TRIAL.regionNames : {};
  }
  function petName(id) {
    var n = R.GRASS_TRIAL && R.GRASS_TRIAL.petNames;
    return (n && n[id]) || ("精灵 " + id);
  }
  /** 显示用标签 —— **一处口径**：同名多形态的才带形态名（「迷你乌·极昼」），其余就是名字本身。
   *
   *  ⚠ 为什么需要：135 组名字对应多个形态，光看名字**分不出**是谁
   *    （迷你乌 3537 极昼 / 3540 极夜，蹦蹦种子 3017 海神球 / 3297 彩玉球 …），
   *    角标说「本区未见」时，玩家不知道指的是哪一个形态。
   *  ⚠ 形态名只在**同名多形态**时给（`petForms` 只收这些），名字唯一的精灵不标，免得卡片上
   *    到处是「·本来的样子」这种噪音；形态串在生成器里已把「的样子 / 形态」这类后缀去掉，
   *    手机上（卡片一行就 6~7 个字）才放得下。 */
  function petLabel(id) {
    var fm = R.GRASS_TRIAL && R.GRASS_TRIAL.petForms;
    var f = fm && fm[id];
    return f ? (petName(id) + "·" + f) : petName(id);
  }
  GT.labelOf = petLabel;

  /** 节点等级 → 地区 logId（0 = 推不出来）。
   *  等级按章节分段（第一章 Lv40~45 / 第二章 46~55 / 第三章 56~65），
   *  见 data 里的 levelLog（由 tools/audit/gen-grass-trial.js 从章节节点表生成）。 */
  function logOfLevel(lv) {
    var m = R.GRASS_TRIAL && R.GRASS_TRIAL.levelLog;
    return (m && m[lv]) || 0;
  }

  /** 某只精灵「还没遇见」的地区列表。
   *  ⚠⚠ **一律按形态 id 比**（`r.encountered[id]`）—— 这里原来还留了一条「按名字兜底」，
   *    已经删掉了。原因：服务器「已遇见」清单里存的就是**精确形态 id**
   *    （同名多形态是分开记的：蹦蹦种子 3017 海神球 / 3297 彩玉球 / 3298 短毛球 / 3299 象牙球，
   *     实测一份清单里这 4 个可以只出现其中几个），而候选事件现在也能精确换算到形态
   *    （见 `data/grass-trial.js` 的 events，走 event → 战斗配置 → 怪物 → base_id）。
   *    留着按名字兜底 = 只要同名**任意一个**形态被遇见过，其它形态也一起被算成「已遇见」
   *    —— 正是用户反馈的「还是识别不了多形态」。
   *  ⚠ 当初加这条兜底是为了绕开「迷你乌 3537/3540」的误报，而那个误报的真正原因是
   *    **事件→形态换算挑错了形态**（按名字取了 3537，真实是 3540），已在生成器里修好，
   *    所以这里不再需要兜底。改回去之前先想清楚这两件事的关系。 */
  function encounteredIn(r, id) {
    return !!r.encountered[id];
  }
  function missingRegions(id) {
    var rec = defeated[String(id)];              // ← 按**形态 id**找本地记录，不能按名字
    return regions.filter(function (r) {
      if (encounteredIn(r, id)) return false;
      // rec.logId = 0 表示推不出地区：那就不挑地区（已确知「遇见过」，不该再提醒）
      if (rec && (rec.logId === 0 || rec.logId === r.logId)) return false;
      return true;
    }).map(function (r) { return r.logId; });
  }
  /** 「三地区都没遇见」——regions 为空（还没抓到日志帧）时没有判据，一律 false */
  function isNewPet(id) {
    return regions.length > 0 && missingRegions(id).length === regions.length;
  }

  /**
   * 小卡右上角那个角标的文案 —— **一处口径**：结果页的「服务器下发 / 本次选项」都读它，
   * 别在 UI 里再拼一次（拼两份必然会走偏）。
   *
   * ⚠⚠ 这里原来写的是 `'差' + N + '区'`（差1区 / 差2区）——用户反馈看不懂，
   *   会被当成**地名**（「显示差1区差2区类似让用户有困扰」）。现在改成说人话的三种：
   *     new  「新」       三个地区都没遇见过            （红）
   *     part 「本区未见」  别处遇见过、当前这一区还没遇见  （橙）
   *     done 「已击败」    这一场本地打赢过              （绿）
   *   `part` 只在**能定位到当前关卡所在地区**时才给 —— 推不出地区就别猜，宁可不显示角标。
   */
  function badgeFor(id, miss, isNew, isDefeated) {
    if (isNew) return { kind: "new", text: "新", title: "三个地区都还没遇见过" };
    if (isDefeated) return { kind: "done", text: "已击败", title: "这一场已经打赢过" };
    var reg = regionForLevel();
    if (!reg) return null;
    var list = miss || missingRegions(id);
    if (list.indexOf(reg.logId) >= 0) {
      return { kind: "part", text: "本区未见",
        title: "「" + (reg.name || "") + "」还没遇见过（别处已经遇见过）" };
    }
    return null;
  }

  /** 初始化 regions 为**空**（不塞任何解包基线）——
   *  「已遇见清单 / total」是个人存档数据，每个人的都不一样，只有抓包抓到冒险日志帧
   *   才会被服务器数据填充；抓不到就一直是空，界面只显示「还没拿到数据」的引导。 */
  function resetRegionsFromBase() {
    regions = [];
  }

  // ----------------------------------------------------------------
  // 跨页共享：index.html 负责「开始/停止抓包」，result.html 负责「看」。
  //   两者是**两个页面**（跳转 = location.href），模块状态各自一份内存 ——
  //   所以「模式开着没」「已经刷出过哪些」必须落 localStorage 才能跨过去。
  //   ⚠ localStorage 的 storage 事件只在**别的页面**触发（写的那页收不到），
  //     天然不会自己触发自己；再配合「内容没变就不写」，两页同时开着也不会来回刷。
  // ----------------------------------------------------------------
  var MODE_KEY = "ROCO_GRASS_MODE";        // "1" / 不存在
  var LIVE_KEY = "ROCO_GRASS_LIVE";        // {active, logSeen, spawned:[...]}
  var lastPayload = "";                    // 上一次落盘的内容（用来判断「变了没」）
  var storageBound = false;

  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  /** 把 spawned 按 ts 降序整理（合并两边数据时保证两页得到**同一份**顺序，避免来回写） */
  function sortSpawned() {
    spawned.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    if (spawned.length > 200) {
      spawned.length = 200;
      // 截断后同步去重表，否则被截掉的 id 再也回不来（表现为「同一只不再记录」）
      spawnedIds = {};
      spawned.forEach(function (it) { spawnedIds[it.id] = true; });
    }
  }

  /** 落盘（内容没变就跳过）。⚠ 要把「已遇见清单 regions」也存下去：
   *   spawned 的「未遇见 / 全新」判定依赖 regions，光存 spawned 不存 regions，
   *   新页面恢复时 regions 是空的 → 每只都被误判成「全新」（newCount = 全部）。 */
  function serializeRegions() {
    return regions.map(function (r) {
      return { logId: r.logId, name: r.name, total: r.total, encountered: Object.keys(r.encountered).map(Number) };
    });
  }
  /** 一份可序列化的状态快照：落盘（LIVE_KEY）与写进**导出文件**用的是同一份。
   *  ⚠ 两边必须是同一个形状，否则「文件里的草系数据」和「存储里的」会各认各的。 */
  function snapshot() {
    return {
      active: active, logSeen: logSeen,
      regions: serializeRegions(),
      picks: picks,
      defeated: serializeDefeated(),
      spawned: spawned.map(function (it) {
        return it.kind === "event" ? { e: it.eid, ts: it.ts } : { id: it.id, ts: it.ts };
      })
    };
  }
  function persist() {
    var payload = JSON.stringify(snapshot());
    if (payload === lastPayload) return;
    lastPayload = payload;
    lsSet(MODE_KEY, active ? "1" : "");
    // ⚠ 写失败必须出声：localStorage 满的时候这份会**静默**丢，结果页的「已遇见」就永远是空的
    //   （草系数据全靠这个键跨页；它才 2~3KB，正常情况下一定写得进去）。
    if (!lsSet(LIVE_KEY, payload)) {
      console.error("[grass-trial] ROCO_GRASS_LIVE 写入失败（localStorage 可能已满）—— " +
        "草系数据无法带到结果页，已遇见会显示为空。payload=" + payload.length + " 字符");
    }
  }

  /** 本地已击败记录 → 可落盘的紧凑形式：[[名字, 形态id, logId, ts], …]
   *  ⚠ 写出去时名字在前、id 在后；**读回来按 id 做键**（键是 id，理由见 `defeated` 的说明）。 */
  function serializeDefeated() {
    return Object.keys(defeated).map(function (k) {
      var d = defeated[k];
      return [petLabel(Number(k)), Number(k) || 0, d.logId || 0, d.ts || 0];
    });
  }
  function restoreDefeated(arr) {
    defeated = {};
    (arr || []).forEach(function (row) {
      if (!row) return;
      var id = Number(row[1]) || 0;
      // ⚠ 没有形态 id 的老记录**直接丢**：按名字塞回去会让同名不同形态又粘在一起，
      //   正是这次要修的 bug。老会话最多丢一两条本地记录，服务器清单会补回来。
      if (!id) return;
      defeated[String(id)] = { name: petLabel(id), id: id, logId: row[2] || 0, ts: row[3] || 0 };
    });
  }

  /** 从落盘对象恢复 regions（反序列化 encountered 数组 → {id:true}） */
  function restoreRegions(obj) {
    if (!obj || !obj.regions || !obj.regions.length) return;
    regions = obj.regions.map(function (r) {
      var set = {};
      // ⚠ 存储里写的是**数组**（省体积），但老版本 / 手写 / 被别的东西污染过的 payload
      //   可能是对象甚至字符串 —— 直接 forEach 会抛 TypeError，把整页带掉。
      //   这里统一「两种都认，认不出来就当空」（草系键是跨页唯一的来源，宁可少显示也别崩）。
      var ids = Array.isArray(r.encountered) ? r.encountered
        : (r.encountered && typeof r.encountered === "object" ? Object.keys(r.encountered) : []);
      ids.forEach(function (id) { set[id] = true; });
      return { logId: r.logId, name: r.name, total: r.total || 0, encountered: set, count: ids.length };
    });
  }

  /** 读另一页写下的状态；只合并不回写（合并不改变内容 → 不会形成回写循环） */
  function onStorage(ev) {
    if (ev && ev.key && ev.key !== MODE_KEY && ev.key !== LIVE_KEY) return;
    var nextActive = lsGet(MODE_KEY) === "1";
    if (nextActive !== active) {
      active = nextActive;
      if (active) { hookEngine(); hookSession(); }
      notify();
    }
    var raw = lsGet(LIVE_KEY);
    if (!raw) return;
    var obj;
    try { obj = JSON.parse(raw); } catch (e) { return; }
    restoreRegions(obj);                       // 先恢复已遇见清单，spawned 的「未遇见」判定才正确
    if (obj.picks) picks = obj.picks;
    restoreDefeated(obj.defeated);
    var before = spawned.length + "|" + logSeen;
    (obj.spawned || []).forEach(function (it) {
      if (!it) return;
      if (it.e != null) {                       // 非精灵选项（魔力之源等）
        var ekey = "e" + it.e;
        if (spawnedIds[ekey]) return;
        spawnedIds[ekey] = true;
        var enm = (R.GRASS_TRIAL.eventNames || {})[it.e] || ("事件 " + it.e);
        spawned.push({ kind: "event", eid: it.e, name: enm, ts: it.ts || 0, missingIn: [], isNew: false });
        return;
      }
      if (it.id == null || spawnedIds["p" + it.id]) return;
      spawnedIds["p" + it.id] = true;
      spawned.push({ kind: "pet", id: it.id, name: petLabel(it.id), ts: it.ts || 0,
        missingIn: missingRegions(it.id), isNew: isNewPet(it.id) });
    });
    if (obj.logSeen) logSeen = true;
    sortSpawned();
    recomputeNew();
    // 合并后如果内容没变（before 相同），lastPayload 也已一致，不会再写；
    // 若确实拿到了新东西，则同步 lastPayload，免得自己又写一遍触发对方再回写。
    lastPayload = JSON.stringify({
      active: active, logSeen: logSeen,
      regions: serializeRegions(),
      picks: picks,
      defeated: serializeDefeated(),
      spawned: spawned.map(function (it) {
        return it.kind === "event" ? { e: it.eid, ts: it.ts } : { id: it.id, ts: it.ts };
      })
    });
    if (before !== spawned.length + "|" + logSeen) notify();
  }

  /**
   * 从落盘状态恢复（只补空，不覆盖已有内容）。
   * @param {string} [rawOverride] 给「导入的 JSON 文件」用：把**文件里那份**当成落盘内容喂进来。
   *   ⚠ 走同一个入口，是为了让「跨页恢复」与「导入文件」用**同一套合并判据**（各写一份必然走偏）。
   */
  function seedFromStorage(rawOverride) {
    var raw = rawOverride || lsGet(LIVE_KEY);
    if (!raw) return;
    var obj;
    try { obj = JSON.parse(raw); } catch (e) { return; }
    // ⚠ 整段包 try/catch：这个键是**上一个页面**写的，谁也不知道里面是什么（老版本结构、
    //   被别的东西污染、手改过…）。抛出去的 TypeError 会直接把结果页的渲染带掉 ——
    //   草系页签宁可少显示几项，也不能让整页崩。
    try {
    restoreRegions(obj);                       // 先恢复已遇见清单
    if (obj.picks) picks = obj.picks;
    restoreDefeated(obj.defeated);
    (obj.spawned || []).forEach(function (it) {
      if (!it) return;
      if (it.e != null) {                       // 非精灵选项（魔力之源等）
        var ekey = "e" + it.e;
        if (spawnedIds[ekey]) return;
        spawnedIds[ekey] = true;
        var enm = (R.GRASS_TRIAL.eventNames || {})[it.e] || ("事件 " + it.e);
        spawned.push({ kind: "event", eid: it.e, name: enm, ts: it.ts || 0, missingIn: [], isNew: false });
        return;
      }
      if (it.id == null || spawnedIds["p" + it.id]) return;
      spawnedIds["p" + it.id] = true;
      spawned.push({ kind: "pet", id: it.id, name: petLabel(it.id), ts: it.ts || 0,
        missingIn: missingRegions(it.id), isNew: isNewPet(it.id) });
    });
    if (obj.logSeen) logSeen = true;
    sortSpawned();
    recomputeNew();
    lastPayload = raw;
    } catch (e) {
      console.error("[grass-trial] ROCO_GRASS_LIVE 结构异常，已忽略（页面不受影响）：" + (e && e.message));
    }
  }

  GT.init = function () {
    resetRegionsFromBase();
    // 读上一次的模式状态（首页开了模式 → 跳到结果页仍然算开着）
    active = lsGet(MODE_KEY) === "1";
    seedFromStorage();
    if (!storageBound && window.addEventListener) {
      window.addEventListener("storage", onStorage);
      storageBound = true;
    }
    hookEngine();
  };
  GT.isActive = function () { return active; };
  GT.setActive = function (v) {
    var next = !!v;
    if (next === active) { notify(); return; }
    active = next;
    if (active) { hookEngine(); hookSession(); }
    persist();
    notify();
  };
  GT.resetRun = function () {
    spawned = []; spawnedIds = {}; newCount = 0; picks = [];
    defeated = {}; nodeLevel = 0;
    lastPayload = "";        // 强制下次 persist 真的写下去
    persist();
    notify();
  };
  GT.hasLogData = function () { return logSeen; };
  /** 「**这一次**抓包」收到过日志帧没有（与 hasLogData 不同：那个含上次会话恢复的数据）。
   *  首页的自动停止靠它：数据收集完整后**再等等**，等日志帧到了才停（否则「已遇见」会丢）。 */
  GT.logFrames = function () { return logFrames; };
  GT.lastLogAt = function () { return lastLogAt; };
  /**
   * 首页「自动停止」要不要**再等一等**日志帧（= 已遇见清单）。
   * @param {number} startedAt 本次抓包开始的时刻（首页在 startCapture 前记的）
   * @returns {boolean} true = 还没等到，应当等；false = 可以立刻停
   *
   * ⚠⚠ 判据只能是「**这一轮**有没有日志帧」= `lastLogAt >= startedAt`：
   *   · 用 `hasLogData()` 会立刻放行 —— 它从 localStorage 恢复成 true，是**上一次**会话的；
   *   · 不知道开始时刻（0：从结果页返回后恢复的会话）→ 不等，避免无谓地拖 60 秒。
   * ⚠ 它必须放在这里（而不是首页里另算）：`lastLogAt` 是模块的状态，只在这里读得到；
   *   而且做成纯函数，检查脚本能直接断言（见 pcapimport-check E 段）。
   */
  GT.shouldWaitForLog = function (startedAt) {
    if (!startedAt) return false;
    return lastLogAt < startedAt;
  };
  /**
   * 清空**这一轮的过程数据** —— 停止抓包时调一次。
   *
   * 清三样（都是「本轮」的，跟账号档案无关）：
   *   · `spawned`    服务器下发（本轮刷出的精灵 / 事件）
   *   · `defeated`   本次已击败
   *   · `picks`      本次选项（3 选 1 点过的）
   * **不动** `regions` / `logSeen`（「已遇见」是冒险日志下发的**账号静态档案**）。
   *
   * ⚠ 一开始只清了 `spawned`（用户随后指出：本次已击败 / 本次选项也是这一轮的，也该一起清）
   *   —— 少清那两样，下一轮进来还挂着上一轮的记录，看着像「怎么又刷出来了」。
   * ⚠ 语义与「清空本轮」按钮（`resetRun`）完全一致，共用同一段实现，别再各写一份。
   */
  GT.clearRound = function () {
    var had = !!(spawned.length || picks.length || Object.keys(defeated).length);
    GT.resetRun();                 // spawned / picks / defeated / nodeLevel + persist + notify
    return had;
  };
  GT.onChange = function (cb) { listeners.push(cb); };

  /**
   * 把当前草系状态打包成**可写进导出 JSON** 的普通对象。
   * 为什么要有它：这份状态是抓包过程中攒出来的（来自冒险日志帧），**不属于引擎的解析结果**，
   *   所以引擎的导出里没有它 —— 不带上，用户把 JSON 文件重新载入（或换台机器打开）时，
   *   「已遇见」就永远是空的（用户报过）。
   * ⚠ 不带 `active`：导入一份文件**不该**顺手把「草系徽章模式」打开（模式的真源是
   *   `ROCO_GRASS_MODE`，见 setActive / init）。
   */
  GT.exportState = function () {
    var s = snapshot();
    delete s.active;
    return s;
  };

  /**
   * 用**一份外部状态**替换当前状态 —— 给「导入的 JSON 文件」用。
   * ⚠ 与 seedFromStorage 的语义差别：那个是「同一浏览器另一页写的」，只**补空**；
   *   这个是用户**明确导入**的一份数据 → **文件说了算**（否则会和本机上一次的残留混成两套）。
   * ⚠ 空的 / 缺字段的 payload 直接忽略：老版本导出的文件里没有 `grass` 字段，
   *   不能因为「文件里没有」就把本机已经拿到的「已遇见」清掉。
   */
  GT.importState = function (obj) {
    if (!obj || typeof obj !== "object") return false;
    var hasData = !!(obj.logSeen || (obj.regions || []).length || (obj.spawned || []).length ||
      (obj.defeated || []).length || (obj.picks || []).length);
    if (!hasData) return false;
    try {
      // 清空 → 再喂给 seedFromStorage，它就变成「整份替换」而不是「补空」
      resetRegionsFromBase();
      picks = []; defeated = {}; spawned = []; spawnedIds = {}; logSeen = false;
      lastPayload = "";
      var payload = JSON.stringify(obj);
      // ⚠ 必须落盘：用户可能又回首页 / 再进结果页，那时只能靠这个键
      lsSet(LIVE_KEY, payload);
      seedFromStorage(payload);   // 合并判据与跨页恢复完全一致（lastPayload 也由它对齐）
      notify();
      return true;
    } catch (e) {
      console.error("[grass-trial] 导入的草系数据异常，已忽略（页面不受影响）：" + (e && e.message));
      return false;
    }
  };

  /** 给 UI 用的单只查询（与模块内部判据**同一套**逻辑，别在 UI 里另写一份） */
  GT.infoFor = function (id) {
    var miss = missingRegions(id);
    var isNew = isNewPet(id);
    var isDef = !!defeated[String(id)];          // ⚠ 按**形态 id**查本地已击败（键就是它）
    return { missingIn: miss, isNew: isNew, defeated: isDef,
      badge: badgeFor(id, miss, isNew, isDef) };  // badge 也是**一处口径**，UI 直接用
  };
  /** 某地区「本地已击败」的条目（UI 要把它们并进已遇见网格，免得和角标矛盾） */
  GT.localForRegion = function (logId) {
    return defeatedList().filter(function (d) { return d.logId === logId; });
  };

  /**
   * 某地区的「已遇见」**有效数** = 冒险日志下发的 `encountered` ∪ **本地已击败**（日志里还没有的）。
   *
   * ⚠⚠ 为什么必须并上本地已击败：服务器**不在击败那一刻**重推冒险日志
   *   （实测往往到「退出活动」才更新一次清单），所以只数日志的话，
   *   玩家刚打赢的那只**不会立刻计入** —— 表现就是悬浮窗 / 状态栏的「已遇见」
   *   打完一场还是老数字（用户报的：「悬浮框的已遇见在击败要实时更新」）。
   *   本地「已击败」是结算帧当场记下的（见 tryParseSettle），并上它就能立刻 +1。
   *
   * ⚠ 去重要按 **id**：日志里已经有的那只不能再加一遍（否则同一个数字会越滚越大）。
   * ⚠ 所有显示「已遇见」的地方都必须走这个函数（悬浮窗 / 状态栏 / 统计卡）——
   *   各写一份必然走偏（用户明确要求过「草系数字一份口径」）。
   */
  GT.seenOf = function (r) {
    if (!r) return 0;
    var seen = Number(r.count) || 0;
    var total = Number(r.total) || 0;
    defeatedList().forEach(function (d) {
      if (!d || d.logId !== r.logId) return;
      if (r.encountered && r.encountered[d.id]) return;    // 日志里已经算过了 → 跳过
      seen++;
    });
    return (total > 0 && seen > total) ? total : seen;     // 别超过总数
  };

  /** 三个地区合起来的口径（状态栏 `草系徽章:seen/total`、页签徽标、悬浮窗副标题都用它） */
  GT.seenTotals = function () {
    var seen = 0, total = 0, list = [];
    regions.forEach(function (r) {
      var s = GT.seenOf(r);
      var t = Number(r && r.total) || 0;
      seen += s;
      total += t;
      list.push({ logId: r && r.logId, name: (r && r.name) || "", seen: s, total: t });
    });
    return { seen: seen, total: total, regions: list };
  };

  /** 当前关卡所属的地区（冒险日志的哪一页）——「本次选择」的副标题要报它的进度 */
  function regionForLevel() {
    var ll = R.GRASS_TRIAL && R.GRASS_TRIAL.levelLog;
    var want = (ll && nodeLevel) ? ll[nodeLevel] : null;
    if (want == null) return null;
    for (var i = 0; i < regions.length; i++) {
      if (regions[i] && regions[i].logId === want) return regions[i];
    }
    return null;
  }

  /**
   * 组装「游戏内悬浮提示」的内容（安卓端原生把它画在游戏上面，见 `Overlay.kt`）。
   *
   *   返回 JSON 字符串；没有「本次选择」时返回 null（别在屏幕上挂一块空的）。
   *   `c` = 颜色：r 红（**没遇见过**）/ w 白（已遇见）/ y 黄（非精灵选项，如「魔力之源」）
   *
   * ⚠⚠ 这段逻辑**必须在草系模块里**，不能留在 `js/android-bridge.js`：后者是
   *   `LOCAL_ONLY`（永不热更，绑死原生接口），放那里等于「改个文案都要发版」。
   *   这里只算内容、不管画 —— 桥接那边只管把字符串推给原生。
   */
  GT.overlayPayload = function () {
    if (!picks.length) return null;
    var items = [];
    picks.forEach(function (p) {
      if (!p) return;
      if (p.kind === "event") { items.push({ t: p.name || "事件", c: "y" }); return; }
      var info = GT.infoFor(p.id);
      items.push({ t: p.name || ("精灵 " + p.id), c: info.isNew ? "r" : "w" });
    });
    if (!items.length) return null;

    var reg = regionForLevel();
    var name = "", seen = 0, total = 0;
    if (reg) {
      name = reg.name || "";
      seen = GT.seenOf(reg);
      total = Number(reg.total) || 0;
    } else {
      var t = GT.seenTotals();                            // 定位不到地区 → 报三个地区合计
      seen = t.seen;
      total = t.total;
    }
    var sub = name;
    if (total > 0) sub += (name ? " · " : "") + "已遇见 " + seen + "/" + total;

    return JSON.stringify({ show: true, title: "本次选择", items: items, sub: sub });
  };

  function notify() { listeners.forEach(function (cb) { try { cb(); } catch (e) {} }); }

  // ----------------------------------------------------------------
  // 订阅实时流（**只订阅，不重启抓包**）—— 给「结果页」用。
  //
  // 为什么需要：跳转是 location.href，首页 unload 时 SSE 就断了；而 cap-bridge
  // 的捕获本身**不受订阅影响**（/api/stream 是「每客户端独立队列 + 广播」，
  // 断开只是把队列移出广播集合）。所以结果页自己再挂一条 SSE 就能继续收数据，
  // 而且会重新收到 pcap 全局头（cap-bridge 每次连接都补发一次），正好喂给
  // 本页那个全新的 liveParser。
  //
  // ⚠ 引擎的字节回调里有 `if (stats.isCapturing && ...)` 门禁 ——
  //   结果页从没调过 startCapture，那个标志是 false，字节会被直接丢掉。
  //   所以这里显式把它置 true（语义上也对：cap-bridge 确实还在抓）。
  // ----------------------------------------------------------------
  var attached = false;
  GT.attachLive = function () {
    if (!active) return false;
    // 安卓端走 VpnService 直采，没有可供网页订阅的 HTTP/SSE 流
    //（web-bridge 在安卓下也会指向 127.0.0.1:8765，只会空转重连）
    if (window.RocoNative) return false;
    var api = window.electronAPI;
    if (!api || typeof api.attachStream !== "function" || !R.capture) return false;
    if (attached) return true;
    try {
      if (R.capture.initLiveParser) R.capture.initLiveParser();          // 先建 liveSession/hook
      // ⚠ 紧接着补会话密钥：本页是**中途接上流**的，永远等不到登录握手帧（kind 1002），
      //   不补的话引擎会把每一帧都丢掉（`if ("4013" !== t2 || !e.aesKey) return`）——
      //   实测就是 `calls=N / noKey=N / decrypted=0`，页面上什么都不会出来。
      if (R.captureSession && R.captureSession.keyBridgeTick) R.captureSession.keyBridgeTick();
      if (R.capture.stats) R.capture.stats.isCapturing = true;           // 过引擎的门禁
      if (R.capture._ensureOnPcapBytes) R.capture._ensureOnPcapBytes();  // 注册字节回调
      api.attachStream();                                                // 再开 SSE
      attached = true;
      return true;
    } catch (e) { return false; }
  };
  GT.isAttached = function () { return attached; };

  GT.getState = function () {
    return {
      active: active,
      regions: regions,
      spawned: spawned,
      picks: picks,
      defeated: defeatedList(),
      defeatedMap: defeated,
      nodeLevel: nodeLevel,
      newCount: newCount,
      hasLog: logSeen
    };
  };

  /** 本地已击败记录 → 显示用列表（按时间倒序）。
   *  ⚠ `defeated` 的键是**形态 id**，名字存在记录里 —— 别再把键当名字用（这是本次修的 bug）。 */
  function defeatedList() {
    return Object.keys(defeated).map(function (k) {
      var d = defeated[k];
      var id = Number(k) || d.id || 0;
      return { name: petLabel(id), id: id, logId: d.logId || 0, ts: d.ts || 0 };
    }).sort(function (a, b) { return b.ts - a.ts; });
  }

  // ================================================================
  // hook 引擎：拿到 4013 帧
  // ================================================================
  function hookEngine() {
    if (hooked || !R.capture) return;
    var cap = R.capture;

    // 引擎在 initLiveParser() 里建 liveSession，所以包住它，建完立刻 hook
    if (typeof cap.initLiveParser === "function" && !cap.__gtWrapped) {
      var origInit = cap.initLiveParser;
      cap.initLiveParser = function () {
        var r = origInit.apply(this, arguments);
        try { hookSession(); } catch (e) {}
        return r;
      };
      cap.__gtWrapped = true;
      cap.__gtOrigInit = origInit;
    }

    // ⚠⚠ 还有第二条「建 liveSession」的路径 —— **导入本地 PCAP 文件**：
    //     R.capture.parsePcapBuffer() 自己 new 一个会话，**不经过** initLiveParser
    //     （上面那个包装因此挂不上），而字节是在它的 feed() 里**当场**处理掉的 ——
    //     等解析完再 hook 就已经晚了。所以这里先补两件事：
    //       ① parsePcapBuffer 前后各 hook 一次（结构变了也能兜住）；
    //       ② liveSession 还不存在时，先建一个**空会话**把原型挂住（不喂字节、无副作用）——
    //          hook 挂的是**原型**，之后 parsePcapBuffer 新建的会话自动生效。
    //     不补的话：导入的包里草系徽章**永远解析不出来**（页面全空），实测就是这个表现。
    if (typeof cap.parsePcapBuffer === "function" && !cap.__gtWrappedParse) {
      var origParsePcap = cap.parsePcapBuffer;
      cap.parsePcapBuffer = function () {
        try { hookSession(); } catch (e) {}
        // ⚠ 「导入本地 PCAP」= 用户**明确**要求解析这一份文件，所以**不要求模式开着**：
        //   模式开关是给「实时抓包」用的（决定要不要一边抓一边解析、要不要一直不停止），
        //   而导入的是一份历史文件，里面的草系数据当然也要读出来。
        //   以前只看 active → 没开模式就导入，草系徽章整页空白（用户报过「已遇见还是空的」）。
        importing = true;
        try {
          return origParsePcap.apply(this, arguments);
        } finally {
          importing = false;
        }
      };
      cap.__gtWrappedParse = true;
    }
    if (!cap.liveSession && typeof cap.__gtOrigInit === "function") {
      try { cap.__gtOrigInit.call(cap); } catch (e) {}
    }
    hookSession();
  }

  function hookSession() {
    if (hooked || !R.capture || !R.capture.liveSession) return;
    var proto = Object.getPrototypeOf(R.capture.liveSession);
    if (!proto || proto.__gtHooked) return;
    var orig = proto.processFrame;
    if (typeof orig !== "function") return;
    proto.processFrame = function (e, h2) {
      var r = orig.apply(this, arguments);
      // ⚠⚠ **不要**在这里加「模式开着才解析」的门（曾经是 `if (active || importing)`）。
      //   「模式关着」不只是「导入 pcap」这一种情形 —— **实时抓包时模式也可能是关的**，
      //   而那正是用户要的那条路：
      //     · 自动停止要**等**「已遇见」下发（首页 grassLogArrived 看的是 lastLogAt），
      //       而 lastLogAt 只有解析过日志帧才会有值 → 不解析 = 永远等不到 = 干等满 60 秒才停；
      //     · 导出 JSON 里的 grass（含已遇见）也来自解析结果 → 不解析 = 文件里没有它。
      //   「只显示已遇见、不出战斗数据」这条规则由 inspect() 内部管：
      //   tryParseLog 永远跑；tryParseSpawn / tryParseSettle 只在 active 时跑。
      try { inspect(e, h2); } catch (err) {}
      return r;
    };
    proto.__gtHooked = true;
    hooked = true;
  }

  // ================================================================
  // 帧解析
  // ================================================================
  var KIND = [0x34, 0x30, 0x31, 0x33];   // "4013"

  // 诊断计数器：控制台里 Roco.grassTrial.debug() 能看到解析链路走到哪一步，
  // 「一直没刷出精灵」时先看它，能立刻区分是没 hook 上、解密失败、还是判据太严。
  var dbg = { calls: 0, s2c: 0, decrypted: 0, magic: 0, small: 0, mid: 0, big: 0, spawnHit: 0, logHit: 0, settleHit: 0,
    noH2: 0, noKind: 0, noBody: 0, noSess: 0, noKey: 0, not4013: 0, isC2s: 0, badLen: 0, noPlain: 0, noMagic: 0 };
  GT.debug = function () { return {
    calls: dbg.calls, s2c: dbg.s2c, decrypted: dbg.decrypted, magic: dbg.magic,
    small: dbg.small, mid: dbg.mid, big: dbg.big,
    spawnHit: dbg.spawnHit, logHit: dbg.logHit, settleHit: dbg.settleHit,
    active: active, importing: importing, hooked: hooked,
    spawned: spawned.length, defeated: Object.keys(defeated).length,
    // ⚠ 会话密钥：**没有它就一帧都解不开**（`noKey` 会等于 calls，其它计数全是 0）。
    //   密钥只在登录握手帧（kind 1002）里下发一次，而结果页是中途接上流的 —— 所以看这两个值：
    //   hasKey=false + keyStored=false → 这一次抓包全程没拿到密钥（多半没在抓包期间重新登录）；
    //   hasKey=false + keyStored=true  → 复用的那份没补上（capture-session 的补丁没生效）。
    hasKey: !!(R.captureSession && R.captureSession.hasSessionKey && R.captureSession.hasSessionKey()),
    keyStored: !!(R.captureSession && R.captureSession.storedKeyAvailable && R.captureSession.storedKeyAvailable()),
    drops: { noH2: dbg.noH2, noKind: dbg.noKind, noBody: dbg.noBody, noSess: dbg.noSess,
      noKey: dbg.noKey, not4013: dbg.not4013, isC2s: dbg.isC2s, badLen: dbg.badLen,
      noPlain: dbg.noPlain, noMagic: dbg.noMagic }
  }; };

  function inspect(sess, h2) {
    dbg.calls++;
    if (!h2) { dbg.noH2++; return; }
    if (!sess) { dbg.noSess++; return; }
    if (!h2.kind) { dbg.noKind++; return; }
    if (!h2.body) { dbg.noBody++; return; }
    if (!sess.aesKey) { dbg.noKey++; return; }
    var k = h2.kind;
    // ⚠ h2.kind 是 **2 字节**（0x4013 的大端 16 位），不是 4 个 ASCII 字符。
    //   （调试时用 kind.map(b=>b.toString(16)).join('') 打出来是 "4013"，很容易误判成 '4','0','1','3'）
    if (k.length !== 2 || k[0] !== 0x40 || k[1] !== 0x13) { dbg.not4013++; return; }
    if (h2.direction === "c2s") { dbg.isC2s++; return; }
    dbg.s2c++;
    var body = h2.body;
    if (body.length % 16 !== 0) return;

    var plain = aesCbcDecrypt(body, sess.aesKey);
    if (!plain) return;
    dbg.decrypted++;
    var at = indexOfMagic(plain);
    if (at < 0) return;
    dbg.magic++;
    var pay = plain.subarray(at + 6);
    if (pay.length < 4) return;

    // ⚠⚠ 三个解析器**全跑**，不要再拿「帧长」当路标分流。
    //   旧写法是「>10KB 才算冒险日志、<3KB 才算候选/结算」，**中间 3~10KB 整段被丢掉** ——
    //   而实测 4013 的 s2c 帧长是连续分布的（某个包里就有 8832 / 8128 / 5200 / 3504 / 3200），
    //   而「冒险日志」帧的大小取决于**你已经遇见过多少只**：玩家清单越小帧越小，正好可能落进盲区
    //   → 日志解析不到 → 草系徽章「已遇见」永远是空的（用户报过）。
    //   三个解析器各自都有**结构校验**、互斥，多跑一遍只是一次 protobuf 解析，不值得为省这点
    //   开销冒「静默丢数据」的风险。mid 计数器留着，方便下次一眼看出盲区里到底有多少帧。
    if (pay.length > 10000) dbg.big++;
    else { dbg.small++; if (pay.length > 3000) dbg.mid++; }
    tryParseLog(pay);
    // ⚠ 「服务器下发 / 本次选项 / 本次已击败」是**战斗过程数据**。
    //   模式关着（只可能是「导入 pcap」这条路）时用户明确要求：**只显示已遇见** ——
    //   所以这里连解析都不做（顺便省一半开销），免得那些数据悄悄混进「已遇见」的判定里。
    if (active) {
      tryParseSpawn(pay);
      tryParseSettle(pay);
    }
  }

  function indexOfMagic(b) {
    var lim = Math.min(b.length - 4, 64);
    for (var i = 0; i <= lim; i++) {
      if (b[i] === 0x55 && b[i + 1] === 0xaa && b[i + 2] === 0x00 && b[i + 3] === 0x00) return i;
    }
    return -1;
  }

  /** 冒险日志：顶层 f2 → f2 → f4[]（三页） */
  function tryParseLog(pay) {
    var F = parse(pay);
    var f2 = M(F, 2);
    if (!f2.length) return;
    var inner = parse(f2[0]);
    var inner2 = M(inner, 2);
    if (!inner2.length) return;
    var root = parse(inner2[0]);
    var chaps = M(root, 4).map(parse);
    if (!chaps.length) return;

    var got = [];
    chaps.forEach(function (cr) {
      var logId = V(cr, 1)[0];
      var total = V(cr, 6)[0];
      var ids = V(cr, 3);
      if (logId == null || !ids.length) return;
      var set = {};
      ids.forEach(function (id) { set[id] = true; });
      got.push({ logId: logId, total: total || 0, encountered: set, count: Object.keys(set).length });
    });
    if (!got.length) return;

    // 合并进现有 regions（保留名字）
    var nameOf = {};
    regions.forEach(function (r) { nameOf[r.logId] = r.name; });
    var rn = baseData();                       // regionNames（固定地区名映射）
    Object.keys(rn).forEach(function (k) { if (!nameOf[k]) nameOf[k] = rn[k]; });
    regions = got.map(function (g) {
      return { logId: g.logId, name: nameOf[g.logId] || ("日志页 " + g.logId), total: g.total, encountered: g.encountered, count: g.count };
    });
    logSeen = true;
    logFrames++;
    lastLogAt = Date.now();
    dbg.logHit++;
    recomputeNew();
    persist();
    notify();
  }

  /**
   * 抓「3 选 1」候选精灵 —— 进关卡时**一次性下发的 3 个选项**。
   *
   * 实测（2026-09-28，进试炼抓包对拍，与玩家口述完全一致）：
   *   f1 { f1 = 0 }
   *   f2 {
   *     f1 { f1 = 1, f2 = <事件 id>, f3 = …, f6 = <技能 id ×5>, f7 = <等级> }  ← 选项 1
   *     f1 { f1 = 2, f2 = <事件 id>, … }                                       ← 选项 2
   *     f1 { f1 = 3, f2 = <事件 id>, … }                                       ← 选项 3
   *   }
   *   → 判据：顶层 f2（bytes）里是一串 f1（bytes）条目，每条的 **f2 = 事件 id**
   *     （GRASS_TRIAL_EVENT_CONF 的 id：110114=嘟嘟煲 / 100155=画精灵 / 100037=小灵菇），
   *     再走 R.GRASS_TRIAL.events 换算成 petbase id。
   *
   *   实测命中：第一关 110114/100155/100037（嘟嘟煲/画精灵/小灵菇）、
   *             第三关 110001/110082/110041（草头鸭/小绒茧/神圣狮鹫）—— 与玩家描述一字不差。
   *
   * ⚠⚠ 另外三套「看着像候选」的结构，全都不是（都踩过坑，别再回头）：
   *   · `f1.f11.f14.f2`        = **大世界野外精灵**（试炼地图里 0 帧 / 大世界 212 帧）
   *   · `f1.f390.f2` 的 f4 条目 = 玩家**点开查看 / 切到某只**时才下发的单只详情
   *   · `f1.f2.f1 == f18 == 顶层 f5` = 进入**战斗**时下发的「携带 + 已选」精灵
   */
  function tryParseSpawn(pay) {
    var F = parse(pay);
    var GT = R.GRASS_TRIAL;
    var pn = GT && GT.petNames;
    var evm = GT && GT.events;
    var evn = GT && GT.eventNames;
    if (!pn || !evm) return;

    // 选项列表可能在两个位置（实测，两种都要收）：
    //   · 进关卡：顶层 f2 是 bytes，3 个候选就在它下面（条目 f4=1 = 第 1 代）
    //   · 点刷新：顶层 f2 变成 varint（代数），列表挪到顶层 **f3**（条目 f4=2/3/4… = 第几代）
    //   ⚠ 之前只认「顶层 f2 是 bytes」→ 刷新帧全部漏掉，表现为「刷新时页面没反应」。
    var listMsg = null;
    var f2bytes = M(F, 2);
    if (f2bytes.length === 1) {
      listMsg = f2bytes[0];
    } else if (V(F, 2).length && M(F, 3).length === 1) {
      listMsg = M(F, 3)[0];
    }
    if (!listMsg) return;
    var opts = M(parse(listMsg), 1);             // 选项条目（每条是一个 bytes 子消息）
    if (!opts.length || opts.length > 8) return;

    // ⚠ 结构校验（防误命中）：真实候选帧的条目满足
    //   ① 槽位 f1 严格 = 1,2,3…（连续）；② 等级 f7 是合理值（几十级，不是巨大整数）。
    //   实测靠这两条能干净排除几种「同构但不是候选」的帧（登录快照 / 大列表 / 配置表回包）。
    var bad = false;
    var optPicks = [];                           // 本帧选项 [{kind:'pet'|'event', id, eid, name}]
    var optLevel = 0;                            // 本节点等级（结算帧靠它反推地区）
    opts.forEach(function (ob, idx) {
      var o = parse(ob);
      if (V(o, 1)[0] !== idx + 1) { bad = true; return; }
      var lv = V(o, 7)[0];
      if (!(lv > 0 && lv < 200)) { bad = true; return; }
      if (!optLevel) optLevel = lv;
      var eid = V(o, 2)[0];                      // f2 = 事件 id
      if (eid == null) return;
      var id = evm[eid];                         // → petbase id
      if (id && pn[id] != null && !PLACEHOLDER_NAME.test(pn[id])) {
        optPicks.push({ kind: 'pet', id: id, name: petLabel(id) });
      } else if (evn && evn[eid]) {
        // 非精灵选项（如 700000 魔力之源 = 补给点）：显示名字，但不参与「已遇见」统计
        optPicks.push({ kind: 'event', eid: eid, name: evn[eid] });
      }
    });
    if (bad || !optPicks.length) return;
    dbg.spawnHit++;
    if (optLevel) nodeLevel = optLevel;
    // ★ 记录「本次选项」：整组替换（刷新 = 重发一组 → 页面能立刻反映换成了哪几只）
    picks = optPicks.map(function (p) {
      return p.kind === "event"
        ? { kind: "event", eid: p.eid, name: p.name }
        : { kind: "pet", id: p.id, name: p.name };
    });

    var fresh = [];
    optPicks.forEach(function (p) {
      var key = p.kind === 'pet' ? ('p' + p.id) : ('e' + p.eid);
      if (spawnedIds[key]) return;
      spawnedIds[key] = true;
      if (p.kind === 'event') {
        var ev = { kind: 'event', eid: p.eid, name: p.name, ts: Date.now(), missingIn: [], isNew: false };
        spawned.unshift(ev);
        fresh.push(ev);
        return;
      }
      var miss = missingRegions(p.id);
      var isNew = isNewPet(p.id);
      // ⚠ 本地已击败按**形态 id**查 —— 按名字查会让同名不同形态互相盖掉（本次修的 bug）
      var isDef = !!defeated[String(p.id)];
      var item = { kind: 'pet', id: p.id, name: petLabel(p.id), ts: Date.now(), missingIn: miss,
        isNew: isNew, defeated: isDef, badge: badgeFor(p.id, miss, isNew, isDef) };
      spawned.unshift(item);
      if (item.isNew) newCount++;
      fresh.push(item);
    });
    sortSpawned();
    persist();
    // ⚠ 即使这组选项一只都没新增（都出现过），也要重绘 —— 否则「本次选项」区不会变，
    //   用户点刷新时会以为「页面没显示下发的精灵」。
    notify();
    fresh.forEach(function (it) {
      if (it.isNew) alertNew(it);
    });
  }

  /** 已遇见清单 / 本地已击败变了 → 重算已下发精灵的「未遇见地区」 */
  function recomputeNew() {
    newCount = 0;
    spawned.forEach(function (it) {
      // 非精灵选项不参与（「魔力之源」这类补给点）
      if (it.kind === "event") {
        it.missingIn = []; it.isNew = false; it.defeated = false; it.badge = null; return;
      }
      it.missingIn = missingRegions(it.id);
      // ⚠ regions 为空（还没抓到日志帧）时，「全新」没有判据，一律判 false，
      //   别用 `miss.length === regions.length`（0 === 0 会把所有都误判成「全新」）。
      it.isNew = isNewPet(it.id);
      // ⚠ 本地已击败按**形态 id**查 —— 按名字查会让同名不同形态互相盖掉（本次修的 bug）
      it.defeated = !!defeated[String(it.id)];
      it.badge = badgeFor(it.id, it.missingIn, it.isNew, it.defeated);
      if (it.isNew) newCount++;
    });
  }

  // ----------------------------------------------------------------
  // 「挑战结算帧」—— 打完（击败）一场后服务器下发的结算通知。
  //
  // 实测（2026-09-28，最新1.pcap 对拍，全场出现 5 次 = 5 场战斗，逐只与玩家所选一致）：
  //   顶层 f1 { f1 … f6 = 18, f7 = <外观 id 800000xxx> … }   ← 战斗详情（含被击败者的外观）
  //   顶层 f3 = <本场精灵 petbase id>      ★ 就是这一场「遇见并击败」的精灵
  //   顶层 f4 = {…} / f8 = {…}
  //   顶层 f9 × 19 = 奖励条目              ← 结算帧特征
  //   顶层 f19 × 10 = 奖励标记             ← 结算帧特征
  //   → 判据：f3 是合法 petbase（3xxx/5xxx）且 f9 条目 ≥ 10 且 f19 条目 == 10。
  //
  // 为什么要抓它：服务器**不在击败那一刻**重推冒险日志（实测整份包只在退出活动时
  // 才更新「已遇见」）。只等日志帧的话，用户在后面的关卡里还会被提示「未遇见」。
  // 所以这里把「已击败」本地记下来（地区按节点等级推，见 levelLog），立刻更新界面；
  // 服务器稍后推真清单时两者取并集，自动收敛。
  // ----------------------------------------------------------------
  function tryParseSettle(pay) {
    var F = parse(pay);
    var id = V(F, 3)[0];
    var GT = R.GRASS_TRIAL;
    var pn = GT && GT.petNames;
    if (!id || !pn || pn[id] == null) return;
    // ⚠ 形状校验曾经写死 `^(3|5)\d{3}$` —— 那会把**首领关的 8xxx**（8104 恶魔狼王 / 8108 奇丽果）
    //   整批丢掉，打首领永远不记「已击败」。现在按「是不是我们的精灵表里认识的 4 位 id」判，
    //   `petNames` 里本来就只有精灵（占位条目已被生成器剔掉）。
    if (!/^\d{4}$/.test(String(id)) || id <= 3000) return;
    if (PLACEHOLDER_NAME.test(pn[id])) return;
    if (M(F, 9).length < 10) return;            // 奖励条目（结算帧特征，bytes）
    if (V(F, 19).length !== 10) return;         // 奖励标记（结算帧特征，varint ×10）
    if (M(F, 4).length !== 1 || M(F, 8).length !== 1) return;

    dbg.settleHit++;
    var name = petLabel(id);
    var logId = logOfLevel(nodeLevel);          // 推不出就是 0（只在「已确知遇见过」上生效）
    // ⚠⚠ 键 = **形态 id**，不是名字。按名字记的话，打赢「A 形态」会把同名的「B 形态」
    //   也一起算成已击败 → 下次 B 出现就不再提示「未遇见」（用户报的 bug）。
    var key = String(id);
    var changed = false;
    if (!defeated[key]) {
      defeated[key] = { name: name, id: id, logId: logId, ts: Date.now() };
      changed = true;
    } else if (logId && !defeated[key].logId) {
      defeated[key].logId = logId;             // 补上地区
      changed = true;
    }
    if (!changed) return;
    recomputeNew();
    persist();
    notify();
  }

  // ================================================================
  // 提醒：两个**互相独立**的开关 —— 浏览器通知 / 提示音
  //
  // ⚠ 互不干扰、也**互不排斥**：各开各的，用户开哪个就用哪个，两个都开就是「通知 + 声音」都来。
  //   所以判据必须是两个独立的布尔值（别再写成「要么通知要么声音」的二选一）。
  // ⚠ 开关状态落 localStorage：模式开着时**两页都在解析**（首页与结果页各有自己的引擎），
  //   谁先解析到就由谁提醒，两边都得看到同一份开关。
  // ⚠ 默认**都关**：声音不能莫名其妙响，通知也要用户点一下（顺便走权限申请的手势）。
  // ================================================================
  var NOTIFY_KEY = "ROCO_GRASS_NOTIFY";
  var SOUND_KEY = "ROCO_GRASS_SOUND";
  // 提示音地址（**唯一真源**，换地址就改这一行）
  var SOUND_URL = "https://pan.qzyun.net/f/30ERIm/ts.mp3";
  var notifyOn = lsGet(NOTIFY_KEY) === "1";
  var soundOn = lsGet(SOUND_KEY) === "1";
  GT.NOTIFY_KEY = NOTIFY_KEY;
  GT.SOUND_KEY = SOUND_KEY;
  GT.SOUND_URL = SOUND_URL;
  GT.notifyOn = function () { return notifyOn; };
  GT.soundOn = function () { return soundOn; };
  /** ⚠ 关的时候写 "0" 而不是删键 —— 删了就和「从没设置过」分不开，没法知道用户的明确选择 */
  GT.setNotify = function (v) {
    notifyOn = !!v;
    lsSet(NOTIFY_KEY, notifyOn ? "1" : "0");
    notify();                                   // 让 UI 重绘按钮文案
    return notifyOn;
  };
  GT.setSound = function (v) {
    soundOn = !!v;
    lsSet(SOUND_KEY, soundOn ? "1" : "0");
    notify();
    return soundOn;
  };

  // ---------------------------------------------------------------- 安卓悬浮提示开关
  //
  // 安卓端 App 在后台（前台是游戏），页面上的东西一个都看不见 —— 所以「本次 3 选 1 是哪几只、
  // 哪只没遇见过」由原生开一个系统悬浮窗画在游戏上面（见 android-bridge.js + Overlay.kt）。
  // 这个开关只是「要不要那个悬浮窗」，**默认开**（安卓用户的默认诉求就是边玩边看）。
  // ⚠ PC 端这个开关没有意义（不会画悬浮窗），但也无害 —— 别为它加平台判断。
  var OVERLAY_KEY = "ROCO_GRASS_OVERLAY";
  var overlayOn = lsGet(OVERLAY_KEY) !== "0";      // 默认开
  GT.OVERLAY_KEY = OVERLAY_KEY;
  GT.overlayOn = function () { return overlayOn; };
  GT.setOverlay = function (v) {
    overlayOn = !!v;
    lsSet(OVERLAY_KEY, overlayOn ? "1" : "0");
    notify();
    return overlayOn;
  };

  function alertNew(it) {
    if (soundOn) playSound();
    if (notifyOn) sendNotification(it);
  }

  /**
   * 提示音：优先放用户指定的 mp3；拿不到就退回内置蜂鸣（至少有个响）。
   *
   * ⚠⚠ **安卓端必须走原生播放**：App 在前台是游戏、本页在**后台**，
   *   WebView 会把后台页面的 `<audio>` / AudioContext 停掉或大幅节流
   *   （表现就是「开了提示音却什么都不响」）。原生那个 `alertSound` 用 MediaPlayer
   *   放同一个地址，走通知音量，不受页面可见性影响。
   *   ⚠ 用 `typeof` 判断而不是 `window.RocoNative &&` —— 老 APK 没有这个方法，
   *     这时要能安静地退回网页播放，而不是报错。
   */
  function playSound() {
    try {
      var RN = window.RocoNative;
      if (RN && typeof RN.alertSound === "function") {
        try { RN.alertSound(SOUND_URL); return; } catch (e) { /* 原生失败 → 继续走网页 */ }
      }
      var A = window.Audio;
      if (!A) { beep(); return; }
      var a = playSound.el || (playSound.el = new A(SOUND_URL));
      a.preload = "auto";
      try { a.currentTime = 0; } catch (e) {}
      var p = a.play();
      if (p && typeof p.catch === "function") {
        p.catch(function (e) {
          console.warn("[grass-trial] 提示音播放失败（改用内置蜂鸣）：", (e && e.message) || e);
          beep();
        });
      }
    } catch (e) { beep(); }
  }
  /** 给「开启提示音」按钮用：点开时放一次，用户立刻能听到（也顺手过掉自动播放策略） */
  GT.previewSound = playSound;

  function beep() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = beep.ctx || (beep.ctx = new AC());
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 0.36);
    } catch (e) {}
  }

  /** 只有**已经授权**才弹 —— 申请权限归「开启通知」按钮那次点击（这里再弹会变成打扰） */
  function sendNotification(it) {
    try {
      if (typeof Notification === "undefined") return;
      if (Notification.permission !== "granted") return;
      new Notification("草系徽章 · 新精灵", {
        body: it.name + "（" + it.id + "）—— 你还没遇见过",
        tag: "grass-trial-" + it.id
      });
    } catch (e) {}
  }

  /**
   * 申请浏览器通知权限。回调 { ok, reason }：reason ∈ granted / denied / default / unsupported / error。
   * ⚠ 两个调用风格都要兼容：新 Chromium 返回 Promise，老引擎只认回调参数 ——
   *   两条路都可能回调，用 `called` 挡住重复。
   */
  GT.requestNotifyPermission = function (cb) {
    cb = cb || function () {};
    var called = false;
    var done = function (p) {
      if (called) return;
      called = true;
      cb({ ok: p === "granted", reason: p || "error" });
    };
    try {
      if (typeof Notification === "undefined") { cb({ ok: false, reason: "unsupported" }); return; }
      if (Notification.permission === "granted") { cb({ ok: true, reason: "granted" }); return; }
      if (Notification.permission === "denied") { cb({ ok: false, reason: "denied" }); return; }
      var r = Notification.requestPermission(done);
      if (r && typeof r.then === "function") r.then(done).catch(function () { done("error"); });
    } catch (e) { done("error"); }
  };

  // 调试出口：下划线前缀 = 内部实现，仅用于自测/核对，别在业务里调
  GT._decrypt = aesCbcDecrypt;
  GT._parse = parse;
  GT._alertNew = alertNew;         // 给检查脚本用：不喂真帧也能验「通知 / 声音各自独立」
  GT._beep = beep;

  // 供调试：在控制台可以 Roco.grassTrial.selftest()
  GT.selftest = function () {
    // 已知向量：AES-128-CBC、IV 全零。用一个 16 字节全零块验证解密链路不崩
    var key = new Uint8Array(16);
    var data = new Uint8Array(16);
    var out = aesCbcDecrypt(data, key);
    return { ok: !!out, len: out ? out.length : -1, first: out ? out[0] : -1 };
  };
})();
