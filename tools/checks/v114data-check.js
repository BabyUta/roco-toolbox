/**
 * v114 数据补丁是否生效。
 *   · 引擎旧快照 596 条 → 补进 29 只新精灵（v114 另有 36 条字段更新）
 *   · 官方道具表 68 条 → 咕噜球有图标、名字对得上就算已识别
 *   · 补丁只保留「界面/引擎真会读」的 8 个字段（id/no/name/egg_groups/stage/size/weight/type）
 *   · 蛋图 2026-09-13 起只剩本地 static/eggs（图鉴表的 eggUrl 图床兜底已移除）
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB, fixture } = require('./paths');

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };
const errs = [];

const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/result.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

srv.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const raw = fs.readFileSync(fixture('sample-new.json'), 'utf8');
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { const m = String(e.message); if (m.indexOf('navigation') < 0 && m.indexOf('Not implemented') < 0) errs.push(m.slice(0, 200)); });
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', raw); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => run(dom.window), 1300));
});

function run(win) {
  const R = win.Roco;
  const d = win.document;
  const q = s => d.querySelector(s);
  const qa = s => [].slice.call(d.querySelectorAll(s));
  const click = el => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

  console.log('=== A. 精灵表（引擎旧快照 + v114 补丁）===');
  const list = R.Encyclopedia;
  const byId = new Map(list.map(x => [x.id, x]));
  console.log('   总条数:', list.length, '（引擎原 596 + v114 新增 29）');
  ok(list.length === 625, '补丁后共 625 条', String(list.length));
  ok(R.V114_DATA_VERSION === 'v114', '数据版本标记', R.V114_DATA_VERSION);
  const news = [3761, 3763, 3766, 3772, 3785, 5064];
  ok(news.every(id => byId.has(id)), '新精灵都能查到（诅咒狼灵/银月狼王/月使鹭纳/黑手浣熊/长江豚/满月砣）',
    news.filter(id => byId.has(id)).length + '/' + news.length);
  const wolf = byId.get(3763);
  ok(!!wolf && wolf.name === '银月狼王', '名字正确', wolf && wolf.name);
  ok(!!wolf && typeof wolf.stage === 'string' && wolf.stage, 'stage 写进去了', wolf && wolf.stage);
  ok(!!wolf && Array.isArray(wolf.egg_groups), 'egg_groups 写进去了', wolf && JSON.stringify(wolf.egg_groups));

  // ★ 2026-09-13：补丁改成**字段白名单** —— 只保留界面/引擎真会读的 8 个字段。
  //   这条断言的意义是「被移除的字段不会再被灌回来」（原来全量透传，把上一轮
  //   刚从 engine.js 删掉的字段又灌了一遍，白白多 194 条阿里云 URL）。
  const patchSrc = fs.readFileSync(path.join(WEB, 'data/encyclopedia-patch.js'), 'utf8');
  const PATCH_FIELDS = [];
  (patchSrc.match(/"[a-zA-Z_]+":/g) || []).forEach(function (t) {
    var f = t.slice(1, -2);
    if (PATCH_FIELDS.indexOf(f) < 0) PATCH_FIELDS.push(f);
  });
  const WHITELIST = ['id', 'no', 'name', 'egg_groups', 'stage', 'size', 'weight', 'type'];
  const REMOVED = ['icon', 'eggUrl', 'fruitUrl', 'pvpIcon', 'variantIcon', 'variantPvpIcon',
    'variantEggUrl', 'season', 'variant', 'onlyFemale', 'canRide', 'starlightValue', 'attributes'];
  console.log('   补丁字段:', PATCH_FIELDS.join(', '));
  ok(REMOVED.every(f => PATCH_FIELDS.indexOf(f) < 0), '被移除的字段不会再出现在补丁里',
    REMOVED.filter(f => PATCH_FIELDS.indexOf(f) >= 0).join(',') || '全部已清');
  ok(PATCH_FIELDS.every(f => WHITELIST.indexOf(f) >= 0), '补丁字段全部落在白名单内',
    PATCH_FIELDS.filter(f => WHITELIST.indexOf(f) < 0).join(',') || '无越界');
  ok(patchSrc.indexOf('aliyuncs') < 0, '补丁里已无任何阿里云 URL');
  ok(!list.some(x => x.icon !== undefined || x.eggUrl !== undefined || x.fruitUrl !== undefined),
    '合并后的 R.Encyclopedia 里也没有图床字段');

  console.log('\n=== B. 官方体测表：身高 / 体重修正 ===');
  const HS = R.SIZE_WEIGHT_PATCH || {};
  const HC = R.HeightConfig, WC = R.WeightConfig;
  ok(Object.keys(HS).length === 59, '修正 59 条', String(Object.keys(HS).length));
  // 新精灵里最容易漏的 6 只：4 只引擎配置里根本没条目（靠图鉴 id 建），
  // 2 只引擎名字带「-占位」后缀（靠归一化才对上）
  ok(JSON.stringify(HC['3796'].height) === '[180,210]', '果实立方人 身高 → [180,210]cm（新建条目）',
    JSON.stringify(HC['3796'] && HC['3796'].height));
  ok(JSON.stringify(WC['3796']) === '[110000,143000]', '果实立方人 体重 → [110000,143000]g', JSON.stringify(WC['3796']));
  ok(JSON.stringify(HC['5063'].height) === '[195,270]', '烈焰狂战士 身高 → [195,270]cm', JSON.stringify(HC['5063'] && HC['5063'].height));
  ok(JSON.stringify(HC['5064'].height) === '[250,370]', '满月砣（上弦） 身高 → [250,370]cm', JSON.stringify(HC['5064'] && HC['5064'].height));
  ok(JSON.stringify(HC['5065'].height) === '[250,370]', '满月砣（下弦） 身高 → [250,370]cm', JSON.stringify(HC['5065'] && HC['5065'].height));
  ok(JSON.stringify(HC['3784'].height) === '[34,51]', '云梦豚 身高 → [34,51]cm（原名带「-占位」）', JSON.stringify(HC['3784'] && HC['3784'].height));
  ok(JSON.stringify(HC['3785'].height) === '[134,176]', '长江豚 身高 → [134,176]cm（原名带「-占位」）', JSON.stringify(HC['3785'] && HC['3785'].height));
  // 29 只 v114 新精灵一个都不能缺
  const NEW_PETS = [5063,5064,5065,3796,3761,3762,3763,3764,3765,3766,3574,3575,3576,
    3767,3768,3542,3589,3590,3663,3664,3771,3772,3773,3774,3236,3775,3776,3784,3785];
  const noSize = NEW_PETS.filter(sid => !HC[sid] || !Array.isArray(HC[sid].height) ||
    JSON.stringify(HC[sid].height) === '[10,100]' || JSON.stringify(WC[sid]) === '[10,100]');
  ok(noSize.length === 0, '29 只新精灵全部有身高体重', noSize.join(',') || '无缺');
  // 新精灵原来整条抄了同进化链最终形态的数据，这里必须被纠正
  ok(JSON.stringify(HC['3761'].height) === '[59,84]', '诅咒狼灵 身高 → [59,84]cm（原抄了银月狼王的 1.70~2.06M）',
    JSON.stringify(HC['3761'].height));
  ok(JSON.stringify(WC['3761']) === '[8500,13300]', '诅咒狼灵 体重 → [8500,13300]g', JSON.stringify(WC['3761']));
  ok(JSON.stringify(HC['3762'].height) === '[135,166]', '新月狼灵 身高 → [135,166]cm', JSON.stringify(HC['3762'].height));
  ok(JSON.stringify(HC['3763'].height) === '[173,205]', '银月狼王 身高 → [173,205]cm', JSON.stringify(HC['3763'].height));
  // 占位值 [10,100] 被修掉
  ok(JSON.stringify(HC['3158'].height) === '[148,175]', '武斗酷猫 身高 → [148,175]cm（原占位 [10,100]）',
    JSON.stringify(HC['3158'].height));
  ok(JSON.stringify(WC['3158']) === '[65000,97000]', '武斗酷猫 体重 → [65000,97000]g', JSON.stringify(WC['3158']));
  ok(JSON.stringify(HC['3720'].height) === '[52,68]', '松仔 身高 → [52,68]cm', JSON.stringify(HC['3720'].height));
  ok(JSON.stringify(WC['4095']) === '[61300,84300]', '饮雪狂兽 体重 → [61300,84300]g', JSON.stringify(WC['4095']));
  // 单位必须是 cm / g（官方原文是米 / 千克）
  ok(Object.keys(HS).every(k => HC[k] && HC[k].height[1] <= 400 && WC[k][1] <= 1200000),
    '单位正确（身高 ≤400cm / 体重 ≤1.2t，说明米/千克已换算）');
  // 打完补丁不留占位
  const stillPh = Object.keys(HS).filter(k => JSON.stringify(HC[k].height) === '[10,100]' || JSON.stringify(WC[k]) === '[10,100]');
  ok(stillPh.length === 0, '打过补丁的条目不再有占位值', stillPh.join(',') || '无');

  console.log('\n=== C. 蛋图来源（2026-09-14 起改走官方 CDN）===');
  // 图鉴表的 eggUrl（阿里云图床）兜底已移除；本地 285 张蛋图也已删，
  // 现在 static/eggs/ 只剩占位图，引擎的 EggIconMap 也精简成只留占位图那一条。
  // 主来源是官方 CDN：jingling/<id>/egg.png（见 result-ui.js 的 eggUrlChain）。
  const EM = R.EggIconMap || {};
  ok(Object.keys(EM).length === 1 && EM['神奇的蛋'] === 'egg_129.webp',
    'EggIconMap 只剩占位图一条（本地蛋图已删）', JSON.stringify(EM));
  ok(R.DefaultEggIcon === 'egg_129.webp', 'DefaultEggIcon 仍是占位图', String(R.DefaultEggIcon));
  ok(R.encyEggUrlByName === undefined, 'encyEggUrlByName 已移除（图床兜底不再提供）');
  ok(R.encyIconByName === undefined, 'encyIconByName 已移除');
  ok(R.encyFruitUrlByName === undefined, 'encyFruitUrlByName 已移除');

  console.log('\n=== D. 咕噜球页：只要名字与数量，不要图标 ===');
  click(q('[data-action="switch-tab"][data-tab="gulu"]'));
  const rows = qa('.simple-row');
  console.log('   咕噜球行数:', rows.length);
  ok(rows.length > 0, '有咕噜球');
  const withIcon = rows.filter(r => r.querySelector('img'));
  console.log('   带图标/图片的行:', withIcon.length, '/', rows.length);
  ok(withIcon.length === 0, '一行都没有图标');
  const names = rows.map(r => r.querySelector('.simple-name').textContent);
  console.log('   球名:', names.join(' / '));
  ok(names.every(n => n && n.length > 0), '每行都有球名');
  ok(rows.every(r => /\d+ 个/.test(r.querySelector('.simple-sub').textContent)), '每行都有数量');
  const header = q('.box-header .box-count');
  ok(/已识别 \d+\/\d+/.test(header.textContent), '标题仍显示「已识别 N/M」', header.textContent.trim());

  console.log('\n=== E. 蛋仓页仍正常 ===');
  click(q('[data-action="switch-tab"][data-tab="eggs"]'));
  const eggImgs = qa('img').map(i => i.getAttribute('src')).filter(Boolean);
  console.log('   蛋图数量:', eggImgs.length, ' 示例:', eggImgs.slice(0, 2).join(' | '));
  ok(eggImgs.length > 0, '蛋仓有图');

  console.log('\n页面脚本错误: ' + (errs.length ? errs.join(' | ') : '无'));
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
  srv.close(); process.exit(fail === 0 ? 0 : 1);
}
