/**
 * 图鉴补齐表（R.ENCYCLOPEDIA_PATCH）
 *
 * 【作用】
 *   给引擎自带的图鉴 R.Encyclopedia 补内容：里面没有的精灵给整条，
 *   已有但字段变了的只给变动字段。合并后界面（精灵详情 / 炫彩色卡家族 /
 *   蛋仓体型判定）就能看到这些精灵。
 *
 * 【怎么加】
 *   ⚠ 这是**自动生成**的文件 —— **别手改**，下次重跑生成会被覆盖。
 *   · 要成批补 → 重跑生成脚本 gen-v114-data.js（会整份覆盖本文件）；
 *   · 只补一两只、或修正某只精灵写错的字段 → 用 `encyclopedia-fixes.js`（手工表）。
 *
 * 【能写哪些字段】
 *   只认这 8 个：id / no / name / egg_groups / stage / size / weight / type
 *   ⚠ size / weight 是图鉴展示刻度，不是米/千克。
 *
 * 【顺序】
 *   本表在 `encyclopedia-fixes.js` 之前应用，所以手工修正的优先级比它高。
 *
 * ⚠ 纯数据文件，不要写逻辑。加载位置见 index.html / result.html。
 */
(function (root) {
  var R = (root.Roco = root.Roco || {});

  /** 这批数据对应的版本标记（生成脚本写入，仅供核对） */
  R.V114_DATA_VERSION = "v114";

  /** 需要补进 R.Encyclopedia 的精灵（新增的给整条，已有的只给变动字段）*/
  R.ENCYCLOPEDIA_PATCH = [
    {"id":3452,"type":"御三家"},
    {"id":3453,"type":"御三家"},
    {"id":3495,"type":"御三家"},
    {"id":3742,"type":"御三家"},
    {"id":5063,"no":"NO.218","name":"烈焰狂战士","egg_groups":["巨灵组"],"stage":"首领形态"},
    {"id":3125,"name":"香草甜甜（樱桃饰品）"},
    {"id":3126,"name":"圣代甜甜（樱桃巧克力口味）"},
    {"id":5064,"no":"NO.238","name":"满月砣（上弦的样子）","egg_groups":["海洋组"],"stage":"首领形态"},
    {"id":5065,"no":"NO.238","name":"满月砣（下弦的样子）","egg_groups":["海洋组"],"stage":"首领形态"},
    {"id":3660,"name":"加油蟹（两只海葵的样子）"},
    {"id":3761,"no":"NO.443","name":"诅咒狼灵","egg_groups":["无法孵蛋"],"stage":"Ⅰ阶"},
    {"id":3762,"no":"NO.444","name":"新月狼灵","egg_groups":["无法孵蛋"],"stage":"Ⅱ阶"},
    {"id":3763,"no":"NO.445","name":"银月狼王","egg_groups":["无法孵蛋"],"stage":"最终形态"},
    {"id":3764,"no":"NO.446","name":"新月鹭","egg_groups":["无法孵蛋"],"size":"0.2-0.25","weight":"1.295-2","stage":"Ⅰ阶","type":"战令"},
    {"id":3765,"no":"NO.447","name":"月辉鹭","egg_groups":["无法孵蛋"],"stage":"Ⅱ阶","type":"战令"},
    {"id":3766,"no":"NO.448","name":"月使鹭纳","egg_groups":["无法孵蛋"],"stage":"最终形态","type":"战令"},
    {"id":3574,"no":"NO.449","name":"热团团","egg_groups":["无法孵蛋"],"size":"0.16-0.21","weight":"1.715-2.6","stage":"Ⅰ阶","type":"战令"},
    {"id":3575,"no":"NO.450","name":"焰米龙","egg_groups":["无法孵蛋"],"stage":"Ⅱ阶","type":"战令"},
    {"id":3576,"no":"NO.451","name":"圣凯布米龙","egg_groups":["无法孵蛋"],"stage":"最终形态","type":"战令"},
    {"id":3767,"no":"NO.452","name":"章脑丸","egg_groups":["妖精组","软体组"],"size":"0.25-0.37","weight":"0.525-1.26","stage":"Ⅰ阶","type":"奇遇"},
    {"id":3768,"no":"NO.453","name":"智辉章脑","egg_groups":["妖精组","软体组"],"stage":"最终形态","type":"奇遇"},
    {"id":3542,"no":"NO.454","name":"未完虫","egg_groups":["昆虫组","魔力组"],"size":"0.04-0.11","weight":"0.42-1.164","stage":"最终形态","type":"奇遇"},
    {"id":3589,"no":"NO.455","name":"玳龟","egg_groups":["巨灵组","两栖组"],"size":"0.16-0.25","weight":"4.445-8.6","stage":"Ⅰ阶","type":"奇遇"},
    {"id":3590,"no":"NO.456","name":"玳塔","egg_groups":["巨灵组","两栖组"],"stage":"最终形态","type":"奇遇"},
    {"id":3663,"no":"NO.457","name":"量风碗","egg_groups":["昆虫组","机械组"],"size":"0.17-0.25","weight":"0.665-1.46","stage":"Ⅰ阶","type":"奇遇"},
    {"id":3664,"no":"NO.458","name":"测风蝉","egg_groups":["昆虫组","机械组"],"stage":"最终形态","type":"奇遇"},
    {"id":3771,"no":"NO.459","name":"小浣蛋","egg_groups":["动物组","拟人组"],"size":"0.12-0.19","weight":"0.63-1.44","stage":"Ⅰ阶","type":"奇遇"},
    {"id":3772,"no":"NO.460","name":"黑手浣熊","egg_groups":["动物组","拟人组"],"stage":"最终形态","type":"奇遇"},
    {"id":3773,"no":"NO.461","name":"幽铃","egg_groups":["妖精组","魔力组"],"size":"0.17-0.23","weight":"0.332-0.8","stage":"Ⅰ阶","type":"奇遇"},
    {"id":3774,"no":"NO.462","name":"摇铃魔偶","egg_groups":["妖精组","魔力组"],"stage":"最终形态","type":"奇遇"},
    {"id":3236,"no":"NO.463","name":"星星眼","egg_groups":["天空组","岩石组"],"size":"0.36-0.51","weight":"99.75-180","stage":"最终形态","type":"奇遇"},
    {"id":3775,"no":"NO.464","name":"布灵","egg_groups":["妖精组"],"size":"0.16-0.21","weight":"0.35-1.16","stage":"Ⅰ阶","type":"奇遇"},
    {"id":3776,"no":"NO.465","name":"布灵布灵","egg_groups":["妖精组"],"stage":"最终形态","type":"奇遇"},
    {"id":3796,"no":"NO.466","name":"果实立方人","egg_groups":["无法孵蛋"],"size":"0.77-0.87","weight":"38.5-57.2","stage":"最终形态"},
    {"id":3784,"no":"NO.467","name":"云梦豚","egg_groups":["海洋组"],"size":"0.14-0.21","weight":"4.9-11.2","stage":"Ⅰ阶"},
    {"id":3785,"no":"NO.468","name":"长江豚","egg_groups":["海洋组"],"stage":"最终形态"}
  ];
})(typeof window !== "undefined" ? window : this);
