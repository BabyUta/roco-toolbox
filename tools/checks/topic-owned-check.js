/**
 * 课题列表：存档里**拥有但没做过**的精灵，也要能显示 / 搜到。
 *
 * ## 根因（两道关卡，缺一不可）
 *
 * 1. `topicGroups()` 的遍历起点是 `state.topics`（完成记录）——**没做过的精灵进不来**；
 *    服务器清单 `state.topicList` 也不含它们（课题未解锁）。
 * 2. `hbIdByArchiveKey()` 的「名字 → 图鉴 id」索引只建立在**引擎的 442 条图鉴快照**上，
 *    而 `data/topic-tasks.js` 有 **468 只** —— 多出的 78 只（星星眼、智辉章脑、卡洛儿…）
 *    **连任务定义都取不到**，界面上只剩「课题 N」占位。
 *
 * 修法：
 *   · `hbIdByArchiveKey` 加一层「任务表精灵名 → id」兜底（形态名先归一到基础名）
 *   · 新增 `R.topicTasksOf(name)` 取整张任务表
 *   · `topicGroups()` 把「存档里拥有 且 任务表里有数据」的精灵并进列表
 *   · `topicListFor()` 加第三级兜底：用任务表铺题（无 count → need = null）
 *
 * ## 断言
 *   A. 数据层：新精灵查得到任务；原有精灵不受影响
 *   B. 真实 result.html：课题列表里有它们、检索搜得到、任务是真实文案
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');

const WEBFILES = require('./load-web');
const { ROOT, WEB, fixture } = require('./paths');

const SAMPLE = fixture('sample-new.json');

let pass = 0, fail = 0;
const ok = (c, l, e) => {
  if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); }
  else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); }
};

// ============================================================ A. 数据层

const dom0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w0 = dom0.window;
w0.console.log = () => {}; w0.console.warn = () => {};
WEBFILES.loadInto(w0, 'shim,engine,data,patch');
const R = w0.Roco;
const combined = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
const raw = R.combinedToRaw(combined);

console.log('=== A1. 名字索引兜底（引擎快照只有 442 条，任务表有 468 只）===');
const NEW_SPRITES = ['星星眼', '智辉章脑'];
NEW_SPRITES.forEach((nm) => {
  const list = R.topicTasksOf(nm);
  ok(Array.isArray(list) && list.length === 7, nm + ' 能查到任务（7 条）', list ? list.length + ' 条' : 'null');
  const t1 = R.topicTaskOf(nm, 1);
  ok(!!t1 && String(t1[2]).length > 0, nm + ' 第 1 题有真实文案（不是「课题 N」）',
    t1 ? String(t1[1]) + ' / ' + String(t1[2]).slice(0, 16) : 'null');
});

console.log('\n=== A2. 原有行为不变 ===');
ok((R.topicTasksOf('迪莫') || []).length === 7, '迪莫仍是 7 条');
ok((R.topicTasksOf('鸭吉吉_蓬松的样子') || []).length === 10, '形态名仍归一到基础名查（鸭吉吉 10 条）');
ok((R.topicTasksOf('鸭吉吉') || []).length === 10, '基础名也查得到');
ok(R.topicTasksOf('这只精灵不存在') === null, '不存在的名字返回 null（不凭空造数据）');

console.log('\n=== A3. 存档里确实拥有这两只 ===');
const owned = new Set((raw.pets || []).map((p) => p.species_name));
NEW_SPRITES.forEach((nm) => ok(owned.has(nm), '存档里有 ' + nm));
ok(!raw.topics || !Object.keys(raw.topics).some((k) => k.startsWith('星星眼:')),
  '它们确实**没有任何完成记录**（所以原来进不了列表）');

// ============================================================ B. 真实页面

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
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
  vc.on('jsdomError', () => {});
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', fs.readFileSync(SAMPLE, 'utf8')); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => run(dom.window), 1500));
});

function topicKeys(d) {
  return Array.from(d.querySelectorAll('.topic-card-head')).map((e) => e.getAttribute('data-key'));
}

function run(win) {
  const d = win.document;
  console.log('\n=== B1. 切到课题 tab ===');
  const tabs = Array.from(d.querySelectorAll('[data-action="switch-tab"]'));
  const topicTab = tabs.find((t) => /topic/i.test(t.getAttribute('data-tab') || ''));
  ok(!!topicTab, '找到课题 tab', tabs.map((t) => t.getAttribute('data-tab')).join(', '));
  if (!topicTab) return finish();
  topicTab.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

  setTimeout(() => {
    const keys = topicKeys(d);
    console.log('\n=== B2. 列表里有它们吗 ===');
    ok(keys.length > 400, '课题列表已渲染（' + keys.length + ' 只）', String(keys.length));
    NEW_SPRITES.forEach((nm) => ok(keys.indexOf(nm) >= 0, '列表里有 ' + nm));
    ok(keys.indexOf('迪莫') >= 0, '原有精灵仍在列表里（迪莫）');

    // 任务是真实文案，不是「课题 N」
    const head = d.querySelector('.topic-card-head[data-key="星星眼"]');
    if (head) {
      head.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
      // ⚠ 展开会触发 paintTab() 整块重渲染 —— 旧的 DOM 引用已经失效，必须重新查
      const head2 = d.querySelector('.topic-card-head[data-key="星星眼"]');
      const card = head2 && head2.closest('.topic-card');
      const txt = card ? (card.textContent || '').replace(/\s+/g, ' ') : '';
      ok(!/课题 \d/.test(txt), '展开后是真实任务文案，没有「课题 N」占位', txt.slice(0, 90));
      ok(/捕捉/.test(txt), '任务文案里有「捕捉」这类类别词', txt.slice(0, 90));
    } else {
      ok(false, '能找到星星眼的卡片头');
    }

    setTimeout(() => {
      console.log('\n=== B3. 检索能搜到 ===');
      const input = d.querySelector('input[data-input="topicSearch"]');
      ok(!!input, '找到课题检索框');
      if (input) {
        input.value = '星星眼';
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
        setTimeout(() => {
          const k2 = topicKeys(d);
          ok(k2.indexOf('星星眼') >= 0, '搜「星星眼」能命中', k2.slice(0, 5).join(', '));
          ok(k2.length < 20, '检索确实收窄了结果（' + k2.length + ' 只）', String(k2.length));
          finish();
        }, 400);
      } else {
        finish();
      }
    }, 400);
  }, 500);
}

function finish() {
  srv.close();
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
  process.exit(fail === 0 ? 0 : 1);
}
