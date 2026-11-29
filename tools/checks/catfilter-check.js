/**
 * 类别筛选的正确性验证。
 * 核心：筛选条件必须是「任务类别」，而不是题号 ——
 * 题号因精灵而异，按题号筛会选错题（这正是上一版错乱的原因）。
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB, fixture } = require('./paths');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };
const errs = [];

const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/result.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

srv.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const raw = fs.readFileSync(fixture('sample-new.json'), 'utf8');
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { const m = String(e.message); if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0) errs.push(m.slice(0, 200)); });
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', raw); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => run(dom.window), 1300));
});

function run(win) {
  const d = win.document;
  const q = s => d.querySelector(s);
  const qa = s => [].slice.call(d.querySelectorAll(s));
  const click = el => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  const catChips = () => qa('[data-action="toggle-topic-cat"]');
  const cards = () => qa('.topic-card');
  const cardNames = () => cards().map(c => c.querySelector('.box-name').textContent);

  click(q('[data-action="switch-tab"][data-tab="topics"]'));
  click(q('[data-action="toggle-topic-filter"]'));

  console.log('=== A. 面板铺的是「类别」，不是题号 ===');
  const chips = catChips();
  const labels = chips.map(c => c.textContent.replace(/\d+$/, '').trim());
  console.log('   ' + chips.length + ' 个：' + chips.map(c => c.textContent.trim()).join(' / '));
  ok(chips.length === 11, '铺出 11 个任务类别', String(chips.length));
  ok(JSON.stringify(labels) === JSON.stringify(['捕捉', '天分', '进化', '亲密度', '果实', '炫彩', '异色', '形态', '首领', '奖牌', '技能']),
    '类别名与顺序正确', labels.join(','));
  ok(!chips.some(c => /^\d+$/.test(c.getAttribute('data-val'))), '条件值不是数字题号（不再是题号筛选）');
  ok(chips.every(c => /^\d+$/.test(c.querySelector('.chip-count').textContent)), '每个 chip 带「涉及精灵数」',
    chips.map(c => c.querySelector('.chip-count').textContent).join(','));
  ok(chips.filter(c => c.classList.contains('chip-empty')).length === 0, '11 类在当前数据里都有实例（无弱化项）');

  console.log('\n=== B. 语义：按类别命中 ===');
  const total = cards().length;
  console.log('   未筛选时卡片数:', total);
  ok(total > 0, '列表默认有卡片');

  // 选「技能」→ 只留含技能任务的精灵
  // ⚠ paintTab() 会重建整块 DOM，每次都要重新查询，别用旧引用
  click(catChips().find(c => c.getAttribute('data-val') === '技能'));
  const afterSkill = cards().length;
  console.log('   选「技能」后:', afterSkill);
  ok(afterSkill > 0 && afterSkill < total, '选「技能」后卡片数变少但不为空', String(afterSkill));
  ok(catChips().find(c => c.getAttribute('data-val') === '技能').classList.contains('active'), 'chip 进入选中态');

  // 抽查：留下的卡片展开后确实含技能题（每条技能题都有 .topic-item-skill）
  let allHaveSkill = true, checked = 0;
  const names = cardNames().slice(0, 40);
  names.forEach(n => {
    const head = cards().find(c => c.querySelector('.box-name').textContent === n);
    if (!head) return;
    click(head.querySelector('.topic-card-head'));
    const card = cards().find(c => c.querySelector('.box-name').textContent === n);
    const has = [].slice.call(card.querySelectorAll('.topic-item')).some(el => el.classList.contains('topic-item-skill'));
    if (!has) { allHaveSkill = false; console.log('    ✗ ' + n + ' 没有技能行'); }
    checked++;
  });
  ok(allHaveSkill, '留下的每张卡都含技能题（抽查 ' + checked + ' 张）');

  console.log('\n=== C. 「仅显示未完成」叠加 ===');
  click(q('[data-action="toggle-topic-undone"]'));
  const undone = cards().length;
  console.log('   技能 + 仅未完成:', undone);
  ok(undone <= afterSkill, '叠加后不增反减', afterSkill + ' → ' + undone);
  ok(!!q('.topic-checkbox.checked'), '勾选态生效');

  // 再选一个类别 → OR，数量应增加
  const capChip = catChips().find(c => c.getAttribute('data-val') === '捕捉');
  click(capChip);
  const two = cards().length;
  console.log('   技能 + 捕捉 + 仅未完成:', two);
  ok(two >= undone, '多选是 OR（数量不减少）', undone + ' → ' + two);
  ok(/已选 2 个类别/.test(q('.topic-filter-summary').textContent), '摘要显示已选类别数', q('.topic-filter-summary').textContent.trim());

  console.log('\n=== D. 重置 ===');
  click(q('[data-action="reset-topic-filter"]'));
  ok(cards().length === total, '重置后恢复全部卡片', String(cards().length));
  ok(q('.topic-filter-summary').textContent.trim() === '未启用', '摘要回到「未启用」');
  ok(!q('.topic-checkbox.checked'), '仅未完成已取消');

  console.log('\n=== E. 检索仍在筛选之上、且只搜精灵名 ===');
  const searchCard = q('[data-input="topicSearch"]').closest('.simple-card');
  const filterCard = q('[data-action="toggle-topic-filter"]').closest('.simple-card');
  ok(searchCard !== filterCard, '检索与筛选是两张卡');
  ok(searchCard.compareDocumentPosition(filterCard) & 4, '检索在筛选上面');

  console.log('\n页面脚本错误: ' + (errs.length ? errs.join(' | ') : '无'));
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
  srv.close(); process.exit(fail === 0 ? 0 : 1);
}
