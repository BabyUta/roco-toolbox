/**
 * 生成 web/data/grass-trial.js（草系徽章 · 精灵足迹的静态数据：名字 / 地区名 / 图标别名）
 *
 * 数据源（都是解包产出的 CSV，**不在仓库内**）：
 *   D:/项目/roco解密/洛克王国世界_解包/汇总/草系徽章_地区足迹统计.csv     ← 只取地区名映射
 *   D:/项目/roco解密/洛克王国世界_解包/汇总/草系徽章_试炼精灵与事件.csv   ← 事件 id → 精灵
 *   D:/项目/roco解密/洛克王国世界_解包/配置表/PETBASE_CONF.csv            ← 全量精灵名字
 *
 * ⚠ 这里**只导出全局固定数据**（精灵名 / 地区名 / 图标别名），**不导出「已遇见清单 /
 *   total」** —— 那是个人存档数据，每个人的都不一样，只在抓包抓到冒险日志帧时
 *   由服务器实时下发。抓不到就不显示，绝不拿解包基线冒充。
 *
 * 跑法（项目根目录）：
 *   node tools/audit/gen-grass-trial.js          # 写出到 web/data/
 *   node tools/audit/gen-grass-trial.js --dry    # 只打印统计，不写
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const A = require(path.join(ROOT, 'tools/audit/lib.js'));
const isPetId = A.isPetId;             // 3xxx / 5xxx（官方 CDN 有图的判据）
const DRY = process.argv.includes('--dry');

// ---------------------------------------------------------------- 读 CSV
function readCsv(p) {
  if (!fs.existsSync(p)) return null;
  const s = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  const lines = s.split(/\r?\n/).filter((x) => x.trim());
  const head = lines[0].split(',');
  return lines.slice(1).map((l) => {
    const v = l.split(',');
    const o = {};
    head.forEach((k, i) => { o[k.trim()] = v[i]; });
    return o;
  });
}

const SUMMARY = A.SUMMARY || 'D:/项目/roco解密/洛克王国世界_解包/汇总';
const statPath = path.join(SUMMARY, '草系徽章_地区足迹统计.csv');

const stat = readCsv(statPath);
if (!stat) {
  console.log('⚠ 找不到输入 CSV：');
  console.log('   ' + statPath + (stat ? '' : '  ✗'));
  console.log('   （汇总目录不在仓库内，是解包产物；可用 ROCO_UNPACK 改路径）');
  process.exit(1);
}

// ---------------------------------------------------------------- 全量名字
// ⚠ 排除占位条目：PETBASE_CONF 里有一批「随机精灵 / 测试用」的 id（10000~10022、
//   9802、9990+ 等），它们会真的出现在刷怪帧里，但显示出来毫无意义、还会被当成
//   「新精灵」误报。所以这里不输出它们 —— 运行时模块里也有同款兜底过滤。
const PLACEHOLDER_NAME = /随机精灵|测试|无敌鸭吉吉|技能鸭吉吉|技能魔力喵/;
const PB = A.hasTable('PETBASE_CONF') ? A.table('PETBASE_CONF') : [];
const petNames = {};
let skipped = 0;
PB.forEach((r) => {
  if (!r.name) return;
  if (PLACEHOLDER_NAME.test(r.name)) { skipped++; return; }
  petNames[Number(r.id)] = r.name;
});
console.log('（占位条目已排除 ' + skipped + ' 条：随机精灵 / 测试用等）');

// ---------------------------------------------------------------- 地区名映射
// ⚠ 只保留「logId → 中文名」的**固定映射**（100 索米亚草原 / 101 巨石阵 / 102 普拉塔草原，
//   来自 GRASS_TRIAL_LOG_CONF，是游戏写死的），**不导出「已遇见清单 / total」** ——
//   那些是**个人存档数据**，每个人的都不一样，绝不能在界面上当默认值展示。
//   「已遇见 + total」只从抓包的冒险日志帧里实时下发，抓不到就不显示。
const regionNames = {};
stat.forEach((s) => {
  const logId = Number(s['日志页id']);
  const name = (s['地区'] || '').trim();
  if (logId && name) regionNames[logId] = name;
});
console.log('地区名映射：' + Object.keys(regionNames).length + ' 个（不导出个人已遇见数据）');
Object.keys(regionNames).sort((a, b) => a - b).forEach((k) => {
  console.log('   logId ' + k + '  ' + regionNames[k]);
});
console.log('精灵名字表：' + Object.keys(petNames).length + ' 条');

// ---------------------------------------------------------------- 图标别名（iconIds）
// ⚠ 官方 CDN 只有 3xxx / 5xxx 有图（isPetId 判据，见 tools/audit/lib.js）。
//   但「已遇见」清单里混着 BOSS 精灵（8101~8122 等专用编号）与少量 6xxx/8xxx/9xxx
//   变体 —— 它们的 `jingling/<id>/icon.png` 全是 404，运行时 onerror 会兜底成 logo.png。
//   这些 id 往往有**同名**的 3xxx/5xxx 普通形态（如 8101 圣水守护 → 5010 圣水守护），
//   用别名 id 拼 URL 就能拿到正确的官方图标，而不是占位图。
//   这里只映射「名字完全一致」的，找不到同名合法 id 的就不映射（保持原样）。
const iconIds = {};
{
  const byName = {};
  Object.keys(petNames).forEach((k) => {
    const id = Number(k);
    if (!isPetId(id)) return;                          // 只收集有官方图的 3xxx/5xxx
    (byName[petNames[id]] = byName[petNames[id]] || []).push(id);
  });
  Object.keys(petNames).forEach((k) => {
    const id = Number(k);
    if (isPetId(id)) return;                            // 自己就有图，不用映射
    const c = byName[petNames[id]];
    if (c && c.length) iconIds[id] = c[0];             // 同名合法 id 取第一个
  });
}
console.log('图标别名：' + Object.keys(iconIds).length + ' 条（无官方图的 id → 同名 3xxx/5xxx）');

// ---------------------------------------------------------------- 形态名（petForms）
// ★ 游戏里有**大量同名不同形态**的精灵（135 个名字、374 个 id）：
//     蹦蹦种子 = 3017 海神球形态 / 3297 彩玉球形态 / 3298 短毛球形态 / 3299 象牙球形态
//     冬羽雀   = 3028 本来的样子 / 3282 春天的样子 / 3283 夏天的样子 / 3284 秋天的样子
//   它们在界面上**名字完全一样**，只靠名字玩家分不出是哪一个 —— 所以给这些 id 多带一个形态名。
//
// ⚠ 只给「同名多形态」的 id 标形态：名字唯一的精灵标上「·本来的样子」纯属噪音。
// ⚠ 还要滤掉**内部命名**（`草系徽章-首领形态` / `领地试炼用` / `BOSS 专属精灵`…）——
//   那是配置表给自己分的类，不是玩家语言（PETBASE_CONF 的 form 字段就长这样）。
const petForms = {};
{
  const formOf = {};
  PB.forEach((r) => {                                  // PB = 上面已经读好的 PETBASE_CONF
    const f = (r.form || '').trim();
    if (f) formOf[Number(r.id)] = f;
  });
  const INTERNAL_FORM = /草系徽章|试炼|首领|BOSS|专属/;
  // ⚠ 去掉「的样子 / 形态」这类**后缀**：卡片一行就 6~7 个字（手机 4.5rem 宽、10px 字），
  //   「迷你乌·极夜的样子」放不下会变成省略号，去掉尾巴就成了「迷你乌·极夜」，意思一样。
  const trimForm = (f) => f.replace(/的样子$/, '').replace(/形态$/, '').trim();
  const byNameAll = {};
  Object.keys(petNames).forEach((k) => {
    const nm = petNames[k];
    (byNameAll[nm] = byNameAll[nm] || []).push(Number(k));
  });
  let sameNameIds = 0, skippedInternal = 0, skippedEmpty = 0;
  Object.keys(petNames).forEach((k) => {
    const id = Number(k);
    if ((byNameAll[petNames[id]] || []).length < 2) return;      // 名字唯一 → 不用标
    sameNameIds++;
    const f = formOf[id] && trimForm(formOf[id]);
    if (!f) { skippedEmpty++; return; }
    if (INTERNAL_FORM.test(f)) { skippedInternal++; return; }
    petForms[id] = f;
  });
  console.log('形态名：' + Object.keys(petForms).length + ' 条（同名多形态 ' + sameNameIds +
    ' 个 id 中，' + skippedEmpty + ' 个没配形态名、' + skippedInternal + ' 个是内部命名，已略过）');
}

// ---------------------------------------------------------------- 试炼事件 id → petbase / 事件名
// ★ 「3 选 1」候选是服务器用**事件 id**（GRASS_TRIAL_EVENT_CONF 的 id）一次性下发 3 条的，
//   不是 petbase id。要显示名字、比对「已遇见」，必须先换算成 petbase。
//
// ⚠⚠ **按名字换算会挑错形态**（踩过，用户反馈「还是识别不了多形态」）。游戏里同名不同形态
//   有 135 组，按名字只能取到其中一个，而服务器「已遇见」清单里存的是**精确形态 id**：
//     旧做法（名字 → 取第一个）：100067 蹦蹦种子 → 3017、110158 迷你乌 → 3537、200005 奇丽果 → 5005
//     真实形态（下面这条链）：    100067 → 3297（彩玉球形态）、110158 → 3540（极夜的样子）、200005 → 8108
//   于是「打赢了 A 形态」与「候选是 B 形态」被混成一回事，同名另一个形态就再也不提示未遇见了。
//
// ★ 精确链路（解包表里有现成的三段，1485/1495 个事件都能走通）：
//     事件 id → GRASS_TRIAL_EVENT_CONF.param1     （= 战斗配置 id，800000504）
//            → BATTLE_CONF.npc_battle_list[0].pos1_1st[0] （= 怪物 id，810505）
//            → MONSTER_CONF.base_id               （= 精确形态 id，3537 / 3540）
//   ⚠ 首领关（类别 = 事件，200001~200022）走同一条链，得到的是 8xxx 的「草系徽章-首领形态」id
//     （200005 奇丽果 → 8108），这也是**服务器清单里用的 id**，别再用名字去猜 3xxx。
//   ⚠ 链路走不通才退回「名字 → 第一个 petbase」，且只在**同名唯一**时才可靠。
const events = {};
const eventNames = {};
{
  const evPath = path.join(SUMMARY, '草系徽章_试炼精灵与事件.csv');
  const evRows = readCsv(evPath) || [];

  const battleById = {};
  if (A.hasTable('BATTLE_CONF')) A.table('BATTLE_CONF').forEach((r) => { battleById[String(r.id)] = r; });
  const monById = {};
  if (A.hasTable('MONSTER_CONF')) A.table('MONSTER_CONF').forEach((r) => { monById[String(r.id)] = r; });
  /** 战斗配置 id → 精确形态 id（任何一环缺失都返回 0） */
  function exactBaseOf(param1) {
    const b = battleById[String(param1)];
    if (!b) return 0;
    const list = A.json(b.npc_battle_list) || [];
    const first = list[0] && list[0].pos1_1st;
    if (!first || !first.length) return 0;
    const m = monById[String(first[0])];
    return m ? (Number(m.base_id) || 0) : 0;
  }

  // 兜底用：名字 → 第一个 petbase（**只在精确链路失败时**用）
  const byNameBase = {};
  Object.keys(petNames).forEach((k) => {
    const nm = petNames[k];
    if (!byNameBase[nm]) byNameBase[nm] = Number(k);
  });

  const byNameCount = {};
  Object.keys(petNames).forEach((k) => {
    const nm = petNames[k];
    byNameCount[nm] = (byNameCount[nm] || 0) + 1;
  });

  let evExact = 0, evFallback = 0, evUn = 0, evAmb = 0;
  evRows.forEach((r) => {
    const cat = (r['类别'] || '').trim();
    if (cat !== '精灵' && cat !== '事件') return;
    const ev = Number(r['id']);
    const nm = (r['名称'] || '').trim();
    if (!ev || !nm) return;
    const param1 = Number(r['外观id/参数1']);
    let base = param1 ? exactBaseOf(param1) : 0;
    if (base && petNames[base]) {
      evExact++;
    } else {
      base = byNameBase[nm] || 0;                  // 兜底
      if (base) { evFallback++; if (byNameCount[nm] > 1) evAmb++; }
    }
    if (base && petNames[base]) events[ev] = base;
    else if (cat === '事件') { eventNames[ev] = nm; evUn++; }
  });
  console.log('试炼事件 id：' + Object.keys(events).length + ' 条映射到 petbase' +
    '（精确链路 ' + evExact + '，退回按名字 ' + evFallback + ' —— 其中同名多形态 ' + evAmb + ' 条不可靠）' +
    '；另有 ' + Object.keys(eventNames).length + ' 条非精灵事件（如 700000 魔力之源）');
  if (!Object.keys(events).length) {
    console.log('⚠⚠ 一条都没映射上 —— 多半是缺 BATTLE_CONF / MONSTER_CONF（配置表目录不对？）');
  }
}

// ---------------------------------------------------------------- 等级 → 地区（levelLog）
// ★ 「击败结算帧」只给「击败了哪只精灵」+ 一个节点序号，**没有地区字段**；
//   而服务器把这次「遇见」记到**当前章节对应的地区**（实测：本包全程第一章，
//   击败的红丝绒 / 咕咕帽 都被记进 log100 索米亚）。
//   好在「3 选 1」选项里带了节点**等级**（章节节点表的「精灵等级」），
//   而等级是**按章节分段**的（第一章 40~45 / 第二章 46~55 / 第三章 56~65），
//   所以「本节点等级 → 章节 → 地区」可以唯一确定归属。
//   ⚠ 等级在各难度（默认 / 进阶1 / 进阶2）下**一致**，所以这张表与难度无关。
const levelLog = {};
{
  const nodePath = path.join(SUMMARY, '草系徽章_章节节点.csv');
  const nodeRows = readCsv(nodePath) || [];
  const nameToLog = {};
  Object.keys(regionNames).forEach((k) => { nameToLog[regionNames[k]] = Number(k); });
  nodeRows.forEach((r) => {
    const lv = Number(r['精灵等级']);
    const logId = nameToLog[(r['地区名'] || '').trim()];
    if (lv && logId) levelLog[lv] = logId;
  });
  console.log('等级→地区：' + Object.keys(levelLog).length + ' 条（章节节点表）');
  const byLog = {};
  Object.keys(levelLog).forEach((lv) => { (byLog[levelLog[lv]] = byLog[levelLog[lv]] || []).push(Number(lv)); });
  Object.keys(byLog).sort().forEach((k) => {
    const a = byLog[k].sort((x, y) => x - y);
    console.log('   logId ' + k + '  Lv' + a[0] + '~Lv' + a[a.length - 1]);
  });
}

// ---------------------------------------------------------------- 写出
function fmtPairs(obj) {
  return Object.keys(obj).sort((a, b) => Number(a) - Number(b))
    .map((k) => JSON.stringify(Number(k)) + ':' + JSON.stringify(obj[k])).join(',');
}

const src = [
  '/**',
  ' * 草系徽章 · 精灵足迹（静态数据：名字 / 地区名 / 图标别名）',
  ' *',
  ' * 由 tools/audit/gen-grass-trial.js **自动生成** —— 别手改，重跑脚本即可。',
  ' * 来源：解包配置表（PETBASE_CONF 名字 / 地区足迹统计里的地区名）。',
  ' *',
  ' * ⚠ 这里**只有全局固定数据**，没有「已遇见清单 / 总数」—— 那是个人存档数据，',
  ' *   每个人的都不一样，只在抓包抓到冒险日志帧时由服务器实时下发，抓不到就不显示。',
  ' *',
  ' * 结构：',
  ' *   R.GRASS_TRIAL.regionNames -> { logId: 中文地区名 }（100/101/102，游戏固定配置）',
  ' *   R.GRASS_TRIAL.petNames   -> { base_id: 名字 }（全量，用于显示刷出来的精灵）',
  ' *   R.GRASS_TRIAL.petForms   -> { base_id: 形态名 }（**只收同名多形态**的；名字一样时靠它区分）',
  ' *   R.GRASS_TRIAL.iconIds    -> { 无官方图的 id: 同名 3xxx/5xxx id }（图标别名，避免 logo.png）',
  ' *   R.GRASS_TRIAL.events     -> { 事件 id: 精确形态 id }（「3 选 1」候选用事件 id 下发，需换算）',
  ' *   R.GRASS_TRIAL.eventNames -> { 事件 id: 名称 }（非精灵事件，如 700000 魔力之源）',
  ' *   R.GRASS_TRIAL.levelLog   -> { 节点等级: logId }（击败结算帧不带地区，靠等级反推章节→地区）',
  ' *',
  ' * ⚠ `events` 是**精确形态 id**（走 event → 战斗配置 → 怪物 → base_id 的链路），不是「按名字猜」。',
  ' *   同名不同形态在服务器「已遇见」清单里是**分开记**的，按名字猜会把它俩混成一个。',
  ' */',
  '(function () {',
  '  var R = (window.Roco = window.Roco || {});',
  '  R.GRASS_TRIAL = {',
  '    regionNames: {' + fmtPairs(regionNames) + '},',
  '    petNames: {' + fmtPairs(petNames) + '},',
  '    petForms: {' + fmtPairs(petForms) + '},',
  '    iconIds: {' + fmtPairs(iconIds) + '},',
  '    events: {' + fmtPairs(events) + '},',
  '    eventNames: {' + fmtPairs(eventNames) + '},',
  '    levelLog: {' + fmtPairs(levelLog) + '}',
  '  };',
  '})();',
  '',
].join('\n');

const out = path.join(ROOT, 'web', 'data', 'grass-trial.js');
if (DRY) {
  console.log('\n（--dry，未写文件）预估 ' + Buffer.byteLength(src) + ' 字节');
} else {
  fs.writeFileSync(out, src, 'utf8');
  console.log('\n已写出 ' + path.relative(ROOT, out).replace(/\\/g, '/') +
    '  (' + Buffer.byteLength(src) + ' 字节)');
}
