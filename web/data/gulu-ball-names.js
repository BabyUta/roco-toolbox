/**
 * 咕噜球名称补全表（R.GULU_BALL_NAMES）
 *
 * 【作用】
 *   抓包数据里个别咕噜球「只有 itemConfId、没有名字」，界面只能显示成
 *   「未知球 100983」。这张表把 id 补成人能看懂的名字。
 *
 * 【怎么加】
 *   看到「未知球 xxx」就在下面加一行：`itemConfId: "球名"`，
 *   键是 id（数字），值是球名。
 *
 * ⚠ 纯数据文件，不要写逻辑。加载位置见 index.html / result.html。
 */
(function (root) {
  var R = (root.Roco = root.Roco || {});

  R.GULU_BALL_NAMES = {
    100983: "失重球",
    100287: "可可果球"
  };
})(typeof window !== "undefined" ? window : this);
