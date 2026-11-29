/**
 * 导入 PCAP 端到端 检查（pcapimport-check）
 *
 * 管什么（这一套是「用户真的点了导入」的那条链路，之前**没有任何套件覆盖**）：
 *   A. 静态守卫：函数从 index-ui.js 搬进 capture-session.js 后，调用点必须改成 CS.xxx
 *   B. 导入链路：`index.html` → `Roco.importPcapArrayBuffer()` → 解析 → 落存储
 *      · 不许抛未捕获异常（曾漏掉 IndexedDB 兜底函数名 → ReferenceError → 整条中断）
 *      · 引擎解析出精灵（不是 0）
 *      · 导出必须真的落到 localStorage **或** IndexedDB（跨页只能靠存储）
 *      · localStorage 塞不下时：必须落 IndexedDB，且清掉残留旧键（别让结果页读到旧数据）
 *   C. 草系徽章：**导入 pcap 这条建会话的路径**也要 hook 上引擎
 *      （引擎只在 initLiveParser 里建 liveSession，而 parsePcapBuffer 自己 new 一个，
 *        不补 hook 的话导入的包里草系徽章永远解析不出来 —— 页面全空）
 *
 * 跑法：node pcapimport-check.js
 *   NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules
 *   依赖 jsdom + fake-indexeddb（都在上面那个共享 node_modules 里；fake-indexeddb 缺了会 SKIP B/C）
 *
 * ⚠ 坑：
 *   ① 同一进程里只能有一个「做过 pcap 解析」的 JSDOM，第二个实例连外部脚本都加载不了
 *      → 结果页那半（localStorage 空 + IndexedDB 恢复）单独成套件 bigstore-check.js。
 *   ② 配额不足没法「设置」，只能在 beforeParse 里包一层 localStorage.setItem，
 *      超过阈值就抛 QuotaExceededError —— 与真实 5MB 配额抛的是同一类错误。
 *   ③ index.html 上有几处 fetch（伴生服务探测），jsdom 的 window 没有 fetch，
 *      必然报 jsdomError；只放行这一种。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB, pcap } = require('./paths');

let fakeIdb = null;
try { fakeIdb = require('fake-indexeddb'); } catch (e) { fakeIdb = null; }

let pass = 0, fail = 0;
const errs = [];
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e !== undefined ? '  -> ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e !== undefined ? '  -> ' + e : '')); } };
const SKIP = (l) => console.log('  SKIP ' + l);

// 真实试炼包（开发目录，不入库）—— 有就顺带验「候选 / 结算 / 日志」三类帧
const TRIAL = [
  ROOT + '/tools/pcap-cap/dist/capture-settle-20260928.pcap',
  ROOT + '/tools/pcap-cap/dist/capture-trial-20260928.pcap',
].filter((p) => { try { return fs.existsSync(p); } catch (e) { return false; } })[0] || null;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

// ================================================================ A. 静态
console.log('=== A. 静态守卫 ===');
const idx = fs.readFileSync(path.join(WEB, 'js/index-ui.js'), 'utf8');
const res = fs.readFileSync(path.join(WEB, 'js/result-ui.js'), 'utf8');
const cs = fs.readFileSync(path.join(WEB, 'js/capture-session.js'), 'utf8');
const gt = fs.readFileSync(path.join(WEB, 'js/grass-trial.js'), 'utf8');

// A1 从 capture-session 搬走的函数，不允许在别的文件里**裸调用**（必须是 CS.xxx）
const csPrivate = (cs.match(/^\s{2}function ([A-Za-z_$][\w$]*)\s*\(/gm) || [])
  .map((s) => s.trim().replace(/^function\s+/, '').replace(/\s*\($/, ''));
ok(csPrivate.length >= 3, 'capture-session.js 里有内部函数', csPrivate.join('、'));
const bare = [];
[['index-ui.js', idx], ['result-ui.js', res]].forEach(([name, src]) => {
  csPrivate.forEach((fn) => {
    const re = new RegExp('(?:^|[^.\\w$])' + fn + '\\s*\\(');
    if (re.test(src)) bare.push(name + ':' + fn);
  });
});
ok(bare.length === 0, '没有对 capture-session 内部函数的裸引用（曾有 → 抛 ReferenceError 中断导入）', bare.join('、') || '0 处');
ok(idx.indexOf('fallbackSaveToBigStore') < 0,
  'index-ui.js 不再直接引用 IndexedDB 兜底函数（已搬进 capture-session）');

// A2 capture-session 对外函数都挂到了 CS.*
['bestExportJson', 'persistExport', 'saveExportToRunDir', 'attachStream', 'stopAndSave',
  'isActive', 'setActive', 'syncFromService', 'countsOf'].forEach((fn) => {
    ok(cs.indexOf('CS.' + fn + ' =') >= 0, 'capture-session 导出 ' + fn);
  });

// A3 导入路径必须走共用持久化，并且**等写完再跳页**
ok(/persistExportToStorage\(expStr\)/.test(idx),
  '导入路径把导出交给 persistExportToStorage（localStorage + IndexedDB 兜底）');
ok(/Promise\.resolve\(stored\)\.then\(/.test(idx) && /setTimeout\(goToResult, 600\)/.test(idx),
  '跳结果页排在存储写入之后（超大导出走 IndexedDB 是异步的，早跳会读到空）');
ok(idx.indexOf('S.setExport("EXPORT_JSON", expStr)') < 0,
  '导入路径不再自己写一遍 EXPORT_JSON（两份实现会走偏）');

// A4 草系：parsePcapBuffer 也要 hook
ok(/cap\.parsePcapBuffer\s*=\s*function/.test(gt),
  'grass-trial.js 包住了 parsePcapBuffer（导入 pcap 那条建会话的路径）');
ok(/__gtOrigInit/.test(gt),
  'grass-trial.js 在 liveSession 为空时先建空会话把原型挂住（帧是 feed 时当场处理的，晚了就漏）');

// A5 草系解析不受「模式开关」限制
//    ⚠⚠ 曾经是 `if (active || importing) inspect(e, h2)` —— 错的：「模式关着」不只是
//    「导入 pcap」这一种情形，**实时抓包时模式也可能是关的**（用户就是这么报的：
//    「点开始获取，抓到了已遇见的数据也不会自动停止」）。门一关：
//      inspect 一次都不跑 → tryParseLog 不跑 → lastLogAt 恒 0
//      → 首页 grassLogArrived() 永远为假 → 干等满 60 秒（看着就是「不自动停止」）
//      → 导出 JSON 里的 grass（已遇见）也永远是空的。
ok(!/if \(active \|\| importing\) inspect/.test(gt),
  'processFrame 不再按「模式开 / 正在导入」过滤（实时抓包时模式也可能是关的）');
ok(/try \{ inspect\(e, h2\); \} catch/.test(gt),
  'processFrame 里**无条件**走 inspect（日志帧的解析不受模式开关影响）');
ok(/importing = true;[\s\S]{0,200}?finally/.test(gt),
  'importing 标志用 try/finally 包住（解析抛异常也不会卡在 true）');
ok(/logHit[\s\S]{0,80}?mid|mid: dbg\.mid/.test(gt) && /var dbg = \{[^}]*mid: 0/.test(gt),
  'debug() 暴露 mid 计数（3~10KB 那段曾整段被丢，留着当诊断口）');

// A6 不许再按帧长给解析器分流
ok(!/pay\.length > 10000\) \{ dbg\.big\+\+; tryParseLog\(pay\); return; \}/.test(gt),
  '不再「>10KB 才算日志 且 直接 return」（中间 3~10KB 曾整段被丢）');
ok(/tryParseLog\(pay\);[\s\S]{0,700}?if \(active\) \{\s*\n\s*tryParseSpawn\(pay\);\s*\n\s*tryParseSettle\(pay\);/.test(gt),
  '日志帧永远解析；候选/结算**只在模式开着**时解析（没开模式只给「已遇见」）');

// A6b 结果页：三个「战斗过程」区块的判据必须是 st.active
ok(!/liveData/.test(res), '结果页没有「有数据就显示战斗区块」的放宽写法（那是错的）');
['st.picks', 'st.defeated'].forEach((k) => {
  ok(new RegExp('if \\(st\\.active && ' + k.replace('.', '\\.') + ' && ' + k.replace('.', '\\.') + '\\.length\\)').test(res),
    '「' + k + '」区块仍然是 st.active 才显示');
});
ok(/\/\/ -+ 服务器下发（实时） -+\n\s*if \(st\.active\) \{/.test(res),
  '「服务器下发」区块仍然是 st.active 才显示');
ok(/var local = \(st\.active && typeof GT\.localForRegion/.test(res),
  '本地「已击败」不再混进「已遇见」网格（模式没开时只给纯已遇见清单）');

// A7 小摘要
ok(/SUMMARY_KEY = "EXPORT_SUMMARY"/.test(cs), 'capture-session 定义了 EXPORT_SUMMARY 小摘要');
ok(/return chain\.then\(function \(\) \{\s*\n\s*writeSummary\(data\);/.test(cs),
  '小摘要写在 chain **之后**（走 IndexedDB 时 clearLocal 会先清一遍）');
ok(/EXPORT_SUMMARY/.test(idx), 'index-ui 的报数会读小摘要（返回首页不再显示 0 只）');
ok(/"EXPORT_SUMMARY"\]\.forEach/.test(idx), '开始新一轮抓包前会清掉旧摘要（免得显示上一轮的只数）');

// A8 自动停止要**等**草系「已遇见」下发（模式关着也一样）
//    ⚠ 判据必须是 lastLogAt ≥ 开始时刻：hasLogData() 会从 localStorage 恢复成 true，
//      拿它当判据 = 立刻放行 = 等于没等（这坑写这段时差点踩进去）。
const dp = fs.readFileSync(path.join(WEB, 'js/data-patch.js'), 'utf8');
ok(/GRASS_LOG_WAIT_MS\s*=\s*\d+/.test(idx), '自动停止前有个「等已遇见」的上限（不能无限等）');
ok(/function grassLogArrived\(\)[\s\S]{0,600}?!GT\.shouldWaitForLog\(captureStartedAt\)/.test(idx),
  '「这一轮日志帧到了没」问草系模块的 shouldWaitForLog(startedAt)，不自己在这儿算');
ok(/GT\.shouldWaitForLog = function \(startedAt\) \{\s*\n\s*if \(!startedAt\) return false;\s*\n\s*return lastLogAt < startedAt;/.test(gt),
  'shouldWaitForLog：lastLogAt < startedAt 才要等；开始时刻未知(0) 一律不等（免得返回首页后干等 60 秒）');
ok(!/grassLogArrived[\s\S]{0,400}?hasLogData/.test(idx),
  '等待判据**不用** hasLogData（它会从存储恢复成 true → 立刻放行）');
ok(/if \(!grassLogArrived\(\)\) \{ waitForGrassLog\(e\); return; \}/.test(idx),
  'onCollectionComplete：日志帧没到就先去等，不直接停止');
ok(/function endGrassWait\(\)/.test(idx) && /endGrassWait\(\);[\s\S]{0,200}?stopCapture\(\)/.test(idx),
  '手动停止会取消等待（否则定时器超时后又自动停一次、再跳一次结果页）');
ok(/captureStartedAt = Date\.now\(\)/.test(idx), '开始抓包时记下时刻（等待判据的基准）');
ok(/pendingGrassStop/.test(idx), 'onCollectionComplete 有「正在等」的重入保护');
// ⚠⚠ autoStopping 必须在「开始新一轮」时清掉：它以前只在上面的「停止后无数据」分支里清，
//    于是**成功自动停止过一轮之后**它在同一个文档里永远是 true → 之后再点「开始获取」，
//    onCollectionComplete 一进门就 return → **再也不自动停止**（用户报的正是这个）。
ok((idx.match(/autoStopping = false;/g) || []).length >= 2,
  'autoStopping 在「开始新一轮」与「停止后无数据」两处都清零（只清后一处 = 第二轮永远不自动停止）');
ok(/state\.dataCollected = false;\s*\n\s*autoStopping = false;\s*\n\s*grassPersisted = false;/.test(idx),
  '开始抓包那一段把三个「本轮只做一次」的标志一起清干净（首页从 bfcache 恢复时 JS 状态是留着的）');
// 等待期间要在**实时监控区**写倒计时：只发一条 Toast 会几秒就消失，用户会以为「卡住不自动停止」
ok(/if \(pendingGrassStop\)[\s\S]{0,300}?liveStatusTxt\.textContent = "数据已收集完整 · 正在等草系徽章/.test(idx),
  '等待期间实时监控区显示倒计时（不然看着像卡住了）');

// A9 草系状态要能跟着**导出文件**走（否则重新载入 JSON 时「已遇见」是空的）
ok(/GT\.exportState = function/.test(gt) && /delete s\.active/.test(gt),
  'grass-trial 提供 exportState（且不带 active —— 导入文件不该打开模式）');
ok(/GT\.importState = function/.test(gt) && /hasData/.test(gt),
  'grass-trial 提供 importState（空 payload 要忽略，否则老文件会清掉本机已遇见）');
ok(/function snapshot\(\)/.test(gt) && /JSON\.stringify\(snapshot\(\)\)/.test(gt),
  '落盘与写文件用的是**同一份** snapshot（两边形状必须一致）');
ok(/seedFromStorage\(rawOverride\)|seedFromStorage\(raw\)/.test(gt),
  '导入文件走 seedFromStorage（与跨页恢复同一套合并判据）');
ok(/grass: raw\.grass \|\|/.test(dp), 'buildCombinedExport 把草系状态附进文件');
ok(/grass: d\.grass \|\| f\.grass \|\| null/.test(dp) && /grass: d\.grass \|\| null/.test(dp),
  'combinedToRaw **两个分支**都把 grass 带回来（只改一处 = 老文件格式丢数据）');
ok(/state\.pendingGrass = data\.grass/.test(res), '结果页 assignData 接住文件里的草系状态');
ok(/if \(applyPendingGrass\(\)\) render\(\);/.test(res),
  '结果页在 grassTrial.init() **之后**才应用它（早应用会被「从存储恢复」盖掉）');

// A10 「大导出（整份在 IndexedDB 里）」这条链路上的三个坑
//     ⚠ 一份完整导出 5.8MB > localStorage 5MB 配额 → 必然改存 IndexedDB，
//       而结果页的实时解析器是**中途接上流**的（cap-bridge 不重放历史）→ 它几乎是空的。
//     ⚠ 这三条都是用户报过的真实表现（整页变空 / 存出来的 JSON 只有草系那点数据 / 要点两次）。
ok(/CS\.fullestExportJson = function/.test(cs) && /CS\.bigStoreJson = function/.test(cs),
  'capture-session 有「三处挑最全」的 fullestExportJson（含 IndexedDB 那份）');
ok(/return CS\.fullestExportJson\(\);/.test(cs) && !/\.then\(function \(\) \{\s*\n?\s*return CS\.bestExportJson\(\);/.test(cs),
  'stopAndSave 走 fullestExportJson —— 只看 localStorage 会挑到本页那个几乎空的引擎数据');
ok(/fullestExportJson/.test(idx) && idx.indexOf('CSx.bestExportJson()') < 0,
  '首页落盘 / 报数也走 fullestExportJson');
ok(/fullestExportJson/.test(res), '结果页「返回首页」前落盘也走 fullestExportJson');
ok(/if \(state\.pets\.length > 0\) return;/.test(res),
  'loadData：拆分键里**没有精灵**就必须继续去 IndexedDB 找（否则页面停在「有盒子、精灵是空的」）');
ok(/richnessOf\(d\) \* 2 < currentRichness\(\)/.test(res),
  '实时轮询不许拿「更少」的数据把整页刷空（中途接上流的引擎一开始是空的）');
ok(/function richnessOf\(src\)/.test(res) && /function currentRichness\(\)/.test(res),
  '结果页有「哪份更全」的判据 helper（IndexedDB 恢复 / 实时轮询共用）');
ok(/grassTrial\.onChange\(function/.test(idx) && /if \(on !== lastModeShown\)/.test(idx),
  '首页订阅了草系模块状态变化 → 按钮跟着模块走（修「开启状态下要点两次才关」）');
ok(/function importPcapArrayBuffer[\s\S]{0,1200}?"EXPORT_JSON", "EXPORT_STATS", "EXPORT_SUMMARY"\]\.forEach/.test(idx),
  '导入 pcap 前清掉上一轮残留的导出键（否则结果页会拿旧 EXPORT_JSON 渲染、还把旧草系状态导进来）');

// A11 会话密钥跨页复用（用户实测：结果页 noKey=calls、decrypted=0，一帧都解不开）
//     ⚠ 密钥只在**登录握手帧**（kind 1002）里下发一次，而结果页是中途接上流的 → 必须存下来复用。
ok(/KEY_LS = "ROCO_AES_KEY"/.test(cs), 'capture-session 用 ROCO_AES_KEY 存会话密钥');
ok(/function patchFlowKey\(\)/.test(cs) && /__rocoFlowKeyPatched/.test(cs),
  '密钥补丁挂在**原型**的 newFlow 上（挂在 flow 上会漏掉建 flow 之前的那几帧）');
ok(/f\.aesKey = k;/.test(cs), '新建 flow 自动带上记住的密钥');
ok(/CS\.keyBridgeTick/.test(cs) && /setInterval[\s\S]{0,120}?keyBridgeTick/.test(cs),
  '有定时对表（学到就存 / 没有就补）');
ok(/CS\.keyBridgeTick\(\);/.test(cs), 'attachStream 里建完会话立刻对表一次');
ok(/keyBridgeTick\(\)/.test(idx), '首页在 startCapture 之后也立刻对表');
ok(/hasKey: !!\(R\.captureSession/.test(gt) && /keyStored: !!\(R\.captureSession/.test(gt),
  'debug() 暴露 hasKey / keyStored（下次排障一眼看出是「没密钥」还是「补丁没生效」）');
// ⚠ 文案是给用户看的：说「这次没抓到登录时的数据」，**不许出现「密钥 / 帧」**（用户要求过）
ok(/这次没抓到登录时的数据/.test(idx), '首页实时监控会**提前**说明这件事（以前只在停止后才提示）');
ok(/这次没抓到登录时的数据/.test(res) && /gt-warn/.test(res),
  '结果页草系页签也会说明这件事（不然用户只能干等）');
// ⚠ 旧的行话文案必须彻底删掉（注释里出现「会话密钥」没关系，那是给维护者看的；
//   所以这里只钉住**那两句旧文案**，整文件的术语扫描交给 nativeapi-check 的 F 段）
ok(!/还没拿到会话密钥/.test(idx) && !/未捕获到加密密钥/.test(idx) && !/密钥只在登录/.test(idx),
  '首页那两句旧的行话文案已删干净');
ok(!/还没拿到会话密钥/.test(res) && !/收上来的帧解不开/.test(res),
  '结果页那句旧的行话文案已删干净');

// A12 停止链路：清一次「服务器下发」+ 停止后重载最全数据（第 69 次修订，用户要求）
ok(/GT\.clearRound = function/.test(gt) && /GT\.resetRun\(\)/.test(gt),
  'grass-trial 提供 clearRound（停止时清这一轮的过程数据，与 resetRun 共用同一段实现）');
ok(/GT\.clearRound = function[\s\S]{0,900}?spawned\.length \|\| picks\.length \|\| Object\.keys\(defeated\)\.length/.test(gt),
  'clearRound 清的是**三样**：服务器下发 / 本次已击败 / 本次选项（用户指出只清下发不够）');
ok(/GT\.resetRun = function[\s\S]{0,200}?defeated = \{\}/.test(gt) && !/clearRound[\s\S]{0,700}?regions = \[\]/.test(gt),
  'clearRound 不动 regions（「已遇见」是冒险日志下发的账号档案，不能清）');
// ⚠ 落盘那一步按平台分后端（安卓写手机 / PC 写运行目录），所以不能死咬 saveExportToRunDir 的字面。
ok(/var save = CS\.isAndroid\(\)[\s\S]{0,160}?CS\.saveExportToRunDir\(jsonStr, p\)[\s\S]{0,900}?clearRound/.test(cs),
  'stopAndSave：清空排在**保存之后**（文件里要留着这一轮真正推送过 / 打赢过的东西）');
ok(/autoSaveToRunDir\(\);[\s\S]{0,700}?clearRound/.test(idx),
  '首页手动停止那条路也清一次（与结果页停止保持一致）');
ok(/function reloadFullest\(\)/.test(res) && /CS\.fullestExportJson\(\)\.then/.test(res),
  '结果页有 reloadFullest（停止后用「最全的那份」重刷本页）');
ok(/CS\.stopAndSave\(\{ toast: window\.RocoToast \}\)\.then[\s\S]{0,400}?reloadFullest\(\)/.test(res),
  '结果页「停止抓包并保存」之后会重载 —— 否则本页引擎几乎空、停完看着啥都没有');
// ⚠ 安卓：结果页是**中途接上**推流的，本页引擎未必完整；存储里那份也常常压根没写过
//   （草系模式只在「收集完整」或「数字变了且满 60 秒」时才写）。不把整份 pcap 取回来解析，
//   用户在这里点停止只会看到「没有可保存的数据」（用户报过）。
ok(/CS\.pullPcapAndParse = function/.test(cs) &&
  /CS\.isAndroid\(\)[\s\S]{0,400}?CS\.pullPcapAndParse\(\)/.test(cs),
  'stopAndSave：安卓先取回整份 pcap 重新解析，再挑数据');
ok(/CS\.parsePcapBufferToExport = function/.test(cs) &&
  /parsePcapBufferToExport\(buffer, function \(s\)/.test(idx),
  '解析只有一处入口（CS.parsePcapBufferToExport）：首页导入与安卓停止保存共用');
// ⚠⚠ 引擎的 onCompleteCallback 只由 startCapture(onStats, onComplete) 设，而 initLiveParser()
//    又把它清成 null。安卓抓包是**原生起的**（桥接直接 initLiveParser），从不走 startCapture →
//    回调永远是 null → **不会像 PC 端那样自动停止并保存**（用户报过）。
ok(/R\.onCollectionComplete = onCollectionComplete;/.test(idx),
  '首页把「数据收集完成」回调挂到 R 上（给 capture-session 复用）');
ok(/CS\.hookLiveComplete = function/.test(cs) &&
  /initLiveParser[\s\S]{0,400}?cap\.onCompleteCallback = R\.onCollectionComplete/.test(cs),
  'capture-session 包住 initLiveParser，把回调挂回引擎（安卓那条路也就能自动停止）');
ok(/CS\.hookLiveComplete\(\)/.test(cs) && /hookLiveComplete\(\);\s*\} catch/.test(cs),
  '每次对表（keyBridgeTick）顺手补挂一次（漏挂也能自愈）');
// 自动停止的**后端**：安卓没有 cap-bridge，PC 那套 stopCapture/autoSaveToRunDir 在这边打不通
ok(/async function doAutoStop[\s\S]{0,1500}?CSx\.isAndroid\(\)[\s\S]{0,220}?CSx\.stopAndSave\(\{ toast: window\.RocoToast \}\)/s.test(idx),
  'doAutoStop：安卓走 CS.stopAndSave（原生停止 + 取回整份 pcap + 存到手机）');
// 首页：草系模式那句「写一次存储」必须**先建出实时导出**（实时期间 exportJson 是空串/陈旧的）
ok(/liveExportJson\(\)[\s\S]{0,400}?persistExportToStorage\(live\)/.test(idx),
  '首页草系模式落存储前先 liveExportJson()（直接 getExportJson 会写进空串 → 存储里什么都没有）');
ok(/CS\.liveExportJson = function/.test(cs) && /buildExportFromLive/.test(cs),
  'capture-session 提供 liveExportJson（需要时把实时导出建出来）');
// 草系模式还要**在抓包期间定期**写一份：结果页的数据只能从存储里挑，而「数据收集完整」
// 那个判据要 player+盒子+蛋仓+图鉴**全齐** —— 只进试炼区不开面板就永远不会写（用户报的）。
ok(/function maybePersistGrass\(s\)/.test(idx) && /maybePersistGrass\(s\);/.test(idx),
  '草系模式在实时监控里定期落存储（maybePersistGrass）');
ok(/if \(sig === grassWriteSig\) return;[\s\S]{0,300}?< 60000\) return;/.test(idx),
  '「数据没变不写」+「限流 60 秒」（一份导出要 build 8MB，不能每秒写）');
ok(/if \(!live\) return;\s*\n\s*grassWriteSig = sig;/.test(idx),
  '建不出数据时不占用限流窗口（否则刚开抓包那一下会吃掉 60 秒的写入机会）');
// 首页要跟着别的页面「停止」：storage 事件 + bfcache 的 pageshow
ok(/function applyStoppedUi\(/.test(idx) && /function watchCaptureSession\(/.test(idx),
  '首页有 applyStoppedUi / watchCaptureSession（抓包在结果页被停掉时本页也跟着收）');
ok(/addEventListener\("pageshow"[\s\S]{0,220}?ev\.persisted/.test(idx),
  '用 pageshow(persisted) 补 bfcache 恢复那一刀（首页没有 unload → 返回时 JS 状态原样留着）');
ok(/addEventListener\("storage"[\s\S]{0,320}?CS\.KEY_ACTIVE/.test(idx),
  '也监听 ROCO_CAPTURE_ACTIVE 的 storage 事件（首页还活着时立刻就能收到）');
ok(/watchCaptureSession\(\);/.test(idx), '初始化里调用了 watchCaptureSession()');

// A13 ⚠⚠ capture-session 给 CS 挂东西必须在 `var CS = ...` **之后**
//   （写在前面就是 `CS is not defined`；这个文件是 "use strict"，抛出去 = 整个 IIFE 中断
//    → `Roco.captureSession` **整个不存在** → 跨页状态 / 停止保存 / 结果页停止全失效，
//    而且只有跑起来才看得出来 —— 本套件正是靠 `R.captureSession` 为 undefined 发现的）
{
  const declAt = cs.indexOf('var CS = (R.captureSession');
  const firstAssign = cs.search(/\bCS\.[A-Za-z_$]+\s*=/);
  ok(declAt >= 0 && firstAssign > declAt,
    'capture-session 的 `CS.xxx = ` 全在 `var CS = ...` 之后（否则整个模块加载失败）',
    '声明 @' + declAt + ' / 首次赋值 @' + firstAssign);
}

// A14 「写存储」只许有一份实现（第 71 次修订）
//   用户报过：「载入 json 之后再返回 index，查看结果按钮那里显示 0 精灵，但首页解析 pcap 正常」。
//   根因：result-ui 里**自己又写了一份** persistExport，它不写 EXPORT_SUMMARY；
//   大导出（>5MB 配额）走 IndexedDB 那条路时还会先清掉残留键 → 摘要没了、也没人补写
//   → 首页「N 只就绪」的三档来源全空 = 0。
//   → 现在 result-ui 一律委托给 CS.persistExport（摘要写在 chain **之后**），别再各写一份。
ok(/function persistExport\(d, rawText\)[\s\S]{0,500}?CS\.persistExport\(rawText, d\)/.test(res),
  'result-ui 的 persistExport 委托给 capture-session（摘要由它统一写，不另写一份）');
ok(/CS\.persistExport = function \(jsonStr, adapted\)/.test(cs),
  'capture-session.persistExport 接受「已适配的对象」（紧凑导出写 PARSED_* / 摘要要用）');
ok(!/function clearLocalExport/.test(res),
  'result-ui 里那份自己写的清理函数已删（清残留键的统一走 RocoBigStore.clearLocal）');

// ================================================================ B/C. 端到端
if (!fakeIdb) {
  SKIP('B/C 段：没有 fake-indexeddb（npm i fake-indexeddb 到共享 node_modules 后才跑）');
  return finish();
}

const SAMPLE = pcap('sample.pcap');
if (!fs.existsSync(SAMPLE)) {
  SKIP('B 段：缺少 ' + SAMPLE);
  return finish();
}

const QUOTA_NORMAL = 99999999;     // 不拦
const QUOTA_TIGHT = 2000;          // 导出必然超 → 逼出 IndexedDB 兜底
let quotaLimit = QUOTA_NORMAL;     // beforeParse 里那个 setItem 包装读它

const srv = http.createServer((rq, rs) => {
  const p2 = decodeURIComponent(rq.url.split('?')[0]);
  const f = path.join(WEB, p2 === '/' ? '/index.html' : p2);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { rs.writeHead(404); rs.end(); return; }
  rs.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  rs.end(fs.readFileSync(f));
});

const logs = [];
srv.listen(0, '127.0.0.1', () => {
  const base = 'http://127.0.0.1:' + srv.address().port + '/';
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    const m = String(e.message);
    if (m.indexOf('gao.gs') >= 0) return;
    if (m.indexOf('fetch is not defined') >= 0) return;          // jsdom 的 window 没有 fetch（见头注③）
    if (m.indexOf('navigation') >= 0 || m.indexOf('Not implemented') >= 0 || m.indexOf('EventSource') >= 0) return;
    errs.push(m.slice(0, 200));
  });
  vc.on('log', (...a) => logs.push(a.map(String).join(' ')));
  vc.on('warn', (...a) => logs.push(a.map(String).join(' ')));
  vc.on('error', (...a) => logs.push(a.map(String).join(' ')));
  const dom = new JSDOM(fs.readFileSync(path.join(WEB, 'index.html'), 'utf8'), {
    url: base + 'index.html', runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(win) {
      win.indexedDB = fakeIdb.indexedDB;
      win.IDBKeyRange = fakeIdb.IDBKeyRange;
      // ⚠ 必须改 **Storage.prototype**：jsdom 的 window.localStorage 是 getter，
      //   每次读都可能是新对象，改实例上的 setItem 会被丢掉（踩过，表现为「配额根本没拦」）。
      const proto = win.Storage.prototype;
      const origSet = proto.setItem;
      proto.setItem = function (k, v) {
        if (typeof v === 'string' && v.length > quotaLimit) {
          const e = new Error('simulated quota'); e.name = 'QuotaExceededError'; throw e;
        }
        return origSet.call(this, k, v);
      };
    },
  });
  const w = dom.window;
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    if ((w.Roco && w.Roco.importPcapArrayBuffer) || ticks > 60) { clearInterval(timer); setTimeout(() => run(w), 300); }
  }, 200);
});

function idbGet(key) {
  return new Promise((resolve) => {
    const req = fakeIdb.indexedDB.open('roco_toolbox', 1);
    req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains('export')) db.createObjectStore('export'); };
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('export')) return resolve(null);
      const g = db.transaction('export', 'readonly').objectStore('export').get(key);
      g.onsuccess = () => resolve(g.result || null);
      g.onerror = () => resolve(null);
    };
    req.onerror = () => resolve(null);
  });
}

async function run(w) {
  const R = w.Roco;
  const importPcap = (file) => {
    const b = fs.readFileSync(file);
    R.importPcapArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    return R.capture.getStats();
  };

  console.log('\n=== B. 导入链路（配额够）===');
  let st = null;
  try { st = importPcap(SAMPLE); } catch (e) { ok(false, 'importPcapArrayBuffer 抛异常', e && e.message); }
  ok(!!st && st.petsParsed > 0, '引擎解析出精灵', st ? st.petsParsed + ' 只 / 盒子 ' + st.boxesParsed : '-');
  const expStr = R.capture.getExportJson();
  ok(expStr.length > 1000, '引擎有导出行', expStr.length + ' 字符');
  // 存储里至少有一份
  const ls1 = w.localStorage.getItem('EXPORT_JSON');
  const idb1 = await idbGet('EXPORT_JSON');
  ok((ls1 && ls1.length > 1000) || (idb1 && idb1.length > 1000),
    '导出落到了存储（localStorage 或 IndexedDB 至少一份）',
    (ls1 ? 'ls=' + ls1.length : 'ls=无') + ' / ' + (idb1 ? 'idb=' + idb1.length : 'idb=无'));

  console.log('\n=== B2. 导入链路（配额不足 → 必须落 IndexedDB）===');
  quotaLimit = QUOTA_TIGHT;
  try { importPcap(SAMPLE); } catch (e) { ok(false, '配额不足时 importPcapArrayBuffer 抛异常', e && e.message); }
  await new Promise((r) => setTimeout(r, 1500));
  const ls2 = w.localStorage.getItem('EXPORT_JSON');
  const idb2 = await idbGet('EXPORT_JSON');
  ok(!ls2, 'localStorage 里没有残留的 EXPORT_JSON（避免结果页读到旧 / 残缺数据）', ls2 ? ls2.length + ' 字符' : '已清空');
  ok(!!idb2 && idb2.length > 1000, '导出改存到了 IndexedDB', idb2 ? idb2.length + ' 字符' : '无');
  ok(!!idb2 && idb2 === R.capture.getExportJson(), 'IndexedDB 里就是这次解析的导出（逐字节一致）');
  ok(logs.some((m) => m.indexOf('已改存 IndexedDB') >= 0), '日志里有「已改存 IndexedDB」提示');
  // ⚠ 小摘要：完整导出改存 IndexedDB 后，首页重新加载只能靠它报数 ——
  //   没有它按钮会显示「0 只就绪」，看着像解析失败（用户报过）。
  const sum = JSON.parse(w.localStorage.getItem('EXPORT_SUMMARY') || 'null');
  ok(!!sum && sum.pets > 0, '写了小摘要 EXPORT_SUMMARY（首页「查看结果 (N 只就绪)」靠它）',
    sum ? JSON.stringify(sum).slice(0, 80) : '(无)');
  ok(!!sum && sum.pets === JSON.parse(idb2 || '{}').pets.length,
    '摘要里的精灵数与导出一致', sum ? sum.pets + ' vs ' + (JSON.parse(idb2 || '{}').pets || []).length : '-');

  console.log('\n=== C. 草系徽章：导入 pcap 也要 hook 上 ===');
  R.grassTrial.setActive(true);
  importPcap(SAMPLE);
  await new Promise((r) => setTimeout(r, 300));
  const d = R.grassTrial.debug();
  ok(d.hooked === true, '导入路径建出来的 liveSession 已被 hook', 'hooked=' + d.hooked);
  ok(d.calls > 0, '帧确实过了一遍草系解析（不是 0 帧）', 'processFrame 调用 ' + d.calls + ' 次');
  ok(d.active === true, '草系模块处于激活态');

  if (TRIAL) {
    console.log('\n=== C2. 真实试炼包：三类帧都要命中 ===');
    R.grassTrial.resetRun();
    importPcap(TRIAL);
    await new Promise((r) => setTimeout(r, 500));
    const d2 = R.grassTrial.debug();
    const st2 = R.grassTrial.getState();
    ok(d2.spawnHit > 0, '命中「3 选 1」候选帧', d2.spawnHit + ' 帧');
    ok(d2.logHit > 0, '命中冒险日志帧（已遇见清单）', d2.logHit + ' 帧');
    ok(d2.settleHit > 0, '命中挑战结算帧（击败即更新）', d2.settleHit + ' 帧');
    ok(st2.spawned.length > 0, '模块记录了刷出的精灵 / 事件', st2.spawned.length + ' 条');
    ok(st2.defeated.length > 0, '模块记录了已击败的精灵', st2.defeated.length + ' 只');
    ok(!!w.localStorage.getItem('ROCO_GRASS_LIVE'),
      '草系状态已落 localStorage（结果页要跨页读它）');

    // ---------- C3：模式**关着**导入 → 只给「已遇见」，不给战斗数据 ----------
    // 模式开关是给「实时抓包」用的；导入的是一份历史文件，用户明确要求解析它（已遇见要出来），
    // 但同时明确要求：**没开模式时只显示已遇见**，不要「服务器下发 / 本次选项 / 本次已击败」。
    console.log('\n=== C3. 模式关着导入：只解析「已遇见」，不出战斗数据 ===');
    // ⚠ dbg 里的 spawnHit/settleHit 是**整页累计**的（resetRun() 不清它），
    //   所以要跟导入前的快照做差，别拿绝对值当判据。
    const before = R.grassTrial.debug();
    R.grassTrial.resetRun();
    R.grassTrial.setActive(false);
    importPcap(TRIAL);
    await new Promise((r) => setTimeout(r, 500));
    const d3 = R.grassTrial.debug();
    const st3 = R.grassTrial.getState();
    ok(d3.active === false, '模式确实是关着的（前面的 setActive(false) 生效）');
    ok(d3.calls > before.calls, '模式关着也解析了帧', 'calls ' + before.calls + ' → ' + d3.calls);
    ok(d3.logHit > before.logHit, '模式关着也能命中冒险日志（「已遇见」不为空）', '+' + (d3.logHit - before.logHit) + ' 帧');
    ok(st3.regions.length > 0 && st3.hasLog === true,
      '已遇见清单已建立', st3.regions.length + ' 个地区 / hasLog=' + st3.hasLog);
    ok(d3.spawnHit === before.spawnHit, '模式关着**不解析**候选帧（不出「本次选项」）',
      before.spawnHit + ' → ' + d3.spawnHit);
    ok(d3.settleHit === before.settleHit, '模式关着**不解析**结算帧（不出「本次已击败」）',
      before.settleHit + ' → ' + d3.settleHit);
    ok(st3.spawned.length === 0 && st3.defeated.length === 0,
      '模块里没有下发 / 已击败记录', 'spawned=' + st3.spawned.length + ' defeated=' + st3.defeated.length);
    // 中间那段（3~10KB）以前被整段丢掉，mid 计数器留着看它有没有在动
    ok(typeof d3.mid === 'number', 'debug() 带 mid 计数（曾「3~10KB 整段被丢」的诊断口）', 'mid=' + d3.mid);

    // 反过来：模式开着还是要全套
    console.log('\n=== C4. 模式开着：战斗数据照旧要给 ===');
    R.grassTrial.resetRun();
    R.grassTrial.setActive(true);
    importPcap(TRIAL);
    await new Promise((r) => setTimeout(r, 500));
    const st4 = R.grassTrial.getState();
    ok(st4.spawned.length > 0 && st4.defeated.length > 0 && st4.picks.length > 0,
      '模式开着时 下发 / 已击败 / 本次选项 都有',
      'spawned=' + st4.spawned.length + ' defeated=' + st4.defeated.length + ' picks=' + st4.picks.length);
  } else {
    SKIP('C2/C3/C4 段：缺真实试炼包（tools/pcap-cap/dist/capture-settle-*.pcap）—— ' +
      '静态守卫 A4/A6 仍保证机制在，有包时这一段才验得了「三类帧命中 / 模式关着只给已遇见」');
  }

  // ---------- D. 「已遇见」要能跟着**文件**走 ----------
  // 用户：没开模式也要抓「已遇见」；**重新载入那份 JSON 文件时也要看得到已遇见**。
  //   ⚠ 已遇见是抓包过程中攒出来的运行时状态（来自冒险日志帧），**不属于引擎的解析结果**：
  //     引擎的导出里没有它，落盘时如果不主动附上，文件里就永远没有 → 换台机器打开就是空的。
  console.log('\n=== D. 「已遇见」进得了文件、读得回来 ===');
  quotaLimit = QUOTA_NORMAL;      // B2 把配额调紧了，D 段要写 localStorage
  if (TRIAL) {
    R.grassTrial.resetRun();
    R.grassTrial.setActive(false);          // 模式关着（正是用户要的场景）
    importPcap(TRIAL);
    await new Promise((r) => setTimeout(r, 500));
    const gst = R.grassTrial.getState();
    ok(gst.regions.length > 0, '模式关着解析出了已遇见清单', gst.regions.length + ' 个地区');
    // 「这一次」的判据：lastLogAt / logFrames（**不是** hasLogData —— 那个会从存储恢复成 true）
    ok(typeof R.grassTrial.logFrames === 'function' && R.grassTrial.logFrames() > 0,
      'logFrames() 记到了本轮日志帧数', String(R.grassTrial.logFrames()));
    ok(typeof R.grassTrial.lastLogAt === 'function' && R.grassTrial.lastLogAt() > 0,
      'lastLogAt() 有时间戳（首页靠它判「这一轮到了没」）');

    const raw = JSON.parse(R.capture.getExportJson());
    const combined = R.buildCombinedExport(raw);
    const g = combined.grass;
    ok(!!g && (g.regions || []).length > 0 && g.logSeen === true,
      'buildCombinedExport 把草系状态附进了文件（顶层 grass）',
      g ? 'regions=' + (g.regions || []).length + ' logSeen=' + g.logSeen : '(缺失 → 文件里永远没有已遇见)');
    ok(!g || g.active === undefined,
      '文件里的 grass 不带 active（导入一份文件不该顺手把模式打开）');
    const back = R.combinedToRaw(combined);
    ok(!!back.grass && (back.grass.regions || []).length > 0,
      'combinedToRaw 把 grass 带回来（少这一行 = 「文件里明明有、页面却是空的」）',
      back.grass ? (back.grass.regions || []).length + ' 个地区' : '(丢了)');
    // importState：**整份替换**（文件说了算），且空 payload 不许清掉本机已有的
    R.grassTrial.importState({ logSeen: true, regions: [{ logId: 999, name: '测试地区', total: 3, encountered: [11, 22] }] });
    const st5 = R.grassTrial.getState();
    ok(st5.regions.length === 1 && st5.regions[0].logId === 999,
      'importState 是整份替换（不是并进旧的）', st5.regions.map((r) => r.logId).join(','));
    ok(R.grassTrial.importState({}) === false && R.grassTrial.getState().regions.length === 1,
      '空 payload 被忽略（老导出的文件里没有 grass 字段，不能因此清掉本机的已遇见）');
  } else {
    SKIP('D 段：缺真实试炼包，验不了「grass 跟着文件走」');
  }

  // ---------- F. 会话密钥跨页 / 跨轮复用 ----------
  // 用户实测：结果页 `calls:216 / noKey:216 / decrypted:0` —— 每一帧都在「没有密钥」处被丢掉
  // （引擎：`if ("4013" !== t2 || !e.aesKey) return;`）。密钥只在**登录握手帧**（kind 1002）里
  // 下发一次，而结果页是**中途接上流**的，永远等不到它 → 必须跨页复用。
  console.log('\n=== F. 会话密钥：本页学到就存、新会话直接用 ===');
  const CS2 = R.captureSession;
  ok(!!CS2 && typeof CS2.keyBridgeTick === 'function', 'capture-session 提供 keyBridgeTick');
  const s1 = R.capture.liveSession;
  const f1 = Array.from(s1.flows.values())[0];
  const keyStr = (f1 && f1.aesKey) ? Array.prototype.join.call(f1.aesKey, ',') : '';
  ok(keyStr.split(',').length === 16, '当前会话确实拿到了 16 字节密钥（前面解析 pcap 得到的）');
  ok(CS2.rememberSessionKey() === true, 'rememberSessionKey 把它存进 localStorage');
  ok(w.localStorage.getItem('ROCO_AES_KEY') !== null, 'localStorage 里有 ROCO_AES_KEY');
  ok(CS2.hasSessionKey() === true, 'hasSessionKey() 为真');

  // 模拟「结果页」：全新的空会话 + 一个新的 TCP flow（收到第一个包才会建）
  R.capture.initLiveParser();
  const s2 = R.capture.liveSession;
  ok(s2 !== s1, 'initLiveParser 建出来的是**新会话**（结果页就是这样，没有历史的握手帧）');
  ok(!CS2.hasSessionKey(), '新会话一开始没有密钥（正是用户 debug 里 noKey=calls 的那种状态）');
  CS2.keyBridgeTick();                                   // attachStream 里就是这一步
  // ⚠ newFlow() 只是**造**一个 flow 对象，真正入表是在 processTcpPacket 里
  //   （`this.flows.set(o2, s2)`）—— 所以这里要照着做，否则 hasSessionKey 看不见它。
  const f2 = s2.newFlow('10.0.0.1', 1, '10.0.0.2');      // 新 flow = 收到第一个包时建的
  s2.flows.set('10.0.0.1:1:10.0.0.2', f2);
  ok(!!f2 && !!f2.aesKey && f2.aesKey.length === 16, '新会话的 flow 一建出来就带上了记住的密钥',
    (f2 && f2.aesKey) ? Array.prototype.join.call(f2.aesKey, ',') : '(没有)');
  ok(Array.prototype.join.call(f2.aesKey, ',') === keyStr, '补的就是原来那份密钥（逐字节一致）');
  ok(CS2.hasSessionKey() === true, 'hasSessionKey() 变真 → 引擎那道「没密钥就丢帧」的门过得去了');

  // 反向：没有可复用的密钥时不能乱盖，也不能报错
  w.localStorage.removeItem('ROCO_AES_KEY');
  const f3 = s2.newFlow('10.0.0.3', 2, '10.0.0.4');
  ok(!f3.aesKey, '没有记住的密钥时，新 flow 保持原样（不打补丁、不报错）');
  s2.flows.set('10.0.0.3:2:10.0.0.4', f3);
  f3.aesKey = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  CS2.keyBridgeTick();
  ok(CS2.storedKeyAvailable() === true, '本页学到密钥后 tick 会立刻存下来（供结果页 / 下一轮用）');

  // ================================================================
  // E. **实时抓包**（模式关着）也要解析「已遇见」
  //
  // 用户原话：「点开始获取，抓到了草系徽章已遇见精灵的数据也不会自动停止」。
  // 根因是 processFrame 的包装上那道门 `if (active || importing)` ——
  // 「模式关着」不只是「导入 pcap」这一种情形，**实时抓包时模式也可能是关的**。门一关：
  //   inspect 一次都不跑 → tryParseLog 不跑 → lastLogAt 恒 0
  //   → 首页的等待判据（shouldWaitForLog）永远为真 → 干等满 60 秒才停（看着就是「不自动停止」）
  //   → 导出 JSON 里的 grass（已遇见）也永远是空的。
  //
  // 这里的喂法与伴生服务**完全一致**：逐包 `liveParser.feed()`，不走 parsePcapBuffer
  // （后者会把 importing 置起来，正好绕过那道门 —— 所以以前的用例抓不到这个 bug）。
  console.log('\n=== E. 实时抓包（模式**关着**）也要解析「已遇见」 ===');

  /** 逐包喂一个 pcap（模拟伴生服务推流），返回关键次序 */
  function feedLive(file, baseLog) {
    R.capture.initLiveParser();
    R.capture.stats.isCapturing = true;
    const buf = fs.readFileSync(file);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const dv = new DataView(ab);
    R.capture.liveParser.feed(new Uint8Array(ab, 0, 24));      // pcap 全局头
    let off = 24, n = 0, firstLog = -1, firstComplete = -1;
    for (; off + 16 <= ab.byteLength;) {
      const incl = dv.getUint32(off + 8, true);
      const end = off + 16 + incl;
      if (end > ab.byteLength) break;
      try { R.capture.liveParser.feed(new Uint8Array(ab, off, 16 + incl)); } catch (e) { /* 引擎自己会记 */ }
      off = end; n++;
      if (firstLog < 0 && R.grassTrial.logFrames() > baseLog) firstLog = n;
      if (firstComplete < 0 && R.capture.isCollectionComplete()) firstComplete = n;
    }
    R.capture.stats.isCapturing = false;
    return { packets: n, firstLog, firstComplete };
  }

  const LIVE_LOG = pcap('sample-164456.pcap');      // 有冒险日志帧（logHit 1）
  const LIVE_NOLOG = pcap('sample.pcap');           // 没有日志帧 → 用来验「等待」这条路

  R.grassTrial.setActive(false);                    // ★ 模式**关着**
  R.grassTrial.resetRun();
  const dBefore = R.grassTrial.debug();
  if (fs.existsSync(LIVE_LOG)) {
    const baseLog = R.grassTrial.logFrames();
    const r1 = feedLive(LIVE_LOG, baseLog);
    const dAfter = R.grassTrial.debug();
    const stL = R.grassTrial.getState();
    ok(dAfter.logHit > dBefore.logHit,
      '模式关着，实时抓包也解析了冒险日志帧', (dAfter.logHit - dBefore.logHit) + ' 帧（喂了 ' + r1.packets + ' 个包）');
    ok(R.grassTrial.logFrames() > baseLog && R.grassTrial.lastLogAt() > 0,
      'lastLogAt 有值了（首页的等待判据靠它，以前恒 0 → 干等 60 秒）',
      'logFrames=' + (R.grassTrial.logFrames() - baseLog) + ' lastLogAt=' + R.grassTrial.lastLogAt());
    ok(stL.regions.length > 0 && stL.hasLog === true,
      '「已遇见」清单建立了', stL.regions.length + ' 个地区：' +
      stL.regions.map((x) => x.name + '(' + x.count + '/' + x.total + ')').join('、'));
    ok(!!w.localStorage.getItem('ROCO_GRASS_LIVE'),
      '草系状态落到了存储（结果页 / 导出文件要带它）',
      (w.localStorage.getItem('ROCO_GRASS_LIVE') || '').length + ' 字符');

    // ---- E2. 实时抓包期间「本页引擎那份数据」必须能建出来 ----
    //  ⚠⚠ 引擎的 exportJson 只在 parsePcapBuffer() 与 buildExportFromLive()（stopCapture 里调）
    //     时生成 —— **实时抓包过程中它不会自己刷新**：新开一个页面时是空串，
    //     而如果这一页之前解析过 pcap / 停过一次，它还是**上一次那份（陈旧）**。
    //     首页草系模式那句「收集完整就写一次存储」直接拿 getExportJson() →
    //     轻则写进空串（persistExport 见空就返回、**存储里一个字节都没有**）、
    //     重则写进上一次的数据 → 结果页停止保存时三个源都派不上用场
    //     → 存出 0.01MB 的「只有已遇见」的残文件（用户报过：counts 全 0、grass 有三个地区）。
    //  这里先把 exportJson 清掉，模拟「刚点开始获取」那一刻（真实新页面就是这个状态）。
    R.capture.exportJson = "";
    ok(R.capture.getExportJson() === '',
      '实时抓包期间引擎的 exportJson 可能是空串（所以不能直接拿它去落存储）');
    const liveJson = R.captureSession.liveExportJson();
    const liveCounts = R.captureSession.countsOf(liveJson);
    ok(liveJson.length > 1000 && liveCounts.pets > 0,
      'CS.liveExportJson() 会把实时数据**建出来**（buildExportFromLive）',
      liveJson.length + ' 字符 / ' + liveCounts.pets + ' 只精灵');
    ok(R.capture.getExportJson() === liveJson, '建完那一刻 exportJson 就有值了（同一份）');
    ok(liveCounts.pets >= R.capture.getStats().petsParsed,
      '建出来的这份来自**实时聚合器**（不是上一次解析的残留）',
      '导出 ' + liveCounts.pets + ' 只 vs 实时统计 ' + R.capture.getStats().petsParsed + ' 只');
    ok(liveCounts.boxes > 0 && liveCounts.eggs > 0,
      '建出来的这份是**完整项目数据**（盒子 / 蛋仓都在）',
      '盒子 ' + liveCounts.boxes + ' / 蛋 ' + liveCounts.eggs + ' / 图鉴 ' + liveCounts.handbooks);
    // 落进存储后，结果页那条「挑最全」的路必须能挑到它
    await R.captureSession.persistExport(liveJson);
    const picked = await R.captureSession.fullestExportJson();
    ok(R.captureSession.countPets(picked) >= liveCounts.pets,
      '「最全的那份」挑得到它（结果页停止保存不会退化成 0 只）',
      R.captureSession.countPets(picked) + ' 只');
    // 判据本身（纯函数，直接断言）—— 语义是「**还要不要等**」= lastLogAt < startedAt
    ok(R.grassTrial.shouldWaitForLog(R.grassTrial.lastLogAt() - 1) === false,
      'shouldWaitForLog(不晚于 lastLogAt 的开始时刻) = false → 这一轮日志已到，收完立刻停（不再干等）');
    ok(R.grassTrial.shouldWaitForLog(R.grassTrial.lastLogAt() + 1) === true,
      'shouldWaitForLog(晚于 lastLogAt 的开始时刻) = true → 这一轮还没到，该等');
    ok(R.grassTrial.shouldWaitForLog(0) === false,
      'shouldWaitForLog(0) = false → 不知道开始时刻（从结果页返回的会话）就不等');
    // ⚠ 反向：模式关着**不许**记战斗数据（用户要的是「只显示已遇见」）
    ok(dAfter.spawnHit === dBefore.spawnHit && dAfter.settleHit === dBefore.settleHit,
      '模式关着时**不解析**候选 / 结算帧（只有日志帧跑）',
      'spawnHit +' + (dAfter.spawnHit - dBefore.spawnHit) + ' / settleHit +' + (dAfter.settleHit - dBefore.settleHit));
    if (r1.firstLog > 0 && r1.firstComplete > 0) {
      console.log('     次序：日志帧在第 ' + r1.firstLog + ' 个包、收集完整在第 ' + r1.firstComplete +
        ' 个包（' + (r1.firstLog <= r1.firstComplete ? '日志更早 → 收完立刻停' : '日志更晚 → 收完后要再等一会儿') + '）');
    }
  } else {
    SKIP('E 段前半：缺 ' + LIVE_LOG + '（有冒险日志帧的夹具包）');
  }

  if (fs.existsSync(LIVE_NOLOG)) {
    R.grassTrial.setActive(false);
    R.grassTrial.resetRun();
    const baseLog = R.grassTrial.logFrames();
    const r2 = feedLive(LIVE_NOLOG, baseLog);
    ok(R.grassTrial.logFrames() === baseLog,
      '这个包里没有日志帧 —— 正好验「等待」那条路：shouldWaitForLog 应为真',
      '喂了 ' + r2.packets + ' 个包');
    ok(R.grassTrial.shouldWaitForLog(Date.now()) === true,
      '没等到日志帧时 shouldWaitForLog = true（首页会去等，而不是立刻停 —— 日志一到就停、最长 60 秒兜底）');
    ok(R.grassTrial.getState().spawned.length === 0 && R.grassTrial.getState().defeated.length === 0,
      '没日志帧时也不会有战斗数据（模式关着）');
  } else {
    SKIP('E 段后半：缺 ' + LIVE_NOLOG);
  }

  // ---- E3. 停止时清「这一轮的过程数据」（下发 / 本次已击败 / 本次选项），但已遇见必须留着 ----
  if (TRIAL && fs.existsSync(TRIAL)) {
    console.log('\n=== E3. 停止时清本轮记录（下发 + 本次已击败 + 本次选项） ===');
    R.grassTrial.setActive(true);                    // 模式开着 → 会记下发 / 已击败 / 选项
    R.grassTrial.resetRun();
    feedLive(TRIAL, R.grassTrial.logFrames());
    const s0 = R.grassTrial.getState();
    ok(s0.spawned.length > 0, '模式开着跑一遍 → 有「下发」记录', s0.spawned.length + ' 条');
    ok(s0.defeated.length > 0, '也有「本次已击败」记录', s0.defeated.length + ' 只');
    const regions0 = s0.regions.length;
    ok(R.grassTrial.clearRound() === true, 'clearRound() 返回 true（确实清了东西）');
    const s1 = R.grassTrial.getState();
    ok(s1.spawned.length === 0, '「服务器下发」清空了');
    ok(s1.defeated.length === 0,
      '「本次已击败」也清空了（用户指出：只清下发不够，这三样都是这一轮的）', 'defeated 归零');
    ok(!s1.picks || s1.picks.length === 0, '「本次选项」也清空了（跟「清空本轮」按钮同语义）');
    ok(s1.regions.length === regions0 && s1.hasLog === true,
      '「已遇见」**不受影响**（它是冒险日志下发的账号档案，不是过程数据）',
      s1.regions.length + ' 个地区');
    ok(/\\?"spawned\\?":\[\]/.test(w.localStorage.getItem('ROCO_GRASS_LIVE') || ''),
      '清空后的状态写回了存储（下次 seed 也是干净的）',
      (w.localStorage.getItem('ROCO_GRASS_LIVE') || '').slice(0, 60) + '…');
    ok(R.grassTrial.clearRound() === false, '已经空了再清一次返回 false（不报错）');
  } else {
    SKIP('E3 段：缺真实试炼包（tools/pcap-cap/dist/capture-settle-*.pcap）');
  }

  console.log('\n=== 运行期异常 ===');
  ok(errs.length === 0, '页面无未捕获异常（jsdomError）', errs.length ? errs.slice(0, 3).join(' | ') : '0 条');

  finish();
}

function finish() {
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  try { srv && srv.close(); } catch (e) { /* 还没起服务器 */ }
  process.exit(fail ? 1 : 0);
}
