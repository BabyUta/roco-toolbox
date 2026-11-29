/**
 * 导出文件验收：
 *   A. 往返一致性 —— 「抓包原始数据直接渲染」与「导出文件导入渲染」
 *      产出的 HTML **逐字节相同**（这才是「不影响现有功能」的硬证据）。
 *   B. 结构契约（v3：只留 full）—— 不再产出 collections、category 判定、
 *      counts 摘要齐备、与 raw 往返一致、**旧导出文件仍可导入**。
 *   C. 体积 —— 抓包原始 JSON vs 导出文件。
 *
 * ⚠ 2026-09-13：B 段原为「v112 小程序兼容」。用户已明确不再要求兼容小程序，
 *    改掉 collections 后重写为「新格式契约 + 向后兼容」。
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const WEBFILES = require('./load-web');   // 网页脚本加载器（数据文件在 web/data/）
const { ROOT, WEB, pcap } = require('./paths');

const PCAP = pcap('capture-20260912-073955.pcap');
const V114TASKS = 'D:/360极速浏览器X下载/takewxapkg/takewxapkg/output/wx38b0bed275763e1b_v114/decompiled/others/utils/fruitTaskLink.js';
/** 旧导出文件（v2：带 collections），用于验证向后兼容。不在就跳过该项。 */
const OLDFILE = 'D:/项目/Re洛克工具箱/洛克王国_全部数据_青梅Catla_20260912_164613.json';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/result.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

/** 在 jsdom 里加载结果页，把所有 tab 都点一遍，返回 HTML 快照 */
function renderSnap(win, dataObj, cb) {
  const d = win.document;
  const click = el => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  const tabs = ['topics', 'boxes', 'eggs', 'handbooks', 'gulu', 'fruits', 'fashions'];
  const parts = [];
  let i = 0;
  (function next() {
    if (i >= tabs.length) return cb(parts.join('\n@@@\n'));
    const t = tabs[i++];
    click(d.querySelector('[data-action="switch-tab"][data-tab="' + t + '"]'));
    // 课题页：展开筛选规则 + 展开前 3 张卡片，覆盖技能行渲染
    if (t === 'topics') {
      click(d.querySelector('[data-action="toggle-topic-filter"]'));
      [].slice.call(d.querySelectorAll('.topic-card-head')).slice(0, 3)
        .forEach(h => click(h));
    }
    parts.push('=== ' + t + ' ===\n' + d.getElementById('tab-host').innerHTML);
    setTimeout(next, 60);
  })();
}

function boot(dataText, cb) {
  const vc = new VirtualConsole(); vc.on('jsdomError', () => {});
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: srv.url + 'result.html', runScripts: 'dangerously', resources: 'usable',
    pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', dataText); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => cb(dom.window), 1200));
}

function main() {
  // ---------- 准备：跑一次抓包，拿到 raw 与 combined ----------
  const { JSDOM: J2 } = require('jsdom');
  const dom = new J2('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = dom.window;
  w.eval(fs.readFileSync(path.join(WEB, 'js/shim.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(WEB, 'js/engine.js'), 'utf8'));
  WEBFILES.loadInto(w, 'data,patch');
  const R = w.Roco;
  const ret = R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(PCAP)), null);
  const raw = typeof ret.exportJson === 'string' ? JSON.parse(ret.exportJson) : ret.exportJson;
  const combined = R.buildCombinedExport(raw);

  console.log('=== C. 体积 ===');
  const rawText = JSON.stringify(raw);
  const combText = JSON.stringify(combined);
  console.log('   抓包原始 JSON  : ' + rawText.length + ' 字符 (' + (rawText.length / 1048576).toFixed(2) + ' MB)');
  console.log('   导出文件（v3） : ' + combText.length + ' 字符 (' + (combText.length / 1048576).toFixed(2) + ' MB)');
  console.log('   → 压掉 ' + ((1 - combText.length / rawText.length) * 100).toFixed(1) + '%');
  ok(combined.full.__enc === 1, 'full 带 __enc 版本标记');
  ok(!Array.isArray(combined.full.pets), 'full.pets 已是列式结构（非数组）');

  console.log('\n=== B. 导出文件结构契约（v3：只留 full）===');
  ok(combined.full && typeof combined.full === 'object', '顶层有 full');
  ok(combined.collections === undefined, '不再产出 collections（v3 起）');
  ok(combined.category === 'combined', 'category === "combined"（文件类型判定依据）');
  ok(combined.counts && typeof combined.counts === 'object', 'counts 摘要在');
  ['boxes', 'eggs', 'handbooks', 'gulu', 'fruits', 'fashions', 'topics'].forEach(k => {
    ok(combined.counts[k] !== undefined, 'counts.' + k + ' 存在');
  });
  ok(R.isCombinedExport(combined) === true, 'isCombinedExport 认得新文件（无 collections）');
  ok(R.isCombinedExport(raw) === false, '原始格式不被误判成导出文件');
  const back = R.combinedToRaw(combined);
  ok(back.pets.length === (raw.pets || []).length, '往返后精灵数与 raw 一致',
    back.pets.length + ' vs ' + (raw.pets || []).length);
  ok(Object.keys(back.topics).length === Object.keys(raw.topics || {}).length,
    '往返后课题记录与 raw 一致',
    Object.keys(back.topics).length + ' vs ' + Object.keys(raw.topics || {}).length);
  ok(Object.keys(back.topicList).length === Object.keys(raw.topicList || {}).length,
    '往返后课题清单与 raw 一致',
    Object.keys(back.topicList).length + ' vs ' + Object.keys(raw.topicList || {}).length);

  console.log('\n=== B2. 向后兼容：旧导出文件（带 collections）===');
  if (fs.existsSync(OLDFILE)) {
    const od = JSON.parse(fs.readFileSync(OLDFILE, 'utf8'));
    ok(R.isCombinedExport(od) === true, '旧文件仍被认成导出文件');
    ok(!!(od.collections && typeof od.collections === 'object'), '旧文件确实带 collections（对照）');
    const ob = R.combinedToRaw(od);
    ok(ob.pets.length > 0, '旧文件仍能解出宠物数据', ob.pets.length + ' 只');
    ok(!!(ob.topicList && Object.keys(ob.topicList).length > 0),
      '旧文件课题清单可用', Object.keys(ob.topicList).length + ' 条');
  } else {
    console.log('   （跳过：旧文件不在 ' + OLDFILE + '）');
  }

  console.log('\n=== A. 渲染往返一致性 ===');
  boot(rawText, function (w1) {
    renderSnap(w1, raw, function (snap1) {
      boot(combText, function (w2) {
        renderSnap(w2, combined, function (snap2) {
          const same = snap1 === snap2;
          ok(same, '压缩文件导入后的渲染与抓包原始数据逐字节一致',
            same ? snap1.length + ' 字节' : '不一致（' + snap1.length + ' vs ' + snap2.length + '）');
          if (!same) {
            fs.writeFileSync('snap-raw.html', snap1, 'utf8');
            fs.writeFileSync('snap-compact.html', snap2, 'utf8');
            let i = 0;
            while (i < snap1.length && i < snap2.length && snap1[i] === snap2[i]) i++;
            console.log('   首个差异 @' + i);
            console.log('   raw    : ' + JSON.stringify(snap1.slice(Math.max(0, i - 90), i + 90)));
            console.log('   compact: ' + JSON.stringify(snap2.slice(Math.max(0, i - 90), i + 90)));
          }
          console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
          srv.close(); process.exit(fail === 0 ? 0 : 1);
        });
      });
    });
  });
}

/** 另起一个干净窗口，只为了拿到「未压缩的 full」用于对比体积 */
function buildPlainFull(R, raw) {
  const plain = JSON.parse(JSON.stringify(raw));
  return {
    player: plain.player || null, pets: plain.pets || [], boxes: plain.boxes || [],
    eggs: plain.eggs || [], handbooks: plain.handbooks || [], gulu_inventory: plain.gulu_inventory || null,
    fruits: plain.fruits || [], fashions: plain.fashions || [], topics: plain.topics || {},
    topicList: plain.topicList || {}, stats: plain.stats || {}
  };
}

srv.listen(0, '127.0.0.1', () => { srv.url = 'http://127.0.0.1:' + srv.address().port + '/'; main(); });
