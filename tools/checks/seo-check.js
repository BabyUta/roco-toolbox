/**
 * 搜索引擎 / 分享卡片 检查（seo-check）
 *
 * 管什么：
 *   A. 三个页面都要有基础三件套：title / description / keywords（还有 theme-color）
 *   B. 收录策略 —— index & about 要 index,follow + 自指 canonical；
 *      result 要 noindex,follow（空壳页，被收录等于给站点添「瘦内容」），且**不许**写 canonical
 *   C. 分享卡片（OG / Twitter）：标题、描述、`og:image` 指向的本地文件必须真实存在
 *   D. 结构化数据：index 的 JSON-LD 必须是**合法 JSON**
 *   E. robots.txt / sitemap.xml —— 存在的页面要列全，不存在的不能列，loc 必须是本域 https
 *   F. 绝对地址：OG / canonical 一律 https 绝对地址（爬虫不解析相对路径）
 *   G. 文案规范：title / description / keywords 里不许出现行话（沿用项目那条规矩）
 *
 * ⚠ 这里的断言只保证「该有的都有、地址都对」。**真正决定排名的还是内容与外部链接**，
 *   别指望加了关键词就能排上去 —— 见 NOTES 三十七。
 *
 * 跑法：node seo-check.js
 *   NODE_PATH=C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { WEB } = require('./paths');

const HOST = 'https://roco.lua.hk';
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } };

let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  -> ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  -> ' + e : '')); } };

/** 只解析 DOM：不跑脚本、不拉外部资源（省得 CDN 连不上影响结果） */
const parse = (html) => new JSDOM(html, { url: HOST + '/' }).window.document;
const meta = (d, key) => {
  const m = d.querySelector('meta[name="' + key + '"]') || d.querySelector('meta[property="' + key + '"]');
  return (m && m.getAttribute('content')) || '';
};
const link = (d, rel) => {
  const l = d.querySelector('link[rel="' + rel + '"]');
  return (l && l.getAttribute('href')) || '';
};
/** 去掉绝对地址前缀，拿到本地相对路径（用于「sitemap 里的页面本地得有」这类校验） */
const localOf = (u) => {
  const s = String(u).trim().replace(HOST, '').replace(/^\//, '');
  // ⚠ 根地址（https://roco.lua.hk/）剥完是空串，它就是 index.html —— 别漏这一步
  return s === '' ? 'index.html' : s;
};

const PAGES = {
  'index.html': read(path.join(WEB, 'index.html')),
  'result.html': read(path.join(WEB, 'result.html')),
  'about.html': read(path.join(WEB, 'about.html')),
};
const DOCS = {};
Object.keys(PAGES).forEach((f) => { DOCS[f] = PAGES[f] ? parse(PAGES[f]) : null; });

// ============================================================ A
console.log('=== A. 基础三件套（title / description / keywords）===');
Object.keys(PAGES).forEach((f) => {
  ok(!!PAGES[f], '读到了 ' + f);
  if (!PAGES[f]) return;
  const d = DOCS[f];
  const title = (d.title || '').trim();
  const desc = meta(d, 'description');
  const kw = meta(d, 'keywords');

  ok(title.length > 0, f + '：有 <title>', title);
  ok(title.length <= 40, f + '：title 不太长（搜索结果里会被截断）', title.length + ' 字');
  ok(desc.length >= 40 && desc.length <= 170, f + '：description 长度合适（40~170 字）', desc.length + ' 字');
  ok(kw.length > 0 && kw.split(/[,，]/).length >= 5, f + '：keywords 至少 5 个词',
    String(kw.split(/[,，]/).length) + ' 个');
  ok(!/(^|,)\s*(,|$)/.test(kw), f + '：keywords 里没有空词（多余逗号）');
  ok(!!meta(d, 'theme-color'), f + '：有 theme-color（手机浏览器地址栏配色）');
  ok(/<meta\s+charset="/.test(PAGES[f]), f + '：有 charset');
  ok(/name="viewport"/.test(PAGES[f]), f + '：有 viewport');
});

// ============================================================ B
console.log('\n=== B. 收录策略 ===');
{
  ['index.html', 'about.html'].forEach((f) => {
    const d = DOCS[f];
    const robots = meta(d, 'robots');
    const can = link(d, 'canonical');
    ok(/index/.test(robots) && /follow/.test(robots), f + '：robots = index,follow（该收的页要收）', robots);
    ok(!!can, f + '：有 canonical');
    ok(can === HOST + '/' + (f === 'index.html' ? '' : f),
      f + '：canonical 指向自己（不是别人、也不是首页）', can);
  });
  {
    const d = DOCS['result.html'];
    const robots = meta(d, 'robots');
    ok(/noindex/.test(robots), 'result.html：noindex（空壳页，收进去等于给站点添瘦内容）', robots);
    ok(!link(d, 'canonical'),
      'result.html：**不写** canonical（指回首页会被当成「本页是首页的副本」，语义不对）');
  }
  // ⚠ robots.txt 与 noindex 只能选一件：Disallow 了爬虫就读不到 noindex 标签
  const robotsTxt = read(path.join(WEB, 'robots.txt')) || '';
  ok(robotsTxt.length > 0, '有 robots.txt');
  ok(/^\s*Allow:\s*\/\s*$/m.test(robotsTxt), 'robots.txt 允许抓取整站');
  ok(!/^\s*Disallow:\s*\/?result\.html\s*$/m.test(robotsTxt),
    'robots.txt **没有** Disallow result.html（否则爬虫读不到它的 noindex，旧快照清不掉）');
  ok(/^Sitemap:\s*https:\/\//m.test(robotsTxt), 'robots.txt 里声明了 sitemap 的绝对地址');
}

// ============================================================ C
console.log('\n=== C. 分享卡片（微信 / 群聊里发链接时的预览）===');
{
  ['index.html', 'about.html'].forEach((f) => {
    const d = DOCS[f];
    ['og:type', 'og:site_name', 'og:locale', 'og:title', 'og:description', 'og:url'].forEach((k) => {
      ok(!!meta(d, k), f + '：有 ' + k);
    });
    const img = meta(d, 'og:image');
    ok(!!img, f + '：有 og:image');
    ok(!!meta(d, 'twitter:card'), f + '：有 twitter:card');
  });
  // og:image 指向的本地文件必须真实存在（写错路径 = 分享出去没有缩略图）
  const img = meta(DOCS['index.html'], 'og:image');
  const rel = localOf(img);
  ok(img.indexOf(HOST + '/') === 0, 'og:image 是本域的绝对地址', img);
  ok(fs.existsSync(path.join(WEB, rel)), 'og:image 指向的本地文件存在', rel);
  if (fs.existsSync(path.join(WEB, rel))) {
    ok(fs.statSync(path.join(WEB, rel)).size > 10000, 'og:image 不是一张空图',
      Math.round(fs.statSync(path.join(WEB, rel)).size / 1024) + ' KB');
  }
  ok(meta(DOCS['index.html'], 'og:image:width') === '1024' && meta(DOCS['index.html'], 'og:image:height') === '1024',
    'og:image 标了尺寸（不标的话第一次抓取会先按默认比例留白）');
}

// ============================================================ D
console.log('\n=== D. 结构化数据（JSON-LD）===');
{
  const src = PAGES['index.html'] || '';
  const m = src.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  ok(!!m, 'index.html 里有 JSON-LD');
  if (m) {
    let obj = null;
    try { obj = JSON.parse(m[1]); } catch (e) { obj = null; }
    // ⚠ 多一个逗号整段就是废的，而且页面上完全看不出来 —— 所以必须真解析一遍
    ok(!!obj, 'JSON-LD 是合法 JSON（多余的逗号会让它整段失效）');
    ok(!!obj && obj['@type'] === 'WebApplication', 'JSON-LD 的 @type 是 WebApplication', obj && obj['@type']);
    ok(!!obj && !!obj.name && !!obj.url && !!obj.description, 'JSON-LD 有 name / url / description');
    ok(!!obj && String(obj.url).indexOf(HOST) === 0, 'JSON-LD 的 url 是本域绝对地址');
  }
}

// ============================================================ E
console.log('\n=== E. sitemap.xml ===');
{
  const xml = read(path.join(WEB, 'sitemap.xml'));
  ok(!!xml, '有 sitemap.xml');
  if (xml) {
    let doc = null;
    try { doc = new JSDOM(xml, { contentType: 'text/xml' }).window.document; } catch (e) { doc = null; }
    ok(!!doc && !doc.querySelector('parsererror'), 'sitemap.xml 是合法 XML');
    const locs = doc ? [...doc.querySelectorAll('url > loc')].map((n) => n.textContent.trim()) : [];
    ok(locs.length >= 2, 'sitemap 里列了页面', String(locs.length) + ' 条');
    ok(locs.every((u) => u.indexOf(HOST + '/') === 0), '每条 loc 都是本域 https 绝对地址', locs.join(' '));
    ok(locs.some((u) => localOf(u) === 'index.html'), '列了首页');
    ok(locs.some((u) => localOf(u) === 'about.html'), '列了功能介绍页（最该被搜到的那页）');
    ok(!locs.some((u) => /result\.html/.test(u)),
      '**没**列 result.html（它 noindex，列进来等于自相矛盾）');
    const missing = locs.map(localOf).filter((r) => !fs.existsSync(path.join(WEB, r)));
    ok(missing.length === 0, 'sitemap 里列的页面本地都存在', missing.join(',') || '都齐');
    ok(locs.every((u) => !/\.html$/.test(u) || !/\/\/.*\/\/.*/.test(u)), 'loc 里没有重复斜杠');
  }
}

// ============================================================ F
console.log('\n=== F. 绝对地址（爬虫不解析相对路径）===');
{
  // ⚠ 只查**值是地址**的那几个。og:type（website）/ og:site_name / og:locale（zh_CN）
  //   本来就不是 URL，一起查会把它们全判红（这检查第一版就是这么错的）。
  const URL_TAGS = ['og:url', 'og:image', 'twitter:image'];
  const bad = [];
  Object.keys(DOCS).forEach((f) => {
    const d = DOCS[f];
    if (!d) return;
    URL_TAGS.forEach((k) => {
      const v = meta(d, k);
      if (v && v.indexOf(HOST + '/') !== 0) bad.push(f + ' ' + k + ' → ' + v.slice(0, 40));
    });
    const can = link(d, 'canonical');
    if (can && can.indexOf(HOST + '/') !== 0) bad.push(f + ' canonical → ' + can.slice(0, 40));
  });
  ok(bad.length === 0, 'og:url / og:image / twitter:image / canonical 全是本域绝对地址',
    bad.slice(0, 3).join(' ｜ '));
  const http = [];
  Object.keys(PAGES).forEach((f) => {
    // 只看这几个标签里有没有写成 http:// 的（页面里别的 http:// 是 localhost 桥接地址，不算）
    const re = /(?:og:(?:url|image)|twitter:image)[^>]*content="http:\/\//g;
    if (PAGES[f] && re.test(PAGES[f])) http.push(f);
    if (PAGES[f] && /rel="canonical"[^>]*href="http:\/\//.test(PAGES[f])) http.push(f + '(canonical)');
  });
  ok(http.length === 0, '没有写成 http:// 的（会多一次跳转、也可能被判成两套站点）', http.join(','));
}

// ============================================================ G
console.log('\n=== G. 文案规范（沿用「面向用户、不许行话」那条规矩）===');
{
  // ⚠ 关键词是要**展示给搜索用户**的，不是给我看的 —— 出现「帧 / 接口 / 引擎」这类词，
  //   一是搜不到，二是真被人搜到了点进来也看不懂。
  const JARGON = /密钥|加密|解密|AES|握手|解不开|帧|回调|字段|接口|引擎|脚本|源码|重构|单元测试/;
  const hits = [];
  Object.keys(DOCS).forEach((f) => {
    const d = DOCS[f];
    if (!d) return;
    ['description', 'keywords'].forEach((k) => {
      const v = meta(d, k);
      const m = v.match(JARGON);
      if (m) hits.push(f + ' → ' + k + ' 里的「' + m[0] + '」');
    });
    const t = (d.title || '').match(JARGON);
    if (t) hits.push(f + ' → title 里的「' + t[0] + '」');
  });
  ok(hits.length === 0, 'title / description / keywords 里没有行话', hits.slice(0, 3).join(' ｜ '));
  // 关键词得真的是这个工具的词
  const ikw = meta(DOCS['index.html'], 'keywords');
  ok(/洛克王国/.test(ikw), 'index 关键词里有「洛克王国」');
  ok(/工具箱/.test(ikw), 'index 关键词里有「工具箱」');
  const idesc = meta(DOCS['index.html'], 'description');
  ok(/洛克王国/.test(idesc), 'description 里点了「洛克王国」（搜索摘要里会加粗命中的词）');
  ok(/精灵|课题|色卡/.test(idesc), 'description 里写了具体能看什么（别只写「功能介绍」）');
}

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail ? '✘' : '✔'));
process.exit(fail ? 1 : 0);
