/**
 * 引擎跑在 Node 里的最小沙箱（tools/checks/engine-env.js）
 *
 * 用途：不开浏览器，只在 Node 里跑 `web/js/engine.js` + `web/data/*`
 * 去解析一份 pcap / 导出 JSON，拿到 R.* 全量表做断言。
 * 比 jsdom 快得多，适合「数据层」的回归。
 *
 * 用法：
 *   const { makeEngine, parsePcap, loadExport } = require('./engine-env');
 *   const R = makeEngine();                       // 已注入 shim + engine + data + patch
 *   const res = parsePcap(R, 'sample-20260915.pcap');   // 文件名走 paths.pcap()
 *   const res2 = loadExport(R, 'sample-new.json');      // 文件名走 paths.fixture()
 *
 * ⚠ 数据文件必须**先于** data-patch 注入（patch 挂在数据表上），顺序由 load-web.js 管。
 */
const fs = require('fs');
const vm = require('vm');
const WEBFILES = require('./load-web');

/** 造一个干净的 window 沙箱，把 shim → engine → data → patch 全部跑起来 */
function makeEngine() {
  const sandbox = { console, setTimeout, clearTimeout, Date, Math, JSON, TextEncoder, TextDecoder };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  WEBFILES.expand(['shim', 'engine', 'data', 'patch']).forEach((f) => {
    vm.runInContext(WEBFILES.src(f), ctx, { filename: f });
  });
  if (!sandbox.R) throw new Error('引擎没挂到 R —— 检查 web/js/shim.js 与 engine.js');
  return sandbox.R;
}

/** 解析抓包。name 是文件名（走 paths.pcap 解析目录），也可直接给绝对路径 */
function parsePcap(R, name) {
  const file = isAbs(name) ? name : require('./paths').pcap(name);
  const buf = fs.readFileSync(file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  let out = null;
  R.capture.parsePcapBuffer(ab, (res) => { out = res; });
  if (!out) throw new Error('pcap 没解析出结果：' + file);
  return out;
}

/** 读一份导出 JSON 并走引擎的导入链路；直接返回 JSON 对象（脚本自己喂给渲染器） */
function loadExport(R, name) {
  const file = isAbs(name) ? name : require('./paths').fixture(name);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function isAbs(p) {
  return /^[A-Za-z]:[\\/]/.test(String(p)) || String(p).startsWith('/');
}

module.exports = { makeEngine, parsePcap, loadExport };
