/**
 * mutverify.js —— 直接对拍：`result-ui.js` 里的 isPetShiny / isPetXuancai
 * 是否与**引擎在数据里算好的** `is_shiny` / `is_xuancai` 字段逐条一致。
 *
 * 为什么要对拍：这两个属性**不是互斥的**（9 号 = 异色 + 炫彩，样本 59 只）。
 * 曾把 9 号只算异色 → 这 59 只被炫彩筛选整批漏掉。这个脚本就是防它再犯。
 */
const fs = require('fs');
const { JSDOM } = require('jsdom');
const WEBFILES = require('./load-web');
const { pcap } = require('./paths');

// ① 引擎跑出数据（数据里 is_shiny / is_xuancai 是引擎按权威规则算好的）
const d0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
d0.window.console.log = () => {}; d0.window.console.warn = () => {};
WEBFILES.loadInto(d0.window, 'shim,engine,data,patch');
const ret = d0.window.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(pcap('sample-20260915.pcap'))), null);
const raw = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
const pets = JSON.parse(raw).pets || [];

// ② 从 result-ui.js 里把两个判定函数抠出来，在引擎沙箱里求值
const src = fs.readFileSync(require('./paths').WEB + '/js/result-ui.js', 'utf8');
const start = src.indexOf('var MUT_NORMAL');
const endMark = '/** 取 mutation_type';
const end = src.indexOf(endMark, start);
if (start < 0 || end < 0) { console.error('抠不到判定函数块'); process.exit(1); }
const block = src.slice(start, end);

// mutationTypeOf 也一起抠（两个函数都依赖它）
const mtStart = src.indexOf('function mutationTypeOf');
const mtEnd = src.indexOf('\n  }\n', mtStart) + 4;
const mtBlock = src.slice(mtStart, mtEnd);
// petNameText
const pnStart = src.indexOf('function petNameText');
const pnEnd = src.indexOf('\n  }\n', pnStart) + 4;

const sandbox = { console, Number, String, Boolean, RegExp };
sandbox.globalThis = sandbox;
const ctx = require('vm').createContext(sandbox);
require('vm').runInContext(block + '\n' + mtBlock + '\n' + src.slice(pnStart, pnEnd) +
  '\n;globalThis.__api = { isPetShiny, isPetXuancai, mutationTypeOf };', ctx, { filename: 'extracted' });
const { isPetShiny, isPetXuancai } = sandbox.__api;

// ③ 逐条对拍
// ⚠ 权威字段名是**驼峰** `isShiny` / `isColorful`（引擎写在宠物对象上）。
//   `is_shiny`（下划线）也有；但 `is_xuancai` / `is_colorful` 在宠物对象上**恒不存在**
//   （引擎只在 handbooks 那条链路算 is_xuancai）→ 拿它当基准会得到 0，别被骗。
let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

const E_SHINY = (p) => p.isShiny === true || p.is_shiny === true;
const E_COLOR = (p) => p.isColorful === true || p.colorful === true;

console.log('样本：' + pets.length + ' 只精灵');

const eS = pets.filter(E_SHINY).length;
const eX = pets.filter(E_COLOR).length;
const both = pets.filter((p) => E_SHINY(p) && E_COLOR(p)).length;
const mS = pets.filter(isPetShiny).length;
const mX = pets.filter(isPetXuancai).length;
const mBoth = pets.filter((p) => isPetShiny(p) && isPetXuancai(p)).length;

console.log('  isShiny    引擎 ' + eS + ' / 我的 ' + mS);
console.log('  isColorful 引擎 ' + eX + ' / 我的 ' + mX);
console.log('  两者兼具    引擎 ' + both + ' / 我的 ' + mBoth);

ok(eS === mS, '异色判定数与引擎逐条一致', mS + ' = ' + eS);
ok(eX === mX, '炫彩判定数与引擎逐条一致', mX + ' = ' + eX);
ok(eX > eS - both, '炫彩名单**包含**异色中的 9 号（不是只在异色之外找炫彩）',
  '炫彩 ' + eX + ' = 纯炫彩 ' + (eX - both) + ' + 两者兼具 ' + both);
ok(both === mBoth, '「既是异色又是炫彩」的只数与引擎一致', mBoth + ' = ' + both);
ok(both > 0, '样本里确实存在两者兼具的精灵（mutation_type=9）', both + ' 只');

// 9 号必须**两边都命中** —— 这就是用户报的那个 bug 的核心
const mt9 = pets.filter((p) => p.mutation_type === 9);
const mt9s = mt9.filter(isPetShiny).length;
const mt9x = mt9.filter(isPetXuancai).length;
ok(mt9s === mt9.length, 'mutation_type=9 的全部被判为异色', mt9s + '/' + mt9.length);
ok(mt9x === mt9.length, '⚠ mutation_type=9 的**也全部**被判为炫彩', mt9x + '/' + mt9.length);

const diffS = pets.filter((p) => E_SHINY(p) !== isPetShiny(p));
const diffX = pets.filter((p) => E_COLOR(p) !== isPetXuancai(p));
ok(diffS.length === 0, '没有任何一只的「异色」判定与引擎相左',
  diffS.slice(0, 3).map((p) => p.mutation_type + ':' + p.species_name).join(' | ') || '(零差异)');
ok(diffX.length === 0, '没有任何一只的「炫彩」判定与引擎相左',
  diffX.slice(0, 3).map((p) => p.mutation_type + ':' + p.species_name).join(' | ') || '(零差异)');

// ④ 源码层面：确认不再有「互斥/单选」写法
ok(/mutationFilter:\s*\[\]/.test(src), '筛选状态是**数组**（可多选），不是单选字符串');
ok(/mutArr\.indexOf\(opt\.val\)\s*>=\s*0/.test(src), 'chip 高亮按「是否在选中数组里」判（两个都能亮）');
ok(/function\s+toggleMutationFilter[\s\S]{0,400}splice\(i,\s*1\)/.test(src),
  'toggle 是「在就删、不在就加」（两个独立开关）');
ok(!/state\.mutationFilter\s*===\s*val\s*\?\s*"all"/.test(src), '已经删掉「单选切换」的旧写法');
ok(!/mutationFilter\s*!==\s*"all"/.test(src), '已经删掉 `!== "all"` 的旧判定');

// ⑤ 徽章可同现（异色 + 炫彩 各自独立渲染，不互斥）
const shinyBadge = /isPetShiny\(pet\)\s*\?\s*'<span class="slot-shiny-badge"/.test(src);
const xcBadge = /isPetXuancai\(pet\)\s*\?\s*'<img src="\.\/static\/xuancai\.webp"/.test(src);
ok(shinyBadge, '金标（异色徽章）单独渲染');
ok(xcBadge, '炫彩角标单独渲染');
ok(shinyBadge && xcBadge, '两者可同时出现在同一只精灵上（互不遮挡）');

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
process.exit(fail ? 1 : 0);
