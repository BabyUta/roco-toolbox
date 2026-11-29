# 参与贡献 / Contributing

[English](./CONTRIBUTING.md) · **简体中文**

感谢你愿意花时间让这个项目变好。这份文档会告诉你**在这个仓库里干活要守的规矩**——
很多条是踩过坑才定下来的，照做能省大家时间。

---

## 一、开始之前

### 环境要求

| 工具 | 版本 | 用来干什么 |
|---|---|---|
| Python | 3.8+ | 跑 `cap-bridge`（抓包服务，只用标准库） |
| Node.js | 18+ | 跑检查脚本 / 生成热更清单 / 打包上线包 |
| Git | 任意 | 提交 |
| Windows | 10 / 11 | 抓包依赖 Winsock 原始套接字与驱动，**目前只支持 Windows** |

```bash
# 克隆
git clone <你 fork 后的仓库地址>
cd roco-toolbox-oss

# 一键起服务（需要管理员权限，抓包要用）
start-web.bat
```

起来之后：

- 网页：<http://127.0.0.1:8080/index.html>
- 抓包 API：<http://127.0.0.1:8765>

### 没有抓包环境也想改代码？

`web/` 是纯静态的，直接用任意静态服务器打开就能改 UI
（没有 cap-bridge 时「开始获取」会失败，但页面渲染、数据展示都能看）。

---

## 二、这个仓库的硬规矩

### 1. 源码必须可读

- **JS 不允许压缩 / 混淆**。提交前会是人能读懂的样子。
- 注释只写两件事：**这个文件是干什么的**、**新增数据要怎么加**。
  不要写「改了什么的流水账」，那属于 commit message。
- 数据与代码分离：**所有数据都在 `web/data/`**，一个分类一个文件；
  改数据不要碰 `web/js/engine.js`。

### 2. Windows 批处理文件必须纯 ASCII

`.bat` 的内容**只能是 ASCII**。cmd.exe 按系统 ANSI 代码页（cp936）读它，
UTF-8 的中文注释会乱码，并且**把后面几行命令一起带偏**。
路径含中文没关系（走 Unicode API），但**文件内容**不要放中文。

行尾用 **CRLF**。

### 3. 给用户看的话，不说行话

用户可见的文案（界面文字、更新记录、提示）**不要出现**：

- 脚本名 / 文件名 / 字段名 / 协议号
- 「重构」「兼容层」「指纹」「校验和」这类实现细节
- 面向维护者的说明

要写**玩家能感知的东西**，说人话，可以俏皮，但别 AI 味。

### 4. 临时文件不要放进 `web/`

`web/` 里的文件会被扫进上线包。调试产物、样本数据、中间文件，
请放仓库根目录或 `/tmp`，或者加到 `.gitignore`。

### 5. 改了 `js` / `css` 必须 bump 版本号

`web/index.html` 与 `web/result.html` 里引用资源带 `?v=`，
改完任意 js/css 要同步 bump，否则安卓 WebView 会继续用 HTTP 缓存里的旧文件。

```bash
node tools/checks/bump-v.js
```

### 6. 安卓端改原生接口，三处常量要一起 +1

`HotUpdater.NATIVE_API_VERSION`、PC 端 `gen-hot-manifest.js` 的同名常量、
`web/js/native-update-notice.js` 的 `NEED_NATIVE_API` —— 三处必须一致
（`tools/checks/nativeapi-check.js` 会拦）。详见 `android/README.md` 第七节。

⚠⚠ 尤其**不要顺手抬 `minNativeVersion`**：它是硬门禁，抬了之后旧 APK 会被整块冻结，
而且没有任何渠道把提示送进去（真踩过，见安卓 README 里的记录）。

### 7. 抓包样本与真实数据绝不入库

`*.pcap`、玩家存档导出、`_acquire/` 采集目录都**不要提交**。
`.gitignore` 已经挡了，别手动 `git add -f`。

---

## 三、提交前要跑什么检查

仓库里有 40+ 套检查脚本（`tools/checks/`），全量跑一遍约几分钟。

**只有碰了功能性代码才需要跑全量**：

```bash
bash tools/checks/run-all.sh
```

**只改文案 / 文字、没碰功能代码** → 跑相关的几套就够，别全量：

| 你改了什么 | 跑这些 |
|---|---|
| 数据文件 / HTML | `node tools/checks/hotupdate-check.js` + `node gen-hot-manifest.js` |
| 使用步骤文案 | 上面两个 + `node tools/checks/guide-step-check.js` |
| CSS | `copyable-check.js` + `pcscale-check.js` |
| 上线包 / `.bat` | `strip-check.js` |
| 精灵盒筛选 / 突变判定 | `mutfilter-check.js` + `mutfilter-e2e.js` + `mutverify.js` |

> 部分脚本需要 `NODE_PATH` 指向带 `jsdom` 的目录：
> ```bash
> export NODE_PATH=<你的 node_modules 路径>
> ```

判断标准：**全绿 = 每套「失败 0 项」**。

---

## 四、提交规范

用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：

```
<类型>(<范围>): <一句话说明>
```

| 类型 | 用途 |
|---|---|
| `feat` | 新功能 |
| `fix` | 修 bug |
| `docs` | 只改文档 |
| `refactor` | 重构（行为不变） |
| `perf` | 性能 |
| `test` | 测试 |
| `chore` | 构建 / 杂项 |

范围用目录或模块名，例如 `web`、`cap-bridge`、`audit`、`checks`。

**好例子**

```
fix(web): 草系徽章同名形态互相盖掉 —— 改走事件 → param1 → 精确形态 id
feat(cap-bridge): Npcap 不可用时自动回退 WinDivert
docs: 更新记录改成面向玩家的说法
```

**坏例子**

```
update
fix bug
改了index
```

Commit message 是写给**三年后翻历史的自己**看的，写清楚「为什么」比「做了什么」更重要。

---

## 五、Pull Request 流程

1. Fork 本仓库，从 `main` 切一个分支：`feat/你的功能` 或 `fix/问题简述`。
2. 改代码，按上面第三节跑检查。
3. 提交，PR 标题同样遵循 Conventional Commits。
4. PR 描述里写清楚：
   - **改了什么**
   - **为什么改**（关联 issue 更好）
   - **怎么验证的**（贴检查输出 / 截图）
5. 至少一个人 review 通过后合并。

### 什么样的 PR 会被拒绝

- 夹带了真实抓包、玩家存档、`_acquire/` 内容
- 压缩 / 混淆 JS
- 给界面加了面向开发者的文案
- 没有跑该跑的检查，或者输出一片红
- 一次 PR 塞进三四个不相关的功能

---

## 六、文档也在仓库里

- `README.md` / `README.zh-CN.md` — 项目总览、怎么用
- `android/README.md` / `android/README.zh-CN.md` — 安卓端原理、构建、用法
- `SECURITY.md` / `SECURITY.zh-CN.md` — 安全问题怎么报告
- `tools/audit/README.md` — 审计脚本怎么用
- `tools/checks/README.md` — 每套检查脚本管什么
- `cap-bridge/cap-bridge.py` 头部 — 抓包服务的工作流与启动方式

改完功能记得同步文档，**文档和代码一起变**才是完整的提交。
