/**
 * 安卓端「实时推流 + 游戏内悬浮提示」检查（androidbridge-check）
 *
 * 管什么：
 *   A. 桥接就位：`__rocoPcapChunk` 存在、`electronAPI.onPcapBytes` 被换成安卓实现
 *      （不再是 web-bridge 里那个走 SSE 的）、`CapBridge` 置空
 *   B. 点「开始抓包」→ 引擎门禁置起 + `liveStart(true)`（新解析器要从 pcap 全局头开始）
 *   C. **喂真实 pcap**（按 32KB 分块，模拟 LiveFeed 的推法）→ 草系模块实时算出「本次 3 选 1」
 *   D. 悬浮窗内容：`{show,title,items[{t,c}],sub}`，**没遇见过的是 c=r**，
 *      且红/白与模块自己的 `infoFor().isNew` **逐条一致**
 *   E. 没有选项时 `overlayHide`（不在屏幕上挂空面板）
 *   F. 停止 → `liveStop` + 收起悬浮窗
 *   G. 提示音走原生（`alertSound(URL)`）—— 后台页面里 `<audio>` 会被 WebView 停掉
 *   H. 源码静态守卫：四步顺序、`overlayOn` 默认开、安卓上不显示「通知」按钮
 *
 * 跑法：node androidbridge-check.js
 *   NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules
 *
 * ⚠ 缺 `tools/pcap-cap/dist/capture-trial-*.pcap` 时 C/D 段 SKIP（不计失败）。
 *
 * ⚠ 为什么用 jsdom + 假 RocoNative：真实的原生侧（LiveFeed.kt / Overlay.kt）只有
 *   APK 里才有，电脑上跑不了；而**网页这一半**（哪只没遇见过、什么时候推、推什么格式）
 *   是纯 JS，可以完整验证 —— 那也是最容易写错的一半。
 *   原生那一半靠 `compileDebugKotlin`（构建通过）+ 真机试。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB, firstExisting } = require('./paths');

const HTML = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
const IDX = fs.readFileSync(path.join(WEB, 'js/index-ui.js'), 'utf8');
const RES = fs.readFileSync(path.join(WEB, 'js/result-ui.js'), 'utf8');
const GT_SRC = fs.readFileSync(path.join(WEB, 'js/grass-trial.js'), 'utf8');
const BRIDGE = fs.readFileSync(path.join(WEB, 'js/android-bridge.js'), 'utf8');
const RES_HTML = fs.readFileSync(path.join(WEB, 'result.html'), 'utf8');
const CSS = fs.readFileSync(path.join(WEB, 'css/style.css'), 'utf8');
const CS_SRC = fs.readFileSync(path.join(WEB, 'js/capture-session.js'), 'utf8');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' };

/** 真实试炼包（含「3 选 1」）—— 不在就跳过行为段 */
const PCAP = firstExisting([
  ROOT + '/tools/pcap-cap/dist/capture-trial-20260928.pcap',
  ROOT + '/tools/pcap-cap/dist/capture-settle-20260928.pcap'
]);

let pass = 0, fail = 0;
const errs = [];
const ok = (c, l, e) => {
  if (c) { pass++; console.log('  OK   ' + l + (e !== undefined ? '  -> ' + e : '')); }
  else { fail++; console.log('  FAIL ' + l + (e !== undefined ? '  -> ' + e : '')); }
};
const SKIP = (l) => console.log('  SKIP ' + l);

// ================================================================ 静态守卫（不需要页面）
console.log('=== H. 源码静态守卫 ===');
// 四步顺序：少一步字节就会被引擎丢掉（与 capture-session.attachStream 同一套纪律）
ok(/initLiveParser\(\)[\s\S]{0,600}?stats\.isCapturing = true[\s\S]{0,400}?_ensureOnPcapBytes\(\)[\s\S]{0,400}?N\.liveStart\(/.test(BRIDGE),
  'android-bridge：四步顺序正确（initLiveParser → isCapturing → _ensureOnPcapBytes → liveStart）');
ok(/function installLiveShim\(\)[\s\S]{0,400}?api\.onPcapBytes = function/.test(BRIDGE),
  'android-bridge：把 electronAPI.onPcapBytes 换成安卓实现（不走 SSE）');
ok(/window\.__rocoPcapChunk = function/.test(BRIDGE), 'android-bridge：暴露 window.__rocoPcapChunk（原生推流入口）');
ok(/if \(!capturing \|\| !overlayEnabled\(\)\) \{ hideOverlay\(\); return; \}/.test(BRIDGE),
  'android-bridge：不在抓包 / 开关关着时不推悬浮窗内容');
// ⚠ 悬浮窗**内容**的口径在草系模块里（GT.overlayPayload），桥接只负责推 —— 见下面 H2 段。
//   这条只检查「内容非空时才推、没选项时不挂空面板」。
ok(/function buildOverlayJson\(\)[\s\S]{0,400}?GT\.overlayPayload\(\)/.test(BRIDGE),
  'android-bridge：悬浮窗内容交给 GT.overlayPayload()（口径不在这份永不热更的文件里）');
ok(!/c: \(info && info\.isNew\)/.test(BRIDGE),
  'android-bridge：不再自己实现「哪只没遇见过」（两份实现必然走偏）');
// 两个页面都加载它：结果页要能「边玩边看」+ 停止；但卡片只在首页建
ok(/android-bridge\.js/.test(RES_HTML),
  'result.html 也加载安卓桥接（结果页要能实时推流 / 悬浮窗 / 停止抓包）');
ok(/var anchor = \$\("statusCard"\);[\s\S]{0,160}?if \(anchor\) \{/.test(BRIDGE),
  'android-bridge：只在首页（有 #statusCard）建抓包卡片，结果页不建');
ok(/body\.page-result #androidCaptureCard/.test(CSS),
  'css：结果页兜一刀隐藏卡片（老 APK 的旧桥接没有那层守卫）');
ok(/importPcapArrayBuffer\(buf, \{ after: clearRoundAfterStop \}\)/.test(BRIDGE) &&
  /function clearRoundAfterStop/.test(BRIDGE),
  'android-bridge：停止解析**落盘之后**清「这一轮的过程数据」（与 PC 两条停止路径一致）');
// ⚠⚠ onPageFinished 跑在页面 DOMContentLoaded **之后**，那会儿 init.done 已置起、init() 直接 return，
//    而原生紧接着刚 attach()（老版本还会清 active）→ 必须在这儿**再接一次推流**，
//    否则「抓包中打开结果页」一个字节都收不到（草系徽章整页空白，用户报过）。
ok(/window\.__rocoNativeReady = function \(\) \{[\s\S]{0,140}?init\(\);[\s\S]{0,140}?resumeLiveIfCapturing\(\)/.test(BRIDGE),
  'android-bridge：__rocoNativeReady 除了 init() 还要再「接一次推流」');
// ⚠ 判断「某个函数体内有没有某段代码」不能靠「从这个名字往后 N 个字符」：
//   注释与相邻函数会串进来（这次就误判过一次）。按大括号配平把函数体切出来再断言。
function bodyOf(src, header) {
  const i = src.indexOf(header);
  if (i < 0) return '';
  const j = src.indexOf('{', i);
  if (j < 0) return '';
  let d = 0;
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}') { d--; if (d === 0) return src.slice(j, k + 1); }
  }
  return '';
}
const INIT_BODY = bodyOf(BRIDGE, 'function init()');

ok(/function resumeLiveIfCapturing\(\)/.test(BRIDGE) &&
  // ⚠ 中间隔着一大段注释，窗口给宽点（别按行数猜）
  /overlayAsked = false;\s*resumeLiveIfCapturing\(\);/.test(BRIDGE),
  'android-bridge：开始抓包与「接回来」共用同一段（不写第二份实现）');
/** 去注释（断言函数体里「有没有调用」时必须先去掉注释，否则注释里提一句就误判） */
const stripComments = (s) =>
  String(s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

// ⚠ init() 里**只允许** pageshow（bfcache 恢复）那条路接推流：
//   页面正常加载时由紧随其后的 __rocoNativeReady 接（那时原生才 attach 完、能从 0 重放），
//   init() 再抢一次就是白重放一整份 pcap。
const INIT_CODE = stripComments(INIT_BODY);
const INIT_PAGESHOW = bodyOf(INIT_CODE, 'window.addEventListener("pageshow"');
ok(INIT_BODY.length > 0 && INIT_PAGESHOW.length > 0, 'init() 里能切出 pageshow 分支');
ok(INIT_CODE.replace(INIT_PAGESHOW, '').indexOf('resumeLiveIfCapturing') < 0,
  'android-bridge：init() 里除 pageshow 外不接推流（交给紧随其后的 __rocoNativeReady）');
ok(/function resumeLiveIfCapturing\(\)[\s\S]*?__rocoNativeReady/.test(BRIDGE) ||
  /window\.__rocoNativeReady[\s\S]{0,200}?resumeLiveIfCapturing\(\)/.test(BRIDGE),
  'android-bridge：__rocoNativeReady 里确实接了推流');
// 停止这条链路：安卓没有 cap-bridge 服务，stop / 落盘都得走原生
ok(/CS\.isAndroid[\s\S]{0,500}?N\.stopCapture\(\)/.test(CS_SRC),
  'capture-session：安卓的 stopAndSave 走原生 stopCapture（cap.stopCapture 在安卓打不通）');
ok(/var save = CS\.isAndroid\(\)[\s\S]{0,160}?saveExportToPhone/.test(CS_SRC) &&
  /CS\.saveExportToPhone = function/.test(CS_SRC),
  'capture-session：安卓落盘走 saveExportToPhone（写手机），PC 仍写运行目录');
ok(/typeof N\.liveStart === "function"/.test(BRIDGE) && /typeof N\.overlayUpdate !== "function"/.test(BRIDGE),
  'android-bridge：新原生接口都用 typeof 判断（老 APK 不报错）');
// 开关：默认开、存 localStorage（两页共享）
ok(/var overlayOn = lsGet\(OVERLAY_KEY\) !== "0"/.test(GT_SRC) && /ROCO_GRASS_OVERLAY/.test(GT_SRC),
  'grass-trial：悬浮窗开关默认**开**、落 localStorage（ROCO_GRASS_OVERLAY）');
// 提示音：安卓走原生（后台页面 <audio> 会被停掉），但要能退回网页播放
ok(/typeof RN\.alertSound === "function"[\s\S]{0,120}?RN\.alertSound\(SOUND_URL\)/.test(GT_SRC),
  'grass-trial：提示音优先走原生 alertSound（安卓后台页面里 <audio> 不响）');
// 安卓上不显示「通知」按钮（浏览器通知在后台 WebView 里弹不出来）
ok(/var isAndroid = !!window\.RocoNative/.test(RES) && /if \(isAndroid && typeof GT\.overlayOn === "function"\)/.test(RES),
  'result-ui：安卓上把「通知」按钮换成「悬浮窗」（浏览器通知在那边没用）');
ok(/data-action="grass-overlay"/.test(RES), 'result-ui：有「悬浮窗」开关按钮（安卓）');

// ================================================================ 行为（jsdom）
if (!PCAP) {
  SKIP('行为段：缺真实试炼包（tools/pcap-cap/dist/capture-trial-*.pcap）—— 静态守卫仍保证机制在');
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
}
console.log('  样本包：' + PCAP);

const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/index.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

srv.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    const m = String(e.message);
    if (m.indexOf('gao.gs') >= 0) return;
    if (m.indexOf('fetch is not defined') >= 0) return;     // jsdom 的 window 没有 fetch
    if (m.indexOf('navigation') >= 0 || m.indexOf('Not implemented') >= 0 || m.indexOf('EventSource') >= 0) return;
    errs.push(m.slice(0, 200));
  });
  vc.on('log', () => {});
  vc.on('warn', () => {});
  vc.on('error', () => {});

  const dom = new JSDOM(HTML, {
    url: base + 'index.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) {
      const calls = { liveStart: [], liveStop: 0, overlayUpdate: [], overlayHide: 0, overlayEnsure: 0, alertSound: [] };
      win.__rocoCalls = calls;
      win.RocoNative = {
        requestVpn() { win.__rocoVpnResult && win.__rocoVpnResult(true); },
        startCapture() { return JSON.stringify({ ok: true }); },
        stopCapture() { return JSON.stringify({ ok: true, size: 4096 }); },
        getStatus() {
          return JSON.stringify({
            capturing: !!win.__capturing, packets: 0, bytes: 0, stats: '', targetPkg: 'com.tencent.nrc',
            targetInstalled: true, savedPath: '', error: '', overlayAllowed: false
          });
        },
        saveExport() { return JSON.stringify({ ok: true, path: '/sdcard/x.json' }); },
        getLog() { return '(log)'; },
        getLiveStats() { return JSON.stringify({ live: 'stub', overlay: 'stub', overlayAllowed: false }); },
        liveStart(fromBeginning) { calls.liveStart.push(!!fromBeginning); return JSON.stringify({ ok: true }); },
        liveStop() { calls.liveStop++; return JSON.stringify({ ok: true }); },
        overlayEnsure() { calls.overlayEnsure++; return JSON.stringify({ ok: false, canDraw: false }); },
        overlayUpdate(json) { calls.overlayUpdate.push(json); },
        overlayHide() { calls.overlayHide++; },
        alertSound(u) { calls.alertSound.push(u); },
        toast() {}
      };
    }
  });
  const w = dom.window;
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    if ((w.Roco && w.Roco.grassTrial && w.__rocoCalls) || ticks > 60) {
      clearInterval(timer);
      setTimeout(() => run(w), 400);
    }
  }, 200);
});

function run(w) {
  const R = w.Roco;
  const calls = w.__rocoCalls;

  console.log('\n=== A. 桥接就位 ===');
  ok(!!R && !!R.grassTrial, '页面加载完成（Roco.grassTrial 在）');
  ok(typeof w.__rocoPcapChunk === 'function', '暴露了 window.__rocoPcapChunk（原生推流入口）');
  ok(!!w.electronAPI && typeof w.electronAPI.onPcapBytes === 'function', 'electronAPI.onPcapBytes 已就位');
  ok(String(w.electronAPI.onPcapBytes).indexOf('liveCb') >= 0,
    'onPcapBytes 已换成安卓实现（不再走 SSE）', String(w.electronAPI.onPcapBytes).slice(0, 46));
  ok(w.CapBridge === null, '安卓上 CapBridge 置空（不显示 PC 的服务卡片）');

  console.log('\n=== B. 开始抓包 → 实时推流 ===');
  R.grassTrial.setActive(true);
  w.__capturing = true;
  w.__rocoNativeReady();
  w.__rocoVpnResult(true);
  // ⚠ 本段是**故意**先 __rocoNativeReady（抓包已在跑 = 打开结果页那种）再 __rocoVpnResult，
  //   所以 liveStart 会有两条。要断言的是「每条都带 true」＝每次都从 pcap 全局头重放
  //   （新页面的解析器是空的，不从头发就解不出来）。
  //   真实顺序是「先加载页面（此时还没开始抓 → 不接）→ 用户点开始（接一条）」。
  ok(calls.liveStart.length >= 1 && calls.liveStart.every((v) => v === true),
    '调了 liveStart(true)（新解析器要从 pcap 全局头开始）', JSON.stringify(calls.liveStart));
  ok(calls.liveStart.length >= 1,
    '抓包中打开页面（__rocoNativeReady）也能把推流接回来 —— 否则结果页一个字节都收不到');
  ok(R.capture.stats.isCapturing === true, '引擎门禁已置起（否则字节会被引擎丢掉）');
  ok(!!R.capture.liveParser, 'liveParser 已建好');
  // ⚠ 跨页真源：安卓这套抓包是**桥接自己起的**，绕过了 index-ui —— 不补 CS.setActive(true)，
  //   结果页的「草系徽章」模块会认为「没在抓包」（模式条写「未在抓包」、
  //   「停止抓包并保存」按钮不出现）。用户报的就是这个。
  ok(R.captureSession && R.captureSession.isActive(),
    '开始抓包 → 跨页真源置起（结果页据此显示「持续抓包中」+ 给出停止按钮）');
  ok(R.grassTrial.seenOf && R.grassTrial.seenTotals && R.grassTrial.overlayPayload,
    '已遇见口径 / 悬浮窗内容都在草系模块里（可热更，不在这份永不热更的桥接里）');

  console.log('\n=== C. 喂真实 pcap（按 32KB 分块 = LiveFeed 的推法）===');
  const buf = fs.readFileSync(PCAP);
  const CH = 32 * 1024;
  for (let off = 0; off < buf.length; off += CH) {
    w.__rocoPcapChunk(buf.subarray(off, Math.min(buf.length, off + CH)).toString('base64'));
  }
  console.log('  推了 ' + buf.length + ' 字节 / ' + Math.ceil(buf.length / CH) + ' 块');
  const st = R.grassTrial.getState();
  console.log('  草系状态：picks=' + st.picks.length + ' spawned=' + st.spawned.length +
    ' regions=' + st.regions.length + ' nodeLevel=' + st.nodeLevel);
  ok(st.picks.length > 0, '实时解析出了「本次 3 选 1」', st.picks.length + ' 个');
  const stat = R.capture.getStats();
  ok(stat.packetCount > 0, '引擎实时解析器吃到了包（packetCount）', String(stat.packetCount));

  console.log('\n=== D. 悬浮窗内容 ===');
  ok(calls.overlayEnsure > 0, '申请了一次悬浮窗权限（overlayEnsure）', String(calls.overlayEnsure));
  const ups = calls.overlayUpdate;
  ok(ups.length > 0, '推了悬浮窗内容（overlayUpdate）', ups.length + ' 次');
  const last = ups.length ? JSON.parse(ups[ups.length - 1]) : {};
  console.log('  最后一次：' + JSON.stringify(last));
  ok(last.show === true, 'show=true');
  ok(last.title === '本次选择', '标题是「本次选择」', last.title);
  ok(Array.isArray(last.items) && last.items.length > 0, '带上了精灵名字', (last.items || []).length + ' 个');
  const colors = (last.items || []).map((i) => i.c + ':' + i.t);
  console.log('  颜色：' + colors.join(' | '));
  ok((last.items || []).every((i) => i.t && ['r', 'w', 'y'].indexOf(i.c) >= 0),
    '每项都有名字 + 合法颜色（r/w/y）');
  ok((last.items || []).some((i) => i.c === 'r'), '有**没遇见过**的（原生把它标红）', colors.join(','));
  ok(typeof last.sub === 'string' && last.sub.length > 0, '有副标题（地区 + 已遇见 x/y）', last.sub);

  const GT = R.grassTrial;
  const mismatch = (last.items || []).filter((it) => {
    if (it.c === 'y') return false;
    const p = GT.getState().picks.find((x) => x.name === it.t);
    if (!p || p.kind !== 'pet') return false;
    return it.c !== (GT.infoFor(p.id).isNew ? 'r' : 'w');
  });
  ok(mismatch.length === 0, '红/白与模块「没遇见过」的判定逐条一致',
    mismatch.map((m) => m.t).join(',') || '0 处不一致');

  console.log('\n=== E. 清空本轮 → 收起面板 ===');
  const beforeHide = calls.overlayHide;
  GT.clearRound();
  ok(calls.overlayHide > beforeHide, '没有选项了 → overlayHide（不在屏幕上挂空面板）',
    beforeHide + ' → ' + calls.overlayHide);

  console.log('\n=== F. 停止抓包（点首页那个按钮，走真实链路）===');
  const stopBtn = w.document.querySelector('#adToggle');
  ok(!!stopBtn, '首页有安卓抓包按钮');
  const hideBefore = calls.overlayHide;
  stopBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  ok(calls.liveStop === 1, '点了「停止并解析」→ 调 liveStop（不再往页面推流）', 'liveStop=' + calls.liveStop);
  ok(calls.overlayHide > hideBefore, '同时收起悬浮窗', hideBefore + ' → ' + calls.overlayHide);
  ok(R.captureSession && !R.captureSession.isActive(),
    '停止 → 跨页真源清掉（结果页模式条回到「未在抓包」）');

  console.log('\n=== G. 提示音走原生 ===');
  GT.setSound(true);
  GT._alertNew({ id: 3001, name: '喵喵' });
  ok(calls.alertSound.length > 0, '开了提示音 → 调原生 alertSound（后台页面里 <audio> 会被停掉）',
    String(calls.alertSound[0] || '-').slice(0, 44));
  ok(String(calls.alertSound[0] || '').indexOf('http') === 0, '传的是完整 mp3 地址');

  console.log('\n=== H. 已遇见口径：日志 ∪ 本地已击败（击败那一刻就 +1）===');
  // 服务器**不在击败那一刻**重推冒险日志（实测往往到「退出活动」才更新一次清单），
  // 所以只数日志的话，玩家刚打赢的那只不会立刻计入 → 悬浮窗 / 状态栏的数字半天不动。
  const GT3 = R.grassTrial;
  GT3.importState({
    logSeen: true,
    regions: [{ logId: 1, name: '记忆中的索米亚草原', total: 210, encountered: [1, 2, 3] }],
    // 9 = 本地刚打赢、日志里还没有；2 = 日志里已经算过了（不能再加一遍）
    defeated: [['嘟嘟煲', 9, 1, 1], ['画精灵', 2, 1, 2]],
    picks: [{ kind: 'pet', id: 9, name: '嘟嘟煲' }]
  });
  const st3 = GT3.seenTotals();
  ok(st3.seen === 4, '已遇见 = 日志 3 只 + 本地已击败里**日志还没有的** 1 只', 'seen=' + st3.seen);
  ok(st3.total === 210, '总数仍取日志里的 210', 'total=' + st3.total);
  const pl3 = JSON.parse(GT3.overlayPayload() || '{}');
  ok(/已遇见 4\/210/.test(String(pl3.sub || '')), '悬浮窗副标题用同一口径（击败立刻 +1）', pl3.sub);
  ok((pl3.items || []).every((i) => i.c === 'r' || i.c === 'w' || i.c === 'y'),
    '悬浮窗条目颜色仍是 r/w/y', JSON.stringify(pl3.items));

  console.log('\n=== 运行期异常 ===');
  ok(errs.length === 0, '页面无未捕获异常', errs.slice(0, 3).join(' | ') || '0 条');

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项' + (fail ? '' : '  ✔'));
  process.exit(fail ? 1 : 0);
}
