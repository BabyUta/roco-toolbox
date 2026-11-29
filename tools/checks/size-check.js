const fs=require('fs'), path=require('path'), http=require('http');
const {JSDOM, VirtualConsole}=require('jsdom');
const WEBFILES = require('./load-web');   // 网页脚本加载器（数据文件在 web/data/）
const WEB=require('./paths').WEB;

let pass=0, fail=0;
const ok=(c,l,e)=>{ if(c){pass++;console.log('  OK   '+l+(e?'  → '+e:''));} else {fail++;console.log('  FAIL '+l+(e?'  → '+e:''));} };

// --- A. 配置层 ---
const dom=new JSDOM('<!doctype html><html><body></body></html>',{runScripts:'outside-only',url:'https://x/'});
const w=dom.window;
WEBFILES.expand(['js/shim.js','js/engine.js','js/topic-tasks.js','js/v114-data.js','js/data-patch.js']).forEach(f=>w.eval(fs.readFileSync(path.join(WEB,f),'utf8')));
const R=w.Roco;
const H=R.HeightConfig, W=R.WeightConfig;
console.log('=== A. SIZE_WEIGHT_PATCH 生效 ===');
console.log('   补丁条数:', Object.keys(R.SIZE_WEIGHT_PATCH).length);
ok(Object.keys(R.SIZE_WEIGHT_PATCH).length === 59, '补丁 59 条', String(Object.keys(R.SIZE_WEIGHT_PATCH).length));
// 6 只「引擎配置里没有条目 / 名字带 -占位 后缀」的新精灵也必须补上
[['3796','果实立方人',[180,210],[110000,143000]],
 ['5063','烈焰狂战士',[195,270],[135000,220000]],
 ['5064','满月砣上弦',[250,370],[330000,500000]],
 ['5065','满月砣下弦',[250,370],[330000,500000]],
 ['3784','云梦豚',[34,51],[14000,28000]],
 ['3785','长江豚',[134,176],[59000,101000]]].forEach(function (t) {
  var sid = t[0];
  ok(JSON.stringify(H[sid] && H[sid].height) === JSON.stringify(t[2]),
    t[1] + ' 身高 → ' + JSON.stringify(t[2]), JSON.stringify(H[sid] && H[sid].height));
  ok(JSON.stringify(W[sid]) === JSON.stringify(t[3]),
    t[1] + ' 体重 → ' + JSON.stringify(t[3]), JSON.stringify(W[sid]));
});
ok(!!(H['3796'] && W['3796']), '配置里没有的 sid 会自动建出条目');
// 新精灵：诅咒狼灵（原来错抄了银月狼王的 1.70~2.06M）
ok(JSON.stringify(H['3761'].height)==='[59,84]', '诅咒狼灵 身高 → [59,84]cm', JSON.stringify(H['3761'].height));
ok(JSON.stringify(W['3761'])==='[8500,13300]', '诅咒狼灵 体重 → [8500,13300]g', JSON.stringify(W['3761']));
ok(JSON.stringify(H['3762'].height)==='[135,166]', '新月狼灵 身高 → [135,166]cm', JSON.stringify(H['3762'].height));
ok(JSON.stringify(H['3763'].height)==='[173,205]', '银月狼王 身高 → [173,205]cm（官方体测值，原 [170,206]）', JSON.stringify(H['3763'].height));
// 占位值被修掉的老条目
ok(JSON.stringify(H['3158'].height)==='[148,175]', '武斗酷猫 身高 → [148,175]cm（原占位 [10,100]）', JSON.stringify(H['3158'].height));
ok(JSON.stringify(W['3158'])==='[65000,97000]', '武斗酷猫 体重 → [65000,97000]g', JSON.stringify(W['3158']));
ok(JSON.stringify(H['3720'].height)==='[52,68]', '松仔 身高 → [52,68]cm', JSON.stringify(H['3720'].height));
ok(JSON.stringify(W['4095'])==='[61300,84300]', '饮雪狂兽 体重 → [61300,84300]g', JSON.stringify(W['4095']));
// 原先非占位、但官方值不同的
ok(JSON.stringify(W['3516'])==='[7500,10500]', '板板壳 体重 → [7500,10500]g', JSON.stringify(W['3516']));
// 不再有「打过补丁却仍是占位」的情况
const stillPh=Object.keys(R.SIZE_WEIGHT_PATCH).filter(sid=>JSON.stringify(H[sid].height)==='[10,100]'||JSON.stringify(W[sid])==='[10,100]');
ok(stillPh.length===0, '打过补丁的条目不再有占位值', stillPh.join(',')||'无');

// --- B. 道具图标已移除 ---
console.log('\n=== B. 咕噜球不再要图标 ===');
ok(R.ITEM_ICONS===undefined, 'R.ITEM_ICONS 已移除');
ok(R.itemIcon===undefined, 'R.itemIcon 已移除');
ok(R.isKnownItemName===undefined, 'R.isKnownItemName 已移除');
const ru=fs.readFileSync(path.join(WEB,'js/result-ui.js'),'utf8');
const seg=ru.slice(ru.indexOf('function renderGulu'), ru.indexOf('function renderGulu')+900);
ok(seg.indexOf('<img')<0, '咕噜球列表不再渲染 <img>');
ok(seg.indexOf('R.itemIcon')<0, '咕噜球不再调用 itemIcon');
ok(seg.indexOf('已识别')>0, '仍显示「已识别 N/M」');
ok(seg.indexOf('未识别')>0, '仍显示「未识别」标记');

console.log('\n通过 '+pass+' 项，失败 '+fail+' 项  '+(fail===0?'✔':'✘'));
process.exit(fail===0?0:1);
