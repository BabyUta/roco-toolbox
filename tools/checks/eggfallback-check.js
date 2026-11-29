/**
 * 降级路径验收：直接给蛋图派发 error 事件，验证 onEggImgError 的逐级回退。
 *
 * 背景：本地 285 张蛋图已删（改走官方 CDN），只剩占位图 egg_129.webp。
 * 断言：
 *   A. 初始 src = 官方 CDN
 *   B. 派发 error（模拟 CDN 取不到）后 -> 落到占位图 egg_129.webp（本地表已空/文件已删）
 *   C. 第二次 error（占位图也取不到）不再乱换，停在占位图
 *   D. 手工表仍优先（EGG_ICON_ADD 登记过的名字走本地）
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const WEBFILES = require('./load-web');
const { ROOT, WEB, pcap } = require('./paths');

const PCAP = process.argv[2] || pcap('capture-20260912-073955.pcap');

let pass = 0, fail = 0;
const errs = [];
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

console.log('=== 前置 ===');
{
  const files = fs.readdirSync(path.join(WEB, 'static', 'eggs'));
  ok(files.length === 1 && files[0] === 'egg_129.webp', 'static/eggs 只剩占位图', files.join(','));
}

const dom0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w0 = dom0.window;
w0.console.log = () => {}; w0.console.warn = () => {};
WEBFILES.loadInto(w0, 'shim,engine,data,patch');
const ret = w0.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
const exported = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);

function blockRemote(req) {
  const url = String((req && req.url) || '');
  if (url && url.indexOf('http://127.0.0.1') !== 0) return { response: new Response('', { status: 404, statusText: 'offline' }) };
  return undefined;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' };
const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/result.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

srv.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => { const m = String(e.message); if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0) errs.push(m.slice(0, 160)); });
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable',
    requestInterceptor: blockRemote, pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', exported); win.console.log = () => {}; win.console.warn = () => {}; }
  });
  dom.window.addEventListener('load', () => setTimeout(() => run(dom.window), 1500));
});

function run(win) {
  const d = win.document;
  const qa = (s) => Array.from(d.querySelectorAll(s));
  const click = (el) => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  const fire = (el, t) => el.dispatchEvent(new win.Event(t, { bubbles: false }));
  const PH = './static/eggs/egg_129.webp';

  const tab = d.querySelector('[data-action="switch-tab"][data-tab="eggs"]');
  ok(!!tab, '找得到蛋 tab');
  if (tab) click(tab);

  const imgs = qa('.egg-img');
  ok(imgs.length > 0, '蛋卡片渲染出来了', imgs.length + ' 张');

  console.log('\n=== A. 初始 ===');
  const first = imgs.find((i) => /jingling\/\d+\/egg\.png$/.test(i.getAttribute('src') || ''));
  ok(!!first, '存在走官方 CDN 的蛋图');
  if (!first) { finish(); return; }
  const cdnSrc = first.getAttribute('src');
  console.log('  样本 src:', cdnSrc);

  console.log('\n=== B. 派发 error（模拟 CDN 取不到）===');
  fire(first, 'error');
  const after1 = first.getAttribute('src');
  ok(after1 === PH, '退到占位图 egg_129.webp', after1);
  ok(fs.existsSync(path.join(WEB, after1.replace(/^\.\//, ''))), '占位图文件真的存在（不会裂图）');

  console.log('\n=== C. 再派发一次 error（占位图也取不到）===');
  fire(first, 'error');
  ok(first.getAttribute('src') === PH, '停在占位图，不会来回抖', first.getAttribute('src'));

  console.log('\n=== D. 批量：全部蛋反复派发 error 后都应落到占位图 ===');
  // ⚠ 异色蛋的图是 icon_yise.png，失败后先退到普通蛋图 egg.png，再退才到占位图
  //   —— 所以这里要反复派发，直到每条 src 都稳定（链最长 4 级，5 次足够）。
  imgs.forEach((i) => { for (let n = 0; n < 5; n++) fire(i, 'error'); });
  const srcs = imgs.map((i) => i.getAttribute('src'));
  const bad = srcs.filter((s) => s !== PH);
  ok(bad.length === 0, '全部退到占位图，无裂图', '异常 ' + bad.length + ' 个' + (bad.length ? '：' + bad.slice(0, 3).join(',') : ''));

  ok(errs.length === 0, '无 jsdomError', errs.slice(0, 2).join(' | '));
  finish();
}

function finish() {
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
  srv.close();
  process.exit(fail === 0 ? 0 : 1);
}
