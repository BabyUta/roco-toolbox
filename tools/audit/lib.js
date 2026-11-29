/**
 * lib.js —— 解包官方配置表 与 项目 web/ 数据 的公共加载器
 *
 * 【干什么】
 *   把「解包出来的官方配置表（CSV）」和「项目里真正生效的数据（engine 快照 + data/*.js 补丁）」
 *   都读进来，供 audit-*.js 做逐项对比。
 *
 * 【解包数据在哪】
 *   默认 D:/项目/roco解密/洛克王国世界_解包，可用环境变量 ROCO_UNPACK 覆盖。
 *   ⚠ 该目录**不进本仓库**（体量大且是外部产物）；这里只读、只引用路径。
 *
 * 【为什么单独抽 lib】
 *   对比脚本会越来越多（身高体重 / 图鉴 / 课题 / 技能 …），
 *   加载顺序（engine → data/* → data-patch）只有一处写死才不会跑偏。
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');
const WEB = path.join(ROOT, 'web');
const UNPACK = process.env.ROCO_UNPACK || 'D:/项目/roco解密/洛克王国世界_解包';
const CONF = path.join(UNPACK, '配置表');
const SUMMARY = path.join(UNPACK, '汇总');

// ---------------------------------------------------------------- 项目侧

/**
 * 加载项目 web/ 的**生效数据**。
 * 顺序严格照 result.html 的 <script> 列表：engine → data/* → data-patch.js。
 * 返回 { R, window }，R 就是页面里的 Roco。
 *
 * ⚠⚠ opts.skip —— 生成类脚本**必须**跳过自己产出的那个文件。
 *   否则会拿「已经打过补丁的数据」当基线去算差异 → 算出「补 0 条」，
 *   再把空补丁写回去，等于**把自己的输出清空**（这个坑真的踩过一次）。
 *     例：const { R } = loadProject({ skip: ['client-config.js'] });
 */
function loadProject(opts) {
  const skip = (opts && opts.skip) || [];
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    runScripts: 'outside-only', url: 'https://x/',
  });
  const w = dom.window;
  w.console.log = () => {}; w.console.warn = () => {};
  const ev = (p) => w.eval(fs.readFileSync(path.join(WEB, p), 'utf8'));

  ev('js/shim.js');
  ev('js/engine.js');

  const html = fs.readFileSync(path.join(WEB, 'result.html'), 'utf8');
  const dataFiles = [...html.matchAll(/src="\.\/data\/([^"?]+)/g)].map((m) => m[1]);
  const loaded = dataFiles.filter((f) => skip.indexOf(f) < 0);
  loaded.forEach((f) => ev('data/' + f));

  ev('js/data-patch.js');
  return { R: w.Roco, window: w, dataFiles, loaded, skipped: dataFiles.filter((f) => skip.indexOf(f) >= 0) };
}

// ---------------------------------------------------------------- 官方侧

/** 极简 CSV 解析：支持双引号包裹、内部逗号与 "" 转义 */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** 读一张配置表 -> [{字段: 值}]（列名取自首行，已去 BOM） */
function table(name) {
  const p = path.join(CONF, name + '.csv');
  if (!fs.existsSync(p)) throw new Error('没有这张表: ' + p);
  const rows = parseCsv(fs.readFileSync(p, 'utf8'));
  if (!rows.length) return [];
  const head = rows[0].map((h, i) => (i === 0 ? h.replace(/^\uFEFF/, '') : h));
  return rows.slice(1)
    .filter((r) => r.length > 1 || (r[0] || '').trim() !== '')
    .map((r) => {
      const o = {};
      head.forEach((k, i) => { o[k] = r[i] === undefined ? '' : r[i]; });
      return o;
    });
}

/** 该表是否存在（不同游戏版本可能没有） */
const hasTable = (name) => fs.existsSync(path.join(CONF, name + '.csv'));

/** 解析形如 "[1, 2]" / "[]" 的数组列；解析不了就返回 null */
function arr(s) {
  if (s == null || s === '') return [];
  const t = String(s).trim();
  if (!t.startsWith('[')) return null;
  try {
    const v = JSON.parse(t.replace(/'/g, '"'));
    return Array.isArray(v) ? v : null;
  } catch (_) { return null; }
}

/** 解析形如 [{"a": 1}, ...] 的嵌套 JSON 列（表里是合法 JSON，只是被 CSV 转义过） */
function json(s) {
  if (s == null || s === '') return null;
  try { return JSON.parse(s); } catch (_) { return null; }
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };

/**
 * 「本项目会显示的」精灵 base id 判据：**4 位、首位 3 或 5**（3001~3999 / 5001~5999）。
 *
 * ⚠⚠ 官方配置表里有 4 位 id 的空间是 **3001~9999**（首位 3~9，共 7 段），
 *   但**只有 3xxx / 5xxx 这两段在官方 CDN 上有图**，其余段落没有任何素材。
 *   实测（2026-09-27）：
 *     · CDN 探测：id 4005 / 4006 / 6001 / 6002 / 8001 / 9001 / 4108 的
 *       `icon.png` 与 `egg.png` **全部 404**；同批 3011 / 3752 是 200。
 *     · 抓包实测：550 只宠物的 `base_conf_id` 首位数分布 = {3: 549, 5: 1}
 *       —— 玩家的宠物**只可能是 3xxx / 5xxx**。
 *     · 项目自己的 `R.Encyclopedia`（625 条）首位数分布 = {2: 2, 3: 559, 5: 64}
 *       —— 也没有 4xxx/6xxx/7xxx/8xxx/9xxx。
 *   所以：4xxx（圣水守护 / 烈火战神这类形态）、6xxx（活动形态）、7xxx / 8xxx（道馆 /
 *   被污染 / 老师等 NPC 变体）、9xxx 这些**补了也没图、界面也用不到**，
 *   一律不进补丁（会白占体积，还会让图鉴出现「有名字没图标」的空条目）。
 *
 * ⚠ 这个判据**只在补数据时用**。别拿它去否定官方表里的条目 ——
 *   官方配置确实有那些 id，只是 CDN 不提供素材。
 */
const isPetId = (id) => /^(?:3|5)\d{3}$/.test(String(id));

/** 官方配置表里的「4 位精灵 id」全集（3xxx~9xxx），仅用于说明差异，不用于补数据 */
const isConfigPetId = (id) => /^[3-9]\d{3}$/.test(String(id));

module.exports = {
  ROOT, WEB, UNPACK, CONF, SUMMARY,
  loadProject, table, hasTable, parseCsv, arr, json, num, isPetId, isConfigPetId,
};
