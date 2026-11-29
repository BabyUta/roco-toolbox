/**
 * 草系徽章试炼「冒险日志 / 精灵足迹」探查（probe-trial-log）★ 只读
 *
 * 回答「抓包里有没有冒险日志的精灵足迹 / 遇见 / 未遇见数据」。
 *
 * 跑法（在项目根目录）：
 *   node tools/audit/probe-trial-log.js [pcap...]
 *   不带参数时扫 tools/pcap-cap/dist/*.pcap 与仓库根目录的 sample*.pcap。
 *
 * ⚠ 会话密钥只在登录握手（kind 1002）下发一次 —— 必须「先开始抓包、再登录游戏」，
 *   否则 4013 载荷一个都解不开。脚本会明确提示这一点。
 *
 * 判据（官方配置表，来自解包数据）：
 *   · GRASS_TRIAL_CONF           10000 草系徽章试炼 / 10001 ·进阶1 / 10002 ·进阶2
 *                                  chapter = [1000,1001,1002] / [2000..] / [3000..]
 *   · GRASS_TRIAL_HANDBOOK_CONF  id 1000~1017（18 条）= 冒险日志的解锁条目
 *                                  param = 2,3,4,5,6,8..20（阈值）
 *   · GRASS_TRIAL_EVENT_CONF     精灵池（1495 行）
 *   · 本地化 grass_trial_log = 冒险日志；grasstrial_text_13 =「%s家族获得了%s」
 *   · 奖牌 MEDAL_CONF 8000 = 草系奖牌（完成「·进阶2」获得）
 *
 * 本脚本只读，不写文件、不改 web/、不进热更新清单。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');
const IV = Buffer.alloc(16, 0);

// ============================================================ 基础工具
function readVarint(b, i) {
  let v = 0, sh = 0, n = 0;
  while (i < b.length) {
    const c = b[i++];
    v += (c & 0x7f) * Math.pow(2, sh); sh += 7; n++;
    if (!(c & 0x80)) return [v, i, n];
    if (n > 9) return null;
  }
  return null;
}

/**
 * 递归解析 protobuf。**宽容**：解析到不合法字节就停下，返回已解析的部分。
 * 载荷尾部常有 3~92 字节的校验/填充，严格模式会整条判失败。
 * 返回 { fields, end }；end = 停下的偏移。
 */
function parseMessage(b) {
  const fields = [];
  let i = 0;
  while (i < b.length) {
    const t = readVarint(b, i);
    if (!t) break;
    const tag = t[0];
    const fn = tag >> 3, wt = tag & 7;
    if (fn < 1) break;
    const after = t[1];
    if (wt === 0) {
      const r = readVarint(b, after);
      if (!r) break;
      fields.push({ fn: fn, wt: 0, v: r[0] }); i = r[1];
    } else if (wt === 1) {
      if (after + 8 > b.length) break;
      fields.push({ fn: fn, wt: 1, v: b.subarray(after, after + 8) }); i = after + 8;
    } else if (wt === 2) {
      const r = readVarint(b, after);
      if (!r) break;
      const len = r[0];
      if (r[1] + len > b.length) break;
      fields.push({ fn: fn, wt: 2, v: b.subarray(r[1], r[1] + len), len: len });
      i = r[1] + len;
    } else if (wt === 5) {
      if (after + 4 > b.length) break;
      fields.push({ fn: fn, wt: 5, v: b.subarray(after, after + 4) }); i = after + 4;
    } else {
      break;
    }
  }
  return { fields: fields, end: i };
}

/** 一段 bytes 是否「像一条 protobuf 消息」：能**完整**解析、且不是全 varint */
function asMessage(sub) {
  if (!sub || sub.length < 2) return null;
  const r = parseMessage(sub);
  if (!r.fields.length || r.end !== sub.length) return null;
  if (r.fields.every((f) => f.wt === 0)) return null;   // 全 varint 多半是别的编码
  return r.fields;
}

function isPrintableText(sub) {
  if (!sub.length) return false;
  let ok = 0;
  for (const c of sub) {
    if ((c >= 0x20 && c < 0x7f) || c === 9 || c === 10 || c === 13) ok++;
  }
  return ok / sub.length > 0.9;
}

const dec = (b) => Buffer.from(b).toString('utf8');

/** 把一棵解析树渲染成文本行；同形重复的子消息会折叠成一行摘要 */
function render(fields, indent, out, maxLines) {
  if (out.length > maxLines) return;
  const pad = '  '.repeat(indent);

  // 把「fn 相同、结构相同」的连续段折叠
  let i = 0;
  while (i < fields.length) {
    const f = fields[i];
    let j = i + 1;
    while (j < fields.length && fields[j].fn === f.fn && fields[j].wt === f.wt) j++;
    const run = j - i;

    if (run >= 3) {
      const first = f.wt === 2 ? asMessage(f.v) : null;
      if (f.wt === 0) {
        const vals = fields.slice(i, j).map((x) => x.v);
        out.push(pad + 'f' + f.fn + '  ×' + run + ' 条 = [' +
          vals.slice(0, 4).join(',') + (run > 4 ? ', … , ' + vals[run - 1] : '') + ']');
      } else if (first) {
        out.push(pad + 'f' + f.fn + '  ×' + run + ' 条（首条展开）');
        render(first, indent + 1, out, maxLines);
      } else {
        out.push(pad + 'f' + f.fn + '  ×' + run + ' 条（首条）<wt' + f.wt +
          '> ' + Buffer.from(f.v).subarray(0, 20).toString('hex'));
      }
      i = j;
      continue;
    }

    const one = (x) => {
      const p = '  '.repeat(indent);
      if (x.wt === 0) { out.push(p + 'f' + x.fn + ' = ' + x.v); return; }
      if (x.wt === 2) {
        const msg = asMessage(x.v);
        if (msg) { out.push(p + 'f' + x.fn + ' { len=' + x.len + ' }'); render(msg, indent + 1, out, maxLines); }
        else if (isPrintableText(x.v)) out.push(p + 'f' + x.fn + ' = "' + dec(x.v) + '"');
        else out.push(p + 'f' + x.fn + ' = <bytes ' + x.len + '> ' + x.v.subarray(0, 16).toString('hex'));
        return;
      }
      out.push(p + 'f' + x.fn + ' = <wt' + x.wt + '> ' + Buffer.from(x.v).toString('hex'));
    };
    if (run === 2) { one(fields[i]); one(fields[i + 1]); }
    else one(f);
    i++;
  }
}

// ============================================================ 抓包解析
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
  const aggProto = Object.getPrototypeOf(R.capture.liveAgg);
  let cur = null, emitted = [];
  const origFrame = sessProto.processFrame;
  sessProto.processFrame = function (e, h2) {
    const kind = h2.kind.map((b) => b.toString(16).padStart(2, '0')).join('');
    if (kind !== '4013') return origFrame.apply(this, arguments);
    const idx = frames.length;
    frames.push({
      dir: h2.direction,
      key: e.aesKey ? Buffer.from(e.aesKey) : null,
      body: h2.body ? Buffer.from(h2.body) : null,
      types: [],
    });
    cur = idx; emitted = [];
    const r = origFrame.apply(this, arguments);
    frames[idx].types = emitted.slice();
    return r;
  };
  const origEvent = aggProto.onEvent;
  aggProto.onEvent = function (e) {
    try { if (cur !== null) emitted.push(e && e.type); } catch (_) {}
    return origEvent.apply(this, arguments);
  };
  R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(pcapPath)), null);
  sessProto.processFrame = origFrame;
  aggProto.onEvent = origEvent;

  return frames.map((f, i) => {
    let plain = null;
    if (f.key && f.body && f.body.length % 16 === 0) {
      try {
        plain = Buffer.concat([crypto.createDecipheriv('aes-128-cbc', f.key, IV).update(f.body), Buffer.alloc(0)]);
      } catch (_) {}
    }
    return { i: i, dir: f.dir, plain: plain, types: f.types };
  });
}

// ============================================================ 官方表判据
const TRIAL_IDS = new Set([10000, 10001, 10002]);                 // GRASS_TRIAL_CONF
const LOG_ENTRY_IDS = new Set(Array.from({ length: 18 }, (_, k) => 1000 + k)); // GRASS_TRIAL_HANDBOOK_CONF

/** 扫所有 varint，看每条帧里出现了哪些「试炼特征值」 */
function scan(frames) {
  const rows = [];
  frames.forEach((f) => {
    if (!f.plain) return;
    const found = { trial: new Set(), log: new Set(), all: [] };
    for (let i = 0; i + 1 < f.plain.length; i++) {
      const fn = f.plain[i] >> 3, wt = f.plain[i] & 7;
      if (fn < 1 || fn > 200 || wt !== 0) continue;
      const r = readVarint(f.plain, i + 1);
      if (!r) continue;
      if (TRIAL_IDS.has(r[0])) found.trial.add(r[0]);
      if (LOG_ENTRY_IDS.has(r[0])) found.log.add(r[0]);
      found.all.push({ fn: fn, v: r[0] });
    }
    rows.push({ i: f.i, dir: f.dir, len: f.plain.length, trial: found.trial, log: found.log, all: found.all, types: f.types });
  });
  return rows;
}

// ============================================================ 主流程
function main() {
  const args = process.argv.slice(2);
  let pcaps = args.slice();
  if (!pcaps.length) {
    const dir = path.join(ROOT, 'tools', 'pcap-cap', 'dist');
    if (fs.existsSync(dir)) {
      fs.readdirSync(dir).filter((f) => f.endsWith('.pcap')).forEach((f) => pcaps.push(path.join(dir, f)));
    }
    fs.readdirSync(ROOT).filter((f) => f.endsWith('.pcap')).forEach((f) => pcaps.push(path.join(ROOT, f)));
  }
  if (!pcaps.length) {
    console.log('没找到 pcap 文件。用法: node tools/audit/probe-trial-log.js <file.pcap>');
    return 1;
  }

  const R = loadEngine();
  let hitAny = false;

  pcaps.forEach((p) => {
    if (!fs.existsSync(p)) { console.log('⚠ 跳过（不存在）: ' + p); return; }
    console.log('\n' + '='.repeat(72));
    console.log(path.basename(p));
    console.log('='.repeat(72));

    const frames = readFrames(R, p);
    const usable = frames.filter((f) => f.plain);
    console.log('4013 帧 ' + frames.length + '，可解密 ' + usable.length +
      (usable.length < frames.length ? '（' + (frames.length - usable.length) + ' 帧无会话密钥）' : ''));
    if (!usable.length) {
      console.log('⚠ 一个载荷都解不开 —— 多半是「开始抓包时游戏已经登录过了」。');
      console.log('  会话密钥只在登录握手（kind 1002）下发一次，请先开抓包再登录游戏。');
      return;
    }

    const rows = scan(frames);

    // ① 含试炼 id 的帧
    const withTrial = rows.filter((r) => r.trial.size);
    const withLog = rows.filter((r) => r.log.size);
    console.log('\n-- ① 含「草系徽章试炼 id（10000/10001/10002）」的帧 --');
    if (!withTrial.length) console.log('   （无）');
    withTrial.forEach((r) => {
      console.log('   #' + String(r.i).padStart(3) + ' ' + r.dir + ' 明文 ' + String(r.len).padStart(6) +
        '  试炼 ' + [...r.trial].join(',') + '  日志条目 ' + r.log.size + '/18  引擎事件 ' +
        (r.types.length ? r.types.slice(0, 2).join(',') + (r.types.length > 2 ? '×' + r.types.length : '') : '(无)'));
    });

    console.log('\n-- ② 含「冒险日志条目 id（1000~1017）」的帧（去重数 ≥ 10 才列） --');
    const strong = withLog.filter((r) => r.log.size >= 10).sort((a, b) => b.log.size - a.log.size);
    if (!strong.length) console.log('   （无）');
    strong.slice(0, 12).forEach((r) => {
      const missed = [];
      for (let k = 1000; k <= 1017; k++) if (!r.log.has(k)) missed.push(k);
      console.log('   #' + String(r.i).padStart(3) + ' ' + r.dir + ' 明文 ' + String(r.len).padStart(6) +
        '  条目 ' + r.log.size + '/18' + (missed.length ? '  缺 ' + missed.join(',') : '  ✔ 全部 18 条') +
        '  试炼 ' + [...r.trial].join(','));
    });

    // ③ 展开最像的载荷：最小的那个（字段最干净）+ 最大的那个
    const cands = strong.filter((r) => r.log.size >= 10);
    const picks = [];
    if (cands.length) {
      const byLen = cands.slice().sort((a, b) => a.len - b.len);
      picks.push(byLen[0]);
      const big = byLen[byLen.length - 1];
      if (big.i !== picks[0].i) picks.push(big);
    }

    if (!picks.length) {
      console.log('\n⚠ 没有任何载荷含试炼 / 日志条目 id。');
      console.log('  结论：这份抓包**没有**冒险日志的数据 —— 多半是抓包时没打开那个界面。');
    } else {
      hitAny = true;
      picks.forEach((best) => {
        console.log('\n-- ③ 展开载荷（#' + best.i + '，明文 ' + best.len + ' 字节）--');
        const raw = frames[best.i].plain;
        const at = raw.indexOf(Buffer.from([0x55, 0xaa, 0x00, 0x00]));
        const off = at >= 0 ? at + 4 + 2 : 26;   // 魔数 + 2 字节长度前缀
        const body = raw.subarray(off);
        const msg = parseMessage(body);
        if (!msg.fields.length) {
          console.log('   ⚠ 头部之后解析失败（可能是分片载荷）');
        } else {
          console.log('   （帧头 26 字节 + 载荷 ' + body.length + ' 字节；解析到 ' + msg.end +
            (msg.end < body.length ? '，尾部残留 ' + (body.length - msg.end) + ' 字节' : '') + '）');
          const out = [];
          render(msg.fields, 0, out, 160);
          out.forEach((l) => console.log('   ' + l));
          if (out.length >= 160) console.log('   …（已截断）');
        }
      });
    }
  });

  console.log('\n（本脚本只读，未改动任何文件）');
  return hitAny ? 0 : 2;
}

process.exit(main());
