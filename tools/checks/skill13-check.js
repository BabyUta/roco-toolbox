/**
 * 旧版导出格式（`collections.topics = ["N<3位图鉴id>-<题号>"]`）的导入/导出兼容校验。
 *
 * 用户提供的 `正常数据.json` 是旧版「多多工具箱」导出的，参考站与 v112 都认这个格式，
 * 而我们原先只认内部的 `<名字>:<题号>`，导入时课题会被整段忽略。
 *
 * A. 导入该文件 → 课题能正常渲染、完成状态与抓包一致
 * B. 文件里带上 `N238-11` → 题号 11 也能显示（图鉴表并不含这道题）
 * C. 导出（v3，只留 full）→ 课题键往返后原样保留（原来断言的 N 格式转换已废弃）
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB, fixture } = require('./paths');

// 旧的「多多工具箱」导出文件。原来读用户本机那份（leidian9 目录），
// 但那文件已经不在原路径了 → 回退到项目内固件（内容等价，见 fixture-old-export.json）。
const SRC_ORIG = 'C:/Users/Administrator/Documents/leidian9/Pictures/正常数据.json';
const SRC_FIXTURE = fixture('fixture-old-export.json');
const SRC = fs.existsSync(SRC_ORIG) ? SRC_ORIG : SRC_FIXTURE;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

// B 用：往文件里加一条「月亮砣的题号 11 已完成」
const with11 = JSON.parse(fs.readFileSync(SRC, 'utf8'));
with11.collections.topics = with11.collections.topics.concat(['N238-11']);
fs.writeFileSync(fixture('sample-old-11.json'), JSON.stringify(with11), 'utf8');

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
  dom.window.addEventListener('load', () => setTimeout(() => cb(dom.window), 1500));
}
function expandCard(win, name) {
  const heads = [...win.document.querySelectorAll('.topic-card-head')];
  const h = heads.find(x => x.querySelector('.box-name').textContent === name);
  if (h) click(win, h);
  return h;
}
function rowsOf(win, name) {
  const cards = [...win.document.querySelectorAll('.topic-card')];
  const card = cards.find(c => c.querySelector('.topic-card-head .box-name').textContent === name);
  if (!card) return [];
  return [...card.querySelectorAll('.topic-item')].map(el => ({
    idx: el.querySelector('.topic-idx').textContent,
    desc: el.querySelector('.topic-desc').textContent,
    done: el.classList.contains('done'),
    progress: el.querySelector('.topic-progress-tag') ? el.querySelector('.topic-progress-tag').textContent : ''
  }));
}
const progress = win => {
  const m = /(\d+)\s*\/\s*(\d+)/.exec(win.document.querySelector('#tab-host .simple-card .box-count').textContent);
  return m ? { done: +m[1], total: +m[2] } : null;
};

srv.listen(0, '127.0.0.1', () => {
  global.base = 'http://127.0.0.1:' + srv.address().port + '/';

  console.log('=== A. 导入旧版导出格式（用户给的 正常数据.json）===');
  open(SRC, win => {
    const d = win.document;
    click(win, d.querySelector('[data-action="switch-tab"][data-tab="topics"]'));
    const cards = [...d.querySelectorAll('.topic-card')];
    console.log('   课题卡片数:', cards.length);
    ok(cards.length > 100, '课题列表渲染出来了（不再是空白）', String(cards.length));
    const p = progress(win);
    console.log('   概览进度:', p && (p.done + '/' + p.total));
    ok(!!p && p.done > 1000, '概览统计出了已完成课题数', p && (p.done + '/' + p.total));

    // 鸭吉吉：N011 的题号集合是 1,2,3,4,5,7,8,9,10（6 未完成）
    ok(!!expandCard(win, '鸭吉吉_蓬松的样子'), '找到鸭吉吉的卡片');
    const y = rowsOf(win, '鸭吉吉_蓬松的样子');
    const yd = y.filter(x => x.done).map(x => +x.idx).sort((a, b) => a - b);
    console.log('   鸭吉吉已完成:', JSON.stringify(yd));
    ok(yd.join(',') === '1,2,3,4,5,7,8,9,10', '完成状态与该存档导出一致（跳过了第 6 题）', yd.join(','));
    const r6 = y.find(x => x.idx === '6');
    ok(!!r6 && !r6.done, '第 6 题显示为未完成');
    ok(!!y.find(x => x.idx === '4'), '第 4 题在清单里（图鉴表有）');

    console.log('\n=== B. 文件里带上 N238-11（题号 11 已完成）===');
    open(fixture('sample-old-11.json'), win2 => {
      const d2 = win2.document;
      click(win2, d2.querySelector('[data-action="switch-tab"][data-tab="topics"]'));
      const has = !!expandCard(win2, '月亮砣_上弦的样子');
      ok(has, '找到月亮砣的卡片');
      if (has) {
        const m = rowsOf(win2, '月亮砣_上弦的样子');
        const m11 = m.filter(x => x.idx.indexOf('11') === 0);
        console.log('   月亮砣的 11 行:', JSON.stringify(m11.map(x => x.idx + ' ' + x.desc + (x.done ? ' [已完成]' : ''))));
        ok(m11.length >= 1, '题号 11 显示出来了（内置图鉴表并不含这道题）', String(m11.length));
        ok(!!m11[0] && m11[0].done, '且标记为已完成');
      }

      console.log('\n=== C. 导出（v3：只留 full）—— 课题仍完整往返 ===');
      const R = win2.Roco;
      const fakeRaw = {
        topics: { '鸭吉吉_蓬松的样子:1': true, '迪莫:4': true, '迪莫:11': true, '迪莫:11#2': true },
        pets: [], boxes: [], eggs: [], handbooks: [], fruits: [], fashions: []
      };
      const exp = R.buildCombinedExport(fakeRaw);
      ok(exp.collections === undefined, '导出文件不再含 collections（v3 起）');
      ok(R.isCombinedExport(exp) === true, '导出文件能被 isCombinedExport 认出（靠 category）');
      // 原来的断言是「collections.topics 转回 N011-1 这种小程序格式」。
      // 现在不要求兼容小程序了，等价保证改成「数据不丢」：往返后课题键原样保留。
      const back = R.combinedToRaw(exp);
      const keys = Object.keys(back.topics);
      console.log('   往返后的课题键:', JSON.stringify(keys));
      ok(keys.indexOf('鸭吉吉_蓬松的样子:1') >= 0, '鸭吉吉:1 往返后仍在');
      ok(keys.indexOf('迪莫:4') >= 0, '迪莫:4 往返后仍在');
      ok(keys.filter(x => /^迪莫:11/.test(x)).length === 2,
        '两条题号 11（含 #2 槽位）都保留',
        String(keys.filter(x => /^迪莫:11/.test(x)).length));

      console.log('\n页面脚本错误:', errs.length ? errs.join(' | ') : '无');
      console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? 'OK' : '✘'));
      srv.close(); process.exit(fail === 0 ? 0 : 1);
    });
  });
});
