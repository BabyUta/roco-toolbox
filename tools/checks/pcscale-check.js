/**
 * PC 宽屏适配检查（pcscale-check）
 *
 * 背景：PC 上页面很宽，内容按手机那套铺开会显得稀、字小、两侧空一大片。
 * 于是加了一组「PC 宽屏适配」规则（根字号 17px、.scroll-inner 限宽居中、
 * 盒子/蛋仓列数自适应、两侧装饰背景）。
 *
 * ⚠ 这组规则**必须全部待在 min-width 媒体查询里** —— 手机端不能受一点影响。
 *   本脚本就是守这条线：凡是「手机端该保持原样」的规则，一律断言它在媒体查询**之外**
 *   仍是旧值；凡是「PC 新增」的，断言它确实在媒体查询**之内**。
 *
 * 另：媒体查询里的 rem 一律按初始 16px 算，所以 48rem = 768px、60rem = 960px
 *   （不受块里 html{font-size:17px} 影响，别把阈值当 17px 折算）。
 *
 * 跑法：node pcscale-check.js
 */
const fs = require('fs');
const { ROOT, WEB } = require('./paths');

const CSS = ROOT + '/web/css/style.css';
const css = fs.readFileSync(CSS, 'utf8');

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  \u2713 ' + name + (extra ? '   [' + extra + ']' : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '   [' + extra + ']' : '')); }
};
const has = (s, sub) => s.indexOf(sub) >= 0;

/** 干掉 CSS 注释（注释里写的选择器/属性会被误当成真规则） */
function stripComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, ''); }

/** 从 `@media ... {` 处按括号配对抠出整块，返回 { body, start, end } */
function extractBlock(text, head) {
  const i = text.indexOf(head);
  if (i < 0) return null;
  const b = text.indexOf('{', i);
  if (b < 0) return null;
  let depth = 0, j = b;
  for (; j < text.length; j++) {
    if (text[j] === '{') depth++;
    else if (text[j] === '}') { depth--; if (depth === 0) break; }
  }
  return { body: text.slice(b + 1, j), start: i, end: j + 1 };
}

/** 取某选择器的规则体（在给定文本里找第一处 `.sel{...}` / `.sel {...}`） */
function ruleBody(text, sel) {
  const re = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}');
  const m = re.exec(text);
  return m ? m[1] : null;
}

const clean = stripComments(css);

// ---------------------------------------------------------------- 抠出两个媒体块
const M48 = extractBlock(clean, '@media (min-width: 48rem)');
const M60 = extractBlock(clean, '@media (min-width: 60rem)');

// 「全局」= 去掉这两个媒体块之后的 CSS（手机端看到的就是这部分）
let globalCss = clean;
[extractBlock(clean, '@media (min-width: 60rem)'), M48].filter(Boolean).forEach((blk) => {
  if (blk) globalCss = globalCss.slice(0, blk.start) + globalCss.slice(blk.end);
});

console.log('\n=== A. PC 适配块存在且在正确断点 ===');
ok(!!M48, '@media (min-width: 48rem) 存在（768px 起生效）');
ok(!!M60, '@media (min-width: 60rem) 存在（960px 起才装饰）');

console.log('\n=== B. 三个放大/限宽规则都在 48rem 块里 ===');
if (M48) {
  const b = M48.body;
  ok(/html\s*\{[^}]*font-size\s*:\s*24px/.test(b), '① 根字号 24px（= 16 × 1.5，用户实测 150% 缩放最舒适）');
  ok(/body\s*\{[^}]*font-size\s*:\s*24px/.test(b), '   基准字号同步（否则纯文本不放大）');
  const si = ruleBody(b, '.scroll-inner');
  ok(si !== null && /max-width\s*:\s*min\(58rem,\s*84vw\)/.test(si),
    '② .scroll-inner = min(58rem, 84vw)（跟着放大，但留两侧空间给背景）');
  ok(si !== null && /margin\s*:\s*0\s+auto/.test(si), '   并居中（margin:0 auto）');
  const bs = ruleBody(b, '.box-slots');
  ok(bs !== null && /auto-fill/.test(bs) && /minmax\(4\.5rem/.test(bs),
    '③ .box-slots 改 auto-fill（槽位尺寸定住，靠列数填充）');
  const eg = ruleBody(b, '.eggs-grid');
  ok(eg !== null && /auto-fill/.test(eg) && /minmax\(11rem/.test(eg),
    '③ .eggs-grid 同思路（卡片定宽，屏宽多排一列）');
}

console.log('\n=== C. 手机端原样 —— 全局规则必须是旧值 ===');
{
  const bs = ruleBody(globalCss, '.box-slots');
  ok(bs !== null && /repeat\(6\s*,\s*1fr\)/.test(bs.replace(/\s/g, '')) ,
    '全局 .box-slots 仍是 6 列（手机端不变）', bs && bs.replace(/\s+/g, ' ').trim().slice(0, 50));
  const eg = ruleBody(globalCss, '.eggs-grid');
  ok(eg !== null && /repeat\(3\s*,\s*1fr\)/.test(eg.replace(/\s/g, '')),
    '全局 .eggs-grid 仍是 3 列（手机端不变）', eg && eg.replace(/\s+/g, ' ').trim().slice(0, 50));
  const bc = ruleBody(globalCss, '.box-card');
  ok(bc !== null && !/max-width/.test(bc),
    '全局 .box-card 不再单独限宽（改由 .scroll-inner 统一管）');
  const si = ruleBody(globalCss, '.scroll-inner');
  ok(si === null || !/max-width/.test(si), '全局 .scroll-inner 没有 max-width');
  // 全局 html/body 不能被塞进 font-size:17px
  const htmlRule = ruleBody(globalCss, 'html');
  ok(htmlRule === null || !/font-size/.test(htmlRule), '全局 html 没有 font-size 覆盖');
  const bodyRule = ruleBody(globalCss, 'body');
  ok(bodyRule === null || !/font-size\s*:\s*24px/.test(bodyRule), '全局 body 仍是 16px 基准（放大只在 48rem 块里）');
  // 全局不该新增「引用外部文件」的 background-image。
  // ⚠ 两处例外是 uni-app 框架自带的（base64 内联 SVG 与 cdn.dcloud.net.cn 的阴影图），
  //   属于既有事实，不算本轮新增。
  const bgDecls = globalCss.match(/background-image\s*:[^;}]*/g) || [];
  const extBg = bgDecls.filter((x) => /url\(/.test(x) && !/data:/.test(x) && !/dcloud\.net\.cn/.test(x));
  ok(extBg.length === 0, '全局没有新增「引用外部文件」的 background-image',
    extBg.length ? extBg[0].replace(/\s+/g, ' ').slice(0, 70) : '');
}

console.log('\n=== D. 装饰（60rem 块） ===');
if (M60) {
  const c = ruleBody(M60.body, '.container');
  ok(c !== null, '装饰挂在 .container 上（不是 body —— body 会被 #app 底色盖住）');
  if (c) {
    ok(/background-image/.test(c), '用 background-image');
    ok(/data:image\/svg\+xml/.test(c), '圆环用内联 SVG');
    ok(/radial-gradient/.test(c), '光晕用 radial-gradient');
    ok(!/\.png|\.jpg|\.jpeg|\.webp/.test(c), '没有引用任何图片文件（不增热更新体积）');
    ok(/background-repeat\s*:\s*no-repeat/.test(c), 'no-repeat（不铺满）');
    ok(/background-position/.test(c), '有定位');
    ok(/%/.test((/background-position[^;]*/.exec(c) || [''])[0]), '位置用百分比（屏更宽时跟着贴边）');
  }
}
{
  const c = ruleBody(globalCss, '.container');
  ok(c !== null && /background-color\s*:\s*var\(--r-bg\)/.test(c),
    '全局 .container 底色 --r-bg 仍在（装饰不会把底色弄丢）');
}

console.log('\n=== E. 无越界副作用 ===');
ok(!/@media[^{]*max-width\s*:\s*4[0-9]rem/.test(clean), '没有新增「窄屏（max-width）」媒体查询去改手机');
ok(/html,body\{[^}]*user-select:text/.test(clean.replace(/\s/g, '')) || /user-select\s*:\s*text/.test(clean),
  '可复制性没被破坏（user-select:text 还在，见 copyable-check）');

console.log('\n=== F. 色卡筛选栏不裁切（全局规则，手机端同样受益）===');
{
  // 原来 `.season-scroll{white-space:nowrap; overflow:hidden}` + chips 不换行 ——
  // 分类一多，右侧直接被硬裁掉：看不见、也滚不到（用户报「超出框架了」）。
  const ss = ruleBody(globalCss, '.season-scroll');
  ok(ss !== null && !/overflow\s*:\s*hidden/.test(ss),
    '.season-scroll 不再是 overflow:hidden（否则多出的分类被裁掉）');
  ok(ss !== null && !/white-space\s*:\s*nowrap/.test(ss),
    '.season-scroll 不再强制 nowrap');
  ok(ss !== null && /min-width\s*:\s*0/.test(ss),
    '.season-scroll 允许收缩（否则会把「分组/平铺」按钮挤出卡片）');
  const sc = ruleBody(globalCss, '.season-chips');
  ok(sc !== null && /flex-wrap\s*:\s*wrap/.test(sc),
    '.season-chips 换行显示 —— 全部分类可见');
  // 顺带确认这些是**全局**规则（手机也要修），而不是只写在 PC 块里
  ok(M48 === null || !ruleBody(M48.body, '.season-chips'),
    '修在全局而不是只修 PC（手机上同样存在裁切）');
}

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail ? 1 : 0);
