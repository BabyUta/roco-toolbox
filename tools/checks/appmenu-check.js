/**
 * 右上角菜单 检查（appmenu-check）
 *
 * 管什么：
 *   A. js/app-menu.js 的源码契约 —— 面板挂 body、点外部 / Esc 关闭、aria、内联 SVG（不引图片）
 *   B. 真跑一遍（jsdom + result.html）—— 导航栏接上了菜单、旧的并排按钮没了、
 *      展开 / 收起 / 点外部 / Esc / 焦点回位、条目类（danger / on / href）、
 *      分组函数「每次打开现算」
 *   C. 首页侧契约 —— #headerActions 与 script 都在，index-ui 把菜单挂进页头，
 *      草系开关项读的是 GT.isActive()（不是写死的）
 *   D. 「清空 / 重载」只有**一份实现** —— 动作住在 app-menu.js，
 *      两个 UI 文件里不许再出现 localStorage.clear()
 *   E. 样式 —— .app-menu* 有样式；手机端尺寸在 android-mobile.css 里
 *
 * ⚠ 同一个进程里只开**一个** JSDOM（第二个实例的外部脚本一律加载失败，
 *   见 grasstab-check.js 头部的坑③）→ result.html 真跑，index.html 只做静态断言。
 *
 * 跑法：node appmenu-check.js
 *   NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { WEB, fixture } = require('./paths');

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } };

const MENU = read(path.join(WEB, 'js/app-menu.js')) || '';
const INDEX_UI = read(path.join(WEB, 'js/index-ui.js')) || '';
const RESULT_UI = read(path.join(WEB, 'js/result-ui.js')) || '';
const INDEX_HTML = read(path.join(WEB, 'index.html')) || '';
const RESULT_HTML = read(path.join(WEB, 'result.html')) || '';
const CSS = read(path.join(WEB, 'css/style.css')) || '';
const CSS_MOBILE = read(path.join(WEB, 'css/android-mobile.css')) || '';

let pass = 0, fail = 0;
const errs = [];
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  -> ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  -> ' + e : '')); } };

// ⚠ 「函数体里有没有某段代码」不能写成「从名字往后 N 个字符」—— 注释和相邻函数会串进来
//   （这个坑在 nativeapi-check / androidbridge-check 里各踩过一次）。这里按大括号配平切。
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
const stripComments = (s) => String(s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

// ============================================================ A
console.log('=== A. app-menu.js 源码契约 ===');
ok(MENU.length > 0, '读到了 js/app-menu.js');
ok(/document\.body\.appendChild\(nav\)/.test(MENU),
  '面板挂到 document.body（页头/导航栏带 overflow 时不会被裁掉）');
ok(/position:fixed/.test(CSS) && /\.app-menu\{[\s\S]*?position:fixed/.test(CSS),
  '面板用 position:fixed 贴按钮摆');
ok(/addEventListener\("pointerdown"/.test(MENU), '点面板外收起（pointerdown 捕获）');
ok(/e\.key === "Escape"/.test(MENU), 'Esc 收起');
ok(/close\(true\)/.test(MENU), '收起后把焦点还给触发按钮');
ok(/aria-expanded/.test(MENU) && /aria-haspopup/.test(MENU) && /role", "menu"/.test(MENU),
  '带 aria-expanded / aria-haspopup / role=menu');
ok(/window\.addEventListener\("resize"/.test(MENU) && /"scroll"/.test(MENU),
  '窗口 resize / 页面滚动时重新贴一次位置');
// 图标必须内联：不引任何图片文件，热更新体积不涨
ok(!/\.(png|jpg|jpeg|webp|gif)['"\)]/.test(MENU), 'app-menu.js 里没有引用任何图片文件');
ok(/<svg class="app-menu-ico"/.test(MENU), '图标是内联 SVG');
// 外链渲染成 <a target="_blank">：安卓 WebView 里由原生交给系统浏览器
ok(/target="_blank" rel="noopener noreferrer"/.test(MENU), '外链渲染成 target=_blank 的 <a>（安卓交给系统浏览器）');
// 分组可以是函数 → 打开那一刻现算
ok(/typeof getGroups === "function" \? getGroups\(\) : getGroups/.test(MENU),
  '分组可以是函数，打开面板时才求值（开关状态不会过期）');

// ============================================================ B
const raw = read(fixture('sample.json'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' };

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
  vc.on('jsdomError', (e) => {
    const m = String(e.message);
    if (m.indexOf('gao.gs') >= 0) return;   // 页面上那行外部统计脚本，jsdom 连不上外网属常态
    if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0 && m.indexOf('EventSource') < 0) {
      errs.push(m.slice(0, 140));
    }
  });
  const dom = new JSDOM(RESULT_HTML, {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable',
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { try { if (raw) win.localStorage.setItem('EXPORT_JSON', raw); } catch (e) { /* 忽略 */ } },
  });
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    const w = dom.window;
    if ((w.Roco && w.Roco.captureSession && w.RocoAppMenu) || ticks > 60) {
      clearInterval(timer);
      setTimeout(() => { try { run(w); } catch (e) { console.log('  FAIL 运行期异常: ' + e.message); fail++; } finally { srv.close(); done(); } }, 200);
    }
  }, 200);
});

function run(win) {
  const d = win.document;
  const q = (s) => d.querySelector(s);
  const qa = (s) => [...d.querySelectorAll(s)];
  const click = (el) => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  const outside = (el) => el.dispatchEvent(new win.Event('pointerdown', { bubbles: true }));
  const panel = () => d.getElementById('rocoAppMenu');
  const M = win.RocoAppMenu;

  console.log('\n=== B. 结果页真跑一遍 ===');
  ok(!!M, 'window.RocoAppMenu 已加载');

  const trigger = q('.nav-right .app-menu-btn');
  ok(!!trigger, '导航栏右侧有菜单按钮 .app-menu-btn');
  ok(!q('.nav-right .btn-clear-all') && !q('.nav-right .btn-reload'),
    '原来的「清空 / 重载」并排按钮已经不在导航栏里');
  ok(!panel(), '初始状态面板是收起的');
  ok(trigger && trigger.getAttribute('aria-expanded') === 'false', '初始 aria-expanded=false');

  // ---- 展开
  click(trigger);
  const p1 = panel();
  ok(!!p1, '点一下按钮，面板出现');
  ok(!!p1 && d.body.contains(p1) && p1.parentNode === d.body, '面板挂在 body 上（不是导航栏里）');
  ok(!!p1 && p1.className.indexOf('app-menu') >= 0 && p1.getAttribute('role') === 'menu',
    '面板是 .app-menu / role=menu');
  ok(trigger.getAttribute('aria-expanded') === 'true', '展开后 aria-expanded=true');
  ok(!!p1 && /px/.test(p1.style.top) && /px/.test(p1.style.right), '面板位置跟按钮算过了（top/right 是 px）',
    p1 ? p1.style.top + ' / ' + p1.style.right : '-');

  // ---- 内容：分组 + 双列 + 条目
  ok(!!p1 && qa('.app-menu__group').length >= 2, '至少两组（数据 / 帮助）',
    p1 ? String(qa('.app-menu__group').length) : '-');
  ok(!!p1 && qa('.app-menu__label').length >= 2, '每组有组名 .app-menu__label');
  ok(!!p1 && qa('.app-menu__grid').length >= 2 && /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/.test(CSS),
    '组内是两列网格 .app-menu__grid');
  const txt = p1 ? p1.textContent : '';
  ok(/重载/.test(txt), '有「重载」');
  ok(/清空/.test(txt), '有「清空」');
  ok(/功能介绍/.test(txt) && /下载/.test(txt), '有「功能介绍 / 下载」');
  ok(!/密钥|加密|解密|AES|握手|解不开/.test(txt), '菜单文案里没有行话（用户看得懂）', txt.replace(/\s+/g, '').slice(0, 40));
  const clearItem = qa('.app-menu__item').filter((el) => /清空/.test(el.textContent))[0];
  ok(!!clearItem && clearItem.className.indexOf('is-danger') >= 0, '「清空」是警示色（is-danger）');
  const links = qa('.app-menu__item[target="_blank"]');
  ok(links.length >= 2, '「功能介绍 / 下载」是 target=_blank 的链接（安卓交给系统浏览器）', String(links.length));

  // ---- 点面板内部不该收起
  outside(p1);
  ok(!!panel(), '点面板自己不会收起');

  // ---- 点外部收起
  outside(q('.nav-bar') || d.body);
  ok(!panel(), '点面板外收起');
  ok(trigger.getAttribute('aria-expanded') === 'false', '收起后 aria-expanded=false');

  // ---- Esc 收起 + 焦点回位
  click(trigger);
  ok(!!panel(), '再点一次又展开');
  d.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok(!panel(), '按 Esc 收起');
  ok(d.activeElement === trigger, 'Esc 之后焦点回到触发按钮');

  // ---- 条目被点击 → 先收起、再执行 run
  // ⚠ 「自定义挂载点」那组断言（mount 到别处、分组函数每次重算）故意放到**最后**跑：
  //   app-menu.js 的 trigger / getGroups 是**模块级单例**（同一时刻只可能有一个菜单开着），
  //   测试里另挂一个菜单会把它们抢过去 —— 放最后就不影响前面那些用真菜单的断言。

  // ---- 共用动作
  console.log('\n=== B3. 共用动作 ===');
  ok(typeof M.clearAllBrowserData === 'function' && typeof M.confirmClearAll === 'function',
    '清空动作挂在 RocoAppMenu 上（首页 + 结果页同一份）');
  const clearBody = stripComments(bodyOf(MENU, 'function clearAllBrowserData()'));
  ok(/localStorage\.clear\(\)/.test(clearBody) && /sessionStorage\.clear\(\)/.test(clearBody),
    '清空包含 localStorage + sessionStorage');
  ok(/RocoBigStore/.test(clearBody), '清空也要处理 IndexedDB（大导出整份躺在那儿）');
  ok(/BS\.clear\(\)[\s\S]*wipeLocal\(\)/.test(clearBody),
    '先等 IndexedDB 删完再清 localStorage（否则刷新后又被恢复回来）');
  ok(typeof M.importJsonToResult === 'function' && typeof M.pickJsonFile === 'function',
    '「导入 JSON」也在共用模块里（首页用）');

  // ============================================================ C
  console.log('\n=== C. 首页侧契约（静态）===');
  ok(/id="headerActions"/.test(INDEX_HTML), 'index.html 页头右侧有 #headerActions 容器');
  ok(/id="btnDonate"/.test(INDEX_HTML), '打赏按钮还在（收在 #headerActions 里）');
  ok(/<script src="\.\/js\/app-menu\.js\?v=\d+"><\/script>/.test(INDEX_HTML), 'index.html 加载了 app-menu.js');
  ok(/<script src="\.\/js\/app-menu\.js\?v=\d+"><\/script>/.test(RESULT_HTML), 'result.html 也加载了 app-menu.js');
  ok(/function mountAppMenu\(\)/.test(INDEX_UI), 'index-ui.js 有 mountAppMenu()');
  ok(/\$\("headerActions"\)/.test(INDEX_UI), '首页把菜单挂进 #headerActions');
  ok(/GT\.isActive\(\)/.test(INDEX_UI) && /草系徽章模式/.test(INDEX_UI),
    '菜单里的「草系徽章模式」读的是 GT.isActive()（不是写死一份数组）');
  ok(/\bopenDonate\b/.test(INDEX_UI) && (INDEX_UI.match(/openDonate/g) || []).length >= 3,
    '打赏只有一份实现（页头那颗心与菜单项共用 openDonate）');
  ok(/function mountMenu\(\)/.test(RESULT_UI) && /appEl\.querySelector\("#navRight"\)/.test(RESULT_UI),
    'result-ui.js 有 mountMenu() 并挂到 #navRight');
  ok(/mountMenu\(\);\s*\/\/ 导航栏被重建了/.test(RESULT_UI.replace(/\n/g, '')),
    '每次 render() 重建导航栏后都会重挂菜单');

  // ============================================================ D
  console.log('\n=== D. 「清空 / 重载」只有一份实现 ===');
  ok(!/localStorage\.clear\(\)/.test(stripComments(RESULT_UI)),
    'result-ui.js 里不再自己清 localStorage（只转发给 app-menu.js）');
  ok(!/localStorage\.clear\(\)/.test(stripComments(INDEX_UI)),
    'index-ui.js 里也没有第二份清空实现');
  ok(/window\.RocoAppMenu \? window\.RocoAppMenu\.clearAllBrowserData/.test(RESULT_UI),
    'result-ui 的 clearAllBrowserData 是转发（_resultUi 出口仍然可用）');

  // ============================================================ E
  console.log('\n=== E. 样式 ===');
  ['\\.app-menu-btn', '\\.app-menu\\{', '\\.app-menu__group', '\\.app-menu__label',
    '\\.app-menu__grid', '\\.app-menu__item', '\\.app-menu__text'].forEach((re) => {
    ok(new RegExp(re.replace('\\{', '\\s*\\{')).test(CSS), '有样式 ' + re.replace('\\\\', ''));
  });
  ok(/\.app-menu\{[\s\S]{0,400}?z-index:950/.test(CSS),
    '面板 z-index 低于弹窗(999) —— 弹窗永远盖在菜单上面');
  ok(/\.nav-right \.app-menu-btn/.test(CSS_MOBILE) && /\.app-menu__item[\s\S]{0,160}?min-height/.test(CSS_MOBILE),
    '手机端给菜单按钮与条目抬了尺寸（触控目标够大）');
  ok(/background-image:none/.test(bodyOf(CSS, '@media (min-width: 60rem)')),
    '60rem 的毛玻璃导航栏显式清掉了那层不透明渐变（否则透不出背景）');

  // ============================================================ F
  console.log('\n=== F. 更新记录（菜单「更新记录」）===');
  const CHANGELOG = read(path.join(WEB, 'data/changelog.js')) || '';
  ok(CHANGELOG.length > 0, '读到了 data/changelog.js');
  const CL = win.Roco && win.Roco.CHANGELOG;
  ok(!!CL && Array.isArray(CL.entries) && CL.entries.length > 0,
    '数据文件在页面里加载成功（window.Roco.CHANGELOG）', CL ? CL.entries.length + ' 条' : '-');
  ok(!!CL && /^v?\d/.test(String(CL.current || "")), '带一个版本号 current', CL ? CL.current : '-');
  const entries = (CL && CL.entries) || [];
  ok(entries.every((e, i, a) => i === 0 || String(a[i - 1].date) >= String(e.date)),
    '按日期倒序（新的在上面）');
  ok(entries.every((e) => e && e.date && e.title && Array.isArray(e.items) && e.items.length),
    '每条都有 date / title / items，且 items 不为空');
  // 文案也是给玩家看的 —— 不许出现实现细节
  const clogText = entries.map((e) => (e.title || "") + "|" + (e.items || []).join("|")).join("|");
  ok(!/密钥|加密|解密|AES|握手|解不开|回调|字段|帧/.test(clogText),
    '更新记录文案里没有行话（说人话）');
  // ⚠⚠ 用户明确提过一次：更新记录是给**玩家**看的，不要写「代码注释重写」「新增一只新精灵的
  //   做法说明」这种面向维护者的条目 —— 判据是「玩家点开网页，他能不能看出这件事发生了？」
  const DEV_RE = /注释|重构|脚本|源码|代码|函数|组件|仓库|打包|上线包|单元测试|自检|引擎|解包|数据结构|字段|调试|编译|接口|回调|协议|做法|维护/;
  const devHits = [];
  entries.forEach((e) => {
    (e.items || []).forEach((t) => { if (DEV_RE.test(t)) devHits.push(e.date + " → " + t.slice(0, 26)); });
  });
  ok(devHits.length === 0,
    '只写玩家能感知到的变化（没有 注释 / 脚本 / 源码 / 引擎 / 做法 这类维护者向的条目）',
    devHits.slice(0, 3).join(" ｜ "));
  ok(entries.length >= 8, '历史条目至少 8 条（从建站到现在）', String(entries.length));

  // 菜单项 + 点开
  click(trigger);
  const helpItems = [...panel().querySelectorAll(".app-menu__item")];
  const clogItem = helpItems.filter((el) => /更新记录/.test(el.textContent))[0];
  ok(!!clogItem, '结果页菜单里有「更新记录」', helpItems.map((e) => e.textContent).join("/"));
  click(clogItem);
  ok(!panel(), '点「更新记录」后菜单先收起');
  const modal = d.getElementById("rocoChangeLog");
  ok(!!modal && !!modal.querySelector(".clog.modal-content"), '弹出更新记录弹窗');
  ok(!!modal && modal.querySelectorAll(".clog-item").length === entries.length,
    '弹窗里每条历史一个 .clog-item', modal ? String(modal.querySelectorAll(".clog-item").length) : "-");
  ok(!!modal && /更新记录/.test(modal.querySelector(".clog-title").textContent), '弹窗标题是「更新记录」');
  ok(!!modal && /知道了/.test(modal.textContent), '底部有「知道了」按钮');
  ok(!!modal && !!modal.querySelector(".btn-modal-close"), '「知道了」用的是页面既有的按钮样式');
  {
    // ⚠ 别把日期/版本号写死 —— 每发一版就会过期一次（原来写的 2026-10-08 / v4.1.0 已经过期过一回了）。
    //   判据改成「和**数据自己**比」：弹窗第一条要长成 entries[0] 的样子，且 entries[0] 是最新的那条。
    const first = modal.querySelector(".clog-item");
    const txt = (first || {}).textContent || "";
    const top = entries[0] || {};
    ok(!!top.date && txt.indexOf(String(top.date)) >= 0 && (!top.tag || txt.indexOf(top.tag) >= 0),
      '第一条就是最新那次更新（日期 + 版本号徽章）',
      txt.replace(/\s+/g, " ").slice(0, 30));
    ok(!!top.tag && top.tag === (CL && CL.current),
      '最新一条的版本号 = 页头徽章显示的版本号（加条目时两处一起改）',
      (top.tag || "-") + " / " + ((CL && CL.current) || "-"));
  }
  // 三种关法都要能关
  // ⚠ 每开一次都要**重新展开菜单再点条目**：点条目会先收起菜单（这是设计），
  //   菜单收起后 panel() 是 null，直接 querySelectorAll 会抛错。
  function openClogFromMenu() {
    if (!panel()) click(trigger);
    const it = [...panel().querySelectorAll(".app-menu__item")]
      .filter((el) => /更新记录/.test(el.textContent))[0];
    click(it);
  }
  d.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  ok(!d.getElementById("rocoChangeLog"), "Esc 关闭");
  openClogFromMenu();
  ok(!!d.getElementById("rocoChangeLog"), "再开一次");
  click(d.getElementById("rocoChangeLog").querySelector(".btn-modal-close"));
  ok(!d.getElementById("rocoChangeLog"), "点「知道了」关闭");
  openClogFromMenu();
  click(d.getElementById("rocoChangeLog"));      // 点遮罩本身
  ok(!d.getElementById("rocoChangeLog"), "点弹窗外（遮罩）关闭");

  // 版本号只有一处真源
  ok(/id="appMeta"/.test(INDEX_HTML), 'index.html 的版本徽章带 id="appMeta"（好让脚本填）');
  ok(/Roco\.CHANGELOG[\s\S]{0,80}?current/.test(INDEX_UI) && /appMeta/.test(INDEX_UI),
    '首页版本徽章从 R.CHANGELOG.current 取（别在 HTML 里手改版本号）');
  ok(/<script src="\.\/data\/changelog\.js\?v=\d+"><\/script>/.test(INDEX_HTML),
    'index.html 加载了 data/changelog.js');
  ok(/<script src="\.\/data\/changelog\.js\?v=\d+"><\/script>/.test(RESULT_HTML),
    'result.html 也加载了 data/changelog.js');
  ok(/data\/changelog\.js/.test(read(path.join(__dirname, 'bump-v.js')) || ""),
    'bump-v.js 的 ASSETS 里有 data/changelog.js（漏了 → 改了记录页面还读旧缓存）');
  ['.clog.modal-content', '.clog-item', '.clog-list', '.clog-tag'].forEach((sel) => {
    ok(CSS.indexOf(sel) >= 0, '有样式 ' + sel);
  });
  ok(/max-height:\s*min\(80vh/.test(CSS) && /\.clog-body\{[\s\S]{0,120}?overflow-y:auto/.test(CSS),
    '弹窗限高、内容自己滚（记录长了不会把按钮顶出屏幕）');

  // ============================================================ G
  console.log('\n=== G. 功能介绍页（web/about.html）===');
  const ABOUT = read(path.join(WEB, 'about.html')) || "";
  ok(ABOUT.length > 0, '项目里有 web/about.html（以后跟 web-dist 一起上线）');
  ok(/type="text\/markdown"/.test(ABOUT) && /marked\.parse/.test(ABOUT),
    '还是原来那套：Markdown 源文本 + 前端渲染（改文案只动那一段）');
  ["草系徽章", "安卓端", "右上角菜单", "更新记录", "八个板块"].forEach((k) => {
    ok(ABOUT.indexOf(k) >= 0, '介绍里提到了「' + k + '」');
  });
  ok(/roco\.lua\.hk\/download\//.test(ABOUT), '给了下载地址');
  ok(!/七大板块/.test(ABOUT), '不再写着过时的「七大板块」（现在是八个）');

  // ============================================================ H
  //   自定义挂载点：条目行为 / 分组函数每次重算。
  //   ⚠ 放**最后**：mount() 会把模块级的 trigger / getGroups 换成这里的探针，
  //     放前面会让后面所有「用真菜单」的断言读到探针那套条目（踩过）。
  console.log('\n=== H. 自定义挂载（条目行为，放最后）===');
  const host = d.createElement("div");
  host.id = "appMenuProbe";
  d.body.appendChild(host);
  let ran = 0;
  let label = "第一版";
  const probe = M.mount(host, function () {
    return [
      { label: "测试组", items: [
        { icon: "doc", text: label, run: function () { ran++; } },
        { icon: "grass", text: "开着", on: true, run: function () { ran++; } },
        { icon: "folder", text: "明文", run: function () { ran++; } },
      ] },
    ];
  });
  ok(!!probe && !!host.querySelector(".app-menu-btn"), "mount() 把按钮挂进了给定容器");
  click(probe);
  ok(!!panel(), "自定义挂载点也能展开");
  const curItems = [...panel().querySelectorAll(".app-menu__item")];
  ok(curItems.length === 3, "三条自定条目都渲染了", String(curItems.length));
  ok(curItems.some((el) => el.className.indexOf("is-on") >= 0), "on:true 的条目带上 is-on（显示成已开启）");
  click(curItems[0]);
  ok(!panel(), "点条目后面板先收起");
  ok(ran === 1, "条目 run() 被调了一次", "ran=" + ran);
  ok(d.activeElement === probe, "条目执行完焦点回到触发按钮");

  // 分组是函数：每次打开现算
  label = "第二版";
  click(probe);
  const t2 = panel() ? panel().textContent : "";
  ok(/第二版/.test(t2) && !/第一版/.test(t2),
    "再打开时重新求值（模式开关状态不会停在页面刚加载时）", t2.replace(/\s+/g, "").slice(0, 20));
  d.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  ok(!panel(), "（收尾）Esc 收起");
  if (host.parentNode) host.parentNode.removeChild(host);

  console.log('\n=== 运行期异常 ===');
  ok(errs.length === 0, '页面无 jsdomError', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');
}

function done() {
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail ? '✘' : '✔'));
  process.exit(fail ? 1 : 0);
}
