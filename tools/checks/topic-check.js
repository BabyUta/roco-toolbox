/**
 * 课题 tab 回归校验：筛选规则（按**任务类别**，不是题号）
 *   搜索框  —— 只搜精灵名，完全不搜题目
 *   选类别  —— 精灵命中该类别任意一道任务即保留（OR）
 *   选类别 + 仅显示未完成 —— 只留「选中的类别里还有没做完的」
 *   只勾仅显示未完成 —— 只留还没全部完成的
 * （筛选规则面板现在默认收起，脚本里会先点开。）
 *
 * ⚠ 题号因精灵而异（迪莫技能题 5/6、月亮砣 7/8/9），所以条件一律用类别名。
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
  const click = el => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  const cards = () => qa('.topic-card');
  const cardNames = () => qa('.topic-card-head .box-name').map(e => e.textContent);

  // 每次 paintTab 都会重建节点，所以一律按选择器重新查
  const ensureFilterOpen = () => { if (!q('.topic-filter-body')) click(q('[data-action="toggle-topic-filter"]')); };
  const chipOf = cat => qa('[data-action="toggle-topic-cat"]').find(c => c.getAttribute('data-val') === String(cat));
  const chipPets = cat => { const c = chipOf(cat); return c ? Number(c.querySelector('.chip-count').textContent) : -1; };
  const resetFilters = () => { const r = q('[data-action="reset-topic-filter"]'); if (r) click(r); };
  const setSearch = v => {
    const el = q('[data-input="topicSearch"]');
    el.value = v;
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
  };

  click(q('[data-action="switch-tab"][data-tab="topics"]'));
  ensureFilterOpen();

  const total = cards().length;
  console.log('精灵卡片 = ' + total + '，题目行 = ' + qa('.topic-item').length);
  ok(total > 0, '渲染出精灵卡片', String(total));

  console.log('=== 1. 搜索框只搜精灵 ===');
  setSearch('亲密度');
  ok(cards().length === 0, '搜题目关键词「亲密度」-> 0 张（不搜题目）', String(cards().length));
  setSearch('捕捉1只精灵');
  ok(cards().length === 0, '搜题目原文「捕捉1只精灵」-> 0 张', String(cards().length));
  setSearch('阿米');
  const hit = cardNames();
  console.log('   搜「阿米」-> ' + hit.length + ' 张：' + hit.join('、'));
  ok(hit.length > 0 && hit.every(n => n.indexOf('阿米') >= 0), '搜精灵名能命中且结果都含关键词');
  setSearch('');
  ok(cards().length === total, '清空搜索后恢复全部');

  console.log('=== 2. 按「类别」筛选（不再是题号）===');
  resetFilters();
  click(chipOf('亲密度'));
  const withIntimacy = cards().length;
  console.log('   只选「亲密度」-> ' + withIntimacy + ' 张：' + cardNames().join('、'));
  // 全服只有迪莫有「亲密度」任务 —— 这是个精确锚点，能证明筛的是类别而不是碰巧
  ok(withIntimacy === 1 && cardNames()[0] === '迪莫',
    '「亲密度」只有迪莫有 -> 恰好 1 张', withIntimacy + ' 张 ' + cardNames().join(','));

  click(chipOf('技能'));
  const twoCats = cards().length;
  console.log('   再加「技能」-> ' + twoCats + ' 张');
  ok(twoCats >= withIntimacy, '多选是 OR：结果不会变少', withIntimacy + ' -> ' + twoCats);

  console.log('=== 3. 类别 + 仅显示未完成 ===');
  resetFilters();
  click(chipOf('炫彩'));
  const beforeUndone = cards().length;
  click(q('[data-action="toggle-topic-undone"]'));
  const afterUndone = cards().length;
  console.log('   只选「炫彩」：' + beforeUndone + ' -> 再勾仅未完成：' + afterUndone + ' 张');
  ok(afterUndone <= beforeUndone, '加「仅显示未完成」不会让结果变多', beforeUndone + ' -> ' + afterUndone);
  ok(qa('.topic-item').length === 0, '卡片仍是收起的（勾筛选不该自动展开）');

  console.log('=== 4. 「捕捉」+ 仅未完成 = 少数几张（语义变化的必然结果）===');
  resetFilters();
  click(chipOf('捕捉'));
  const onlyCap = cards().length;
  click(q('[data-action="toggle-topic-undone"]'));
  const onlyCapUndone = cards().length;
  console.log('   「捕捉」：' + onlyCap + ' / ' + total + ' 张 -> +仅未完成：' + onlyCapUndone + ' 张');
  ok(onlyCap === chipPets('捕捉'), '单类别结果数 == chip 上的数字', onlyCap + ' vs ' + chipPets('捕捉'));
  // ⚠ 这里原来是「=== 0」，现在不是了：
  //   列表已经包含「存档里拥有、但一题都没做过」的精灵（星星眼、智辉章脑 等），
  //   它们的「捕捉」题确实没完成 —— 被筛出来是**正确**的，不是 bug。
  //   判据改成「只筛出少数几张」（占比很小，全是未开始的）。
  // 「捕捉」这一项全服都做完了，所以叠加「仅未完成」后剩得极少。
  // ⚠ 具体张数会随「哪些精灵有课题数据」变化（曾经是 0 张，加入未开始精灵后是 9 张，
  //   卡片名归一化把重复的未开始卡合并后又回到 0）—— 所以只断言「极少」，不写死数字。
  ok(onlyCapUndone < total * 0.05,
    '「捕捉 + 仅未完成」只剩极少数（捕捉题人人做完了）',
    onlyCapUndone + ' 张 / 共 ' + total + ' 只');
  ok(onlyCapUndone === 0
      ? /没有符合条件的精灵/.test(d.body.textContent)   // 筛空了就该给提示
      : true,
    '筛选结果与提示一致（筛空时给出提示）');

  console.log('=== 5. 换个类别就有结果（证明不是筛不出东西）===');
  resetFilters();
  click(chipOf('技能'));
  const skillN = cards().length;
  click(q('[data-action="toggle-topic-undone"]'));
  const skillUndone = cards().length;
  console.log('   「技能」：' + skillN + ' -> +仅未完成：' + skillUndone + ' 张');
  ok(skillN === chipPets('技能'), '结果数与 chip 数字自洽', skillN + ' vs ' + chipPets('技能'));
  ok(skillUndone > 0 && skillUndone < skillN, '「技能没练完」的精灵筛得出来', skillN + ' -> ' + skillUndone);
  // 展开一张：留下的卡片必须真的含技能题
  const firstHead = q('.topic-card-head');
  const firstName = firstHead.querySelector('.box-name').textContent;
  click(firstHead);
  ok(!!q('.topic-item-skill'), '展开后确实有技能题（' + firstName + '）');

  console.log('=== 6. 只勾「仅显示未完成」===');
  resetFilters();
  const allCount = cards().length;
  click(q('[data-action="toggle-topic-undone"]'));
  const undoneOnly = cards().length;
  console.log('   全部 ' + allCount + ' 张 -> 仅未完成 ' + undoneOnly + ' 张');
  ok(undoneOnly <= allCount, '只会排除、不会增加', allCount + ' -> ' + undoneOnly);

  console.log('=== 7. 展开/收起仍然正常 ===');
  // 展开状态是持久的（前面的用例可能已经展开过），先把所有展开的卡片收起来
  let guard = 0;
  while (q('.topic-card.open') && guard++ < 60) click(q('.topic-card.open .topic-card-head'));
  ok(qa('.topic-item').length === 0, '起点：全部收起');
  click(q('.topic-card-head'));
  ok(qa('.topic-item').length > 0, '展开出现题目行');
  click(q('.topic-card-head'));
  ok(qa('.topic-item').length === 0, '再点收起');

  console.log('\n页面脚本错误: ' + (errs.length ? errs.join(' | ') : '无'));
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? 'OK' : 'X'));
  srv.close(); process.exit(fail === 0 ? 0 : 1);
}
