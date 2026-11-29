/**
 * audit.js —— 解包官方表 vs 项目生效数据：全量缺口审计
 *
 * 跑法：node tools/audit/audit.js
 *   ROCO_UNPACK 可指向解包目录（默认 D:/项目/roco解密/洛克王国世界_解包）
 *
 * ⚠ 只读：不写任何项目文件，只打印缺口清单。
 *   确认要补的内容后，再由 gen-*.js 把数据写进 web/data/。
 */
const A = require('./lib');
const { loadProject, table, num } = A;

const { R } = loadProject();
const out = [];
const say = (s) => { out.push(s); console.log(s); };
const hr = (t) => say('\n' + '='.repeat(66) + '\n' + t + '\n' + '='.repeat(66));

// 精灵 base id 判据统一放在 lib 里（4 位、首位 3~9）
const isPetId = A.isPetId;

// ============================================================ 1. 身高体重
hr('1. 身高体重（PETBASE_CONF → HeightConfig / WeightConfig）');
const PB = table('PETBASE_CONF');
say('PETBASE_CONF 行数: ' + PB.length);

const H = R.HeightConfig || {}, W = R.WeightConfig || {};
say('项目 HeightConfig: ' + Object.keys(H).length + '  Keys');
say('项目 WeightConfig: ' + Object.keys(W).length + '  Keys');

const PLACEHOLDER = '[10,100]';
const isPlaceholder = (sid) =>
  JSON.stringify(H[sid] && H[sid].height) === PLACEHOLDER ||
  JSON.stringify(W[sid]) === PLACEHOLDER;

const offById = new Map();
PB.forEach((r) => {
  const id = String(r.id);
  const hl = num(r.height_low), hh = num(r.height_high);
  const wl = num(r.weight_low), wh = num(r.weight_high);
  if (!Number.isFinite(hl) || !Number.isFinite(hh)) return;
  if (hh <= hl) return;
  offById.set(id, { name: r.name, h: [hl, hh], w: Number.isFinite(wl) && wh > wl ? [wl, wh] : null });
});
say('官方可用身高体重条目: ' + offById.size);

const noEntry = []        // 官方有、项目压根没有这个 sid
const placeholder = []    // 项目有但仍是占位值
const mismatch = [];      // 两边都有但值不同
let same = 0;
offById.forEach((o, id) => {
  if (!isPetId(id)) return;
  const hc = H[id];
  if (!hc) { noEntry.push(id + ' ' + o.name); return; }
  if (isPlaceholder(id)) { placeholder.push(id + ' ' + o.name); return; }
  const ph = JSON.stringify(hc.height), pw = JSON.stringify(W[id]);
  const oh = o.w ? JSON.stringify(o.h) : ph;
  const ow = o.w ? JSON.stringify(o.w) : pw;
  if (ph === oh && pw === ow) { same++; return; }
  mismatch.push({ id, name: o.name, cur: ph + ' / ' + pw, off: oh + ' / ' + ow });
});

say('  ✓ 与官方一致            : ' + same);
say('  · 项目没有该 sid        : ' + noEntry.length);
say('  · 仍是占位 [10,100]     : ' + placeholder.length);
say('  · 两边都有但值不同      : ' + mismatch.length);
if (noEntry.length) say('    缺条目样例: ' + noEntry.slice(0, 12).join(' | '));
if (placeholder.length) say('    占位样例  : ' + placeholder.slice(0, 12).join(' | '));
if (mismatch.length) {
  say('    值不同的样例:');
  mismatch.slice(0, 10).forEach((m) => say('      ' + m.id + ' ' + m.name + '  现在 ' + m.cur + '  官方 ' + m.off));
}

// ============================================================ 2. 异色
hr('2. 异色精灵（PETBASE_CONF.have_shiny → YISE_SPRITES）');
const offShiny = PB.filter((r) => String(r.have_shiny) === '1' && isPetId(String(r.id)))
  .map((r) => ({ id: String(r.id), name: r.name }));
const curShiny = Object.keys(R.YISE_SPRITES || {});
say('官方 have_shiny=1 : ' + offShiny.length + ' 只');
say('项目 YISE_SPRITES : ' + curShiny.length + ' 只');
const offShinySet = new Set(offShiny.map((x) => x.id));
const curShinySet = new Set(curShiny);
const shinyMiss = offShiny.filter((x) => !curShinySet.has(x.id));
const shinyExtra = curShiny.filter((id) => !offShinySet.has(id));
say('  · 官方有、项目缺 : ' + shinyMiss.length);
say('  · 项目有、官方无 : ' + shinyExtra.length + '  （⚠ 官方 CDN 探图得来的，可能有官方漏配）');
if (shinyMiss.length) say('    缺的: ' + shinyMiss.slice(0, 20).map((x) => x.id + x.name).join(' | '));
if (shinyExtra.length) say('    多的: ' + shinyExtra.slice(0, 20).join(' | '));

// ============================================================ 3. 图鉴
hr('3. 图鉴（PET_HANDBOOK → Encyclopedia）');
const HB = table('PET_HANDBOOK');
say('PET_HANDBOOK 行数: ' + HB.length);
const ENC = R.Encyclopedia || [];
say('项目 Encyclopedia: ' + ENC.length + ' 条');
const encById = new Map(ENC.map((e) => [String(e.id), e]));
const hbMiss = [];
HB.forEach((r) => {
  // include_petbase_id 是「这本图鉴包含哪些形态」的 base id 列表
  const inc = A.json(r.include_petbase_id) || [];
  const ids = inc.flatMap((x) => (x && x.petbase_id) || []);
  const any = ids.some((id) => encById.has(String(id)));
  if (!any) hbMiss.push(String(r.id) + ' ' + r.name + ' → base[' + ids.join(',') + ']');
});
say('  · 图鉴里一本都挂不上的: ' + hbMiss.length);
if (hbMiss.length) say('    样例: ' + hbMiss.slice(0, 15).join(' | '));

// ============================================================ 4. 课题
hr('4. 课题（PET_HANDBOOK.pet_topic → TOPIC_TASKS）');
const TT = R.TOPIC_TASKS || {};
say('项目 TOPIC_TASKS   : ' + Object.keys(TT).length + ' 只');
say('项目 TOPIC_SPRITE_NAMES: ' + Object.keys(R.TOPIC_SPRITE_NAMES || {}).length + ' 只');
const hbTopics = new Map();
let topicRows = 0;
HB.forEach((r) => {
  const t = A.json(r.pet_topic);
  if (!Array.isArray(t) || !t.length) return;
  hbTopics.set(String(r.id), t);
  topicRows += t.length;
});
say('官方图鉴带课题的     : ' + hbTopics.size + ' 本，共 ' + topicRows + ' 条题');
// 项目的 TOPIC_TASKS 键是图鉴 id
const ttMissing = [...hbTopics.keys()].filter((k) => !TT[k]);
say('  · 官方有课题、项目缺这本题: ' + ttMissing.length);
if (ttMissing.length) say('    样例: ' + ttMissing.slice(0, 15).map((k) => k + HB.find((x) => String(x.id) === k).name).join(' | '));
// 题数不一致的
const ttDiff = [];
hbTopics.forEach((t, k) => {
  const cur = TT[k];
  if (!cur) return;
  if (cur.length !== t.length) ttDiff.push(k + ' ' + HB.find((x) => String(x.id) === k).name + ' 项目' + cur.length + '题/官方' + t.length + '题');
});
say('  · 题数不一致的: ' + ttDiff.length);
if (ttDiff.length) say('    样例: ' + ttDiff.slice(0, 15).join(' | '));

// ============================================================ 5. 技能
hr('5. 技能（SKILL_CONF → SkillNames）');
const SK = table('SKILL_CONF');
say('SKILL_CONF 行数: ' + SK.length);
const sn = R.SkillNames || {};
say('项目 SkillNames : ' + Object.keys(sn).length + ' 条');
const skMiss = SK.filter((r) => !sn[String(r.id)]);
say('  · 官方有、项目缺 : ' + skMiss.length);
if (skMiss.length) say('    样例: ' + skMiss.slice(0, 15).map((r) => r.id + r.name).join(' | '));

// ============================================================ 6. 蛋 / 蛋组 / 咕噜球
hr('6. 蛋 / 蛋组 / 咕噜球');
if (A.hasTable('PET_EGG_CONF')) {
  const EG = table('PET_EGG_CONF');
  say('PET_EGG_CONF 行数: ' + EG.length);
  const eggGood = EG.filter((r) => num(r.height_high) > num(r.height_low)).length;
  say('  其中身高区间有效的: ' + eggGood);
}
if (A.hasTable('BALL_CONF')) {
  const BC = table('BALL_CONF');
  say('BALL_CONF 行数: ' + BC.length);
  const names = R.GULU_BALL_NAMES || {};
  say('项目 GULU_BALL_NAMES: ' + Object.keys(names).length + ' 条');
}
// 蛋组：官方 PETBASE_CONF.egg_group vs 宠物对象上的 egg_groups
const eggGroupOwners = PB.filter((r) => {
  const a = A.arr(r.egg_group);
  return a && a.length && isPetId(String(r.id));
});
say('PETBASE_CONF 带 egg_group 的: ' + eggGroupOwners.length);

// ============================================================ 汇总
hr('汇总');
const rows = [
  ['身高体重 · 缺 sid', noEntry.length],
  ['身高体重 · 仍占位', placeholder.length],
  ['身高体重 · 值不同', mismatch.length],
  ['异色 · 官方有项目缺', shinyMiss.length],
  ['异色 · 项目有官方无', shinyExtra.length],
  ['图鉴 · 挂不上的', hbMiss.length],
  ['课题 · 缺整本', ttMissing.length],
  ['课题 · 题数不符', ttDiff.length],
  ['技能 · 缺名字', skMiss.length],
];
rows.forEach(([k, v]) => say('  ' + String(v).padStart(5) + '   ' + k));
say('\n（本次只审计，未改动任何文件）');
