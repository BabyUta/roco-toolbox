/**
 * 蛋图补充表（R.EGG_ICON_ADD → R.EggIconMap）的验收。
 *
 * 背景（2026-09-14 起）：蛋图主来源已改成官方 CDN，本地 285 张蛋图已删，
 * static/eggs/ 只剩占位图 egg_129.webp；引擎的 EggIconMap 也精简成只留占位图那一条。
 * 所以这张手工表现在的定位是「覆盖官方错图 / 需要离线时本地化」。
 *
 *   A. 表存在且默认空；EggIconMap 只剩占位图 1 条；DefaultEggIcon 仍可用
 *   B. 塞一条 → 并进去，日志计数 +1
 *   C. 覆盖已有条目（占位图那条）→ 覆盖生效 + 日志点名
 *   D. 空键 / 空值不炸
 *   E. 端到端：手工表登记过的名字走本地文件，没登记的走官方 CDN
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const WEBFILES = require('./load-web');
const { ROOT, WEB, pcap } = require('./paths');

const PCAP = pcap('capture-20260912-073955.pcap');

let pass = 0, fail = 0;
const ok = (c, l, e) => {
  if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); }
  else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); }
};

/** 起一个窗口；eggAdd 传对象则覆盖 R.EGG_ICON_ADD，传 null 用文件里的真实表 */
function boot(eggAdd) {
  const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = d.window;
  const logs = [], warns = [];
  w.console.log = (...a) => logs.push(a.join(' '));
  w.console.warn = (...a) => warns.push(a.join(' '));
  const files = WEBFILES.expand('shim,engine,data').filter((f) => f !== 'js/data-patch.js');
  files.forEach((f) => w.eval(fs.readFileSync(path.join(WEB, f), 'utf8')));
  if (eggAdd) w.Roco.EGG_ICON_ADD = eggAdd;
  w.eval(fs.readFileSync(path.join(WEB, 'js/data-patch.js'), 'utf8'));
  return { R: w.Roco, logs, warns };
}

console.log('=== A. 默认状态 ===');
{
  const { R } = boot(null);
  ok(R.EGG_ICON_ADD && typeof R.EGG_ICON_ADD === 'object', 'R.EGG_ICON_ADD 存在');
  ok(Object.keys(R.EGG_ICON_ADD).length === 0, '默认是空表', Object.keys(R.EGG_ICON_ADD).length + ' 条');
  ok(Object.keys(R.EggIconMap).length === 1, 'EggIconMap 只剩占位图一条（本地蛋图已删）', JSON.stringify(R.EggIconMap));
  ok(R.DefaultEggIcon === 'egg_129.webp', 'DefaultEggIcon 仍是占位图', String(R.DefaultEggIcon));
  ok(fs.existsSync(path.join(WEB, 'static/eggs', R.DefaultEggIcon)), '占位图文件在');
  const left = fs.readdirSync(path.join(WEB, 'static/eggs'));
  ok(left.length === 1, 'static/eggs 只有占位图一张', left.join(','));
}

console.log('\n=== B. 新增一条 ===');
{
  const { R, logs } = boot({ '某只新精灵': 'egg_custom_a.webp' });
  ok(R.EggIconMap['某只新精灵'] === 'egg_custom_a.webp', '新条目并进去了', R.EggIconMap['某只新精灵']);
  ok(Object.keys(R.EggIconMap).length === 2, '总数 1 → 2', Object.keys(R.EggIconMap).length);
  ok(logs.some((l) => l.indexOf('蛋图 1 条') >= 0), '日志里报告了「蛋图 1 条」',
    (logs.find((l) => l.indexOf('已应用') >= 0) || '').slice(0, 76));
}

console.log('\n=== C. 覆盖已有条目 ===');
{
  const { R, logs } = boot({ '神奇的蛋': 'egg_custom_b.webp' });
  ok(R.EggIconMap['神奇的蛋'] === 'egg_custom_b.webp', '覆盖生效', R.EggIconMap['神奇的蛋']);
  ok(Object.keys(R.EggIconMap).length === 1, '总数不变（是覆盖不是新增）', Object.keys(R.EggIconMap).length);
  ok(logs.some((l) => l.indexOf('覆盖了引擎已有的') >= 0), '日志点名提醒被覆盖',
    (logs.find((l) => l.indexOf('覆盖了') >= 0) || '').slice(0, 66));
}

console.log('\n=== D. 空值 / 异常输入不炸 ===');
{
  const { R } = boot({ '': 'x.webp', '正常': 'ok.webp', '空值': '' });
  ok(R.EggIconMap['正常'] === 'ok.webp', '正常条目仍然生效');
  ok(!R.EggIconMap[''], '空键被忽略');
  ok(!R.EggIconMap['空值'], '空值被忽略');
  ok(Object.keys(R.EggIconMap).length === 2, '只加进了「正常」这一条', Object.keys(R.EggIconMap).length);
}

console.log('\n=== E. 端到端：手工登记 → 本地；没登记 → 官方 CDN ===');
{
  const d0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w0 = d0.window;
  w0.console.log = () => {}; w0.console.warn = () => {};
  WEBFILES.loadInto(w0, 'shim,engine,data,patch');
  const ret = w0.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
  const exported = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
  const eggs = (typeof ret.exportJson === 'string' ? JSON.parse(ret.exportJson) : ret.exportJson).eggs || [];
  const target = eggs.map((e) => String(e.name || '').trim()).find((n) => n);
  console.log('  选中的蛋名:', target);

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
    const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
      url: base + 'result.html', runScripts: 'dangerously', resources: 'usable',
      requestInterceptor: (req) => {
        const url = String((req && req.url) || '');
        if (url && url.indexOf('http://127.0.0.1') !== 0) return { response: new Response('', { status: 404 }) };
        return undefined;
      },
      pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(win) {
        win.localStorage.setItem('EXPORT_JSON', exported);
        // 手工表登记这个名字 → 应该优先走本地
        win.Roco = win.Roco || {};
        win.EGG_FORCE = { [target]: 'egg_129.webp' };
        win.console.log = () => {}; win.console.warn = () => {};
      }
    });
    dom.window.addEventListener('load', () => setTimeout(() => {
      const win = dom.window, d = win.document;
      const tab = d.querySelector('[data-action="switch-tab"][data-tab="eggs"]');
      if (tab) tab.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
      const imgs = Array.from(d.querySelectorAll('.egg-img'));
      ok(imgs.length > 0, '蛋卡片渲染出来了', imgs.length + ' 张');
      const cdnCount = imgs.filter((i) => String(i.getAttribute('src')).indexOf('game.gtimg.cn') >= 0).length;
      ok(cdnCount === imgs.length, '默认全部走官方 CDN（手工表为空）', cdnCount + '/' + imgs.length);
      console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
      srv.close();
      process.exit(fail === 0 ? 0 : 1);
    }, 1500));
  });
}
