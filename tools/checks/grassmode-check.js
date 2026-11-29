/**
 * 首页「草系徽章模式」检查（grassmode-check）
 *
 * 管什么：
 *   A. 按钮存在、有说明、样式类齐全
 *   B. 按钮读回已存的模式状态（刷新 / 从结果页返回后不错位）
 *   C. 点击可反复切换，且状态同步落 localStorage（结果页要靠它）
 *   D. 首页模块也 hook 了引擎（一点「开始获取」就能收到刷怪帧）
 *   E. 结构断言：onCollectionComplete 的草系徽章分支**不停止抓包**，
 *      但仍把数据写进存储（否则结果页其它 7 个页签全是 0）
 *   F. 跨页抓包状态：从结果页返回首页后，按钮**必须还是「停止」**
 *      （否则用户再也停不下来 —— 点下去又调一次 /api/start）
 *      以及共享模块 capture-session 的取数/挑数逻辑
 *
 * 跑法：node grassmode-check.js
 *   NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules
 *
 * ⚠ 为什么单独一个脚本：同一进程里开不了第二个 JSDOM（外部资源全加载失败），
 *   而首页与结果页都需要真页面。分成两个脚本后，各自进程里都是「第一个」实例。
 *   （详见 grasstab-check.js 文件头的坑③）
 * ⚠ E 段只能做**结构断言**：`onCollectionComplete` 是 index-ui 的私有函数，
 *   外部拿不到引用；而注册它需要真点「开始获取」走完驱动检测（jsdom 里过不去）。
 *   所以退而求其次 —— 直接在源码里核对那个分支的边界，防止它被误改。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { WEB } = require('./paths');

const HTML = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' };

const MODE_KEY = 'ROCO_GRASS_MODE';

const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/index.html' : p);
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
  vc.on('jsdomError', (e) => {
    const m = String(e.message);
    // jsdom 没有 fetch（首页的伴生服务探测会用它）—— 这是 jsdom 的限制，不是页面缺陷，
    // 真实浏览器/WebView 里都有。这里放行，但要保证它**不影响**草系徽章那段初始化
    // （index-ui 已把这段提到所有网络调用之前）。
    if (m.indexOf('fetch is not defined') >= 0) return;
    if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0 && m.indexOf('EventSource') < 0) errs.push(m.slice(0, 140));
  });
  const dom = new JSDOM(HTML, {
    url: base + 'index.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    // 预置「上次开着草系徽章模式」—— 模拟刷新 / 从结果页返回
    beforeParse(win) {
      try {
        win.localStorage.setItem(MODE_KEY, '1');
        // 同时预置「抓包仍在进行」= 模拟「进结果页看了一圈再按返回」。
        // 首页是**重新加载**的，内存里什么都没有 —— 全看这个标记能不能把界面恢复回来。
        win.localStorage.setItem('ROCO_CAPTURE_ACTIVE', '1');
      } catch (e) { /* 忽略 */ }
    },
  });
  // 就绪信号：按钮文案被 applyGrassBtn() 改过（说明 index-ui 启动段跑完了）
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    const w = dom.window;
    const btn = w.document.getElementById('btnGrassMode');
    if ((w.Roco && w.Roco.grassTrial && btn && /（开）/.test(btn.textContent)) || ticks > 50) {
      clearInterval(timer);
      setTimeout(() => run(w), 200);
    }
  }, 200);
});

function run(win) {
  const d = win.document;
  const q = (s) => d.querySelector(s);
  const GT = win.Roco && win.Roco.grassTrial;
  const btn = d.getElementById('btnGrassMode');
  const click = () => btn.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

  // ---------------------------------------------------------------- A
  console.log('=== A. 按钮 ===');
  ok(!!btn, '首页有 #btnGrassMode');
  ok(!!GT, 'index.html 也加载了草系徽章模块');
  ok(!!btn.getAttribute('title'), '按钮有 title 说明', (btn.getAttribute('title') || '').slice(0, 40) + '…');
  ok(/草系徽章模式/.test(btn.textContent), '文案含「草系徽章模式」', btn.textContent.trim());
  ok(!!q('#btnToggleCapture'), '「开始获取」按钮还在（没被挤掉）');
  ok(q('#btnToggleCapture').parentNode === btn.parentNode, '两个按钮在同一排/同一容器里');

  // ---------------------------------------------------------------- B
  console.log('\n=== B. 读回已存的模式状态 ===');
  ok(GT.isActive() === true, '模块状态 = 开（从 localStorage 读回）');
  ok(/（开）/.test(btn.textContent), '按钮显示「（开）」', btn.textContent.trim());
  ok(btn.className.indexOf('btn-grass-on') >= 0, '带 btn-grass-on 高亮类', btn.className);

  // ---------------------------------------------------------------- C
  console.log('\n=== C. 反复切换 + 落存储 ===');
  click();
  ok(GT.isActive() === false, '点一次 → 关闭');
  ok(!/（开）/.test(btn.textContent), '按钮文案恢复为未开', btn.textContent.trim());
  ok(btn.className.indexOf('btn-grass-on') < 0, '高亮类移除');
  ok(win.localStorage.getItem(MODE_KEY) !== '1', '存储里的标记清掉了');
  click();
  ok(GT.isActive() === true, '再点 → 又开了');
  ok(/（开）/.test(btn.textContent), '按钮文案同步');
  ok(win.localStorage.getItem(MODE_KEY) === '1', '存储标记同步（结果页靠它知道模式开着）');

  // ---------------------------------------------------------------- D
  console.log('\n=== D. 引擎 hook ===');
  ok(typeof win.Roco.capture.initLiveParser === 'function', 'cap.initLiveParser 存在');
  ok(win.Roco.capture.__gtWrapped === true, 'initLiveParser 已被包过（一点开始抓包就能收到刷怪帧）');
  win.Roco.capture.initLiveParser();
  ok(!!win.Roco.capture.liveSession, 'initLiveParser 能建出 liveSession');

  // ---------------------------------------------------------------- E
  console.log('\n=== E. 「不自动停止」的结构断言 ===');
  const src = fs.readFileSync(path.join(WEB, 'js/index-ui.js'), 'utf8');
  const i0 = src.indexOf('async function onCollectionComplete');
  const i1 = src.indexOf('if (autoStopping || state.dataCollected) return;', i0);
  ok(i0 > 0 && i1 > i0, '找到 onCollectionComplete 与它的正常分支起点');
  const branch = i0 > 0 && i1 > i0 ? src.slice(i0, i1) : '';
  // ⚠ 判据要**去掉注释**再看：草系分支里的说明文字本来就会提到 stopCapture
  //   （讲「为什么不能等停止那一刻才建导出」），拿原文匹配 = 把注释当代码用，会误报。
  const branchCode = branch.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  ok(/isGrassMode\(\)/.test(branchCode), '草系徽章分支存在（在正常流程之前判断）');
  ok(!/stopCapture/.test(branchCode), '草系徽章分支里**没有** stopCapture —— 不自动停止抓包');
  ok(/persistExportToStorage/.test(branchCode), '草系徽章分支仍会把数据写进存储（结果页其它页签要用）');
  ok(!/goToResult/.test(branchCode), '草系徽章分支不自动跳结果页（用户自己点「查看结果」）');
  ok(/grassPersisted/.test(branchCode), '写存储只做一次（完整上报会反复触发，每次写 8MB 太浪费）');

  // ---------------------------------------------------------------- F
  console.log('\n=== F. 跨页抓包状态（返回首页后按钮不能回到「开始获取」）===');
  const CS = win.Roco && win.Roco.captureSession;
  ok(!!CS, 'capture-session 模块已加载（首页也能用）');
  ok(!!CS && typeof CS.isActive === 'function' && typeof CS.setActive === 'function' &&
    typeof CS.bestExportJson === 'function' && typeof CS.stopAndSave === 'function' &&
    typeof CS.attachStream === 'function' && typeof CS.syncFromService === 'function',
    '模块提供 isActive/setActive/bestExportJson/stopAndSave/attachStream/syncFromService');
  ok(CS.isActive() === true, '本页加载前预置的「正在抓包」被读回来了');
  const btnCap = q('#btnToggleCapture');
  ok(/停止/.test(btnCap.textContent), '返回首页后按钮仍是「停止获取并解析」（不是「开始获取」）',
    btnCap.textContent.trim());
  ok(btnCap.className.indexOf('btn-running') >= 0, '按钮保持运行态高亮（btn-running）');
  ok(q('#liveMonitor').style.display !== 'none', '实时监控区重新显示出来（否则看不到进度）');
  ok(win.Roco.capture.stats.isCapturing === true,
    '重新订阅时置起引擎门禁（不置的话收到的字节会被引擎丢掉）',
    String(win.Roco.capture.stats.isCapturing));
  ok(!!win.Roco.capture.liveSession, '重新订阅建好了 liveSession');

  // 挑「更全的那份」：结果页是中途接上 SSE 的，解析可能比存储里少
  const S = win.RocoStorage;
  const storedBig = JSON.stringify({ pets: [{ uid: 1 }, { uid: 2 }, { uid: 3 }] });
  const localSmall = JSON.stringify({ pets: [] });
  const origGetJson = win.Roco.capture.getExportJson;
  S.setExport('EXPORT_JSON', storedBig);
  win.Roco.capture.getExportJson = function () { return localSmall; };
  ok(CS.bestExportJson() === storedBig, '本页只有 0 只、存储有 3 只 → 用存储里那份（别拿残的覆盖好的）');
  ok(CS.countPets(storedBig) === 3 && CS.countPets(localSmall) === 0, 'countPets 数得对');
  win.Roco.capture.getExportJson = function () {
    return JSON.stringify({ pets: [{ uid: 1 }, { uid: 2 }, { uid: 3 }, { uid: 4 }] });
  };
  ok(CS.countPets(CS.bestExportJson()) === 4, '本页更全（4 只 > 3 只）→ 用本页的');
  win.Roco.capture.getExportJson = origGetJson;

  // 结构断言：index-ui 里三处接线不能少
  const idxSrc = fs.readFileSync(path.join(WEB, 'js/index-ui.js'), 'utf8');
  ok(/captureSession\.setActive\(true\)/.test(idxSrc), '开始抓包时置起跨页标记');
  ok((idxSrc.match(/captureSession\.setActive\(false\)/g) || []).length >= 2,
    '停止抓包的两条路径（手动 / 自动）都清掉标记',
    String((idxSrc.match(/captureSession\.setActive\(false\)/g) || []).length));
  ok(/restoreCaptureSession\(\);/.test(idxSrc), '初始化里调用了 restoreCaptureSession()');
  const r0 = idxSrc.indexOf('async function restoreCaptureSession');
  const r1 = idxSrc.indexOf('function goToResult');
  const rbody = r0 >= 0 ? idxSrc.slice(r0, r1 > r0 ? r1 : r0 + 2500) : '';
  ok(/setBtnRunning\(true\)/.test(rbody), '恢复时把按钮切成运行态');
  ok(/attachStream\(\)/.test(rbody), '恢复时重新订阅抓包流（否则实时监控一直停在 0 KB）');
  ok(/syncFromService\(\)/.test(rbody), '恢复时问一次服务真实状态（服务已停就把标记清掉）');
  ok(/bestExportJson/.test(idxSrc), '自动落盘用的是「更全的那份」（bestExportJson）');
  ok(/countsOf/.test(idxSrc),
    '停止时按「更全的那份」判定「有没有数据」（否则返回首页后停止会误报「停止后无数据」且不保存）');
  ok(CS.countsOf(storedBig).pets === 3 && CS.countsOf('{"full":{"pets":[{},{}]}}').pets === 2,
    'countsOf 数得对（含紧凑导出的 full）', JSON.stringify(CS.countsOf(storedBig)));
  ok(CS.countsOf('').pets === 0 && CS.countsOf('不是 json').pets === 0, 'countsOf 对空/坏数据返回 0（不抛）');

  // ---------------------------------------------------------------- G
  // 抓包在**结果页**被停掉时，本页（首页）也得跟着收成「没在抓包」。
  //   用户报过：「result.html 停止的时候 index 界面也应该显示停止」。
  //   ⚠ 首页没有注册 unload/beforeunload → 结果页按「返回」时浏览器走 **bfcache
  //     恢复同一个文档**：内存里的 state.isCapturing 还是 true，按钮就一直是「停止」。
  //   两条路都要接：storage 事件（首页还活着）与 pageshow(persisted)（bfcache 恢复）。
  console.log('\n=== G. 抓包在结果页被停掉 → 首页跟着收 ===');
  ok(typeof win.Roco.captureSession.liveExportJson === 'function',
    'capture-session 提供 liveExportJson（实时期间 exportJson 是空串/陈旧的，落存储前必须先建）');
  win.localStorage.removeItem('EXPORT_JSON');
  win.Roco.capture.getExportJson = function () { return ''; };
  win.Roco.capture.liveAgg = null;                       // 模拟「还没解析到东西」
  ok(win.Roco.captureSession.liveExportJson() === '',
    '没有实时聚合器时 liveExportJson 返回空（不抛、不硬造一份假数据）');
  delete win.Roco.capture.liveAgg;

  win.Roco.captureSession.setActive(false);              // = 结果页点了「停止抓包并保存」
  ok(CS.isActive() === false, '跨页标记已清掉');
  const ev = new win.Event('storage');                   // jsdom 的 StorageEvent 构造参数不全，手工补
  ev.key = 'ROCO_CAPTURE_ACTIVE'; ev.newValue = '';
  ok(win.Roco.capture.stats.isCapturing === true, '（前置）本页此刻仍以为自己在抓包');
  win.dispatchEvent(ev);
  ok(/开始获取/.test(btnCap.textContent),
    'storage 事件一到，按钮立刻回到「开始获取」', btnCap.textContent.trim());
  ok(btnCap.className.indexOf('btn-running') < 0, '运行态高亮也去掉了');
  ok(win.Roco.capture.stats.isCapturing === false,
    '引擎门禁一并复原（否则后面收到的字节会被引擎丢掉）');

  // bfcache 恢复那条路（首页被冻结期间收不到 storage 事件）：只验**不报错 + 不误改**。
  //   ⚠ 真正的「还以为是抓包中」这个前置条件在同一次页面加载里没法重建
  //     （state.isCapturing 已经是 false），所以这条路的判定放进 pcapimport-check 的 A12
  //     静态守卫（pageshow + persisted）；这里只保证事件处理本身是安全的。
  let ps;
  try { ps = new win.PageTransitionEvent('pageshow', { persisted: true }); }
  catch (e) { ps = new win.Event('pageshow'); try { Object.defineProperty(ps, 'persisted', { value: true }); } catch (_) {} }
  win.dispatchEvent(ps);
  ok(/开始获取/.test(btnCap.textContent), 'pageshow(persisted) 派发后按钮仍是「开始获取」（处理安全、不反弹）',
    btnCap.textContent.trim());

  console.log('\n=== 运行期异常 ===');
  ok(errs.length === 0, '页面无 jsdomError', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  srv.close();
  process.exit(fail ? 1 : 0);
}
