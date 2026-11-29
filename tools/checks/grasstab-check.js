/**
 * 草系徽章页签 + 跨页联动 检查（grasstab-check）
 *
 * 管什么：
 *   A. 第 8 个页签「草系徽章」存在，标签 / 计数正确
 *   B. 未抓包 → 无数据（不显示任何个人「已遇见」基线）
 *   C. 图标别名表 iconIds（无官方图 id → 同名 3xxx/5xxx，避免 logo.png）
 *   D. 模式开关改变页面结构（模式条 / 下发区 / 清空按钮）
 *   E. 端到端：喂真实抓包 → 出现「新」角标 + 精灵小卡图标/名字/别名，与模块状态一致
 *   F. 跨页联动：模块重载（= 新页面）后从 localStorage 恢复「模式 + 下发记录 + 已遇见清单」
 *   G. CSS：.gt-* 都有样式；PC 专属规则必须在 @media (min-width:48rem) 里
 *
 * 首页的按钮与「不自动停止」在 grassmode-check.js（必须是独立进程，见下）。
 *
 * 跑法：node grasstab-check.js
 *   NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules
 *
 * ⚠ 三个坑（本脚本已规避，改的时候别踩回去）：
 *   ① 切页签会**重建** tabs-bar → 旧查到的 tab 元素变成游离节点，对它派发 click
 *      不会冒泡到 #app，测试会「什么都没发生」。必须每次重新 querySelector。
 *   ② 页签键是 boxes/eggs/handbooks/gulu/fruits/fashions/topics/grass，
 *      **没有 handbook** 这个键（写错 → querySelector 返回 null → click(null) 静默无效）。
 *   ③ 同一进程里**开不了第二个 JSDOM**：它的外部资源会全部加载失败
 *      （请求到不了服务器，body 全空、window.Roco 是 undefined）。
 *      实测：只要第一个实例做过 pcap 解析，连先 window.close() 都救不回来；
 *      动态插入的 `<script src>` 同样加载不了。
 *      → 所以「跨页」用**内联重执行模块源码**来模拟（同一条契约），
 *        而真正需要两个页面的部分单独成脚本（各自进程里都是「第一个」实例）。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB, fixture } = require('./paths');

const raw = fs.readFileSync(fixture('sample.json'), 'utf8');
const HTML = fs.readFileSync(path.join(WEB, 'result.html'), 'utf8');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' };

// 可选：真实抓包（含「3 选 1」候选 f390 下发帧）。不在就跳过 E/F 段，不计失败。
// capture-trial = 用户「进试炼地图后才抓」的包（候选=圆眼蜘蛛/小灵菇，不含大世界野外精灵）。
const PCAP = [ROOT + '/tools/pcap-cap/dist/capture-trial-20260928.pcap']
  .filter((p) => { try { return fs.existsSync(p); } catch (e) { return false; } })[0];

const MODE_KEY = 'ROCO_GRASS_MODE';
const LIVE_KEY = 'ROCO_GRASS_LIVE';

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

srv.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    const m = String(e.message);
    // gao.gs 是页面上那行**外部统计脚本**（<script async src="https://gao.gs/...">）。
    // jsdom 里连不上外网、报「Could not load script」是常态，不是页面缺陷；
    // ⚠ 只放行这一个**外部** host —— 本地脚本加载失败（拼错名字之类）必须报出来。
    if (m.indexOf('gao.gs') >= 0) return;
    if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0 && m.indexOf('EventSource') < 0) errs.push(m.slice(0, 140));
  });
  const dom = new JSDOM(HTML, {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { try { win.localStorage.setItem('EXPORT_JSON', raw); } catch (e) { /* 忽略 */ } },
  });
  // ⚠ 就绪信号必须**轮询**：固定 setTimeout 在慢的时候会假失败
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    const w = dom.window;
    if ((w.Roco && w.Roco.grassTrial) || ticks > 50) { clearInterval(timer); setTimeout(() => run(w), 200); }
  }, 200);
});

function run(win) {
  const d = win.document;
  const q = (s) => d.querySelector(s);
  const qa = (s) => [...d.querySelectorAll(s)];
  const click = (el) => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  const tabOf = (k) => qa('.tabs-bar .tab-item').find((t) => t.getAttribute('data-tab') === k);
  const goto = (k) => click(tabOf(k));           // ⚠ 每次重新查，见坑①
  const R = win.Roco;
  const GT = R && R.grassTrial;

  // ---------------------------------------------------------------- A
  console.log('=== A. 页签 ===');
  ok(qa('.tabs-bar .tab-item').length === 8, '结果页 8 个 tab', String(qa('.tabs-bar .tab-item').length));
  ok(!!tabOf('grass'), '存在 data-tab="grass"');
  ok(/草系徽章/.test((tabOf('grass') || {}).textContent || ''), '标签是「草系徽章」');
  ok(!!GT, 'Roco.grassTrial 已加载');
  ok(R.GRASS_TRIAL && R.GRASS_TRIAL.regionNames && Object.keys(R.GRASS_TRIAL.regionNames).length === 3,
    '静态数据含 3 个地区名映射（不是个人已遇见基线）');
  ok(!R.GRASS_TRIAL.regions, '静态数据**不含** regions（个人已遇见不打包进基线）');
  // events：试炼事件 id → petbase（「3 选 1」候选是按事件 id 下发的，必须能换算）
  const evm0 = R.GRASS_TRIAL && R.GRASS_TRIAL.events;
  ok(!!evm0 && Object.keys(evm0).length > 1000, '静态数据带 events 映射表（事件 id → petbase）',
    evm0 ? Object.keys(evm0).length + ' 条' : '-');
  ok(evm0 && evm0[110114] === 3367 && evm0[100155] === 3606 && evm0[100037] === 3145,
    'events 抽样正确（110114 嘟嘟煲 / 100155 画精灵 / 100037 小灵菇）',
    evm0 ? [evm0[110114], evm0[100155], evm0[100037]].join(',') : '-');
  // 小 boss 关的候选走「事件」类别（200001~200022），换算出来的就是它们的**首领形态 id**（8xxx）
  // ⚠ 这里以前是 5005 / 5001 / 5018 —— 那是「按名字取第一个」猜出来的**普通形态**，
  //   而服务器清单里记的是首领形态（8108 / 8113 / 8112），猜出来的 id 跟清单对不上，
  //   于是小 boss 打赢了也一直显示「没遇见过」。换算已改成精确链路（见 gen-grass-trial.js）。
  ok(evm0 && evm0[200005] === 8108 && evm0[200012] === 8113 && evm0[200010] === 8112,
    'events 含小 boss 关（200005 奇丽果 / 200012 钻石蜗 / 200010 风暴战犬 → 8xxx 首领形态）',
    evm0 ? [evm0[200005], evm0[200012], evm0[200010]].join(',') : '-');
  // ★★ 同名不同形态必须换算到**各自**的形态 id —— 这是「识别不了多形态」的根因断言。
  //   旧做法按名字取第一个：110157 与 110158 都是迷你乌 → 都变成 3537、100005 与 100067 都变成 3017。
  ok(evm0 && evm0[110157] === 3537 && evm0[110158] === 3540,
    '同名两形态各自换算（迷你乌 110157→3537 极昼 / 110158→3540 极夜）',
    evm0 ? [evm0[110157], evm0[110158]].join(',') : '-');
  ok(evm0 && evm0[100005] === 3017 && evm0[100067] === 3297,
    '同名两形态各自换算（蹦蹦种子 100005→3017 海神球 / 100067→3297 彩玉球）',
    evm0 ? [evm0[100005], evm0[100067]].join(',') : '-');
  // 形态名表：只收「同名多形态」的，且滤掉内部命名
  const pf0 = R.GRASS_TRIAL && R.GRASS_TRIAL.petForms;
  ok(!!pf0 && pf0[3537] === '极昼' && pf0[3540] === '极夜' && pf0[3017] === '海神球',
    '静态数据带形态名表 petForms（迷你乌 极昼/极夜、蹦蹦种子 海神球）',
    pf0 ? Object.keys(pf0).length + ' 条' : '-');
  ok(!!pf0 && !pf0[8108] && !Object.keys(pf0).some((k) => /首领|试炼|徽章|专属/.test(pf0[k])),
    '形态名表滤掉了内部命名（首领形态 / 领地试炼用等，那是配置表的分类不是玩家语言）');
  const evn0 = R.GRASS_TRIAL && R.GRASS_TRIAL.eventNames;
  ok(evn0 && evn0[700000] === '魔力之源',
    'eventNames 含非精灵选项（700000 魔力之源 = 补给点）', evn0 ? evn0[700000] : '-');
  // levelLog：节点等级 → 地区（结算帧不带地区，靠它反推）
  const ll0 = R.GRASS_TRIAL && R.GRASS_TRIAL.levelLog;
  ok(!!ll0 && ll0[40] === 100 && ll0[45] === 100, 'levelLog：Lv40~45 → log100 索米亚',
    ll0 ? ll0[40] + ',' + ll0[45] : '-');
  ok(ll0 && ll0[46] === 101 && ll0[55] === 101, 'levelLog：Lv46~55 → log101 巨石阵');
  ok(ll0 && ll0[56] === 102 && ll0[65] === 102, 'levelLog：Lv56~65 → log102 普拉塔');
  ok(ll0 && Object.keys(ll0).every((k) => [100, 101, 102].indexOf(ll0[k]) >= 0),
    'levelLog 的值只有 100/101/102');

  // ---------------------------------------------------------------- B
  console.log('\n=== B. 未抓包 → 无数据（不显示任何个人基线）===');
  goto('grass');
  ok(!!q('.gt-bar'), '渲染出模式条 .gt-bar');
  ok(/未开启/.test((q('.gt-bar') || {}).textContent || ''), '未开模式时提示「未开启」');
  ok(!!q('.gt-tip'), '未抓包时提示「还没有你的数据」');
  ok(/还没有你的数据/.test((q('.gt-tip') || {}).textContent || ''), '提示文案是「还没有你的数据」');
  const stats = qa('.gt-stat');
  ok(stats.length === 1, '统计区只有 1 条「暂无数据」（不是 3 个地区的个人数据）', String(stats.length));
  ok(/暂无数据/.test((stats[0] || {}).textContent || ''), '统计条显示「暂无数据」');
  ok(qa('.gt-section').length === 0, '没有「已遇见」分组（个人数据不显示）');
  ok(qa('.gt-cell').length === 0, '没有任何精灵小卡（个人数据不显示）');

  // -------- B2. 顶部导航栏：右上角菜单 + 不再有「未读取到数据」浮层 --------
  //   用户：「因为有了顶部导航栏的重载所以当前页面未读取到数据这个模块可以删除了」
  //   2026-10-08 又改了一次：原来并排在导航栏右侧的「清空 / 重载」两个按钮
  //   收进了右上角菜单（☰，js/app-menu.js）—— 首页和结果页同一套入口。
  //   菜单结构本身在 appmenu-check.js 里验，这里只确认导航栏接上了它。
  ok(!q('#roco-empty-tip-bar'), '没有「当前页面未读取到数据」浮层（已删，菜单里的「重载」能替代它）');
  ok(!!q('.nav-right'), '导航栏右侧有 .nav-right 容器');
  const menuBtn = q('.nav-right .app-menu-btn');
  ok(!!menuBtn, '右上角菜单按钮挂在 .nav-right 里');
  ok(!q('.nav-right .btn-clear-all') && !q('.nav-right .btn-reload'),
    '「清空 / 重载」不再并排占着导航栏（已收进菜单）');
  {
    // ⚠ 面板是「点开才有」的（挂到 body、用完就删）→ 断言前得先点一下，再收起来，
    //   否则后面对 .nav-right / 状态栏的断言会被一个开着的浮层影响。
    click(menuBtn);
    const menu = d.getElementById('rocoAppMenu');
    ok(!!menu && menu.parentNode === d.body, '菜单面板已挂到 body 上（id=rocoAppMenu）');
    const text = (menu || {}).textContent || '';
    ok(/重载/.test(text) && /清空/.test(text), '菜单里有「重载」和「清空」', text.replace(/\s+/g, '').slice(0, 40));
    click(menuBtn);
    ok(!d.getElementById('rocoAppMenu'), '再点一下收起（不留浮层）');
  }
  ok(R._resultUi && typeof R._resultUi.clearAllBrowserData === 'function',
    '「清空」的实际动作挂到调试出口（自测脚本能直接验）');
  ok(R._resultUi && typeof R._resultUi.loadFromJsonText === 'function',
    '「重载」的实际动作挂到调试出口');
  // 状态栏：没有草系数据时**不出现**「草系徽章:」那一段（别显示 0/0 噪声）
  ok(((q('.nav-status') || {}).textContent || '').indexOf('草系徽章') < 0,
    '还没有草系数据时状态栏不显示「草系徽章:」', (q('.nav-status') || {}).textContent);

  // ---------------------------------------------------------------- C
  console.log('\n=== C. 图标别名表（iconIds，静态数据自检）===');
  const ic = R.GRASS_TRIAL && R.GRASS_TRIAL.iconIds;
  ok(!!ic && Object.keys(ic).length > 0, '静态数据带 iconIds 别名表', ic ? Object.keys(ic).length + ' 条' : '-');
  const bossIds = [8101, 8102, 8103, 8109, 8122].filter((i) => ic && ic[i]);
  ok(bossIds.length === 5, 'BOSS 别名覆盖 8101/8102/8103/8109/8122', bossIds.join(','));
  ok(Object.keys(ic).every((k) => /^(?:3|5)\d{3}$/.test(String(ic[k]))),
    '所有别名目标都是 3xxx/5xxx（官方 CDN 有图的段）');

  // ---------------------------------------------------------------- D
  console.log('\n=== D. 模式开关 ===');
  ok(win.localStorage.getItem(MODE_KEY) !== '1', '初始 localStorage 里没有模式标记');
  GT.setActive(true);
  ok(win.localStorage.getItem(MODE_KEY) === '1', '开模式后标记落进 localStorage（跨页要用）');
  ok(GT.isActive() === true, 'setActive 后 isActive() == true');
  goto('boxes');
  goto('grass');
  // ⚠ 模式开着 ≠ 正在抓包：抓包可以从结果页停掉、模式仍开着，所以文案要如实反映
  ok(/草系徽章模式/.test((q('.gt-bar') || {}).textContent || ''), '开模式后模式条显示草系徽章模式状态',
    (q('.gt-bar') || {}).textContent);
  ok(/未在抓包/.test((q('.gt-bar') || {}).textContent || ''),
    '没在抓包时如实显示「未在抓包」（不无脑写「持续抓包中」）');
  ok(!!q('[data-action="grass-clear"]'), '有「清空本轮」按钮（现在清的是三样：下发/已击败/本次选项）');
  
  // ---------------------------------------------------------------- H
  // 浏览器通知 / 提示音：**两个独立开关**（互不干扰，也互不排斥 —— 用户开哪个用哪个）
  console.log('\n=== H. 通知 / 提示音：两个独立开关 ===');
  const btnSound0 = q('[data-action="grass-sound"]');
  const btnNotify0 = q('[data-action="grass-notify"]');
  ok(!!btnSound0, '有「开启提示音」按钮');
  ok(!!btnNotify0, '有「开启通知」按钮');
  // 用户明确要求：提示音在「开启通知」**左边**
  ok(btnSound0 && btnNotify0 &&
    !!(btnSound0.compareDocumentPosition(btnNotify0) & win.Node.DOCUMENT_POSITION_FOLLOWING),
    '「提示音」按钮在「通知」按钮左边');
  ok(GT.soundOn() === false && GT.notifyOn() === false, '两个开关默认都是关的（声音不能莫名其妙响）');
  ok(/开启提示音/.test(btnSound0.textContent) && /开启通知/.test(btnNotify0.textContent),
    '按钮文案如实体现在「关着」的状态', btnSound0.textContent + ' / ' + btnNotify0.textContent);

  // ① 提示音：点一下开（放一次指定 mp3，也顺手过掉自动播放策略），再点一下关
  const played = [];
  win.Audio = function (url) {
    played.push(url);
    return { preload: '', currentTime: 0, play: function () { played.push('play'); return Promise.resolve(); } };
  };
  click(btnSound0);
  ok(GT.soundOn() === true, '点一下 → 提示音开着');
  ok(win.localStorage.getItem(GT.SOUND_KEY) === '1', '开关状态落 localStorage（跨页共用）',
    win.localStorage.getItem(GT.SOUND_KEY));
  ok(played[0] === GT.SOUND_URL, '用的是指定的那个 mp3 地址（SOUND_URL）', played[0]);
  ok(played.indexOf('play') >= 0, '开启时顺手放一次（用户立刻能听到 + 过自动播放策略）');
  ok(/提示音：开/.test((q('[data-action="grass-sound"]') || {}).textContent || ''),
    '按钮文案变成「提示音：开」', (q('[data-action="grass-sound"]') || {}).textContent);
  ok(((q('[data-action="grass-sound"]') || {}).className || '').indexOf('gt-btn-on') >= 0,
    '开着时按钮高亮（gt-btn-on）');
  click(q('[data-action="grass-sound"]'));
  ok(GT.soundOn() === false, '再点一下 → 关得掉（用户报过「开了关不掉」）');
  ok(win.localStorage.getItem(GT.SOUND_KEY) === '0',
    '关的时候写 "0" 而不是删键（删了就和「从没设过」分不开）', win.localStorage.getItem(GT.SOUND_KEY));

  // ② 通知：jsdom 里没有 Notification → 如实提示，且**不**把开关置成开
  click(q('[data-action="grass-notify"]'));
  ok(GT.notifyOn() === false, '环境没有 Notification 时不会假装打开了通知');
  ok(/不支持浏览器通知/.test((q('#__roco_toast__') || {}).textContent || ''),
    '并如实说明「当前环境不支持浏览器通知」', (q('#__roco_toast__') || {}).textContent);
  // 造一个「已授权」的 Notification → 开关能开、也能关
  const fired = [];
  function FakeNotification(title, opts) { fired.push({ title: title, body: opts && opts.body }); }
  FakeNotification.permission = 'granted';
  FakeNotification.requestPermission = function () { return Promise.resolve('granted'); };
  win.Notification = FakeNotification;
  click(q('[data-action="grass-notify"]'));
  ok(GT.notifyOn() === true, '已授权时能打开浏览器通知');
  ok(win.localStorage.getItem(GT.NOTIFY_KEY) === '1', '通知开关也落 localStorage');
  ok(/通知：开/.test((q('[data-action="grass-notify"]') || {}).textContent || ''),
    '按钮文案变成「通知：开」', (q('[data-action="grass-notify"]') || {}).textContent);

  // ③ 独立性：_alertNew 只看各自的开关
  const it = { id: 3001, name: '喵喵' };
  GT.setSound(false); GT.setNotify(false);
  played.length = 0; fired.length = 0;
  GT._alertNew(it);
  ok(played.length === 0 && fired.length === 0, '两个都关 → 不响也不通知');

  GT.setSound(true); GT.setNotify(false);
  played.length = 0; fired.length = 0;
  GT._alertNew(it);
  ok(played.length > 0 && fired.length === 0, '只开提示音 → 只有声音，**不会**发通知（互不干扰）');

  GT.setSound(false); GT.setNotify(true);
  played.length = 0; fired.length = 0;
  GT._alertNew(it);
  ok(played.length === 0 && fired.length === 1, '只开通知 → 只有通知，**不会**响（互不干扰）');
  ok(/喵喵/.test(fired[0].body || ''), '通知内容带精灵名', fired[0].body);

  GT.setSound(true); GT.setNotify(true);
  played.length = 0; fired.length = 0;
  GT._alertNew(it);
  ok(played.length > 0 && fired.length === 1, '两个都开 → 声音和通知都来（互不排斥）');
  GT.setSound(false); GT.setNotify(false);
  click(q('[data-action="grass-clear"]'));       // 顺便把本轮的开关状态收拾干净

  const downSec = qa('.gt-section').find((s) => /服务器下发/.test(s.textContent));
  ok(!!downSec, '出现「服务器下发」区');
  // ⚠ 空列表有**两种**说法（按「现在在不在抓包」分）：停止抓包会清一次下发列表（用户要求），
  //   所以没在抓包时不能还写「正在抓包……」。这个夹具没在抓包 → 应当走后者。
  ok(downSec && /未在抓包/.test(downSec.textContent),
    '没在抓包时空列表如实说「未在抓包」（不无脑写「正在抓包……」）',
    (downSec && downSec.textContent || '').slice(0, 60));
  ok(/服务器刷出精灵时会出现在这里/.test(fs.readFileSync(path.join(WEB, 'js/result-ui.js'), 'utf8')) &&
    /未在抓包 · 这里显示本轮服务器下发的精灵/.test(fs.readFileSync(path.join(WEB, 'js/result-ui.js'), 'utf8')),
    '两种文案都在源码里（在抓包 / 没在抓包 各一句）');
  // 开模式但还没抓到日志帧 → 仍然引导（已遇见清单还没数据）
  ok(/还没有你的数据/.test((q('.gt-tip') || {}).textContent || ''), '开模式但没抓到日志帧时仍提示「还没有你的数据」');

  // ---------------------------------------------------------------- E
  console.log('\n=== E. 端到端：喂真实抓包 ===');
  if (!PCAP) {
    console.log('  SKIP  没找到抓包样本（tools/pcap-cap/dist/capture-trial-20260928.pcap）');
    finish();
    return;
  }
  R.capture.initLiveParser();
  R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
  const st = GT.getState();
  const gotIds = st.spawned.map((s) => s.id);
  ok(st.spawned.length > 0, '抓到「3 选 1」候选精灵', st.spawned.length + ' 只');
  ok(st.hasLog, '抓到冒险日志帧（已遇见清单被服务器数据覆盖）');
  // ★ 判据：进关卡时一次性下发的「3 选 1」选项
  //   顶层 f2（bytes）→ 一串 f1（bytes）条目 → 条目的 f2 = 事件 id → R.GRASS_TRIAL.events 换 petbase。
  //   本样本是「进试炼地图后」抓的，正好 3 关 × 3 只，与玩家口述一字不差。
  const EXPECT = {
    3367: '嘟嘟煲', 3606: '画精灵', 3145: '小灵菇',       // 第一关
    3379: '多菇丁', 3181: '帕尔萨斯', 3082: '红丝绒',     // 第二关
    3008: '草头鸭', 3245: '小绒茧', 3128: '神圣狮鹫',     // 第三关
  };
  // 3 关 × 3 只 = 9，外加第二关点了一次刷新（#470，选项列表在顶层 f3）把「帕尔萨斯」换成「圆眼蜘蛛」
  ok(st.spawned.length === 10, '候选数 = 3 关 × 3 只 + 1 次刷新 = 10', st.spawned.length + ' 只');
  ok(gotIds.indexOf(3130) >= 0, '「点刷新」换来的那只也在（圆眼蜘蛛 3130）');
  Object.keys(EXPECT).forEach(function (id) {
    ok(gotIds.indexOf(Number(id)) >= 0, '候选里有 ' + EXPECT[id] + '（' + id + '）');
  });
  // 回归防线：那三套「看着像候选」的结构都不能再被收进来
  //   · f1.f11.f14.f2        = 大世界野外精灵
  //   · f1.f390.f2 的 f4 条目 = 点开查看某只选项时的单只详情
  //   · f1.f2.f1==f18==顶层f5 = 进入战斗时的「携带 + 已选」
  ok(gotIds.indexOf(3197) < 0 && gotIds.indexOf(3763) < 0 &&
     gotIds.indexOf(3208) < 0 && gotIds.indexOf(5021) < 0,
    '不含大世界野外精灵（3197/3763/3208/5021）');
  ok(st.spawned.every((s) => !/随机精灵|测试/.test(s.name)), '占位条目（随机精灵等）已过滤');
  ok(st.spawned.every((s) => Array.isArray(s.missingIn) && s.name), '每只都带名字 + 未遇见地区');

  goto('boxes');
  goto('grass');
  // 页面「新」角标：喂包后 spawned 可能超渲染上限（slice(0,120)），
  // 只断言「有数据时能渲染出角标」，不要求数量严格相等。
  const s0 = st.spawned.find((s) => s.isNew);
  if (s0) {
    ok(qa('.gt-cell-new').length > 0, '页面上渲染出「新」角标', qa('.gt-cell-new').length + ' 个');
    ok(!!qa('.gt-cell-new').find((c) => c.querySelector('.gt-name').textContent === s0.name),
      '页面上能找到新精灵「' + s0.name + '」', String(s0.id));
  } else {
    ok(true, '本样本候选都已遇见（跳过「新」角标断言）');
  }
  const statNow = qa('.gt-stat').map((s) => (s.querySelector('.gt-stat-v') || {}).textContent.replace(/\s/g, ''));
  ok(JSON.stringify(statNow) === JSON.stringify(st.regions.map((r) => r.count + '/' + r.total)),
    '统计条跟着日志帧更新', statNow.join(' | '));

  // -------- E2. 状态栏 / 页签徽标的「草系数字」口径（用户报过看不懂）--------
  //   用户原话：「分类导航栏的草系徽章现在显示 2 不知道什么意思，直接显示遇见精灵数量的和
  //   或者不显示也可以」「在状态栏课题的后面再加一草系徽章:数量（三个地区已遇见之和
  //   加上三个地区需要遇见之和，比如草系徽章:123/456）」
  //   → 现在两处共用同一份口径：**三个地区「已遇见」之和 / 「需要遇见」之和**
  //     （写作 `草系徽章:已遇见/需要`，与地区统计条里的 `count/total` 同序）。
  const seenSum = st.regions.reduce((n, r) => n + (Number(r.count) || 0), 0);
  const totSum = st.regions.reduce((n, r) => n + (Number(r.total) || 0), 0);
  const stText = R._resultUi && R._resultUi.statusText ? R._resultUi.statusText() : '';
  console.log('  状态栏：' + stText);
  ok(totSum > 0, '本样本三个地区都有「需要遇见」总数', totSum + ' 只');
  ok(stText.indexOf('草系徽章:' + seenSum + '/' + totSum) >= 0,
    '状态栏末尾是「草系徽章:已遇见和/需要和」', '草系徽章:' + seenSum + '/' + totSum);
  ok(/课题:\d+｜草系徽章:\d+\/\d+/.test(stText), '草系徽章接在「课题」后面（顺序没乱）',
    stText.slice(-28));
  const gtBadge = (tabOf('grass') || {}).querySelector('.tab-count');
  ok(!!gtBadge && gtBadge.textContent.trim() === String(seenSum),
    '页签徽标 = 已遇见之和（不再是 newCount 那种看不懂的小数字）',
    gtBadge ? gtBadge.textContent.trim() + ' / 期望 ' + seenSum : '-');

  // 已遇见清单现在（喂包后）才有精灵小卡：验证图标/名字/别名兜底
  const cells2 = qa('.gt-cell');
  ok(cells2.length > 0, '喂包后「已遇见」渲染出精灵小卡', cells2.length + ' 张');
  const img2 = cells2[0] && cells2[0].querySelector('img.gt-icon');
  ok(!!img2, '小卡里有 <img class="gt-icon">');
  ok(img2 && img2.getAttribute('loading') === 'lazy', '图片 loading="lazy"');
  ok(img2 && img2.getAttribute('decoding') === 'async', '图片 decoding="async"');
  ok(img2 && /^https:\/\/game\.gtimg\.cn\/images\/rocom\/rocodata\/jingling\/\d+\/icon\.png$/.test(img2.getAttribute('src')),
    '图标走官方 CDN', img2 ? img2.getAttribute('src') : '-');
  ok(img2 && !!img2.getAttribute('data-icon-id'), '带 data-icon-id（失败兜底用）');
  ok(img2 && /App\.onXuancaiImgError/.test(img2.getAttribute('onerror') || ''), '带 onerror 兜底');
  const noName2 = cells2.filter((c) => /^精灵 \d+$/.test(c.querySelector('.gt-name').textContent));
  ok(noName2.length === 0, '所有已遇见精灵都能查到名字', noName2.length + ' 条缺失');
  // BOSS（8101~8122）等无官方图的 id：图标必须走 iconIds 别名，绝不落 logo.png / 404 段
  const bossCells = cells2.filter((c) => {
    const id = c.querySelector('img.gt-icon').getAttribute('data-icon-id');
    return id && ic && ic[id];
  });
  if (bossCells.length) {
    ok(bossCells.every((c) => {
      const id = c.querySelector('img.gt-icon').getAttribute('data-icon-id');
      const src = c.querySelector('img.gt-icon').getAttribute('src');
      return src.indexOf('/jingling/' + ic[id] + '/icon.png') >= 0 && !/logo\.png/.test(src);
    }), 'BOSS 小卡图标指向同名 3xxx/5xxx（不是 logo.png / 不是 404 段）', bossCells.length + ' 张');
  } else {
    ok(true, '本次喂包没下发出 BOSS 精灵（跳过别名渲染断言）');
  }
  ok(cells2.every((c) => !/logo\.png/.test(c.querySelector('img.gt-icon').getAttribute('src'))),
    '已遇见清单里没有任何精灵小卡直接落到 logo.png');

  // ---------------------------------------------------------------- E2
  console.log('\n=== E2. 真实抓包（含小 boss 关 / 魔力之源 / 误命中场景）===');
  const PCAP2 = [ROOT + '/tools/pcap-cap/dist/capture-normal-20260928.pcap']
    .filter((p) => { try { return fs.existsSync(p); } catch (e) { return false; } })[0];
  if (!PCAP2) {
    console.log('  SKIP  没找到抓包样本（tools/pcap-cap/dist/capture-normal-20260928.pcap）');
  } else {
    const GTb = win.Roco.grassTrial;
    GTb.resetRun();
    GTb.setActive(true);
    R.capture.initLiveParser();
    R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP2)), null);
    const st2 = GTb.getState();
    const ids2 = st2.spawned.map((s) => s.id);
    // ① 小 boss 关：候选用的是「事件」类别的 id（200001~200022），换算出的形态 id 就是
    //    **服务器清单里用的那个**（8xxx 首领形态），所以打赢了能正确落到「已遇见」。
    ok(ids2.indexOf(8108) >= 0, '小 boss 关候选有「奇丽果」（8108 首领形态）');
    ok(ids2.indexOf(8112) >= 0, '小 boss 关候选有「风暴战犬」（8112 首领形态）');
    ok(ids2.indexOf(8113) >= 0, '小 boss 关候选有「钻石蜗」（8113 首领形态）');
    // ② 非精灵选项（魔力之源 = 700000，补给点）：显示成「事件」条目，且不参与未遇见统计
    const evItem = st2.spawned.find((s) => s.kind === 'event');
    ok(!!evItem, '非精灵选项被显示为「事件」条目', evItem ? evItem.name : '-');
    ok(!!evItem && evItem.name === '魔力之源', '事件条目名字 = 魔力之源');
    ok(!!evItem && evItem.isNew === false, '事件条目不参与「未遇见」统计');
    // ③ 误命中防线：登录快照 / 大列表等「同构但非候选」的帧不能被收进来
    ok(st2.spawned.length > 0 && st2.spawned.length < 40,
      '候选数在合理范围（判据没被大列表误命中）', st2.spawned.length + ' 项');
    // ④ 「本次选项」（最近一次下发的一组；刷新时会整组替换）
    ok(Array.isArray(st2.picks) && st2.picks.length === 3, '记录下「本次选项」共 3 项',
      (st2.picks || []).map((p) => p.name).join(','));
    ok((st2.picks || []).every((p) => p.name), '本次选项每项都有名字');
    // 恢复 E 段的抓包状态，免得影响后面的 F 段（F 段断言的是 E 段那份包的结果）
    GTb.resetRun();
    R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
  }

  // ---------------------------------------------------------------- E3
  console.log('\n=== E3. 真实抓包（含「点刷新」重新下发的整组）===');
  const PCAP3 = [ROOT + '/tools/pcap-cap/dist/capture-latest-20260928.pcap']
    .filter((p) => { try { return fs.existsSync(p); } catch (e) { return false; } })[0];
  if (!PCAP3) {
    console.log('  SKIP  没找到抓包样本（tools/pcap-cap/dist/capture-latest-20260928.pcap）');
  } else {
    const GTc = win.Roco.grassTrial;
    GTc.resetRun();
    GTc.setActive(true);
    R.capture.initLiveParser();
    R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP3)), null);
    const st3 = GTc.getState();
    const ids3 = st3.spawned.map((s) => s.id);
    // ⚠ 这次修复的核心：刷新帧的选项列表在**顶层 f3**（进关卡时才在 f2），
    //   之前只认 f2 → 刷新整组都收不到，表现为「点刷新页面没反应」。
    ok(ids3.indexOf(3127) >= 0, '刷新后的候选有「小狮鹫」（3127）', ids3.join(','));
    ok(ids3.indexOf(3376) >= 0 || ids3.indexOf(3496) >= 0, '刷新后的候选有「旋叶虫」');
    // ⚠ 雪绒鸟有 4 个形态（3279 本来的样子 / 3280 春天 / 3281 秋天 / 3533），
    //   换算成**哪一个**取决于这包里下发的事件 id —— 别写死其中一个。
    ok([3279, 3280, 3281, 3533].some((id) => ids3.indexOf(id) >= 0), '刷新后的候选有「雪绒鸟」（任一形态）');
    // 进关卡那一组也要在（进关卡走 f2）
    ok(ids3.indexOf(3258) >= 0, '进关卡的候选有「雪顶布鲁斯」（3258）');
    ok(ids3.indexOf(3093) >= 0, '进关卡的候选有「呆小路」（3093）');
    ok(st3.spawned.some((s) => s.kind === 'event' && s.name === '魔力之源'), '进关卡那一组含「魔力之源」事件');
    // 「本次选项」= 最近一次下发的一组（刷新会整组替换）
    ok(Array.isArray(st3.picks) && st3.picks.length === 3, '刷新后「本次选项」仍是 3 项',
      (st3.picks || []).map((p) => p.name).join(','));
    // 恢复 E 段状态，免得 F 段读到别的包
    GTc.resetRun();
    R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
  }

  // ---------------------------------------------------------------- E4
  console.log('\n=== E4. 击败结算帧 → 立刻标记「已遇见」===');
  const PCAP4 = [ROOT + '/tools/pcap-cap/dist/capture-settle-20260928.pcap']
    .filter((p) => { try { return fs.existsSync(p); } catch (e) { return false; } })[0];
  if (!PCAP4) {
    console.log('  SKIP  没找到抓包样本（tools/pcap-cap/dist/capture-settle-20260928.pcap）');
  } else {
    const GTd = win.Roco.grassTrial;
    GTd.resetRun();
    GTd.setActive(true);
    // ⚠ debug 计数器是**累计**的（前面 E/E2/E3 段也喂过包），所以只能比增量
    const settleBefore = GTd.debug().settleHit;
    R.capture.initLiveParser();
    R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP4)), null);
    const settleDelta = GTd.debug().settleHit - settleBefore;
    const st4 = GTd.getState();
    const defNames = st4.defeated.map((d) => d.name);
    // ⚠ 名字现在会带形态（「迷你乌·极夜」）→ 前缀匹配，别用 indexOf 全等
    const defHas = (nm) => defNames.some((n) => String(n).indexOf(nm) === 0);
    // 本包全程第一章（Lv40~42）= 索米亚草原；本地击败记录应全部落在 log100
    ok(st4.nodeLevel === 42, '节点等级记录正确（Lv42）', String(st4.nodeLevel));
    ok(st4.defeated.length >= 4, '结算帧被识别，记下「已击败」', st4.defeated.length + ' 只: ' + defNames.join(','));
    ['迷你乌', '喵喵', '红丝绒', '咕咕帽'].forEach((nm) => {
      ok(defHas(nm), '已击败里有 ' + nm);
    });
    ok(st4.defeated.every((d) => d.logId === 100), '地区按节点等级推出 = log100（索米亚草原）',
      st4.defeated.map((d) => d.name + ':' + d.logId).join(','));
    // 结算判据的**特异性**：本包正好 5 场战斗，候选帧不该被误当成结算帧
    ok(settleDelta === 5, '结算帧命中数 = 5（5 场战斗，无候选帧误命中）', String(settleDelta));

    // ★★★ 同名不同形态 —— 本次修复的核心契约（用户二次反馈「还是识别不了多形态」）。
    //   这份清单里：迷你乌只有 3540（极夜）、冬羽雀只有 3283/3284。
    //   · 清单里**有的**形态 → 不算「新」
    //   · 同名**另一个**形态（3537 极昼 / 3028 本来）→ 必须仍然算「新」
    //     （旧逻辑按名字兜底，会把它们一起吞掉 → 不会再提示「没遇见过」，正是用户报的现象）
    ok(GTd.infoFor(3540).isNew === false, '迷你乌·极夜 在清单里 → 不算「新」');
    ok(GTd.infoFor(3537).isNew === true,
      '迷你乌·极昼（同名另一个形态，清单里没有）→ 仍然算「新」');
    ok(GTd.infoFor(3028).isNew === true,
      '冬羽雀·本来的（同名另一个形态）→ 仍然算「新」');
    ok(GTd.infoFor(3283).isNew === false || GTd.infoFor(3284).isNew === false,
      '冬羽雀的另一个形态（清单里有）→ 不算「新」');
    // 精确 id 对上才算「遇见过」，别靠名字沾光
    ok(GTd.infoFor(3537).missingIn.length === 3 && GTd.infoFor(3540).missingIn.length === 1,
      '两个形态的「未遇见地区」各算各的',
      '3537=' + GTd.infoFor(3537).missingIn.join('/') + ' 3540=' + GTd.infoFor(3540).missingIn.join('/'));
    // 首领形态：候选能换算出 8108，清单里也有 → 不该再被当成没见过
    ok(GTd.infoFor(8108).isNew === false, '奇丽果（8108 首领形态，清单里有）→ 不算「新」');
    // 名字要带形态，否则玩家看到两张卡都叫「迷你乌」还是分不出
    ok(GTd.labelOf(3540) === '迷你乌·极夜' && GTd.labelOf(3537) === '迷你乌·极昼',
      '标签带上形态名（迷你乌·极夜 / 迷你乌·极昼）',
      GTd.labelOf(3540) + ' / ' + GTd.labelOf(3537));
    ok(GTd.labelOf(3001) === '喵喵', '名字唯一的精灵不加形态后缀（喵喵）', GTd.labelOf(3001));

    // 真·未遇见的仍然要标出来（别把判据放宽成「永远不报警」）
    ok(GTd.infoFor(3155).isNew === true, '裘力（确实没遇见过）仍标「新」');
    ok(GTd.infoFor(3611).isNew === true, '书卷守护（确实没遇见过）仍标「新」');
    // 本地已击败 → 立刻不再「差 100 区」
    ok(GTd.infoFor(3082).defeated === true && GTd.infoFor(3082).missingIn.indexOf(100) < 0,
      '红丝绒被本地记下：isNew=false 且不再差 log100', GTd.infoFor(3082).missingIn.join(','));
    // 同名另一形态**不能**因为本地击败了 A 就连带被记成已击败（原 bug 的第二种触发路径）
    ok(GTd.infoFor(3540).defeated === true && GTd.infoFor(3537).defeated === false,
      '本地「已击败」按形态 id 记：打赢极夜 ≠ 极昼也已击败');
    // 落盘要带上（跨页 / 刷新还要用）
    const live4 = JSON.parse(win.localStorage.getItem(LIVE_KEY) || '{}');
    ok(Array.isArray(live4.defeated) && live4.defeated.length === st4.defeated.length,
      '「已击败」记录已落 localStorage', JSON.stringify(live4.defeated || []).slice(0, 80));

    // 页面：出现「本次已击败」区块 + 绿色「已击败」角标
    goto('boxes');
    goto('grass');
    ok(qa('.gt-section').some((s) => /本次已击败/.test(s.textContent)), '页面出现「本次已击败」区块');
    ok(qa('.gt-badge-done').length > 0, '页面渲染出「已击败」角标', qa('.gt-badge-done').length + ' 个');
    ok(qa('.gt-cell-done').length > 0, '已遇见网格里并入了本地已击败的卡片');
    // 「新」角标数 == newCount（本地记录已生效，不含已击败的）
    ok(qa('.gt-cell-new').length <= st4.newCount, '「新」角标不超过模块统计',
      qa('.gt-cell-new').length + ' / ' + st4.newCount);

    // 角标文案：橙色那个原来的写法是「差N区」，用户当成**地名**看不懂 → 现在只有「本区未见」
    const partBadges = qa('.gt-badge-part').map((el) => el.textContent);
    ok(partBadges.every((t) => t === '本区未见'), '橙色角标一律是「本区未见」', partBadges.join(',') || '(0 个)');
    ok(qa('.gt-badge').every((el) => !/差\d*区/.test(el.textContent)),
      '★ 页面上不再出现「差N区」这种会被当成地名的角标',
      qa('.gt-badge').map((el) => el.textContent).join(',') || '(0 个)');
    ok(!/差'\s*\+/.test(fs.readFileSync(path.join(WEB, 'js/result-ui.js'), 'utf8')),
      'result-ui 里也不再自己拼「差N区」（口径已收到草系模块的 badgeFor）');

    // ---------------------------------------------------------------- E5
    console.log('\n=== E5. 同名不同形态必须分开记（不许按名字粘在一起）===');
    //   用户报的：「ab 都没遇见，先遇到 a 形态，再遇见 b 形态就不会提示 b 未遇见」。
    //   根因：本地「已击败」记录原来按**名字**做键 → 打赢 A 形态会把同名的 B 形态一起算掉。
    // ⚠ 这里用一份**合成状态**验判据（不依赖抓包样本里恰好有同名形态），
    //   但依赖上面那包把 nodeLevel 定在 42（Lv42 → log100 索米亚草原）——
    //   「本区未见」这个角标要推得出当前地区才给。
    ok(GTd.getState().nodeLevel === 42, '（前置）节点等级 = 42，能推出当前地区');
    const impOk = GTd.importState({
      logSeen: true,
      regions: [
        { logId: 100, name: "记忆中的索米亚草原", total: 210, encountered: [] },
        { logId: 101, name: "记忆中的巨石阵", total: 317, encountered: [3297] },
        { logId: 102, name: "记忆中的普拉塔草原", total: 199, encountered: [3017] },
      ],
      defeated: [["蹦蹦种子", 3017, 100, 1]],   // 只打赢过 3017 这一个形态
      spawned: [], picks: [],
    });
    ok(impOk, '喂一份合成状态（蹦蹦种子 3017/3297/3298/3299 是四个同名的形态）');
    {
      // 蹦蹦种子：3017 打赢过；3297 同名但没打过；3155 从没遇见过
      const bgA = GTd.infoFor(3017);
      const bgB = GTd.infoFor(3297);
      const bgC = GTd.infoFor(3155);
      ok(bgA.defeated === true, '3017（打赢过的形态）算「已击败」');
      ok(bgB.defeated === false, '★ 3297（同名另一形态）**不算**已击败 —— 旧实现按名字记会一起算掉');
      ok(bgA.missingIn.indexOf(100) < 0, '3017 在索米亚草原不再算「没遇见」');
      ok(bgB.missingIn.indexOf(100) >= 0, '★ 3297 在索米亚草原仍然算「没遇见」（这才是用户要的）');
      ok(bgB.badge && bgB.badge.kind === 'part' && bgB.badge.text === '本区未见',
        '★ 角标 = 「本区未见」（不再是让人看不懂的「差1区 / 差2区」）',
        bgB.badge ? bgB.badge.text : '(无)');
      ok(bgB.badge && bgB.badge.title && /索米亚草原/.test(bgB.badge.title),
        '角标 title 里点出具体地区名（悬停能看到完整说法）', bgB.badge && bgB.badge.title);
      ok(bgA.badge && bgA.badge.kind === 'done' && bgA.badge.text === '已击败', '打赢过的那个 → 角标「已击败」');
      ok(bgC.badge && bgC.badge.kind === 'new' && bgC.badge.text === '新', '三地区都没遇见过 → 角标「新」');
      ok([bgA.badge, bgB.badge, bgC.badge].every((x) => x && ['新', '已击败', '本区未见'].indexOf(x.text) >= 0),
        '角标文案只有「新 / 已击败 / 本区未见」三种',
        [bgA.badge, bgB.badge, bgC.badge].map((x) => x && x.text).join(','));
    }

    // ★ 光判据对还不够 —— 两张卡都写「蹦蹦种子」的话玩家照样分不出是哪个形态。
    //   名字必须带形态，且卡片名字只有一个来源（`GT.labelOf`），别在 UI 里自己拼。
    {
      const RESULT_UI = fs.readFileSync(path.join(WEB, 'js/result-ui.js'), 'utf8');
      ok(typeof GTd.labelOf === 'function', '模块导出 labelOf（名字口径的唯一出处）');
      ok(GTd.labelOf(3297) === '蹦蹦种子·彩玉球' && GTd.labelOf(3017) === '蹦蹦种子·海神球',
        '同名两形态的标签不同（彩玉球 / 海神球）', GTd.labelOf(3297) + ' / ' + GTd.labelOf(3017));
      ok(/GT\.labelOf/.test(RESULT_UI) && /function grassPetName[\s\S]{0,400}?labelOf/.test(RESULT_UI),
        '结果页的 grassPetName 转发 GT.labelOf（不自己拼 petNames）');
      ok(/class="gt-name" title=/.test(RESULT_UI),
        '名字行挂了 title —— 手机上长名字会省略成「蹦蹦种子·彩…」，悬停能看全');
    }

    // 恢复 E 段状态，免得 F 段读到别的包
    GTd.resetRun();
    R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
  }

  // ---------------------------------------------------------------- F
  console.log('\n=== F. 跨页联动（首页写 → 结果页读）===');
  const live = win.localStorage.getItem(LIVE_KEY);
  ok(!!live, '下发记录已落 localStorage');
  const liveObj = live ? JSON.parse(live) : { spawned: [] };
  ok(liveObj.spawned.length === st.spawned.length, '落盘的条数与内存一致',
    liveObj.spawned.length + ' / ' + st.spawned.length);
  ok(liveObj.spawned.every((x) => x.id != null && x.ts != null), '落盘条目含 id + 时间戳');
  const expectNew = st.newCount;

  // 模拟「新页面」：把模块源码再执行一次 → 拿到**全新实例**，
  // 它除了 localStorage 之外什么都不知道 —— 这正是跳到结果页时发生的事。
  // ⚠ 顺序：必须在「清空」之前，否则恢复出来的是清空后的空列表。
  // ⚠ 用内联注入源码，不要 `<script src>`（见文件头坑③）。
  const sc = d.createElement('script');
  sc.textContent = fs.readFileSync(path.join(WEB, 'js/grass-trial.js'), 'utf8');
  d.body.appendChild(sc);

  const GT2 = win.Roco.grassTrial;
  ok(GT2 !== GT, '拿到全新的模块实例（模拟新页面）');
  if (GT2 === GT) { finish(); return; }
  ok(GT2.isActive() === false, '新实例刚加载时还不知道模式状态（没读存储）');
  GT2.init();
  ok(GT2.isActive() === true, 'init() 从 localStorage 读回「模式开着」');
  ok(GT2.getState().spawned.length === liveObj.spawned.length, '下发记录从存储恢复',
    GT2.getState().spawned.length + ' 条');
  ok(GT2.getState().newCount === expectNew, '「未遇见」只数也一致',
    GT2.getState().newCount + ' / ' + expectNew);
  ok(GT2.getState().spawned.every((s) => s.name && Array.isArray(s.missingIn)),
    '恢复出来的条目带名字 + 未遇见地区（名字是重新查的，没存进存储）');

  // 页面按「已开着模式」渲染（result-ui 读的就是 R.grassTrial，换实例后跟着变）
  goto('boxes');
  goto('grass');
  ok(/草系徽章模式/.test((q('.gt-bar') || {}).textContent || ''),
    '页面上模式条直接反映草系徽章模式（不用再点一次）', (q('.gt-bar') || {}).textContent);
  // 有渲染上限（slice(0,120)），只断言「有数据时能渲染出角标」，不要求数量严格相等
  ok(expectNew === 0 || qa('.gt-cell-new').length > 0, '恢复后页面上渲染出「新」角标',
    qa('.gt-cell-new').length + ' 个');

  // attachLive：订阅现有抓包流（jsdom 没有 EventSource，会走 try 分支，
  // 但引擎侧的注册必须先完成，否则字节会被引擎的门禁丢掉）
  GT2.attachLive();
  ok(R.capture.stats.isCapturing === true,
    'attachLive 置起引擎的 isCapturing 门禁（否则字节会被引擎丢掉）',
    String(R.capture.stats.isCapturing));
  ok(!!R.capture.liveSession, 'attachLive 建好了 liveSession');

  // 安卓端必须挡住：那边走 VpnService，没有可订阅的 HTTP 流
  win.RocoNative = {};                      // 装出安卓标记
  ok(GT2.attachLive() === false, '安卓环境（有 RocoNative）下 attachLive 直接拒绝');
  delete win.RocoNative;

  // 清空（放最后，免得把「恢复」要用的存储先清掉）
  click(q('[data-action="grass-clear"]'));
  ok(GT2.getState().spawned.length === 0, '「清空本次下发」生效（并同步清掉存储）');
  ok(JSON.parse(win.localStorage.getItem(LIVE_KEY) || '{"spawned":[]}').spawned.length === 0,
    '清空后存储里也不留旧记录');

  /** H 段：结果页的停止抓包 / 实时数据（异步） */
  function runStopSection() {
    const CS = win.Roco.captureSession;
    ok(!!CS, '结果页也加载了 capture-session（跨页抓包状态）');
    ok(!!CS && typeof CS.stopAndSave === 'function' && typeof CS.bestExportJson === 'function' &&
      typeof CS.persistExport === 'function', 'capture-session 提供 stopAndSave / bestExportJson / persistExport');

    // 草系模式开着 + 正在抓包 → 模式条上出现「停止抓包并保存」
    win.Roco.grassTrial.setActive(true);
    CS.setActive(true);
    goto('boxes'); goto('grass');
    ok(!!q('[data-action="grass-stop"]'), '模式条上有「⏹ 停止抓包并保存」按钮');
    ok(/持续抓包中/.test((q('.gt-bar') || {}).textContent || ''),
      '抓包中 → 模式条如实显示「持续抓包中」', (q('.gt-bar') || {}).textContent);

    // 点它：应调引擎 stopCapture + 存成 JSON 文件（把真实保存与停止都 stub 掉，只看调用与内容）
    const calls = { stop: 0, saved: null };
    const origStop = R.capture.stopCapture;
    const origSave = R.saveExportFile;
    R.capture.stopCapture = function () { calls.stop++; return Promise.resolve({ ok: true }); };
    R.saveExportFile = function (o) { calls.saved = o; return Promise.resolve({ success: true, fullPath: "run/" + o.filename }); };
    // 存储里放一份「有数据」的导出 —— stopAndSave 会挑「更全的那份」来存
    win.RocoStorage.setExport("EXPORT_JSON", JSON.stringify({
      pets: [{ uid: 1, base_id: 3001 }], boxes: [], eggs: [], handbooks: [],
      fruits: [], fashions: [], topics: {}, gulu_inventory: null,
      player: { name: "自测", game_id: 1 }
    }));
    click(q('[data-action="grass-stop"]'));
    return new Promise(function (r) { setTimeout(r, 400); }).then(function () {
      ok(calls.stop === 1, '点了「停止抓包并保存」→ 调了一次引擎 stopCapture', String(calls.stop));
      ok(!!calls.saved && !!calls.saved.filename, '停止后自动保存了 JSON 文件（走 /api/save 那条路）',
        calls.saved ? calls.saved.filename : '-');
      ok(CS.isActive() === false, '停止后「正在抓包」的跨页标记被清掉');
      // 重绘后按钮变成占位态（不再显示「停止抓包并保存」）
      goto('boxes'); goto('grass');
      ok(!q('[data-action="grass-stop"]') && /未在抓包/.test((q('.gt-bar') || {}).textContent || ''),
        '停止后模式条不再显示「持续抓包中」');
      // 边缘：草系模式被关掉、但抓包还在跑（中途关模式不会停抓包）→ 结果页也**必须**能停
      CS.setActive(true);
      win.Roco.grassTrial.setActive(false);
      goto('boxes'); goto('grass');
      ok(!!q('[data-action="grass-stop"]'),
        '模式关掉但仍在抓包 → 「停止抓包」照样给（否则又只能回首页停）');
      ok(/未开启 · 正在抓包/.test((q('.gt-bar') || {}).textContent || ''),
        '模式条如实说明「未开启 · 正在抓包」', (q('.gt-bar') || {}).textContent);
      CS.setActive(false);
      win.Roco.grassTrial.setActive(true);
      // 恢复 stub，免得影响后面的 G 段（CSS 只读文件，保险起见还是还原）
      R.capture.stopCapture = origStop;
      R.saveExportFile = origSave;

      // 其它页签的实时更新：直接调一次轮询（不等 3s），看它会不会拿引擎的实时结果渲染
      const UI = win.Roco._resultUi;
      ok(!!UI && typeof UI.pollLiveData === 'function', '暴露了 pollLiveData 调试出口');
      const origStats = R.capture.getStats, origJson = R.capture.getExportJson;
      R.capture.getStats = function () {
        return { petsParsed: 3, boxesParsed: 1, eggsParsed: 0, handbooksParsed: 0,
          guluParsed: 0, fruitsParsed: 0, fashionsParsed: 0, topicsParsed: 0 };
      };
      R.capture.getExportJson = function () {
        return JSON.stringify({
          pets: [{ uid: 1, base_id: 3001 }, { uid: 2, base_id: 3002 }, { uid: 3, base_id: 3003 }],
          boxes: [], eggs: [], handbooks: [], fruits: [], fashions: [], topics: {},
          gulu_inventory: null, player: { name: "实时", game_id: 9 }
        });
      };
      win.Roco.grassTrial.setActive(true);      // 轮询只在草系模式下工作
      UI.pollLiveData();
      goto('boxes');
      ok(/3/.test((tabOf('boxes') || {}).textContent || ''),
        '草系模式下「精灵盒子」页签用的是实时解析结果（3 只）',
        (tabOf('boxes') || {}).textContent);
      R.capture.getStats = origStats;
      R.capture.getExportJson = origJson;
    });
  }
  // ---------------------------------------------------------------- H
  // 结果页「停止抓包并保存」+ 草系模式下「其它页签也实时更新」。
  // ⚠ 这一段**是异步的**（要等 stopAndSave 的 Promise），所以放最后、跑完才进 finish()；
  //   否则断言会跑在 Promise 之前，看起来「什么都没发生」。
  console.log('\n=== H. 结果页停止抓包 / 其它页签实时数据 ===');
  runStopSection().then(finish).catch(function (e) {
    console.error('[grasstab] H 段异常', e);
    ok(false, 'H 段无异常', String((e && e.message) || e));
    finish();
  });
}

// ==================================================================== 收尾
function finish() {
  console.log('\n=== G. CSS ===');
  const css = fs.readFileSync(path.join(WEB, 'css/style.css'), 'utf8');
  const mqStart = css.indexOf('@media (min-width: 48rem)');
  ok(mqStart > 0, '存在 @media (min-width: 48rem) 块');
  ['.gt-bar', '.gt-stats', '.gt-stat', '.gt-section', '.gt-grid', '.gt-cell', '.gt-name',
    '.gt-badge-new', '.gt-badge-done', '.gt-cell-done', '.gt-cell-new', '.gt-empty', '.gt-tip',
    '.gt-btn-stop', '.gt-btn-dim',
    '.btn-main-grass'].forEach((sel) => {
    // 写法可能是 `\n.gt-cell{` 或 `\n.gt-cell {`，两种都要认
    const hit = css.indexOf('\n' + sel + '{') >= 0 || css.indexOf('\n' + sel + ' {') >= 0 ||
      css.indexOf('\n' + sel + ':') >= 0 || css.indexOf('\n' + sel + ',') >= 0;
    ok(hit, '有样式 ' + sel);
  });
  // 项目硬约束：PC 宽屏一律写进 48rem 块，手机端基础样式必须在它之前
  ['.gt-grid', '.gt-stats'].forEach((sel) => {
    const i = Math.min.apply(null, [css.indexOf('\n' + sel + '{'), css.indexOf('\n' + sel + ' {')]
      .filter((x) => x >= 0));
    ok(i >= 0 && i < mqStart, sel + ' 的手机端基础样式在媒体块之前', i >= 0 ? '@' + i : '找不到');
  });
  ok(['.gt-grid', '.gt-stats'].every((sel) => css.slice(mqStart).indexOf(sel) >= 0),
    'PC 专属增强写在 48rem 块内（可覆盖上面那套）');

  console.log('\n=== 运行期异常 ===');
  ok(errs.length === 0, '页面无 jsdomError', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  srv.close();
  process.exit(fail ? 1 : 0);
}
