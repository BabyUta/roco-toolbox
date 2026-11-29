#!/usr/bin/env node
/**
 * strip-comments.js —— 生成「上线包」：把 web/ 里的注释去掉，产出 web-dist/
 *
 * ## 为什么要分出一个目录
 *
 * `web/` 既是**源码**又是**上线目录**（两件事挤在一起）。但源码里的注释写的是判据、
 * 禁令、踩过的坑 —— 既有维护价值，又**不该让玩家看见**（view-source 就能读到）。
 * 所以：`web/` 保持带注释的源码不动，上线传 `web-dist/`。
 *
 * ## 用法（命令行）
 *
 *     node strip-comments.js                # web/ → web-dist/（默认；会先清空 web-dist，且写清单）
 *     node strip-comments.js --src web --out web-dist
 *     node strip-comments.js --list         # 只报「每个文件能省多少」，不写盘
 *     node strip-comments.js --check        # 只检查现有 web-dist/ 里还有没有注释
 *     node strip-comments.js --no-manifest  # 只产出文件，不生成 version.json
 *
 * 一键（推荐）：根目录 `1-生成上线包.bat` —— 去注释 + 给 web-dist/ 生成清单 + 给 web/ 生成清单。
 *
 * ## 也可以当模块用
 *
 *     const { stripProject, findLeftoverComments, walk } = require('./strip-comments')
 *     stripProject({ src, out })            // 只产出文件（不生成清单）
 *
 * ⚠ 为什么要能当模块用：本机**从 node 里 spawn node 会 `EBUSY`**（见 MEMORY），
 *   所以 `tools/checks/strip-check.js` 不能 `execFileSync` 本脚本 —— 它 require 进去、同进程跑。
 *
 * ## 怎么去注释（为什么不自己写 tokenizer）
 *
 * JS / CSS 交给 **esbuild**（`minifyWhitespace` 只删空白与注释，不做语法压缩、不改标识符）——
 * 自己写 tokenizer 要处理正则字面量 / 模板串 / 除号歧义，写错就是**删掉真正的代码**，
 * 而 esbuild 是久经考验的解析器，本项目本来就在用它。
 *
 * ⚠ 两个必须显式设的开关：
 *   · `legalComments: "none"` —— 默认是 `inline`，会把 `/*! ... *\/` 这类「法律注释」留下来。
 *   · `charset: "utf8"` —— 默认 ascii 会把中文转成 `\uXXXX`，数据表会**变大**一大截。
 *
 * HTML 用自己写的极简剥离（`<!-- ... -->`）：两个 HTML 都**没有内联** `<script>`/`<style>`
 * （全是 `<script src>`），所以不存在「把 JS 里的 `-->` 当注释」的风险；为将来保险，
 * 内联块的内容仍然整段跳过。HTML 里剥掉的注释**保留换行**（行号不变）。
 *
 * ⚠⚠ **产出目录会先被清空**：只覆盖不清理的话，源里删掉的文件会留在上线包里被一起传上去。
 *
 * 验证：`node tools/checks/strip-check.js` —— web/ 与 web-dist/ 各解析一次真实抓包，
 * 要求 `exportJson` **逐字节一致**（只允许时间戳字段不同）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;

/** 清单自己由 gen-hot-manifest.js 生成（它是「对产出目录的描述」，不能从源里抄） */
const SKIP = ['version.json'];
const BIN_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.pcap'];

/**
 * esbuild 装在**共享的隔离 workspace** 里（不在本仓库内），所以不能只靠 `require('esbuild')`
 * —— 那样必须调用方先设好 NODE_PATH，双击 .bat 就会失败。这里按几个已知位置找一遍。
 */
let esbuild = null;
(function loadEsbuild() {
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const cands = [
    'esbuild',
    process.env.ROCO_ESBUILD,
    home && path.join(home, '.workbuddy/binaries/node/workspace/node_modules/esbuild'),
    path.join(ROOT, 'node_modules/esbuild'),
    'C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules/esbuild',
  ].filter(Boolean);
  for (const c of cands) {
    try { esbuild = require(c); return; } catch (e) { /* 试下一个 */ }
  }
})();

/** 递归列出目录下所有文件（相对 dir 的路径，正斜杠） */
function walk(dir, prefix, out) {
  out = out || [];
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const r = prefix ? prefix + '/' + name : name;
    if (fs.statSync(full).isDirectory()) walk(full, r, out);
    else out.push(r);
  }
  return out;
}

/** HTML：剥掉 `<!-- ... -->`，**保留换行**（行号不变，view-source 里行号还对得上） */
function stripHtmlComments(s) {
  const blank = (c) => c.replace(/[^\n]/g, '');
  const blocks = [];
  let out = '';
  let last = 0;
  // 内联 <script>/<style> 的内容整段跳过（本项目没有，但别为将来埋雷）
  const re = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
  let m;
  while ((m = re.exec(s))) {
    out += s.slice(last, m.index).replace(/<!--[\s\S]*?-->/g, blank);
    blocks.push(m[0]);
    out += '\u0000B' + (blocks.length - 1) + '\u0000';
    last = m.index + m[0].length;
  }
  out += s.slice(last).replace(/<!--[\s\S]*?-->/g, blank);
  return out.replace(/\u0000B(\d+)\u0000/g, (_, i) => blocks[+i]);
}

/** 处理单个文件：返回 { out:Buffer, before, after, how } */
function stripOne(srcDir, rel) {
  const ext = path.extname(rel).toLowerCase();
  const src = fs.readFileSync(path.join(srcDir, rel));
  const before = src.length;
  if (BIN_EXT.indexOf(ext) >= 0) return { out: src, before, after: before, how: '原样' };
  const code = src.toString('utf8');
  if (ext === '.html' || ext === '.htm') {
    const s = stripHtmlComments(code);
    return { out: Buffer.from(s, 'utf8'), before, after: Buffer.byteLength(s), how: 'HTML' };
  }
  if (ext === '.js' || ext === '.mjs' || ext === '.css') {
    if (!esbuild) throw new Error('缺少 esbuild —— 装到共享 node_modules 后再跑：npm i esbuild');
    const res = esbuild.transformSync(code, {
      loader: ext === '.css' ? 'css' : 'js',
      minifyWhitespace: true,      // 只删空白 + 注释；不做语法压缩、不改名字
      legalComments: 'none',       // 默认 inline 会把 /*! *\/ 留下来
      charset: 'utf8',             // 默认 ascii 会把中文转成 \uXXXX，数据表会变大
    });
    return { out: Buffer.from(res.code, 'utf8'), before, after: Buffer.byteLength(res.code), how: ext === '.css' ? 'CSS' : 'JS' };
  }
  return { out: src, before, after: before, how: '原样' };
}

/** 产出目录里「还有没有注释」的体检：再跑一遍变换，**内容变了就说明上一遍没清干净**（幂等即干净） */
function findLeftoverComments(dir) {
  const bad = [];
  for (const r of walk(dir)) {
    const ext = path.extname(r).toLowerCase();
    const p = path.join(dir, r);
    if (ext === '.html' || ext === '.htm') {
      if (/<!--[\s\S]*?-->/.test(fs.readFileSync(p, 'utf8'))) bad.push(r + ' 里还有 <!-- -->');
    } else if (ext === '.js' || ext === '.css') {
      const code = fs.readFileSync(p, 'utf8');
      const res = esbuild.transformSync(code, {
        loader: ext === '.css' ? 'css' : 'js', minifyWhitespace: true, legalComments: 'none', charset: 'utf8',
      });
      if (res.code !== code) bad.push(r + ' 再压一遍还有变化（说明还有注释残留）');
    }
  }
  return bad;
}

/** 只允许删「产出目录」：绝不碰源目录 / 仓库根 / 盘根 */
function rmrf(dir, opts) {
  if (!fs.existsSync(dir)) return;
  const guard = [opts && opts.src, ROOT, path.parse(ROOT).root].filter(Boolean).map((p) => path.resolve(p));
  if (guard.indexOf(path.resolve(dir)) >= 0) throw new Error('拒绝删除 ' + dir + '（那不是一个独立的产出目录）');
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * 把 src 去注释后写到 out。返回 { files, bytesIn, bytesOut, details }。
 * ⚠ 会先清空 out（见文件头说明）。
 */
function stripProject(opts) {
  const src = path.resolve(opts.src);
  const out = path.resolve(opts.out);
  const files = walk(src).filter((r) => SKIP.indexOf(r) < 0);
  const details = files.map((r) => Object.assign({ r }, stripOne(src, r)));
  let bytesIn = 0, bytesOut = 0;
  details.forEach((d) => { bytesIn += d.before; bytesOut += d.after; });

  if (!opts.dryRun) {
    rmrf(out, { src: src });
    for (const d of details) {
      const dst = path.join(out, d.r.split('/').join(path.sep));
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, d.out);
    }
  }
  return { files, details, bytesIn, bytesOut, src, out };
}

module.exports = { ROOT, walk, stripHtmlComments, stripOne, findLeftoverComments, stripProject, SKIP, isEsbuildReady: () => !!esbuild };

// ================================================================ 命令行
function cli() {
  const argv = process.argv.slice(2);
  const argOf = (name, dflt) => {
    const i = argv.indexOf('--' + name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
  };
  const SRC = path.resolve(ROOT, argOf('src', 'web'));
  const OUT = path.resolve(ROOT, argOf('out', 'web-dist'));
  const LIST_ONLY = argv.includes('--list');
  const CHECK_ONLY = argv.includes('--check');
  const NO_MANIFEST = argv.includes('--no-manifest');
  const rel = (p) => path.relative(ROOT, p).replace(/\\/g, '/');

  if (!fs.existsSync(SRC)) { console.error('源目录不存在：' + SRC); process.exit(1); }

  if (CHECK_ONLY) {
    if (!fs.existsSync(OUT)) { console.error('产出目录不存在：' + OUT); process.exit(1); }
    if (!esbuild) { console.error('缺少 esbuild，无法做「还有没有注释」的体检'); process.exit(1); }
    const bad = findLeftoverComments(OUT);
    console.log('检查 ' + rel(OUT) + ' …');
    if (bad.length) { bad.forEach((b) => console.log('  ✗ ' + b)); console.log('\n还有注释残留（失败）'); process.exit(1); }
    console.log('  ✓ 没有注释残留');
    return;
  }

  const r = stripProject({ src: SRC, out: OUT, dryRun: LIST_ONLY });
  console.log((LIST_ONLY ? '试算' : '生成上线包') + '：' + rel(SRC) + ' → ' + rel(OUT) + '\n');
  const byExt = {};
  for (const x of r.details) {
    const ext = path.extname(x.r).toLowerCase() || '(无)';
    byExt[ext] = byExt[ext] || { n: 0, a: 0, b: 0 };
    byExt[ext].n++; byExt[ext].a += x.before; byExt[ext].b += x.after;
    // 只逐条打印「降幅明显」的，不然刷屏
    if (!LIST_ONLY && x.before - x.after > 2048) {
      console.log('  ' + x.r.padEnd(30) + (x.before / 1024).toFixed(0).padStart(7) + ' KB → ' +
        (x.after / 1024).toFixed(0).padStart(6) + ' KB  (-' +
        (((x.before - x.after) / x.before) * 100).toFixed(0) + '%)  ' + x.how);
    }
  }
  console.log('\n按类型：');
  Object.keys(byExt).sort().forEach((e) => {
    const v = byExt[e];
    console.log('  ' + e.padEnd(8) + String(v.n).padStart(3) + ' 个   ' +
      (v.a / 1024).toFixed(0).padStart(7) + ' KB → ' + (v.b / 1024).toFixed(0).padStart(6) + ' KB');
  });
  console.log('\n合计：' + r.files.length + ' 个文件  ' + (r.bytesIn / 1024).toFixed(0) + ' KB → ' +
    (r.bytesOut / 1024).toFixed(0) + ' KB   (-' + (((r.bytesIn - r.bytesOut) / r.bytesIn) * 100).toFixed(1) + '%)');
  if (LIST_ONLY) return;

  console.log('\n已写出 ' + rel(OUT) + '/（' + r.files.length + ' 个文件）');
  const bad = findLeftoverComments(OUT);
  if (bad.length) {
    console.error('\n⚠ 产出里还有注释残留：');
    bad.forEach((b) => console.error('  ✗ ' + b));
    process.exit(1);
  }
  console.log('自检：产出里没有注释残留 ✓');
  if (NO_MANIFEST) return;
  console.log('\n下一步：node gen-hot-manifest.js ' + rel(OUT) + '  → 传 ' + rel(OUT) + '/ 上线');
}

if (require.main === module) cli();
