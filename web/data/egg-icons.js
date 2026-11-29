/**
 * 蛋图补充表（R.EGG_ICON_ADD）—— 手工覆盖用，平时**留空即可**
 *
 * 【现在蛋图从哪来】
 *   主来源是**官方 CDN**：`https://game.gtimg.cn/images/rocom/rocodata/jingling/<id>/egg.png`
 *   （`<id> = petConfId ÷ 1000`，与头像 `icon.png` 同一套目录、同一个 id）。
 *   本地 `static/eggs/` 里只有一张占位图 `egg_129.webp`（`R.DefaultEggIcon`）。
 *   完整取值顺序见 `web/js/result-ui.js` 的 `eggUrlChain()`：
 *     ① 本表显式登记的名字 → ② 异色蛋图 / 异色头像（只有异色蛋有）
 *     → ③ 官方 CDN egg.png → ④ 引擎 EggIconMap → ⑤ 占位图
 *
 * 【什么时候才需要动这个文件】
 *   **只有两种情况：**
 *
 *   1) 想**覆盖官方给错的蛋图**（主要用途）——
 *      把正确的图丢进 `web/static/eggs/`，在这里登记一行，它会排在 CDN 前面生效：
 *        "某只精灵": "egg_custom.webp",
 *      · 键 = **精灵名**，与蛋仓里显示的一致（通常是不带「的蛋」的基础名）；
 *      · 值 = **文件名**，不用写 `./static/eggs/` 前缀。
 *
 *   2) 想**离线也能看蛋图**（默认不需要，因为客户端本来就在线跑）——
 *      那要把图丢进 `web/static/eggs/` 并逐条登记，等于把 CDN 那份搬到本地。
 *      ⚠ 代价：每加一张，APK / 热更新包就大一点（一张约 10–20 KB）。
 *      需要成批本地化的话，`_acquire/egg-number/egg-icons.generated.js` 里有现成的
 *      777 条「名字 → 官方蛋图」表可以整体粘过来。
 *
 * 【名字怎么写都能命中吗】
 *   能。查表是三级：`名字` → `名字 + "的蛋"` → `名字去掉「的蛋」`，
 *   三级都没命中才落到占位图。所以写基础名或写「XX的蛋」都行，写基础名更省事。
 *
 * ⚠ 这是**纯数据文件**，不要往里写逻辑。
 *   所有数据文件都在 engine.js 之后、data-patch.js 之前加载（见 index.html / result.html）。
 *   改完记得：重跑清单（`node gen-hot-manifest.js`）→ 传 `web/` 上线。
 */
(function (root) {
  var R = (root.Roco = root.Roco || {});

  /** 精灵名 -> static/eggs/ 下的文件名（手工覆盖 / 离线本地化用，平时留空） */
  R.EGG_ICON_ADD = {
    // 例：想修正某只精灵的官方蛋图，把图放进 web/static/eggs/ 后再取消注释改成自己的
    // "某只精灵": "egg_custom.webp",
  };
})(typeof window !== "undefined" ? window : this);
