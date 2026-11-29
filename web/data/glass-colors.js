/**
 * 炫彩色卡配色补充表（R.GLASS_COLOR_ADD）
 *
 * 【作用】
 *   炫彩色卡的色号配色（那个圆形的渐变色块）。引擎内置的配色表不全，
 *   缺的赛季 / 色系在这里补上，卡片才画得出正确颜色。
 *
 * 【怎么加】
 *   加一条 `{ name: "赛季名或色号名", color1: "#起始色", color2: "#结束色" }`，
 *   两种颜色会做成渐变。
 *   ⚠ 只在「引擎里没有同名」时才追加 —— **不会覆盖**已有配色。
 *     想改掉引擎里已有的配色，这张表做不到。
 *
 * ⚠ 纯数据文件，不要写逻辑。加载位置见 index.html / result.html。
 */
(function (root) {
  var R = (root.Roco = root.Roco || {});

  R.GLASS_COLOR_ADD = [
    { name: "S4赛季", color1: "#dae0ec", color2: "#a6b5c8" }
  ];
})(typeof window !== "undefined" ? window : this);
