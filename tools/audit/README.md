# tools/audit —— 用「解包的官方配置表」给项目数据查漏补缺

这一目录管的是**另一条数据来源**：解包出来的游戏客户端配置表。

| 目录 | 数据来源 | 说明 |
|---|---|---|
| `web/data/encyclopedia-patch.js` / `size-weight-patch.js` | 小程序 v114 | 早先的官方数据源，生成脚本在 `D:/tmp/roco/` |
| `web/data/client-config.js` | **解包的客户端配置表** | 本目录生成，更新更全 |

---

## 数据从哪来

解包目录（**不在本仓库内**，是外部产物）：

```
D:/项目/roco解密/洛克王国世界_解包/
├── 汇总/      导出的总表（精灵 / 道具 / 技能 / 时装 / 蛋 / 进化链 …）
├── 配置表/    868 张表，每张 .json + .csv
├── 文件清单/  包内 100 万条文件条目
└── 说明.md    解包方法与字段含义（先读这个）
```

环境变量 `ROCO_UNPACK` 可覆盖路径。游戏版本记在 `web/data/client-config.js` 的
`R.CLIENT_CONFIG_VERSION` 里（当前 **1.111.0.152**）。

⚠ 目录**不在仓库里**是故意的：体量大、且属于外部产物。本目录只**只读引用**，
不改游戏任何文件。

---

## 脚本

```bash
NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules \
D:/…/node.exe tools/audit/audit.js          # 全量缺口审计（只打印，不写文件）
D:/…/node.exe tools/audit/gen-client-config.js  # 生成 web/data/client-config.js
D:/…/node.exe tools/audit/gen-client-config.js --dry   # 只看统计，不写
D:/…/node.exe tools/audit/verify.js         # 验证补丁真的生效（44 项断言）
D:/…/node.exe tools/audit/e2e-page.js       # 真开 result.html 确认页面上生效（11 项）
D:/…/node.exe tools/audit/probe-skill.js    # 技能名缺口探查
D:/…/node.exe tools/audit/probe-misc.js     # 蛋组 / 球 / 装扮 / 蛋 缺口探查
D:/…/node.exe tools/audit/probe-capture.js  # 从抓包看球名 / 装扮名的真实缺口
D:/…/node.exe tools/audit/probe-medal.js    # 抓包里的奖牌 / 徽章
D:/…/node.exe tools/audit/pcap-doctor.js    # ★ 抓包体检：这次抓包比基线多了什么
D:/…/node.exe tools/audit/probe-trial-log.js <pcap>      # ★ 草系试炼 / 冒险日志「有没有」
D:/…/node.exe tools/audit/probe-trial-decode.js <pcap> --save   # ★ 「是什么」+ 导出 JSON
D:/…/node.exe tools/audit/probe-battle.js <pcap> [pcap...]      # ★ 这份包里「有没有对战数据」
```

`verify.js` 与 `e2e-page.js` 已并入 `tools/checks/run-all.sh`（解包目录不存在时自动 SKIP）。

| 文件 | 作用 |
|---|---|
| `lib.js` | 公共加载器：读项目 web/ 生效数据 + 读官方 CSV；**`isPetId` 判据也在这里** |
| `audit.js` | 全量缺口审计（身高体重 / 异色 / 图鉴 / 课题 / 技能 / 蛋 / 蛋组 / 咕噜球） |
| `gen-client-config.js` | 生成 `web/data/client-config.js` |
| `verify.js` | 补丁生效验证 |
| `e2e-page.js` | 页面端到端验证 |
| `pcap-doctor.js` | 抓包体检（见下一节） |
| `probe-trial-log.js` | 草系徽章试炼 / 冒险日志：**有没有**（扫特征 id） |
| `probe-trial-decode.js` | 把命中的载荷**解码**并与官方表交叉比对（见下一节） |
| `probe-battle.js` | 这份抓包里**有没有对战数据**（主判据 = 回合单位列表帧，PVP/试炼通用；草系三件套只对草系有效） |
| `probe-*.js` | 特定域的缺口探查（只打印） |

---

## 抓一份新数据：先抓包，再体检

**要验证「某个界面的数据服务器到底发不发」**（例：草系徽章试炼 → 冒险日志里的精灵足迹），
流程是「抓 → 体检 → 对比」，别靠猜。

### ① 抓包（⚠ 顺序错了整份作废）

**用什么抓**：`tools/pcap-cap/`（独立的界面小工具，只要「开始/停止」两个按钮，
见该目录的 README）。也可以继续用 cap-bridge，但那个是给网页用的，抓包分析用不上它那些功能。

```
开 pcap-cap（**以管理员身份运行**） → **开始抓包** → 启动/登录游戏 → 进游戏
  → 打开目标界面翻一翻 → 停止抓包
```

⚠⚠ **必须先开始抓包、再登录游戏** —— AES 会话密钥只在**登录握手**（kind `1002`，s2c）
下发一次；中途才开始抓的话，所有 `4013` 载荷一个都解不开，这份抓包等于白抓。
（`pcap-doctor.js` 检测到这种情况会直接提示。）

### ② 体检

```bash
node tools/audit/pcap-doctor.js D:/我的捕获.pcap
```

它会拿仓库自带的三份样本当基线，然后**只报新东西**。检查四层：

| 层 | 看什么 |
|---|---|
| ① 传输层 kind | **包含引擎不处理的 kind**（引擎只认 `4013` / `1002`） |
| ② 引擎事件类型 | `player.profile` / `pet.snapshot` / … 这 11 种 |
| ③ 解密载荷普查 | AES-128-CBC + **全零 IV**，密钥取自 `1002` 帧 |
| ④ **物种 id 探针** | 载荷里找 `0x78 <varint ∈ 3000..5999>`（字段 15 = `base_conf_id`）。宠物快照命中 40~70；**冒险日志若真到了，那是一份 657 只的清单 → 命中数会明显高一大截** |

**怎么读结论**：
- 冒出新 kind / 新事件类型 → 服务器确实为那个界面单独发了数据（拿到线索了）。
- 什么都没变 → 服务器没为它单独下发，或复用了已有快照。
- 出现「物种命中 > 200」的载荷 → 高度可疑就是那种大清单，值得进一步解。

⚠⚠ **`pcap-doctor.js` 的「新载荷指纹」会假阳性，别当真判据。**
指纹 = `方向|len/4096 的档位|形状`，所以「登录帧大了 3 KB」就会从 `|148944` 跳到 `|151552`、
被报成「新东西」；`hits>20` 这个阈值也会让同一类载荷在 `flat` / `list` 之间反复横跳。
**跨抓包对照要按「形状 + 特征 id」比**（见下一节），**只比带宽分档会得出错误结论**。

⚠⚠ **别拿「数值区间」当 id 判据。** 曾按 `100001~101495` 判出「147 个试炼条目 id」，
实际 `100xxx` 是**背包 / 咕噜球**的 id 段（`100287` 可可果球）—— 与试炼毫无关系。
**必须去配置表里逐个查证 id 归属**（用 `lib.js` 的 `table()` 查，别靠范围猜）。

⚠ 脚本**只读**，不写任何文件、不改 `web/`。

### 已知的坑：`4013` 是共用通道

所有游戏流量（移动 / 聊天 / 战斗 / 其他玩家）都走 `4013`，引擎只挑它认识的结构解析。
所以**「引擎没解析」不等于「服务器没发」** —— 这正是需要 `pcap-doctor.js` 第 ③④ 层的原因。

---

## 铁律（踩过的坑）

1. **生成器必须跳过自己的产出**。
   `A.loadProject({ skip: ['client-config.js'] })` —— 否则会拿「已打过补丁的数据」当基线，
   算出「补 0 条」再把空补丁写回去，**等于把自己的输出清空**。这个坑真踩过。

2. **官方表也用 `[10,100]` 当「没数据」的占位值**。
   光判「上限 > 下限」不够 —— `100 > 10` 成立，会把占位值当真实数据补进去
   （于是补了 120 条「等于没补」的条目）。必须显式排除 `[10,100]`，且身高 / 体重各判各的。

3. **只补不覆盖**。
   只在「项目没这条」或「项目值仍是占位」时才写；两边都是真实值但不同的
   （身高体重 7 条、蛋组 16 条已单独确认后订正）**要先人工确认**，不能盲目覆盖。

4. **精灵 id 空间是 3xxx / 5xxx，不是 3xxx~9xxx**。
   官方表里有 3001~9999，但只有 3xxx / 5xxx 在 CDN 上有图（4xxx/6xxx/7xxx/8xxx 连
   `icon.png` 都 404）。判据在 `lib.js` 的 `isPetId`，附带完整证据链。

5. **异色的判据是「CDN 有没有 `icon_yise.png`」，不是官方 `have_shiny`**。
   官方 `have_shiny=1` 比项目的 `YISE_SPRITES` 多 36 只，但**一只都不该补** ——
   它们全在 CDN 无图的 id 段；补进去只会让异色蛋一路降级到占位图，还会误标普通蛋。

---

## 游戏更新后怎么办

1. 重新解包（`说明.md` 里的 `scan_all.py` / `export_configs.py`）。
2. `gen-client-config.js` 重新生成。
3. `verify.js` + `run-all.sh` 全绿。
4. **`tools/checks/bump-v.js` 记得把动过的文件加进 `ASSETS`**，再 `gen-hot-manifest.js`。

⚠ 顺序：**改文件 → bump `?v=` → 生成清单 → `hotupdate-check`**。反了必然 FAIL。

---

## 附：`4013` 载荷是怎么读出来的（2026-09-27 还原）

`probe-trial-log.js` / `probe-trial-decode.js` 靠这套结构工作，别再从头推一遍。

### 传输层

| 项 | 值 |
|---|---|
| 数据主通道 | kind **`4013`**（引擎只处理它 + `1002`，其余全 `return`） |
| 会话密钥 | kind `1002`（**s2c**），`raw[23:39]` → **16 字节** |
| 加密 | **AES-128-CBC**（不是 256），**IV = 16 个零字节**，`setAutoPadding(false)` |

⚠⚠ **必须先开始抓包、再登录游戏** —— 密钥只在登录握手时下发一次，
中途开始抓 = 所有 `4013` 一个都解不开（`pcap-doctor.js` 会提示这一点）。

### 帧结构

```
明文 = 24 字节帧头 + 2 字节长度 + protobuf 载荷
        └ 00 01 02 XX  (XX = s2c 恒 03 / c2s 递增序号)
          AA AA  12 0b  8c 44  0a 0b 0c 0d 0e 0f   ← 固定
          00 00 YY YY  55 aa 00 00                ← ★ 魔数 55 aa 00 00
```

**找载荷起点 = 搜 `55 aa 00 00` 再 +6**。三个未知常量的来历见
`docs`/记忆里的 NOTES；重要的是它**稳定**。

⚠ 尾部常有 2~92 字节残留 → 解析器必须**宽容**（解到不合法字节就停），
严格模式会把整条判成失败。`probe-trial-log.js` 的 `parseMessage` 就是这样。

### 引擎的白名单

`web/js/engine.js` 的聚合器只认 11 种事件类型：
`player.profile` / `pet.snapshot` / `egg.inventory` / `box.snapshot` / `pet.capture` /
`handbook.snapshot` / `gulu.inventory` / `fruit.inventory` / `fashion.snapshot` /
`topic.snapshot` / `shelter.fruit`。名单外的**一律丢弃、且不报错** ——
所以「引擎解不出事件」不代表「服务器没发」。

### 试炼日志的 id 判据（来自解包配置表）

| 值 | 出处 |
|---|---|
| `10000` / `10001` / `10002` | `GRASS_TRIAL_CONF`：草系徽章试炼 / ·进阶1 / ·进阶2 |
| `1000`~`1017`（18 条） | `GRASS_TRIAL_HANDBOOK_CONF`，`param` = 2,3,4,5,6,8…20（阈值） |
| **`100` / `101` / `102`** | **`GRASS_TRIAL_LOG_CONF`**（冒险日志三页）：索米亚草原 / 巨石阵 / 普拉塔草原 |
| `1000`~`1002` / `2000`~`2002` / `3000`~`3002` | `GRASS_TRIAL_CHAPTER_CONF` 三试炼各 3 章 |
| `86000010`~`86000012` | `REWARD_CONF` 草系徽章试炼-**首通**奖励 1/2/3 |
| `86000020`~`86000022` | `REWARD_CONF` 草系徽章试炼-**槽位首通**奖励 1/2/3 |
| `86000023`~`86000058` | `REWARD_CONF` 冒险日志里程碑奖励（3 页 × 12 档，对应 `log_struct[].reward_id`） |
| `86001001`~`86001090` | `REWARD_CONF` 草系徽章试炼**活动积分奖励**（200~18000 分，步长 200） |

### 精灵足迹的字段语义（已与游戏界面 3/3 对上）

「冒险日志 → 精灵足迹」那页的「遇见 / 总数」就来自章节记录（`f2.f2.f4`，3 条 = 3 页）：

| 字段 | 含义 |
|---|---|
| `f1` | `GRASS_TRIAL_LOG_CONF.id`（100/101/102） |
| `f2` | 该页的 chapter id（3 个试炼各一章） |
| **`f3`** | **已遇见**的精灵 base id 清单（去重后 = 界面「遇见」数） |
| **`f6`** | **该页总数**（界面「总数」）→ 未遇见 = `f6 − distinct(f3)` |
| `f7` ×12 | 里程碑 `{ unlock_num（= 遇见数阈值）, reward_id, 状态 }`；`unlock_num` 与 `log_struct[].unlock_num` 逐值相同 |

✅ 自洽校验：**已领里程碑数 == 「阈值 ≤ 遇见数」的档数**（实测 8/8、6/6、9/9）。
⚠⚠ **未遇见名单不在抓包里** —— 服务器只下发「已遇见清单 + 总数」，
且「总数」在配置表里找不到来源（已排查 `NPC_REFRESH_GROUP_CONF` /
`PET_HANDBOOK.belong_area_handbook` / `GRASS_TRIAL_EVENT_CONF.level·param1` /
`SCENE_CONF` / `DUNGEON_CONF` / `SCENE_RES_CONF`）。别再花时间在包里找它。

⚠⚠ **选帧别只看「有没有 1000~1017」** —— 登录快照（15 万字节那帧）里会**巧合命中**，
必须走精确路径：顶层 `f2` → `f2` → `f4`（章节记录）非空。这个坑真踩过。

