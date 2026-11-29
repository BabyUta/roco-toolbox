/**
 * 技能课题（任务表里 category = 「技能」的题）的识别与渲染校验。
 *
 * ⚠ 核心认知（2026-09-12 修正）：题号不是全局统一的，「技能」只是任务表里的**类别** ——
 *   迪莫是 5/6、鸭吉吉是 8/9/10、月亮砣是 7/8/9、水泡壳是 7/8/9。
 *   所以绝不能假设「题号 11 = 使用N次技能」，也不能用一张按题号写死的文案表。
 *   文案 / 类别来自 js/topic-tasks.js（v112 的 fruitTaskLink.js 提取）。
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB, fixture } = require('./paths');

const SAMPLE = fixture('sample-new.json');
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

let base = '';
function open(cb) {
  const raw = fs.readFileSync(SAMPLE, 'utf8');
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { const m = String(e.message); if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0) errs.push(m.slice(0, 160)); });
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', raw); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => cb(dom.window), 1500));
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
function rows(win, name) {
  const _h = findHead(win, name);
  const card = _h && _h.closest('.topic-card');
  if (!card) return [];
  return [...card.querySelectorAll('.topic-item')].map(el => ({
    idx: el.querySelector('.topic-idx').textContent,
    desc: el.querySelector('.topic-desc').textContent,
    remark: el.querySelector('.topic-desc').getAttribute('title') || '',
    done: el.classList.contains('done'),
    isSkill: el.classList.contains('topic-item-skill'),
    attr: el.querySelector('.topic-attr') ? el.querySelector('.topic-attr').textContent : '',
    reward: el.querySelector('.topic-rewards') ? el.querySelector('.topic-rewards').textContent : '',
    rewardTitle: el.querySelector('.topic-rewards') ? (el.querySelector('.topic-rewards').getAttribute('title') || '') : ''
  }));
}

srv.listen(0, '127.0.0.1', () => {
  base = 'http://127.0.0.1:' + srv.address().port + '/';
  open(win => {
    const d = win.document;
    click(win, d.querySelector('[data-action="switch-tab"][data-tab="topics"]'));

    console.log('=== A. 迪莫：技能题是 5/6（闪光 / 光刃）===');
    ok(!!expandCard(win, '迪莫'), '找到迪莫的卡片');
    let r = rows(win, '迪莫');
    console.log('   全部行:');
    r.forEach(x => console.log('     %s %s %s%s', String(x.idx).padStart(2), x.done ? '✓' : '·', x.desc, x.isSkill ? '  [技能]' : ''));
    const sk = r.filter(x => x.isSkill);
    ok(sk.length === 2, '迪莫有 2 道技能题', sk.map(x => x.idx).join(','));
    ok(sk.map(x => x.idx).join(',') === '5,6', '技能题是题号 5/6（不是 11）', sk.map(x => x.idx).join(','));
    ok(!!sk[0] && sk[0].desc === '使用1次【闪光】', '第 5 题 = 使用1次【闪光】', sk[0] && sk[0].desc);
    ok(!!sk[1] && sk[1].desc === '使用1次【光刃】', '第 6 题 = 使用1次【光刃】', sk[1] && sk[1].desc);
    ok(sk.every(x => x.done), '两道都已完成（与抓包一致）');
    ok(!!sk[0] && sk[0].attr === '光', '技能属性用精灵主属性兜底（迪莫=光）', sk[0] && sk[0].attr);
    ok(!!sk[0] && /技能石·光/.test(sk[0].reward) && /技能书·光/.test(sk[0].reward), '奖励：技能石·光 / 技能书·光', sk[0] && sk[0].reward);
    ok(!!sk[0] && /点数×10/.test(sk[0].reward), '技能类奖励还含点数 ×10', sk[0] && sk[0].reward);
    ok(!!sk[0] && /技能石·光 ×1/.test(sk[0].rewardTitle), '悬停显示完整奖励', sk[0] && sk[0].rewardTitle);
    ok(r.filter(x => x.idx === '3' && !x.isSkill).length === 1, '第 3 题（亲密度）不是技能题');
    ok(!!r.find(x => x.idx === '3' && x.desc === '使迪莫的亲密度等级达到5级'), '第 3 题文案来自任务表', (r.find(x => x.idx === '3') || {}).desc);
    ok(!!r.find(x => x.idx === '7' && x.desc.indexOf('进化之力') >= 0), '第 7 题 = 使用进化之力（首领）');

    console.log('\n=== B. 鸭吉吉：技能题是 8/9/10 ===');
    ok(!!expandCard(win, '鸭吉吉_蓬松的样子'), '找到鸭吉吉的卡片');
    r = rows(win, '鸭吉吉_蓬松的样子');
    const y = r.filter(x => x.isSkill);
    console.log('   技能题:', JSON.stringify(y.map(x => x.idx + ' ' + x.desc)));
    ok(y.map(x => x.idx).join(',') === '8,9,10', '技能题是 8/9/10', y.map(x => x.idx).join(','));
    ok(!!y[0] && y[0].desc === '使用1次【防御】', '第 8 题 = 使用1次【防御】', y[0] && y[0].desc);
    ok(!!y[2] && y[2].desc === '使用1次【伺机而动】', '第 10 题 = 使用1次【伺机而动】', y[2] && y[2].desc);
    ok(y.every(x => x.attr === '普通'), '属性兜底为精灵主属性（普通）', y.map(x => x.attr).join(','));
    ok(!!r.find(x => x.idx === '5' && x.desc.indexOf('确认') >= 0), '第 5 题 = 形态（确认N种）');
    ok(!!r.find(x => x.idx === '6' && !x.done), '第 6 题（首领）未完成 —— 与抓包一致');

    console.log('\n=== C. 月亮砣：技能题是 7/8/9，且属性各不相同 ===');
    ok(!!expandCard(win, '月亮砣_上弦的样子'), '找到月亮砣的卡片');
    r = rows(win, '月亮砣_上弦的样子');
    const m = r.filter(x => x.isSkill);
    console.log('   技能题:', JSON.stringify(m.map(x => x.idx + ' ' + x.desc + ' [' + x.attr + ']')));
    ok(m.map(x => x.idx).join(',') === '7,8,9', '技能题是 7/8/9', m.map(x => x.idx).join(','));
    ok(m.map(x => x.attr).join(',') === '萌,毒,普通', '技能自带属性优先（鞭打=萌 / 毒沼=毒 / 压扁=普通）', m.map(x => x.attr).join(','));
    ok(!!m[0] && /技能石·萌/.test(m[0].reward), '第 7 题奖励用技能自带属性', m[0] && m[0].reward);
    ok(m.every(x => !x.done), '三道都未完成');

    console.log('\n页面脚本错误:', errs.length ? errs.join(' | ') : '无');
    console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? 'OK' : '✘'));
    srv.close(); process.exit(fail === 0 ? 0 : 1);
  });
});
