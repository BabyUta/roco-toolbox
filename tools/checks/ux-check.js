/**
 * 校验本轮 6 项改动：
 *   1. 筛选规则里补上第 11 题「使用N次技能」
 *   2. 搜索框在筛选规则上面、且是两张独立的卡
 *   3. 筛选规则默认收起，标题行有 ▶ 箭头提示
 *   4. 课题卡片默认收起，箭头 ▶/▼
 *   5. 滚动位置不丢（交互后 .main-scroll 还是同一个元素）
 *   6. 安卓 tab 栏改成网格，7 个 tab 一次性展现（不横向滚动）
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB, fixture } = require('./paths');

const raw = fs.readFileSync(fixture('sample.json'), 'utf8');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/result.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

let pass = 0, fail = 0;
const errs = [];
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  -> ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  -> ' + e : '')); } };
const click = (win, el) => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

srv.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { const m = String(e.message); if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0) errs.push(m.slice(0, 160)); });
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', raw); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => run(dom.window), 1200));
});

function run(win) {
  const d = win.document;
  const q = s => d.querySelector(s);
  const qa = s => [...d.querySelectorAll(s)];
  const scroller = () => q('.main-scroll');

  console.log('=== 5. 滚动容器：交互后不能被销毁（「跳回顶端」的根因）===');
  const s0 = scroller();
  ok(!!s0, '存在滚动容器 .main-scroll');
  ok(!!q('#tab-host'), '列表区独立成 #tab-host');
  ok(!!q('#modal-host'), '弹窗层独立成 #modal-host');
  ok(win.getComputedStyle(q('#modal-host')).display === 'none', '#modal-host 为空时不占位（#app 是 flex+gap）');

  console.log('--- 切 tab：故意整页重建并回到顶端 ---');
  click(win, q('[data-action="switch-tab"][data-tab="topics"]'));
  const sTab = scroller();
  ok(sTab !== s0, '切 tab 会重建滚动容器（因此回到顶端，符合预期）');

  console.log('=== 2. 搜索框在筛选规则上面，两张独立的卡 ===');
  const searchCard = q('[data-input="topicSearch"]').closest('.simple-card');
  const filterCard = q('[data-action="toggle-topic-filter"]').closest('.simple-card');
  ok(!!searchCard && !!filterCard && searchCard !== filterCard, '搜索与筛选规则是两张卡');
  ok((searchCard.compareDocumentPosition(filterCard) & 4) !== 0, '搜索框在筛选规则上面');

  console.log('=== 3. 筛选规则默认收起 + 箭头提示 ===');
  ok(!!q('[data-action="toggle-topic-filter"]'), '筛选规则标题行整行可点');
  ok(q('.topic-filter-head .topic-caret').textContent === '\u25B6', '默认收起时是 ▶', q('.topic-filter-head .topic-caret').textContent);
  ok(!q('.topic-filter-body'), '收起时不渲染筛选内容');
  ok(q('.topic-filter-summary').textContent.trim() === '未启用', '收起时摘要显示「未启用」', q('.topic-filter-summary').textContent.trim());

  let scBefore = scroller();
  click(win, q('[data-action="toggle-topic-filter"]'));
  ok(!!q('.topic-filter-body'), '点标题行可展开');
  ok(q('.topic-filter-head .topic-caret').textContent === '\u25BC', '展开后箭头变 ▼', q('.topic-filter-head .topic-caret').textContent);

  console.log('=== 1. 筛选条件是「任务类别」而不是题号 ===');
  const chips = qa('[data-action="toggle-topic-cat"]');
  const labels = chips.map(c => c.textContent.replace(/\d+$/, '').trim());
  console.log('   ' + chips.length + ' 个：' + labels.join(' / '));
  ok(chips.length === 11, '铺出 11 个类别', String(chips.length));
  ok(labels.indexOf('技能') >= 0, '含「技能」这一类');
  ok(chips.some(c => c.getAttribute('data-val') === '技能'), '技能类的 data-val="技能"');
  // ⚠ 题号因精灵而异（迪莫技能题 5/6、月亮砣 7/8/9），所以条件值**不能**是数字题号
  ok(!chips.some(c => /^\d+$/.test(c.getAttribute('data-val'))), '没有任何条件是数字题号');
  ok(chips.every(c => /^\d+$/.test(c.querySelector('.chip-count').textContent)),
    '每个 chip 带「涉及精灵数」', chips.map(c => c.querySelector('.chip-count').textContent).join(','));

  console.log('=== 4. 课题卡片默认收起 + 箭头 ===');
  ok(qa('.topic-item').length === 0, '题目行默认 0（全部收起）');
  const heads = qa('.topic-card-head');
  ok(heads.length > 0 && heads.every(h => h.querySelector('.topic-caret').textContent === '\u25B6'), '每张卡的头都是 ▶');
  click(win, heads[0]);
  ok(qa('.topic-item').length > 0, '点开展开题目');
  ok(q('.topic-card.open .topic-caret').textContent === '\u25BC', '展开后变 ▼');

  console.log('=== 5b. 连续交互后滚动容器始终是同一个 ===');
  ok(scroller() === scBefore, '展开课题卡片后 .main-scroll 未重建');

  // 注意：每次 paintTab 都会重建这些节点，所以要按 data-val 重新查，不能复用旧引用
  const chipOf = cat => qa('[data-action="toggle-topic-cat"]').find(c => c.getAttribute('data-val') === String(cat));

  const box = scroller();
  click(win, chipOf('亲密度'));
  ok(scroller() === box, '点课题条件后 .main-scroll 未重建');
  ok(chipOf('亲密度').classList.contains('active'), '「亲密度」已选中');
  ok(q('.topic-filter-head .topic-caret').textContent === '\u25BC', '筛选后筛选面板仍保持展开（状态没被重置）');
  ok(/已选 1 个类别/.test(q('.topic-filter-summary').textContent), '摘要实时反映已选类别', q('.topic-filter-summary').textContent.trim());

  const input = q('[data-input="topicSearch"]');
  input.value = '阿米';
  input.dispatchEvent(new win.Event('input', { bubbles: true }));
  ok(scroller() === box, '搜索输入后 .main-scroll 未重建');
  ok(d.activeElement && d.activeElement.getAttribute('data-input') === 'topicSearch', '输入后焦点仍在搜索框（可以继续打字）');
  ok(!!q('[data-action="reset-topic-search"]'), '搜索有内容时出现「清除」');
  click(win, q('[data-action="reset-topic-search"]'));
  ok(scroller() === box, '清除搜索后 .main-scroll 未重建');
  ok(q('[data-input="topicSearch"]').value === '', '清除后输入框为空');

  click(win, q('[data-action="toggle-topic-undone"]'));
  ok(scroller() === box, '勾「仅显示未完成」后 .main-scroll 未重建');
  ok(!!q('.topic-checkbox.checked'), '勾选态生效');
  click(win, q('[data-action="reset-topic-filter"]'));
  ok(scroller() === box, '重置筛选后 .main-scroll 未重建');
  ok(q('.topic-filter-summary').textContent.trim() === '未启用', '重置后摘要回到「未启用」');

  console.log('=== 5c. 精灵详情弹窗开合也不影响滚动容器 ===');
  click(win, q('[data-action="switch-tab"][data-tab="boxes"]'));
  const boxScroller = scroller();
  const slot = q('[data-action="open-pet"][data-gid]');
  ok(!!slot, '找到精灵格子');
  click(win, slot);
  ok(!!q('#modal-host .modal-overlay'), '精灵详情弹窗已打开');
  ok(scroller() === boxScroller, '开弹窗后 .main-scroll 未重建');
  click(win, q('[data-action="close-pet"]'));
  ok(!q('#modal-host .modal-overlay'), '弹窗已关闭');
  ok(scroller() === boxScroller, '关弹窗后 .main-scroll 未重建');
  ok(qa('.box-slot').length > 0, '关闭后列表还在（没被弹窗挤掉）');

  console.log('=== 5d. 色卡详情同理 ===');
  click(win, q('[data-action="switch-tab"][data-tab="handbooks"]'));
  const xcScroller = scroller();
  const card = q('[data-action="open-card"][data-uid]');
  ok(!!card, '找到色卡');
  click(win, card);
  ok(scroller() === xcScroller, '开色卡详情后 .main-scroll 未重建');
  click(win, q('[data-action="close-card"]'));
  ok(scroller() === xcScroller, '关色卡详情后 .main-scroll 未重建');

  // ⚠ 2026-09-28 加了第 8 个「草系徽章」tab，8 个正好填满 4 列 × 2 行。
  //   再加第 9 个就要重新看 4 列够不够（会变 3 行，需要确认视觉）。
  console.log('=== 6. 安卓 tab 栏：8 个一次性展现 ===');
  const css = fs.readFileSync(path.join(WEB, 'css/android-mobile.css'), 'utf8');
  const tabsRule = css.slice(css.indexOf('.tabs-bar {'), css.indexOf('.tab-item {'));
  ok(/display:\s*grid/.test(tabsRule), '安卓下 .tabs-bar 用 grid 多行铺开');
  ok(/grid-template-columns:\s*repeat\(4/.test(tabsRule), '4 列（8 个 → 4+4 两行）');
  ok(!/overflow-x:\s*auto/.test(tabsRule), '不再横向滚动');
  const bars = qa('.tabs-bar .tab-item');
  ok(bars.length === 8, '结果页 8 个 tab', String(bars.length));
  ok(bars.every(b => b.querySelector('.tab-label') && b.querySelector('.tab-count')), '每个 tab 拆成 名字 + 数量 两个元素（便于手机压窄）');
  console.log('   ' + bars.map(b => b.querySelector('.tab-label').textContent + ' ' + b.querySelector('.tab-count').textContent).join(' | '));

  console.log('\n页面脚本错误: ' + (errs.length ? errs.join(' | ') : '无'));
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? 'OK' : 'X'));
  srv.close(); process.exit(fail === 0 ? 0 : 1);
}
