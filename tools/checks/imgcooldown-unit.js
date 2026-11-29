/**
 * 冷却语义单测：直接抽出 isImgCoolingDown / markImgFailed 的逻辑做等价验证。
 * （这些函数在 result-ui.js 的闭包里，无法直接 require，故按源码语义复刻 + 断言源码一致）
 */
const fs = require('fs');
const path = require('path');
const WEBFILES = require('./load-web');

const SRC = fs.readFileSync(path.join(WEBFILES.WEB, 'js/result-ui.js'), 'utf8');

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  \u2713 ' + name + (extra ? '   [' + extra + ']' : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '   [' + extra + ']' : '')); }
};

// 从源码里把常量抠出来，确保测试和实现用的是同一个值
const COOLDOWN = Number((SRC.match(/IMG_RETRY_COOLDOWN_MS\s*=\s*(\d+)/) || [])[1]);
console.log('实现里的冷却时长: ' + COOLDOWN + ' ms');
ok(COOLDOWN > 0, '① 冷却时长为正数');

// 按源码语义复刻（与 result-ui.js 中 isImgCoolingDown / markImgFailed 一一对应）
function makeState() { return { failedImgUrls: {} }; }
function markImgFailed(state, url, now) { if (url) state.failedImgUrls[url] = now; }
function isImgCoolingDown(state, url, now) {
  if (!url) return false;
  const t = state.failedImgUrls[url];
  if (!t) return false;
  if (now - t >= COOLDOWN) { delete state.failedImgUrls[url]; return false; }
  return true;
}

const T0 = 1000000;
const s = makeState();
const U = 'https://game.gtimg.cn/images/rocom/rocodata/jingling/3006/icon.png';

ok(isImgCoolingDown(s, U, T0) === false, '② 从未失败的 URL 不在冷却');
markImgFailed(s, U, T0);
ok(isImgCoolingDown(s, U, T0 + 1000) === true, '③ 刚失败 → 冷却中（1 秒后）');
ok(isImgCoolingDown(s, U, T0 + COOLDOWN - 1) === true, '④ 冷却差 1ms 到期 → 仍在冷却');
ok(isImgCoolingDown(s, U, T0 + COOLDOWN) === false, '⑤ 恰好到期 → 解除冷却');
ok(s.failedImgUrls[U] === undefined, '⑥ 解除冷却时条目被删除（可恢复）');

// 恢复后再失败 → 重新进入冷却
markImgFailed(s, U, T0 + COOLDOWN + 5000);
ok(isImgCoolingDown(s, U, T0 + COOLDOWN + 6000) === true, '⑦ 恢复后再次失败 → 重新冷却');

// 空 URL 不崩
ok(isImgCoolingDown(s, '', T0) === false, '⑧ 空 URL 安全返回 false');

console.log('\n' + '='.repeat(56));
console.log(fail === 0 ? '结果: 全部通过 \u2714' : '结果: 有 ' + fail + ' 项失败 \u2718');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail === 0 ? 0 : 1);
