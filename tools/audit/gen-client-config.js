/**
 * gen-client-config.js —— 用「解包出来的客户端配置表」补项目数据的缺口
 *
 * 【数据源】
 *   <解包出来的客户端配置表目录>（游戏 1.111.0.152）
 *   用环境变量 ROCO_UNPACK 指向它；字段含义见该目录内的说明文档。
 *
 * 【产出】**一个**文件：web/data/client-config.js
 *   R.CLIENT_CONFIG_VERSION   这批数据的游戏版本号
 *   R.SKILL_NAMES_PATCH       技能 id -> 名（补引擎那 553 条之外的）
 *   R.SIZE_WEIGHT_OFFICIAL    sid -> [[hLo,hHi],[wLo,wHi]]（cm/g）——**只补缺失/占位**
 *   R.EGG_GROUP_OFFICIAL      sid -> [蛋组 id]（补缺失 / 订正被默认成 [6] 的）
 *   R.FASHION_ITEMS           装扮 id -> [名, 部位, 套装名]
 *   R.YISE_SPRITES_OFFICIAL   有异色形态的 base id（官方配置口径）
 *
 * 【为什么单独一个文件，不并进 size-weight-patch.js】
 *   那份来自小程序 v114 体测表，这份来自客户端配置表，**来源不同**。
 *   混在一起以后没法判断某条到底该信谁；分开存、加载顺序决定优先级（本文件在后 → 优先级更高）。
 *
 * 【原则：只补不覆盖】
 *   · 身高体重：只在「项目没这条 sid」或「项目值仍是占位 [10,100]」时才写；
 *     两边都有真实值但不同的，**不动**（只打印出来供人工判断）。
 *   · 蛋组：缺失的补；两边不同的照写（样本实测 16 条差异全是项目侧被默认成了 [6]）。
 *   · 技能名：只补引擎没有的 id，已有的绝不覆盖。
 *
 * 跑法：node tools/audit/gen-client-config.js
 *       node tools/audit/gen-client-config.js --dry   只打印统计，不写文件
 */
const fs = require('fs');
const path = require('path');
const A = require('./lib');

const DRY = process.argv.includes('--dry');
// ⚠⚠ 必须跳过本脚本自己的产出，否则拿到的是「已打过补丁」的数据 → 算出空补丁 → 把文件写空。
const { R } = A.loadProject({ skip: ['client-config.js'] });

const PB = A.table('PETBASE_CONF');
const SK = A.table('SKILL_CONF');
const FI = A.hasTable('FASHION_ITEM_CONF') ? A.table('FASHION_ITEM_CONF') : [];
const FS_ = A.hasTable('FASHION_SUITS_CONF') ? A.table('FASHION_SUITS_CONF') : [];

// 游戏版本（从说明.md 里抠出来，抠不到就留空）
let VER = '';
try {
  const md = fs.readFileSync(path.join(A.UNPACK, '说明.md'), 'utf8');
  const m = /游戏版本：\*\*([\d.]+)\*\*/.exec(md);
  if (m) VER = m[1];
} catch (_) {}

const isPetId = A.isPetId;
const PLACEHOLDER = '[10,100]';

// ------------------------------------------------------------ 1. 技能名
const curSkill = R.SkillNames || {};
const skillPatch = {};
let skillAdded = 0;
SK.forEach((r) => {
  const id = String(r.id);
  const nm = (r.name || '').trim();
  if (!nm) return;
  if (curSkill[id]) return;      // 已有 → 绝不覆盖
  if (skillPatch[id]) return;
  skillPatch[id] = nm;
  skillAdded++;
});
console.log('[技能] 引擎 ' + Object.keys(curSkill).length + ' 条 → 补 ' + skillAdded + ' 条（官方表 ' + SK.length + ' 行）');

// ------------------------------------------------------------ 2. 身高体重
// ⚠⚠ 官方 PETBASE_CONF **自己也用 `[10,100]` 当「没数据」的占位值**（与引擎快照一样）。
//   光判「上限 > 下限」是不够的 —— `[10,100]` 天然满足 100 > 10，会被当成真实数据补进去，
//   结果是补了 120 条「等于没补」的占位值（曾经真的犯过这个错）。
//   所以必须**显式排除 [10,100]**，而且身高 / 体重各判各的（可能只有一边有数据）。
const H = R.HeightConfig || {}, W = R.WeightConfig || {};
const isPhRange = (a) => JSON.stringify(a) === PLACEHOLDER;
const sizeOff = {};
const sizeSkipDiff = [];
let sizeNoSource = 0;
PB.forEach((r) => {
  const id = String(r.id);
  if (!isPetId(id)) return;
  const hl = A.num(r.height_low), hh = A.num(r.height_high);
  const wl = A.num(r.weight_low), wh = A.num(r.weight_high);
  let offH = (Number.isFinite(hl) && Number.isFinite(hh) && hh > hl) ? [hl, hh] : null;
  let offW = (Number.isFinite(wl) && Number.isFinite(wh) && wh > wl) ? [wl, wh] : null;
  if (isPhRange(offH)) offH = null;          // 官方自己的占位 → 视为「没数据」
  if (isPhRange(offW)) offW = null;
  if (!offH && !offW) { sizeNoSource++; return; }

  const hc = H[id];
  if (!hc) { sizeOff[id] = [offH, offW]; return; }                        // 缺整条
  const hPh = isPhRange(hc.height) || hc.height == null;
  const wPh = isPhRange(W[id]) || W[id] == null;
  if (hPh || wPh) {
    // 只补「项目还是占位」的那一半
    sizeOff[id] = [hPh ? offH : null, wPh ? offW : null];
    return;
  }
  // 两边都是真实值：相同就跳过；不同则记下来人工看（不覆盖）
  const same = JSON.stringify(hc.height) === JSON.stringify(offH) &&
    (!offW || JSON.stringify(W[id]) === JSON.stringify(offW));
  if (!same) sizeSkipDiff.push(id + ' ' + r.name + ' 项目' + JSON.stringify(hc.height) + '/' + JSON.stringify(W[id]) +
    ' 官方' + JSON.stringify(offH) + '/' + JSON.stringify(offW));
});
console.log('[身高体重] 补 ' + Object.keys(sizeOff).length + ' 条；' +
  '官方自己也没数据的（占位 [10,100]）' + sizeNoSource + ' 条（无源可补）；' +
  '两边都有真实值但不同的 ' + sizeSkipDiff.length + ' 条（不动，仅提示）');
sizeSkipDiff.forEach((s) => console.log('           · ' + s));

// ------------------------------------------------------------ 3. 蛋组
const eggOff = {};
let eggMiss = 0, eggFix = 0;
PB.forEach((r) => {
  const id = String(r.id);
  if (!isPetId(id)) return;
  const off = A.arr(r.egg_group);
  if (!off || !off.length) return;
  const hc = H[id];
  const cur = hc && Array.isArray(hc.egg_groups) ? hc.egg_groups : null;
  if (!cur || !cur.length) { eggOff[id] = off; eggMiss++; return; }
  if (JSON.stringify(cur.slice().sort()) !== JSON.stringify(off.slice().sort())) {
    eggOff[id] = off; eggFix++;
  }
});
console.log('[蛋组] 补缺 ' + eggMiss + ' 条 + 订正 ' + eggFix + ' 条 = ' + Object.keys(eggOff).length + ' 条');

// ------------------------------------------------------------ 3.5 基础名
// 上面两张表都可能在引擎配置里**新建条目**；新建时名字只能留空，
// 而引擎只有在图鉴里能查到名字时才会兜底（`species_name = r2.name || e.name`）——
// 这几只（护主犬 / 音速犬 / 公平鸽 / 风暴战犬）图鉴里也没有 → 名字会显示成空白。
// 官方 PETBASE_CONF 有基础名，补上。
// ⚠ 只在引擎**压根没有这个名字**时补，绝不订正已有的（那是另一套形态名/占位名规则）。
const nameOff = {};
let nameAdded = 0;
PB.forEach((r) => {
  const id = String(r.id);
  if (!isPetId(id)) return;
  const nm = (r.name || '').trim();
  if (!nm) return;
  const hc = H[id];
  const cur = hc && hc.name ? String(hc.name) : '';
  if (cur) return;                       // 已有名字 → 不动
  // 只有「这张表真会给它建条目」的才需要名字，否则是白占体积
  if (!sizeOff[id] && !eggOff[id]) return;
  nameOff[id] = nm;
  nameAdded++;
});
console.log('[基础名] 为新建条目补名 ' + nameAdded + ' 条' +
  (nameAdded ? '：' + Object.keys(nameOff).map((i) => i + nameOff[i]).join(' ') : ''));

// ------------------------------------------------------------ 4. 装扮名
const suitName = new Map(FS_.map((r) => [String(r.id), r.name]));
const fashion = {};
let fashN = 0;
FI.forEach((r) => {
  const id = String(r.id);
  if (!id) return;
  const nm = (r.name || '').trim();
  const ty = (r.type_name || '').trim();
  const su = suitName.get(String(r.suits_id)) || '';
  if (!nm && !ty && !su) return;
  // 紧凑：只带非空项，套用「名|部位|套装」
  fashion[id] = [nm || '', ty || '', su || ''];
  fashN++;
});
console.log('[装扮] 官方 ' + FI.length + ' 件，收录 ' + fashN + ' 件（含名字/部位/套装）');

// ------------------------------------------------------------ 5. 异色（**不补**，只报告）
// 官方 PETBASE_CONF.have_shiny=1 的条目比项目 YISE_SPRITES 多 36 只，但**没有一个该补**：
//   · 35 只在 4xxx / 7xxx / 8xxx 段 —— 那几段 id 在官方 CDN 上连 icon.png 都是 404；
//   · 唯一落在 3xxx 段的是 **3777 幽影树**，实测它的 `icon.png` 与 `icon_yise.png` **也都是 404**
//     （同批 3775 / 3776 / 3785 / 3796 却是 200 → CDN 只在 3xxx 内覆盖了一部分，不是整段都有）。
// 而 YISE_SPRITES 是「给异色蛋换图」用的**显示**表（判定链：手工表 → egg_yise → icon_yise →
// egg.png → 占位图）。给一个 CDN 无图的 id 补进去，只会一路降级到占位图，
// 还会让这颗蛋被**误标成异色蛋**。所以照旧以「CDN 有没有 icon_yise.png」为准，**不补**。
const curShiny = R.YISE_SPRITES || {};
const yiseMiss = PB.filter((r) => {
  const id = String(r.id);
  if (!A.isConfigPetId(id)) return false;
  if (String(r.have_shiny) !== '1') return false;
  return !curShiny[id];
});
const yiseDisplayable = yiseMiss.filter((r) => A.isPetId(String(r.id)));
console.log('[异色] 官方口径比项目多 ' + yiseMiss.length + ' 只 → 结论：**一条都不补**');
console.log('        · 4xxx/7xxx/8xxx 段（CDN 整段无图）: ' + (yiseMiss.length - yiseDisplayable.length) + ' 只');
console.log('        · 3xxx 段但 CDN 也无图（已逐条探测确认）: ' +
  (yiseDisplayable.length ? yiseDisplayable.map((r) => r.id + r.name).join(',') : '无'));

// ------------------------------------------------------------ 产出
const HEAD =
  '/**\n' +
  ' * 客户端配置表补丁（R.CLIENT_CONFIG_*）—— 来自解包的官方客户端配置表\n' +
  ' *\n' +
  ' * 【数据来源】\n' +
  ' *   游戏客户端 1.111.0.152 解包出的配置表（PETBASE_CONF / SKILL_CONF /\n' +
  ' *   FASHION_ITEM_CONF / FASHION_SUITS_CONF），经 tools/audit/gen-client-config.js 生成。\n' +
  ' *   ⚠ 解包目录**不在本仓库内**；只读引用，不改游戏任何文件。\n' +
  ' *\n' +
  ' * 【和旁边几份「生成」文件的区别】\n' +
  ' *   · encyclopedia-patch.js / size-weight-patch.js  ← 小程序 v114 的官方数据\n' +
  ' *   · 本文件                                        ← 客户端配置表（更新、更全）\n' +
  ' *   两者来源不同所以分开存；本文件在 HTML 里**排在后面**，data-patch.js 里也后应用 →\n' +
  ' *   同一条数据冲突时**由本文件说了算**。\n' +
  ' *\n' +
  ' * 【各表作用】\n' +
  ' *   R.CLIENT_CONFIG_VERSION  这批数据的游戏版本号（核对用）\n' +
  ' *   R.SKILL_NAMES_PATCH      技能 id -> 名；补引擎自带那 553 条之外的（否则技能显示空白）\n' +
  ' *   R.SIZE_WEIGHT_OFFICIAL   sid -> [[身高下限,身高上限],[体重下限,体重上限]]，**cm / g**；\n' +
  ' *                            只补「项目没有」和「项目仍是占位 [10,100]」的\n' +
  ' *   R.EGG_GROUP_OFFICIAL     sid -> [蛋组 id]；补缺失，并订正被默认成 [6] 的（中文名由引擎映射）\n' +
  ' *   R.PETBASE_NAMES          sid -> 基础名；新建条目时引擎没名字可用，这里补上（避免宠物名空白）\n' +
  ' *   R.FASHION_ITEMS          装扮 id -> [名, 部位, 套装名]；抓包里没名字时兜底\n' +
  ' *\n' +
  ' * 【为什么没有「异色」表】\n' +
  ' *   官方 PETBASE_CONF.have_shiny=1 比项目 YISE_SPRITES（197 只）多，但多出来的**全部**\n' +
  ' *   落在 4xxx / 7xxx / 8xxx 段 —— 这些 id 在官方 CDN 上连 icon.png 都是 404。\n' +
  ' *   YISE_SPRITES 是给异色蛋换图用的显示表，补进去只会一路降级到占位图、\n' +
  ' *   还可能把普通蛋误标成异色蛋 → 故**不补**（CDN 判据才是这张表的正确依据）。\n' +
  ' *\n' +
  ' * 【为什么只有 3xxx / 5xxx 的精灵数据】\n' +
  ' *   官方表里的 4 位精灵 id 有 3001~9999（首位 3~9），但**只有 3xxx / 5xxx 在 CDN 上有图**：\n' +
  ' *   抓包实测 550 只宠物的 base_conf_id 首位数 = {3:549, 5:1}，项目的 Encyclopedia 也只有 2/3/5。\n' +
  ' *   4xxx（形态）、6xxx（活动）、7xxx / 8xxx（道馆 / 被污染 / NPC 变体）、9xxx 补了没图也没用。\n' +
  ' *\n' +
  ' * ⚠ 这是**自动生成**的文件 —— 别手改，会被覆盖。\n' +
  ' *   要补新数据 → 重跑 tools/audit/gen-client-config.js（游戏更新后先重解包）。\n' +
  ' * ⚠ 这是**纯数据文件**，不要往里写逻辑。加载位置见 index.html / result.html。\n' +
  ' */\n' +
  '(function (root) {\n' +
  '  var R = (root.Roco = root.Roco || {});\n\n';

const j = (o) => JSON.stringify(o);
const fmtObj = (obj, per, comment) => {
  const keys = Object.keys(obj).sort((a, b) => Number(a) - Number(b));
  const out = [];
  for (let i = 0; i < keys.length; i += per) {
    out.push('    ' + keys.slice(i, i + per).map((k) => j(k) + ': ' + j(obj[k])).join(', '));
  }
  return (comment ? '  ' + comment + '\n' : '') + out.join(',\n') + '\n';
};

const BODY =
  '  /** 数据来源的游戏版本（解包说明.md 里的「游戏版本」）*/\n' +
  '  R.CLIENT_CONFIG_VERSION = ' + j(VER) + ';\n\n' +
  '  /** 技能 id -> 名（只含引擎自带的 SkillNames 里没有的）*/\n' +
  '  R.SKILL_NAMES_PATCH = {\n' + fmtObj(skillPatch, 3) + '  };\n\n' +
  '  /** sid -> [[身高下限,身高上限],[体重下限,体重上限]]（cm / g）*/\n' +
  '  R.SIZE_WEIGHT_OFFICIAL = {\n' + fmtObj(sizeOff, 2) + '  };\n\n' +
  '  /** sid -> [蛋组 id]（中文名由引擎按 id 映射）*/\n' +
  '  R.EGG_GROUP_OFFICIAL = {\n' + fmtObj(eggOff, 4) + '  };\n\n' +
  '  /** sid -> 基础名（只给「引擎配置里压根没有名字」的新建条目）*/\n' +
  '  R.PETBASE_NAMES = {\n' + fmtObj(nameOff, 4) + '  };\n\n' +
  '  /** 装扮 id -> [名, 部位, 套装名]*/\n' +
  '  R.FASHION_ITEMS = {\n' + fmtObj(fashion, 2) + '  };\n';

const TAIL = '})(typeof window !== "undefined" ? window : this);\n';

const DST = path.join(A.WEB, 'data/client-config.js');
const content = HEAD + BODY + TAIL;

console.log('\n产出大小: ' + (content.length / 1024).toFixed(1) + ' KB');
if (DRY) {
  console.log('（--dry：未写文件）');
} else {
  fs.writeFileSync(DST, content, 'utf8');
  console.log('已写出 ' + DST);
}
