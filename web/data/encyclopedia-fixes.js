/**
 * 图鉴手工修正 / 新增表（R.ENC_FIXES）
 *
 * 【作用】
 *   引擎自带的图鉴（R.Encyclopedia）是打包快照，会有写错的字段、也会缺新精灵。
 *   这张表就是改它的入口：既能覆盖已有条目的字段，也能补一只它没有的精灵。
 *   本表**优先于**自动生成的 encyclopedia-patch.js，所以人工数据永远压得住。
 *
 * 【怎么加】
 *   一、改已有条目 —— patch 里**只写要改的字段**，其余保持原样
 *      { id: 3141, name: "花衣蝶", patch: { size: "0.5-0.6" } }
 *
 *   二、新增一只 —— id 填图鉴 id，patch 里**必须带 `name`**
 *      { id: 9999, name: "新精灵", patch: {
 *          no: "NO.999", name: "新精灵", stage: "最终形态",
 *          egg_groups: ["动物组"],                  // 蛋组
 *          size: "0.52-0.6", weight: "4.9-6.2"      // ⚠ 图鉴展示刻度，别填米/千克
 *      }}
 *      ⚠ 漏写 `name` 这条不生效，控制台会点名警告（不会静默忽略）。
 *      ⚠ id 要与抓包里的 `base_conf_id` 一致，否则挂不上。
 *      ⚠ 只加这一条还不够 —— 身高体重另有一张表 `size-fixes.js`，两处都写界面才完整。
 *
 * 【能写哪些字段】
 *   只认这 8 个：id / no / name / egg_groups / stage / size / weight / type
 *   **写别的字段不会有任何效果。**
 *
 * 【什么时候不需要它】
 *   精灵头像按 id 直接从官方 CDN 取（`jingling/<id>/icon.png`），不写也有图。
 *   真正需要这张表的是：图鉴里的名字 / 编号 / 蛋组 / 体型数据。
 *
 * ⚠ 纯数据文件，不要写逻辑。加载位置见 index.html / result.html。
 */
(function (root) {
  var R = (root.Roco = root.Roco || {});

  /**
   * 修正 / 新增条目都往这个数组里加。
   * 现在是空的 —— 没有需要修正的图鉴数据，属正常状态。
   */
  R.ENC_FIXES = [];
})(typeof window !== "undefined" ? window : this);
