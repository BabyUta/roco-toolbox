/**
 * topic-done-check.js —— 新精灵的课题**完成状态**在真实页面上的表现。
 *
 * 场景（用户反馈）：「课题新加入的智辉章脑、星星眼等等，我有的任务完成了，
 *   但前端显示未完成」。
 *
 * 根因：engine.js 解析 topic.snapshot 时用 `y.topicHandbooksById[序号]` 查名字，
 *   查不到就 `return` **丢掉整条**。引擎快照只有 442 条（序号 1~442），而服务器
 *   下发的序号到 463 —— 智辉章脑(453)、星星眼(463) 的数据被整条扔掉。
 *
 * 本脚本用**同一份新抓包**，分别用修复前 / 修复后的引擎产出导入数据，
 * 各自渲染真实 result.html，对比卡片上的「完成数/总数」。
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const WEBFILES = require('./load-web');
const { WEB, fixture } = require('./paths');

let pass = 0, fail = 0;
const ok = (c, l, e) => {
  if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); }
  else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); }
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/result.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

function render(file, cb) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', () => {});
  // 传进来的可能是夹具名，也可能已是绝对路径 → 统一走 fixture() 解析
  const abs = /^[A-Za-z]:[\\/]/.test(file) ? file : fixture(file);
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: 'http://127.0.0.1:' + srv.address().port + '/result.html',
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', fs.readFileSync(abs, 'utf8')); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => {
    const w = dom.window, d = w.document;
    const tabs = Array.from(d.querySelectorAll('[data-action="switch-tab"]'));
    const t = tabs.find((x) => /topic/i.test(x.getAttribute('data-tab') || ''));
    if (t) t.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    setTimeout(() => cb(w), 1200);
  }, 1800));
}

/** 展开某只精灵的卡片，从 DOM 结构读统计（比在整段文本上跑正则可靠）*/
function cardStat(win, name) {
  const d = win.document;
  const head0 = d.querySelector('.topic-card-head[data-key="' + name + '"]');
  if (!head0) return null;
  head0.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  // ⚠ 展开会触发整块重渲染，旧引用失效，必须重新查
  const head = d.querySelector('.topic-card-head[data-key="' + name + '"]');
  if (!head) return null;
  const cnt = head.querySelector('.box-count');
  const card = head.closest('.topic-card');
  return {
    count: cnt ? cnt.textContent.trim() : '',
    doneItems: card ? card.querySelectorAll('.topic-item.done').length : -1,
    totalItems: card ? card.querySelectorAll('.topic-item').length : -1,
    tags: card ? Array.from(card.querySelectorAll('.topic-progress-tag')).map((e) => e.textContent) : [],
    text: card ? card.textContent.replace(/\s+/g, ' ') : ''
  };
}

const NAMES = { '智辉章脑': 453, '星星眼': 463 };

srv.listen(0, '127.0.0.1', () => {
  console.log('=== 渲染「修复前」的数据（旧引擎解析同一抓包）===');
  render('combined-old.json', (w1) => {
    const oldRes = {};
    Object.keys(NAMES).forEach((nm) => { oldRes[nm] = cardStat(w1, nm); });
    Object.keys(NAMES).forEach((nm) => {
      const r = oldRes[nm];
      console.log('  ' + nm + '：' + (r ? '卡片计数 ' + r.count + '，已完成条目 ' + r.doneItems + '/' + r.totalItems : '(找不到)'));
    });

    console.log('\n=== 渲染「修复后」的数据（新引擎解析同一抓包）===');
    render('combined-fixed.json', (w2) => {
      const newRes = {};
      Object.keys(NAMES).forEach((nm) => { newRes[nm] = cardStat(w2, nm); });
      Object.keys(NAMES).forEach((nm) => {
        const r = newRes[nm];
        console.log('  ' + nm + '：' + (r ? '卡片计数 ' + r.count + '，已完成条目 ' + r.doneItems + '/' + r.totalItems : '(找不到)'));
      });

      console.log('\n=== 断言 ===');
      Object.keys(NAMES).forEach((nm) => {
        const o = oldRes[nm], n = newRes[nm];
        ok(!!o && !!n, nm + ' 的卡片在两种数据下都能展开');
        if (!o || !n) return;
        ok(n.totalItems === 7, nm + ' 题目仍是 7 道（没多没少）', String(n.totalItems));
        ok(o.count === '0/7', nm + ' 修复前：0/7（复现了用户看到的现象）', o.count);
        ok(o.doneItems === 0, nm + ' 修复前：已完成条目数为 0', String(o.doneItems));
        ok(n.count === '2/7', nm + ' 修复后：2/7（两道已完成）', n.count);
        ok(n.doneItems === 2, nm + ' 修复后：DOM 里 .topic-item.done 恰好 2 个', String(n.doneItems));
        ok(n.tags.length === 0, nm + ' 修复后：没有多余的 `0/?` 进度标签', n.tags.join(' ') || '(无)');
      });
      const t = newRes['智辉章脑'] ? newRes['智辉章脑'].text : '';
      ok(/捕捉1只精灵/.test(t), '修复后任务文案是真实的（含「捕捉1只精灵」）', t.slice(0, 70));
      ok(!/课题 \d/.test(t), '没有「课题 N」占位文案');

      srv.close();
      console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail ? '✘' : '✔'));
      process.exit(fail ? 1 : 0);
    });
  });
});
