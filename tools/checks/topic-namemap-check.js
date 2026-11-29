/**
 * topic-namemap-check.js —— 课题卡片的**名字归一化**（「完成了却显示未完成」的根因）
 *
 * ## 现象（用户报的）
 * 「课题新加入的智辉章脑、星星眼等等，我有的任务完成了但是前端显示未完成」，
 *   修完引擎丢数据之后，用户又报「**还有很多**课题已经完成了但是前端显示没完成」。
 *
 * ## 根因：同一只精灵有**两套名字**，页面上因此出现两张卡片
 *   · `state.topics` / `state.topicList` 的键来自课题图鉴表的 archiveKey
 *     → **形态名**（「鸭吉吉_蓬松的样子」）；
 *   · 存档里宠物的 `species_name` 来自 HeightConfig
 *     → **基础名**（「鸭吉吉」）。
 *   上一个版本用 `species_name` 去和 topicList 的键比对，比不中就新建一张**空分组**
 *   → 页面上同时出现「鸭吉吉 0/10」和「鸭吉吉_蓬松的样子 7/10」两张卡，
 *   玩家看到的正是那张全 0 的。实测共有 **33 张 0/N 卡片**、**31 组**同名重复。
 *
 * ## 修法
 *   ① 归组前统一折算：`课题序号 → 玩家拥有的名字`（用 R.topicHbIdByArchiveKey）
 *   ② `listOf()` 加**反向匹配**：基础名 → 课题序号 → 该序号的 archiveKey
 *   ③ 内置图鉴表那级也改成按序号匹配
 *
 * ## 断言
 *   A 数据层：名字 ↔ 序号的双向映射
 *   B 真实 result.html：没有同名重复卡片、没有 0/N 卡片、合并后的卡片计数正确
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const WEBFILES = require('./load-web');
const { ROOT, WEB, fixture } = require('./paths');

const SAMPLE = fixture('combined-fixed.json');   // 用新引擎解析 16:44 抓包得到的数据

let pass = 0, fail = 0;
const ok = (c, l, e) => {
  if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); }
  else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); }
};

// ============================================================ A. 数据层
console.log('=== A. 名字 ↔ 课题序号 的双向映射 ===');
const d0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w0 = d0.window; w0.console.log = () => {}; w0.console.warn = () => {};
WEBFILES.loadInto(w0, 'shim,engine,data,patch');
const R = w0.Roco;

{
  const PAIRS = [['鸭吉吉', '鸭吉吉_蓬松的样子'], ['石肤蜥', '石肤蜥_本来的样子'], ['梦游', '梦游_穿旧睡衣的样子']];
  PAIRS.forEach(([base, form]) => {
    const idBase = R.topicHbIdByArchiveKey(base);
    const idForm = R.topicHbIdByArchiveKey(form);
    ok(idBase != null && idBase === idForm, base + ' 与 ' + form + ' 是同一个课题序号', String(idBase) + ' / ' + String(idForm));
    ok(R.topicArchiveKeyByHbId(idBase) === form, '序号 ' + idBase + ' 反查回形态名', R.topicArchiveKeyByHbId(idBase));
  });
  ok(R.topicHbIdByArchiveKey('智辉章脑') === 453, '智辉章脑 = 453', String(R.topicHbIdByArchiveKey('智辉章脑')));
  ok(R.topicHbIdByArchiveKey('这只不存在') === null, '不存在的名字返回 null');
}

// ============================================================ B. 真实页面
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/result.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

srv.listen(0, '127.0.0.1', () => {
  const vc = new VirtualConsole();
  vc.on('jsdomError', () => {});
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: 'http://127.0.0.1:' + srv.address().port + '/result.html',
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', fs.readFileSync(SAMPLE, 'utf8')); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => {
    const w = dom.window, d = w.document;
    const tabs = Array.from(d.querySelectorAll('[data-action="switch-tab"]'));
    const t = tabs.find((x) => /topic/i.test(x.getAttribute('data-tab') || ''));
    ok(!!t, '找到课题 tab');
    t.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));

    setTimeout(() => {
      const rows = Array.from(d.querySelectorAll('.topic-card-head')).map((h) => ({
        key: h.getAttribute('data-key'),
        cnt: (h.querySelector('.box-count') || {}).textContent || ''
      }));
      const map = {};
      rows.forEach((r) => { map[r.key] = r.cnt; });

      console.log('\n=== B1. 列表规模 ===');
      ok(rows.length > 400, '课题卡片已渲染（' + rows.length + ' 张）', String(rows.length));

      console.log('\n=== B2. 不再有「基础名 / 形态名」重复卡片 ===');
      const base = (n) => String(n).split('_')[0];
      const byBase = {};
      rows.forEach((r) => { (byBase[base(r.key)] = byBase[base(r.key)] || []).push(r); });
      const dups = Object.keys(byBase).filter((b) => byBase[b].length > 1);
      ok(dups.length === 0, '同一个课题序号只出现一张卡片',
        dups.slice(0, 5).map((b) => byBase[b].map((x) => x.key + '(' + x.cnt + ')').join('|')).join('  '));

      console.log('\n=== B3. 不再有全 0 的卡片（用户报的「显示未完成」）===');
      const zeros = rows.filter((r) => /^0\//.test(r.cnt));
      ok(zeros.length === 0, '0/N 卡片数为 0',
        zeros.slice(0, 8).map((r) => r.key + '=' + r.cnt).join(', '));

      console.log('\n=== B4. 合并后的卡片显示正确的完成数 ===');
      // 这些都是修复前显示 0/N、实际有进度的（值取自 16:44 抓包）
      [['鸭吉吉', 9, 10], ['蹦蹦种子', 4, 4], ['蹦蹦花', 7, 9], ['黑化加尔', 5, 5],
       ['月亮砣', 5, 11], ['石肤蜥', 2, 4], ['权杖-V', 6, 7], ['风滚暮虫', 8, 10]].forEach(([nm, dn, tt]) => {
        const cnt = map[nm];
        ok(cnt === dn + '/' + tt, nm + ' 显示 ' + dn + '/' + tt, cnt || '(不在列表里)');
      });

      console.log('\n=== B5. 原本正常的精灵没被改坏 ===');
      [['迪莫', '7/7'], ['喵喵', '3/3'], ['火花', '3/3']].forEach(([nm, want]) => {
        ok(map[nm] === want, nm + ' 仍是 ' + want, map[nm] || '(不在列表里)');
      });
      ok(map['鸭吉吉_蓬松的样子'] === undefined,
        '形态名不再单独出一张卡（已合并到玩家拥有的名字下）', map['鸭吉吉_蓬松的样子']);

      srv.close();
      console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail ? '✘' : '✔'));
      process.exit(fail ? 1 : 0);
    }, 1500);
  }, 1800));
});
