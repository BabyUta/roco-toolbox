/**
 * 检查脚本共用路径解析（tools/checks/paths.js）
 *
 * 为什么有它：这批脚本原来散在 D:/tmp/roco/，路径全是硬编码绝对路径 ——
 * 换机器 / 换目录就全废。现在统一走这里，所有路径都从「本文件在哪」推出来。
 *
 *   ROOT      = 仓库根（本文件在 <ROOT>/tools/checks/ 下，上跳两级）
 *   WEB       = <ROOT>/web            真源，脚本读它
 *   FIXTURES  = 夹具目录，按下面顺序找第一个存在的：
 *                 ① 环境变量 ROCO_FIXTURES
 *                 ② <ROOT>/tools/fixtures
 *                 ③ D:/tmp/roco          （历史位置，兼容）
 *   PCAP_DIR  = 抓包目录，顺序：① 环境变量 ROCO_PCAP_DIR ② <ROOT>/tools/pcaps
 *                 ③ <ROOT>（仓库根就放着 sample-*.pcap）④ <ROOT>/cap-bridge/dist
 *   OUT       = 临时产物目录（快照 / 模拟盘），顺序：① ROCO_OUT ② <ROOT>/tools/.out
 *                 ③ 系统临时目录
 *
 * 用法：const { ROOT, WEB, FIXTURES, fixture, pcap, out, firstExisting,
 *              RELEASE_DIR } = require('./paths');
 *       fixture('sample-new.json')   →  夹具的绝对路径（正斜杠）
 *       pcap('sample-20260915.pcap') →  抓包文件的绝对路径
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

// tools/checks/paths.js → 上跳两级 = 仓库根
const ROOT = path.resolve(__dirname, '..', '..').replace(/\\/g, '/');

/**
 * 被检查的网页目录。默认 `<ROOT>/web`（带注释的源码）。
 *
 * `ROCO_WEB` 可以把它指到别处 —— 用来把**整批套件**跑在「上线包」上：
 *
 *     ROCO_WEB=<ROOT>/web-dist bash run-all.sh
 *
 * 这是「去注释没有改变任何行为」最硬的证据：38 套全绿才算过。
 * （上线包由 `strip-comments.js` 生成，见 `tools/checks/strip-check.js`。）
 */
const WEB = path.resolve(ROOT, process.env.ROCO_WEB || 'web').replace(/\\/g, '/');

/** 目录兜底：一律用目录名，写文件时才 mkdir，避免 paths.js 有副作用 */
const OUT_FALLBACK = path.join(os.tmpdir(), 'roco-check-out').replace(/\\/g, '/');

/** 正式发布目录（备份导出文件放这儿）—— 有就优先当夹具备选 */
const RELEASE_DIR = 'D:/项目/Re洛克工具箱';

/** 返回列表里第一个存在的（文件或目录都行），都不在就给最后一个 */
function firstExisting(list) {
  for (const p of list) {
    if (!p) continue;
    try { if (fs.existsSync(p)) return p.replace(/\\/g, '/'); } catch (e) { /* 不存在就跳 */ }
  }
  return String(list[list.length - 1]).replace(/\\/g, '/');
}

const FIXTURES = firstExisting([
  process.env.ROCO_FIXTURES,
  ROOT + '/tools/fixtures',
  'D:/tmp/roco',
]);

const PCAP_DIR = firstExisting([
  process.env.ROCO_PCAP_DIR,
  ROOT + '/tools/pcaps',
  ROOT,
  ROOT + '/cap-bridge/dist',
]);

const OUT = firstExisting([
  process.env.ROCO_OUT,
  ROOT + '/tools/.out',
  OUT_FALLBACK,
]);

/**
 * 安卓工程目录（**另一个仓库**，本机在 D:/sdk/projects/RocoCapture）。
 *
 * 只有需要「跨仓对照」的套件用它 —— 目前是 nativeapi-check.js：
 * `HotUpdater.kt` 的 NATIVE_API_VERSION 必须和 web / 清单脚本里的同名常量一致。
 * ⚠ 找不到就 **SKIP**（换机器 / 没克隆安卓工程时不该让整套验收变红）。
 */
const ANDROID = firstExisting([
  process.env.ROCO_ANDROID,
  'D:/sdk/projects/RocoCapture',
]);

/** 取夹具绝对路径（不校验存在，调用方自己判） */
function fixture(name) {
  return FIXTURES + '/' + name;
}

/** 取抓包文件绝对路径 */
function pcap(name) {
  return PCAP_DIR + '/' + name;
}

/** 取临时产物路径；保证父目录存在（只有这里会建目录） */
function out(name) {
  try { fs.mkdirSync(OUT, { recursive: true }); } catch (e) { /* 已存在 / 建不了就交给调用方 */ }
  return OUT + '/' + name;
}

module.exports = {
  ROOT, WEB, FIXTURES, PCAP_DIR, OUT, RELEASE_DIR, ANDROID,
  firstExisting, fixture, pcap, out,
};
