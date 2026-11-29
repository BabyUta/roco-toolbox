/**
 * 课题（topic）元数据：题面文案 / 类别 / 说明 / 奖励（R.TOPIC_META 等）
 *
 * 【作用】
 *   抓包只给「第几题」，看不出题目要做什么、给什么奖励。这个文件补上文案，
 *   界面上的题目描述、筛选面板、奖励清单都从这里取。
 *
 * 【五张表各管什么】
 *   TOPIC_META             题号 → { desc, rewards }
 *                          · desc 是题面文案，含占位符：{pet} 精灵名 / {count} 数量 / {skill} 技能名
 *                          · 驱动 R.topicDesc(id) 与 R.topicRewards(id)
 *   TOPIC_REWARD_LABELS    奖励代号 → 中文名（label 用于汇总，short 用于卡片右侧省地方）
 *   TOPIC_CATEGORY_ORDER   筛选面板里**类别的显示顺序**
 *   TOPIC_CATEGORY_HINT    类别的一句话说明（面板上跟在类别后面）
 *   TOPIC_CATEGORY_REWARDS 类别 → 奖励 —— **界面上展示奖励用的是这张**
 *
 * 【怎么加 / 怎么改】
 *   · 改某题的文案 → 改 TOPIC_META 对应题号
 *   · 新增一个**类别** → 四处都要加：ORDER 加名字、HINT 加说明、REWARDS 加奖励，
 *     有新的奖励代号再补 REWARD_LABELS
 *   · 新增奖励种类 → 在 REWARD_LABELS 里加「代号 → {label, short}」，代号用英文小驼峰
 *
 * ⚠ **奖励挂的是「类别」不是题号**。题号因精灵而异（迪莫的技能题是 5/6、鸭吉吉是 8/9/10、
 *   月亮砣是 7/8/9），所以展示奖励统一走 TOPIC_CATEGORY_REWARDS，按题号查会错。
 *   TOPIC_META 里的 rewards 保留作对照，只在 R.topicRewards(id) 这条接口上用到。
 *
 * ⚠ 技能类（第 11 题）到底要放哪个技能，写在 `topic-skill-tasks.js`，不在这里。
 *
 * ⚠ 纯数据文件，不要写逻辑。加载位置见 index.html / result.html。
 */
(function (root) {
  var R = (root.Roco = root.Roco || {});

  R.TOPIC_META = {
    1: { desc: "捕捉1只精灵", rewards: [["exp", 150], ["point", 5]] },
    2: { desc: "捕捉1只了不起天分的精灵", rewards: [["exp", 150], ["point", 10]] },
    3: { desc: "使精灵成功进化1次", rewards: [["crystal", 50], ["point", 10]] },
    4: { desc: "使「{pet}」的亲密度等级达到5级", rewards: [["recipe", 1], ["point", 50]] },
    5: { desc: "捕捉20只精灵", rewards: [["fruit", 1], ["point", 20]] },
    6: { desc: "捕捉1只炫彩突变的精灵", rewards: [["soul", 1], ["point", 30]] },
    7: { desc: "捕捉1只异色突变的精灵", rewards: [["soul", 1], ["point", 50]] },
    8: { desc: "确认{count}种不同样子的「{pet}」", rewards: [["star", 1], ["point", 20]] },
    9: { desc: "使用进化之力，将精灵进化为首领", rewards: [["star", 1], ["point", 30]] },
    10: { desc: "获得「命定勇者」奖牌", rewards: [["crystal", 300], ["point", 50]] },
    // 第 11 题：技能因精灵而异（迪莫是「闪光」「光刃」，魔力猫是「棘突」「光合作用」…），
    // 具体技能表见下面的 TOPIC_SKILL_TASKS。奖励里的技能石/技能书是「该精灵属性」的那一种，
    // 数量固定 ×1，所以这里只用占位数量 1。
    11: { desc: "使用{count}次{skill}", rewards: [["skillStone", 1], ["skillRecipe", 1], ["point", 10]] }
  };

  R.TOPIC_REWARD_LABELS = {
    exp: { label: "魔法经验", short: "经验" },
    crystal: { label: "分光水晶", short: "水晶" },
    star: { label: "许愿星", short: "许愿星" },
    soul: { label: "灵魂环印", short: "环印" },
    fruit: { label: "精灵果实", short: "果实" },
    recipe: { label: "技能书", short: "技能书" },
    point: { label: "课题点数", short: "点数" },
    skillStone: { label: "技能石", short: "技能石" },
    skillRecipe: { label: "技能书", short: "技能书" }
  };

  R.TOPIC_CATEGORY_ORDER = [
    "捕捉", "天分", "进化", "亲密度", "果实",
    "炫彩", "异色", "形态", "首领", "奖牌", "技能"
  ];

  R.TOPIC_CATEGORY_HINT = {
    "捕捉": "抓够指定数量的精灵",
    "天分": "抓到了不起天分的精灵",
    "进化": "让精灵成功进化",
    "亲密度": "把亲密度练到 5 级",
    "果实": "抓够 20 只换果实",
    "炫彩": "抓炫彩突变的精灵",
    "异色": "抓异色突变的精灵",
    "形态": "确认若干种不同样子",
    "首领": "用进化之力进化成首领",
    "奖牌": "拿到「命定勇者」奖牌",
    "技能": "使用指定技能若干次"
  };

  R.TOPIC_CATEGORY_REWARDS = {
    "捕捉": [["exp", 150], ["point", 5]],
    "天分": [["exp", 150], ["point", 10]],
    "进化": [["crystal", 50], ["point", 10]],
    "亲密度": [["recipe", 1], ["point", 50]],
    "果实": [["fruit", 1], ["point", 20]],
    "炫彩": [["soul", 1], ["point", 30]],
    "异色": [["soul", 1], ["point", 50]],
    "形态": [["star", 1], ["point", 20]],
    "首领": [["star", 1], ["point", 30]],
    "奖牌": [["crystal", 300], ["point", 50]],
    "技能": [["skillStone", 1], ["skillRecipe", 1], ["point", 10]]
  };
})(typeof window !== "undefined" ? window : this);
