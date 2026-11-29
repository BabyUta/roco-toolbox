/**
 * 新抓包（capture-20260912-073955.pcap）的课题渲染校验。
 *
 * 这份抓包第一次带上了「服务器下发的完整课题清单」（engine 的 topicList），
 * 也是第一次真的出现题号 11。要验证的几件事：
 *   1. 清单以服务器为准 —— 题号 10 之类内置图鉴表缺的题要能显示出来
 *   2. 月亮砣的题号 11 只显示 1 行（服务器只下发了 1 条），且状态是「未完成」
 *   3. 其它精灵**不能**凭空出现题号 11（上一版给 189 只都造了，是 bug）
 *   4. 老存档（无 topicList）行为不变
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB, fixture } = require('./paths');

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

function open(rawPath, cb) {
  const raw = fs.readFileSync(rawPath, 'utf8');
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { const m = String(e.message); if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0) errs.push(m.slice(0, 160)); });
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', raw); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => cb(dom.window), 1400));
}
function findHead(win, name) {
  // 卡片名现在统一用「玩家拥有的名字」（基础名，如「鸭吉吉」），而测试里习惯写
  // 形态名（「鸭吉吉_蓬松的样子」）—— 两者是同一个课题序号，这里回退一层。
  const heads = [...win.document.querySelectorAll('.topic-card-head')];
  const byName = (n) => heads.find(x => x.querySelector('.box-name').textContent === n);
  return byName(name) || byName(String(name).split('_')[0]) || null;
}
function expandCard(win, name) {
  const h = findHead(win, name);
  if (h) click(win, h);
  return h;
}
function rowsOf(win, name) {
  const cards = [...win.document.querySelectorAll('.topic-card')];
  const _h2 = findHead(win, name);
  const card = _h2 && _h2.closest('.topic-card');
  if (!card) return [];
  return [...card.querySelectorAll('.topic-item')].map(el => ({
    idx: el.querySelector('.topic-idx').textContent,
    desc: el.querySelector('.topic-desc').textContent,
    remark: el.querySelector('.topic-desc').getAttribute('title') || '',
    done: el.classList.contains('done'),
    isSkill: el.classList.contains('topic-item-skill'),
    attr: el.querySelector('.topic-attr') ? el.querySelector('.topic-attr').textContent : '',
    reward: el.querySelector('.topic-rewards') ? el.querySelector('.topic-rewards').textContent : ''
  }));
}
const cardOf = (win, name) => [...win.document.querySelectorAll('.topic-card')]
  .find(c => c.querySelector('.topic-card-head .box-name').textContent === name ||
           c.querySelector('.topic-card-head .box-name').textContent === String(name).split('_')[0]);
const countOf = (win, name) => {
  const c = cardOf(win, name);
  return c ? c.querySelector('.box-count').textContent.trim() : '';
};

srv.listen(0, '127.0.0.1', () => {
  global.base = 'http://127.0.0.1:' + srv.address().port + '/';
  console.log('=== A. 新抓包：服务器清单生效 ===');
  open(fixture('sample-new.json'), win => {
    const d = win.document;
    click(win, d.querySelector('[data-action="switch-tab"][data-tab="topics"]'));
    const groups = [...d.querySelectorAll('.topic-card')];
    console.log('   课题卡片数:', groups.length);
    ok(groups.length > 0, '课题列表渲染出来了', String(groups.length));
    ok(!d.querySelector('.topic-note'), '不再出现「这份存档没有第 11 题记录」的说明条');

    console.log('\n=== B. 月亮砣：技能题是 7/8/9（不是 11） ===');
    ok(!!expandCard(win, '月亮砣_上弦的样子'), '找到月亮砣的卡片');
    const mo = rowsOf(win, '月亮砣_上弦的样子');
    const ids = mo.map(x => x.idx);
    console.log('   全部行:', ids.join(','));
    ok(ids.length === 11, '共 11 行（服务器下发 1~11）', String(ids.length));
    ok(ids.join(',') === '1,2,3,4,5,6,7,8,9,10,11', '按题号排序', ids.join(','));
    ok(ids.indexOf('10') >= 0, '含第 10 题（内置图鉴表缺这道，靠服务器清单补上）');
    // 技能题 = 任务表里 category 为「技能」的题
    const sk = mo.filter(x => x.isSkill);
    console.log('   技能题:', JSON.stringify(sk.map(x => x.idx + ' ' + x.desc + (x.done ? ' [已完成]' : ' [未完成]'))));
    ok(sk.length === 3, '识别出 3 道技能题', sk.map(x => x.idx).join(','));
    ok(sk.map(x => x.idx).join(',') === '7,8,9', '技能题是题号 7/8/9', sk.map(x => x.idx).join(','));
    ok(!!sk[0] && sk[0].desc === '使用1次【鞭打】', '第 7 题文案来自任务表', sk[0] && sk[0].desc);
    ok(!!sk[1] && sk[1].desc === '使用1次【毒沼】', '第 8 题文案', sk[1] && sk[1].desc);
    ok(!!sk[2] && sk[2].desc === '使用1次【压扁】', '第 9 题文案', sk[2] && sk[2].desc);
    ok(sk.every(x => !x.done), '三道技能题都未完成（与抓包一致）');
    ok(!!sk[0] && sk[0].attr === '萌', '技能属性来自技能表（鞭打=萌）', sk[0] && sk[0].attr);
    ok(!!sk[1] && sk[1].attr === '毒', '毒沼=毒', sk[1] && sk[1].attr);
    ok(!!sk[0] && /技能石·萌/.test(sk[0].reward), '奖励带属性', sk[0] && sk[0].reward);
    // 题号 10/11 在 v112 任务表里没有（当时游戏还没加），
    // v114 已经补上：第 10 题＝首领、第 11 题＝异色。所以不再退化成「课题 N」。
    const un = mo.filter(x => x.desc.indexOf('课题 ') === 0).map(x => x.idx);
    ok(un.length === 0, '题号 10/11 已由 v114 任务表补上文案（不再显示「课题 N」）',
      un.length ? '仍缺 ' + un.join(',') : '无');
    const t10 = mo.find(x => x.idx === '10');
    const t11 = mo.find(x => x.idx === '11');
    ok(!!t10 && t10.desc === '使用进化之力，将精灵进化为首领', '第 10 题＝首领', t10 && t10.desc);
    ok(!!t11 && t11.desc === '捕捉1只异色突变的精灵', '第 11 题＝异色', t11 && t11.desc);
    const doneIds = mo.filter(x => x.done).map(x => x.idx);
    console.log('   已完成:', doneIds.join(','));
    ok(doneIds.join(',') === '1,2,3,4,5', '完成状态与抓包一致（1~5 完成）', doneIds.join(','));

    console.log('\n=== C. 其它精灵不能凭空出现题号 11 ===');
    const others = ['迪莫', '鸭吉吉_蓬松的样子', '冰钻布鲁斯'];
    others.forEach(n => {
      if (!cardOf(win, n)) { console.log('   (存档里没有 ' + n + ')'); return; }
      expandCard(win, n);
      const rows = rowsOf(win, n);
      const t11 = rows.filter(x => x.idx.indexOf('11') === 0);
      ok(t11.length === 0, n + ' 不显示题号 11（服务器没下发）', '行数 ' + t11.length);
      ok(rows.every(x => !x.unknown), n + ' 没有「未获取」的行');
    });

    console.log('\n=== D. 进度统计没被污染 ===');
    const c = countOf(win, '月亮砣_上弦的样子');
    console.log('   月亮砣卡片计数:', JSON.stringify(c));
    ok(/^5\/11/.test(c), '月亮砣 5/11（11 道全部计入，不把未完成排除）', c);
    const total = d.querySelector('.box-count') && d.querySelector('.box-count').textContent;
    console.log('   页头总进度:', JSON.stringify(total));

    console.log('\n=== E. 老存档（无 topicList）：不再凭空造题 ===');
    open(fixture('sample.json'), win2 => {
      const d2 = win2.document;
      click(win2, d2.querySelector('[data-action="switch-tab"][data-tab="topics"]'));
      ok(!d2.querySelector('.topic-note'), '老存档不再显示技能说明条');
      expandCard(win2, '迪莫');
      const dm = rowsOf(win2, '迪莫').filter(x => x.idx.indexOf('11') === 0);
      ok(dm.length === 0, '老存档不显示题号 11 —— 图鉴表已不被补写，不会凭空造题', String(dm.length));
      ok(!!cardOf(win2, '迪莫'), '迪莫的卡片仍在（其它题不受影响）');
      console.log('\n页面脚本错误:', errs.length ? errs.join(' | ') : '无');
      console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? 'OK' : '✘'));
      srv.close(); process.exit(fail === 0 ? 0 : 1);
    });
  });
});
