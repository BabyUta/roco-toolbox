# RocoCapture · 洛克王国安卓抓包工具

[English](./README.md) · **简体中文**

> 本目录是同一个仓库里的**安卓端工程**。网页端源码在仓库根的 [`web/`](../web/)，
> 两边的解析层是同一份代码。

把 PC 端「Re洛克工具箱」的抓包能力搬到安卓手机上：**免 root**，抓本机游戏流量，
解析后直接看结果页 —— 与 PC 端的展示完全一致。

## 一、它怎么工作

PC 端与安卓端的**解析层是同一份代码**（`assets/web/js/engine.js`），只有抓包层不同：

```
PC 端： cap-bridge.exe（Npcap 旁路镜像）──┐
                                        ├─→ engine.js（TCP重组/密钥/AES/protobuf）
安卓端： VpnService + 用户态转发 ────────┘        → result.html
```

### 关键：安卓为什么必须做「转发」

这是与 PC 端**最本质的区别**，也是「一点抓包游戏就断网」的原因：

| | PC 端 Npcap | 安卓 VpnService |
|---|---|---|
| 工作方式 | **旁路镜像**：流量照常走网卡，我们只是多拿一份副本 | **接管转发**：被选应用的 IP 包被全部投递到 tun，内核不再替它转发 |
| 不转发会怎样 | 无影响 | **该应用直接断网** |

所以 `TunForwarder.kt` 必须把 tun 里的包真正送出去、再把回包写回来：

- **UDP** → 用一个被 `protect()` 的 `DatagramSocket` 转发（DNS 也走这条路）
- **TCP** → 用一个被 `protect()` 的 `Socket` 终结 TCP：自己维护客户端侧的
  seq / ACK / FIN 状态机，再回写伪造报文给游戏
- **ICMP** → 直接回 echo reply

`protect()` 让这些 socket 的流量绕过我们自己的 VPN，否则会无限循环。

抓包则是在**进出两个方向上**同时完成：游戏发出的原包 + 我们合成的回包都灌进
`PcapWriter`，得到与 PC 端等价的 pcap（4 元组一致、序列号连续）。

## 二、工程结构

```
RocoCapture/
├── app/src/main/java/com/roco/capture/
│   ├── MainActivity.kt        纯 WebView 外壳（界面全在网页里）+ JS 桥 + 本地保存 JSON
│   ├── CaptureVpnService.kt   VpnService：建立 tun、按应用过滤、启停转发
│   ├── TunForwarder.kt        用户态转发（TCP 状态机 / UDP 中继 / ICMP）
│   ├── LiveFeed.kt            实时把 pcap 字节推给网页（= 安卓版的 SSE，边玩边解析）
│   ├── Overlay.kt             游戏内悬浮提示（黑底白字，屏幕上方居中；没遇见过标红）
│   ├── Packets.kt             IPv4 / TCP / UDP / ICMP 报文解析与构造
│   ├── HotUpdater.kt          网页热更新（assets 兜底 + 远程覆盖层）
│   └── Diag.kt                应用内环形日志（供「诊断信息」弹窗展示）
├── app/src/main/assets/web/   ← ⚠ 不入库：PC 端 web-dist/ 的完整副本（含 engine.js）
│   ├── js/android-bridge.js   网页内的抓包卡片 + 删除 PC 专属区块 + 保存 JSON
│   ├── js/android-mobile.js   注入手机端适配样式（开关）
│   └── css/android-mobile.css 手机端适配样式
└── README.md（中英文各一份）
```

> **`assets/web/` 不入库**（见 `.gitignore`）：它是 PC 端上线包 `web-dist/` 的副本
> （约 2.8MB）。生成方法见[第六节](#六改完网页代码后)。

### 交互：全程在网页里

和 PC 版一样，**所有操作都在网页上**，没有原生按钮：

1. 打开 App → 直接是首页（`index.html`），页面顶部就是「抓包（免 root · VPN）」卡片
2. 点「**开始抓包**」→ 系统弹 VPN 授权 → 允许
3. 抓完点「**停止并解析**」→ 自动解析、把 JSON 存到手机、跳转 `result.html`

**抓包目标是固定的**：`com.tencent.nrc`（不再需要用户选应用）。
要换游戏改 `CaptureVpnService.TARGET_PACKAGE` 即可；启动前会校验是否已安装，没装会明确提示。

安卓端还**移除了 PC 专属区块**（cap-bridge 伴生服务状态栏、Npcap/WinDivert 驱动管理、
网卡与端口选择、实时字节监控）—— 安卓不需要用户启动任何伴生服务。

原生提供浏览器做不到的 6 件事（见 `android-bridge.js` 顶部注释）：
VPN 授权、抓包服务启停、把 pcap 字节以 `/pcap.bin` 交给页面、把解析结果 JSON 存到本地、
**把抓到的字节实时推给网页**（`LiveFeed`）、**游戏内悬浮提示 + 提示音**（`Overlay`）。

PC 浏览器打开同一份 `index.html` 时，`android-bridge.js` / `android-mobile.js`
检测不到 `RocoNative` 会**直接静默退出**，不影响 PC 端。

### 结果保存在哪

解析完成后会自动把 JSON 存一份到手机：

| 系统 | 位置 |
|---|---|
| Android 10+ | **「下载 / 多多工具箱 / 洛克王国_全部数据_xxx.json」**（文件管理器可见，无需任何存储权限） |
| Android 9 及以下 | 应用外部私有目录 `Android/data/com.roco.capture/files/多多工具箱/` |

保存的是与 PC 端一致的**紧凑合并格式**（体积小，且可被 V112 小程序导入）。
卡片上会显示完整保存路径。

### 手机 UI 适配

`css/android-mobile.css` 是安卓专属的适配层（由 `js/android-mobile.js` 在检测到
`RocoNative` 后注入，PC 完全不加载），解决三件 Android WebView 特有的问题：

- **关掉 WebView 的字体自动放大**（font boosting）—— 这是手机端版式错乱最常见的原因
- **点按目标加大到 ≥36px**；7 个 tab 改成横向滑动，不再换行占两行高度
- **弹窗在窄屏接近全屏且可滚动**；输入框加高、字号 ≥16px
- 另外做了吸顶导航、安全区、平板/横屏版心收敛

## 三、构建

已验证可用的组合（版本必须匹配，否则会编译失败）：

| 组件 | 版本 | 说明 |
|---|---|---|
| Gradle | **9.4.1** | 见 `gradle/wrapper/gradle-wrapper.properties` |
| AGP | **9.2.1** | 见顶层 `build.gradle.kts` |
| JDK | **JBR 21** | **不要用 Android Studio 自带的 JBR 25** —— Gradle 8.13+ 自带的 Kotlin DSL 编译器在 JDK 25 上直接崩（`IllegalArgumentException: 25.0.2`） |
| compileSdk | 37 | 对应已安装的 `platforms;android-37.0` |
| build-tools | 36.0.0 | |

> 为什么必须 AGP 9.x：Android 16 之后 SDK 引入次版本号，基础平台目录名带 `.0` 后缀
> （`platforms/android-37.0`）。AGP 8.x 的 `AndroidVersion` 没有次版本号字段，只会去找
> `platforms;android-37`，直接报 `Failed to find Platform SDK with path: platforms;android-37`。

### 方式 A：Android Studio（推荐）

1. `Open` → 选本仓库的 `android/` 目录
2. 等 Sync 完成（首次会下依赖）
3. 连手机 → `Run ▶`

### 方式 B：命令行

```bash
cd android
export JAVA_HOME=<你的 JBR 21 路径>
./gradlew --no-daemon --console=plain assembleDebug
```

产物：`app/build/outputs/apk/debug/app-debug.apk`（约 8.4 MB）

安装：`adb install -r app/build/outputs/apk/debug/app-debug.apk`
（或用 AS 的 Run 直接装到手机）

> `local.properties` 里 `sdk.dir` 必须用**正斜杠** `D:/sdk`。
> 写成 `D\:\sdk` 会被 Java Properties 解析成 `D:sdk`，报 `Invalid file path`。

## 四、使用

**顺序很重要**：必须先开始抓包，再登录游戏。

1. 手机装好 APK → 打开 App → 页面直接是抓包首页
2. 点「**开始抓包**」→ 系统弹 VPN 授权 → 允许
   （只有 `com.tencent.nrc` 走 VPN，其它 App 不受影响）
3. 切到游戏 → **重新登录** → 进大世界后打开 **背包 / 仓库 / 蛋仓 / 图鉴**，稍等片刻
4. 切回 App → 点「**停止并解析**」→ 自动保存 JSON 并跳结果页

> ⚠️ 会话密钥只在登录/进服务器时下发一次，**错过这个时机整个包都解不开**。
> 所以务必「先开抓包、再登录」。

### 游戏内悬浮提示（草系徽章）

安卓端 App 在**后台**（前台是游戏），网页里的 `Notification` 根本弹不出来 ——
所以草系徽章那套提示改由原生画在游戏上面：

1. 首页开「**🌿 草系徽章模式**」→ 点「开始抓包」→ 首次会让你授权「**显示在其他应用上层**」
2. 之后切到游戏，屏幕**上方居中**会出现一块黑底白字的提示：
   `本次选择：嘟嘟煲  画精灵  小绒茧★`
   - **没遇见过的精灵标红并带 ★**、已遇见的白色、非精灵选项（如「魔力之源」）黄色
   - 副行显示当前地区与「已遇见 x/y」
3. 没进关卡时不显示（不挂空面板）；停止抓包时自动收起；在看本 App 时也不显示
   （自己的页面里看得见，不用叠一层）

实现分两半，**都在网页侧算好内容**，原生只负责画：

| 谁 | 干什么 |
|---|---|
| `web/js/android-bridge.js` | 订阅 `grassTrial.onChange`，算出「哪几只 / 哪只没遇见过 / 副标题」，推 JSON 给原生 |
| `Overlay.kt` | 建 `TYPE_APPLICATION_OVERLAY` 悬浮窗，`FLAG_NOT_TOUCHABLE`（**绝不挡游戏操作**） |

> 悬浮窗要单独授权：`系统设置 → 应用 → 显示在其他应用上层`。
> 没给权限时 App 内会有提示，不给也不影响其它功能。

> ⚠ 悬浮窗由**首页**驱动（`android-bridge.js` 只挂在 index.html 上）：
> 所以在结果页期间切到游戏，悬浮窗不会更新 —— 回首页会自动接回来。
> 正常流程（首页开始抓包 → 切游戏）不受影响。

### 实时解析（边玩边看的前提）

PC 端靠 cap-bridge 的 SSE 把字节实时喂给引擎；安卓端原来只能「停止后一次性解析」。
现在 `LiveFeed.kt` 按偏移把新增的 pcap 字节（每 32KB 一块，base64 过 JS 桥）
推给 `window.__rocoPcapChunk`，网页再喂给**同一个** `liveParser` —— 两端解析代码完全一致。

- ⚠ 从偏移 0 推时要带上 24 字节 pcap 全局头（`PcapWriter.reset()` 后就在第 0 位）；
  网页换页 / 重新开始抓包时会 `liveStart(true)` 要求**从头重放**。
- ⚠ 一次只允许一条在途消息（背压）：网页解析跟不上时自动降速，不会灌爆 WebView 队列。

## 五、已知边界

- **必须选择目标应用**：`VpnService` 若不做应用过滤会把整机流量吞进 tun，
  我们的转发只覆盖 TCP/UDP/ICMP，其它协议会失效 → 表现为整机断网。
  因此代码里**不选应用就拒绝启动**（而不是退化成抓全部）。
- **TCP 转发是最小实现**：不做窗口缩放 / SACK / 选择性重传，也不做报文重传 ——
  丢包依赖对端重传。抓游戏数据足够，但不适合当通用 VPN 用。
- **不支持 pcapng**：引擎只认经典 pcap（magic `0xa1b2c3d4` 系列），
  用其它抓包 App 导出的文件请选 pcap 格式。
- **首次启动会请求通知权限**（前台服务需要）。

## 六、改完网页代码后

`assets/web/` 是 PC 端**上线包 `web-dist/`** 的副本（去注释后的那份，与线上清单逐字节一致）。
PC 端改了网页后：

```bash
# ① PC 端先重建上线包（去注释 + 生成两份清单）
cd <仓库根目录>
1-生成上线包.bat        # 或 node strip-comments.js && node gen-hot-manifest.js web-dist

# ② 同步进安卓工程（⚠ 先删再拷，只覆盖不清理会留下已删除的旧文件）
SRC="<仓库根目录>/web-dist"
DST="android/app/src/main/assets/web"
rm -rf "$DST" && cp -rf "$SRC"/. "$DST"/

# ③ 核对逐文件一致（必做 —— 不一致会影响 App 首次启动的差量判断）
diff -rq "$SRC" "$DST"

# ④ 重新构建 APK
```

⚠ **为什么必须和线上清单一致**：`HotUpdater` 拿远程 `version.json` 里的 md5 与
**内置清单**（`assets/web/version.json`）比对，相同就不下载。内置那份如果不是同一个
版本，App 首次启动会把整包（约 1MB）重下一遍。

⚠ `android-bridge.js` / `android-mobile.js` 的**真源都在 PC 端 `web/js/`**，
不要只改 `assets/web/` 里的副本（下次同步会被覆盖）。

## 七、改了原生接口怎么办

1. `HotUpdater.NATIVE_API_VERSION` **+1**
2. PC 端 `gen-hot-manifest.js` 里同名常量 **+1**
3. PC 端 `web/js/native-update-notice.js` 的 `NEED_NATIVE_API` **+1**
   （三处必须一致；`tools/checks/nativeapi-check.js` 会拦住不一致）
4. 重新生成清单并上传
5. 新原生方法在 `web/js/android-bridge.js` 里用时，照旧 `typeof` 判断（老 APK 上安静降级）

⚠⚠ **不要跟着抬清单里的 `minNativeVersion`** —— 它是**硬门禁**：一旦 > 本机
`NATIVE_API_VERSION`，`HotUpdater` 会整块 return、一个文件都不下，只把理由写进
`lastResult`，而旧 APK 的界面**没有任何地方读它** → 用户那边就是「App 打开跟以前
一模一样，什么都不提示」。更死的是更新被自己挡住后，就再**没有渠道**把提示送进去。

> 📌 真踩过（2026-09-29）：两个常量一起抬到 2，所有旧 APK 被静默冻结，
> 连数据 / 样式 / UI 修复都拿不到。用户原话：**「安卓端热更好像失效」**。
> 现在 `minNativeVersion` 固定为 1（只在「网页在旧原生上打开就白屏」时才该抬，
> 且那时必须同时发新 APK）。

「请更新 App」改由**网页**来说：`web/js/native-update-notice.js` 读
`RocoNative.getHotStatus()` 的 `nativeApi`，和自己的 `NEED_NATIVE_API` 比，
不够就在**首页顶部**挂横幅（带下载页按钮 + 复制网址）+ 一行常驻的热更状态读数
（带「检查更新」按钮）。前提是旧 APK **能收到这份网页** —— 也就是 `minNativeVersion` 必须是 1。

⚠ 因此**网页侧不许裸用新原生方法**：要么 `typeof x.y === "function"` 探测后调用，
要么它是「所有已发出 APK 都有」的老方法（`nativeapi-check.js` 里有白名单）。
破坏这条，旧 APK 上就会直接报错。
