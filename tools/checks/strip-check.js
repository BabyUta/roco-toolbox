/**
 * 上线包（去注释）检查（strip-check）
 *
 * 上线传的是 `web-dist/`（`web/` 去掉注释后的拷贝），不是 `web/` ——
 * 因为 `web/` 的注释里写的是判据、禁令、踩过的坑，**不该让玩家 view-source 读到**。
 *
 * 本套件管五件事：
 *   A. **上线包是最新的**：现场把 web/ 去一遍注释（内存里比对），与盘上的 web-dist/
 *      **逐文件 md5 对比** —— 不一样就说明「改了 web/ 没重跑 1-生成上线包.bat」，
 *      传上去的还是旧东西（与 hotupdate-check 的「忘跑清单」是同一类问题）。
 *   B. 产出目录真的没有注释了（HTML 没有 `<!--`；JS/CSS 再压一遍无变化 = 幂等 = 干净）。
 *   C. ⚠ **行为完全没变**：`web/` 与 `web-dist/` 各解析一次真实抓包，`exportJson` 必须
 *      **逐字节一致**（只允许 `exported_at` / `stats.last_event_at` 这类时间戳不同）。
 *   D. 结构一致：文件一一对应；图片逐字节原样；`?v=` 没被动；体积变小；清单描述的就是它自己。
 *   E. 上线脚本（三只 .bat）自身：纯 ASCII / CRLF / 提到的脚本都存在，且「核对线上」默认 `--dir web-dist`。
 *
 * ⚠ **C 段才是重点**：只验「注释删干净了」不够 —— 剥注释时吃掉了正则里的字符、
 *   少打一个分号，都只会在运行期炸；C 段用「真实抓包 → exportJson 逐字节对拍」兜住它。
 *
 * ⚠⚠ **本套件不 spawn 子进程**（同进程 require strip-comments.js）：
 *   本机从 node 里 spawn node 会 `EBUSY`（见 MEMORY.md）。
 *
 * ## ⚠ 不要把整批套件跑在上线包上
 *
 * 上线包是**压缩过**的（esbuild `minifyWhitespace`，顺带把多余空白也去掉了）。
 * 有一批套件是**读源码文本**做断言的（正则抠函数块、找 `\n.gt-bar{`、数蛋组定义…），
 * 在压缩产物上**必然失败** —— 那是脚本在看源码，不是在跑应用，**不是真的坏了**。
 * 实测（2026-09-28，`ROCO_WEB=<ROOT>/web-dist bash run-all.sh`）：行为型套件全绿
 * （`bigstore` 37/0、`copyable` 30/0、`hotupdate` 34/0、`pcapimport` 的 B+C 段 38 项全过），
 * 失败的只有静态读源那十几个（`mutverify` 抠不到函数块、`grasstab`/`ux` 的 CSS 段、
 * `grassmode`、`mutfilter-check`、`autonic`、`imgcooldown-unit`、`egggroup`）。
 * 所以验收 = 本套件 + **源码上的**全量套件，别指望压缩产物上全绿。
 *
 * 跑法：node strip-check.js
 *   NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules
 *   需要 jsdom + esbuild（esbuild 缺了整段 SKIP，不计失败）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, pcap } = require('./paths');
const strip = require(path.join(ROOT, 'strip-comments.js'));

let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e !== undefined ? '  -> ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e !== undefined ? '  -> ' + e : '')); } };
const SKIP = (l) => console.log('  SKIP ' + l);

function finish() {
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
}

// 源与产出都**写死**（不跟 ROCO_WEB 走）：本套件就是「web/ ↔ web-dist/ 对不对得上」这件事；
// 如果有人用 ROCO_WEB=web-dist 跑整批套件（常见），跟着走会让源与产出变成同一个目录。
const SRC = path.resolve(ROOT, 'web');
const DIST = path.resolve(ROOT, 'web-dist');
const PCAP_SMALL = pcap('sample.pcap');
const PCAP_BIG = [ROOT + '/tools/pcap-cap/dist/capture-settle-20260928.pcap',
  ROOT + '/tools/pcap-cap/dist/capture-normal-20260928.pcap']
  .filter((p) => { try { return fs.existsSync(p); } catch (e) { return false; } })[0] || null;

const md5 = (p) => crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex');

if (!strip.isEsbuildReady()) {
  SKIP('没有 esbuild —— 去注释与幂等体检都要它（npm i esbuild 到共享 node_modules）');
  finish();
}
if (SRC === DIST) { console.log('  FAIL 源与产出目录相同，拒绝执行（会误删）'); fail++; finish(); }

const srcFiles = strip.walk(SRC).filter((r) => r !== 'version.json');
const distFiles = fs.existsSync(DIST) ? strip.walk(DIST) : [];

// ================================================================ A. 上线包是最新的
console.log('=== A. 上线包与源码同步（现场在内存里重去一遍注释，逐文件比 md5）===');
if (!distFiles.length) {
  ok(false, 'web-dist/ 还不存在 —— 先跑一次 1-生成上线包.bat（或 node strip-comments.js）');
  finish();
}
// ⚠ 用 dryRun（**不写盘**）：本机有「一次命令里批量删除超 50 个文件就拦」的安全策略，
//   而 strip-check + hotupdate-check 各自都要清一批文件，加起来就超了（实测被拦，
//   整个 run-all 都会因为这两套挂掉）。改成纯内存比对：既不做删除，也不再依赖临时目录。
const fresh = strip.stripProject({ src: SRC, out: DIST, dryRun: true });
const freshMd5 = {};
fresh.details.forEach((d) => { freshMd5[d.r] = crypto.createHash('md5').update(d.out).digest('hex'); });
const diff = [];
srcFiles.forEach((r) => {
  const b = path.join(DIST, r.split('/').join(path.sep));
  if (!fs.existsSync(b)) { diff.push(r + '（产出里没有）'); return; }
  if (freshMd5[r] !== md5(b)) diff.push(r);
});
ok(diff.length === 0, '每个文件都与「现场去注释」的结果一致',
  diff.length ? diff.slice(0, 5).join('、') + (diff.length > 5 ? ' 等 ' + diff.length + ' 个' : '') : srcFiles.length + ' 个文件全对');
if (diff.length) {
  console.log('        → 上线包过期了：重跑 1-生成上线包.bat（改了 web/ 之后必须重跑，否则传上去还是旧的）');
}
const staleExtra = distFiles.filter((r) => r !== 'version.json' && srcFiles.indexOf(r) < 0);
ok(staleExtra.length === 0, '产出里没有源里已删除的残留文件', staleExtra.join('、') || '0 个');

// ================================================================ B. 注释清干净了
console.log('\n=== B. 产出目录里没有注释 ===');
const htmls = distFiles.filter((r) => /\.html?$/i.test(r));
htmls.forEach((r) => {
  const s = fs.readFileSync(path.join(DIST, r), 'utf8');
  ok(!/<!--[\s\S]*?-->/.test(s), r + ' 不含 HTML 注释');
});
// 幂等体检：再压一遍内容不变 = 已经没有注释可删
const leftover = strip.findLeftoverComments(DIST);
ok(leftover.length === 0, 'JS/CSS 再压一遍无变化（说明已经没有注释残留）', leftover.slice(0, 4).join('、') || '全部干净');
// 抽查：源码里那些「典型注释文案」不该出现在产出里
['js/grass-trial.js', 'js/result-ui.js', 'js/capture-session.js', 'js/index-ui.js', 'index.html', 'result.html']
  .forEach((r) => {
    const p = path.join(DIST, r);
    if (!fs.existsSync(p)) return;
    const s = fs.readFileSync(p, 'utf8');
    // ⚠ 只挑**注释专属**的措辞：单个 ⚠ 是界面文案（「⚠️ 抓包环境未就绪：」），拿来判断会误报
    const leaked = ['⚠⚠', '踩过', '判据', 'NOTES', '禁令', '注：', '教训'].filter((k) => s.indexOf(k) >= 0);
    ok(leaked.length === 0, r + ' 里没有漏出来的注释文案', leaked.join('、') || '干净');
  });

// ================================================================ C. 行为没变（逐字节对拍）
console.log('\n=== C. 行为完全没变（web/ 与 web-dist/ 对拍 exportJson）===');
// 顺序与两个 HTML 里的 <script> 完全一致 —— 哪个文件被剥坏了，这里就会抛
const LOAD_ORDER = (dir) => ['js/shim.js', 'js/engine.js',
  ...strip.walk(path.join(dir, 'data')).map((f) => 'data/' + f),
  'js/grass-trial.js', 'js/capture-session.js', 'js/data-patch.js'];

function parseWith(dir, pcapFile) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>',
    { url: 'http://127.0.0.1/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window;
  LOAD_ORDER(dir).forEach((f) => { w.eval(fs.readFileSync(path.join(dir, f), 'utf8')); });
  const R = w.Roco;
  if (R.grassTrial) { R.grassTrial.init(); R.grassTrial.setActive(true); }
  const b = fs.readFileSync(pcapFile);
  R.capture.parsePcapBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), function () {});
  const d = JSON.parse(R.capture.getExportJson());
  delete d.exported_at;
  if (d.stats) delete d.stats.last_event_at;
  const gs = R.grassTrial ? R.grassTrial.getState() : { regions: [], spawned: [], defeated: [] };
  return {
    json: JSON.stringify(d), keys: Object.keys(R).length,
    pets: (d.pets || []).length, boxes: (d.boxes || []).length, eggs: (d.eggs || []).length,
    hb: (d.handbooks || []).length,
    grass: gs.regions.length + '/' + gs.spawned.length + '/' + gs.defeated.length,
  };
}
function compare(pcapFile, label) {
  let a, b;
  try { a = parseWith(SRC, pcapFile); } catch (e) { ok(false, label + '：web/ 解析就失败了', e && e.message); return; }
  try { b = parseWith(DIST, pcapFile); } catch (e) { ok(false, label + '：web-dist/ 加载/解析抛异常（剥坏了）', e && e.message); return; }
  ok(b.json === a.json, label + '：exportJson 逐字节一致',
    'pets ' + b.pets + ' / 盒子 ' + b.boxes + ' / 蛋 ' + b.eggs + ' / 图鉴 ' + b.hb + ' / 草系 ' + b.grass);
  ok(b.keys === a.keys, label + '：Roco 顶层键数一致', a.keys + ' = ' + b.keys);
  ok(b.grass === a.grass, label + '：草系状态一致', b.grass);
}
if (fs.existsSync(PCAP_SMALL)) compare(PCAP_SMALL, 'sample.pcap');
else SKIP('缺 ' + PCAP_SMALL);
if (PCAP_BIG) compare(PCAP_BIG, path.basename(PCAP_BIG) + '（含草系，覆盖 grass-trial / data-patch）');
else SKIP('缺真实试炼包（tools/pcap-cap/dist/），只验了小包');

// ================================================================ D. 结构 / 二进制 / ?v= / 清单
console.log('\n=== D. 目录结构 / 二进制 / ?v= / 清单 ===');
srcFiles.filter((r) => /\.(png|jpg|jpeg|webp|gif|ico)$/i.test(r)).forEach((r) => {
  const b = path.join(DIST, r);
  ok(fs.existsSync(b) && md5(path.join(SRC, r)) === md5(b), '图片逐字节原样拷贝 ' + r);
});
// ?v= 必须原样保留（剥注释不该动版本号，否则 App 会白下一遍）
// ⚠ 有些 HTML 一个 ?v= 资源都不引（比如纯静态的 about.html 说明页）——
//   那种「两边都没有」也算通过，不能拿 `a.length > 0` 把它判红。
htmls.forEach((r) => {
  const re = /src="\.\/[^"]+\?v=(\d+)"/g;
  const a = (fs.readFileSync(path.join(SRC, r), 'utf8').match(re) || []).join(',');
  const b = (fs.readFileSync(path.join(DIST, r), 'utf8').match(re) || []).join(',');
  if (!a && !b) { SKIP(r + '：没有 ?v= 资源（静态说明页），跳过'); return; }
  ok(a === b, r + ' 的 ?v= 原样保留', String(a.split(',').length) + ' 处');
});
let tIn = 0, tOut = 0;
srcFiles.forEach((r) => { tIn += fs.statSync(path.join(SRC, r)).size; });
distFiles.forEach((r) => { if (r !== 'version.json') tOut += fs.statSync(path.join(DIST, r)).size; });
ok(tOut < tIn, '产出体积小于源码', (tIn / 1024).toFixed(0) + ' KB → ' + (tOut / 1024).toFixed(0) +
  ' KB  (-' + (((tIn - tOut) / tIn) * 100).toFixed(1) + '%)');
// 清单必须"描述的就是它自己"（否则 App 拉的清单跟实际文件对不上）
const manPath = path.join(DIST, 'version.json');
if (!fs.existsSync(manPath)) {
  ok(false, 'web-dist/version.json 不存在 —— 跑 1-生成上线包.bat 生成它');
} else {
  const man = JSON.parse(fs.readFileSync(manPath, 'utf8'));
  const listed = Object.keys(man.files || {});
  ok(listed.length === distFiles.length - 1, '清单列出的文件数 = 产出文件数 - 1（不含它自己）',
    listed.length + ' vs ' + (distFiles.length - 1));
  const bad = listed.filter((r) => {
    const p = path.join(DIST, r.split('/').join(path.sep));
    return !fs.existsSync(p) || man.files[r].md5 !== md5(p);
  });
  ok(bad.length === 0, '清单里每个 md5 都与产出一致（清单没过期）', bad.slice(0, 4).join('、') || '全对');
  const srcMan = path.join(SRC, 'version.json');
  if (fs.existsSync(srcMan)) {
    const a = JSON.parse(fs.readFileSync(srcMan, 'utf8')).version;
    ok(a !== man.version, '上线包清单指纹与源码清单**不同**（内容确实不一样）', '源码 ' + a + ' / 上线包 ' + man.version);
  }
}

// ================================================================ E. 上线脚本（.bat）自身
console.log('\n=== E. 上线链路脚本（.bat）自身 ===');
// ⚠ 为什么单独验 .bat：它们是这条链路上**唯一**靠双击跑的东西，而且内容有硬约束。
//   踩过两次：① 用脚本写文件时把中文名写坏了，变成 `2-...bat`（cmd 里一执行就是「找不到文件」，
//   而且长得像正常的省略号，肉眼极容易放过）；
//   ② .bat 里混进非 ASCII 字节 → cmd.exe 按系统 ANSI 代码页读，会把**后面几行命令带偏**。
const BATS = fs.readdirSync(ROOT).filter((n) => n.toLowerCase().endsWith('.bat')).sort();
ok(BATS.length >= 3, '上线链路的三只 .bat 都在', BATS.join('、'));
const batText = {};
BATS.forEach((n) => {
  const raw = fs.readFileSync(path.join(ROOT, n));
  const txt = raw.toString('utf8');
  batText[n] = txt;
  const nonAscii = raw.filter((c) => c > 127).length;
  ok(nonAscii === 0, n + ' 内容是纯 ASCII',
    nonAscii ? nonAscii + ' 个非 ASCII 字节（cmd 会乱码并带偏后续行）' : '0 个');
  const lf = (txt.match(/\n/g) || []).length - (txt.match(/\r\n/g) || []).length;
  ok(lf === 0, n + ' 行尾统一 CRLF', lf ? lf + ' 行是裸 LF' : '全 CRLF');
  // ⚠ 这条最有价值：名字被写坏（`2-...bat`）时它必 FAIL，而肉眼看不出来
  // ⚠ 两处假阳性要挡掉：`version.json` 会被前缀匹配成 `version.js`（用后视断言拒绝），
  //   还有「Node.js not found」这种**说明文字**（不是文件名，走忽略表）。
  const IGNORE = new Set(['Node.js']);
  const tokens = Array.from(new Set(
    txt.match(/[A-Za-z0-9_\-.\u4e00-\u9fa5]+\.(?:js|bat)(?![A-Za-z0-9])/gi) || []
  )).filter((t) => !IGNORE.has(t));
  const missing = tokens.filter((t) => !fs.existsSync(path.join(ROOT, t)));
  ok(missing.length === 0, n + ' 里提到的脚本都真实存在（防「文件名被写坏」）',
    missing.length ? '找不到：' + missing.join('、') : tokens.join('、'));
});
const buildBat = batText['1-生成上线包.bat'] || '';
const verifyBat = batText['2-核对线上.bat'] || '';
ok(/strip-comments\.js/.test(buildBat) && /gen-hot-manifest\.js web-dist/.test(buildBat) &&
  /gen-hot-manifest\.js\r?\s*$/m.test(buildBat),
  '1-生成上线包.bat 三步齐全（去注释 → web-dist 清单 → web 清单）');
// ⚠ 核对线上默认必须指到 web-dist：线上放的是去注释的上线包，拿 web/ 比会把每个文件都报成不同
ok(/--dir web-dist/.test(verifyBat), '2-核对线上.bat 默认核对 web-dist（双击就等于核对上线包）');
ok(!/"%NODE%"\s+verify-hot-site\.js\s+%\*\s*$/m.test(verifyBat),
  '2-核对线上.bat 不再把 %* 原样丢给脚本（那样默认会拿 web/ 比、全文件误报）');
ok(/if not exist "web-dist\\version\.json" goto/.test(verifyBat),
  'web-dist 没建时给出明确错误（不静默空跑出一堆「本地没有清单」）');

console.log('\n上线：把 web-dist/ 整个传上去（根目录 1-生成上线包.bat 一条命令搞定）');
console.log('核对线上：双击 2-核对线上.bat（= node verify-hot-site.js --dir web-dist）');
finish();
