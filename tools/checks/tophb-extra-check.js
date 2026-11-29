/**
 * tophb-extra-check.js —— 课题图鉴快照补全（R.TopicHandbooks.topicHandbooksByIdExtra）
 *
 * 背景：engine.js 里 `t3 = y.topicHandbooksById[序号]`，查不到就 `return` 丢掉整条。
 *   引擎快照只有 442 条（序号 1~442），而任务表有 468 个序号 —— 服务器下发
 *   序号 443+ 的新精灵课题时，数据 100% 被扔，前端于是显示「未完成」。
 *
 * 验证思路（关键）：现有抓包里服务器只下发到序号 440，**碰不到超范围的序号**，
 *   所以直接跑是测不出问题的。改用**等价替身**：
 *     把快照里已有的某个序号（迪莫 = 1）临时「挪」出去 —— 这就构造出了
 *     「服务器下发了、但快照不认识」的完全相同局面。
 *   于是：
 *     B 对照（不动）           → 迪莫课题正常
 *     C 挪走、不给兜底（=旧引擎）→ 迪莫整条消失（复现用户看到的现象）
 *     D 挪走、给兜底（=新引擎）  → 迪莫课题回来，且**与对照逐字节一致**
 *   D 的最后一条是硬证据：兜底路径的产出与「快照本来就有」完全等价。
 */
const fs = require('fs');
const { JSDOM } = require('jsdom');
const WEBFILES = require('./load-web');
const { ROOT, WEB, pcap } = require('./paths');

const PCAP = pcap('sample.pcap');

let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  FAIL ' + m + (extra !== undefined ? '   → ' + extra : '')); }
};

const buf = new Uint8Array(fs.readFileSync(PCAP));

function boot(mutate) {
  const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = d.window;
  w.console.log = () => {}; w.console.warn = () => {};
  WEBFILES.loadInto(w, 'shim,engine,data,patch');
  if (mutate) mutate(w.Roco);
  const out = w.Roco.capture.parsePcapBuffer(new Uint8Array(buf), null);
  return { R: w.Roco, data: JSON.parse(out.exportJson) };
}

const hasDimo = (topics) => Object.keys(topics || {}).some((k) => /^迪莫:/.test(k));

// ============================================================
console.log('=== A. 补充表本身（data-patch 挂上的）===');
{
  const { R } = boot();
  const extra = R.TopicHandbooks.topicHandbooksByIdExtra || {};
  const keys = Object.keys(extra).map(Number).sort((a, b) => a - b);
  ok(keys.length === 26, '补充表 26 条（任务表 468 − 快照 442）', String(keys.length));
  ok(keys[0] === 443 && keys[keys.length - 1] === 468, '序号范围正好是 443~468', keys[0] + '~' + keys[keys.length - 1]);
  ok(!keys.some((k) => k <= 442), '不含 442 以内的序号 —— 绝不覆盖既有快照');
  ok(extra['453'] && extra['453'].archiveKey === '智辉章脑', '453 → 智辉章脑', JSON.stringify(extra['453']));
  ok(extra['463'] && extra['463'].archiveKey === '星星眼', '463 → 星星眼', JSON.stringify(extra['463']));
  ok(keys.every((k) => extra[k].topics === undefined), '只挂名字，不挂 topics —— 不编造「每题要多少个」');
}

// ============================================================
console.log('\n=== B. 对照：快照完整时（迪莫序号 1 在快照里）===');
const base = boot();
const ctrlTopics = base.data.topics || {};
const ctrlList = base.data.topicList || {};
ok(hasDimo(ctrlTopics), 'topics 里有迪莫的完成记录', Object.keys(ctrlTopics).filter((k) => /^迪莫/.test(k)).length + ' 条');
ok(!!ctrlList['迪莫'], 'topicList 里有迪莫的清单', ctrlList['迪莫'] ? ctrlList['迪莫'].length + ' 题' : '(无)');

// ============================================================
console.log('\n=== C. 模拟「快照不认识这个序号」——就是新精灵现在的处境 ===');
{
  const dropped = boot((R) => { delete R.TopicHandbooks.topicHandbooksById['1']; });
  ok(!hasDimo(dropped.data.topics), '迪莫从 topics 里整个消失（复现了用户看到的现象）');
  ok(!(dropped.data.topicList || {})['迪莫'], '迪莫也从 topicList 里消失 —— 数据被引擎扔掉了');
}

// ============================================================
console.log('\n=== D. 同一处境下，补充表兜住（新引擎的行为）===');
{
  const fixed = boot((R) => {
    delete R.TopicHandbooks.topicHandbooksById['1'];
    R.TopicHandbooks.topicHandbooksByIdExtra['1'] = { archiveKey: '迪莫' };
  });
  ok(hasDimo(fixed.data.topics), '迪莫的课题回来了 ✓',
    Object.keys(fixed.data.topics).filter((k) => /^迪莫/.test(k)).length + ' 条');
  ok(!!(fixed.data.topicList || {})['迪莫'], 'topicList 里也有了迪莫');
  // 最硬的一条：兜底路径的产出必须与「快照本来就有」逐字节一致
  ok(JSON.stringify(fixed.data.topics) === JSON.stringify(ctrlTopics),
    'topics 与对照逐字节一致（兜底链路完全等价）');
  // topicList 唯一的差别是 need：兜底没有「题目要求数量表」→ null；快照里有 → 真实值。
  // 把 need 抹平后必须逐字节一致（id / progress / done 一个不差）。
  const stripNeed = (list) => JSON.stringify(
    Object.keys(list).sort().reduce((o, k) => {
      o[k] = list[k].map((t) => ({ id: t.id, progress: t.progress, done: t.done }));
      return o;
    }, {})
  );
  ok(stripNeed(fixed.data.topicList) === stripNeed(ctrlList),
    'topicList 除 need 外逐字节一致（id / progress / done 全等）');
  // 补的条目没有 topics → need 应为 null（只信服务器完成标记）
  const dimo = (fixed.data.topicList || {})['迪莫'] || [];
  ok(dimo.every((t) => t.need === null), '兜底精灵的 need 全为 null（不编造要求数量）',
    JSON.stringify(dimo.slice(0, 3)));
  ok(dimo.some((t) => t.done === true), '完成状态仍能正确读出（来自服务器的字段 6）',
    dimo.filter((t) => t.done).length + ' 题完成');
}

// ============================================================
console.log('\n=== E. 补充表不污染既有数据 ===');
{
  const { R } = boot();
  const byId = R.TopicHandbooks.topicHandbooksById;
  ok(Object.keys(byId).length === 442, '快照本身仍是 442 条（没被追加进去）', String(Object.keys(byId).length));
  ok(byId['11'] && byId['11'].archiveKey === '鸭吉吉_蓬松的样子',
    '442 以内的命名未被改动（快照用形态名）', byId['11'] && byId['11'].archiveKey);
}

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail ? '✘' : '✔'));
process.exit(fail ? 1 : 0);
