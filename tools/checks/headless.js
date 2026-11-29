/**
 * Edge 无头浏览器封装（tools/checks/headless.js）
 *
 * 为什么需要它：jsdom **不会真的去下载图片**（naturalWidth 恒为 0），
 * 所以「CDN 图能不能加载」这种问题只能用真浏览器验。本项目统一用本机已装的 Edge。
 *
 * ⚠ 两个坑（都踩过）：
 *   ① `--screenshot=` 的相对路径会报「拒绝访问 (0x5)」→ 一律传**绝对路径**；
 *   ② 旧 headless 有最小窗口宽度 —— 请求 400 实际是 756，截图尺寸 ≠ 请求宽度时
 *      先怀疑这个。用 `--headless=new` 才能降到 476，看手机端必须带它。
 *
 * 用法：const { HEADLESS, EDGE, screenshot, dumpDom } = require('./headless');
 *       screenshot('file:///D:/x.html', 'D:/out.png', { width: 1440, height: 950 })
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

/** 本机 Edge。装别处就设环境变量 ROCO_EDGE */
const EDGE_CANDIDATES = [
  process.env.ROCO_EDGE,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];

const EDGE = EDGE_CANDIDATES.find((p) => p && fs.existsSync(p)) || EDGE_CANDIDATES[1];

const HEADLESS = '--headless=new';

/** 常用开关：headless=new + 关 GPU + 不显示滚动条 + 给足虚拟时间等异步 */
function baseArgs(extra) {
  return [HEADLESS, '--disable-gpu', '--hide-scrollbars', '--no-sandbox']
    .concat(extra || []);
}

/** 截图。fileOrUrl 可以是本地路径 / file:// / http(s):// */
function screenshot(fileOrUrl, outPng, opts) {
  const o = opts || {};
  const w = o.width || 1440;
  const h = o.height || 950;
  const budget = o.budget || 9000;
  const target = /^(file|https?):\/\//.test(fileOrUrl) ? fileOrUrl : pathToUrl(fileOrUrl);
  const png = path.resolve(outPng).replace(/\\/g, '\\'); // Edge 要原生分隔符
  const args = baseArgs([
    '--screenshot=' + png,
    '--window-size=' + w + ',' + h,
    '--virtual-time-budget=' + budget,
    target,
  ]);
  execFileSync(EDGE, args, { stdio: 'pipe', timeout: 120000 });
  if (!fs.existsSync(png)) throw new Error('截图未生成：' + png);
  return png;
}

/** 把渲染完的 DOM 打出来（stdout），用于「解析完再判断」而不依赖 jsdom */
function dumpDom(fileOrUrl, opts) {
  const o = opts || {};
  const target = /^(file|https?):\/\//.test(fileOrUrl) ? fileOrUrl : pathToUrl(fileOrUrl);
  const args = baseArgs([
    '--window-size=' + (o.width || 1440) + ',' + (o.height || 950),
    '--virtual-time-budget=' + (o.budget || 9000),
    '--dump-dom',
    target,
  ]);
  return execFileSync(EDGE, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
}

function pathToUrl(p) {
  return 'file:///' + path.resolve(p).replace(/\\/g, '/');
}

module.exports = { EDGE, HEADLESS, screenshot, dumpDom, pathToUrl, baseArgs };
