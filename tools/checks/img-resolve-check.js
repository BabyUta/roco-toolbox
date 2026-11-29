/**
 * img-resolve-check.js —— 精灵头像最终解析结果的验收。
 *
 * 背景（这条是踩出来的结论，别再用 jsdom 验图片能不能下载）：
 *   jsdom **不会真的去下载图片** —— `naturalWidth` 恒为 0、`complete` 永远不完。
 *   用旧版跑这个检查只会得到假的「550 张全部没加载」，白折腾一轮。
 *   官方 CDN 本身是健康的，验真可达率必须交给真浏览器（本机用 Edge 无头，见 headless.js）。
 *
 * 所以本脚本分两段，各自只断言自己能断言的东西：
 *   A. 源码层面 —— 确认「一次失败就被永久钉死」的旧写法已经改成「冷却 + 到期重试」
 *   B. 渲染层面 —— jsdom 渲染结果页，只检查头像的 **src 形态**
 *      （走没走 CDN / 有没有 loading=lazy / 有没有归类不了的空 src），**不判断能否下载**
 *
 * 跑法：node img-resolve-check.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const WEBFILES = require('./load-web');
const { ROOT, WEB, pcap } = require('./paths');

let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

const SRC = fs.readFileSync(path.join(WEB, 'js/result-ui.js'), 'utf8');

// ------------------------------------------------------------ A. 源码层面
console.log('\n=== A. 源码层面：失败不再被永久钉死 ===');

ok(/IMG_RETRY_COOLDOWN_MS\s*=\s*\d+/.test(SRC), '定义了冷却时长常量 IMG_RETRY_COOLDOWN_MS',
  (SRC.match(/IMG_RETRY_COOLDOWN_MS\s*=\s*\d+/) || ['(无)'])[0]);
ok(/function\s+isImgCoolingDown/.test(SRC), '有「是否还在冷却」判定 isImgCoolingDown');
ok(/function\s+markImgFailed/.test(SRC), '有「记录失败时刻」写入 markImgFailed');
ok(/Date\.now\(\)\s*-\s*t\s*>=\s*IMG_RETRY_COOLDOWN_MS/.test(SRC),
  '冷却到期就放行（不再是一次失败永久拉黑）');
ok(/delete\s+state\.failedImgUrls\[url\]/.test(SRC), '冷却到期时删掉条目（可恢复）');
ok(!/failedImgUrls\[[^\]]+\]\s*=\s*true/.test(SRC), '没有「失败就写 true」的旧写法');
ok(/isPetShiny\s*\(/.test(SRC), '按形态决定先试哪张图（异色先试 icon_yise）');

// 抓包样本（拿真实 id 规模，顺便确认图上确实会拼出 CDN 链接）
const d0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
d0.window.console.log = () => {}; d0.window.console.warn = () => {};
WEBFILES.loadInto(d0.window, 'shim,engine,data,patch');
let PETS = [];
let RAW_JSON = '';
try {
  const ret = d0.window.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(pcap('sample-20260915.pcap'))), null);
  RAW_JSON = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
  PETS = JSON.parse(RAW_JSON).pets || [];
} catch (e) {
  console.log('  （抓包解析跳过：' + String(e.message).slice(0, 60) + '）');
}
console.log('  样本：' + PETS.length + ' 只精灵');
ok(PETS.length > 0, '抓包样本能解析出宠物（否则下面的渲染段没意义）', PETS.length + ' 只');

// ------------------------------------------------------------ B. 渲染层面
console.log('\n=== B. 渲染后头像的 src 形态（jsdom 不下图，只看属性） ===');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg' };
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
  const jsdomErr = [];
  vc.on('jsdomError', (e) => jsdomErr.push(String(e && e.message).slice(0, 80)));

  const payload = RAW_JSON;
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable',
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', payload); win.console.log = () => {}; win.console.warn = () => {}; },
  });
  const w = dom.window, d = w.document;
  const click = (el) => el && el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));

  w.addEventListener('load', () => setTimeout(() => {
    click(d.querySelector('[data-action="switch-tab"][data-tab="boxes"]'));
    setTimeout(() => {
      const imgs = Array.from(d.querySelectorAll('img.slot-pet-img, .box-slot img'));
      console.log('  盒子内头像元素: ' + imgs.length);

      // 全站图片（含色卡缩略图）单看一眼 lazy 覆盖情况
      const allImgs = Array.from(d.querySelectorAll('img'));
      const allLazy = allImgs.filter((im) => im.getAttribute('loading') === 'lazy').length;

      const srcOf = (im) => im.getAttribute('src') || '';
      const cdn = imgs.filter((im) => /game\.gtimg\.cn/.test(srcOf(im))).length;
      const local = imgs.filter((im) => /^\.?\/?(static|assets)\//.test(srcOf(im))).length;
      const lazy = imgs.filter((im) => im.getAttribute('loading') === 'lazy').length;
      const blank = imgs.filter((im) => !srcOf(im)).length;

      ok(imgs.length === 0 || blank === 0, '没有头像的 src 是空的', blank + ' 个空');
      ok(imgs.length === 0 || cdn + local === imgs.length,
        '每个头像的 src 都能归类到 CDN 或本地静态资源', 'CDN ' + cdn + ' / 本地 ' + local);
      ok(imgs.length === 0 || cdn > 0, 'src 里确实指向了官方 CDN（不是全走本地）', cdn + ' 个');
      ok(imgs.length === 0 || lazy === imgs.length, '盒子头像都标了 loading=lazy（不阻塞首屏）', lazy + '/' + imgs.length);
      // 全站：CDN 大图一律要 lazy，否则首屏会一次并发几百个请求（就是「图标时好时坏」的成因）
      const lazyOk = allLazy === allImgs.length;
      ok(lazyOk, '页面上所有图片都标了 loading=lazy', allLazy + '/' + allImgs.length);
      if (!lazyOk) {
        const noLazy = allImgs.filter((im) => im.getAttribute('loading') !== 'lazy')
          .map((im) => (im.className || '(无类名)') + ' ← ' + srcOf(im).slice(0, 60));
        console.log('       漏标 lazy 的：');
        noLazy.slice(0, 8).forEach((x) => console.log('         · ' + x));
      }
      // 只看我们自己页面的报错，第三方脚本（统计/埋点）加载失败不算我们的 bug
      const ourErr = jsdomErr.filter((m) => !/gao\.gs|collect\.php/.test(m));
      ok(ourErr.length === 0, '渲染过程没有（非第三方的）jsdom 报错', ourErr.slice(0, 2).join(' | ') || '(无)');

      const ids = new Set();
      imgs.forEach((im) => { const m = /jingling\/(\d+)\//.exec(srcOf(im)); if (m) ids.add(m[1]); });
      console.log('  CDN 精灵 id 共 ' + ids.size + ' 个');

      srv.close(); dom.window.close();
      console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
      console.log('\n⚠ 本脚本**不判断图片能否下载**（jsdom 不下图，断言只会假失败）。');
      console.log('   要验 CDN 真实可达率，请用真浏览器：见 headless.js。');
      process.exit(fail ? 1 : 0);
    }, 900);
  }, 100));
});
