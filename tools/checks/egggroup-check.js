/**
 * 蛋组筛选检查（egggroup-check）
 *
 * 需求：精灵盒子筛选栏「大块头/小不点/婉转声/粗嗓门」右边加一个「蛋组 N/2」
 *（N = 已选，最多同时选 2 个）；精灵详情里「获取途径」右边加「蛋组」。
 *
 * 数据来源：**抓包数据本身就有** `pet.egg_groups`（数字 id）与 `pet.egg_group_names`。
 *
 * 跑法：node egggroup-check.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const WEBFILES = require('./load-web');
const { ROOT, WEB, pcap } = require('./paths');

const PCAP = pcap('sample-20260915.pcap');

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  \u2713 ' + name + (extra ? '   [' + extra + ']' : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '   [' + extra + ']' : '')); }
};

// ① 引擎解析样本 → 当作「已导入的存档」
const d0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
d0.window.console.log = () => {}; d0.window.console.warn = () => {};
WEBFILES.loadInto(d0.window, 'shim,engine,data,patch');
const ret = d0.window.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
const raw = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
const PETS = JSON.parse(raw).pets || [];
console.log('样本：' + PETS.length + ' 只精灵');

const eggIds = (p) => (Array.isArray(p.egg_groups) ? p.egg_groups.map(Number).filter((n) => n > 0) : []);
const hitAny = (p, ids) => eggIds(p).some((g) => ids.indexOf(g) >= 0);

// ============================================================ A. 数据 & 表
console.log('\n=== A. 蛋组数据与表 ===');
const withEgg = PETS.filter((p) => eggIds(p).length > 0).length;
ok(withEgg / PETS.length > 0.98, '抓包数据自带蛋组（覆盖率 > 98%）', withEgg + ' / ' + PETS.length);

const allIds = new Set();
PETS.forEach((p) => eggIds(p).forEach((i) => allIds.add(i)));
ok(allIds.size === 15, '数据里出现 15 个蛋组', '实际 ' + allIds.size + ' 个: ' + [...allIds].sort((a, b) => a - b).join(','));

// 名字与数据里 egg_group_names 对齐（除 id=1 改写成「无法孵蛋」）
const uiSrc = fs.readFileSync(WEB + '/js/result-ui.js', 'utf8');
const table = [];
const re = /\{ id:\s*(\d+),\s*label:\s*"([^"]+)"\s*\}/g;
let m;
while ((m = re.exec(uiSrc))) table.push({ id: Number(m[1]), label: m[2] });
ok(table.length === 15, 'result-ui.js 里有 15 个蛋组定义', '实际 ' + table.length);
ok(table.map((t) => t.id).join(',') === Array.from({ length: 15 }, (_, i) => i + 1).join(','),
  '蛋组 id 是 1..15 且连续');

const dataNames = {};
PETS.forEach((p) => (p.egg_groups || []).forEach((g, i) => { dataNames[Number(g)] = (p.egg_group_names || [])[i]; }));
const mism = table.filter((t) => t.id !== 1 && dataNames[t.id] && dataNames[t.id] !== t.label);
ok(mism.length === 0, '表里名字与抓包数据一致（只有 id=1 除外）',
  mism.length ? mism.map((x) => x.id + ':' + x.label + '≠' + dataNames[x.id]).join(',') : 'id=1 = 无法孵蛋（游戏里叫「无」）');
ok(table.find((t) => t.id === 1).label === '无法孵蛋', 'id=1 显示成「无法孵蛋」（不沿用游戏的「无」）');
ok(/EGG_GROUP_MAX\s*=\s*2/.test(uiSrc), '最多可选 2 个（EGG_GROUP_MAX = 2）');

// ============================================================ B. 端到端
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
  const vc = new VirtualConsole(); vc.on('jsdomError', () => {});
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable',
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', raw); win.console.log = () => {}; win.console.warn = () => {}; }
  });
  const w = dom.window, d = w.document;
  const click = (el) => el && el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const slots = () => Array.from(d.querySelectorAll('.box-slot[data-gid]'));
  const slotGids = () => slots().map((s) => String(s.getAttribute('data-gid')));
  const petByGid = new Map(PETS.map((p) => [String(p.gid), p]));
  const eggBtn = () => Array.from(d.querySelectorAll('.filter-chip')).find((c) => /^蛋组/.test(c.textContent || ''));
  const eggChip = (label) => Array.from(d.querySelectorAll('.egg-chip')).find((c) => (c.textContent || '').trim() === label);

  w.addEventListener('load', () => setTimeout(() => {
    console.log('\n=== B. 端到端：真点筛选栏 ===');
    click(d.querySelector('[data-action="switch-tab"][data-tab="boxes"]'));

    const total = slots().length;
    ok(total > 0, '① 盒子渲染出精灵', total + ' 只');

    const btn0 = eggBtn();
    ok(!!btn0, '② 筛选栏里有「蛋组」按钮', btn0 && btn0.textContent.trim());
    ok(/蛋组\s*0\/2/.test((btn0.textContent || '').replace(/\s+/g, '')),
      '   初始显示 0/2', btn0 && btn0.textContent.trim());
    ok(!d.querySelector('.egg-group-panel'), '   15 个蛋组默认收起（不占筛选栏空间）');

    click(btn0);
    const panel = d.querySelector('.egg-group-panel');
    ok(!!panel, '③ 点一下展开蛋组面板');
    ok(panel && panel.querySelectorAll('.egg-chip').length === 15,
      '   面板里 15 个蛋组', panel && panel.querySelectorAll('.egg-chip').length + ' 个');

    // 选「动物组」(6)
    click(eggChip('动物组'));
    let gids = slotGids();
    ok(gids.length > 0 && gids.length < total, '④ 选「动物组」后结果变少', total + ' → ' + gids.length);
    ok(gids.every((g) => hitAny(petByGid.get(g), [6])), '   渲染出的每只都含动物组');
    ok(/蛋组\s*1\/2/.test((eggBtn().textContent || '').replace(/\s+/g, '')), '   计数变成 1/2', eggBtn().textContent.trim());
    const expected6 = PETS.filter((p) => hitAny(p, [6])).length;

    // 再选「植物组」(8) → 或关系
    click(eggChip('植物组'));
    gids = slotGids();
    ok(/蛋组\s*2\/2/.test((eggBtn().textContent || '').replace(/\s+/g, '')), '⑤ 再选「植物组」→ 2/2', eggBtn().textContent.trim());
    ok(gids.every((g) => hitAny(petByGid.get(g), [6, 8])), '   每只都含「动物组 或 植物组」');
    const expected68 = PETS.filter((p) => hitAny(p, [6, 8])).length;
    ok(expected68 > expected6, '   两选比单选命中更多（确实是「或」）', expected6 + ' → ' + expected68);

    // 选第 3 个 → 应被忽略
    const before = slotGids().length;
    click(eggChip('妖精组'));
    ok(slotGids().length === before, '⑥ 选第 3 个（妖精组）被忽略，结果不变', before + ' 只');
    ok(/蛋组\s*2\/2/.test((eggBtn().textContent || '').replace(/\s+/g, '')), '   计数仍是 2/2');
    ok(!eggChip('妖精组').className.match(/active/), '   第 3 个没有被选中（不静默挤掉前面的）');

    // 取消一个 → 回到单选
    click(eggChip('植物组'));
    ok(/蛋组\s*1\/2/.test((eggBtn().textContent || '').replace(/\s+/g, '')), '⑦ 取消「植物组」→ 1/2');
    ok(slotGids().every((g) => hitAny(petByGid.get(g), [6])), '   结果只剩动物组');

    // 全部取消 → 恢复
    click(eggChip('动物组'));
    ok(slotGids().length === total, '⑧ 全部取消 → 恢复全部', slotGids().length + ' 只');
    ok(/蛋组\s*0\/2/.test((eggBtn().textContent || '').replace(/\s+/g, '')), '   计数回到 0/2');

    // ============================================================ C. 详情页
    console.log('\n=== C. 详情页：获取途径右边有蛋组 ===');
    click(eggChip('动物组'));   // 缩小范围，随便点一只
    const first = slots()[0];
    click(first);
    const modal = d.querySelector('.modal-overlay');
    ok(!!modal, '打开精灵详情');
    const items = Array.from(modal.querySelectorAll('.detail-item'));
    const keys = items.map((it) => (it.querySelector('.detail-k') || {}).textContent);
    const gIdx = keys.indexOf('蛋组');
    ok(gIdx >= 0, '详情里有「蛋组」项');
    ok(gIdx === keys.indexOf('获取途径') + 1, '   紧跟在「获取途径」右边', keys.join(' | '));
    const pet = petByGid.get(String(d.querySelector('.box-slot[data-gid]').getAttribute('data-gid')));
    const shown = (items[gIdx].querySelector('.detail-v') || {}).textContent;
    ok(!!shown && shown !== '\u2014', '   蛋组有值', shown);
    const want = eggIds(pet).map((i) => table.find((t) => t.id === i).label).join('\u3001');
    ok(shown === want, '   与抓包数据一致（id -> 名字映射正确）', shown + ' ← ' + JSON.stringify(eggIds(pet)));
    ok(/detail-item/.test(items[gIdx].className), '   UI 与其它详情项统一（同一个 .detail-item）');

    console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
    srv.close();
    process.exit(fail ? 1 : 0);
  }, 1600));
});
