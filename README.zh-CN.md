# Re洛克工具箱 · Roco Kingdom Toolbox

<div align="center">

**把洛克王国的抓包数据，变成你能读懂的图鉴**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows-blue.svg)](#)
[![Python](https://img.shields.io/badge/python-3.8%2B-blue.svg)](#)
[![Node](https://img.shields.io/badge/node-18%2B-green.svg)](#)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)

[English](./README.md) · **简体中文**

</div>

---

## ⚠️ 免责声明与数据来源（请先读这一节）

这个项目**仅供学习、技术研究与个人数据备份使用**。在使用前请理解：

1. **本项目不提供任何作弊功能。** 它只做三件事：抓包、解密、把数据渲染成可读界面。
   它不修改游戏文件、不注入进程、不代你操作游戏。
2. **使用第三方工具抓取游戏流量，可能违反游戏的服务条款。**
   运营方可能因此采取账号措施——我们在开发过程中就收到过临时封禁通知。
   **是否使用、如何使用，由你自己决定并自负后果。**
3. **数据来源于对游戏客户端的分析。** 仓库里的图鉴、技能、身高体重、课题等数据表，
   是通过**解析游戏客户端配置表**并整理生成的（生成脚本见 `tools/audit/`），
   随仓库分发，**不包含任何受版权保护的原始资源**。
4. **图片全部走官方 CDN。** 仓库不打包游戏图片，避免侵犯著作权；
   少量无官方 CDN 的图标由脚本按需补齐。
5. 本项目与游戏开发商**无任何关联**，也不是官方工具。

如果你代表游戏厂商并认为本仓库存在问题，请通过
[SECURITY.md](./SECURITY.md) 里的方式联系，我们会积极配合处理。

---

## ✨ 功能

### 抓包与解密

- **三种抓包引擎，自动择优**：系统 Raw Socket（零驱动零安装）→ Npcap（已装就用，质量最好）
  → WinDivert（兜底）。引擎选择逻辑见[下面](#-抓包引擎为什么这么选)。
- **完整协议栈自研**：TCP 重组 → AES-128-CBC 解密 → protobuf 解析 → 业务聚合，
  全部在 `web/js/engine.js` 里，跨平台纯 JS。
- **实时推送**：抓到包后通过 SSE 把字节流推给页面，页面边收边解析。

### 数据展示（结果页 7 个页签）

| 页签 | 内容 |
|---|---|
| 精灵盒 | 全部精灵 + 搜索 / 筛选 / 异色 / 炫彩**双独立开关** / 形态标签 |
| 蛋仓 | 普通蛋 / 巢穴蛋 / **异色蛋**（三判据识别，不靠名字） |
| 咕噜球 | 球种统计与名字补全 |
| 果实 | 果实收集情况 |
| 装扮 | 时装 / 装扮清单 |
| 课题 | 11 个类别（捕捉 / 天分 / 进化 / 亲密度 / 果实 / 炫彩 / 异色 / 形态 / 首领 / 奖牌 / 技能），468 只精灵 / 2351 条任务 |
| 草系徽章 | 草系试炼进度，**按精确形态 id 判定**（同名形态不会互相盖掉） |

### 其他

- **身高体重可视化**：大块头 / 小不点自动识别（只看体重，≤2 小不点、≥98 大块头）
- **导出**：一键导出 JSON，可再次导入
- **安卓端**：同一套网页跑在 App 的 WebView 里，免 root 的 VPN 抓包、边玩边解析，
  原生悬浮提示 + 提示音。源码与文档见 [`android/`](./android/)（Kotlin，中英文文档）
- **热更新**：`manifest` 指纹 + HTML 内 `?v=` 双保险，改完即生效

---

## 🚀 快速开始

### 方式一：一键启动（推荐）

```bat
右键 start-web.bat  →  以管理员身份运行
```

脚本会自动：

1. 找到 Python（依次试 `where python`、常见安装路径）
2. 启动 `cap-bridge`（抓包 API，`127.0.0.1:8765`）
3. 起一个静态服务器托管 `web/`（`127.0.0.1:8080`）
4. 打开浏览器到 <http://127.0.0.1:8080/index.html>

> **为什么需要管理员权限**：抓包要在内核态收包。
> 用 Raw Socket 方案时同样需要。

### 方式二：分开起

```bash
# 终端 1：抓包服务
python cap-bridge/cap-bridge.py

# 终端 2：网页
python -m http.server 8080 --directory web
```

然后浏览器打开 <http://127.0.0.1:8080/index.html>。

### 环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| Windows | 10 / 11 | 目前只支持 Windows（依赖 Winsock 与驱动模型） |
| Python | 3.8+ | `cap-bridge` **只用标准库**，零第三方依赖 |
| Node.js | 18+ | 跑检查脚本 / 生成清单 / 打包上线包 |
| 浏览器 | Chrome / Edge | 需要支持 SSE 与 Web Crypto |

---

## 🎮 使用流程

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│ 1. 选网卡    │ ──▶ │ 2. 开始获取  │ ──▶ │ 3. 进游戏    │ ──▶ │ 4. 停止获取  │
│  (默认 8195) │     │  然后登游戏  │     │  在大世界等  │     │  自动解析    │
└──────────────┘     └──────────────┘     └──────────────┘     └──────────────┘
```

| 步骤 | 要点 |
|---|---|
| 1 | 挑你正在上网的网卡；端口默认 `8195`，网页会自动选中默认网卡 |
| 2 | **先点「开始获取」，再登录游戏** —— AES 密钥只在登录握手帧里下发一次，错过就整条会话解不开 |
| 3 | 进游戏后在大世界等一会，看到「数据收集完成」提示 |
| 4 | 回网页点「停止获取」，自动解析并跳到结果页 |

### 抓包引擎为什么这么选

| 引擎 | 要不要装驱动 | 会被安全软件拦吗 | 能否实时 | 授权 |
|---|---|---|---|---|
| **Raw Socket（主）** | **不需要** | **不会**（用系统自带 `tcpip.sys`） | 能 | 无 |
| Npcap（已装就用） | 需要 | 不会（EV + WHQL 签名） | 能 | 免费版禁再分发、限 5 台 |
| WinDivert（兜底） | 不用装 | **大概率被拦**（BYOVD 黑名单） | 能 | LGPLv3 |

- **WinDivert 为什么只是兜底**：`WinDivert64.sys` 是知名 BYOVD 驱动，
  火绒 / 360 / 电脑管家都把它列在「漏洞驱动拦截」黑名单里，一加载就被拦。
- **Npcap 为什么不自动装**：`wpcap.dll` 只是用户态外壳，真正收包的是内核态 `npf.sys`，
  Windows 不允许用户态程序直接加载 `.sys`，**必须安装**。
  而免费版 Npcap **不支持静默安装**（`/S` 只有 Npcap OEM 才有），
  且**明确禁止再分发**。所以本项目**不捆绑也不自动安装 Npcap**——
  机器上有（装了 Wireshark / Nmap）就优先用，没有就用零驱动方案。

---

## 📁 目录结构

```
roco-toolbox-oss/
├── start-web.bat            ← 一键启动（需管理员权限）
├── README.md / CONTRIBUTING.md / SECURITY.md / LICENSE
│
├── web/                     ← 网页端源码（带注释；浏览器打开这里调试）
│   ├── index.html           ← 抓包主页
│   ├── result.html          ← 结果查看页（7 个页签）
│   ├── web-bridge.js        ← 浏览器 ↔ cap-bridge 通信桥
│   ├── about.html / robots.txt / sitemap.xml
│   ├── css/
│   │   ├── style.css        ← 全站样式（含 CSS 变量）
│   │   └── android-mobile.css ← 仅安卓端（由 android-mobile.js 注入）
│   ├── js/                  ← 只剩代码，全部被页面加载，无冗余
│   │   ├── shim.js          ← uni-app → 浏览器适配层
│   │   ├── engine.js        ← ★ 抓包 / 解密 / protobuf / 聚合（纯 JS，跨平台）
│   │   ├── data-patch.js    ← 数据补丁层：只用这些数据干活
│   │   ├── capture-session.js ← 跨页抓包会话状态（localStorage / IndexedDB）
│   │   ├── index-ui.js      ← 主页 UI
│   │   ├── result-ui.js     ← 结果页 UI（7 tab + 搜索 + 筛选）
│   │   ├── grass-trial.js   ← 草系徽章解析
│   │   ├── app-menu.js      ← 右上角菜单（两页共用）
│   │   ├── android-bridge.js   ← 安卓原生桥（PC 端自动跳过）
│   │   ├── android-mobile.js   ← 安卓端样式注入
│   │   └── native-update-notice.js
│   ├── data/                ← ★ 所有数据都在这里，改数据只动这个目录
│   │   ├── client-config.js        ← 解包整理出的配置表（技能名 / 身高体重 / 蛋组）
│   │   ├── encyclopedia-patch.js   ← 图鉴补齐（生成）
│   │   ├── encyclopedia-fixes.js   ← 图鉴字段人工修正
│   │   ├── size-weight-patch.js    ← 身高体重（生成）
│   │   ├── size-fixes.js           ← 身高体重手工补录表
│   │   ├── topic-tasks.js          ← 课题任务表（生成）
│   │   ├── topic-skill-tasks.js    ← 技能类课题的技能表
│   │   ├── topic-meta.js           ← 课题类别 / 说明 / 奖励
│   │   ├── grass-trial.js          ← 草系试炼数据
│   │   ├── egg-icons.js / yise-sprites.js / gulu-ball-names.js
│   │   ├── glass-colors.js         ← 炫彩色卡配色
│   │   └── changelog.js            ← 面向玩家的更新记录（页内弹窗展示）
│   └── static/              ← 本地图标 / 赞赏码等（图片主体走官方 CDN）
│
├── cap-bridge/              ← 抓包服务（Python，只用标准库）
│   ├── cap-bridge.py        ← ★ 源码（工作流与引擎优先级见文件头注释）
│   ├── cap-bridge.spec      ← PyInstaller 配置（想打 exe 看这个）
│   ├── runtime_hook_cleanup.py ← 退出时静默清理 _MEI 临时目录
│   ├── icon-source.png / cap-bridge.ico
│   └── windivert_lib/       ← ⚠ 不入库：WinDivert 驱动二进制，请自行从官网下载
│
├── android/                 ← 安卓端（Kotlin，免 root；VPN 抓包 + 悬浮提示 + 热更新）
│   ├── app/src/main/java/com/roco/capture/   ← 9 个 Kotlin 文件（约 2.8k 行）
│   ├── app/src/main/assets/web/              ← ⚠ 不入库：web-dist/ 的副本，按 android/README.md 第六节生成
│   └── README.md / README.zh-CN.md           ← 原理 / 构建矩阵 / 用法 / 已知边界
│
├── tools/
│   ├── checks/              ← 40+ 套检查脚本（改完必跑，见下）
│   └── audit/               ← 数据生成与协议审计脚本
│
├── gen-hot-manifest.js      ← 热更新清单生成（可带目录参数）
├── strip-comments.js        ← 去注释：web/ → web-dist/
├── verify-hot-site.js       ← 核对线上文件与清单是否一致
├── 1-生成上线包.bat          ← 【上线前跑】去注释 + 生成两份清单
├── 1-生成清单.bat            ← 只重算 web/version.json
└── 2-核对线上.bat            ← 【传完跑】核对线上（默认 --dir web-dist）
```

> **不入库的东西**（见 `.gitignore`）：`*.pcap`、玩家存档导出、`_acquire/` 采集目录、
> `web-dist/` 构建产物、`cap-bridge/build` 与 `dist`、`*.exe` / `*.sys` 驱动二进制、
> `.idea/`、下划线开头的调试页，以及 `android/app/src/main/assets/web/`
> （由 `web-dist/` 生成的副本）。

---

## 🔌 cap-bridge 本地 API

`cap-bridge` 无窗口后台运行，只暴露本地 HTTP API（默认 `127.0.0.1:8765`），
网页通过它装/卸驱动、检查状态、抓包。

| 端点 | 方法 | 作用 |
|---|---|---|
| `/api/health` | GET | 服务是否启动成功 + 当前可用的抓包引擎 |
| `/api/devices` | GET | 枚举网卡；每张带 **`default`** 字段（系统当前上网那张，网页据此自动选中） |
| `/api/driver/status` | GET | 查询 Npcap / WinDivert 驱动安装状态 |
| `/api/driver/install` | POST | 安装驱动，body `{"type":"npcap"}` 或 `{"type":"windivert"}` |
| `/api/driver/uninstall` | POST | 卸载驱动，body 同上 |
| `/api/start` `/api/stop` | POST | 开始 / 停止抓包 |
| `/api/stream` | GET | **SSE** 推 pcap 字节流给页面 |

抓包需要管理员权限；驱动安装 / 卸载同样需要。

---

## 📱 安卓端

仓库里同时包含安卓 App（`android/`，Kotlin，约 2.8k 行）：它复用**与 PC 端完全同一份
解析层**（`web/js/engine.js`），只把抓包层换掉：

```
PC 端： cap-bridge.exe（Npcap 旁路镜像）──┐
                                        ├─→ engine.js → result.html
安卓端： VpnService + 用户态转发 ────────┘
```

原生提供了浏览器做不到的几件事：VPN 授权、抓包启停、把 pcap 字节交给页面、
把结果 JSON 存到手机、**实时把字节推给网页**（边玩边解析）、
**游戏内悬浮提示 + 提示音**（草系徽章面板由原生画在游戏上面——App 在后台时
网页的 `Notification` 根本弹不出来）。

构建前有两件事必须知道：

- **`android/app/src/main/assets/web/` 不入库** —— 它是 PC 端上线包 `web-dist/` 的副本。
  按 [`android/README.md` 第六节](./android/README.md#6-after-changing-web-code) 生成并同步；
  它必须与线上清单**逐字节一致**，否则 App 首次启动会把整包重下一遍。
- **JDK 用 JBR 21，不要用 Android Studio 自带的 JBR 25** —— Gradle 8.13+ 自带的
  Kotlin DSL 编译器在 JDK 25 上直接崩。

完整内容（为什么必须做转发、TCP 状态机、构建版本矩阵、悬浮窗权限、
`minNativeVersion` 硬门禁的坑）见
[`android/README.md`](./android/README.md)（English）与
[`android/README.zh-CN.md`](./android/README.zh-CN.md)（中文）。

---

## 📊 数据从哪来

| 数据 | 来源 | 生成脚本 |
|---|---|---|
| 技能 id → 名称 | 解析游戏客户端配置表 | `tools/audit/gen-client-config.js` |
| 图鉴补齐 / 身高体重 | 客户端配置表 + 官方公开数据交叉整理 | `tools/audit/gen-client-config.js`、`tools/audit/gen-grass-trial.js` |
| 课题任务表 | 客户端配置表整理 | 同目录生成脚本 |
| 草系试炼 | 抓包事件 + 配置表 | `tools/audit/gen-grass-trial.js` |

几条硬规矩：

1. **加载顺序不能乱**：`engine.js` → `data/*` → `data-patch.js` → UI 脚本。
2. **标「生成」的文件别手改**，下次生成会覆盖；官方数据查不到的写对应的 `*-fixes.js`。
3. 生成脚本默认从环境变量 `ROCO_UNPACK` 指向的目录读配置表，
   **你不需要有解包环境也能用仓库里已有的数据**。

---

## 🛠️ 开发

### 跑检查

仓库有 40+ 套检查脚本，覆盖样式、数据一致性、热更清单、图文回源、
精灵盒筛选、安卓桥接等。**只有碰了功能性代码才需要跑全量**（约几分钟）：

```bash
bash tools/checks/run-all.sh
```

只改文案 / 文字时，跑相关的几套就够：

| 改了什么 | 跑这些 |
|---|---|
| 数据文件 / HTML | `hotupdate-check.js` + `gen-hot-manifest.js` |
| 使用步骤文案 | 上面两个 + `guide-step-check.js` |
| CSS | `copyable-check.js` + `pcscale-check.js` |
| 上线包 / `.bat` | `strip-check.js` |
| 精灵盒筛选 / 突变判定 | `mutfilter-check.js` + `mutfilter-e2e.js` + `mutverify.js` |

判断标准：**全绿 = 每套「失败 0 项」**。

部分脚本需要 jsdom：

```bash
export NODE_PATH=<你的 node_modules 路径>
```

### 改完 js / css 要 bump 版本号

```bash
node tools/checks/bump-v.js
```

它会同步 `index.html` / `result.html` 里的 `?v=`，以及安卓端样式版本号。
不 bump 的话安卓 WebView 会继续用 HTTP 缓存里的旧文件。

### 构建上线包

```bash
1-生成上线包.bat
```

做三件事：`web/` 去注释 → 生成 `web-dist/version.json` → 刷新 `web/version.json`。
**上传的是 `web-dist/`，不是 `web/`**（后者带注释）。传完跑 `2-核对线上.bat` 确认没漏。

### 想打 cap-bridge 的 exe

```bash
pip install pyinstaller
pyinstaller cap-bridge/cap-bridge.spec
```

---

## 🗺️ 路线图

已经跑通、但还没并进主线的探索（按数据完整度排）：

- [ ] **这只精灵在哪抓**：抓包里已解出「地图精灵遭遇表」（地图 id + 122 条
      `{精灵 id, 唯一码, 数量/等级}`），多跑几张图就能攒成地图图鉴
- [ ] **战报复盘增强**：总结帧里有双方全队终局血量，另有疑似「双方造成伤害」的字段待游戏内对照
- [ ] **游戏活动日历**：抓包里能读到活动列表（月幕下的决斗 / 观赛竞猜 / 重逢七日签到…）
- [ ] **实时称号 / 成就**：抓到过「战神」「愚钝并非罪恶」等称号文本，进度字段待定位

贡献方式见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

---

## 🤝 贡献

欢迎 PR。请先读 [CONTRIBUTING.md](./CONTRIBUTING.md)——
里面写了这个仓库的硬规矩（源码不许压缩、bat 必须纯 ASCII、用户可见文案不说行话、
抓包样本绝不入库等），照着做能省掉一轮 review。

安全问题请按 [SECURITY.md](./SECURITY.md) 私下报告，不要开公开 issue。

---

## 📄 许可证

[MIT](./LICENSE)

这意味着你可以自由使用、修改、分发、商用，只需保留版权声明与许可证文本。
**但请自行承担使用风险**（见开头的免责声明）。

---

## 🙏 致谢

- 参考了社区里其他抓包解析工具的思路
- 抓包引擎优先复用系统自带能力，Npcap / WinDivert 均为可选第三方组件
- 感谢每一位提 issue、报 bug、贡献代码的人

---

<div align="center">

**如果这个项目对你有用，点个 Star 就是最好的鼓励。**

</div>
