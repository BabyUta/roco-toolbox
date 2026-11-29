/**
 * verify.js —— 补丁生效验证：加载项目后逐项核对「官方数据有没有真的补进去」
 *
 * 跑法：node tools/audit/verify.js
 *   只读不写；全绿 = 这批客户端配置表已正确并入运行时数据。
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const A = require('./lib');

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  \u2713 ' + name + (extra ? '   [' + extra + ']' : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '   [' + extra + ']' : '')); }
};

const { R } = A.loadProject();
const PB = A.table('PETBASE_CONF');
const SK = A.table('SKILL_CONF');
const FI = A.table('FASHION_ITEM_CONF');
const C = R.CLIENT_CONFIG_VERSION;

console.log('客户端配置表版本: ' + (C || '(空)'));

// ---------------------------------------------------------------- 1. 文件形态
console.log('\n=== 1. 数据文件 ===');
const dst = path.join(A.WEB, 'data/client-config.js');
ok(fs.existsSync(dst), 'web/data/client-config.js 存在', (fs.statSync(dst).size / 1024).toFixed(1) + ' KB');
const src = fs.readFileSync(dst, 'utf8');
ok(/R\.SKILL_NAMES_PATCH\s*=/.test(src), '有 R.SKILL_NAMES_PATCH');
ok(/R\.SIZE_WEIGHT_OFFICIAL\s*=/.test(src), '有 R.SIZE_WEIGHT_OFFICIAL');
ok(/R\.EGG_GROUP_OFFICIAL\s*=/.test(src), '有 R.EGG_GROUP_OFFICIAL');
ok(/R\.FASHION_ITEMS\s*=/.test(src), '有 R.FASHION_ITEMS');
ok(!/https?:\/\//.test(src), '不含任何图片/外链地址（图片一律走 CDN，与本文件无关）');
const idx = fs.readFileSync(path.join(A.WEB, 'index.html'), 'utf8');
const res = fs.readFileSync(path.join(A.WEB, 'result.html'), 'utf8');
ok(/data\/client-config\.js/.test(idx), 'index.html 已加载');
ok(/data\/client-config\.js/.test(res), 'result.html 已加载');
// 顺序：必须在 data-patch.js 之前
ok(idx.indexOf('data/client-config.js') < idx.indexOf('js/data-patch.js'), 'index：在 data-patch.js 之前');
ok(res.indexOf('data/client-config.js') < res.indexOf('js/data-patch.js'), 'result：在 data-patch.js 之前');

// ---------------------------------------------------------------- 2. 技能名
console.log('\n=== 2. 技能名（SkillNames 就地合并）===');
const SN = R.SkillNames || {};
const need = SK.filter((r) => (r.name || '').trim());
const missing = need.filter((r) => !SN[String(r.id)]);
ok(missing.length === 0, '官方 1394 个有名字的技能，全部能在 SkillNames 里查到',
  Object.keys(SN).length + ' 条 / 官方需要 ' + need.length);
// 抽查几个
[200146, 7000010, 200078, 200182].forEach((id) => {
  ok(!!SN[String(id)], '  技能 ' + id + ' 有名字', SN[String(id)] || '(空)');
});
// 引擎原有条目没被覆盖
ok(SN['200001'] === '光之精灵', '引擎原有条目未被覆盖（200001 = 光之精灵）', SN['200001']);

// ---------------------------------------------------------------- 3. 身高体重
console.log('\n=== 3. 身高体重 ===');
const H = R.HeightConfig || {}, W = R.WeightConfig || {};
const PH = '[10,100]';
// ⚠⚠ 官方 PETBASE_CONF **自己也用 [10,100] 当「没数据」**，所以判据必须排除它：
//   「官方有**真实**值」= 区间有效 且 不等于 [10,100]。
const isPh = (a) => JSON.stringify(a) === PH;
const offReal = (r) => {
  const hl = A.num(r.height_low), hh = A.num(r.height_high);
  const wl = A.num(r.weight_low), wh = A.num(r.weight_high);
  const h = (Number.isFinite(hl) && Number.isFinite(hh) && hh > hl) ? [hl, hh] : null;
  const w = (Number.isFinite(wl) && Number.isFinite(wh) && wh > wl) ? [wl, wh] : null;
  return { h: isPh(h) ? null : h, w: isPh(w) ? null : w };
};
let stillPh = [], noEntry = [], offNoSrc = 0;
PB.forEach((r) => {
  const id = String(r.id);
  if (!A.isPetId(id)) return;
  const o = offReal(r);
  if (!o.h && !o.w) { offNoSrc++; return; }
  const hc = H[id];
  if (!hc) { noEntry.push(id + ' ' + r.name + ' 仍无条目'); return; }
  // 官方有的那一半，项目里不该还是占位/缺失
  if (o.h && (isPh(hc.height) || hc.height == null)) stillPh.push(id + ' ' + r.name + ' 身高');
  if (o.w && (isPh(W[id]) || W[id] == null)) stillPh.push(id + ' ' + r.name + ' 体重');
});
ok(stillPh.length === 0, '官方有**真实**身高体重的，项目里没有一条仍是占位 [10,100]',
  stillPh.length ? stillPh.slice(0, 6).join(' | ') : '0 条');
ok(noEntry.length === 0, '官方有真实身高体重的，项目里都有对应条目',
  noEntry.length ? noEntry.slice(0, 6).join(' | ') : '0 条');
console.log('  （官方自己也是占位 [10,100]、无源可补的：' + offNoSrc + ' 条）');
// 抽查：那 4 个原本缺 sid 的
[['3870', '护主犬'], ['3871', '音速犬'], ['3872', '公平鸽'], ['5075', '风暴战犬']].forEach(([id, nm]) => {
  ok(!!(H[id] && H[id].height), '  原缺 sid ' + id + ' ' + nm + ' 已补',
    H[id] ? JSON.stringify(H[id].height) + '/' + JSON.stringify(W[id]) : '(无)');
});
// 抽查：原本占位、且官方有真实值的
const phFixed = PB.filter((r) => {
  const id = String(r.id);
  if (!A.isPetId(id)) return false;
  const o = offReal(r);
  if (!o.h) return false;
  const hc = H[id];
  return hc && !isPh(hc.height);
}).length;
ok(phFixed > 0, '原本占位的精灵已用官方真实值补上', phFixed + ' 只');
ok(!Object.keys(R.SIZE_WEIGHT_OFFICIAL || {}).some((k) => isPh((R.SIZE_WEIGHT_OFFICIAL[k] || [])[0])),
  '补丁里**没有** [10,100] 这种「等于没补」的占位值');
// 抽查：原本缺 sid 的 4 条要有名字（否则宠物名会显示空白）
[['3870', '护主犬'], ['3871', '音速犬'], ['3872', '公平鸽'], ['5075', '风暴战犬']].forEach(([id, nm]) => {
  ok(H[id] && H[id].name === nm, '  新建条目 ' + id + ' 基础名 = ' + nm,
    (H[id] && H[id].name) || '(空)');
});
// 全表不该出现「既没名字又没身高」的空壳
const shells = Object.keys(H).filter((k) => {
  const h = H[k] || {};
  return !h.name && !(Array.isArray(h.height) && h.height.length);
});
ok(shells.length === 0, '没有「无名 + 无身高」的空壳条目', shells.length ? shells.slice(0, 6).join(',') : '0 条');
// ⚠ 那 18 条「两边都有真实值但不同」的必须**保持原样**（不能被官方覆盖）
[['3480', '[210,255]'], ['3500', '[49,70]'], ['3158', '[148,175]']].forEach(([id, want]) => {
  ok(JSON.stringify(H[id] && H[id].height) === want, '  ⚠ 人工/旧源值未被覆盖：' + id + ' 仍是 ' + want,
    JSON.stringify(H[id] && H[id].height));
});

// ---------------------------------------------------------------- 4. 蛋组
console.log('\n=== 4. 蛋组 ===');
let eggMiss = [], eggDiff = [];
PB.forEach((r) => {
  const id = String(r.id);
  if (!A.isPetId(id)) return;
  const off = A.arr(r.egg_group);
  if (!off || !off.length) return;
  const cur = H[id] && H[id].egg_groups;
  if (!Array.isArray(cur) || !cur.length) { eggMiss.push(id + ' ' + r.name); return; }
  if (JSON.stringify(cur.slice().sort()) !== JSON.stringify(off.slice().sort())) {
    eggDiff.push(id + ' ' + r.name + ' 现' + JSON.stringify(cur));
  }
});
ok(eggMiss.length === 0, '官方有蛋组的，项目里都补上了', eggMiss.length ? eggMiss.slice(0, 6).join(' | ') : '0 条');
ok(eggDiff.length === 0, '蛋组与官方完全一致', eggDiff.length ? eggDiff.slice(0, 6).join(' | ') : '0 条');
// 抽查被订正的那批（原来被默认成 [6]）
[['3761', '[1]'], ['3767', '[7,10]'], ['3784', '[13]'], ['3771', '[6,9]']].forEach(([id, want]) => {
  ok(JSON.stringify(H[id] && H[id].egg_groups) === want, '  订正 ' + id + ' → ' + want,
    JSON.stringify(H[id] && H[id].egg_groups));
});

// ---------------------------------------------------------------- 5. 装扮
console.log('\n=== 5. 装扮名兜底 ===');
ok(typeof R.fashionInfo === 'function' && typeof R.normalizeFashion === 'function',
  'R.fashionInfo / R.normalizeFashion 已挂上');
const FI_ = R.FASHION_ITEMS || {};
ok(Object.keys(FI_).length === FI.length, 'R.FASHION_ITEMS 收录数与官方表一致',
  Object.keys(FI_).length + ' / ' + FI.length);
// 抓包里那 35 件没名字的，现在能补上多少
const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w = d.window; w.console.log = () => {}; w.console.warn = () => {};
w.eval(fs.readFileSync(path.join(A.WEB, 'js/shim.js'), 'utf8'));
w.eval(fs.readFileSync(path.join(A.WEB, 'js/engine.js'), 'utf8'));
const ret = w.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(path.join(A.ROOT, 'sample-20260915.pcap'))), null);
const raw = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
const fashions = JSON.parse(raw).fashions || [];
let noName = 0, fixed = 0;
fashions.forEach((f) => {
  if (!f || f.name) return;
  noName++;
  const n = R.normalizeFashion(f);
  if (n.name) fixed++;
});
ok(fixed > 0, '抓包里没名字的装扮，多数能补出名字', fixed + ' / ' + noName + '（其余官方表也没有）');
// 抓包自带名字的不该被改动
const one = fashions.find((f) => f && f.name);
ok(R.normalizeFashion(one).name === one.name, '抓包自带的字段优先（不被官方表改写）', one && one.name);
// null / 异常输入不炸
ok(R.normalizeFashion(null).name === '', 'normalizeFashion(null) 不报错');
ok(R.fashionInfo(999999999) === null, 'fashionInfo 查不到返回 null');

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项' + (fail === 0 ? '  ✔' : '  ✘'));
process.exit(fail ? 1 : 0);
