/**
 * 决定性验证：存档里宠物自己的 height/weight 数值，落在哪一套刻度里？
 *   · 引擎的 HeightConfig/WeightConfig（= v114 pet_size_weight 的刻度）
 *   · 还是 v114 图鉴的 size/weight 字段（数值小约 2.3 倍）
 * 谁的刻度对，就用谁的；另一套不能拿来「补数据」。
 */
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const WEBFILES = require('./load-web');   // 网页脚本加载器（数据文件在 web/data/）
const { ROOT, WEB, fixture } = require('./paths');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w = dom.window; w.console.log = () => {}; w.console.warn = () => {};
WEBFILES.expand(['js/shim.js', 'js/engine.js', 'js/topic-tasks.js', 'js/v114-data.js', 'js/size-fixes.js', 'js/data-patch.js'])
  .forEach(f => w.eval(fs.readFileSync(path.join(WEB, f), 'utf8')));
const R = w.Roco;

const combined = JSON.parse(fs.readFileSync(fixture('sample-new.json'), 'utf8'));
const raw = R.combinedToRaw(combined);
const H = R.HeightConfig, W = R.WeightConfig;

function sidOf(p) {
  let v = p.base_conf_id != null ? p.base_conf_id : (p.base_id != null ? p.base_id : p.conf_id);
  if (v == null) return null;
  let n = Number(v); if (Number.isNaN(n) || n <= 0) return null;
  if (n >= 1e5) n = Math.floor(n / 1e3);
  return String(n);
}

let insideEngineH = 0, insideEncH = 0, total = 0, noCfg = 0;
const rows = [];
(raw.pets || []).forEach(p => {
  const sid = sidOf(p); if (!sid || !H[sid]) { noCfg++; return; }
  const h = Number(p.height); const wt = Number(p.weight);
  if (!(h > 0) || !(wt > 0)) return;
  const eh = H[sid].height, ew = W[sid];
  if (!eh || !ew) return;
  total++;
  const inE = h >= eh[0] && h <= eh[1];
  if (inE) insideEngineH++;
  // 图鉴那套刻度 = 引擎 × ~0.43
  const e = R.Encyclopedia.find(x => String(x.id) === sid);
  let inEnc = null, encR = null;
  if (e && e.size) {
    const m = /^([\d.]+)-([\d.]+)$/.exec(e.size);
    if (m) { encR = [Number(m[1]) * 100, Number(m[2]) * 100]; inEnc = h >= encR[0] && h <= encR[1]; if (inEnc) insideEncH++; }
  }
  if (rows.length < 8) rows.push({ sid, name: p.name || p.species_name, petH: h, engine: eh, enc: encR, inE, inEnc });
});
console.log('存档宠物（能对上配置且带身高体重）:', total, ' 无配置:', noCfg);
console.log('身高落在【引擎刻度】内:', insideEngineH, '/', total, '=', (insideEngineH / total * 100).toFixed(1) + '%');
console.log('身高落在【图鉴刻度】内:', insideEncH, '/', total);
console.log('\n样本：宠物自己的身高 vs 两套区间');
rows.forEach(r => console.log('  %s %s 宠物=%s  引擎=%s%s  图鉴=%s%s',
  r.sid, r.name, r.petH, JSON.stringify(r.engine), r.inE ? ' ✓' : '', JSON.stringify(r.enc), r.inEnc ? ' ✓' : ''));

console.log('\n=== 体重同样比一次 ===');
let inEW = 0, inCW = 0, n2 = 0;
(raw.pets || []).forEach(p => {
  const sid = sidOf(p); if (!sid || !H[sid]) return;
  const wt = Number(p.weight); if (!(wt > 0)) return;
  const ew = W[sid]; if (!ew) return;
  n2++;
  if (wt >= ew[0] && wt <= ew[1]) inEW++;
  const e = R.Encyclopedia.find(x => String(x.id) === sid);
  if (e && e.weight) {
    const m = /^([\d.]+)-([\d.]+)$/.exec(e.weight);
    if (m) { const g = [Number(m[1]) * 1000, Number(m[2]) * 1000]; if (wt >= g[0] && wt <= g[1]) inCW++; }
  }
});
console.log('体重落在【引擎刻度】内:', inEW, '/', n2, '=', (inEW / n2 * 100).toFixed(1) + '%');
console.log('体重落在【图鉴刻度】内:', inCW, '/', n2);

console.log('\n=== 缺数据的新精灵，图鉴里有什么 ===');
[3796, 3784, 3785, 5063, 5064, 5065].forEach(sid => {
  const e = R.Encyclopedia.find(x => String(x.id) === sid);
  const hc = H[sid];
  console.log('  %s  %s | HeightConfig=%s | 图鉴 size=%s weight=%s',
    sid, e ? e.name : '(图鉴里也没有)', hc ? JSON.stringify(hc.height) + ' ' + JSON.stringify(W[sid]) : '(无条目)',
    e ? e.size : '-', e ? e.weight : '-');
});
