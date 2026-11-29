/**
 * probe-battle.js —— 「这份抓包里有没有对战数据？」★ 只读
 *
 * 【什么时候用】
 *   玩家/用户问「我刚和 XX 打了一场，技能/换精灵的数据抓到了吗」。
 *   跑这个脚本，它会给出**结论 + 证据**，而不是让人对着字节猜。
 *
 * 跑法（项目根目录）：
 *   node tools/audit/probe-battle.js D:/某次抓包.pcap [更多.pcap ...]
 *   不带参数时扫 tools/pcap-cap/dist/ 下已知含对战的样本（当「阳性对照」）。
 *
 * 【判据（★ 主判据是「PVP 对战帧」，草系那套只对草系徽章有效）】
 *   ① **连接数**：整份包有几条 TCP 流。只有一条 = 没有第二个服务器（对战服）参与。
 *   ② ★★ **对战帧（回合单位列表）**（本脚本的主判据，PVP 和草系试炼**都适用**）：
 *      s2c 里长 **130~300 字节**、顶层带 `f1(bytes)`，且 `f1.f2[]`（本回合的战斗单位列表）
 *      里含 **3000~5999 的精灵 base id**。实战形态：
 *        f1 { f1=回合, f2[]{f1=精灵id, f16=阵营(2/3), f23=1 表示刚换上场的}, f3[]=技能, f7=动作 }
 *        f4 / f5(=当前场上精灵) / f6[] / f10
 *      **`f23=1` 就是「更换精灵」**，`f5` 是换上来的那只。
 *      战斗**总览帧**（复盘用）另有一档：`f1.f8[]` = 每一回合，
 *      每条里的 `f30[] = {技能id, 次数}` 就是**本回合用了什么技能、用了几次**。
 *   ③ 草系徽章三件套（候选/日志/结算）—— ⚠⚠ **只对「草系徽章试炼」有效，PVP 一律 0！**
 *      实测：一份真打过 PVP 的包，这三项**全是 0**（用户已确认那场是 PVP，不是草系徽章）。
 *      曾经只拿它当判据 → 误判成「没有对战数据」—— **判据用错场景比没有判据更坑**。
 *      实战对照（同一套判据在两份包上跑）：
 *        · 草系试炼包 `capture-settle-20260928` = 候选 17 / 日志 8 / 结算 5
 *        · 纯刷图鉴的包 `capture-20261015-083517` = 全 0
 *      ⚠ 判据只在一边出结果不算数（# ④ 就是这么翻车的）。
 *   ③ **客户端动作**（⚠ 参考值，**不可当判据**）：c2s 帧里含技能 id 的条数。
 *      ⚠⚠ 实测**阳性对照也是 0**（对同一份真打过草系徽章对战的包跑，同样查不到技能 id）
 *      —— 说明客户端的「用哪招/换谁」不是以技能 id 直接出现在 c2s 明文里
 *      （那 48 字节小帧的头 30 字节是 TSF4G 包头，尾 12 字节不是 protobuf）。
 *      **所以别拿它当判据**。留在这里只是让人知道「查过，是 0」。
 *
 * 【⚠ 三个必须知道的坑】
 *   · **s2c 载荷有帧头**（`55 aa 00 00`，protobuf 从 +6 开始）；**c2s 载荷没有**，直接就是内容。
 *   · 两个方向**帧尾都有 `tsf4g`**（腾讯 TSF4G 框架的魔数）—— 解析要**在它前面停**，
 *     否则尾部垃圾会被当成字段（实测出现过 `f132124843.0` 这种离谱字段号）。
 *   · 解密必须 `setAutoPadding(false)`（默认会切掉末尾 1~16 字节）。
 *
 * 【已实测的一份「没有对战」的包】（2026-10-15，3 分钟 / 797+234 帧）
 *   = 登录 → 图鉴/精灵/盒子快照 → 反复看别人的资料与阵容 → 活动列表。
 *   全包唯一带「决斗」二字的地方是**活动列表里的一项名字**（「月幕下的决斗-观赛竞猜」）。
 *   ⚠ 技能 id 确实会出现，但都在**宠物条目**的嵌套结构里（= 精灵自带的技能表），
 *     不是「谁用了什么」——别把「宠物技能表里有暴风雪」当成「有人放了暴风雪」。
 *
 * ⚠ 本脚本只读：不写文件、不改 web/、不进热更新清单。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');
const A = require('./lib');

const IV = Buffer.alloc(16, 0);
/** 精灵 base id → 名字（grass-trial 的 petNames 键就是 base id；没有就退回 PetsConfig） */
function petNameOf(v) {
  try {
    const w = global.__probeWin;
    const n = w && w.Roco && w.Roco.GRASS_TRIAL && w.Roco.GRASS_TRIAL.petNames;
    if (n && n[v]) return n[v];
  } catch (e) {}
  const pc = PROJ.PetsConfig && PROJ.PetsConfig[v];
  return pc && pc.name ? pc.name : null;
}
const MAGIC = [0x55, 0xaa, 0x00, 0x00];
const TAIL = Buffer.from('tsf4g', 'ascii');          // 74 73 66 34 67

const { R: PROJ } = A.loadProject();
const SN = PROJ.SkillNames || {};
const skillIds = new Set(Object.keys(SN).map(Number).filter((n) => n > 0));

// ---------------------------------------------------------------- protobuf（宽容）
function readVarint(b, i) {
  let v = 0, s = 0, n = 0;
  while (i < b.length) {
    const c = b[i++];
    v += (c & 0x7f) * Math.pow(2, s); s += 7; n++;
    if (!(c & 0x80)) return [v, i, n];
    if (n > 9) return null;
  }
  return null;
}
function fields(buf) {
  const out = []; let i = 0;
  while (i < buf.length) {
    const k = readVarint(buf, i); if (!k) break;
    const f = k[0] >> 3, wt = k[0] & 7; if (!f) break;
    if (wt === 0) { const r = readVarint(buf, k[1]); if (!r) break; out.push({ f, wt, v: r[0] }); i = r[1]; }
    else if (wt === 2) {
      const r = readVarint(buf, k[1]); if (!r) break;
      const L = r[0];
      if (r[1] + L > buf.length) { out.push({ f, wt, trunc: true }); break; }
      out.push({ f, wt, b: buf.subarray(r[1], r[1] + L) }); i = r[1] + L;
    } else if (wt === 5) { if (k[1] + 4 > buf.length) break; i = k[1] + 4; }
    else if (wt === 1) { if (k[1] + 8 > buf.length) break; i = k[1] + 8; }
    else break;
  }
  return out;
}
/** 递归收集「字段值」里的技能 id（不裸搜字节 → 没有巧合假阳性） */
function collectSkillIds(buf, depth, out, maxDepth) {
  if (depth > (maxDepth || 6)) return;
  fields(buf).forEach((x) => {
    if (x.wt === 0) { if (skillIds.has(x.v)) out.add(x.v); }
    else if (x.wt === 2 && !x.trunc) collectSkillIds(x.b, depth + 1, out, maxDepth);
  });
}
/** c2s 帧里出现「4 位精灵 id 字段值」的条数（换精灵动作的粗略代理） */
function hasPetId(buf, depth) {
  if (depth > 5) return false;
  let hit = false;
  fields(buf).forEach((x) => {
    if (x.wt === 0 && ((x.v >= 3001 && x.v <= 3999) || (x.v >= 5001 && x.v <= 5999))) hit = true;
    else if (x.wt === 2 && !x.trunc && hasPetId(x.b, depth + 1)) hit = true;
  });
  return hit;
}

// ---------------------------------------------------------------- 连接数（自己扫 pcap）
function flows(file) {
  const b = fs.readFileSync(file);
  const out = new Map();
  let i = 24, n = 0, t0 = 0, t1 = 0;
  while (i + 16 <= b.length) {
    const ts = b.readUInt32LE(i), tus = b.readUInt32LE(i + 4), cap = b.readUInt32LE(i + 8);
    const pkt = b.subarray(i + 16, i + 16 + cap);
    i += 16 + cap; n++;
    const t = ts + tus / 1e6;
    if (!t0) t0 = t; t1 = t;
    if (pkt.length < 34) continue;
    if (pkt.readUInt16BE(12) !== 0x0800) continue;           // 只数 IPv4
    const ip = pkt.subarray(14);
    if (ip[9] !== 6) continue;                               // 只数 TCP
    const ihl = (ip[0] & 0x0f) * 4;
    const src = ip.subarray(12, 16).join('.'), dst = ip.subarray(16, 20).join('.');
    const l4 = ip.subarray(ihl);
    if (l4.length < 4) continue;
    const sp = l4.readUInt16BE(0), dp = l4.readUInt16BE(2);
    const key = [src, sp, dst, dp].sort().join(':');
    out.set(key, (out.get(key) || 0) + 1);
  }
  return { flows: [...out.entries()].sort((a, b) => b[1] - a[1]), packets: n, dur: t1 - t0, t0: t0 };
}

// ---------------------------------------------------------------- 跑引擎收帧
function scan(pcap) {
  const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = d.window; w.console.log = () => {}; w.console.warn = () => {};
  w.eval(fs.readFileSync(path.join(A.WEB, 'js/shim.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(A.WEB, 'js/engine.js'), 'utf8'));
  const R = w.Roco;
  // ⚠ 对战帧判据来自草系徽章模块 —— 必须先把它和它的数据装上，否则判据永远是 0（会误报「没对战」）
  try {
    w.eval(fs.readFileSync(path.join(A.WEB, 'data/grass-trial.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(A.WEB, 'js/grass-trial.js'), 'utf8'));
    global.__probeWin = w;
  } catch (e) { /* 缺了就当没有，后面会打印跳过 */ }
  R.capture.initLiveParser();
  const proto = Object.getPrototypeOf(R.capture.liveSession);
  const origFrame = proto.processFrame;
  const frames = [];
  proto.processFrame = function (e, h2) {
    frames.push({
      i: frames.length,
      kind: (h2.kind || []).map((x) => x.toString(16).padStart(2, '0')).join(''),
      dir: h2.direction,
      key: e.aesKey ? Buffer.from(e.aesKey) : null,
      body: h2.body ? Buffer.from(h2.body) : null,
    });
    return origFrame.apply(this, arguments);
  };
  let err = '';
  try { R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(pcap)), null); }
  catch (e) { err = e.message; }
  proto.processFrame = origFrame;

  // 解密 + 拆帧
  const payloads = [];
  frames.forEach((f) => {
    if (f.kind !== '4013' || !f.key || !f.body || !f.body.length || f.body.length % 16 !== 0) return;
    let raw;
    try {
      const dp = crypto.createDecipheriv('aes-128-cbc', f.key, IV);
      dp.setAutoPadding(false);
      raw = Buffer.concat([dp.update(f.body), dp.final()]);
    } catch (e) { return; }
    let start = 0;
    if (f.dir === 's2c') {                                   // s2c 有帧头，c2s 没有
      let at = -1;
      for (let i = 0; i <= Math.min(raw.length - 4, 64); i++) {
        if (raw[i] === MAGIC[0] && raw[i + 1] === MAGIC[1] && raw[i + 2] === MAGIC[2] && raw[i + 3] === MAGIC[3]) { at = i; break; }
      }
      if (at < 0) return;
      start = at + 6;
    }
    let end = raw.length;
    const tail = raw.lastIndexOf(TAIL);                      // 帧尾 tsf4g → 在它之前停
    if (tail > start) end = tail;
    payloads.push({ i: f.i, dir: f.dir, buf: raw.subarray(start, end) });
  });
  return { R: R, frames: frames, payloads: payloads, err: err };
}

// ---------------------------------------------------------------- 主流程
const args = process.argv.slice(2);
const list = args.length ? args : [A.ROOT + '/tools/pcap-cap/dist/capture-settle-20260928.pcap'].filter(fs.existsSync);

console.log('技能表条数 =', skillIds.size);
console.log('判定：① 连接数 ② 对战帧（回合单位列表）③ 草系三件套 ④ 客户端帧（参考）\n');

list.forEach((pcap) => {
  console.log('='.repeat(70));
  console.log(path.basename(pcap));
  console.log('='.repeat(70));
  if (!fs.existsSync(pcap)) { console.log('  ⚠ 文件不存在'); return; }

  const fl = flows(pcap);
  console.log('  ① 连接数 =', fl.flows.length, '｜包', fl.packets, '｜时长', fl.dur.toFixed(1) + 's');
  fl.flows.slice(0, 5).forEach((kv) => console.log('       ' + kv[0] + '  包 ' + kv[1]));

  const res = scan(pcap);
  if (res.err) console.log('  ⚠ 引擎解析出错:', res.err);
  const c2s = res.payloads.filter((x) => x.dir === 'c2s');
  const s2c = res.payloads.filter((x) => x.dir === 's2c');
  console.log('  ② 可解密 4013 载荷 =', res.payloads.length, '（s2c ' + s2c.length + ' / c2s ' + c2s.length + '）');
  if (!res.payloads.length) console.log('     ⚠ 一帧都没解开 —— 多半是**开始抓包时游戏已经登录过了**（密钥只在登录时下发）');

  // 对战帧判据：复用草系徽章那套解析器
  const GT = res.R.grassTrial;
  let judge = null;
  if (GT) {
    GT.init(); GT.setActive(true);
    try { res.R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(pcap)), null); } catch (e) {}
    judge = GT.debug();
    console.log('  ③ ★ 对战帧判据（草系徽章解析器）：候选帧 ' + judge.spawnHit +
      ' / 冒险日志帧 ' + judge.logHit + ' / 结算帧 ' + judge.settleHit);
    GT.resetRun();
  } else {
    console.log('  ③ 对战帧判据：没加载到草系模块（跳过）');
  }

  const withSkill = c2s.filter((x) => { const s = new Set(); collectSkillIds(x.buf, 0, s); return s.size > 0; });
  const withPet = c2s.filter((x) => hasPetId(x.buf, 0));
  console.log('  ④ （参考，不可当判据）客户端帧 =', c2s.length, '｜含技能 id 的 =', withSkill.length, '｜含精灵 id 的 =', withPet.length);

  // ② 对战帧：顶层 f1(bytes) → f1.f2[]（本回合的战斗单位列表）里含 3000~5999 的精灵 base id
  const pvp = [];
  s2c.forEach((p) => {
    if (p.buf.length < 130 || p.buf.length > 300) return;
    const top = fields(p.buf);
    const f1 = top.find((x) => x.f === 1 && x.wt === 2);
    if (!f1 || f1.trunc || !f1.b) return;          // ⚠ trunc 的条目没有 .b，直接读会崩
    const inner = fields(f1.b);
    const units = inner.filter((x) => x.f === 2 && x.wt === 2).map((u) => {
      const uf = fields(u.b);
      const pet = (uf.find((y) => y.f === 1 && y.wt === 0) || {}).v;
      const side = (uf.find((y) => y.f === 16 && y.wt === 0) || {}).v;
      const sw = (uf.find((y) => y.f === 23 && y.wt === 0) || {}).v;
      return { pet: pet, side: side, sw: sw };
    }).filter((u) => u.pet >= 3001 && u.pet <= 5999);
    if (units.length) pvp.push({ i: p.i, len: p.buf.length, units: units, f5: (top.find((x) => x.f === 5 && x.wt === 0) || {}).v });
  });
  const switches = pvp.filter((p) => p.units.some((u) => u.sw === 1));
  console.log('  ② ★ 对战帧（回合单位列表）= ' + pvp.length + ' 帧（带「换上场」标记的 = ' + switches.length + ' 帧 → 换精灵 ' + switches.length + ' 次）');
  pvp.slice(0, 40).forEach((p) => {
    console.log('       #' + p.i + ' len=' + p.len + '  ' +
      p.units.map((u) => u.pet + '(' + (petNameOf(u.pet) || '?') + ')' +
        '[阵' + u.side + ']' + (u.sw === 1 ? '★换上' : '')).join('  ') +
      '   场上=' + p.f5);
  });

  const battleFrames = pvp.length;
  const verdict = (res.payloads.length === 0) ? '❌ 抓包无效（一帧都解不开 —— 多半是开始抓包时游戏已经登录过了）'
    : (battleFrames > 0) ? '★ 有对战数据（' + battleFrames + ' 帧，换精灵 ' + switches.length + ' 次）'
      : (judge && (judge.spawnHit + judge.logHit + judge.settleHit) > 0)
        ? '有对战过程帧，但不像 PVP（草系徽章三件套命中 ' + judge.spawnHit + '/' + judge.logHit + '/' + judge.settleHit + '）'
        : '没有对战数据（PVP 对战帧 0 帧，草系三件套也是 0）';
  console.log('  ⇒ 结论：' + verdict);
  console.log('');
});
