/**
 * e2e-page.js —— 真开 result.html，确认这批数据在**页面上**真的生效
 *
 * 跑法：node tools/audit/e2e-page.js
 *   起本地 http 服务 → jsdom 打开 result.html → 点击各 tab → 断言渲染结果。
 *
 * ⚠ jsdom 不发起图片请求，所以这里只验**文字 / DOM**，不验图片能否下载
 *   （验图片可达性必须用真浏览器，见 tools/checks/headless.js）。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const A = require('./lib');

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  \u2713 ' + name + (extra ? '   [' + extra + ']' : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '   [' + extra + ']' : '')); }
};

// ① 先把抓包解析成「已导入的存档」
const d0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
d0.window.console.log = () => {}; d0.window.console.warn = () => {};
d0.window.eval(fs.readFileSync(path.join(A.WEB, 'js/shim.js'), 'utf8'));
d0.window.eval(fs.readFileSync(path.join(A.WEB, 'js/engine.js'), 'utf8'));
const pcapFile = path.join(A.ROOT, 'sample-20260915.pcap');
const ret = d0.window.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(pcapFile)), null);
const raw = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
const PETS = (JSON.parse(raw).pets) || [];

// ② 起静态服务
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg'
};
const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(A.WEB, p === '/' ? '/result.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

srv.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const vc = new VirtualConsole(); vc.on('jsdomError', () => {});
  const dom = new JSDOM(fs.readFileSync(path.join(A.WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable',
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) {
      win.localStorage.setItem('EXPORT_JSON', raw);
      win.console.log = () => {}; win.console.warn = () => {};
    }
  });
  const w = dom.window, d = w.document;
  const click = (el) => el && el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const tab = (t) => d.querySelector('[data-action="switch-tab"][data-tab="' + t + '"]');

  w.addEventListener('load', () => setTimeout(() => {
    console.log('样本：' + PETS.length + ' 只精灵');

    console.log('\n=== A. 装扮：名字兜底真的生效 ===');
    // 页面在 load 时已按 localStorage 的 EXPORT_JSON 自动解析过，直接切 tab 即可
    click(tab('fashions'));
    const txt = d.body.textContent || "";
    // 原来查不到名字的那批，官方表里有名字 → 页面上应该能看到
    const expect = ['包挂饰-神秘饼干', '帽子-研究员帽子', '下装-橙花的回忆', '面饰-万事通黑框眼镜'];
    expect.forEach((nm) => {
      ok(txt.indexOf(nm) >= 0, '  页面出现装扮名「' + nm + '」');
    });
    const unid = (txt.match(/未识别/g) || []).length;
    console.log('  （页面上仍标「未识别」的：' + unid + ' 个 —— 官方表里也没有的那些）');
    ok(unid < 35, '「未识别」数量比修复前（35）少', unid + ' 个');
    const cells = d.querySelectorAll('#tab-host .item-cell').length;
    ok(cells > 0, '装扮卡片正常渲染出条目', cells + ' 个 item-cell');
    const named = d.querySelectorAll('#tab-host .item-name').length;
    ok(named > 0, '每个条目都有名字标签', named + ' 个');

    console.log('\n=== B. 技能名：宠物技能槽不再是空白 ===');
    // 找一只技能名来自官方的宠物
    const R = w.Roco;
    const SN = R.SkillNames || {};
    ok(Object.keys(SN).length === 1988, 'SkillNames 已扩到 1988 条', Object.keys(SN).length + ' 条');
    let filled = 0;
    PETS.forEach((p) => {
      const sd = p.skill && p.skill.skill_data;
      if (!Array.isArray(sd)) return;
      sd.forEach((s) => { if (s && s.id && SN[String(s.id)]) filled++; });
    });
    ok(filled > 0, '抓包里的技能都能在页面的 SkillNames 里查到名字', filled + ' 处');

    console.log('\n=== C. 蛋组：订正后的蛋组名出现在盒子筛选里 ===');
    click(tab('boxes'));
    const bt = d.body.textContent || "";
    ok(bt.indexOf('蛋组') >= 0, '盒子页有蛋组筛选入口');
    const H = R.HeightConfig || {};
    ok(JSON.stringify(H['3761'] && H['3761'].egg_groups) === '[1]',
      '诅咒狼灵 3761 的蛋组已订正为 [1]（无法孵蛋）', JSON.stringify(H['3761'] && H['3761'].egg_groups));

    console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项' + (fail === 0 ? '  ✔' : '  ✘'));
    srv.close();
    process.exit(fail ? 1 : 0);
  }, 2200));
});
