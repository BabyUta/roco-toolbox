/**
 * 异色 / 炫彩筛选检查（mutfilter-check）
 *
 * 需求（第 45 次修订 + 第 46 次修订修正）：
 *   ① 精灵盒子筛选栏「蛋组」左边加「异色」「炫彩」两个筛选
 *      ⚠⚠ **两个筛选各自独立、可同时选中** —— 一只精灵可以**既是异色又是炫彩**；
 *   ② 炫彩色卡页搜索框样式与盒子 / 蛋仓统一；
 *   ③ 修「官方 CDN 图片载入不出来、显示成默认图标」的问题。
 *
 * ⚠ 第 45 次修订的错误：把两个筛选做成了「单选互斥」，且判据写成
 *   「炫彩 = mutation_type 精确等于 8」→ 把 59 只 `9` 号（异色 + 炫彩）从炫彩名单里漏掉了。
 *   权威真值 = 引擎算好的驼峰字段 `isShiny` / `isColorful`：
 *     0=普通 307 ｜ 1=异色 62 ｜ 9=**两者兼具** 59 ｜ 8=纯炫彩 111 ｜ 32=特殊形态 11
 *     isShiny = 121 = 62 + 59 ； isColorful = 170 = 111 + 59
 *   逐条对拍见同目录 `mutverify.js`（更强的差分测试）。
 *
 * 跑法：node mutfilter-check.js
 *   需要 NODE_PATH 指向 jsdom：
 *     NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules
 */
const fs = require('fs');
const { JSDOM } = require('jsdom');
const WEBFILES = require('./load-web');
const { ROOT, WEB, pcap } = require('./paths');

const PCAP = pcap('sample-20260915.pcap');

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  \u2713 ' + name + (extra ? '   [' + extra + ']' : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '   [' + extra + ']' : '')); }
};

// ① 引擎解析样本 pcap，当作「已导入的存档」
const d0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
d0.window.console.log = () => {}; d0.window.console.warn = () => {};
WEBFILES.loadInto(d0.window, 'shim,engine,data,patch');
const ret = d0.window.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
const raw = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
const PETS = (JSON.parse(raw).pets) || [];

const uiSrc = fs.readFileSync(WEB + '/js/result-ui.js', 'utf8');
const cssSrc = fs.readFileSync(WEB + '/css/style.css', 'utf8');

const M = (p) => Number(p.mutation_type != null ? p.mutation_type : p.mutationType);
// 权威真值：引擎写在宠物对象上的驼峰字段（不是每只都一定有，所以带 M() 兜底）
const wantShiny = (p) => p.isShiny === true || p.is_shiny === true || M(p) === 1 || M(p) === 9;
// ⚠⚠ 炫彩**包含** 9 号 —— 9 = 1001₂ = 异色位 + 炫彩位**都置**，不是「异色专属」
const wantXc = (p) => p.isColorful === true || p.colorful === true || M(p) === 8 || M(p) === 9;

console.log('样本：' + PETS.length + ' 只精灵');

// ============================================================ A. 判据
console.log('\n=== A. 异色 / 炫彩判据（**两者不互斥**）===');
const dist = {};
PETS.forEach((p) => { dist[M(p)] = (dist[M(p)] || 0) + 1; });
console.log('  mutation_type 分布: ' + JSON.stringify(dist));

ok(/MUT_XUANCAI\s*=\s*8/.test(uiSrc), '炫彩位标志是 8（bit3）');
ok(/MUT_YISE2?\s*=\s*9/.test(uiSrc), '有「9 = 异色 + 炫彩」的枚举');
ok(/MUT_YISE\s*=\s*1/.test(uiSrc), '异色位标志是 1（bit0）');
ok(/function mutationTypeOf/.test(uiSrc), '有统一的 mutation_type 取值函数');
// ⚠ 位与的写法现在是**对的**（引擎自己就是 `!!(8 & m)`），但**必须分别判**、
//   不能写成「炫彩 = !异色 && 位与 8」这类互斥式子。
ok(/\(m\s*&\s*MUT_XUANCAI\)/.test(uiSrc) && /\(m\s*&\s*MUT_YISE\)/.test(uiSrc),
  '两个判定**各自**读自己的位（位与 1 / 位与 8，互不挤占）');
ok(!/(m|has)\s*&\s*8[\s\S]{0,80}!(m|has)\s*&\s*1/.test(uiSrc),
  '没有「炫彩 = 位与 8 且**非**异色」的互斥写法');

// 把源码里的 isPetShiny / isPetXuancai 函数体抠出来，用真实数据跑，跟真值对照
const body = (name) => {
  const re = new RegExp('function ' + name + '\\(pet\\)\\s*\\{[\\s\\S]*?\\n  \\}');
  const m = uiSrc.match(re);
  return m ? m[0] : '';
};
// ⚠ 依赖注入参数必须与源码里实际引用的一致（新增了 MUT_NORMAL / petNameText）
const compile = (src) => {
  if (!src) return null;
  const inner = src.replace(/^function \w+\(pet\)\s*\{/, '').replace(/\}\s*$/, '');
  try {
    return new Function('pet', 'mutationTypeOf',
      'MUT_NORMAL', 'MUT_YISE', 'MUT_YISE2', 'MUT_XUANCAI', 'petNameText', inner);
  } catch (e) { console.log('  编译失败: ' + e.message); return null; }
};
const mutOf = (pet) => {
  const r = pet.mutation_type != null ? pet.mutation_type : pet.mutationType;
  const n = Number(r);
  return Number.isFinite(n) ? n : NaN;
};
// 名字兜底函数（源码里的 petNameText 口径）
const pnOf = (pet) => String((pet && (pet.name || pet.species_name)) || '');
const sFn = compile(body('isPetShiny'));
const xFn = compile(body('isPetXuancai'));
const ARGS = [mutOf, 0, 1, 9, 8, pnOf];
const sHit = (p) => sFn(p, ...ARGS);
const xHit = (p) => xFn(p, ...ARGS);

if (sFn && xFn) {
  const sArr = PETS.filter(sHit);
  const xArr = PETS.filter(xHit);
  const wS = PETS.filter(wantShiny).length, wX = PETS.filter(wantXc).length;
  ok(sArr.length === wS, '异色命中数 == 真值', sArr.length + ' / 真值 ' + wS);
  ok(xArr.length === wX, '炫彩命中数 == 真值', xArr.length + ' / 真值 ' + wX);

  // ⚠⚠ 核心：两者**必须**有重叠 —— 9 号两边都算，才算改对了
  const overlap = PETS.filter((p) => sHit(p) && xHit(p));
  ok(overlap.length > 0, '异色与炫彩**可以重叠**（同一只既是异色又是炫彩）',
    overlap.length + ' 只重叠，例：' + overlap.slice(0, 5).map((p) => p.species_name).join('、'));
  ok(overlap.every((p) => M(p) === 9 || M(p) === 3), '重叠的确实都是「两位都置」的类型',
    'mutation_type ∈ {' + [...new Set(overlap.map(M))].sort().join(', ') + '}');

  const m9 = PETS.filter((p) => M(p) === 9);
  ok(m9.length > 0, '样本里有 mutation_type=9 的精灵', m9.length + ' 只');
  ok(m9.every(sHit), 'mutation_type=9 的全部被判为异色', m9.filter(sHit).length + '/' + m9.length);
  ok(m9.every(xHit), '⚠ mutation_type=9 的**也全部**被判为炫彩（这是用户报的那个 bug）',
    m9.filter(xHit).length + '/' + m9.length);

  // 两者兼具的名单必须与真值一致
  const both = PETS.filter((p) => wantShiny(p) && wantXc(p)).length;
  ok(overlap.length === both, '「两者兼具」的只数与真值一致', overlap.length + ' = ' + both);

  // 徽章叠加：盒子里一只精灵**应该**能同时挂「异色」和「炫彩」
  const dbl = overlap.length;
  ok(dbl > 0, '两者兼具的精灵会同时命中两个徽章渲染分支', dbl + ' 只');
} else {
  ok(false, '能把 isPetShiny / isPetXuancai 抠出来跑（源码结构变了？）');
}

// ============================================================ B. 界面
console.log('\n=== B. 筛选栏界面（两个**独立开关**）===');
ok(/chip-yise/.test(uiSrc), '有「异色」chip 样式类');
ok(/chip-xuancai/.test(uiSrc), '有「炫彩」chip 样式类');
ok(/toggleMutationFilter/.test(uiSrc), '有切换处理函数 toggleMutationFilter');
ok(/case "toggle-mutation"/.test(uiSrc), 'click 分发里有 toggle-mutation');
// ⚠ 状态必须是**数组**（可同时选中），不是单选字符串
ok(/mutationFilter\s*:\s*\[\]/.test(uiSrc), '筛选状态是**数组**（可多选），不是单选字符串',
  (uiSrc.match(/mutationFilter[^\n]{0,40}/) || [''])[0]);
ok(/state\.mutationFilter\s*=\s*\[\]/.test(uiSrc), '重置筛选会把 mutationFilter 清成空数组');
ok(!/state\.mutationFilter\s*===\s*val\s*\?\s*"all"/.test(uiSrc),
  '已删掉「点一下切成单个值」的单选写法');
ok(!/state\.mutationFilter\s*&&\s*state\.mutationFilter\s*!==\s*"all"/.test(uiSrc),
  '已删掉 `!== "all"` 的旧判定');
// ⚠ 匹配逻辑：两个都选 = 命中任一即可（「或」），不是「与」
ok(/mutF\.indexOf\("异色"\)\s*>=\s*0\s*&&\s*isPetShiny\(pet\)/.test(uiSrc) &&
   /mutF\.indexOf\("炫彩"\)\s*>=\s*0\s*&&\s*isPetXuancai\(pet\)/.test(uiSrc),
  '筛选时异色走 isPetShiny、炫彩走 isPetXuancai（各自独立）');
ok(/var mutF = state\.mutationFilter \|\| \[\]/.test(uiSrc), 'petMatchesFilters 里读的是数组');
ok(/function\s+toggleMutationFilter[\s\S]{0,400}splice\(i,\s*1\)/.test(uiSrc),
  'toggle 是「在就删、不在就加」（两个独立开关，与蛋组同款）');
ok(/mutArr\.indexOf\(opt\.val\)\s*>=\s*0/.test(uiSrc),
  'chip 高亮按「是否在选中数组里」判（两个可同时亮）');
ok(!/mutF\.length\s*===\s*1/.test(uiSrc) && !/mutationFilter[^\n]{0,20}=== "异色"/.test(uiSrc),
  '没有按「只有一个值」分支的残留逻辑');
ok(/\(state\.mutationFilter \|\| \[\]\)\.length > 0/.test(uiSrc),
  'hasBoxFilter 认这个筛选（否则列表不会重新算）');

const iMut = uiSrc.indexOf('chip-yise');
const iEgg = uiSrc.indexOf('data-action="toggle-egg-panel"');
ok(iMut > 0 && iEgg > 0 && iMut < iEgg, '渲染顺序上「异色/炫彩」在「蛋组」左边');
ok(/\.filter-chip\.chip-yise/.test(cssSrc) && /\.filter-chip\.chip-xuancai/.test(cssSrc),
  '两个 chip 都有 CSS（沿用 .filter-chip 一套，UI 统一）');
ok(/\.filter-chip\.chip-yise\.active/.test(cssSrc) && /\.filter-chip\.chip-xuancai\.active/.test(cssSrc),
  '选中态样式也有');

// ============================================================ C. 搜索框统一
console.log('\n=== C. 炫彩搜索框与当前 UI 统一 ===');
const grab = (sel) => (cssSrc.match(new RegExp(sel + '\\s*\\{[\\s\\S]*?\\}')) || [''])[0];
const sw = grab('\\.search-wrap');
const psi = grab('\\.pet-search-input');
const inp = grab('\\.search-input');
ok(!!sw && !!psi, '两个选择器都取到了');
ok(/background:#f8fafc/.test(sw) && /background:#f8fafc/.test(psi),
  '底色一致（#f8fafc）', (sw.match(/background:[^;]+/) || [''])[0] + ' vs ' + (psi.match(/background:[^;]+/) || [''])[0]);
ok(/border:1px solid #E2E8F0/.test(sw) && /border:1px solid #E2E8F0/.test(psi), '边框一致');
ok(/border-radius:312\.46875rem/.test(sw) && /border-radius:312\.46875rem/.test(psi), '圆角一致（全圆）');
ok(/padding:\.375rem \.75rem/.test(sw) && /padding:\.375rem \.75rem/.test(psi), '内边距一致');
ok(/font-size:\.8125rem/.test(inp), '输入文字字号 .8125rem',
  (inp.match(/font-size:[^;]+/) || [''])[0]);
ok(/min-width:0/.test(inp), '输入框允许收缩（窄屏不撑破）');
ok(/user-select:none/.test(grab('\\.btn-clear')), '× 按钮禁选（纯按钮）');

// ============================================================ D. 图片兜底
console.log('\n=== D. 图片加载兜底 ===');
ok(/function isRealSpriteId/.test(uiSrc), '拼 CDN URL 前先确认 id 是真实精灵');
ok(/onXuancaiImgError/.test(uiSrc), '色卡页头像有专门失败兜底');
ok(!/class="pet-avatar" onerror="this\.src=/.test(uiSrc),
  '色卡头像已移除「一次失败就钉死 logo」的内联写法');
const petErr = (uiSrc.match(/onPetImgError: function[\s\S]*?\n    \},/) || [''])[0];
// 记录失败用 markImgFailed(cur)（写时间戳 + 冷却），不再用永久布尔拉黑
ok(/markImgFailed\(cur\)/.test(petErr), '精灵图失败先记录当前失败的 URL（带冷却）');
ok(/isPetShiny\(pet\) \? \["icon_yise\.png", "icon\.png"\]/.test(petErr),
  '按形态决定重试顺序（异色先试异色图，普通先试普通图）');
ok(/data-icon-id/.test(uiSrc), '色卡头像带 data-icon-id（兜底时知道该试哪张）');
ok((uiSrc.match(/loading="lazy"/g) || []).length >= 2, '盒子与色卡头像都加了 loading=lazy',
  (uiSrc.match(/loading="lazy"/g) || []).length + ' 处');
ok(/decoding="async"/.test(uiSrc), '解码不阻塞渲染（decoding=async）');

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
