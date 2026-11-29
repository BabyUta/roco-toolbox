/**
 * 网页脚本加载器 —— 给 tools/checks/ 下的检查 / 回归脚本用。
 *
 * 路径由同目录的 paths.js 解析（ROOT 上跳两级），所以脚本跟仓库走、不再绑死机器。
 *
 * 背景：数据文件已从 web/js/ 挪到 web/data/（按分类一份），
 *       原来那些写死 `'js/topic-tasks.js'`、`'js/v114-data.js'`、`'js/size-fixes.js'`
 *       的加载清单会全部失效。这里提供两个用法：
 *
 *   1) 保留原来的数组写法，套一层 expand()：
 *        require('./load-web').expand(['js/shim.js','js/engine.js','js/topic-tasks.js',
 *                                       'js/v114-data.js','js/data-patch.js'])
 *          .forEach(f => w.eval(fs.readFileSync(path.join(WEB, f), 'utf8')));
 *
 *   2) 或者直接用分组名：
 *        require('./load-web').loadInto(w, 'shim,engine,data,patch');
 *
 * 旧的三个数据文件名会被**丢掉**并替换成 web/data/ 下的完整清单（顺序与 HTML 一致），
 * 其它路径原样保留 —— 所以脚本里的写法不用跟着文件结构变。
 */
const fs = require('fs');
const path = require('path');

const WEB = require('./paths').WEB;

/** web/data/ 下的全部数据文件 —— 顺序必须与 index.html / result.html 一致 */
const DATA = [
  'data/encyclopedia-patch.js',   // 图鉴补齐（生成）
  'data/encyclopedia-fixes.js',   // 图鉴字段修正（手工）
  'data/size-weight-patch.js',    // 身高体重（生成）
  'data/size-fixes.js',           // 身高体重补录（手工）
  'data/gulu-ball-names.js',      // 咕噜球名字
  'data/glass-colors.js',         // 炫彩色卡配色
  'data/egg-icons.js',            // 蛋图补充（手工）
  'data/topic-tasks.js',          // 课题任务表（生成）
  'data/topic-skill-tasks.js',    // 技能类课题技能表
  'data/topic-meta.js',           // 课题类别 / 说明 / 奖励
  'data/yise-sprites.js',         // 异色精灵表（生成）
  'data/client-config.js',        // 客户端配置表补丁（生成，来自解包数据）
  'data/grass-trial.js',          // 草系徽章 · 精灵足迹基线（生成；只定义 R.GRASS_TRIAL）
];

/** 已经搬走的老路径 —— 遇到就换成 DATA 全量 */
const OLD_DATA = ['js/topic-tasks.js', 'js/v114-data.js', 'js/size-fixes.js'];

/** 分组名 -> 文件（data 用上面的 DATA 清单） */
const GROUPS = {
  shim: ['js/shim.js'],
  engine: ['js/engine.js'],
  data: DATA,
  patch: ['js/data-patch.js'],
  'grass-trial': ['js/grass-trial.js'],
  'capture-session': ['js/capture-session.js'],
  'index-ui': ['js/index-ui.js'],
  'result-ui': ['js/result-ui.js'],
};

/** 把一份加载清单展开成实际存在的文件列表（去重、保序） */
function expand(listOrGroups) {
  const list = Array.isArray(listOrGroups) ? listOrGroups : String(listOrGroups).split(',');
  const out = [];
  const push = (f) => { if (out.indexOf(f) < 0) out.push(f); };
  let injected = false;
  for (const raw of list) {
    const token = String(raw).trim();
    const files = GROUPS[token] || [token];
    for (const f of files) {
      if (OLD_DATA.indexOf(f) >= 0) {
        if (!injected) { DATA.forEach(push); injected = true; }
        continue;
      }
      // 一旦要加载 data-patch，就必须先把数据文件带上（否则表全是空的）
      if (f === 'js/data-patch.js' && !injected) { DATA.forEach(push); injected = true; }
      push(f);
    }
  }
  return out;
}

/** 读某个脚本源码（相对 web/）*/
function src(rel) { return fs.readFileSync(path.join(WEB, rel), 'utf8'); }

/** 把清单 / 分组名按顺序 eval 进 jsdom 窗口 */
function loadInto(w, listOrGroups) {
  expand(listOrGroups).forEach((f) => w.eval(src(f)));
  return w;
}

module.exports = { WEB, DATA, OLD_DATA, GROUPS, expand, src, loadInto };
