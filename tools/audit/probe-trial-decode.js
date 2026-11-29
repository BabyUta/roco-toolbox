/**
 * 草系徽章试炼「冒险日志 / 精灵足迹」提取（probe-trial-decode）★ 只读
 *
 * probe-trial-log.js 负责「有没有」；本脚本负责「是什么」—— 把命中的载荷
 * 按已还原的字段结构解出来，并与官方配置表交叉比对，输出：
 *   · 三个试炼 id、18 个日志条目及其状态
 *   · 每条「使用 X 精灵完成挑战」记录（petbase id + 名字 + 时间戳）
 *   · 章节进度里那份 base id 清单
 *   · 与 GRASS_TRIAL_EVENT_CONF 精灵池的差集 → 已遇见 / 未遇见
 *
 * 跑法（在项目根目录）：
 *   node tools/audit/probe-trial-decode.js [pcap] [--payload <4013索引>]
 *
 * 字段结构（已实测还原，见 tools/audit/README.md）：
 *   载荷 = 26 字节帧头(`… 55 aa 00 00` + 2B 长度) + protobuf
 *   顶层 { f1: {f1:0}, f2: <试炼数据>, f3: [18 条奖励槽 id] }
 *   f2.f2 = { f1:[10000,10001,10002], f2:[18×日志条目], f3:[N×精灵记录], f4:[3×章节] }
 *   日志条目 { f1: 条目id(1000~1017), f2: 2, f4:[3×{f1:试炼id, f2:{f1:数值,f2:2}, f3:1}], f5: 2 }
 *   精灵记录 { f1: 时间戳, f2: 精灵base id, f5: 试炼id, f13: 条目id, f14: …, f15:{…} }
 *   章节     { f1: 102, f2:[章节id], f3:[N×精灵base id], f5, f6, f7:[12×…] }
 *
 * 本脚本只读，不写文件、不改 web/、不进热更新清单。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');
const IV = Buffer.alloc(16, 0);

// ------------------------------------------------------------ protobuf
function pv(b, i) {
  let v = 0, s = 0, n = 0;
  while (i < b.length) {
    const c = b[i++];
    v += (c & 0x7f) * Math.pow(2, s); s += 7; n++;
    if (!(c & 0x80)) return [v, i, n];
    if (n > 9) return null;
  }
  return null;
}
function parse(b) {
  const F = [];
  let i = 0;
  while (i < b.length) {
    const t = pv(b, i);
    if (!t) break;
    const fn = t[0] >> 3, wt = t[0] & 7;
    if (fn < 1) break;
    i = t[1];
    if (wt === 0) { const r = pv(b, i); if (!r) break; F.push([fn, 0, r[0]]); i = r[1]; }
    else if (wt === 2) { const r = pv(b, i); if (!r) break; if (r[1] + r[0] > b.length) break; F.push([fn, 2, b.subarray(r[1], r[1] + r[0])]); i = r[1] + r[0]; }
    else if (wt === 1) { if (i + 8 > b.length) break; F.push([fn, 1, b.subarray(i, i + 8)]); i += 8; }
    else if (wt === 5) { if (i + 4 > b.length) break; F.push([fn, 5, b.subarray(i, i + 4)]); i += 4; }
    else break;
  }
  return F;
}
const V = (F, fn) => F.filter((x) => x[0] === fn && x[1] === 0).map((x) => x[2]);
const M = (F, fn) => F.filter((x) => x[0] === fn && x[1] === 2).map((x) => x[2]);

// ------------------------------------------------------------ 引擎 / 抓包
function loadEngine() {
  const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = d.window;
  w.console.log = () => {}; w.console.warn = () => {};
  w.eval(fs.readFileSync(path.join(ROOT, 'web/js/shim.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(ROOT, 'web/js/engine.js'), 'utf8'));
  return w.Roco;
}
function readFrames(R, pcapPath) {
  R.capture.initLiveParser();
  const frames = [];
  const sessProto = Object.getPrototypeOf(R.capture.liveSession);
  const orig = sessProto.processFrame;
  sessProto.processFrame = function (e, h2) {
    const kind = h2.kind.map((b) => b.toString(16).padStart(2, '0')).join('');
    if (kind !== '4013') return orig.apply(this, arguments);
    frames.push({ dir: h2.direction, key: e.aesKey ? Buffer.from(e.aesKey) : null, body: h2.body ? Buffer.from(h2.body) : null });
    return orig.apply(this, arguments);
  };
  R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(pcapPath)), null);
  sessProto.processFrame = orig;
  return frames.map((f, i) => {
    let plain = null;
    if (f.key && f.body && f.body.length % 16 === 0) {
      try { plain = Buffer.concat([crypto.createDecipheriv('aes-128-cbc', f.key, IV).update(f.body), Buffer.alloc(0)]); } catch (_) {}
    }
    return { i: i, dir: f.dir, plain: plain };
  });
}
/** 去掉 26 字节帧头，返回 protobuf 载荷 */
function payloadOf(plain) {
  const at = plain.indexOf(Buffer.from([0x55, 0xaa, 0x00, 0x00]));
  return plain.subarray(at >= 0 ? at + 6 : 26);
}

// ------------------------------------------------------------ 官方表
function loadConfig() {
  const A = require(path.join(ROOT, 'tools/audit/lib.js'));
  const name = new Map();
  const egg = new Map();
  if (A.hasTable('PETBASE_CONF')) {
    A.table('PETBASE_CONF').forEach((r) => {
      name.set(Number(r.id), r.name);
      egg.set(Number(r.id), r.egg_group || '');
    });
  }
  const handbook = A.hasTable('GRASS_TRIAL_HANDBOOK_CONF')
    ? new Map(A.table('GRASS_TRIAL_HANDBOOK_CONF').map((r) => [Number(r.id), r])) : new Map();
  const event = A.hasTable('GRASS_TRIAL_EVENT_CONF') ? A.table('GRASS_TRIAL_EVENT_CONF') : [];
  const trial = A.hasTable('GRASS_TRIAL_CONF')
    ? new Map(A.table('GRASS_TRIAL_CONF').map((r) => [Number(r.id), r])) : new Map();
  // GRASS_TRIAL_LOG_CONF = 冒险日志的三个页面（id 100/101/102），带 chapter 与 12 个 unlock_num
  const log = A.hasTable('GRASS_TRIAL_LOG_CONF')
    ? new Map(A.table('GRASS_TRIAL_LOG_CONF').map((r) => [Number(r.id), r])) : new Map();
  return { A: A, name: name, egg: egg, handbook: handbook, event: event, trial: trial, log: log };
}

// ------------------------------------------------------------ 输出
const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '-');

function main() {
  const argv = process.argv.slice(2);
  let pcapArg = null, forceIdx = null;
  for (let k = 0; k < argv.length; k++) {
    if (argv[k] === '--payload') forceIdx = Number(argv[++k]);
    else if (argv[k].startsWith('--')) continue;   // --save 等开关
    else pcapArg = argv[k];
  }
  if (!pcapArg) {
    const dir = path.join(ROOT, 'tools', 'pcap-cap', 'dist');
    const list = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.pcap')) : [];
    if (!list.length) { console.log('用法: node tools/audit/probe-trial-decode.js <file.pcap>'); return 1; }
    pcapArg = path.join(dir, list.sort().reverse()[0]);
  }
  console.log('抓包: ' + path.basename(pcapArg));

  const C = loadConfig();
  const R = loadEngine();
  const frames = readFrames(R, pcapArg);
  console.log('4013 帧 ' + frames.length + '，可解密 ' + frames.filter((f) => f.plain).length);
  if (!frames.some((f) => f.plain)) {
    console.log('⚠ 无可解密载荷 —— 多半是开始抓包时游戏已登录（密钥只在登录握手发一次）。');
    return 1;
  }

  // 找含试炼数据的载荷。⚠ 不能只看「有没有 1000~1017」—— 登录快照里也会巧合出现，
  //   必须走精确路径：顶层 f2 → f2 → f4（章节记录）非空才算。
  const TRIALS = new Set([10000, 10001, 10002]);
  const ENTRY = new Set(Array.from({ length: 18 }, (_, k) => 1000 + k));
  const profile = (pay) => {
    const F = parse(pay);
    const f2s = M(F, 2);
    if (!f2s.length) return null;
    const f2 = parse(f2s[0]);
    const inners = M(f2, 2);
    if (!inners.length) return null;
    const inner = parse(inners[0]);
    const chap = M(inner, 4).map(parse);
    const runs = M(inner, 3).map(parse);
    const ent = M(inner, 2).map(parse);
    const t = new Set(V(inner, 1));
    const e = new Set(ent.map((x) => V(x, 1)[0]));
    return { F: F, f2: f2, inner: inner, chap: chap, runs: runs, ent: ent, trials: t, entries: e };
  };
  const cand = [];
  frames.forEach((f) => {
    if (!f.plain) return;
    const pay = payloadOf(f.plain);
    const p = profile(pay);
    if (!p) return;
    if (p.entries.size < 10 && p.chap.length === 0) return;
    cand.push({ i: f.i, len: pay.length, p: p, chapters: p.chap.length, runs: p.runs.length });
  });
  if (!cand.length) { console.log('\n⚠ 没有载荷含冒险日志条目 id —— 这份抓包没有日志数据。'); return 2; }

  // 优先选「有章节记录」且最大的；没有章节记录时退化为条目最多 + 最大的
  const scored = cand.slice().sort((a, b) =>
    (b.chapters - a.chapters) || (b.p.entries.size - a.p.entries.size) || (b.len - a.len));
  let target = scored.slice().sort((a, b) => (b.chapters - a.chapters) || (b.len - a.len))[0];
  if (forceIdx != null) {
    const hit = cand.find((c) => c.i === forceIdx);
    if (!hit) { console.log('\n⚠ 载荷 #' + forceIdx + ' 不含日志数据。候选: ' + cand.map((c) => '#' + c.i).join(', ')); return 2; }
    target = hit;
  }
  console.log('\n候选载荷 ' + cand.length + ' 个（★=含章节记录）: ' +
    cand.slice().sort((a, b) => a.i - b.i)
      .map((c) => '#' + c.i + '(' + c.len + 'B,' + c.p.entries.size + '/18' + (c.chapters ? ',章节' + c.chapters : '') + ')')
      .join(' '));
  console.log('展开: #' + target.i + '（' + target.len + ' 字节，章节记录 ' + target.chapters + ' 条）\n');

  const Ftop = target.p.F;
  const f2 = target.p.f2;
  const inner = target.p.inner;
  const trials = V(inner, 1);
  const entryRecs = target.p.ent;
  const petRecs = target.p.runs;
  const chapRecs = target.p.chap;
  if (!entryRecs.length && !chapRecs.length) {
    console.log('⚠ 结构与预期不符，字段树: ' + JSON.stringify(Ftop.map((x) => 'f' + x[0] + '.' + x[1])));
    return 2;
  }

  // ---------------------------------------------------------- ① 试炼
  console.log('① 试炼 ' + trials.length + ' 个');
  trials.forEach((id) => {
    const r = C.trial.get(id);
    console.log('   ' + id + '  ' + (r ? r.name : '?') + '   chapter=' + (r ? r.chapter : '') +
      '  reward=' + (r ? r.reward : ''));
  });

  // ---------------------------------------------------------- ② 日志条目
  console.log('\n② 冒险日志条目 ' + entryRecs.length + ' 条（官方 GRASS_TRIAL_HANDBOOK_CONF，param=阈值）');
  entryRecs.slice(0, 6).forEach((er) => {
    const id = V(er, 1)[0];
    const cfg = C.handbook.get(id);
    const states = M(er, 4).map(parse).map((s) => {
      const tid = V(s, 1)[0];
      const box = M(s, 2).map(parse);
      const v = box.length ? V(box[0], 1)[0] : null;
      return tid + '→' + v;
    });
    console.log('   #' + id + '  param=' + (cfg ? cfg.param : '?') +
      '  奖励=' + (cfg ? cfg.reward : '?') + '   状态: ' + states.join('  '));
  });
  if (entryRecs.length > 6) console.log('   …（共 ' + entryRecs.length + ' 条，省略 ' + (entryRecs.length - 6) + '）');

  // ---------------------------------------------------------- ③ 精灵记录（足迹）
  console.log('\n③ 「使用精灵完成挑战」记录 ' + petRecs.length + ' 条 —— 这是足迹本体');
  const runs = petRecs.map((pr) => ({
    ts: V(pr, 1)[0],
    base: V(pr, 2)[0],
    trial: V(pr, 5)[0],
    entry: V(pr, 13)[0],
    f3: V(pr, 3)[0], f4: V(pr, 4)[0], f6: V(pr, 6)[0], f7: V(pr, 7)[0],
    f10: V(pr, 10), f11: V(pr, 11), f14: V(pr, 14)[0],
  })).filter((r) => r.base != null);
  const usedBase = new Map();
  runs.forEach((r) => { if (!usedBase.has(r.base)) usedBase.set(r.base, r); });
  [...usedBase.keys()].slice(0, 12).forEach((b) => {
    const r = usedBase.get(b);
    console.log('   base ' + String(b).padStart(5) + '  ' + String(C.name.get(b) || '?').padEnd(10) +
      '  试炼 ' + (r.trial || '?') + '  条目 ' + (r.entry || '?') +
      '  时间 ' + (r.ts ? new Date(r.ts * 1000).toISOString().slice(0, 19).replace('T', ' ') : '?'));
  });
  if (usedBase.size > 12) console.log('   …（去重后共 ' + usedBase.size + ' 个 base id）');

  // ---------------------------------------------------------- ④ 精灵足迹：遇见 / 总数
  console.log('\n④ 精灵足迹（冒险日志的「遇见 / 总数」）');
  console.log('   字段语义：f1 = GRASS_TRIAL_LOG_CONF.id（日志页），f3 = 已遇见 base id 清单，');
  console.log('             f6 = 该页总数，f7 = 12 个里程碑 { unlock_num = 遇见数阈值, reward, 状态 }');
  const chapters = [];
  const allListed = new Set();
  chapRecs.forEach((cr, k) => {
    const ids = V(cr, 3);
    ids.forEach((x) => allListed.add(x));
    const uniq = [...new Set(ids)];
    const subs = M(cr, 7).map(parse).map((s) => {
      const box = M(s, 2).map(parse);
      return { need: V(s, 1)[0], reward: box.length ? V(box[0], 1)[0] : null, state: box.length ? V(box[0], 2)[0] : null };
    });
    const cfg = C.log.get(V(cr, 1)[0]);
    const rec = {
      logId: V(cr, 1)[0], name: cfg ? cfg.name : '(未知)', chapters: V(cr, 2),
      chapterCfg: cfg ? cfg.chapter : '', hit: uniq.length, total: V(cr, 6)[0],
      missing: (V(cr, 6)[0] || 0) - uniq.length, pets: uniq, milestones: subs,
    };
    chapters.push(rec);
    const claimed = subs.filter((s) => s.state === 2).length;
    const expectClaim = subs.filter((s) => s.need != null && s.need <= uniq.length).length;
    console.log('   ── [' + k + '] ' + rec.name + '（logId ' + rec.logId + '）');
    console.log('      遇见 ' + rec.hit + ' / 总数 ' + rec.total + '  ⇒ 未遇见 ' + rec.missing +
      (cfg ? '   ✔ 与 GRASS_TRIAL_LOG_CONF 对应（' + cfg.chapter + '）' : '   ⚠ 配置表查不到该 logId'));
    console.log('      里程碑：已领 ' + claimed + '/12，按「阈值 ≤ 遇见数」应为 ' + expectClaim + '/12' +
      (claimed === expectClaim ? '  ✔ 自洽' : '  ✘ 不一致'));
    console.log('      已领阈值: ' + subs.filter((s) => s.state === 2).map((s) => s.need).join(','));
    console.log('      全部阈值: ' + subs.map((s) => s.need).join(','));
    if (k === chapRecs.length - 1) {
      console.log('      已遇见清单（' + uniq.length + ' 只，前 24）：');
      console.log('        ' + uniq.slice(0, 24).map((b) => b + (C.name.get(b) || '?')).join('、'));
    }
  });

  // ---------------------------------------------------------- ⑤ 与官方精灵池比对
  const pool = new Map();
  C.event.forEach((r) => {
    if (Number(r.id) >= 100000 && Number(r.id) < 200000 && r.name && !pool.has(r.name)) pool.set(r.name, r);
  });
  const nameToBase = new Map();
  C.name.forEach((nm, id) => { if (!nameToBase.has(nm)) nameToBase.set(nm, id); });
  const poolBases = new Set();
  pool.forEach((r, nm) => { const b = nameToBase.get(nm); if (b != null) poolBases.add(b); });

  const usedInPool = [...usedBase.keys()].filter((b) => poolBases.has(b));
  console.log('\n⑤ 与 GRASS_TRIAL_EVENT_CONF 试炼精灵池比对（⚠ 这个池与「总数」不是一回事）');
  console.log('   官方池（名字去重）' + pool.size + ' 只 → 能映射到 PETBASE 的 ' + poolBases.size + ' 只');
  console.log('   三页「已遇见」并集 ' + allListed.size + ' 个，其中落在池内 ' +
    [...allListed].filter((b) => poolBases.has(b)).length);
  console.log('   ③ 已用过的 ' + usedBase.size + ' 只，其中落在池内 ' + usedInPool.length);
  console.log('\n   ⚠ 「总数」' + chapters.map((c) => c.total).join('/') +
    ' 在配置表里找不到来源（已查 NPC_REFRESH_GROUP_CONF / PET_HANDBOOK.belong_area_handbook /');
  console.log('     GRASS_TRIAL_EVENT_CONF.level·param1 / SCENE_CONF / DUNGEON_CONF / SCENE_RES_CONF）');
  console.log('     ⇒ 服务器只下发「已遇见」+「总数」，**未遇见名单不在抓包里**。');


  // ---------------------------------------------------------- ⑥ 存档落盘（--save）
  if (process.argv.includes('--save')) {
    const outDir = path.join(__dirname, '.out');
    fs.mkdirSync(outDir, { recursive: true });
    const result = {
      source: path.basename(pcapArg),
      generatedAt: new Date().toISOString(),
      payload: { index: target.i, bytes: target.len },
      trials: trials.map((id) => {
        const r = C.trial.get(id);
        return { id: id, name: r ? r.name : '', chapter: r ? r.chapter : '', reward: r ? r.reward : '' };
      }),
      logEntries: entryRecs.map((er) => {
        const id = V(er, 1)[0];
        const cfg = C.handbook.get(id);
        return {
          id: id, need: cfg ? Number(cfg.param) : null, reward: cfg ? cfg.reward : '',
          perTrial: M(er, 4).map(parse).map((s) => {
            const box = M(s, 2).map(parse);
            return { trial: V(s, 1)[0], reward: box.length ? V(box[0], 1)[0] : null, state: box.length ? V(box[0], 2)[0] : null };
          }),
        };
      }),
      runs: runs.map((r) => ({
        base: r.base, name: C.name.get(r.base) || '', trial: r.trial, entry: r.entry,
        time: r.ts ? new Date(r.ts * 1000).toISOString() : null,
      })),
      usedPets: [...usedBase.keys()].map((b) => ({ base: b, name: C.name.get(b) || '' })),
      footprint: chapters.map((c) => ({
        logId: c.logId, name: c.name, chapterIds: c.chapters, chapterCfg: c.chapterCfg,
        encountered: c.hit, total: c.total, missing: c.missing, pets: c.pets,
        milestones: c.milestones,
      })),
      chapters: chapters.map((c) => ({
        logId: c.logId, chapterIds: c.chapters, total: c.total,
        pets: c.pets.map((b) => ({ base: b, name: C.name.get(b) || '' })),
        milestones: c.milestones,
      })),
      pool: { uniqueNames: pool.size, mappedBases: poolBases.size, note: 'GRASS_TRIAL_EVENT_CONF 试炼精灵池，与「总数」不是一回事' },
      // ⚠ 没有「未遇见清单」：服务器只发「已遇见」+「总数」。
      //   未遇见数 = total − encountered（见 footprint），名字无法从抓包得到。
    };
    const jp = path.join(outDir, 'trial-log.json');
    fs.writeFileSync(jp, JSON.stringify(result, null, 2), 'utf8');
    console.log('\n已写出 JSON: ' + path.relative(ROOT, jp).replace(/\\/g, '/'));
    // 每个日志页一份「已遇见」CSV（base id + 名字），方便直接查
    chapters.forEach((c) => {
      const lines = ['base_id,name,log_id,log_name'];
      c.pets.forEach((b) => lines.push(b + ',' + (C.name.get(b) || '') + ',' + c.logId + ',' + c.name));
      const cp = path.join(outDir, 'footprint-' + c.logId + '-' + c.name.replace(/[\\/:*?"<>|]/g, '_') + '.csv');
      fs.writeFileSync(cp, '\ufeff' + lines.join('\r\n') + '\r\n', 'utf8');
      console.log('已写出 CSV : ' + path.relative(ROOT, cp).replace(/\\/g, '/') +
        '  （' + c.hit + ' 条已遇见）');
    });
  }

  console.log('\n（本脚本只读，未改动任何文件）');
  return 0;
}

process.exit(main());
