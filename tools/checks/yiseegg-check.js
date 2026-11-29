/**
 * 异色蛋名 / 异色图标 验收。
 *
 * 背景：引擎按**完整 petConfId** 查内置配置 R.PetsConfig 取蛋名；这份配置是打包时的
 * 快照，新出的异色形态不在里面 → 名字退化成基础形态名（叮叮卯 3752008）。
 *
 * ⚠ 判据踩过的坑（第一版写错了）：
 *   `itemConfId ∈ [150000, 151000)` 只能说明是**特殊蛋**（异色 / 赛季 / 活动…），
 *   **不等于异色** —— S4 赛季宠物「诅咒狼灵」（3761002）也在这个区间，
 *   但它没有异色形态（用户确认）。
 *   正确判据（三条同时成立）：
 *     ① 道具 id 落在特殊蛋区间；
 *     ② `petConfId` 后缀不为 001（001 = 基础形态）；
 *     ③ `R.YISE_SPRITES` 命中 base id —— 该表是官方 CDN 上
 *        `jingling/<base>/icon_yise.png` 的存在性探测结果。
 *
 * 断言：
 *   A. R.YISE_SPRITES 表在、条目数合理
 *   B. 三条判据逐条成立（含「后缀 001 判非」「表外 base 判非」的反例）
 *   C. 用户确认的两只：叮叮卯 = 异色、诅咒狼灵 = 非异色
 *   D. 不误伤：配置表已有的蛋名一字不动、普通巢穴蛋不变
 *   E. 导入路径（没跑过抓包、配置表未补全）兜底同样生效
 *   F. 补进配置表的条目带身高/体重区间
 *   G. 端到端：蛋仓里「异色叮叮卯」用 icon_yise.png、「诅咒狼灵」用普通蛋图
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const WEBFILES = require('./load-web');
const { ROOT, WEB, pcap } = require('./paths');

const PCAP = process.argv[2] ||
  pcap('sample-20260915.pcap');

let pass = 0, fail = 0;
const errs = [];
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

const SPECIAL_MIN = 150000, SPECIAL_MAX = 151000;
const isSpecial = (e) => { const n = Number(e && e.itemConfId); return isFinite(n) && n >= SPECIAL_MIN && n < SPECIAL_MAX; };

function mk() {
  const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  d.window.console.log = () => {}; d.window.console.warn = () => {};
  WEBFILES.loadInto(d.window, 'shim,engine,data,patch');
  return d.window;
}

console.log('=== A. 异色精灵表 ===');
const w = mk(), R = w.Roco;
const Y = R.YISE_SPRITES || {};
ok(Object.keys(Y).length > 100, 'R.YISE_SPRITES 已加载', Object.keys(Y).length + ' 条');
ok(Y['3752'] === true, '叮叮卯（3752）在表里 —— 有异色形态');
ok(!Y['3761'], '诅咒狼灵（3761）不在表里 —— 没有异色形态');
ok(typeof R.isYiseEgg === 'function' && typeof R.yiseIconUrl === 'function', 'R.isYiseEgg / R.yiseIconUrl 已挂出');

const ret = R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
const raw = typeof ret.exportJson === 'string' ? JSON.parse(ret.exportJson) : ret.exportJson;
const eggs = raw.eggs || [];
const disp = (e) => (R.eggDisplayNameOf ? R.eggDisplayNameOf(e) : String(e.name || ''));
console.log('  抓包:', path.basename(PCAP), '| 蛋:', eggs.length, '| 特殊蛋:', eggs.filter(isSpecial).length);

console.log('\n=== B. 三条判据逐条成立 ===');
{
  const base = { itemConfId: 150852, petConfId: 3752008, name: '叮叮卯' };
  ok(R.isYiseEgg(base) === true, '① 区间 ② 后缀≠001 ③ 表内 → 异色');
  ok(R.isYiseEgg({ ...base, itemConfId: 107221 }) === false, '不在特殊蛋区间 → 非异色');
  ok(R.isYiseEgg({ ...base, petConfId: 3752001 }) === false, '后缀 001（基础形态）→ 非异色');
  ok(R.isYiseEgg({ ...base, petConfId: 3742008 }) === false, 'base 不在表里（鸭吉吉无异色形态）→ 非异色');
  ok(R.isYiseEgg({ itemConfId: 150852 }) === false, '没有 petConfId → 非异色（不抛异常）');
  ok(R.isYiseEgg(null) === false, '传 null → 非异色（不抛异常）');
}

console.log('\n=== C. 用户确认的两只 ===');
const dd = eggs.find((e) => String(e.petConfId) === '3752008');
const zz = eggs.find((e) => String(e.petConfId) === '3761002');
ok(!!dd, '样本里有叮叮卯 3752008');
if (dd) {
  ok(R.isYiseEgg(dd) === true, '叮叮卯判为异色蛋');
  ok(disp(dd) === '异色叮叮卯', '显示名 = 异色叮叮卯', disp(dd));
}
ok(!!zz, '样本里有诅咒狼灵 3761002');
if (zz) {
  ok(R.isYiseEgg(zz) === false, '⚠ 诅咒狼灵判为**非**异色（它是 S4 赛季宠物）');
  ok(disp(zz) === '诅咒狼灵', '显示名保持「诅咒狼灵」，不被加前缀', disp(zz));
}

console.log('\n=== D. 不误伤 ===');
const P = R.PetsConfig || {};
const touched = eggs.filter((e) => P[String(e.petConfId)] && disp(e) !== P[String(e.petConfId)].name);
ok(touched.length === 0, '配置表里有条目的蛋，显示名 = 配置表名',
  touched.length ? touched.slice(0, 3).map((e) => e.petConfId).join(',') : '全部一致');
const changed = eggs.filter((e) => disp(e) !== String(e.name || '').trim());
ok(changed.length === 1 && String(changed[0].petConfId) === '3752008',
  '252 个蛋里只有叮叮卯被改名（不再误伤诅咒狼灵）',
  changed.length + ' 个：' + changed.map((e) => e.petConfId).join(','));
const nest = eggs.filter((e) => { const n = Number(e.itemConfId); return n >= 107000 && n < 108000; });
ok(nest.every((e) => disp(e) === String(e.name || '').trim()), '普通巢穴蛋（107xxx）名字不变', nest.length + ' 个');

console.log('\n=== E. 导入路径（配置表未补全）===');
{
  const w2 = mk(), R2 = w2.Roco;
  ok(R2.eggDisplayNameOf({ name: '叮叮卯', petConfId: 3752008, itemConfId: 150852 }) === '异色叮叮卯',
    '未补配置时叮叮卯也兜底成异色叮叮卯');
  ok(R2.eggDisplayNameOf({ name: '诅咒狼灵', petConfId: 3761002, itemConfId: 150831 }) === '诅咒狼灵',
    '未补配置时诅咒狼灵保持原样');
  ok(R2.eggDisplayNameOf({ name: '鸭吉吉', petConfId: 3742001, itemConfId: 107221 }) === '鸭吉吉',
    '普通蛋不受影响');
}

console.log('\n=== F. 补进配置表的条目带体型区间 ===');
const cfg = P['3752008'];
ok(!!cfg, 'PetsConfig 里已补上 3752008');
if (cfg) {
  ok(cfg.name === '异色叮叮卯', '补全条目的名字正确', cfg.name);
  ok(cfg.heightLow != null && cfg.heightHigh > cfg.heightLow, '身高区间可用', cfg.heightLow + '~' + cfg.heightHigh);
  ok(cfg.weightLow != null && cfg.weightHigh > cfg.weightLow, '体重区间可用', cfg.weightLow + '~' + cfg.weightHigh);
}
ok(!P['3761002'], '诅咒狼灵**没有**被补进配置表（它不是异色）');

console.log('\n=== 异色头像 URL ===');
ok(/\/3752\/icon_yise\.png$/.test(R.yiseIconUrl(3752008)), 'R.yiseIconUrl(叮叮卯) → icon_yise.png', R.yiseIconUrl(3752008));
ok(R.yiseIconUrl(3761002) === '', '诅咒狼灵 → 空串（回退普通蛋图）');
ok(R.yiseIconUrl(3742001) === '', '鸭吉吉 → 空串');

// ---------------- G：端到端渲染 ----------------
const exported = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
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
  // ⚠ `gao.gs` 是页面上那行**外部统计脚本**（外网连不上 / 被拦是常态，不是页面缺陷）——
  //   别的套件都放行了它，这里以前漏了，结果全量跑的时候它会偶发 FAIL。
  //   只放行这一个**外部** host：本地脚本加载失败（拼错名字之类）必须报出来。
  vc.on('jsdomError', (e) => {
    const m = String(e.message);
    if (m.indexOf('gao.gs') >= 0) return;
    if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0) errs.push(m.slice(0, 160));
  });
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable',
    requestInterceptor: (req) => (String(req.url).indexOf('http://127.0.0.1') === 0 ? undefined : { response: new Response('', { status: 404 }) }),
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', exported); win.console.log = () => {}; win.console.warn = () => {}; }
  });
  dom.window.addEventListener('load', () => setTimeout(() => run(dom.window), 1500));
});

function run(win) {
  const d = win.document;
  const qa = (s) => Array.from(d.querySelectorAll(s));
  const click = (el) => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

  console.log('\n=== G. 端到端：result.html 蛋仓 ===');
  const tab = d.querySelector('[data-action="switch-tab"][data-tab="eggs"]');
  ok(!!tab, '找得到蛋 tab');
  if (tab) click(tab);

  const cards = qa('.egg-card');
  ok(cards.length > 0, '蛋卡片渲染出来了', cards.length + ' 张');

  const findCard = (conf) => cards.find((c) => {
    const img = c.querySelector('.egg-img');
    return img && String(img.getAttribute('data-egg-conf')) === conf;
  });

  const ddCard = findCard('3752008');
  ok(!!ddCard, '找得到叮叮卯的蛋卡片');
  if (ddCard) {
    const img = ddCard.querySelector('.egg-img');
    const nm = ddCard.querySelector('.egg-name');
    ok((nm.textContent || '').trim() === '异色叮叮卯', '卡片名字 = 异色叮叮卯', (nm.textContent || '').trim());
    ok(/\/3752\/egg_yise\.png$/.test(img.getAttribute('src') || ''), '卡片用官方异色蛋图 egg_yise.png', img.getAttribute('src'));
  }

  const zzCard = findCard('3761002');
  ok(!!zzCard, '找得到诅咒狼灵的蛋卡片');
  if (zzCard) {
    const img = zzCard.querySelector('.egg-img');
    const nm = zzCard.querySelector('.egg-name');
    ok((nm.textContent || '').trim() === '诅咒狼灵', '卡片名字 = 诅咒狼灵（没有异色前缀）', (nm.textContent || '').trim());
    ok(!/(egg|icon)_yise\.png$/.test(img.getAttribute('src') || ''), '卡片用普通蛋图，不是任何异色图', img.getAttribute('src'));
  }

  const names = qa('.egg-name').map((n) => (n.textContent || '').trim());
  ok(names.filter((n) => n === '异色叮叮卯').length === 1, '「异色叮叮卯」恰好出现 1 次');
  ok(!names.some((n) => n === '叮叮卯'), '不再出现退化的「叮叮卯」');

  console.log('\n=== H. 异色蛋的降级链：egg_yise → icon_yise → egg → 占位图 ===');
  if (ddCard) {
    const img = ddCard.querySelector('.egg-img');
    const fire = (el) => el.dispatchEvent(new win.Event('error', { bubbles: false }));
    ok(/\/3752\/egg_yise\.png$/.test(img.getAttribute('src') || ''), '① 起点 = egg_yise.png');
    fire(img);
    ok(/\/3752\/icon_yise\.png$/.test(img.getAttribute('src') || ''), '② 异色蛋图挂了 → 退异色头像', img.getAttribute('src'));
    fire(img);
    ok(/\/3752\/egg\.png$/.test(img.getAttribute('src') || ''), '③ 头像也挂了 → 退普通蛋图', img.getAttribute('src'));
    fire(img);
    ok(/egg_129\.webp$/.test(img.getAttribute('src') || ''), '④ 全挂 → 退占位图（不裂图）', img.getAttribute('src'));
  }

  ok(errs.length === 0, '无 jsdomError', errs[0] || '');
  finish();
}

function finish() {
  console.log('\n' + '='.repeat(56));
  console.log(fail === 0 ? '结果: 全部通过 ✔' : '结果: 有 ' + fail + ' 项失败 ✘');
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  srv.close();
  process.exit(fail === 0 ? 0 : 1);
}
