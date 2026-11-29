const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const WEBFILES = require('./load-web');   // 网页脚本加载器（数据文件在 web/data/）
const { ROOT, WEB, fixture } = require('./paths');

const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w = dom.window; w.console.log = () => {}; w.console.warn = () => {};
WEBFILES.expand(['js/shim.js', 'js/engine.js', 'js/topic-tasks.js', 'js/v114-data.js', 'js/size-fixes.js', 'js/data-patch.js'])
  .forEach(f => w.eval(fs.readFileSync(path.join(WEB, f), 'utf8')));
const R = w.Roco, H = R.HeightConfig, W = R.WeightConfig;
const patch = R.SIZE_WEIGHT_PATCH || {};
console.log('SIZE_WEIGHT_PATCH:', Object.keys(patch).length, '条');

// 体测表原始值（用来核对换算对不对）
const sw = JSON.parse(fs.readFileSync(fixture('v114-sizeweight.json'), 'utf8'));
const swByName = {};
sw.forEach(x => { swByName[x.name] = x; });

const expect = {
  3796: '果实立方人', 3784: '云梦豚', 3785: '长江豚',
  5063: '烈焰狂战士', 5064: '满月砣（上弦的样子）', 5065: '满月砣（下弦的样子）'
};
console.log('\n=== 之前缺数据的 6 只，现在如何 ===');
Object.keys(expect).forEach(sid => {
  const nm = expect[sid];
  const hc = H[sid];
  const src = swByName[nm];
  console.log('  %s %s', String(sid).padEnd(5), nm);
  console.log('      引擎配置: %s  身高=%s 体重=%s',
    hc ? ('name=' + hc.name) : '(仍无条目)',
    hc ? JSON.stringify(hc.height) : '-', JSON.stringify(W[sid]));
  console.log('      v114体测表: %s / %s', src ? src.pet_height : '-', src ? src.pet_weight : '-');
  console.log('      补丁命中: %s', patch[sid] ? JSON.stringify(patch[sid]) : '否');
});

console.log('\n=== 全部 29 只 v114 新精灵的身高体重 ===');
const newIds = R.ENCYCLOPEDIA_PATCH.filter(p => !p.__isUpdate).map(p => p.id);
let missing = [];
[5063, 5064, 5065, 3796, 3761, 3762, 3763, 3764, 3765, 3766, 3574, 3575, 3576,
 3767, 3768, 3542, 3589, 3590, 3663, 3664, 3771, 3772, 3773, 3774, 3236, 3775, 3776, 3784, 3785]
  .forEach(sid => {
    const hc = H[sid];
    const ok = hc && Array.isArray(hc.height) && JSON.stringify(hc.height) !== '[10,100]' &&
      Array.isArray(W[sid]) && JSON.stringify(W[sid]) !== '[10,100]';
    if (!ok) missing.push(sid + ':' + (hc && hc.name));
    console.log('  %s %s %s  H=%s W=%s', ok ? 'OK  ' : '缺!!', String(sid).padEnd(5),
      String((hc && hc.name) || '(无条目)').padEnd(16),
      hc ? JSON.stringify(hc.height) : '-', JSON.stringify(W[sid]));
  });
console.log('\n仍缺的:', missing.length ? missing.join(', ') : '无 ✓');

console.log('\n=== 单位自检（身高 ≤400cm / 体重 ≤1.5t）===');
const bad = Object.keys(patch).filter(sid => H[sid].height[1] > 400 || W[sid][1] > 1500000);
console.log('越界条数:', bad.length, bad.join(','));
console.log('引擎里仍是占位值 [10,100] 的:', R.sizeAudit().length);
