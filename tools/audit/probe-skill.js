/**
 * probe-skill.js —— 技能名缺口探查
 *
 * 回答两个问题（决定「补 SkillNames」到底有没有实际收益）：
 *   ① 抓包样本里实际出现过的技能 id，有多少在项目的 SkillNames 里查不到名字？
 *   ② 课题「使用 N 次〈技能〉」题里的技能名，有多少反查不到 id？
 *
 * 跑法：node tools/audit/probe-skill.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const A = require('./lib');

const { R } = A.loadProject();
const SN = R.SkillNames || {};

// 抓包样本（用仓库里已有的那几份）
const PCAPS = ['sample-20260915.pcap', 'sample.pcap', 'sample-164456.pcap']
  .map((f) => path.join(A.ROOT, f)).filter(fs.existsSync);

const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w = d.window; w.console.log = () => {}; w.console.warn = () => {};
w.eval(fs.readFileSync(path.join(A.WEB, 'js/shim.js'), 'utf8'));
w.eval(fs.readFileSync(path.join(A.WEB, 'js/engine.js'), 'utf8'));

const used = new Map();
let petTotal = 0;
PCAPS.forEach((p) => {
  let pets = [];
  try {
    const ret = w.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(p)), null);
    const raw = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
    pets = JSON.parse(raw).pets || [];
  } catch (e) { console.log('  （' + path.basename(p) + ' 跳过：' + e.message + '）'); return; }
  petTotal += pets.length;
  pets.forEach((pet) => {
    const sd = pet.skill && pet.skill.skill_data;
    if (!Array.isArray(sd)) return;
    sd.forEach((s) => {
      if (!s) return;
      const id = String(s.id);
      if (!used.has(id)) used.set(id, { n: 0, pcapName: s.name || '' });
      const u = used.get(id);
      u.n++;
      if (s.name && !u.pcapName) u.pcapName = s.name;
    });
  });
});

console.log('抓包样本: ' + PCAPS.length + ' 份，精灵合计 ' + petTotal + ' 只');
console.log('出现过的技能 id: ' + used.size + ' 个');
const noName = [], onlyPcap = [];
used.forEach((v, id) => {
  if (SN[id]) return;
  (v.pcapName ? onlyPcap : noName).push(id + (v.pcapName ? ':' + v.pcapName : '') + '×' + v.n);
});
console.log('  · SkillNames 里没有、抓包自带名字 : ' + onlyPcap.length);
if (onlyPcap.length) console.log('      ' + onlyPcap.slice(0, 12).join(' | '));
console.log('  · SkillNames 里没有、抓包也没名字 : ' + noName.length);
if (noName.length) console.log('      ' + noName.slice(0, 12).join(' | '));

// ---- 课题技能题：技能名 -> id 反查 ----
const TST = R.TOPIC_SKILL_TASKS || {};
const skNames = new Set();
Object.keys(TST).forEach((k) => {
  (TST[k] || []).forEach((r) => { if (r && r[1]) skNames.add(String(r[1])); });
});
const nameToId = {};
Object.keys(SN).forEach((id) => { const nm = SN[id]; if (nm && !(nm in nameToId)) nameToId[nm] = id; });
const un = [...skNames].filter((n) => !(n in nameToId));
console.log('\n课题技能题里的技能名: ' + skNames.size + ' 个');
console.log('  能用 SkillNames 反查成 id: ' + (skNames.size - un.length));
console.log('  反查不到: ' + un.length);
if (un.length) console.log('      ' + un.slice(0, 15).join('、'));

// ---- 官方 SKILL_CONF 能补多少 ----
if (A.hasTable('SKILL_CONF')) {
  const SK = A.table('SKILL_CONF');
  const offNames = new Set(SK.map((r) => r.name).filter(Boolean));
  const stillUn = un.filter((n) => !offNames.has(n));
  console.log('\n官方 SKILL_CONF: ' + SK.length + ' 条，其中名字非空 ' + offNames.size + ' 个');
  const canFillUsed = SK.filter((r) => !SN[String(r.id)] && used.has(String(r.id))).length;
  console.log('  能补上「抓包出现过但没名字」的: ' + canFillUsed + ' 个');
  console.log('  补完后课题技能名仍反查不到: ' + stillUn.length + (stillUn.length ? '（' + stillUn.slice(0, 10).join('、') + '）' : ''));
  const dup = {};
  SK.forEach((r) => { if (r.name) (dup[r.name] = dup[r.name] || []).push(r.id); });
  const dupN = Object.keys(dup).filter((n) => dup[n].length > 1).length;
  console.log('  官方表里重名技能: ' + dupN + ' 组（反查取最小 id，与现逻辑一致）');
}
