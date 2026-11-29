/**
 * 「网页内容能不能选中 / 复制」验收。
 *
 * 问题：style.css 前 330 行是从 uni-app 编译产物里搬来的框架样式，其中
 *   `html,body{…user-select:none…}`
 * 会把**整页**变成不可选中 —— 表现就是「网页里选不中、也复制不了任何东西」。
 * （PC 端与网页端用的是同一份 web/，所以两端一起中招。）
 *
 * 断言：
 *   A. html / body 允许选中（text）
 *   B. 没有任何「全局禁选」规则（选择器命中 html / body / * 且 user-select:none）
 *   C. 图片仍禁选（避免拖动图片、长按弹保存菜单）
 *   D. 「点一下就触发动作」的纯按钮禁选（点击时不误选文字）
 *   E. 两个 HTML 里没有内联的禁选样式 / onselectstart="return false"
 *   F. 端到端：用 jsdom 渲染页面后，正文元素仍落在可选中范围内
 */
const fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const WEBFILES = require('./load-web');

const WEB = WEBFILES.WEB;

let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

const css = fs.readFileSync(path.join(WEB, 'css/style.css'), 'utf8');
const cssMobile = fs.readFileSync(path.join(WEB, 'css/android-mobile.css'), 'utf8');

/** 把所有 `选择器{...}` 规则拆出来（够用即可：不支持嵌套 at-rule 里的规则，本项目也没用） */
function rulesOf(text) {
  const out = [];
  // 先剥掉注释，否则注释里的 `user-select:none` 会被当成规则
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    out.push({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
  }
  return out;
}

function selectorsWith(text, prop, value) {
  return rulesOf(text)
    .filter((r) => new RegExp('(^|;)\\s*(?:-webkit-|-moz-)?' + prop + '\\s*:\\s*' + value).test(';' + r.body))
    .map((r) => r.sel);
}

console.log('=== A. html / body 允许选中 ===');
{
  const blk = rulesOf(css).filter((r) => /(^|,)\s*(html|body)\s*(,|$)/.test(r.sel));
  const withProp = blk.filter((r) => /(?:-webkit-|-moz-)?user-select\s*:/.test(r.body));
  const banned = withProp.filter((r) => /(?:-webkit-|-moz-)?user-select\s*:\s*none/.test(r.body));
  const allowed = withProp.filter((r) => /(?:-webkit-|-moz-)?user-select\s*:\s*text/.test(r.body));
  ok(allowed.length > 0, 'html/body 上有 user-select:text', allowed.map((r) => r.sel).join(' | ').slice(0, 60));
  ok(banned.length === 0, 'html/body 上不再有 user-select:none',
    banned.length ? banned.map((r) => r.sel).join(' | ') : '0 条');
}

console.log('\n=== B. 没有「全局禁选」规则 ===');
{
  const banned = selectorsWith(css, 'user-select', 'none');
  const global = banned.filter((s) => s.split(',').some((one) => /^\s*(\*|html|body|html\s+body|body\s+\*)\s*$/.test(one)));
  ok(global.length === 0, '没有任何规则把 html / body / * 禁选',
    global.length ? global.join(' | ') : '禁选规则共 ' + banned.length + ' 条，全部是窄选择器');
  console.log('  禁选选择器：' + banned.join(' , ').replace(/\s+/g, ' ').slice(0, 300));
  ok(!/user-select\s*:\s*none/.test(cssMobile), 'android-mobile.css 里没有禁选');
}

console.log('\n=== C. 图片仍禁选 ===');
{
  const imgRules = selectorsWith(css, 'user-select', 'none').filter((s) => /uni-image|img/.test(s));
  ok(imgRules.length > 0, '图片仍禁选（不拖动、不长按弹菜单）', imgRules.join(' | ').slice(0, 80));
  ok(/uni-image>img\{[^}]*touch-callout:none/.test(css) || /uni-image>img\{[^}]*touch-callout\s*:\s*none/.test(css),
    '图片仍禁 touch-callout');
}

console.log('\n=== D. 纯按钮禁选（点击不误选文字）===');
{
  const banned = selectorsWith(css, 'user-select', 'none').join(',');
  ['btn-back', 'btn-reload', 'tab-item', 'filter-chip'].forEach((cls) => {
    ok(banned.indexOf(cls) >= 0, '按钮类 .' + cls + ' 禁选');
  });
  // 关键：内容类不能出现在禁选里
  ['egg-name', 'simple-name', 'pet-name', 'topic-desc', 'egg-detail'].forEach((cls) => {
    ok(banned.indexOf(cls) < 0, '内容类 .' + cls + ' 未被禁选');
  });
}

console.log('\n=== E. 两个 HTML 里没有内联禁选 ===');
{
  ['index.html', 'result.html'].forEach((f) => {
    const html = fs.readFileSync(path.join(WEB, f), 'utf8');
    ok(!/user-select\s*:\s*none/.test(html), f + ' 里没有内联 user-select:none');
    ok(!/onselectstart\s*=\s*["']?\s*return\s+false/i.test(html), f + ' 里没有 onselectstart="return false"');
  });
  // 也不该在 js 里偷偷加
  const jsText = fs.readdirSync(path.join(WEB, 'js')).filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(WEB, 'js', f), 'utf8')).join('\n');
  ok(!/selectstart|userSelect\s*=\s*['"]none/.test(jsText), 'js 里没有禁止选中的代码');
}

console.log('\n=== F. 端到端：jsdom 渲染后检查命中规则 ===');
{
  const d = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x/' });
  d.window.console.log = () => {}; d.window.console.warn = () => {};
  WEBFILES.loadInto(d.window, 'shim,engine,data,patch');

  // 造几个真实内容元素，看它们是否被任何「禁选规则」命中
  const probe = [
    ['egg-name', 'span', '异色叮叮卯'],
    ['simple-name', 'span', '失重球'],
    ['topic-desc', 'div', '捕捉20只精灵'],
    ['egg-detail', 'span', '0.13m · 0.33kg'],
    ['pet-id-tag', 'span', 'NO.379'],
    // 容器也要查：user-select 会继承，容器被禁选的话里面全都选不中
    ['main-scroll', 'div', '滚动容器'],
    ['scroll-inner', 'div', '内容容器'],
    ['list-container', 'div', '列表容器'],
    ['eggs-grid', 'div', '蛋仓网格'],
    ['simple-list', 'div', '简单列表']
  ];
  const bannedSels = selectorsWith(css, 'user-select', 'none')
    .join(',').split(',').map((s) => s.trim()).filter(Boolean);

  probe.forEach(([cls, tag, text]) => {
    const el = d.window.document.createElement(tag);
    el.className = cls; el.textContent = text;
    d.window.document.body.appendChild(el);
    // ⚠ user-select:none 会**继承给子元素**，所以不能只看元素自身 ——
    //   从它一路往上到 html，任何一层被禁选规则命中，里面的文字就选不中。
    const chain = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) chain.push(n);
    const hit = [];
    chain.forEach((node) => {
      bannedSels.forEach((sel) => {
        try { if (node.matches(sel)) hit.push(sel + ' ← ' + (node.className || node.tagName)); } catch (e) { /* 选择器 jsdom 不认，跳过 */ }
      });
    });
    ok(hit.length === 0, '.' + cls + ' 自身及所有祖先都没被禁选规则命中',
      hit.length ? '被命中：' + hit.join(' , ') : '可选中（' + chain.length + ' 层祖先都干净）');
  });
}

console.log('\n' + '='.repeat(56));
console.log(fail === 0 ? '结果: 全部通过 ✔' : '结果: 有 ' + fail + ' 项失败 ✘');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail === 0 ? 0 : 1);
