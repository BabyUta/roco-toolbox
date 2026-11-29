/**
 * pcap-doctor.js —— 「抓包体检」：抓完之后到底多了什么？
 *
 * 【什么时候用】
 *   想在游戏里验证「某个界面的数据服务器到底发不发」——
 *   比如「草系徽章试炼 → 冒险日志」里的精灵足迹。
 *   抓完包直接跑这个脚本，它会告诉你：**这次抓包里出现了哪些以前没见过的东西**。
 *
 * 跑法：
 *   node tools/audit/pcap-doctor.js                     只体检仓库自带的三份样本
 *   node tools/audit/pcap-doctor.js D:/捕获.pcap         体检指定文件（也支持多个）
 *   node tools/audit/pcap-doctor.js --baseline          只打印基线（仓库样本）的特征
 *
 * 【⚠ 抓包前提：必须先开始抓包、再登录游戏】
 *   AES 会话密钥只在**登录握手**（kind 1002，s2c）下发一次。
 *   中途才开始抓 → 没有任何 4013 载荷解得开 → 这份抓包等于白抓。
 *   正确顺序：开 cap-bridge → 开始抓包 → **启动/登录游戏** → 进游戏 →
 *             打开「草系徽章试炼 → 冒险日志」翻一翻 → 停止抓包。
 *
 * 【它检查四层】
 *   ① 传输层消息 kind —— **包括引擎压根不处理的 kind**（引擎只认 4013 / 1002）
 *   ② 引擎解出来的事件类型（player.profile / pet.snapshot / …）
 *   ③ 解密后的载荷普查 —— AES-128-CBC + 全零 IV，密钥取自 1002 帧（见 README 15.x）
 *   ④ **物种 id 探针** —— 在载荷里找 `0x78 <varint ∈ 3000..5999>`
 *      （引擎字段表里 `15 = base_conf_id`，protobuf 标签就是 0x78）。
 *      宠物快照命中 40~70；**如果冒险日志真到了，它是一份 657 只的清单 → 命中数会明显高一大截**。
 *
 * ⚠ 本脚本**只读**：不写任何文件，不改 web/。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');
const A = require('./lib');

const IV = Buffer.alloc(16, 0);

// ============================================================ 引擎侧：收集帧
/** 起一个干净的引擎实例，跑一遍 pcap，返回 { kinds, events, frames } */
function scan(pcapPath) {
  const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = d.window; w.console.log = () => {}; w.console.warn = () => {};
  w.eval(fs.readFileSync(path.join(A.WEB, 'js/shim.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(A.WEB, 'js/engine.js'), 'utf8'));
  const R = w.Roco;
  R.capture.initLiveParser();

  const kinds = new Map();     // "4013 s2c" -> 次数（**含引擎忽略的 kind**）
  const events = new Map();    // 事件类型 -> 次数
  const frames = [];           // 可解密的 4013 载荷

  const sessProto = Object.getPrototypeOf(R.capture.liveSession);
  const origFrame = sessProto.processFrame;
  sessProto.processFrame = function (e, h2) {
    let kind = '';
    try { kind = h2.kind.map((b) => b.toString(16).padStart(2, '0')).join(''); } catch (_) {}
    if (kind) { const k = kind + ' ' + h2.direction; kinds.set(k, (kinds.get(k) || 0) + 1); }
    if (kind === '4013' && e.aesKey && h2.body && h2.body.length % 16 === 0) {
      frames.push({ dir: h2.direction, key: Buffer.from(e.aesKey), body: Buffer.from(h2.body) });
    }
    return origFrame.apply(this, arguments);
  };
  const aggProto = Object.getPrototypeOf(R.capture.liveAgg);
  const origEvent = aggProto.onEvent;
  aggProto.onEvent = function (e) {
    try {
      const t = (e && e.type != null) ? String(e.type) : '(无 type)';
      events.set(t, (events.get(t) || 0) + 1);
    } catch (_) {}
    return origEvent.apply(this, arguments);
  };

  let err = '';
  try { R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(pcapPath)), null); }
  catch (e) { err = e.message; }

  sessProto.processFrame = origFrame;
  aggProto.onEvent = origEvent;
  return { kinds, events, frames, err };
}

// ============================================================ 载荷分析
function readVarint(b, i) {
  let v = 0, s = 0, n = 0;
  while (i < b.length) {
    const c = b[i++];
    v += (c & 0x7f) * Math.pow(2, s); s += 7; n++;
    if (!(c & 0x80)) return [v, i, n];
    if (n > 5) return null;
  }
  return null;
}

/** 在明文里数 `0x78 <varint>`（= 字段 15 base_conf_id）且值落在精灵 id 段 */
function speciesProbe(buf) {
  let hits = 0; const uniq = new Set();
  for (let i = 0; i + 2 < buf.length; i++) {
    if (buf[i] !== 0x78) continue;
    const r = readVarint(buf, i + 1);
    if (!r) continue;
    const v = r[0];
    if (v >= 3000 && v <= 5999) { hits++; uniq.add(v); }
  }
  return { hits: hits, uniq: uniq.size };
}

function analyze(frames) {
  const out = [];
  frames.forEach((f) => {
    let buf;
    try {
      buf = Buffer.concat([crypto.createDecipheriv('aes-128-cbc', f.key, IV).update(f.body), Buffer.alloc(0)]);
    } catch (_) { return; }
    const sp = speciesProbe(buf);
    const cn = (buf.toString('utf8').match(/[\u4e00-\u9fff]{2,}/g) || []);
    out.push({ dir: f.dir, len: buf.length, hits: sp.hits, uniq: sp.uniq, cn: cn.slice(0, 3) });
  });
  return out;
}

/** 基线指纹：只看「稳定的结构特征」，避免把账号 id / 序号算进去 */
function fingerprint(rep) {
  const bands = new Map();
  rep.forEach((r) => {
    const band = Math.floor(r.len / 4096) * 4096;   // 4KB 分档
    const k = r.dir + '|' + band + '|' + (r.hits > 200 ? 'BIG-LIST' : r.hits > 20 ? 'list' : 'flat');
    bands.set(k, (bands.get(k) || 0) + 1);
  });
  return bands;
}

// ============================================================ 打印
function printReport(title, res) {
  console.log('\n' + '='.repeat(70));
  console.log(title);
  console.log('='.repeat(70));
  if (res.err) console.log('  ⚠ 解析出错: ' + res.err);
  if (!res.frames.length) {
    console.log('  ⚠ 没有任何可解密的 4013 载荷。');
    console.log('    最常见原因：**开始抓包时游戏已经登录过了** —— 会话密钥只在登录时下发一次。');
    console.log('    请「先开始抓包，再登录游戏」重抓一次。');
  }
  console.log('\n-- ① 传输层消息 kind（含引擎忽略的）--');
  [...res.kinds.entries()].sort((a, b) => b[1] - a[1]).forEach((kv) => {
    const known = kv[0].startsWith('4013') || kv[0].startsWith('1002');
    console.log('   ' + String(kv[1]).padStart(6) + '  kind=' + kv[0] + (known ? '' : '   ← 引擎不处理'));
  });
  console.log('\n-- ② 引擎解出来的事件类型 --');
  if (!res.events.size) console.log('   （一条都没有）');
  [...res.events.entries()].sort((a, b) => b[1] - a[1]).forEach((kv) => {
    console.log('   ' + String(kv[1]).padStart(6) + '  ' + kv[0]);
  });
  const rep = analyze(res.frames);
  console.log('\n-- ③ 解密载荷普查（' + rep.length + ' 个）--');
  const zero = rep.filter((r) => r.hits === 0).length;
  console.log('   物种 id 探针命中为 0 的: ' + zero + ' / ' + rep.length);
  console.log('   命中最多的前 8 个载荷:');
  rep.slice().sort((a, b) => b.hits - a.hits).slice(0, 8).forEach((r) => {
    console.log('     ' + (r.dir === 's2c' ? 'S→C' : 'C→S') + '  len=' + String(r.len).padStart(7) +
      '  物种命中 ' + String(r.hits).padStart(5) + ' 去重 ' + String(r.uniq).padStart(4) +
      (r.cn.length ? '   中文样例: ' + r.cn.join('/') : ''));
  });
  return { rep: rep, fp: fingerprint(rep) };
}

// ============================================================ 主流程
const args = process.argv.slice(2);
const repoFiles = ['sample-20260915.pcap', 'sample-164456.pcap', 'sample.pcap']
  .map((f) => path.join(A.ROOT, f)).filter(fs.existsSync);
const mine = args.filter((a) => !a.startsWith('--'));
const targets = mine.length ? mine : repoFiles;

if (args.includes('--baseline')) {
  console.log('基线 = 仓库自带样本：' + repoFiles.map((f) => path.basename(f)).join('、'));
  repoFiles.forEach((f) => {
    const r = scan(f);
    console.log('   ' + path.basename(f) + ': kind ' + r.kinds.size + ' 种 / 事件 ' +
      r.events.size + ' 种 / 可解密载荷 ' + r.frames.length + ' 个');
  });
  process.exit(0);
}

console.log('体检目标: ' + targets.map((f) => path.basename(f)).join('、'));

// 先跑基线（仓库样本），攒出「以前见过什么」
const baseKinds = new Set(), baseEvents = new Set(), baseFp = new Set();
if (mine.length) {
  repoFiles.forEach((f) => {
    const r = scan(f);
    r.kinds.forEach((_v, k) => baseKinds.add(k));
    r.events.forEach((_v, k) => baseEvents.add(k));
    const a = analyze(r.frames);
    fingerprint(a).forEach((_v, k) => baseFp.add(k));
  });
  console.log('（已用仓库 ' + repoFiles.length + ' 份样本建立基线：kind ' + baseKinds.size +
    ' 种 / 事件 ' + baseEvents.size + ' 种 / 指纹 ' + baseFp.size + ' 种）');
}

const results = targets.map((f) => {
  const res = scan(f);
  const pr = printReport(path.basename(f), res);
  return { file: f, res: res, pr: pr };
});

// ---- 与基线对比，只报「新东西」
if (mine.length) {
  console.log('\n' + '='.repeat(70));
  console.log('★ 与基线相比「新出现」的东西');
  console.log('='.repeat(70));
  let any = false;
  results.forEach((r) => {
    const nk = [...r.res.kinds.keys()].filter((k) => !baseKinds.has(k));
    const ne = [...r.res.events.keys()].filter((k) => !baseEvents.has(k));
    const nf = [...r.pr.fp.keys()].filter((k) => !baseFp.has(k));
    if (nk.length) { any = true; console.log('  [' + path.basename(r.file) + '] 新 kind: ' + nk.join(', ')); }
    if (ne.length) { any = true; console.log('  [' + path.basename(r.file) + '] 新事件类型: ' + ne.join(', ')); }
    if (nf.length) { any = true; console.log('  [' + path.basename(r.file) + '] 新载荷指纹: ' + nf.join(', ')); }
    const big = r.pr.rep.filter((x) => x.hits > 200);
    if (big.length) {
      any = true;
      console.log('  [' + path.basename(r.file) + '] ⚠ 出现「物种 id 命中 > 200」的大列表载荷 ' + big.length + ' 个：');
      big.forEach((b) => console.log('        ' + (b.dir === 's2c' ? 'S→C' : 'C→S') + ' len=' + b.len + '  命中 ' + b.hits + ' 去重 ' + b.uniq));
    }
  });
  if (!any) {
    console.log('  没有发现新东西 —— 和登录时那批快照完全一样。');
    console.log('  若你确实在那个界面停留过，说明**服务器没为它单独下发数据**（或复用了已有快照）。');
  }
}
console.log('\n（本脚本只读，未改动任何文件）');
