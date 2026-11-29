/**
 * probe-misc.js —— 蛋组 / 咕噜球 / 装扮 / 蛋 四个域的缺口探查
 *
 * 跑法：node tools/audit/probe-misc.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const A = require('./lib');

const { R } = A.loadProject();
const PB = A.table('PETBASE_CONF');
const PBbyId = new Map(PB.map((r) => [String(r.id), r]));

console.log('============================================================');
console.log('A. 蛋组（PETBASE_CONF.egg_group vs 宠物对象上的 egg_groups）');
console.log('============================================================');
// 引擎解析抓包时会把图鉴的 egg_groups 拷到宠物上；这里直接看引擎配置侧
const H = R.HeightConfig || {};
const cfgEgg = {}; // sid -> [ids]
Object.keys(H).forEach((sid) => {
  const eg = H[sid] && H[sid].egg_groups;
  if (Array.isArray(eg) && eg.length) cfgEgg[sid] = eg;
});
console.log('HeightConfig 里带 egg_groups 的 sid: ' + Object.keys(cfgEgg).length);

const offEgg = {};
PB.forEach((r) => {
  const a = A.arr(r.egg_group);
  if (a && a.length) offEgg[String(r.id)] = a;
});
console.log('PETBASE_CONF 里带 egg_group 的 base id: ' + Object.keys(offEgg).length);

let egMiss = [], egDiff = [], egSame = 0;
Object.keys(offEgg).forEach((id) => {
  const cur = cfgEgg[id];
  const off = offEgg[id];
  if (!cur) { egMiss.push(id + ' ' + (PBbyId.get(id) || {}).name + ' → ' + JSON.stringify(off)); return; }
  const a = JSON.stringify(cur.slice().sort()), b = JSON.stringify(off.slice().sort());
  if (a === b) egSame++; else egDiff.push(id + ' ' + (PBbyId.get(id) || {}).name + ' 现' + JSON.stringify(cur) + ' 官' + JSON.stringify(off));
});
console.log('  ✓ 一致        : ' + egSame);
console.log('  · 项目没有蛋组: ' + egMiss.length);
console.log('  · 蛋组不同    : ' + egDiff.length);
if (egMiss.length) console.log('    样例: ' + egMiss.slice(0, 10).join(' | '));
if (egDiff.length) console.log('    样例: ' + egDiff.slice(0, 10).join(' | '));

console.log('\n============================================================');
console.log('B. 咕噜球（BALL_CONF + 道具名 vs GULU_BALL_NAMES / PetsConfig）');
console.log('============================================================');
const BC = A.table('BALL_CONF');
const BAG = A.table('BAG_ITEM_CONF');
const bagById = new Map(BAG.map((r) => [String(r.id), r]));
const G = R.GULU_BALL_NAMES || {};
let ballNoName = [];
BC.forEach((r) => {
  const id = String(r.id);
  if (G[id]) return;
  const nm = bagById.get(id) && bagById.get(id).name;
  if (!nm) ballNoName.push(id);
});
console.log('BALL_CONF 球: ' + BC.length + ' 个');
console.log('  项目 GULU_BALL_NAMES 补了: ' + Object.keys(G).length + ' 个');
console.log('  官方 BAG_ITEM_CONF 里也查不到名字的球: ' + ballNoName.length + (ballNoName.length ? ' → ' + ballNoName.join(',') : ''));
console.log('  ⚠ 引擎 PetsConfig 里有没有这些 id:');
BC.slice(0, 5).forEach((r) => {
  const id = String(r.id);
  const bag = bagById.get(id);
  console.log('     ' + id + '  道具名=' + (bag ? bag.name : '(无)') +
    '  GULU表=' + (G[id] || '(无)'));
});

console.log('\n============================================================');
console.log('C. 装扮（FASHION_ITEM_CONF vs 项目是否有名字表）');
console.log('============================================================');
if (A.hasTable('FASHION_ITEM_CONF')) {
  const FI = A.table('FASHION_ITEM_CONF');
  console.log('FASHION_ITEM_CONF: ' + FI.length + ' 件');
  const byId = new Map(FI.map((r) => [String(r.id), r]));
  const sample = FI.slice(0, 3);
  sample.forEach((r) => console.log('     ' + r.id + '  ' + r.name + '  部位=' + r.type_name + '  套装=' + r.suit_id));
  // 项目里有没有时装名字表
  const keys = Object.keys(R).filter((k) => /FASHION|Fashion|DRESS/i.test(k));
  console.log('  项目里的时装相关表: ' + (keys.length ? keys.join(', ') : '(无 —— 名字靠抓包自带)'));
}

console.log('\n============================================================');
console.log('D. 蛋（PET_EGG_CONF vs 项目蛋数据）');
console.log('============================================================');
const EG = A.table('PET_EGG_CONF');
console.log('PET_EGG_CONF: ' + EG.length + ' 条');
const eggIds = EG.map((r) => String(r.id));
console.log('  蛋 id 区间: ' + Math.min(...eggIds.map(Number)) + ' ~ ' + Math.max(...eggIds.map(Number)));
// pet_id 对应哪个 id 空间？
const petIds = EG.map((r) => String(r.pet_id)).filter(Boolean);
const inPB = petIds.filter((p) => PBbyId.has(p)).length;
const inPET = petIds.filter((p) => PETbyIdHas(p)).length;
function PETbyIdHas(p) {
  try {
    if (!global.__PET) global.__PET = new Set(A.table('PET_CONF').map((r) => String(r.id)));
    return global.__PET.has(p);
  } catch (_) { return false; }
}
console.log('  pet_id 落在 PETBASE_CONF 里的: ' + inPB + '/' + petIds.length);
console.log('  pet_id 落在 PET_CONF 里的:     ' + inPET + '/' + petIds.length);
console.log('  带身高体重的: ' + EG.filter((r) => A.num(r.height_high) > A.num(r.height_low)).length);
