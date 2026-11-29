/**
 * probe-medal.js —— 抓包里的「奖牌 / 徽章」信息探查
 *
 * 背景：游戏里「草系徽章试炼」（GRASS_TRIAL_CONF）通关后给的是**奖牌**（MEDAL_CONF 8000
 * 「草系奖牌」），玩家口头就叫「草系徽章」。抓包只在宠物上带 `wear_medal_conf_id`，
 * 没有独立的「徽章清单」字段。
 *
 * 跑法：node tools/audit/probe-medal.js
 *   只读不写。回答三个问题：
 *     ① 抓包里出现过哪些奖牌 id、各多少只；
 *     ② 这些 id 引擎**能不能翻译成名字**（不能 → 详情页「勋章」显示「无」）；
 *     ③ 官方 MEDAL_CONF 能把多少条补回来。
 *
 * ⚠ 详情页「勋章」那行读的是 `pet.medal_names`（`result-ui.js` 的详情卡），
 *   而 `medal_names` 只装体型 / 声音奖牌 —— 佩戴奖牌在 `wear_medal_conf_id` /
 *   `wear_medal_name` 上，两者不是一个字段。
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const A = require('./lib');

const MED = new Map(A.table('MEDAL_CONF').map((r) => [String(r.id), r]));

const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w = d.window; w.console.log = () => {}; w.console.warn = () => {};
w.eval(fs.readFileSync(path.join(A.WEB, 'js/shim.js'), 'utf8'));
w.eval(fs.readFileSync(path.join(A.WEB, 'js/engine.js'), 'utf8'));
const R = w.Roco;

console.log('引擎里有没有奖牌名表: ' +
  (Object.keys(R).filter((k) => /med/i.test(k)).join(', ') || '(无 —— 引擎只认体型/声音那 4 个)'));

const PCAPS = fs.readdirSync(A.ROOT).filter((f) => f.endsWith('.pcap'));
const wear = new Map();      // id -> {n, named:bool, sample}
let total = 0;
let noMedal = 0;             // 压根没戴奖牌 → 详情页显示「无」是对的
let hasWearNoName = 0;       // 戴了奖牌但引擎叫不出名字 → **显示「无」是错的**
let hasWearNoNameNoTag = 0;  // 上面那批里 medal_names 也是空的（页面真的会显示「无」）

PCAPS.forEach((f) => {
  let j;
  try {
    const ret = R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(path.join(A.ROOT, f))), null);
    j = JSON.parse(typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson));
  } catch (e) { console.log('  （' + f + ' 跳过：' + e.message + '）'); return; }
  (j.pets || []).forEach((p) => {
    total++;
    const names = Array.isArray(p.medal_names) ? p.medal_names : [];
    const id = p.wear_medal_conf_id;
    if (id == null || id === 0) { if (!names.length) noMedal++; return; }
    // 有佩戴奖牌：引擎能翻译的话 wear_medal_name 有值（目前只有体型/声音那 4 个能）
    const named = !!p.wear_medal_name;
    if (!named) {
      hasWearNoName++;
      if (!names.length) hasWearNoNameNoTag++;
    }
    const cur = wear.get(String(id)) || { n: 0, named, sample: [] };
    cur.n++;
    if (cur.sample.length < 3) cur.sample.push(p.species_name);
    wear.set(String(id), cur);
  });
});

console.log('\n抓包 ' + PCAPS.length + ' 份 / 宠物合计 ' + total + ' 只');
console.log('  · 没戴奖牌（显示「无」是正常的）      : ' + noMedal + ' 只');
console.log('  · 戴了奖牌但引擎叫不出名字（**显示「无」是错的**）: ' + hasWearNoName + ' 只');
console.log('    其中 medal_names 也空、页面确实会显示「无」: ' + hasWearNoNameNoTag + ' 只');

console.log('\n出现过的佩戴奖牌:');
const ids = [...wear.keys()].sort((a, b) => Number(a) - Number(b));
ids.forEach((id) => {
  const v = wear.get(id);
  const m = MED.get(id);
  console.log('  ' + id.padEnd(6) + ' ' + (v.named ? '✔ 有名字' : '✗ 无名字') + '  ×' + String(v.n).padEnd(5) +
    ' 官方名「' + (m ? m.name : '?') + '」' + (m && m.desc ? '  ' + m.desc.slice(0, 28) : ''));
});

const fixable = ids.filter((id) => !wear.get(id).named && MED.has(id));
console.log('\n官方 MEDAL_CONF 共 ' + MED.size + ' 条；其中能补的 ' + fixable.length + ' 条:');
console.log('  ' + fixable.map((id) => id + ' ' + MED.get(id).name).join('、'));
