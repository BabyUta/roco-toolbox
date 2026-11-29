# tools/checks —— 验收 / 回归套件

这一批脚本原来是散在 `D:/tmp/roco/` 的临时检查脚本。临时目录一被清就全丢，
但它们其实是「改完东西有没有破」的唯一硬证据，所以固化进仓库。

## 怎么跑

```bash
# 全部套件（推荐，最稳）
bash tools/checks/run-all.sh

# 只跑名字含某串的
bash tools/checks/run-all.sh egggroup

# 顺带跑「探查型」脚本（只打印数据、不做断言）
RUN_PROBES=1 bash tools/checks/run-all.sh
```

`run-all.js` 是等价的 Node 版，但**本机不推荐**：node 装在隔离目录里，
父进程 spawn 自己会报 `EBUSY`，包 `cmd /c` 又会「拒绝访问」。bash 版没这问题。

## 目录约定

```
tools/checks/      脚本（本目录，入库）
tools/fixtures/    夹具 JSON（sample-new.json 等，入库）
tools/pcaps/       抓包样本（.pcap，入库）
tools/.out/        临时产物（快照 / 模拟盘，不进库）
```

路径全部由 `paths.js` 从「本文件在哪」推导，**不再写死绝对路径**。解析顺序：

| 常量 | 顺序 |
|---|---|
| `ROOT` / `WEB` | 本文件上跳两级 = 仓库根；`WEB = ROOT + '/web'` |
| `FIXTURES` | `$ROCO_FIXTURES` → `<ROOT>/tools/fixtures` → `D:/tmp/roco` |
| `PCAP_DIR` | `$ROCO_PCAP_DIR` → `<ROOT>/tools/pcaps` → `<ROOT>` → `<ROOT>/cap-bridge/dist` |
| `OUT` | `$ROCO_OUT` → `<ROOT>/tools/.out` → 系统临时目录 |

换机器只要把 `tools/fixtures`、`tools/pcaps` 一起带走即可。

## 公共模块

| 文件 | 作用 |
|---|---|
| `paths.js` | 路径解析（上面那张表） |
| `load-web.js` | 把 `web/` 的脚本按顺序 eval 进 jsdom 窗口；`expand()` 认旧的 `js/v114-data.js` 之类路径并换成 `web/data/` 全量清单 |
| `engine-env.js` | 不开浏览器、纯 Node 里跑引擎（`makeEngine` / `parsePcap` / `loadExport`），做数据层断言最快 |
| `headless.js` | Edge 无头封装（`screenshot` / `dumpDom`） |
| `bump-v.js` | 批量 bump 两个 HTML 里的 `?v=` |
| `run-all.sh` / `run-all.js` | 一键跑全部 |

## ⚠ 两条铁律

1. **图片能不能下载，只能用真浏览器验。**
   jsdom 不会真的去请求图片 —— `naturalWidth` 恒为 0、`complete` 永远不完。
   拿它验 CDN 只会得到一个假的「全部加载失败」。用 `headless.js`。
   相关背景见 `img-resolve-check.js` 顶部注释。

2. **改完 `web/` 记得 `gen-hot-manifest.js`。**
   `hotupdate-check.js` 会逐字节比对清单与磁盘，改了 js/css 不重跑清单它必然 FAIL ——
   这是**预期行为**，不是脚本坏了。

## 套件清单（40 个，1391 条断言）

| 套件 | 管什么 | 条数 |
|---|---|---|
| `mutfilter-check` / `mutfilter-e2e` | 异色 / 炫彩筛选（判据 + 端到端） | 48 / 30 |
| `mutverify` | ⚠ **与引擎逐条对拍** `isPetShiny`/`isPetXuancai`（要求零差异） | 17 |
| `imgretry-check` / `imgcooldown-unit` / `img-resolve-check` | 头像失败冷却重试、URL 解析、lazy | 13 / 8 / 14 |
| `egggroup-check` | 蛋组（宠物侧译名） | 32 |
| `yiseegg-check` | 异色蛋三条判据 | 45 |
| `eggcdn-check` / `eggfallback-check` / `eggicon-check` | 蛋图 CDN / 兜底 / 补充表 | 8 / 9 / 18 |
| `copyable-check` | 内容可选中、可复制 | 30 |
| `pcscale-check` | PC 宽屏等比缩放 | 31 |
| `autonic-check` | 大块头 / 小不点自动识别 | 26 |
| `guide-step-check` | 使用引导步骤 | 12 |
| `hotupdate-check` | 热更新清单 / 覆盖层 / 体积 | 34 |
| `ux-check` | 结果页 UX | 50 |
| `topic-*` | 课题主表 / 完成判定 / 归属 / 名字折算 / 补条目 | 19+16+21+24+18 |
| `v114data-check` | v114 数据 | 40 |
| `petmodal-check` / `catfilter-check` / `compact-check` | 详情弹窗 / 分类筛选 / 导出体积 | 24 / 18 / 19 |
| `size-check` / `manual-size-check` / `encyfix-check` | 身高体重 / 手工表 / 图鉴修正 | 31 / 50 / 22 |
| `skill11/12/13-check` | 图鉴导出的旧格式兼容 | 25+29+14 |
| `grasstab-check` / `grassmode-check` | 草系徽章页签（含通知/提示音开关、状态栏与页签的草系数字口径、导航栏清空/重载） / 首页模式按钮 | 182 / 55 |
| **`pcapimport-check`** | **导入 PCAP + 实时抓包端到端**：静态守卫（搬走的函数不许裸引用 / 不许给 `processFrame` 加模式门）+ 解析落地 + 草系 hook + **E 段：逐包喂流（模式关着也要解析「已遇见」、不解析战斗数据、`shouldWaitForLog` 三取值、停止清本轮三样）+ **A14：写存储只许有一份实现** | 163 |
| **`bigstore-check`** | **结果页大导出恢复**：localStorage 空 + IndexedDB 有 → 必须渲染出来；草系「模式没开只显示已遇见」逐条断言（含反向）+「已遇见跟着导出文件走」+「大导出别被刷空」+「停止后用最全的那份重刷」+「F 段：导入大文件（配额不足）→ 摘要必须活下来」+ 紧凑导出的「盒子」不是 0 | 64 |
| **`strip-check`** | **上线包**：与 web/ 同步（逐文件 md5）、注释确实没了、**行为逐字节不变**、清单没过期、**上线脚本（.bat）自身也验** | 41 |
| **`androidbridge-check`** | **安卓端实时推流 + 游戏内悬浮提示**：静推流四步顺序 / 开关默认 / 通知按钮换成悬浮窗；**行为段**用假 `RocoNative` + 真实试炼包（按 32KB 分块喂 = LiveFeed 的推法）→ 悬浮窗 JSON 里「没遇见过」标红且与模块判定逐条一致 | 36 |

### ⚠ 安卓端：游戏内悬浮提示（`androidbridge-check`）

安卓 App 在**后台**（前台是游戏）→ 网页的 `Notification` 与页面元素玩家都看不见。
所以草系徽章「本次 3 选 1 是哪几只 / 哪只没遇见过」由**原生悬浮窗**画在游戏上面：

```
LiveFeed.kt（按偏移推 pcap 字节）→ window.__rocoPcapChunk → liveParser（与 PC 同一套）
                                                        ↓
                                   grass-trial 算出 picks + isNew
                                                        ↓
                     android-bridge 推 JSON → Overlay.kt 画「黑底白字，没遇见过标红」
```

- 内容格式：`{show,title,items:[{t,c}],sub}`，`c` 由网页定色（`r` 红 / `w` 白 / `y` 黄）——
  颜色判据留在网页侧，改配色不用重发 APK。
- ⚠ 悬浮窗 `FLAG_NOT_TOUCHABLE` + `FLAG_NOT_FOCUSABLE`（**绝不挡游戏操作**）；
  本 App 在前台时不显示（`onResume/onPause` 控制）。
- ⚠ 网页换页 / 重新抓包要 `liveStart(true)` **从头重放**（带 24 字节 pcap 全局头）；
  `pushed` 偏移由 `LiveFeed.attach()` 在 `onPageFinished` 里清零。
- ⚠ 本套件只验**网页那一半**（哪只没遇见过、什么时候推、推什么格式）——
  那也是最容易写错的一半。原生那一半靠 `compileDebugKotlin` + 真机。
- ⚠ 改了原生接口要 `HotUpdater.NATIVE_API_VERSION` 与 `gen-hot-manifest.js` 一起 +1
  （清单里的 `minNativeVersion` 会让**旧 APK 主动跳过更新**）。

### ⚠ 上线包（`web-dist/`）：注释不上线

`web/` 的注释里写的是判据、禁令、踩过的坑 —— 玩家 `view-source` 就能读到。
所以上线传的是 `web-dist/`（`strip-comments.js` 生成：去注释 + 去多余空白，-31%），
`web/` 保持带注释的源码不动。一条命令：根目录 `1-生成上线包.bat`。

`strip-check` 管这件事，五段：**A** 现场在内存里重去一遍注释、逐文件比 md5（过期就 FAIL，
和 `hotupdate-check` 的「忘跑清单」同一类）；**B** 产出里确实没有注释（JS/CSS 再压一遍无变化 = 幂等）；
**C** ⚠ 用真实抓包对拍 `exportJson`，要求 `web/` 与 `web-dist/` **逐字节一致**；
**D** 结构 / 图片 / `?v=` / 清单描述的是它自己；**E** 上线链路的三只 `.bat` 自身
（纯 ASCII / CRLF / 提到的脚本都存在 —— 见下）。

⚠⚠ **别把整批套件跑在上线包上**（`ROCO_WEB=<ROOT>/web-dist bash run-all.sh` 那条路**不要用**）：
上线包是**压缩过**的，而有一批套件是**读源码文本**做断言的（正则抠函数块、找 `\n.gt-bar{`、
数蛋组定义…），在压缩产物上必然失败 —— 那是脚本在看源码，不是在跑应用。
实测：行为型套件全绿（`bigstore` / `copyable` / `hotupdate` / `pcapimport` 的 B+C 段），
只有静态读源那十几个挂。所以上线包靠**本套件**验，源码靠**全量**验。

### ⚠ 三只 `.bat` 的硬约束（`strip-check` E 段）

`1-生成上线包.bat` / `2-核对线上.bat` / `1-生成清单.bat` 是这条链路上**唯一靠双击跑**的东西，
而 `.bat` 的内容有 cmd.exe 级别的硬约束，写坏了**不报错、只是行为怪**：

| 约束 | 为什么 |
|---|---|
| 内容**纯 ASCII** | cmd.exe 按系统 ANSI 代码页读；混进非 ASCII 会把**后面几行命令带偏**（不是只乱码一行） |
| 行尾**统一 CRLF** | 裸 LF 会让 `goto` / 多行块解析出岔子 |
| 提到的脚本名**必须真实存在** | ⚠ 真踩过：脚本写文件时把中文名写坏成 `2-...bat`，**肉眼看着像正常省略号**，一执行就是「找不到文件」 |

⚠⚠ 最后那条是 E 段最有价值的断言 —— 它当初能直接抓出那只写坏的 bat（已用负例验过：
`rem 2-...bat ...` 会命中、`Node.js` / `version.json` 这类不算）。

⚠ 另外 `2-核对线上.bat` **默认核对 `web-dist/`**（自动补 `--dir web-dist`，用户自己传了 `--dir` 就尊重用户的）：
线上放的是去注释的上线包，拿带注释的 `web/` 去比会把**每个文件**都报成「不同」——
那不是故障，是注释还在。以前双击它就是这个下场。（手工敲 `node verify-hot-site.js` 不带 `--dir` 时，
脚本会打一段「假警报」说明，别再按它的 ② 段去「修」。）

### ⚠ 草系提醒：通知 / 提示音是**两个独立开关**（`grasstab-check` H 段）

用户要「互不干扰也互不排斥，开哪个用哪个，也可以都开」→ 判据必须是两个独立布尔值，
不能写成二选一。状态落 localStorage：`ROCO_GRASS_NOTIFY` / `ROCO_GRASS_SOUND`（默认都关）。
⚠ **关的时候写 `"0"` 而不是删键**（`lsSet(k,"")` 是 `removeItem`，删了就与「从没设过」分不开）。
提示音走 `GT.SOUND_URL`（唯一真源，失败退回内置蜂鸣），开启时先放一次（顺便过自动播放策略）；
通知只在已授权时弹，**申请权限归「开启通知」那次点击**（首页不再自动弹 —— 那正是
「开启通知好像不能关闭」的来源）。按钮顺序：清空本轮 | 提示音 | 通知 | 停止抓包并保存。

### ⚠ 结果页停止保存「只有已遇见」（`pcapimport-check` A12/A13 + E2/E3）

| 根因 | 表现 | 修法 |
|---|---|---|
| 引擎的 `exportJson` **实时抓包期间不刷新**（新页面空串 / 老页面是上一次那份） | 首页草系模式写存储写进个空串 → 存储里一个字节都没有 → 结果页停止保存时三个源全空 → 存出 0.01MB 的「只有已遇见」残文件 | `CS.liveExportJson()`：为空时先 `buildExportFromLive()` 再取。⚠ **别在 `fullestExportJson()` 里调**（它会 `saveResult()`，把结果页那份小的盖进 localStorage） |
| 「收集完整」要四个面板全齐 | 只进试炼区不开面板 → 永远不会写 | 草系模式在实时监控里 `maybePersistGrass`：统计变了 **且** ≥60s 才写 |
| 首页没注册 `unload` → 返回走 **bfcache** | 结果页停了，首页按钮还停在「停止」 | `applyStoppedUi()` + `storage` 事件 / `pageshow(persisted)` |
| 「下发」是一轮的过程数据 | 停止后还挂着上一轮 | `GT.clearSpawned()`，在 `stopAndSave` 里**保存之后**清 |

### ⚠ 状态栏「盒子:0」/ 首页「0 只就绪」/ 导航栏「清空」（第 71 次修订）

| 症状（用户报的） | 根因 | 修法 |
|---|---|---|
| 「重载」加载 json 时状态栏**盒子显示 0** | `prettyJson` 判据是 `Array.isArray(d.full.pets)`，而**紧凑导出的 `full.pets` 是列式压缩对象**（不是数组）→ 掉进 `counts` 分支，那一支里 `boxes = 0` 是硬编码 | 像本工具导出的文件一律交给 `R.combinedToRaw()` 解回原始模型（与渲染同一份数据），解不出才退回 counts；加「文本→结果」记忆化 |
| 分类导航栏「草系徽章」显示 `2`（看不懂） | 徽标用的是 `st.newCount`（本轮下发里还没遇见过的只数），只在「模式开着 + 刚刷怪」时才有意义 | 改成**三个地区「已遇见」之和**，与状态栏同源（`grassSeenTotals()` 一处算、两处用） |
| 载入 json 后返回首页「查看结果 (0 只就绪)」 | 结果页**自己又写了一份** `persistExport`：不写 `EXPORT_SUMMARY`，且大导出走 IndexedDB 时会 `clearLocalExport()` 把摘要清掉 → 首页三档来源全空 | result-ui 一律委托 `CS.persistExport(rawText, d)`（它把摘要写在清完之后）；加静态守卫 A14「写存储只许一份实现」 |
| 状态栏缺少草系数字 | — | 「课题」后面追加 `草系徽章:已遇见和/需要和`；**没有草系数据时不加这一段** |

导航栏：删掉底部那块「当前页面未读取到数据」浮层（与「重载」重复、挡内容），
在「重载」左边加「清空」（清 localStorage **整库** + sessionStorage + IndexedDB，然后刷新；
先过一次确认弹窗，文案如实说「抓包服务不会被停掉」）。
⚠ 两个按钮装在 `.nav-right` 里，**别**给第二个按钮算 `right:5.2rem` 那种按文案宽度定的偏移。

### ⚠⚠ 「点开始获取也不自动停止」（`pcapimport-check` E 段）

两个根因，**都只在「模式关着 + 实时抓包」这条路发作** —— 而这条路以前一个用例都没有：
导入 pcap 会置 `importing`，**正好绕过**那道门，所以 B/C/D 段全绿也照样漏。

| 根因 | 表现 | 判据 / 修法 |
|---|---|---|
| `processFrame` 的包装上有 `if (active \|\| importing)` | 模式关着实时抓包时 `inspect()` 一次都不跑 → `lastLogAt` 恒 0 → 首页**干等满超时**（看着就是「不自动停止」）；导出里的 `grass` 只剩上次会话恢复来的旧数据 | **`inspect()` 无条件跑**；「只显示已遇见」由它内部管（`tryParseLog` 永远跑，`tryParseSpawn/Settle` 只在 `active` 时跑） |
| `autoStopping` 成功一次就不再清零 | 同一个文档里**第二轮再也不自动停止**（首页没注册 `unload` → 结果页按「返回」走 **bfcache**，JS 状态留着） | 开始抓包那一段把 `state.dataCollected` / `autoStopping` / `grassPersisted` / `grassKeepRunningHinted` 一起清 |

⚠ **喂法很关键**：E 段是**逐包 `liveParser.feed()`**（伴生服务推流的样子），
**不是 `parsePcapBuffer`** —— 后者会把 `importing` 置起来、正好把 bug 藏住。

### ⚠⚠ 会话密钥：不在同一页就永远解不开（`pcapimport-check` F 段）

AES 密钥只在**登录握手帧**（s2c、kind `1002`，`raw[23..39]` 16 字节）里下发一次，
而且**只发给当时那个会话**。但结果页 / 回首页那条会话是**中途接上流**的
（cap-bridge 每次连接只补发一次 pcap 全局头，**不重放历史**）→ 它永远等不到那个握手帧：

```
结果页 Roco.grassTrial.debug() → calls: 216 / noKey: 216 / decrypted: 0     ← 每一帧都被丢掉
```

引擎里那道门是 `if ("4013" !== t2 || !e.aesKey) return;` —— 所以**没有密钥 = 什么都不会解析**
（实时下发、其它页签实时更新、草系全空，都只是这一个原因的不同马甲）。

修法：`capture-session.js` 里的「密钥桥」

| 方向 | 做法 |
|---|---|
| 学到 → 存 | `CS.rememberSessionKey()`：遍历 `liveSession.flows`，有 16 字节密钥就写进 `ROCO_AES_KEY` |
| 没有 → 补 | `CS.patchFlowKey()`：把**原型**上的 `newFlow` 包一层，**新建的 flow 立刻带上**记住的密钥 |

⚠ 挂在原型上（不是挂 flow）：flow 是**收到第一个包时**才建出来的，等建完再补就已经漏掉几帧了。
⚠ 引擎自己的 1002 会**覆盖**补上去的那份，所以不用担心「一直用旧密钥」。
⚠ 每 700ms 一次「双向对表」（`keyBridgeTick`），`attachStream` / `attachLive` / `startCapture` 后也各补一次。
⚠ 排障看 `debug()` 里的 `hasKey` / `keyStored`：都 false = 这一轮**从头到尾没拿到过密钥**
（多半没在抓包期间重新登录）；`hasKey=false` + `keyStored=true` = 补丁没生效。
⚠ 界面上也要说清楚：首页实时监控 + 结果页草系页签都会提示「还没拿到会话密钥，请重新登录一次」。

### ⚠⚠ 「大导出（整份在 IndexedDB 里）」这条链路的三个坑

一份完整导出 **5.8MB > localStorage 5MB 配额** → **必然**改存 IndexedDB，而 localStorage 里
那份是空的（或被 `clearLocal()` 清掉）。再叠加「结果页的实时解析器是**中途接上流**的
（cap-bridge 只补发 pcap 全局头、不重放历史）→ 它一开始几乎是空的」，就长出三个真 bug：

| 坑 | 表现 | 判据 / 修法 |
|---|---|---|
| `bestExportJson()` **看不见 IndexedDB** | 结果页「停止抓包并保存」存出来的 JSON **只剩草系那点数据**（用户报的） | 新增 `CS.fullestExportJson()`：引擎 / localStorage / **IndexedDB** 三处挑精灵最多的（`bigstore-check` E 段有对照组：老函数挑到 0 只） |
| `pollLiveData()` 无条件 assignData | 结果页各页签「本来有数据、过几秒全空了」 | `richnessOf(d) * 2 < currentRichness()` 就不覆盖（等引擎追平；正常新增照旧采用） |
| `loadData()` 用 `hasData()` 当门 | 拆分键里盒子/蛋仓写成功、**精灵那份（5MB 级）写失败** → 页面停在「有盒子、精灵是空的」，**IndexedDB 那份永远读不到** | 门改成 `state.pets.length > 0`；`loadFromBigStore` 也只在「不比现在少」时才采用 |

⚠ 另外一个**必须**做的清理：`importPcapArrayBuffer()` 解析**之前**要清掉上一轮的
`EXPORT_JSON` / `PARSED_*` / `EXPORT_SUMMARY`（与「开始获取」那条路径同一套清单）。
因为大导出的回写**必然失败**，不清的话 localStorage 里那份**上一次的**会留下 ——
结果页 `loadData()` 是「先读 localStorage、读到就 return」，于是拿旧数据渲染，
还会把**旧文件里的草系状态**当成这次的导进去，把刚抓到的「下发 / 已击败」冲掉。

### ⚠ 「已遇见」跨文件的那条路（`pcapimport-check` D 段 / `bigstore-check` D 段）

草系「已遇见」不是引擎的解析结果 —— 它是抓包过程中**攒出来**的运行时状态（来自冒险日志帧）。
所以落盘时必须由 `buildCombinedExport` 主动附上（顶层 `grass`），否则文件里永远没有，
换台机器 / 重新载入 JSON 时「已遇见」就是空的（用户报过）。

- `pcapimport-check` D 段：真实试炼包 → `buildCombinedExport` 出来的文件里必须**有** grass，
  `combinedToRaw` 必须**带得回来**，`importState` 是**整份替换**且**空 payload 不许清掉本机已有**。
- `bigstore-check` D 段：结果页**只给一份带 grass 的紧凑导出**（不给 `ROCO_GRASS_LIVE`）——
  「已遇见」必须渲染出来，且**不能顺手把模式打开**。

⚠ 两个易踩点（都写成断言了）：
① 首页自动停止的等待判据必须用 `lastLogAt ≥ captureStartedAt`，**不能用 `hasLogData()`**
   —— 后者会从 localStorage 恢复成 `true`（上一轮会话的数据）→ 立刻放行 → 等于没等。
② `combinedToRaw` 有**两个分支**（新版 `full` / 老版 `collections`），`grass` 两个都要带回来；
   只改一个 = 老格式文件丢数据。

⚠ `strip-check` **不写盘也不删文件**（`stripProject({dryRun:true})` 在内存里产出）——
本机有「一次命令里批量删除超 50 个文件就拦」的安全策略，它要是再删一个临时目录，
就会和 `hotupdate-check` 的清理加起来顶爆配额、把两套一起拖挂（真踩过）。

### ⚠ 导入 PCAP 这条链路

用户点「导入本地 PCAP」走的是 `importPcapArrayBuffer()` —— 它和「抓包后停止」是**两条**
不同的代码路径，历史上只测过后者的边角。两个套件专门管它：

- `pcapimport-check`：**静态守卫**「函数从一个文件搬进另一个文件、调用点没改成 `CS.xxx`」
  这一类错（曾经漏掉 IndexedDB 兜底函数名 → `ReferenceError` → 导入流程整条中断、
  存储没写、结果页全空）；再加端到端：解析落 localStorage / 配额不足落 IndexedDB、
  **草系徽章在「导入 pcap」这条建会话的路径上也要 hook 上引擎**。
- `bigstore-check`：一份完整导出 **1~6 MB，装不进 localStorage 的 5MB 配额**，
  靠 IndexedDB 兜底 —— 结果页必须能从它恢复。造的就是「localStorage 空 + IndexedDB 有」。

两个套件都要 `jsdom` + **`fake-indexeddb`**（都在共享 `node_modules` 里；
`fake-indexeddb` 缺了就 SKIP，不计失败）：`npm i fake-indexeddb` 到
`C:/Users/Administrator/.workbuddy/binaries/node/workspace`。

### ⚠ 突变判定必须跑三个套件

`mutfilter-check`（源码级判据 + 界面）、`mutfilter-e2e`（真开 result.html 点筛选）、
`mutverify`（**与引擎对拍**）。前两个只验「自洽」，只有 `mutverify` 能验出「双方一致地错」。

⚠⚠ 语义铁律：**异色与炫彩不互斥** —— `mutation_type` 是位标志（bit0 异色 / bit3 炫彩），
`9` = 两者兼具（样本 59 只）。两个判定函数各自独立、筛选器是两个**独立开关**（状态是数组）、
两者的徽章**可以同现**。曾因写成互斥 + 单选，让 59 只异色精灵在炫彩筛选里整批消失。

## 探查型脚本（不做断言，别当验收看）

`scale-check.js`、`newpet-size-check.js` —— 只打印数据（宠物身高体重落在哪套刻度、
v114 新精灵覆盖情况），没有「通过/失败」计分，所以**不参与** `run-all.sh` 的统计。
需要时 `RUN_PROBES=1` 单独跑，看数据是否还合理。
