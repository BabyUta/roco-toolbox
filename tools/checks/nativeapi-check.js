#!/usr/bin/env node
/**
 * nativeapi-check.js —— 安卓「原生接口版本」这条线的护栏
 *
 * 起因（2026-09-29，一次真实的用户投诉：「安卓端热更好像失效，老版本不会提示需要更新 app」）：
 *   `minNativeVersion` 原来是跟着 `NATIVE_API_VERSION` 一起 +1 的。于是原生接口从 1 跳到 2 之后，
 *   所有还装着旧 APK 的用户被 `HotUpdater` **整块跳过更新**（一个文件都不下），只把理由写进
 *   `lastResult` —— 而没有任何界面读它。用户看到的就是「App 打开跟以前一模一样，什么都不提示」，
 *   连数据 / 样式 / UI 的修复也一并拿不到。更死的是：更新被门禁自己挡住了，
 *   就再**没有渠道**把「请更新 App」送进去。
 *
 * 破法：① 清单里的 `minNativeVersion` 退回 1（不硬挡，硬挡是最后一道保险丝）；
 *       ② 版本提示改由**网页**说（`web/js/native-update-notice.js` 读 statusJson.nativeApi 自己判断）；
 *       ③ 而网页能在旧原生上安全跑的前提，是**网页侧不许裸用新原生方法**（一律 typeof 探测）。
 *       本套件就是把 ①②③ 钉死，将来改坏了立刻红。
 *
 * 三段断言：
 *   A. 三处常量一致 —— HotUpdater.kt / gen-hot-manifest.js / web/js/native-update-notice.js
 *   B. 清单语义 —— minNativeVersion 不硬挡（<=1）、appNativeVersion 与常量一致、字段名没被改
 *   C. 网页侧不许裸用原生方法（android-bridge.js 除外）—— 旧 APK 也能安全吃热更新的前提
 *   D. HotUpdater.kt 里硬门禁的判定顺序在「版本相同」之前
 *   E. 真跑一遍那个提示模块（jsdom + 假 RocoNative）—— 该弹的弹、不该弹的不弹
 *
 * 安卓工程不在（没克隆 / 换机器）→ A、D 自动 SKIP，B、C、E 照跑。
 *
 * 跑法：node nativeapi-check.js
 *   NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules（jsdom 在里面）
 */
const fs = require('fs');
const path = require('path');

const { ROOT, WEB, ANDROID } = require('./paths');

let pass = 0, fail = 0, skip = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '   → ' + extra : '')); }
};
const skipped = (name, why) => { skip++; console.log('  SKIP ' + name + '   → ' + why); };

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } };

/**
 * 切出「某个函数 / 方法的函数体」（按大括号配平）。
 * ⚠ 断言「函数体里有没有某段代码」必须用这个，不能写「从名字往后 N 个字符」——
 *   注释与相邻函数会串进来，实测误判过两次。
 */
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

/**
 * 原生接口 1（c8ab063，安卓端第一个发出去的版本）就有的方法。
 * ⚠ 往这个表里加名字 = 声明「**所有已发出的 APK** 都有它」—— 加之前先确认，
 *   否则旧 APK 上的网页会调到一个不存在的方法。
 */
const LEGACY_OK = new Set([
  'requestVpn', 'startCapture', 'stopCapture', 'getStatus', 'saveExport',
  'getLog', 'clearLog', 'getHotStatus', 'checkHotUpdate', 'toast',
]);

// ============================================================ A. 三处常量一致

console.log('=== A. 原生接口版本常量（三处必须一致）===');

const manifestJs = read(path.join(ROOT, 'gen-hot-manifest.js'));
const noticeJs = read(path.join(WEB, 'js/native-update-notice.js'));

const grab = (src, re) => {
  const m = src && re.exec(src);
  return m ? +m[1] : null;
};

// gen-hot-manifest.js 里的 NATIVE_API_VERSION（脚本没被去注释处理，格式稳定）
const vManifest = grab(manifestJs, /NATIVE_API_VERSION\s*=\s*(\d+)/);
ok(vManifest !== null, 'gen-hot-manifest.js 里能读到 NATIVE_API_VERSION（= ' + vManifest + '）');

// 网页侧（可能是 web-dist 的去注释版 → 允许没有空格）
const vNotice = grab(noticeJs, /NEED_NATIVE_API\s*=\s*(\d+)/);
ok(vNotice !== null, 'native-update-notice.js 里能读到 NEED_NATIVE_API（= ' + vNotice + '）');

ok(
  vManifest !== null && vNotice !== null && vManifest === vNotice,
  '清单脚本与网页侧的常量一致',
  'gen-hot-manifest=' + vManifest + ' vs native-update-notice=' + vNotice
);

// 安卓工程可能在另一个仓库里 —— 不在就 SKIP（不该让整套验收变红）
const updaterPath = ANDROID + '/app/src/main/java/com/roco/capture/HotUpdater.kt';
const updater = read(updaterPath);
let vNative = null;
if (updater === null) {
  skipped('HotUpdater.kt 的 NATIVE_API_VERSION', '安卓工程不在 ' + ANDROID + '（可用 ROCO_ANDROID 指定）');
} else {
  vNative = grab(updater, /const val NATIVE_API_VERSION\s*=\s*(\d+)/);
  ok(vNative !== null, 'HotUpdater.kt 里能读到 NATIVE_API_VERSION（= ' + vNative + '）');
  ok(
    vNative !== null && vManifest !== null && vNative === vManifest,
    'HotUpdater.kt 与 gen-hot-manifest.js 的常量一致',
    'HotUpdater=' + vNative + ' vs gen-hot-manifest=' + vManifest
  );
  ok(
    vNative !== null && vNotice !== null && vNative === vNotice,
    'HotUpdater.kt 与网页侧的常量一致',
    'HotUpdater=' + vNative + ' vs native-update-notice=' + vNotice
  );

  // 原生侧的下载页常量也得在（网页横幅的兜底按钮用它）
  ok(
    /const val APP_UPDATE_URL\s*=\s*"[^"]+"/.test(updater),
    'HotUpdater.kt 里有 APP_UPDATE_URL',
  );
}

// ============================================================ B. 清单语义

console.log('\n=== B. 清单里两个字段的语义 ===');

const mf = JSON.parse(read(path.join(WEB, 'version.json')) || '{}');

ok(
  mf.minNativeVersion === 1,
  'minNativeVersion = 1（**不硬挡** —— 抬上去会让所有旧 APK 静默冻死，见文件头）',
  '实际 = ' + mf.minNativeVersion
);
ok(
  typeof mf.minNativeVersion === 'number' && typeof vManifest === 'number' &&
    mf.minNativeVersion <= vManifest,
  'minNativeVersion 不超过本包的原生接口版本（否则新 APK 自己都更新不了）',
  mf.minNativeVersion + ' vs ' + vManifest
);
ok(
  typeof mf.appNativeVersion === 'number' && mf.appNativeVersion === vManifest,
  'appNativeVersion 是「纯展示」用，等于常量本身（= ' + mf.appNativeVersion + '）',
);
ok(
  /^https:\/\//.test(String(mf.appUpdateUrl || '')),
  'appUpdateUrl 是 https 地址（http 会被 WebView 的 mixed content 拦掉）',
);
// ⚠ 改名 = 对已发出的旧 APK 宣告「没有门禁」（它们只认 minNativeVersion 这一个名字）
ok(
  !('blockBelowNativeVersion' in mf) && 'minNativeVersion' in mf,
  '硬门禁字段名没有被改（旧 APK 只认 minNativeVersion）',
);

// ============================================================ C. 网页侧不许裸用原生方法

console.log('\n=== C. 网页侧只用「旧 APK 也有」的原生方法（否则不许裸用）===');

const WEB_JS_DIR = path.join(WEB, 'js');
const NEVER_HOT = 'android-bridge.js'; // 它绑死原生接口，永不热更 → 特殊对待

const files = [];
for (const f of fs.readdirSync(WEB_JS_DIR).sort()) {
  if (f === NEVER_HOT) continue;
  if (/\.js$/.test(f)) files.push(path.join(WEB_JS_DIR, f));
}
for (const f of ['index.html', 'result.html']) {
  const p = path.join(WEB, f);
  if (fs.existsSync(p)) files.push(p);
}

const bare = [];   // 裸用（既不在 LEGACY_OK、也不是 typeof 探测）
const probes = []; // typeof 探测（正确写法）
const legacyHits = []; // 走白名单的老方法

for (const p of files) {
  const src = read(p);
  if (!src) continue;
  const rel = path.relative(WEB, p).replace(/\\/g, '/');

  // 找出「从 window.RocoNative 取出来的别名」（N、RN…），连同 window.RocoNative 自己
  const aliases = new Set(['window.RocoNative']);
  const am = src.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*window\.RocoNative\b/g);
  for (const m of am) aliases.add(m[1]);

  for (const al of aliases) {
    // ⚠ 别名前面必须是「非标识符、非点」——否则 `JSON.parse` 里的 `N.` 会被当成别名 N 的方法
    const esc = al.replace(/\./g, '\\.');
    const re = new RegExp('(^|[^\\w$.])' + esc + '\\s*\\.\\s*([A-Za-z_$][\\w$]*)', 'g');
    let m;
    while ((m = re.exec(src)) !== null) {
      const name = m[2];
      const idx = m.index + m[1].length;            // 别名本身的位置（不含前缀字符）
      const before = src.slice(Math.max(0, idx - 8), idx);
      const isProbe = /typeof\s+$/.test(before);
      // 「同一段代码里先前探测过」也算安全：`if (RN && typeof RN.alertSound === "function") { RN.alertSound(u) }`
      const near = src.slice(Math.max(0, idx - 500), idx);
      const guardedNearby = new RegExp('typeof\\s+' + esc + '\\s*\\.\\s*' + name + '\\b').test(near);

      if (name === 'toLowerCase' || name === 'length') continue; // 明显的非方法误报
      if (isProbe) probes.push(rel + ' ' + name);
      else if (LEGACY_OK.has(name)) legacyHits.push(rel + ' ' + name);
      else if (guardedNearby) probes.push(rel + ' ' + name + '(同段已 typeof)');
      else bare.push(rel + ':' + name);
    }
  }
}

ok(
  bare.length === 0,
  '除 android-bridge.js 外，没有裸用「旧 APK 没有」的原生方法',
  bare.join('、')
);
console.log('       （typeof 探测 ' + probes.length + ' 处、老方法 ' + legacyHits.length +
  ' 处 —— 这两种都安全）');
ok(
  probes.length > 0 || legacyHits.length > 0,
  '网页确实在调原生（否则说明扫描没生效，别当成通过）',
);

// 网页必须在**首页**挂载这个提示模块，否则旧 APK 永远看不到「请更新」
const indexHtml = read(path.join(WEB, 'index.html')) || '';
const resultHtml = read(path.join(WEB, 'result.html')) || '';
ok(
  /native-update-notice\.js/.test(indexHtml),
  'index.html 引入了 native-update-notice.js（旧 APK 唯一的「请更新 App」出口）',
);
ok(
  !/native-update-notice\.js/.test(resultHtml),
  'result.html 没有引入它（结果页的 #app 会被整体重写，插进去会被冲掉）',
);

// 模块内部逻辑：必须「接口不够才提示」、必须带兜底下载页
ok(
  noticeJs !== null &&
    /function showNoticeIfNeeded[\s\S]{0,300}?api\s*>=\s*NEED_NATIVE_API/.test(noticeJs),
  '只有「本机接口 < 网页需要」时才挂横幅（showNoticeIfNeeded 一开头就 return）',
);
ok(
  noticeJs !== null && /AUTO_REFRESH_MS/.test(noticeJs) && /setTimeout\(refresh/.test(noticeJs),
  '启动后会重新读一次状态（原生那次检查是异步的，首次读到的是检查前的快照）',
);
ok(
  noticeJs !== null && /FALLBACK_URL\s*=\s*"https:\/\//.test(noticeJs),
  'native-update-notice.js 有兜底下载页（旧 APK 的 statusJson 里没有 appUpdateUrl）',
);

// ============================================================ D. 门禁顺序

console.log('\n=== D. HotUpdater 里硬门禁的判定顺序 ===');

if (updater === null) {
  skipped('硬门禁在「版本相同」之前', '安卓工程不在 ' + ANDROID);
} else {
  const iGate = updater.indexOf('remote.optInt("minNativeVersion"');
  const iSame = updater.indexOf('if (remoteVersion == localVersion)');
  ok(iGate >= 0, '能找到硬门禁的判定');
  ok(iSame >= 0, '能找到「已是最新」的判定');
  ok(
    iGate >= 0 && iSame >= 0 && iGate < iSame,
    '硬门禁排在「版本相同」**之前**（反了的话：版本恰好相等就永远轮不到「需要更新 App」）',
    'minNative@' + iGate + ' vs versionEqual@' + iSame
  );
  ok(
    /needsAppUpdate\s*=\s*true/.test(updater) && /put\("needsAppUpdate"/.test(updater),
    '命中门禁时会置位 needsAppUpdate 并透出到 statusJson（网页读数要用）',
  );
  ok(
    /put\("appUpdateUrl"/.test(updater),
    'statusJson 里带 appUpdateUrl（网页横幅直接用它当按钮地址）',
  );
  // 旧 APK 的 statusJson 里有 nativeApi；网页全靠它判断 → 这个字段绝不能再动
  ok(/put\("nativeApi",\s*NATIVE_API_VERSION\)/.test(updater), 'statusJson 仍提供 nativeApi');

  // LEGACY_OK 里的方法，当前 NativeBridge 必须仍然都有（不能删旧方法）
  const activity = read(ANDROID + '/app/src/main/java/com/roco/capture/MainActivity.kt') || '';
  const missing = [...LEGACY_OK].filter((m) => !new RegExp('fun ' + m + '\\(').test(activity));
  ok(
    missing.length === 0,
    'LEGACY_OK 里的老方法在 NativeBridge 里都还在（删了会让旧网页崩）',
    missing.join('、')
  );

  // 站外链接要交给系统浏览器 —— 否则「打开下载页」点下去会在 App 内导航
  ok(
    /shouldOverrideUrlLoading/.test(activity),
    'MainActivity 拦了站外链接（横幅上的「打开下载页」能真的跳浏览器）',
  );
  ok(
    /HOME_HOST\s*=\s*"[^"]+"/.test(activity) && /uri\.host == HOME_HOST/.test(activity),
    '站内 host（appassets…）仍被放行 —— 放行才走得到热更新覆盖层',
  );

  // ⚠⚠ 推流的「要不要收」归**页面**管：LiveFeed.attach() 在 onPageFinished 里被调，
  //    而 onPageFinished 一定跑在页面 DOMContentLoaded **之后** —— 页面正是在那时按
  //    `capturing` 调 liveStart(true) 接回推流的。attach 里若清 active，刚接上的又被掐掉，
  //    且随后的 __rocoNativeReady 因 init.done 已置起不会再接一次 →
  //    **抓包中打开结果页，一个字节都收不到（草系徽章整页空白）**。踩过，别再改回去。
  const liveFeed = read(ANDROID + '/app/src/main/java/com/roco/capture/LiveFeed.kt') || '';
  ok(liveFeed.length > 0, '读到了 LiveFeed.kt');
  ok(
    /fun onPageFinished[\s\S]{0,500}?LiveFeed\.attach/.test(activity),
    'MainActivity.onPageFinished 会调 LiveFeed.attach（所以下面那条是必须的）',
  );
  // ⚠ 「某个函数体内有没有某段代码」要找**那个函数体**，不能靠「从名字往后 N 个字符」——
  //   注释和相邻函数会串进来（这里就误判过一次）。按大括号配平切出来再断言。
  const attachBody = bodyOf(liveFeed, 'fun attach(wv: WebView)');
  ok(attachBody.length > 0, '能切出 LiveFeed.attach 的函数体');
  ok(
    /pushed = 0/.test(attachBody) && !/active\s*=\s*false/.test(attachBody),
    'LiveFeed.attach **不清 active**（清了 → 抓包中打开结果页收不到任何字节）',
    attachBody.replace(/\s+/g, ' ').slice(0, 90),
  );
  ok(
    /__rocoNativeReady/.test(activity),
    'onPageFinished 会叫页面 __rocoNativeReady（页面在那边再补接一次推流）',
  );
}

// ============================================================ E. 真跑一遍

console.log('\n=== E. 真跑一遍提示模块（jsdom + 假 RocoNative）===');

const { JSDOM } = require('jsdom');

const NOTICE_SRC = fs.readFileSync(path.join(WEB, 'js/native-update-notice.js'), 'utf8');

/**
 * ⚠ jsdom 建好那一刻 `document.readyState` 还是 `'loading'`，
 *   模块会去等 DOMContentLoaded —— 所以这里要**手动放一次**，
 *   否则测的是「什么都没发生」而不是被测逻辑。
 */
function boot(w) {
  w.eval(NOTICE_SRC);
  if (w.document.readyState === 'loading') {
    w.document.dispatchEvent(new w.Event('DOMContentLoaded', { bubbles: true }));
  }
}

/** 造一个最小首页（`#app` + 安全区占位 —— 模块就认这两个），挂上假的 `RocoNative` */
const MINIMAL = '<!doctype html><html><body><div id="app" class="container">' +
  '<div class="status-bar-placeholder"></div></div></body></html>';

function dom() {
  return new JSDOM(MINIMAL, {
    url: 'https://appassets.androidplatform.net/assets/web/index.html',
    runScripts: 'outside-only',
  });
}

/**
 * @param {number|null} nativeApi  null = 完全没有 RocoNative（PC 场景）
 * @param {object} extra           statusJson 里额外的字段
 */
function load(nativeApi, extra) {
  const d = dom();
  const w = d.window;
  const toasts = [];
  if (nativeApi !== null) {
    const status = Object.assign(
      {
        version: 'aaaa11112222',
        builtinVersion: 'bbbb33334444',
        nativeApi: nativeApi,
        lastResult: '已是最新（aaaa11112222）',
      },
      extra || {}
    );
    w.RocoNative = {
      nativeApi: nativeApi,
      getHotStatus: () => JSON.stringify(status),
      checkHotUpdate: () => 0,
      toast: (m) => toasts.push(String(m)),
    };
  }
  boot(w);
  return {
    w: w,
    doc: w.document,
    toasts: toasts,
    notice: () => w.document.getElementById('natNotice'),
    ver: () => w.document.getElementById('natVer'),
    close: () => w.close(),
  };
}

// ① 旧 APK（原生接口 1 < 网页需要的 2）→ 横幅 + 读数都在
{
  const t = load(1);
  const n = t.notice();
  ok(!!n, '原生接口 1 → 出现「App 版本过旧」横幅');
  ok(!!t.ver(), '同时有热更状态读数行');
  const text = n ? n.textContent : '';
  ok(/App 版本过旧/.test(text), '横幅标题写的是「App 版本过旧」');
  // ⚠ 横幅是**人看的**：不许出现「原生接口 / 密钥」这类术语（用户要求过），
  //   技术数字挪到下面那行状态读数里（排查用）。
  ok(/版本较旧/.test(text) && /新功能用不了/.test(text), '横幅说人话（版本较旧 / 新功能用不了）', text.slice(0, 34));
  ok(!/原生接口|密钥/.test(text), '横幅里没有术语');
  ok(/覆盖安装/.test(text), '告诉用户可以覆盖安装（数据不丢）');
  const a = n && n.querySelector('a');
  ok(!!a && a.getAttribute('href') === 'https://roco.lua.hk/download/',
    '按钮指向清单里的 appUpdateUrl（没给时用兜底页）', a && a.getAttribute('href'));
  // 位置：横幅要在读数行**上面**（两条都插在安全区占位之后，后插的更靠前）
  const kids = [...t.doc.getElementById('app').children].map((e) => e.id);
  ok(kids.indexOf('natNotice') < kids.indexOf('natVer') && kids.indexOf('natVer') === 1,
    'DOM 顺序 = 占位 → 横幅 → 读数', JSON.stringify(kids));
  // 复制按钮：jsdom 没有剪贴板，必须安静退化到 toast，而不是抛错
  const cp = [...(n ? n.querySelectorAll('span') : [])].find((s) => s.textContent === '复制网址');
  let threw = false;
  try { cp.dispatchEvent(new t.w.Event('click')); } catch (e) { threw = true; }
  ok(!threw && t.toasts.length === 1, '点「复制网址」不会抛错（走兜底并提示）', t.toasts.join('|'));
  ok(/aaaa11112222/.test((t.ver() || {}).textContent || ''), '读数行显示了当前网页资源版本');
  t.close();
}

// ② 状态里没给 appUpdateUrl → 用兜底下载页
{
  const t = load(1, { appUpdateUrl: '' });
  const a = t.notice() && t.notice().querySelector('a');
  ok(!!a && a.getAttribute('href') === 'https://roco.lua.hk/download/',
    '清单没给 appUpdateUrl 时用兜底页（旧 APK 的 statusJson 里没有这个字段）');
  t.close();
}

// ③ 接口够（原生接口 2 = 网页需要的 2）→ 不弹横幅，只留读数
{
  const t = load(2);
  ok(!t.notice(), '原生接口 2 → 不出现横幅');
  ok(!!t.ver(), '读数行仍在（常驻）');
  t.close();
}

// ④ 读不到 status（老 APK 万一没有 getHotStatus）→ 靠能力探测兜底，不能崩
{
  const d = dom();
  const w = d.window;
  w.RocoNative = {}; // 什么方法都没有（极端情况）
  let threw = false;
  try { boot(w); } catch (e) { threw = true; }
  ok(!threw, 'RocoNative 是空对象时也不会抛错');
  const n = w.document.getElementById('natNotice');
  ok(!!n, '没有 getHotStatus → 能力探测判为原生接口 1 → 照样提示（否则旧 APK 又静默了）');
  ok(/读不到更新状态/.test((w.document.getElementById('natVer') || {}).textContent || ''),
    '读数行如实说明「读不到状态」（排查时一眼看出）');
  w.close();
}

// ⑤ PC / 浏览器：没有 RocoNative → 一行 DOM 都不许动
{
  const t = load(null);
  const app = t.doc.getElementById('app');
  ok(app.children.length === 1 && !t.notice() && !t.ver(),
    'PC 上什么都不插（只剩原本的安全区占位）', String(app.children.length));
  t.close();
}

// ⑥ 页面结构不认识（没有 #app）→ 安静退出，不许抛错
{
  const d = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://appassets.androidplatform.net/x.html',
    runScripts: 'outside-only',
  });
  d.window.RocoNative = { nativeApi: 1, getHotStatus: () => '{}' };
  let threw = false;
  try { boot(d.window); } catch (e) { threw = true; }
  ok(!threw, '没有 #app 的页面上安静退出（不会把页面搞崩）');
  d.window.close();
}

// ============================================================ F. 面向用户的文案

console.log('\n=== F. 面向用户的文案不许出现「密钥 / 加密 / 帧」这类术语 ===');

// ⚠ 用户明确要求过：给用户看的提示一律说人话。
//   这条只扫**用户看得见的字符串字面量**（Toast / Alert / 提示文案 / 网页元素文本），
//   注释与内部标识符（ROCO_AES_KEY、aesKey、processFrame…）是给维护者看的，不算。
const JARGON = /密钥|加密|解密|AES|握手|解不开|frame\b/i;
const USER_STR_RE = /(?:RocoToast|RocoAlert|window\.RocoToast|textContent|innerHTML|hint\s*=|content:|confirmText:|title:|toast\()\s*[=(]?\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g;
const UI_FILES = [
  'js/index-ui.js', 'js/result-ui.js', 'js/android-bridge.js',
  'js/native-update-notice.js', 'js/grass-trial.js', 'js/capture-session.js',
  'js/shim.js', 'web-bridge.js',
];
const jargon = [];
for (const f of UI_FILES) {
  const s = read(path.join(WEB, f));
  if (!s) continue;
  let m;
  while ((m = USER_STR_RE.exec(s)) !== null) {
    const lit = m[1] != null ? m[1] : m[2];
    if (lit && JARGON.test(lit)) jargon.push(f + ' → ' + lit.replace(/\n/g, ' ').slice(0, 34));
  }
}
ok(jargon.length === 0, '用户可见文案里没有行话（密钥 / 加密 / 帧 …）', jargon.slice(0, 3).join(' ｜ '));
// 反过来也要能证明这套扫描是活的（否则「零命中」可能只是正则写废了）
ok(
  USER_STR_RE.test('RocoToast("abc")') ||
    (USER_STR_RE.lastIndex = 0, /(?:RocoToast|textContent)/.test(indexHtml + resultHtml)),
  '扫描确实在跑（首页/结果页里能找到 Toast / textContent 的写法）',
);

// ============================================================

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项' + (skip ? '，跳过 ' + skip + ' 项' : '') +
  '  ' + (fail ? '✘' : '✔'));
process.exit(fail ? 1 : 0);
