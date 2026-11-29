/**
 * 异色 / 炫彩筛选 端到端检查（mutfilter-e2e）
 *
 * 起本地 http 服务 → 真开 result.html → 真点筛选栏 → 核对渲染结果。
 *
 * ⚠⚠ 语义（第 46 次修订修正）：异色与炫彩**不是互斥的** —— 一只精灵可以
 *   **既是异色又是炫彩**（`mutation_type = 9`，样本 59 只）。所以：
 *     · 两个 chip 是**独立开关**，可以同时选中；
 *     · 点「炫彩」**不该**把「异色」自动取消；
 *     · 两者兼具的精灵**应该**同时挂两个徽章；
 *     · 同时选两个 = 命中任一即保留（「或」）。
 *   权威真值 = 引擎的驼峰字段 `isShiny` / `isColorful`（121 / 170，重叠 59）。
 *
 * 跑法：node mutfilter-e2e.js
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

// ① 引擎解析 → 当作已导入的存档
const d0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
d0.window.console.log = () => {}; d0.window.console.warn = () => {};
WEBFILES.loadInto(d0.window, 'shim,engine,data,patch');
const ret = d0.window.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
const raw = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
const PETS = JSON.parse(raw).pets || [];

const M = (p) => Number(p.mutation_type != null ? p.mutation_type : p.mutationType);
// ⚠ 权威真值：引擎写好的驼峰字段；`is_xuancai` 在宠物对象上**不存在**，别用
const wantShiny = (p) => p.isShiny === true || p.is_shiny === true || M(p) === 1 || M(p) === 9;
// ⚠⚠ 炫彩**包含** 9 号（9 = 1001₂，异色位与炫彩位都置）
const wantXc = (p) => p.isColorful === true || p.colorful === true || M(p) === 8 || M(p) === 9;
const BOTH = PETS.filter((p) => wantShiny(p) && wantXc(p)).length;
console.log('样本：' + PETS.length + ' 只精灵，其中异色 ' + PETS.filter(wantShiny).length +
  '、炫彩 ' + PETS.filter(wantXc).length + '、**两者兼具 ' + BOTH + '**');

// ② 起静态服务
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
  const gids = () => slots().map((s) => String(s.getAttribute('data-gid')));
  const byGid = new Map(PETS.map((p) => [String(p.gid), p]));
  const chip = (label) => Array.from(d.querySelectorAll('.filter-chip')).find((c) => (c.textContent || '').trim().indexOf(label) === 0);

  w.addEventListener('load', () => setTimeout(() => {
    console.log('\n=== A. 筛选栏出现两个新 chip ===');
    click(d.querySelector('[data-action="switch-tab"][data-tab="boxes"]'));
    const total = slots().length;
    ok(total > 0, '① 盒子渲染出精灵', total + ' 只');

    const yBtn = chip('异色'), xBtn = chip('炫彩');
    ok(!!yBtn, '② 有「异色」筛选', yBtn && yBtn.textContent.trim());
    ok(!!xBtn, '   有「炫彩」筛选', xBtn && xBtn.textContent.trim());
    ok(/异色\s*\(\d+\)/.test((yBtn.textContent || '').replace(/\s+/g, ' ')), '   异色带数量', yBtn.textContent.trim());
    ok(/炫彩\s*\(\d+\)/.test((xBtn.textContent || '').replace(/\s+/g, ' ')), '   炫彩带数量', xBtn.textContent.trim());

    // 位置：必须在蛋组左边
    const bar = d.querySelector('.filter-chips');
    const kids = Array.from(bar.children).map((c) => (c.textContent || '').trim());
    const iy = kids.findIndex((t) => t.indexOf('异色') === 0);
    const ix = kids.findIndex((t) => t.indexOf('炫彩') === 0);
    const ie = kids.findIndex((t) => t.indexOf('蛋组') === 0);
    ok(iy >= 0 && ie >= 0 && iy < ie, '③ 异色在蛋组左边', kids.join(' | '));
    ok(ix === iy + 1 && ix < ie, '   炫彩紧邻异色、也在蛋组左边');

    console.log('\n=== B. 点「异色」筛选 ===');
    click(yBtn);
    let g = gids();
    const wS = PETS.filter(wantShiny).length;
    ok(g.length > 0 && g.length < total, '④ 结果变少', total + ' → ' + g.length);
    ok(g.length === wS, '   命中数与真值一致', g.length + ' / 真值 ' + wS);
    ok(g.every((id) => wantShiny(byGid.get(id))), '   渲染出的每只都真的是异色');
    ok(/active/.test(chip('异色').className), '   按钮变成选中态');

    console.log('\n=== C. **再加**「炫彩」（两个独立开关，可同时选中）===');
    // ⚠⚠ 关键：点「炫彩」不能把「异色」取消掉 —— 一只精灵可以两者兼具
    click(chip('炫彩'));
    g = gids();
    ok(/active/.test(chip('异色').className), '⑤ 异色**仍在选中态**（没有被自动取消）');
    ok(/active/.test(chip('炫彩').className), '   炫彩也进入选中态（两个同时亮）');
    const wS2 = PETS.filter(wantShiny).length, wX2 = PETS.filter(wantXc).length;
    const wEither = PETS.filter((p) => wantShiny(p) || wantXc(p)).length;
    ok(g.length === wEither, '⑥ 两个都选 = 命中任一即保留（「或」）',
      g.length + ' / 真值 ' + wEither + '（异色 ' + wS2 + ' ∪ 炫彩 ' + wX2 + '，去重 ' + wEither + '）');
    ok(g.every((id) => wantShiny(byGid.get(id)) || wantXc(byGid.get(id))), '   每只至少是其中之一');

    console.log('\n=== D. 只留「炫彩」：取消异色 ===');
    click(chip('异色'));
    g = gids();
    ok(!/active/.test(chip('异色').className), '⑦ 异色取消选中');
    ok(/active/.test(chip('炫彩').className), '   炫彩仍选中（互不影响）');
    ok(g.length === wX2, '⑧ 炫彩命中数与真值一致', g.length + ' / 真值 ' + wX2);
    ok(g.every((id) => wantXc(byGid.get(id))), '   每只都真的是炫彩');
    // 兼具的 59 只必须在炫彩结果里 —— 这就是用户报的 bug
    const bothGids = PETS.filter((p) => wantShiny(p) && wantXc(p)).map((p) => String(p.gid));
    const missBoth = bothGids.filter((id) => g.indexOf(id) < 0);
    ok(missBoth.length === 0, '⑨ ⚠ 「既是异色又是炫彩」的**全部**出现在炫彩结果里',
      (bothGids.length - missBoth.length) + '/' + bothGids.length +
      (missBoth.length ? '，漏掉：' + missBoth.slice(0, 5).join('、') : ''));

    console.log('\n=== E. 再点一次取消 → 恢复全部 ===');
    click(chip('炫彩'));
    ok(gids().length === total, '⑩ 取消筛选 → 恢复全部', gids().length + ' 只');
    ok(!/active/.test(chip('炫彩').className), '   按钮恢复未选态');

    console.log('\n=== F. 与其它筛选叠加 ===');
    click(chip('异色'));
    click(chip('蛋组'));
    const eggChip = (label) => Array.from(d.querySelectorAll('.egg-chip')).find((c) => (c.textContent || '').trim() === label);
    click(eggChip('动物组'));
    g = gids();
    ok(g.length > 0 && g.length <= PETS.filter(wantShiny).length, '⑪ 异色 + 动物组 能叠加', g.length + ' 只');
    ok(g.every((id) => wantShiny(byGid.get(id))), '   异色条件仍生效');
    ok(/蛋组\s*1\/2/.test((chip('蛋组').textContent || '').replace(/\s+/g, '')), '   蛋组计数仍是 1/2');

    console.log('\n=== G. 重置 ===');
    const reset = d.querySelector('[data-action="reset-box-filter"]');
    ok(!!reset, '⑫ 有重置按钮');
    click(reset);
    ok(gids().length === total, '   重置后恢复全部', gids().length + ' 只');
    ok(!/active/.test(chip('异色').className), '   异色也清空了');

    console.log('\n=== H. 徽章**应该**叠加（两者兼具的精灵挂两个）===');
    // ⚠ 不改筛选，直接看不筛选状态下全盒子：兼具的 59 只应该同时挂两个徽章
    let both = 0;
    slots().forEach((s) => {
      const hasShiny = !!s.querySelector('.slot-shiny-badge');
      const hasXc = !!s.querySelector('.slot-xuancai-badge');
      if (hasShiny && hasXc) both++;
    });
    ok(both === BOTH, '⑬ 两者兼具的精灵**同时**挂「异色」「炫彩」两个徽章（互不遮挡）',
      both + ' 只 / 真值 ' + BOTH);
    ok(both > 0, '   样本里确实有兼具的精灵（不是空断言）', both + ' 只');

    console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
    srv.close();
    process.exit(fail ? 1 : 0);
  }, 1800));
});
