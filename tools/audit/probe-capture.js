/**
 * probe-capture.js —— 抓包样本里「球名 / 装扮名」的真实缺口
 *
 * 跑法：node tools/audit/probe-capture.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const A = require('./lib');

const { R } = A.loadProject();
const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
const w = d.window; w.console.log = () => {}; w.console.warn = () => {};
w.eval(fs.readFileSync(path.join(A.WEB, 'js/shim.js'), 'utf8'));
w.eval(fs.readFileSync(path.join(A.WEB, 'js/engine.js'), 'utf8'));

const BAG = A.table('BAG_ITEM_CONF');
const bagById = new Map(BAG.map((r) => [String(r.id), r]));
const FI = A.hasTable('FASHION_ITEM_CONF') ? A.table('FASHION_ITEM_CONF') : [];
const fiById = new Map(FI.map((r) => [String(r.id), r]));

const PCAPS = ['sample-20260915.pcap', 'sample.pcap', 'sample-164456.pcap']
  .map((f) => path.join(A.ROOT, f)).filter(fs.existsSync);

const balls = new Map(), fash = new Map();
PCAPS.forEach((p) => {
  let raw;
  try {
    const ret = w.Roco.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(p)), null);
    raw = typeof ret.exportJson === 'string' ? ret.exportJson : JSON.stringify(ret.exportJson);
  } catch (e) { console.log('（' + path.basename(p) + ' 跳过: ' + e.message + '）'); return; }
  const j = JSON.parse(raw);
  const ballsArr = (j.guluBalls || j.balls || j.gulu_balls || []);
  ballsArr.forEach((b) => {
    const id = String(b.itemConfId);
    const cur = balls.get(id) || { n: 0, names: new Set() };
    cur.n++;
    if (b.name) cur.names.add(b.name);
    balls.set(id, cur);
  });
  (j.fashions || []).forEach((f) => {
    const id = String(f.id);
    const cur = fash.get(id) || { n: 0, names: new Set(), suit: new Set() };
    cur.n++;
    if (f.name) cur.names.add(f.name);
    if (f.suit_name) cur.suit.add(f.suit_name);
    fash.set(id, cur);
  });
});

console.log('=========== 咕噜球 ===========');
console.log('样本里出现过的球 id: ' + balls.size);
const G = R.GULU_BALL_NAMES || {};
let ballGap = [];
balls.forEach((v, id) => {
  const pcapName = [...v.names][0] || '';
  const tableName = G[id] || (bagById.get(id) && bagById.get(id).name) || '';
  if (!pcapName && !G[id]) ballGap.push(id + '(官方道具名:' + (tableName || '无') + ')');
});
console.log('  抓包无名字 且 项目补全表也没有的: ' + ballGap.length + (ballGap.length ? ' → ' + ballGap.join(' | ') : ''));
console.log('  项目补全表里有的 id: ' + Object.keys(G).join(','));

console.log('\n=========== 装扮 ===========');
console.log('样本里出现过的装扮 id: ' + fash.size);
let fashNoName = [], fashNoSuit = [], fashNotInOfficial = [];
fash.forEach((v, id) => {
  if (!v.names.size) {
    fashNoName.push(id + (fiById.has(id) ? '(官方:' + fiById.get(id).name + ')' : '(官方也没有)'));
    if (!fiById.has(id)) fashNotInOfficial.push(id);
  }
  if (!v.suit.size) fashNoSuit.push(id);
});
console.log('  完全没名字的: ' + fashNoName.length);
if (fashNoName.length) console.log('     ' + fashNoName.slice(0, 20).join(' | '));
console.log('  没套装的: ' + fashNoSuit.length);
console.log('  官方 FASHION_ITEM_CONF 里查不到的: ' + fashNotInOfficial.length);
if (fashNotInOfficial.length) console.log('     ' + fashNotInOfficial.slice(0, 15).join(','));
