/**
 * 校验「手写图鉴条目」（data/encyclopedia-fixes.js → R.ENC_FIXES）：
 *   A. 已有条目：只覆盖写的字段（原行为不变）
 *   B. 引擎里**没有这个 id** + patch 里带 name → **新建整条**（新精灵官方数据还没出时用）
 *   C. 新 id 但 patch 里没 name → 不生效，并点名警告（不静默）
 *   D. 真实文件（web/data/encyclopedia-fixes.js）当前是**空表**（两条无效修正已删），无警告
 *   E. 对照：不建条目时查不到 → 建了就能查到（说明这条数据确实有用）
 *   ⚠ 2026-09-13：白名单只剩 id/no/name/egg_groups/stage/size/weight/type，
 *     图床字段（icon/eggUrl/fruitUrl）与 variant* 等已整体移除，本测试同步改用白名单字段。
 */
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const WEBFILES = require('./load-web');
const WEB = WEBFILES.WEB;

const FAKE_ID = 9999, FAKE_NAME = '测试新精灵';
const DATA_FILES = WEBFILES.expand(['js/shim.js', 'js/engine.js', 'js/data-patch.js'])
  .filter(f => f !== 'js/data-patch.js');
const PATCH_SRC = fs.readFileSync(path.join(WEB, 'js/data-patch.js'), 'utf8');

let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

/** 重启一个窗口；encFixes 传数组则覆盖 R.ENC_FIXES，传 null 表示用真实文件里的那张表 */
function boot(encFixes) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = dom.window;
  const warns = [], logs = [];
  w.console.warn = (...a) => warns.push(a.join(' '));
  w.console.log = (...a) => logs.push(a.join(' '));
  DATA_FILES.forEach(f => w.eval(fs.readFileSync(path.join(WEB, f), 'utf8')));
  if (encFixes) w.Roco.ENC_FIXES = encFixes;
  w.eval(PATCH_SRC);
  return { R: w.Roco, warns, logs };
}
const row = (R, id) => R.Encyclopedia.filter(e => Number(e.id) === id)[0] || null;

const NEW_ENTRY = {
  id: FAKE_ID, name: FAKE_NAME, patch: {
    name: FAKE_NAME, no: 'NO.999', stage: '最终形态',
    egg_groups: ['动物组'], size: '0.52-0.6', weight: '4.9-6.2'
  }
};

console.log('=== E. 对照：没写条目时，图鉴里查不到这只 ===');
{
  const { R } = boot([]);
  ok(!row(R, FAKE_ID), '引擎图鉴里没有这个 id');
  ok(!R.Encyclopedia.some(e => e.name === FAKE_NAME), '也没有同名的条目');
}

console.log('\n=== A. 已有条目：只覆盖写的字段 ===');
{
  const before = boot([]).R.Encyclopedia.length;
  const { R, warns } = boot([{ id: 3141, name: '花衣蝶', patch: { stage: '测试覆盖值' } }]);
  const r = row(R, 3141);
  ok(R.Encyclopedia.length === before, '条数不变（没有新增）', before + ' -> ' + R.Encyclopedia.length);
  ok(r && r.stage === '测试覆盖值', '字段被覆盖（stage -> 测试覆盖值）', JSON.stringify(r && r.stage));
  ok(r && r.name === '花衣蝶', '其它字段保留', r && r.name);
  ok(!warns.length, '不产生警告', warns.join('|'));
}

console.log('\n=== B. 图鉴里没有这个 id + patch 带 name → 新建整条 ===');
{
  const before = boot([]).R.Encyclopedia.length;
  const { R, warns, logs } = boot([NEW_ENTRY]);
  const r = row(R, FAKE_ID);
  ok(R.Encyclopedia.length === before + 1, '图鉴条数 +1', before + ' -> ' + R.Encyclopedia.length);
  ok(!!r, '新条目建出来了');
  ok(r && r.id === FAKE_ID, 'id 自动带上', r && JSON.stringify(r.id));
  ok(r && r.name === FAKE_NAME && r.no === 'NO.999' && r.stage === '最终形态', 'name / no / stage 都写进去了');
  ok(r && JSON.stringify(r.egg_groups) === '["动物组"]', 'egg_groups 正确', r && JSON.stringify(r.egg_groups));
  ok(r && r.size === '0.52-0.6' && r.weight === '4.9-6.2', 'size / weight 正确',
    r && (r.size + ' / ' + r.weight));
  ok(r && typeof r.stage === 'string' && r.stage, 'stage 正确', r && r.stage);
  ok(!warns.length, '不产生警告', warns.join('|'));
  ok(logs.some(l => /新建了 1 条图鉴条目/.test(l)), '日志提示新建了 1 条',
    (logs.find(l => /新建了/.test(l)) || '(无)').slice(0, 70));
}

console.log('\n=== C. 新 id 但 patch 里没有 name → 不生效并点名警告 ===');
{
  const before = boot([]).R.Encyclopedia.length;
  const { R, warns, logs } = boot([{ id: FAKE_ID, name: FAKE_NAME, patch: { size: '0.5-0.6' } }]);
  ok(R.Encyclopedia.length === before, '没有新建', before + ' -> ' + R.Encyclopedia.length);
  ok(warns.length === 1 && /必须带 name/.test(warns[0]), '给出「必须带 name」的警告',
    (warns[0] || '(无警告)').slice(0, 80));
  ok(!logs.some(l => /新建了/.test(l)), '不会假装新建成功');
}

console.log('\n=== D. 真实文件：data/encyclopedia-fixes.js ===');
{
  const src = fs.readFileSync(path.join(WEB, 'data/encyclopedia-fixes.js'), 'utf8');
  // 只认「行首就是 id: NNNN」的真实条目 —— 文件头部的示例注释里也有 `{ id: ... }`
  const ids = src.split('\n')
    .map(function (l) { return l.trim(); })
    .filter(function (l) { return l.indexOf('id: ') === 0; })
    .map(function (l) { return Number(l.slice(4).split(',')[0].trim()); })
    .filter(function (n) { return n > 0; });
  const before = boot([]).R.Encyclopedia.length;
  const { R, warns, logs } = boot(null);   // 用文件里那张表
  console.log('   真实表里的 id:', ids.join(', ') || '(空表)');
  // 2026-09-13：原先两条修正都无效（花衣蝶 onlyFemale 无人读；霹雳迪迪四个图床字段
  // 随图床一起移除），已清空。这里只要求「空表不报错、不影响加载」。
  ok(ids.length === 0, '真实表当前是空表（两条无效修正已删）', String(ids.length));
  ok(R.Encyclopedia.length === before, '条数不变',
    before + ' -> ' + R.Encyclopedia.length);
  ok(!warns.length, '真实表不产生警告', warns.join('|'));
  ok(!logs.some(l => /新建了/.test(l)), '真实表没有新建条目');
}

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
process.exit(fail === 0 ? 0 : 1);
