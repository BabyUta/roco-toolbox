/**
 * 批量 bump 变更资源的 ?v= 版本号（index.html / result.html）。
 * 用法：node bump-v.js <新版本号> [文件...]
 *   不传文件则默认处理 index.html + result.html。
 * 只替换「指定的变更资源」，其他资源版本号一律不动。
 */
const fs = require('fs');
const path = require('path');

const WEB = require('./paths').WEB;

const NEW = process.argv[2];
if (!NEW) { console.error('缺少版本号参数'); process.exit(1); }

// 本次变更的资源（相对 web/ 的路径，正斜杠）
// ⚠ 每次改动都要**把这次动过的文件补进来**，否则它的 ?v= 不变 → App 端仍读旧缓存。
//   漏了会表现为「改了不生效」，而清单（version.json）是对的，很难查。
const ASSETS = [
  'css/style.css',
  'js/shim.js',                 // 2026-09-28：LOCAL_KEYS 补 EXPORT_SUMMARY
  'js/engine.js',               // ⚠ 2026-09-28 才补进来：导出里的 app 名（洛克猫猫助手 → Re洛克工具箱）
  'js/result-ui.js',
  'js/index-ui.js',             // 草系徽章模式按钮 / 不自动停止（2026-09-28）
  'js/android-bridge.js',       // ⚠ 安卓桥接（永不热更，但要跟原生接口版本一起看）2026-09-29
  'js/android-mobile.js',       // 手机端样式的注入开关（它内嵌 css/android-mobile.css 的 ?v=）
  'web-bridge.js',              // 新增 attachStream()：结果页只订阅不重启抓包（2026-09-28）
  'js/data-patch.js',           // 客户端配置表的合并逻辑（2026-09-27）
  'data/client-config.js',      // 新增：客户端配置表补丁
  'data/gulu-ball-names.js',
  'data/grass-trial.js',        // 新增：草系徽章 · 精灵足迹基线（生成）
  'js/grass-trial.js',          // 新增：草系徽章 · 实时刷怪解析
  'js/capture-session.js',      // 新增：抓包会话共享逻辑（跨页状态 / 停止并保存 JSON）（2026-09-28）
  'js/native-update-notice.js', // 新增：安卓端「App 版本过旧」提示 + 热更状态读数（2026-09-29）
  'js/app-menu.js',             // 新增：右上角菜单（两页共用；清空/重载的唯一实现）2026-10-08
  'data/changelog.js',          // 新增：更新记录 / 版本号（菜单「更新记录」+ 页头版本徽章）2026-10-08
];

// ⚠ 手机端那套样式是**由 js/android-mobile.js 动态注入**的（带自己的 ?v=），
//   它不在两个 HTML 里 —— 所以除了 HTML，还得把这个**内嵌的**版本号一起换掉。
//   漏了的表现：改了 css/android-mobile.css、也 bump 了 HTML，可 WebView 里还是旧样式。
const INNER = { file: 'js/android-mobile.js', re: /(css\/android-mobile\.css\?v=)\d+/g };

const files = process.argv.slice(3).length ? process.argv.slice(3) : ['index.html', 'result.html'];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

for (const f of files) {
  const p = path.join(WEB, f);
  let s = fs.readFileSync(p, 'utf8');
  let total = 0;
  for (const a of ASSETS) {
    const re = new RegExp('(\\./' + esc(a) + '\\?v=)\\d+', 'g');
    s = s.replace(re, (m, p1) => { total++; return p1 + NEW; });
  }
  fs.writeFileSync(p, s);
  console.log(f + ': 替换 ' + total + ' 处 -> ' + NEW);
}

// 手机端样式的版本号（内嵌在 js/android-mobile.js 里，不在 HTML 中）
{
  const p = path.join(WEB, INNER.file);
  let s = fs.readFileSync(p, 'utf8');
  let n = 0;
  s = s.replace(INNER.re, (m, p1) => { n++; return p1 + NEW; });
  if (n) {
    fs.writeFileSync(p, s);
    console.log(INNER.file + ': 替换 ' + n + ' 处（内嵌的手机端样式版本号）-> ' + NEW);
  }
}
