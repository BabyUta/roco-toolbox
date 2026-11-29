/**
 * 草系徽章「3 选 1 候选帧」探查（probe-trial-spawn）★ 只读
 *
 * 回答：抓包里进关卡时下发的「3 个精灵选项」长什么样，以及另外三套
 *       「看着像候选」的结构分别是什么（都踩过坑，列在这里当反例）。
 * 供 `web/js/grass-trial.js` 的 `tryParseSpawn` 判据核对。
 *
 * 实测（2026-09-28，用户「大世界」「试炼地图中」两份包 + 配置表交叉验证）：
 *
 * 【★ 正解：进关卡时的「3 选 1」选项】（载荷约 150 字节）
 *   f1 { f1 = 0 }
 *   f2 {
 *     f1 { f1 = 1, f2 = <事件 id>, f3 = …, f6 = <技能 id ×5>, f7 = <等级> }   ← 选项 1
 *     f1 { f1 = 2, f2 = <事件 id>, … }                                        ← 选项 2
 *     f1 { f1 = 3, f2 = <事件 id>, … }                                        ← 选项 3
 *   }
 *   → 判据：顶层 f2（bytes）里是一串 f1（bytes）条目，条目的 **f2 = 事件 id**
 *     （GRASS_TRIAL_EVENT_CONF 的 id），再走 R.GRASS_TRIAL.events 换成 petbase id。
 *   实测：第一关 110114/100155/100037（嘟嘟煲/画精灵/小灵菇）、
 *         第三关 110001/110082/110041（草头鸭/小绒茧/神圣狮鹫）。
 *
 * 【反例 1：大世界野外精灵】`f1.f11.f14.f2`（约 118~134 字节）
 *   实测「试炼地图中」包 **0 帧**、「大世界」包 212 帧 / 77 只。
 *   曾把它当候选 → 试炼里一个候选都显示不出来（用户报的「直接不显示了」）。
 *
 * 【反例 2：选项详情帧】`f1.f390.f2`（134 字节）
 *   玩家在选项上**点开查看 / 切换**时才逐只下发（f4 条目 = 那一只），
 *   不是「进关卡时一次性下发的 3 个选项」。
 *
 * 【反例 3：进战斗的「携带 + 已选」】`f1.f2.f1 == f1.f2.f18 == 顶层 f5`（118~326 字节）
 *   进入战斗那一刻才下发；曾误当候选 → 表现为「进战斗才刷新出携带+已选」。
 *
 * 【同一组选项有**两个位置**，都要收】（实测）：
 *   · **进关卡**：顶层 `f2` 是 bytes  ->  3 个候选在 `f2` 的 `f1[]` 里（条目 f4=1）
 *   · **点刷新**：顶层 `f2` 变成 varint（代数）+ 顶层 **`f3`** 是 bytes -> 列表在 `f3` 里
 *     （条目 f4=2/3/4… 表示刷到第几代）
 *   → 只认 f2 会漏掉**全部刷新帧**，表现就是「点刷新页面没反应」。
 *
 * 【判据还要带两道结构校验】（否则会被几类同构帧误命中）：
 *   ① 槽位 f1 必须严格 = 1,2,3…（连续）；
 *   ② 等级 f7 必须是合理值（几十级），不是巨大整数。
 *   实测靠这两条能干净排除：登录快照 / 上千条的大列表 / 配置表回包（它们都有 f2 → f1 结构）。
 *
 * 【打完一场后还有一个「结算帧」】（进关卡 / 刷新的选项之外）：
 *   顶层 `f3` = 本场精灵 petbase，`f9 × 19` = 奖励条目，`f19 × 10` = 奖励标记。
 *   服务器**不立刻**重推冒险日志，所以运行时靠它把「已击败」本地记下来（地区按选项里的
 *   节点等级反推，见 data 的 levelLog）。
 *
 * 【选项里也会出现「非精灵事件」】：如 700000 = 魔力之源（补给点，事件类型 5）。
 *   它没有 petbase，显示成一条「事件」卡；**不参与「已遇见」统计**。
 *
 * 跑法（在项目根目录）：
 *   node tools/audit/probe-trial-spawn.js [pcap ...]
 *   不带参数时扫 tools/pcap-cap/dist/*.pcap。
 *
 * 本脚本只读，不写文件、不改 web/、不进热更新清单。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');
const IV = Buffer.alloc(16, 0);

// ------------------------------------------------------------ protobuf（宽容）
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

// ------------------------------------------------------------ 引擎 / 数据
function loadEngine() {
  const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  const w = d.window;
  w.console.log = () => {}; w.console.warn = () => {};
  w.eval(fs.readFileSync(path.join(ROOT, 'web/js/shim.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(ROOT, 'web/js/engine.js'), 'utf8'));
  w.eval(fs.readFileSync(path.join(ROOT, 'web/data/grass-trial.js'), 'utf8'));
  return w.Roco;
}

// ⚠ hook 不还原：实测「parsePcapBuffer 返回后立刻还原 hook」会漏掉一部分后到的帧，
//   导致统计比真实流程少（曾因此误判「某结构 0 帧」）。
// ⚠⚠ 解密必须 setAutoPadding(false)：游戏用全零 IV + **不填充**（数据本身按 16 字节对齐），
//   若用 node 默认的自动去 padding，末尾会被切掉 1~16 字节 → 帧的 length 前缀「越界」→
//   整个 f2 被 parse 丢弃（曾因此漏掉第二关的候选帧、并误判「某结构 0 帧」）。
function readFrames(R, pcapPath) {
  const frames = [];
  R.capture.initLiveParser();
  const sp = Object.getPrototypeOf(R.capture.liveSession);
  const orig = sp.processFrame;
  sp.processFrame = function (e, h2) {
    try {
      if (h2 && h2.kind && h2.kind.length === 2 && h2.kind[0] === 0x40 && h2.kind[1] === 0x13 &&
          h2.direction === 's2c' && e && e.aesKey && h2.body && h2.body.length % 16 === 0) {
        const dec = crypto.createDecipheriv('aes-128-cbc', Buffer.from(e.aesKey), IV);
        dec.setAutoPadding(false);
        frames.push(Buffer.concat([dec.update(Buffer.from(h2.body)), dec.final()]));
      }
    } catch (_) {}
    return orig.apply(this, arguments);
  };
  R.capture.parsePcapBuffer(new Uint8Array(fs.readFileSync(pcapPath)), null);
  return frames;
}
function payloadOf(plain) {
  const at = plain.indexOf(Buffer.from([0x55, 0xaa, 0x00, 0x00]));
  return plain.subarray(at >= 0 ? at + 6 : 26);
}

// ------------------------------------------------------------ 主流程
function main() {
  const args = process.argv.slice(2);
  let pcaps = args.slice();
  if (!pcaps.length) {
    const dir = path.join(ROOT, 'tools', 'pcap-cap', 'dist');
    if (fs.existsSync(dir)) fs.readdirSync(dir).filter((f) => f.endsWith('.pcap')).forEach((f) => pcaps.push(path.join(dir, f)));
  }
  if (!pcaps.length) { console.log('用法: node tools/audit/probe-trial-spawn.js <file.pcap>'); return 1; }

  pcaps.forEach((p) => {
    if (!fs.existsSync(p)) { console.log('⚠ 跳过（不存在）: ' + p); return; }
    // ⚠ 每份包都重新 loadEngine：hook 是叠加的（不还原），复用实例会重复计数
    const R = loadEngine();
    const EV = R.GRASS_TRIAL.events || {};
  const EVN = R.GRASS_TRIAL.eventNames || {};
    const PN = R.GRASS_TRIAL.petNames || {};
    console.log('\n' + '='.repeat(72));
    console.log(path.basename(p));
    console.log('='.repeat(72));
    const plains = readFrames(R, p);
    console.log('可解密 s2c 帧 ' + plains.length);
    if (!plains.length) { console.log('⚠ 无载荷可解密 —— 多半是抓包时游戏已登录（会话密钥只在登录发一次）。'); return; }

    const choices = [];    // ★ 进关卡的 3 选 1 选项
    const settles = [];    // ★ 击败结算（打完一场）
    const worldPets = [];  // f11.f14 大世界野外精灵
    const details = [];    // f390 选项详情
    const battle = [];     // 进战斗的携带+已选

    plains.forEach((plain, i) => {
      const body = payloadOf(plain);
      if (body.length > 3000) return;
      const F = parse(body);

      // ★ 选项列表：进关卡在顶层 f2(bytes)、刷新在顶层 f3(bytes)
      const f2msgs = M(F, 2);
      const f3msgs = M(F, 3);
      let listMsg = null;
      if (f2msgs.length === 1) listMsg = f2msgs[0];
      else if (V(F, 2).length && f3msgs.length === 1) listMsg = f3msgs[0];
      if (listMsg) {
        const f2 = parse(listMsg);
        const opts = M(f2, 1);
        if (opts.length && opts.length <= 8) {
          let bad = false;
          const items = [];
          opts.forEach((ob, idx) => {
            const o = parse(ob);
            if (V(o, 1)[0] !== idx + 1) { bad = true; return; }      // ① 槽位连续
            const lv = V(o, 7)[0];
            if (!(lv > 0 && lv < 200)) { bad = true; return; }       // ② 等级合理
            const ev = V(o, 2)[0];
            if (ev == null) return;
            const id = EV[ev];
            const gen = V(o, 4)[0];
            if (id && PN[id] != null) items.push('槽' + (idx + 1) + ':' + ev + ' ' + PN[id] + '(Lv' + lv + ' gen' + gen + ')');
            else if (EVN[ev]) items.push('槽' + (idx + 1) + ':' + ev + ' [事件]' + EVN[ev]);   // 非精灵选项
          });
          if (!bad && items.length) choices.push({ i: i, len: body.length, items: items });
        }
      }

      // ★ 挑战结算帧：顶层 f3 = 本场精灵 petbase；f9×19 = 奖励；f19×10 = 奖励标记
      const sPet = V(F, 3)[0];
      if (sPet && PN[sPet] != null && /^(3|5)\d{3}$/.test(String(sPet)) && sPet > 3000 &&
          M(F, 9).length >= 10 && V(F, 19).length === 10 &&
          M(F, 4).length === 1 && M(F, 8).length === 1) {
        const look = V(parse(M(F, 1)[0]), 7)[0];
        settles.push({ i: i, len: body.length, pet: sPet, look: look });
      }

      const f1msgs = M(F, 1);
      if (!f1msgs.length) return;
      const inner = parse(f1msgs[0]);

      // 反例 1：大世界野外精灵 f1.f11.f14.f2
      M(inner, 11).forEach((sb) => {
        const f11 = parse(sb);
        M(f11, 14).forEach((b) => { const s = parse(b); const v = V(s, 2)[0]; if (v) worldPets.push(v); });
      });
      // 反例 2：选项详情 f1.f390.f2 的 f4 条目
      M(inner, 390).forEach((sb) => {
        const f390 = parse(sb);
        const f2m = M(f390, 2);
        if (!f2m.length) return;
        const f2 = parse(f2m[0]);
        const pets = [];
        M(f2, 4).forEach((b) => { const s = parse(b); const v = V(s, 4)[0]; if (v) pets.push(v + (PN[v] ? ' ' + PN[v] : '')); });
        if (pets.length) details.push({ i: i, len: body.length, look: V(f2, 6)[0], pets: pets });
      });
      // 反例 3：进战斗的携带+已选（f1.f2.f1 == f1.f2.f18 == 顶层 f5）
      const f5 = V(F, 5);
      if (f5.length === 1) {
        const f2m = M(inner, 2);
        if (f2m.length === 1) {
          const f2in = parse(f2m[0]);
          const a = V(f2in, 1)[0];
          if (a && a === V(f2in, 18)[0] && a === f5[0] && /^(3|5)\d{3}$/.test(String(a)) && a > 3000) {
            battle.push({ i: i, len: body.length, pet: a + (PN[a] ? ' ' + PN[a] : '') });
          }
        }
      }
    });

    console.log('\n【★ 进关卡的「3 选 1」选项】顶层 f2 → f1 条目 → 条目 f2 = 事件 id → events 换算');
    if (!choices.length) console.log('   （无）');
    choices.forEach((c) => console.log('   #' + c.i + ' 载荷' + c.len + '  →  ' + c.items.join('   |   ')));

    console.log('\n【★ 击败结算】顶层 f3 = 本场精灵（f9×19 奖励 / f19×10 标记）→ 本地记「已遇见」');
    if (!settles.length) console.log('   （无）');
    settles.forEach((c) => console.log('   #' + c.i + ' 载荷' + c.len + '  →  ' +
      c.pet + ' ' + PN[c.pet] + '（外观 ' + c.look + '）'));

    console.log('\n【反例 1：大世界野外精灵】f1.f11.f14.f2 —— 不是候选，别抓');
    if (!worldPets.length) console.log('   （无）');
    else {
      const uniq = [...new Set(worldPets)];
      console.log('   共 ' + worldPets.length + ' 帧 / 去重 ' + uniq.length + ' 只：' + uniq.slice(0, 25).join(',') + (uniq.length > 25 ? ' …' : ''));
    }

    console.log('\n【反例 2：选项详情帧】f1.f390.f2 的 f4 条目 —— 点开查看某只时才发，不是「进关卡的 3 个」');
    if (!details.length) console.log('   （无）');
    details.forEach((c) => console.log('   #' + c.i + ' 载荷' + c.len + ' 外观' + c.look + '  [' + c.pets.join(', ') + ']'));

    console.log('\n【反例 3：进战斗的「携带 + 已选」】f1.f2.f1 == f18 == 顶层 f5');
    if (!battle.length) console.log('   （无）');
    battle.forEach((c) => console.log('   #' + c.i + ' 载荷' + c.len + '  ' + c.pet));
  });

  console.log('\n（本脚本只读，未改动任何文件）');
  return 0;
}

process.exit(main());
