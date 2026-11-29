/**
 * 端到端：结果页点开「智辉章脑」，身高 / 体重不能是 0%。
 *
 * 背景（根因）：engine.js 在**解析抓包那一刻**就用它自己那份（未修正的）
 * HeightConfig / WeightConfig 算好 height_percent / weight_percent / size_medal_name
 * 写死在 pet 上，并把当时的区间记在 height_low / weight_low。
 * 而引擎快照里 **32 个 sid 共用填充值 [170,206] / [49500,71200]**（智辉章脑、章脑丸、
 * 布灵、小浣蛋…），于是智辉章脑 1.66M / 8.862KG 落在区间外 → 引擎写死 0% / 0%、
 * 体型标成「小不点」。补丁改了配置，但旧值不会跟着变 —— 结果页必须**重算**。
 *
 * 断言：
 *   A. pet 上确实带着引擎写死的 0%（证明不改就一定会被用到）
 *   B. R.sizeInfoOf() 按修正后的配置重算正确
 *   C. 真实 result.html 渲染出来的弹窗里是 76.5% / 73.2%，不是 0%
 *   D. 全量回归：重算值与引擎旧值只在「配置被补丁改过」的 sid 上才不同
 */
const fs = require('fs'), path = require('path'), http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');

const WEBFILES = require('./load-web');
const { ROOT, WEB, fixture } = require('./paths');

const SAMPLE = fixture('sample-new.json');
const GID = '44548';         // 智辉章脑在样本里的实例 id
const SID = '3768';

let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

// ---------- A / B / D：不起浏览器，直接跑数据层 ----------
const dom0 = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w0 = dom0.window;
w0.console.log = () => {}; w0.console.warn = () => {};
WEBFILES.loadInto(w0, 'shim,engine,data,patch');
const R = w0.Roco;
const combined = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
const raw = R.combinedToRaw(combined);
const pet = (raw.pets || []).find(p => String(p.gid) === GID);

console.log('=== A. 引擎写死在 pet 上的旧值（就是它导致 0%）===');
ok(!!pet, '样本里找到智辉章脑（gid ' + GID + '）');
ok(pet.height_percent === 0 && pet.weight_percent === 0,
  'pet 自带 height_percent / weight_percent 都是 0（引擎用填充值算的）',
  pet.height_percent + ' / ' + pet.weight_percent);
ok(pet.height_low === 170 && pet.height_high === 206 && pet.weight_low === 49500,
  'pet 还记着引擎那时的区间（填充值 170~206 / 49500~71200）',
  pet.height_low + '~' + pet.height_high + ' / ' + pet.weight_low);
ok(pet.size_medal_name === '小不点', '体型奖牌也被错标成「小不点」', pet.size_medal_name);

console.log('\n=== B. R.sizeInfoOf() 按修正后的配置重算 ===');
ok(JSON.stringify(R.HeightConfig[SID].height) === '[153,170]', '修正后区间 = 官方体测表 [153,170]', JSON.stringify(R.HeightConfig[SID].height));
ok(JSON.stringify(R.WeightConfig[SID]) === '[6000,9900]', '体重区间 = [6000,9900]', JSON.stringify(R.WeightConfig[SID]));
const info = R.sizeInfoOf(pet);
ok(Math.abs(info.heightPercent - 76.4706) < 0.01, '身高百分比重算 = 76.47%', String(info.heightPercent));
ok(Math.abs(info.weightPercent - 73.3846) < 0.01, '体重百分比重算 = 73.38%（8862 落在 6000~9900）', String(info.weightPercent));
ok(info.sizeMedalName === null, '体型奖牌重算 = 普通（不是小不点）', String(info.sizeMedalName));
ok(R.sizeMedalOf(pet) === '', 'R.sizeMedalOf() 返回空（普通）', JSON.stringify(R.sizeMedalOf(pet)));
// 兜底：区间查不到时必须退回旧值，不能变成「什么都没有」
const noCfg = R.sizeInfoOf({ base_conf_id: 999999, heightCm: 100, weightGrams: 5000 });
ok(noCfg.heightPercent === null && noCfg.weightPercent === null, '查不到区间的精灵返回 null（由调用方兜底）');

console.log('\n=== B2. 控制台别名：文档里写的都是 R.xxx ===');
ok(typeof w0.R === 'object' && w0.R === w0.Roco, 'window.R 就是 window.Roco（否则照文档敲 R.xxx 会 R is not defined）');
ok(typeof w0.R.sizeAudit === 'function' && w0.R.sizeAudit().length === 128, 'R.sizeAudit() 可在控制台直接跑', String(w0.R.sizeAudit && w0.R.sizeAudit().length));
ok(typeof w0.R.petSid === 'function' && typeof w0.R.combinedToRaw === 'function' && typeof w0.R.sizeInfoOf === 'function',
  'R.petSid / R.combinedToRaw / R.sizeInfoOf 都在');
ok(w0.R.petSid('赤毛鸡仔').length === 1, 'R.petSid("赤毛鸡仔") 可用', JSON.stringify(w0.R.petSid('赤毛鸡仔')));
{
  // README 里那段「查哪些精灵还缺体测数据」的一行命令，必须在真实页面里跑得通
  const list = w0.R.combinedToRaw(JSON.parse(fs.readFileSync(SAMPLE, 'utf8'))).pets
    .map(x => Object.assign({ name: x.species_name || x.name }, w0.R.sizeInfoOf(x)))
    .filter(x => x.heightPercent == null || x.weightPercent == null);
  ok(list.length === 0, 'README 那段「缺数据的精灵」一行命令可跑，本样本 0 条', String(list.length));
}

console.log('\n=== D. 全量回归：重算 vs 引擎旧值 ===');
{
  const patched = new Set(Object.keys(R.SIZE_WEIGHT_PATCH));
  let same = 0, diffPatched = 0, staleSample = [], other = [];
  (raw.pets || []).forEach(p => {
    const sid = String(p.base_conf_id != null ? p.base_conf_id : p.base_id);
    const i = R.sizeInfoOf(p);
    if (i.weightPercent == null) return;
    const old = p.weight_percent;
    if (old != null && Math.abs(Number(old) - i.weightPercent) < 0.01) { same++; return; }
    // ① 配置被补丁改过 → 重算本来就该不同（这次修的就是它）
    if (patched.has(sid)) { diffPatched++; return; }
    // ② pet 自己记的区间跟当前配置不一致 → 这份样本是「用旧数据导出的」，
    //    旧值本来就不该跟当前配置一致（连引擎自己重跑一遍也会变）
    const cfg = R.WeightConfig[sid];
    if (cfg && (Number(p.weight_low) !== Number(cfg[0]) || Number(p.weight_high) !== Number(cfg[1]))) {
      staleSample.push(sid + ':' + (p.species_name || '') + '(样本记的 ' + p.weight_low + '~' + p.weight_high + ' ≠ 现配置 ' + cfg[0] + '~' + cfg[1] + ')');
      return;
    }
    other.push(sid + ':' + (p.species_name || ''));
  });
  console.log('   一致 %d 只｜配置被补丁改过 %d 只｜样本区间已过时 %d 只｜无法解释 %d 只',
    same, diffPatched, staleSample.length, other.length);
  staleSample.slice(0, 3).forEach(x => console.log('      · ' + x));
  ok(other.length === 0,
    '所有「不一致」都能解释（配置被改过 / 样本区间已过时），重算公式与引擎一致',
    other.slice(0, 5).join('、'));
  ok(same > 400, '绝大多数精灵重算值与引擎旧值相同（说明没改坏）', String(same));
  ok(diffPatched > 0, '确实有「配置被补丁改过」的精灵被纠正', String(diffPatched));
}

// ---------- C：真实 result.html 渲染 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
const srv = http.createServer((rq, rs) => {
  const p = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p === '/' ? '/result.html' : p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

srv.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const vc = new VirtualConsole();
  vc.on('jsdomError', () => {});
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'result.html'), 'utf8'), {
    url: base + 'result.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) { win.localStorage.setItem('EXPORT_JSON', fs.readFileSync(SAMPLE, 'utf8')); }
  });
  dom.window.addEventListener('load', () => setTimeout(() => run(dom.window), 1200));
});

function run(win) {
  const d = win.document;
  console.log('\n=== C. 真实结果页：点开智辉章脑 ===');
  const cell = d.querySelector('[data-action="open-pet"][data-gid="' + GID + '"]');
  ok(!!cell, '在精灵盒子里找到它的卡片');
  if (!cell) return finish();
  cell.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

  const modal = d.querySelector('#modal-host .modal-content') || d.querySelector('#modal-host');
  const text = modal ? modal.textContent : '';
  ok(/身高/.test(text) && /体重/.test(text), '弹窗里有身高 / 体重两行');
  const h = /身高\s*([\d.]+)m?\s*([\d.]+)%/.exec(text.replace(/\s+/g, ' '));
  const wt = /体重\s*([\d.]+)kg?\s*([\d.]+)%/.exec(text.replace(/\s+/g, ' '));
  ok(!!h && h[2] === '76.5', '身高显示 76.5%', h ? h[2] + '%' : text.replace(/\s+/g, ' ').slice(0, 120));
  ok(!!wt && wt[2] === '73.4', '体重显示 73.4%', wt ? wt[2] + '%' : '(没匹配到)');
  ok(!/0\.0%/.test(text), '弹窗里不再出现 0.0%');
  finish();
}

function finish() {
  srv.close();
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail === 0 ? '✔' : '✘'));
  process.exit(fail === 0 ? 0 : 1);
}
