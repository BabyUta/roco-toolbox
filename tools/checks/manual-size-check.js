/**
 * 校验「手工补录身高体重」这套机制（web/js/size-fixes.js + data-patch.js）：
 *   A. 按名字补录能生效，且**覆盖**自动补丁（v114 官方体测表）
 *   B. 只填 height 或只填 weight 时另一项保持原样
 *   C. 非法区间（上限 ≤ 下限）不生效并给出警告
 *   D. 名字查不到时给出警告
 *   E. 支持直接写 sid
 *   F. 排查辅助 R.sizeAudit / R.petSid / R.petSize 正确
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const WEB = require('./paths').WEB;
const WEBFILES = require('./load-web');   // 网页脚本加载器（数据文件在 web/data/）

const SRC = {
  shim: fs.readFileSync(path.join(WEB, 'js/shim.js'), 'utf8'),
  engine: fs.readFileSync(path.join(WEB, 'js/engine.js'), 'utf8'),
  // 数据文件（web/data/，含官方体测表 size-weight-patch.js）—— 本脚本要多次重启，先读成源码
  data: WEBFILES.DATA.map(f => fs.readFileSync(path.join(WEB, f), 'utf8')),
  patch: fs.readFileSync(path.join(WEB, 'js/data-patch.js'), 'utf8')
};

let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

/** 用给定的手工表跑一遍 data-patch，返回 {R, warns} */
function boot(sizeFixes) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = dom.window;
  const warns = [];
  w.console.warn = (...a) => warns.push(a.join(' '));
  w.console.log = () => {};
  w.eval(SRC.shim);
  w.eval(SRC.engine);
  SRC.data.forEach(s => w.eval(s));   // 数据文件（官方体测表等）
  w.Roco.SIZE_FIXES = sizeFixes;      // 相当于 size-fixes.js 的表
  w.eval(SRC.patch);
  return { R: w.Roco, warns };
}

const H = (R, sid) => JSON.stringify(R.HeightConfig[sid].height);
const W = (R, sid) => JSON.stringify(R.WeightConfig[sid]);

console.log('=== A. 按名字补录 + 覆盖自动补丁 ===');
{
  const { R } = boot([]);
  // 赤毛鸡仔(3009) 是官方数据里根本没有的占位条目
  ok(H(R, '3009') === '[10,100]' && W(R, '3009') === '[10,100]', '不填时仍是占位值 [10,100]');
  ok(R.sizeAudit().some(x => x.sid === '3009'), 'sizeAudit() 能列出它');
}
{
  const { R } = boot([{ name: '赤毛鸡仔', height: [45, 62], weight: [3200, 4800] }]);
  ok(H(R, '3009') === '[45,62]', '按名字补录生效（身高）', H(R, '3009'));
  ok(W(R, '3009') === '[3200,4800]', '按名字补录生效（体重）', W(R, '3009'));
  ok(!R.sizeAudit().some(x => x.sid === '3009'), '补完后不再出现在 sizeAudit() 里');
}
{
  // 诅咒狼灵(3761) 的官方值是 [59,84] / [8500,13300]，手工值必须赢
  const { R } = boot([{ name: '诅咒狼灵', height: [60, 85] }]);
  ok(H(R, '3761') === '[60,85]', '手工值覆盖官方体测表', H(R, '3761'));
}

console.log('\n=== B. 只填一项时另一项保持原样 ===');
{
  const { R } = boot([{ name: '诅咒狼灵', height: [60, 85] }]);
  ok(H(R, '3761') === '[60,85]', '身高用手工值', H(R, '3761'));
  ok(W(R, '3761') === '[8500,13300]', '体重仍用官方补丁值', W(R, '3761'));
}
{
  const { R } = boot([{ name: '赤毛鸡仔', weight: [3300, 5100] }]);
  ok(H(R, '3009') === '[10,100]', '只填体重时身高不动（仍是占位）', H(R, '3009'));
  ok(W(R, '3009') === '[3300,5100]', '体重已填上', W(R, '3009'));
}

console.log('\n=== C. 非法区间不生效并警告 ===');
{
  const { R, warns } = boot([{ name: '赤毛鸡仔', height: [62, 45], weight: [3200, 4800] }]);
  ok(H(R, '3009') === '[10,100]', '上限 < 下限：身高不生效', H(R, '3009'));
  ok(W(R, '3009') === '[3200,4800]', '同一行的合法体重仍然生效', W(R, '3009'));
  ok(warns.length === 1 && /上限>下限/.test(warns[0]), '给出「区间要上限>下限」的警告', warns[0]);
}
{
  const { R, warns } = boot([{ name: '赤毛鸡仔', height: [50, 50] }]);
  ok(H(R, '3009') === '[10,100]', '上限 == 下限同样不生效');
  ok(warns.length === 1, '有警告', warns[0]);
}
{
  const { R } = boot([{ name: '赤毛鸡仔', height: [45, 62], weight: [3200, 4800] }]);
  // 三元素 / 非数字 都要挡掉
  const { R: R2, warns: w2 } = boot([{ name: '赤毛鸡仔', height: [45, 62, 99] }]);
  ok(H(R, '3009') === '[45,62]', '合法两元素写法没问题');
  ok(H(R2, '3009') === '[10,100]' && w2.length === 1, '三元素写法则不生效并警告');
}

console.log('\n=== D. 名字查不到要警告 ===');
{
  const { R, warns } = boot([{ name: '并不存在的精灵', height: [50, 60] }]);
  ok(warns.length === 1 && /查无此名/.test(warns[0]), '警告「查无此名」', warns[0]);
  ok(R.sizeAudit().length > 0, '其余数据不受影响');
}

console.log('\n=== E. 支持直接写 sid（含配置里没有的新精灵）===');
{
  const { R } = boot([{ sid: '3009', height: [46, 63], weight: [3100, 4700] }]);
  ok(H(R, '3009') === '[46,63]', '按 sid 补录生效', H(R, '3009'));
}
{
  // 配置里压根没有的 sid —— 应当新建一条，而不是报错
  const { R, warns } = boot([{ sid: '999999', name: '新精灵', height: [50, 70], weight: [4000, 6000] }]);
  ok(H(R, '999999') === '[50,70]', '配置里没有的 sid 会新建条目（身高）', H(R, '999999'));
  ok(W(R, '999999') === '[4000,6000]', '体重也写进去了', W(R, '999999'));
  ok(R.HeightConfig['999999'].name === '新精灵', '新条目的名字来自手工表', R.HeightConfig['999999'].name);
  ok(warns.length === 0, '新建不算「没生效」，不该报警告', warns.join('|'));
}
{
  const { warns } = boot([{ sid: '999999', height: [70, 50] }]);
  ok(warns.length === 1 && /height/.test(warns[0]), '非法区间仍要警告', warns[0]);
}

console.log('\n=== F. 排查辅助 ===');
{
  const { R } = boot([]);
  const audit = R.sizeAudit();
  console.log('   占位条目数:', audit.length);
  ok(audit.length === 128, 'sizeAudit() 列出 128 条占位项', String(audit.length));
  ok(audit.every(x => x.sid && x.name), '每条都有 sid 与名字');
  const filtered = R.sizeAudit('赤毛');
  ok(filtered.length === 1 && filtered[0].name === '赤毛鸡仔', '带关键字可过滤', JSON.stringify(filtered));
  const sids = R.petSid('赤毛鸡仔');
  ok(sids.length === 1 && sids[0] === '3009', 'R.petSid("赤毛鸡仔") -> ["3009"]', JSON.stringify(sids));
  const size = R.petSize('诅咒狼灵');
  ok(size.length === 1 && JSON.stringify(size[0].height) === '[59,84]' && JSON.stringify(size[0].weight) === '[8500,13300]',
    'R.petSize("诅咒狼灵") 显示当前生效值', JSON.stringify(size));
}
{
  const { R } = boot([{ name: '赤毛鸡仔', height: [45, 62], weight: [3200, 4800] }]);
  const size = R.petSize('赤毛鸡仔');
  ok(JSON.stringify(size[0].height) === '[45,62]', '手填后 R.petSize 能看到新值', JSON.stringify(size));
}

console.log('\n=== G. 真实手工表（web/data/size-fixes.js）===');
{
  // 不覆盖 R.SIZE_FIXES，直接看文件本身的效果；同时收集 data-patch 的日志
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = dom.window;
  const logs = [], wrn = [];
  w.console.warn = (...a) => wrn.push(a.join(' '));
  w.console.log = (...a) => logs.push(a.join(' '));
  w.eval(SRC.shim);
  w.eval(SRC.engine);
  SRC.data.forEach(x => w.eval(x));
  w.eval(SRC.patch);
  const R = w.Roco;
  const H = sid => JSON.stringify(R.HeightConfig[sid] && R.HeightConfig[sid].height);
  const Wt = sid => JSON.stringify(R.WeightConfig[sid]);

  ok(R.SIZE_FIXES.length === 7, '真实表里有 7 条（6 只 v114 新精灵 + 手工加的智辉章脑）', String(R.SIZE_FIXES.length));

  // 值取自官方体测表；配置里没有的 4 条由补丁建条目，其余 2 条只是订正占位名
  [['3796', '果实立方人', '[180,210]', '[110000,143000]'],
   ['5063', '烈焰狂战士', '[195,270]', '[135000,220000]'],
   ['5064', '满月砣（上弦的样子）', '[250,370]', '[330000,500000]'],
   ['5065', '满月砣（下弦的样子）', '[250,370]', '[330000,500000]'],
   ['3784', '云梦豚', '[34,51]', '[14000,28000]'],
   ['3785', '长江豚', '[134,176]', '[59000,101000]'],
   // 手工加的这条：引擎里本来就有名字，不需要订正，但体重一度被写成 15300~17000（=身高×100）
   ['3768', '智辉章脑', '[153,170]', '[6000,9900]']].forEach(([sid, name, h, wt]) => {
    ok(H(sid) === h && Wt(sid) === wt, name + ' 身高/体重正确', H(sid) + ' / ' + Wt(sid));
    ok(R.HeightConfig[sid].name === name, name + ' 名字生效（占位名已订正）', R.HeightConfig[sid].name);
  });

  ok(wrn.length === 0, '真实表不产生警告', wrn.join('|'));
  ok(logs.some(l => /订正了 6 条名字/.test(l)), '日志提示订正 6 条名字',
    (logs.find(l => /订正/.test(l)) || '(无)').slice(0, 80));
  // ⚠ 断言跟着 data-patch.js 的实际文案走：日志现在说「与自动数据的值**相同**」
  //   （原来写「官方体测表」，改过一轮后断言没跟上 → 一直假失败，这里对齐）
  ok(logs.some(l => /7 条与自动数据的值\*\*相同\*\*/.test(l)), '日志提示这 7 条与自动数据值相同（冗余备份）',
    (logs.find(l => /相同/.test(l)) || '(无)').slice(0, 80));
  ok(!logs.some(l => /覆盖\*\*了官方/.test(l)), '没有「覆盖官方值」的条目');
}

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
process.exit(fail === 0 ? 0 : 1);
