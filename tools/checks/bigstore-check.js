/**
 * 结果页「大导出恢复」检查（bigstore-check）
 *
 * 管什么：
 *   一份完整导出约 1~6 MB，**装不进 localStorage 的 5MB 配额**（超了 setItem 直接抛
 *   QuotaExceededError）。所以首页写完会兜底存进 IndexedDB（`RocoBigStore`），
 *   结果页读不到 EXPORT_JSON 时**必须**能从 IndexedDB 恢复，否则整页显示
 *   「精灵:0｜盒子:0｜…(数据为空)」—— 这正是用户报过的现象。
 *
 * 这套件专门造这个局面：**localStorage 空 + IndexedDB 有数据**，看结果页能不能渲染。
 *   （localStorage 有数据那条路已被 grasstab-check / ux-check 覆盖。）
 *   两个用例：
 *     ① IndexedDB 里是**原始导出**（persistExport 现在存的就是这种）
 *     ② IndexedDB 里是**紧凑导出**（category=combined）—— loadData / loadFromJsonText /
 *        loadFromBigStore 三处必须走同一条 combinedToRaw 适配，少一处就「有数据却渲染成空」
 *
 * 跑法：node bigstore-check.js
 *   NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules
 *   需要 jsdom + fake-indexeddb（缺 fake-indexeddb 则整段 SKIP，不计失败）
 *
 * ⚠ 本套件**不解析 pcap**，所以同进程开两个 JSDOM 是安全的
 *   （「一个进程只能有一个 pcap 解析过的 JSDOM」那条限制与这里无关）。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { WEB, fixture } = require('./paths');

let fakeIdb = null;
try { fakeIdb = require('fake-indexeddb'); } catch (e) { fakeIdb = null; }

let pass = 0, fail = 0;
let srv = null;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e !== undefined ? '  -> ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e !== undefined ? '  -> ' + e : '')); } };

function finish() {
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  try { srv && srv.close(); } catch (e) { /* 还没起服务器 */ }
  process.exit(fail ? 1 : 0);
}

if (!fakeIdb) { console.log('  SKIP 没有 fake-indexeddb（装到共享 node_modules 后才跑）'); return finish(); }

const RAW_FILE = fixture('sample.json');          // 原始导出（pets/boxes/… 平铺）
const CMP_FILE = fixture('sample-new.json');      // 紧凑导出（category=combined）

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

// ---------------------------------------------------------------- 预置 IndexedDB
function seedBigStore(rawText) {
  return new Promise((resolve, reject) => {
    const req = fakeIdb.indexedDB.open('roco_toolbox', 1);
    req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains('export')) db.createObjectStore('export'); };
    req.onsuccess = () => {
      const tx = req.result.transaction('export', 'readwrite');
      tx.objectStore('export').put(rawText, 'EXPORT_JSON');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}
function clearBigStore() {
  return new Promise((resolve) => {
    const req = fakeIdb.indexedDB.open('roco_toolbox', 1);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('export')) return resolve();
      const tx = db.transaction('export', 'readwrite');
      tx.objectStore('export').delete('EXPORT_JSON');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    };
    req.onerror = () => resolve();
  });
}

// ---------------------------------------------------------------- 起服务 + 跑用例
function startServer() {
  return new Promise((resolve) => {
    srv = http.createServer((rq, rs) => {
      const p = decodeURIComponent(rq.url.split('?')[0]);
      const f = path.join(WEB, p === '/' ? '/result.html' : p);
      if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
      rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
      rs.end(fs.readFileSync(f));
    });
    srv.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + srv.address().port + '/'));
  });
}

/** 开一个结果页：localStorage 一律为空，数据只在 IndexedDB 里 */
function openResultPage(base, logs, errs, extraLs, opts) {
  opts = opts || {};
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    const m = String(e.message);
    if (m.indexOf('gao.gs') >= 0) return;
    if (m.indexOf('fetch is not defined') >= 0) return;    // jsdom 的 window 没有 fetch
    if (m.indexOf('navigation') >= 0 || m.indexOf('Not implemented') >= 0 || m.indexOf('EventSource') >= 0) return;
    errs.push(m.slice(0, 200));
  });
  vc.on('log', (...a) => logs.push(a.map(String).join(' ')));
  vc.on('warn', (...a) => logs.push(a.map(String).join(' ')));
  vc.on('error', (...a) => logs.push(a.map(String).join(' ')));
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) {
      win.indexedDB = fakeIdb.indexedDB;
      win.IDBKeyRange = fakeIdb.IDBKeyRange;
      Object.keys(extraLs || {}).forEach((k) => { try { win.localStorage.setItem(k, extraLs[k]); } catch (e) {} });
      if (opts.quotaLimit) {
        // ⚠⚠ 必须改 **Storage.prototype**：jsdom 的 window.localStorage 是 getter，
        //   改实例上的 setItem 会被丢掉（踩过 → 表现为「配额根本没拦」）。
        const orig = win.Storage.prototype.setItem;
        win.Storage.prototype.setItem = function (k, v) {
          if (typeof v === 'string' && v.length > opts.quotaLimit) {
            const e = new Error('simulated quota'); e.name = 'QuotaExceededError'; throw e;
          }
          return orig.call(this, k, v);
        };
      }
    },
  });
  const w = dom.window;
  return new Promise((resolve) => {
    let ticks = 0;
    const timer = setInterval(() => {
      ticks++;
      if ((w.Roco && w.Roco.grassTrial) || ticks > 60) { clearInterval(timer); setTimeout(() => resolve(w), 1500); }
    }, 200);
  });
}

/** 导航条 → { 精灵, 盒子, 蛋仓, ... } */
function navNums(w) {
  const el = w.document.querySelector('.nav-status');
  const txt = el ? el.textContent : '';
  const o = { text: txt };
  txt.replace(/([\u4e00-\u9fa5]+):(\d+)/g, (m, k, v) => { o[k] = +v; });
  return o;
}

/** 逐个页签点一遍，返回 { key: 渲染字数 } */
function tabLens(w) {
  const d = w.document;
  const qa = (s) => [...d.querySelectorAll(s)];
  const click = (el) => el && el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  const out = {};
  ['boxes', 'eggs', 'handbooks', 'gulu', 'fruits', 'fashions', 'topics', 'grass'].forEach((k) => {
    const tab = qa('.tabs-bar .tab-item').find((t) => t.getAttribute('data-tab') === k);
    click(tab);
    const host = d.querySelector('#tab-host') || d.querySelector('.tab-host');
    out[k] = host ? host.textContent.replace(/\s+/g, '').length : -1;
  });
  return out;
}

function caseRaw(base) {
  console.log('\n=== A. IndexedDB 里是「原始导出」===');
  const logs = [], errs = [];
  const raw = fs.readFileSync(RAW_FILE, 'utf8');
  const exp = JSON.parse(raw);
  return seedBigStore(raw).then(() => openResultPage(base, logs, errs)).then((w) => {
    ok(!w.localStorage.getItem('EXPORT_JSON'), 'localStorage 里确实没有导出（造出「只能靠 IndexedDB」的局面）');
    ok(logs.some((m) => m.indexOf('已从 IndexedDB 恢复导出数据') >= 0),
      '结果页从 IndexedDB 恢复了导出（RocoBigStore.load 生效）');
    const n = navNums(w);
    console.log('  导航条：' + n.text.trim());
    ok(n.text.indexOf('数据为空') < 0, '导航条**没有**「数据为空」');
    ok(n['精灵'] === (exp.pets || []).length, '导航条精灵数与夹具一致', n['精灵'] + ' vs ' + (exp.pets || []).length);
    ok(n['盒子'] === (exp.boxes || []).length, '导航条盒子数与夹具一致', n['盒子'] + ' vs ' + (exp.boxes || []).length);
    ok(n['蛋仓'] === (exp.eggs || []).length, '导航条蛋仓数与夹具一致', n['蛋仓'] + ' vs ' + (exp.eggs || []).length);
    ok((n['精灵'] || 0) > 0 && (n['盒子'] || 0) > 0, '精灵 / 盒子都非零（不是「解析出来是空」）');
    const tabs = [...w.document.querySelectorAll('.tabs-bar .tab-item')];
    ok(tabs.length === 8, '结果页 8 个页签', String(tabs.length));
    const lens = tabLens(w);
    console.log('  各页签渲染字数：' + JSON.stringify(lens));
    // 数据非空的页签必须有实质内容（阈值给低一点：果实之类本来就只有几行）；空的至少渲染空态
    [['boxes', exp.pets], ['handbooks', exp.handbooks], ['gulu', (exp.gulu_inventory || {}).balls],
      ['fruits', exp.fruits], ['fashions', exp.fashions]].forEach(([k, arr]) => {
      const want = Array.isArray(arr) && arr.length > 0;
      ok(lens[k] > (want ? 60 : 0), '页签 ' + k + ' 有渲染内容', lens[k] + ' 字');
    });
    ok(lens.eggs >= 0, '页签 eggs 能切换（本夹具 0 个蛋，只要求不报错）', lens.eggs + ' 字');
    ok(errs.length === 0, '页面无未捕获异常（jsdomError）', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');
    w.close();
  });
}

function caseCompact(base) {
  console.log('\n=== B. IndexedDB 里是「紧凑导出」（category=combined）===');
  if (!fs.existsSync(CMP_FILE)) { console.log('  SKIP 缺少夹具 ' + CMP_FILE); return Promise.resolve(); }
  const logs = [], errs = [];
  return clearBigStore()
    .then(() => seedBigStore(fs.readFileSync(CMP_FILE, 'utf8')))
    .then(() => openResultPage(base, logs, errs))
    .then((w) => {
      const n = navNums(w);
      console.log('  导航条：' + n.text.trim());
      ok(logs.some((m) => m.indexOf('已从 IndexedDB 恢复导出数据') >= 0), '从 IndexedDB 恢复了紧凑导出');
      // 三处读取入口都必须 combinedToRaw 适配，否则「有数据却渲染成空」
      ok(n.text.indexOf('数据为空') < 0, '紧凑导出也能渲染（没退化成「数据为空」）');
      ok((n['精灵'] || 0) > 0 || (n['盒子'] || 0) > 0, '紧凑导出解析出精灵 / 盒子', n['精灵'] + ' / ' + n['盒子']);
      // ⚠⚠ 「盒子」曾经恒为 0：紧凑导出的 `full.pets` 是**列式压缩**对象（不是数组），
      //   状态栏会掉进 counts 兜底分支，而那一支里 boxes 是硬编码 0（用户报过）。
      //   现在走 combinedToRaw → 与渲染同一份数据，盒子必须是**真实分组数**。
      ok((n['盒子'] || 0) > 0, '「盒子」不是 0（紧凑导出也要给真实仓库分组数）', String(n['盒子']));
      ok(n['盒子'] !== n['精灵'], '「盒子」不是拿精灵数冒充的（counts.boxes 是精灵数，口径不同）',
        n['盒子'] + ' vs ' + n['精灵']);
      ok((n['精灵'] || 0) > 100, '「精灵」是真数（夹具 500+ 只，不是 counts 兜底的 537 冒充）', String(n['精灵']));
      ok(n.text.indexOf('草系徽章') < 0, '没有草系数据时状态栏不显示「草系徽章:」（别给 0/0 噪声）');
      const lens = tabLens(w);
      ok(lens.boxes > 200, '紧凑导出下「精灵盒子」有渲染内容', lens.boxes + ' 字');
      ok(errs.length === 0, '页面无未捕获异常（jsdomError）', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');
      w.close();
    });
}

startServer().then((base) => caseRaw(base).then(() => caseCompact(base)).then(() => caseGrassOff(base))
  .then(() => caseGrassFromFile(base)).then(() => caseLiveMustNotWipe(base))
  .then(() => caseImportQuota(base)).then(finish))
  .catch((e) => { console.log('  FAIL 执行异常 -> ' + (e && e.stack)); fail++; finish(); });

/**
 * F. 结果页「重载」导入一份大文件（超过 localStorage 配额）→ **摘要必须写出来**。
 *
 * 用户报过：「载入 json 之后再返回 index，发现查看结果按钮那里显示 0 精灵，
 * 但是在首页解析 pcap 就可以正常显示」。
 *
 * 根因：result-ui 里**自己又写了一份** persistExport，它只写 EXPORT_JSON / PARSED_*；
 * 大导出装不进 localStorage 时那份逻辑会 clearLocal() 清掉残留键 —— 而首页
 * 「📄 查看结果 (N 只就绪)」在「大导出改存 IndexedDB」时**只剩 EXPORT_SUMMARY 一个来源**，
 * 被清掉又没人补写 → 显示 0。
 * 现在 result-ui 一律走 `CS.persistExport`（摘要写在清完之后），这一条守住它。
 */
function caseImportQuota(base) {
  console.log('\n=== F. 结果页导入大文件（配额不足）→ 摘要必须活下来 ===');
  if (!fs.existsSync(CMP_FILE)) { console.log('  SKIP 缺少夹具 ' + CMP_FILE); return Promise.resolve(); }
  const logs = [], errs = [];
  const text = fs.readFileSync(CMP_FILE, 'utf8');
  // 配额压到 60KB：EXPORT_JSON（1.2MB）必然写不进去 → 只能落 IndexedDB，
  // 而同一条路上的 clearLocal() 会清掉 EXPORT_SUMMARY —— 它必须被**重新写回来**
  return clearBigStore()
    .then(() => openResultPage(base, logs, errs, {}, { quotaLimit: 60000 }))
    .then((w) => {
      const R = w.Roco;
      ok(R._resultUi && typeof R._resultUi.loadFromJsonText === 'function', '暴露了 loadFromJsonText（「重载」的动作）');
      ok(R._resultUi.loadFromJsonText(text) === true, '导入成功（文件结构被认出来）');
      return new Promise((r) => setTimeout(r, 1200)).then(() => {
        ok(!w.localStorage.getItem('EXPORT_JSON'), '配额不足 → EXPORT_JSON 没进 localStorage（造出真实处境）');
        const sum = w.localStorage.getItem('EXPORT_SUMMARY');
        console.log('  EXPORT_SUMMARY = ' + sum);
        ok(!!sum, '摘要写出来了（首页按钮报数的唯一来源）');
        const d = sum ? JSON.parse(sum) : {};
        ok((d.pets || 0) > 0, '摘要里的精灵数 > 0（返回首页才不会是「0 只就绪」）', String(d.pets));
        // 导航条：紧凑导出 + 配额不足这条路上，盒子也不能是 0
        const n = navNums(w);
        ok((n['盒子'] || 0) > 0, '导航条「盒子」非 0', String(n['盒子']));
        ok(errs.length === 0, '页面无未捕获异常（jsdomError）', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');
        w.close();
      });
    });
}

/**
 * C. 草系徽章：**模式没开**（停止 / 导入 pcap）→ **只显示「已遇见」**。
 *
 * 用户明确要求：没开模式时不要「服务器下发 / 本次选项 / 本次已击败」这些战斗过程数据。
 * 所以这里的 fixture **故意塞了** picks / defeated / spawned —— 页面必须一个都不显示，
 * 而「已遇见」要照常出来（它是账号静态档案，跟战斗无关）。
 */
function caseGrassOff(base) {
  console.log('\n=== C. 草系徽章：模式没开 → 只显示「已遇见」 ===');
  const logs = [], errs = [];
  // ⚠ 形状必须与 grass-trial.js 的 serializeRegions / serializeDefeated 一致：
  //   encountered 是**数组**（存的时候把 Set 摊平成 id 数组省体积）、defeated 是 [名字, id, logId, ts]。
  const live = JSON.stringify({
    active: false, logSeen: true,
    regions: [{ logId: 100, name: '记忆中的索米亚草原', total: 210, encountered: [3001, 3002, 3003] }],
    picks: [{ id: 3367, ts: 1 }],
    defeated: [['喵喵', 3001, 100, 1]],
    spawned: [{ id: 3606, ts: 2 }, { id: 3145, ts: 3 }],
  });
  return openResultPage(base, logs, errs, { ROCO_GRASS_LIVE: live }).then((w) => {
    const d = w.document;
    const tab = [...d.querySelectorAll('.tabs-bar .tab-item')].find((t) => t.getAttribute('data-tab') === 'grass');
    tab && tab.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const host = d.querySelector('#tab-host') || d.querySelector('.tab-host');
    const txt = host ? host.textContent.replace(/\s+/g, '') : '';
    ok(txt.length > 50, '草系页签有渲染内容', txt.length + ' 字');
    ok(txt.indexOf('已遇见') >= 0, '渲染出了「已遇见」区块');
    ok(txt.indexOf('记忆中的索米亚草原') >= 0, '显示了地区名');
    ok(txt.indexOf('暂无数据') < 0, '**没有**退化成「暂无数据」');
    ok(/模式未开启/.test(txt), '模式条如实说明「模式未开启」（不假装开着）');
    // ---- 战斗过程数据一个都不许出现 ----
    ok(txt.indexOf('服务器下发') < 0, '**不显示**「服务器下发」');
    ok(txt.indexOf('本次选项') < 0, '**不显示**「本次选项」');
    ok(txt.indexOf('本次已击败') < 0, '**不显示**「本次已击败」');
    ok(txt.indexOf('未遇见') < 0, '**不显示**「未遇见」计数');
    ok(txt.indexOf('已击败') < 0, '**没有**「已击败」角标（本地击败记录不混进已遇见）');
    ok(errs.length === 0, '页面无未捕获异常（jsdomError）', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');
    w.close();
    return caseGrassOn(base);
  });
}

/** C2. 同一份数据，模式**开着** → 战斗过程数据必须出来（否则是把显示条件卡死了） */
function caseGrassOn(base) {
  console.log('\n=== C2. 同样的数据、模式开着 → 战斗过程数据照旧给 ===');
  const logs = [], errs = [];
  const live = JSON.stringify({
    active: true, logSeen: true,
    regions: [{ logId: 100, name: '记忆中的索米亚草原', total: 210, encountered: [3001, 3002, 3003] }],
    picks: [{ id: 3367, ts: 1 }],
    defeated: [['喵喵', 3001, 100, 1]],
    spawned: [{ id: 3606, ts: 2 }, { id: 3145, ts: 3 }],
  });
  // ⚠ 模式的真源是 localStorage 的 ROCO_GRASS_MODE（不是 payload 里的 active 字段 ——
  //   GT.init() 只读 MODE_KEY，seedFromStorage 不恢复 active）。
  return openResultPage(base, logs, errs, { ROCO_GRASS_LIVE: live, ROCO_GRASS_MODE: '1' }).then((w) => {
    const d = w.document;
    const tab = [...d.querySelectorAll('.tabs-bar .tab-item')].find((t) => t.getAttribute('data-tab') === 'grass');
    tab && tab.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const host = d.querySelector('#tab-host') || d.querySelector('.tab-host');
    const txt = host ? host.textContent.replace(/\s+/g, '') : '';
    ok(txt.indexOf('已遇见') >= 0, '「已遇见」照常显示');
    ok(txt.indexOf('服务器下发') >= 0, '模式开着 → 显示「服务器下发」');
    ok(txt.indexOf('本次选项') >= 0, '模式开着 → 显示「本次选项」');
    ok(txt.indexOf('本次已击败') >= 0, '模式开着 → 显示「本次已击败」');
    ok(/模式已开启/.test(txt), '模式条如实说明「模式已开启」');
    ok(errs.length === 0, '页面无未捕获异常（jsdomError）', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');
    w.close();
  });
}

/**
 * D. 「已遇见」必须能**跟着导出文件**走。
 *
 * 场景（用户报的）：把 JSON 文件重新载入 / 换台机器打开 —— 那里**没有** ROCO_GRASS_LIVE
 * （那是本机上一个页面写的），「已遇见」只能来自文件本身。
 * 所以这里：localStorage 只有一份**带 grass 的紧凑导出**，其余一律不给。
 *
 * ⚠ 之所以不是空跑：ROCO_GRASS_LIVE 在加载前确实不存在，页面里那句
 *   `[result-ui] 已从导出文件恢复草系「已遇见」数据` 就是走文件这条路的证据。
 * ⚠ 顺带覆盖「文件里带 grass 但不能顺手把模式打开」。
 */
function caseGrassFromFile(base) {
  console.log('\n=== D. 草系「已遇见」跟着导出文件走（没有 ROCO_GRASS_LIVE） ===');
  const logs = [], errs = [];
  const d = JSON.parse(fs.readFileSync(CMP_FILE, 'utf8'));
  d.grass = {
    logSeen: true,
    regions: [{ logId: 100, name: '记忆中的索米亚草原', total: 210, encountered: [3001, 3002, 3003] }],
    picks: [],
    defeated: [],
    spawned: [],
  };
  return openResultPage(base, logs, errs, { EXPORT_JSON: JSON.stringify(d) }).then((w) => {
    const doc = w.document;
    ok(w.localStorage.getItem('ROCO_GRASS_MODE') !== '1', '导入文件**没有**把「草系徽章模式」打开');
    ok(logs.some((m) => m.indexOf('已从导出文件恢复草系') >= 0),
      '日志里有「已从导出文件恢复草系」提示（证明走的是文件，不是本机存储）');
    const tab = [...doc.querySelectorAll('.tabs-bar .tab-item')].find((t) => t.getAttribute('data-tab') === 'grass');
    tab && tab.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    const host = doc.querySelector('#tab-host') || doc.querySelector('.tab-host');
    const txt = host ? host.textContent.replace(/\s+/g, '') : '';
    ok(txt.indexOf('已遇见') >= 0, '导入的 JSON 里带出了「已遇见」区块');
    ok(txt.indexOf('记忆中的索米亚草原') >= 0, '显示了文件里的地区名');
    ok(/模式未开启/.test(txt), '模式条仍是「未开启」（文件里的 grass 不带 active）');
    ok(txt.indexOf('服务器下发') < 0, '模式没开 → 不显示「服务器下发」');
    ok(errs.length === 0, '页面无未捕获异常（jsdomError）', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');
    w.close();
  });
}

/**
 * E. 草系模式 · 「中途接上流」的两个大坑（用户报过）。
 *
 * 场景：完整导出 5.8MB > localStorage 5MB 配额 → **必然**整份躺在 IndexedDB 里，
 * 而本页（结果页）的实时解析器是**中途接上**的（cap-bridge 只补发 pcap 全局头、不重放历史）
 * → 它一开始几乎是空的。于是两件事会出错：
 *
 *   ① 实时轮询（pollLiveData）无条件拿那份「几乎是空」的引擎数据 assignData → 整页被刷空
 *      （用户：「result.html 也没有实时解析其他项目的数据」）。
 *   ② 「停止抓包并保存」挑数据时只看 localStorage / 本页引擎 → 存出来的 JSON 里
 *      只剩草系那点信息（用户：「json 里只有遇见精灵的数据其他数据都没有」）。
 */
function caseLiveMustNotWipe(base) {
  console.log('\n=== E. 草系模式：实时数据 / 停止保存 都不许把 IndexedDB 那份弄丢 ===');
  const logs = [], errs = [];
  const raw = fs.readFileSync(RAW_FILE, 'utf8');
  const rawCount = (JSON.parse(raw).pets || []).length;
  const live = JSON.stringify({
    active: true, logSeen: true,
    regions: [{ logId: 100, name: '记忆中的索米亚草原', total: 210, encountered: [3001] }],
    picks: [], defeated: [], spawned: [],
  });
  // ⚠ 只给「本机没有大导出」的那套键：EXPORT_JSON / PARSED_* 都不给（大导出在 IndexedDB 里）
  return seedBigStore(raw).then(() => openResultPage(base, logs, errs, {
    ROCO_GRASS_LIVE: live, ROCO_GRASS_MODE: '1', ROCO_CAPTURE_ACTIVE: '1',
  })).then((w) => {
    const nav1 = navNums(w);
    ok(nav1['精灵'] === rawCount, '结果页从 IndexedDB 拿到了完整的精灵数', '精灵 ' + nav1['精灵'] + ' / 期望 ' + rawCount);

    // ---- ① 实时轮询：本页引擎是空的，绝不能把整页刷空 ----
    const live0 = w.Roco.capture.getStats().petsParsed;
    w.Roco._resultUi.pollLiveData();
    const nav2 = navNums(w);
    ok(nav2['精灵'] === rawCount,
      '实时轮询（引擎里只有 ' + live0 + ' 只）**没有**把已经渲染好的数据刷空',
      '精灵 ' + nav2['精灵']);

    // ---- ② 停止保存：挑数据必须能看到 IndexedDB 里那份 ----
    const CS = w.Roco.captureSession;
    ok(typeof CS.fullestExportJson === 'function', 'capture-session 提供 fullestExportJson（含 IndexedDB）');
    return CS.fullestExportJson().then((json) => {
      const n = CS.countPets(json);
      ok(n >= rawCount, '「停止保存」挑到的是**最全的那份**（不是本页那个空的引擎数据）',
        n + ' 只 vs 本页引擎 ' + w.Roco.capture.getStats().petsParsed + ' 只');
      ok(CS.countPets(CS.bestExportJson()) < n,
        '对照组：老的 bestExportJson（只看 localStorage）确实会挑到更少的那份 —— 这就是当初存出空文件的原因',
        CS.countPets(CS.bestExportJson()) + ' 只');
      // ---- ③ 结果页「停止抓包并保存」之后要**用最全的那份重刷本页** ----
      //  用户报过：结果页停止保存出来的 JSON 只有「已遇见」，盒子 / 蛋仓全没有。
      //  本页引擎是中途接流的（几乎是空的），停止后必须回到存储里那份完整的来渲染。
      ok(typeof w.Roco._resultUi.reloadFullest === 'function',
        '结果页暴露了 reloadFullest（内部实现，给自测脚本直接调）');
      return w.Roco._resultUi.reloadFullest().then((did) => {
        ok(did === true, 'reloadFullest() 用「最全的那份」重刷了本页', '返回 ' + did);
        ok(navNums(w)['精灵'] === rawCount,
          '重刷之后精灵数没掉（不会用本页那份空的覆盖掉完整的）', '精灵 ' + navNums(w)['精灵']);
        ok(errs.length === 0, '页面无未捕获异常（jsdomError）', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');
        w.close();
      });
    });
  });
}
