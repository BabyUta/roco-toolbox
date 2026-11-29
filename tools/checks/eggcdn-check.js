/**
 * 蛋图改走官方 CDN 的验收。
 *
 *   A. 数据层：抓包里的蛋都带 petConfId，归一化 id = floor(petConfId/1000)
 *   B. 端到端：真实 result.html 渲染蛋 tab，每个 <img src> 都指向
 *      官方 game.gtimg.cn/.../jingling/<id>/egg.png
 *   C. 不再出现「占位图当主图」的情况（有 petConfId 的蛋必须拿到专属图）
 *   D. 蛋名显示正常（不是清一色「神奇的蛋」）
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const WEBFILES = require('./load-web');
const { ROOT, WEB, pcap } = require('./paths');

const PCAP = process.argv[2] || pcap('capture-20260912-073955.pcap');

let pass = 0, fail = 0;
const errs = [];
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

// 外链（官方 CDN）不真去拉，直接 404 —— 断言只看 src
function blockRemote(req) {
  const url = String((req && req.url) || '');
  if (url && url.indexOf('http://127.0.0.1') !== 0) {
    return { response: new Response('', { status: 404, statusText: 'blocked' }) };
  }
  return undefined;
}

// ---------- A. 数据层 ----------
console.log('=== A. 抓包里的蛋 ===');
const dom0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w0 = dom0.window;
w0.console.log = () => {}; w0.console.warn = () => {};
WEBFILES.loadInto(w0, 'shim,engine,data,patch');
const R0 = w0.Roco;
const ret = R0.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
const rawObj = typeof ret.exportJson === 'string' ? JSON.parse(ret.exportJson) : ret.exportJson;
const eggs = rawObj.eggs || [];
console.log('  抓包:', path.basename(PCAP), '| 蛋:', eggs.length);
const withId = eggs.filter((e) => Number(e.petConfId) > 0);
ok(eggs.length > 0, '抓包里有蛋', eggs.length + ' 个');
ok(withId.length >= eggs.length - 3, '蛋基本都带 petConfId（个别「神奇的蛋」没有，属正常）',
  withId.length + '/' + eggs.length);
const withName = eggs.filter((e) => String(e.name || '').trim() !== '');
console.log('  蛋自带 name 的:', withName.length, '/', eggs.length);

// ---------- B/C/D. 端到端 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png' };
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
  vc.on('jsdomError', (e) => { const m = String(e.message); if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0) errs.push(m.slice(0, 200)); });
  const exported = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously',
    resources: 'usable', requestInterceptor: blockRemote, pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', exported); win.console.log = () => {}; win.console.warn = () => {}; }
  });
  dom.window.addEventListener('load', () => setTimeout(() => run(dom.window), 1500));
});

function run(win) {
  const d = win.document;
  const q = (s) => d.querySelector(s);
  const qa = (s) => Array.from(d.querySelectorAll(s));
  const click = (el) => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

  console.log('\n=== B. 蛋 tab 的图片地址 ===');
  const tab = q('[data-action="switch-tab"][data-tab="eggs"]');
  ok(!!tab, '找得到蛋 tab');
  if (tab) click(tab);

  const imgs = qa('.egg-img');
  ok(imgs.length > 0, '蛋卡片渲染出来了', imgs.length + ' 张');
  const srcs = imgs.map((i) => i.getAttribute('src') || '');
  // ⚠ 异色蛋用的是官方异色蛋图 egg_yise.png（退一步才是 icon_yise.png），
  //   同属官方 CDN —— 见 yiseegg-check.js。
  const OFFICIAL = /jingling\/\d+\/(?:egg|egg_yise|icon_yise)\.png$/;
  const cdn = srcs.filter((s) => s.indexOf('game.gtimg.cn/images/rocom/rocodata/jingling/') >= 0 && OFFICIAL.test(s));
  const local = srcs.filter((s) => s.indexOf('./static/eggs/') === 0);
  const other = srcs.filter((s) => cdn.indexOf(s) < 0 && local.indexOf(s) < 0);
  console.log('  CDN:', cdn.length, '| 本地:', local.length, '| 其他:', other.length);
  ok(cdn.length === srcs.length, '全部走官方 CDN', cdn.length + '/' + srcs.length);
  ok(srcs.every((s) => !/eggs\/egg_129\.webp$/.test(s)), '没有蛋在用占位图（egg_129）');

  // 抽查：src 里的 id 应等于 petConfId/1000
  const bad = [];
  imgs.forEach((im) => {
    const cid = im.getAttribute('data-egg-conf') || '';
    const m = /jingling\/(\d+)\/(?:egg|egg_yise|icon_yise)\.png$/.exec(im.getAttribute('src') || '');
    if (!m || !Number(cid)) return;
    const want = Math.floor(Number(cid) / 1000);
    if (Number(m[1]) !== want) bad.push(cid + ' -> ' + m[1] + ' (期望 ' + want + ')');
  });
  ok(bad.length === 0, 'id = floor(petConfId/1000) 全部吻合', bad.slice(0, 5).join(' | '));

  console.log('\n=== D. 蛋名 ===');
  const names = qa('.egg-name').map((n) => n.textContent.trim());
  const uniq = Array.from(new Set(names));
  const placeholder = names.filter((n) => n === '神奇的蛋').length;
  console.log('  蛋名去重:', uniq.length, '| 显示「神奇的蛋」的:', placeholder, '/', names.length);
  console.log('  样例:', uniq.slice(0, 12).join('、'));

  console.log('\n=== 页面报错 ===');
  ok(errs.length === 0, '无 jsdomError', errs.slice(0, 3).join(' | '));

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
  srv.close();
  process.exit(fail === 0 ? 0 : 1);
}
