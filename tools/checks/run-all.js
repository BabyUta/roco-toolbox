/**
 * run-all.js —— 一键跑全部验收套件。
 *
 * 跑法：node run-all.js               跑全部套件
 *       node run-all.js mutfilter     只跑名字含该串的套件
 *
 * ⚠ 两个本机坑（都踩过）：
 *   ① 不能用 spawnSync(process.execPath)：本机 node 在隔离目录里，父进程就是它自己时
 *      spawn 会报 **EBUSY**（二进制被占用）。改成 shell 拉起子进程。
 *   ② 不要包一层 `cmd /c`：`cmd /d /s /c "…"` 在本机会直接「拒绝访问」。
 *      直接交给系统 shell 执行即可（Node 在 Windows 上会用 cmd，但路径交给 Node 自己拼）。
 *   输出重定向到 .run/<套件>.log，再从文件里读分数 —— 避免大输出堵管道。
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const DIR = __dirname;
const NODE_PATH = process.env.NODE_PATH || 'C:/Users/Administrator/.workbuddy/binaries/node/workspace/node_modules';

/** 默认套件（顺序即输出顺序）。新增套件记得加进来。 */
const SUITES = [
  'mutfilter-check.js',
  'mutfilter-e2e.js',
  'imgretry-check.js',
  'imgcooldown-unit.js',
  'img-resolve-check.js',
  'egggroup-check.js',
  'yiseegg-check.js',
  'eggcdn-check.js',
  'eggfallback-check.js',
  'eggicon-check.js',
  'copyable-check.js',
  'pcscale-check.js',
  'autonic-check.js',
  'guide-step-check.js',
  'hotupdate-check.js',
  'seo-check.js',
  'ux-check.js',
  'topic-check.js',
  'topic-done-check.js',
  'topic-owned-check.js',
  'topic-namemap-check.js',
  'tophb-extra-check.js',
  'v114data-check.js',
  'petmodal-check.js',
  'catfilter-check.js',
  'compact-check.js',
  'scale-check.js',
  'size-check.js',
  'manual-size-check.js',
  'newpet-size-check.js',
  'encyfix-check.js',
  'skill11-check.js',
  'skill12-check.js',
  'skill13-check.js',
  'grasstab-check.js',
  'appmenu-check.js',
  'grassmode-check.js',
  'pcapimport-check.js',
  'androidbridge-check.js',
  'bigstore-check.js',
  'strip-check.js',
  'nativeapi-check.js',
];

const filter = process.argv[2] || '';
const list = SUITES.filter((f, i, a) => a.indexOf(f) === i)
  .filter((f) => fs.existsSync(path.join(DIR, f)) && (!filter || f.indexOf(filter) >= 0));

const TMP = path.join(DIR, '.run');
fs.mkdirSync(TMP, { recursive: true });

let totalPass = 0, totalFail = 0;
const rows = [];

for (const f of list) {
  const logFile = path.join(TMP, f.replace(/\.js$/, '') + '.log');
  // 直接执行、由 shell 重定向；路径统一成正斜杠并加引号
  const q = (s) => '"' + String(s).replace(/\\/g, '/') + '"';
  const cmd = 'NODE_PATH=' + q(NODE_PATH) + ' ' + q(process.execPath) + ' ' + q(path.join(DIR, f)) + ' > ' + q(logFile) + ' 2>&1';
  let code = 0;
  try {
    execSync(cmd, { cwd: DIR, shell: 'bash', stdio: 'pipe', timeout: 300000 });
  } catch (e) {
    code = e.status == null ? -1 : e.status;
  }
  let out = '';
  try { out = fs.readFileSync(logFile, 'utf8'); } catch (e) { /* 没产出 */ }

  const m = out.match(/通过\s*(\d+)\s*项[，,]\s*失败\s*(\d+)\s*项/);
  const p = m ? +m[1] : 0;
  const fl = m ? +m[2] : 1;
  totalPass += p; totalFail += fl;
  rows.push({ f, p, fl, code, tail: out.split('\n').filter(Boolean).slice(-4).join('  ｜  ') });
}

console.log('\n================ 验收汇总 ================');
rows.forEach((r) => {
  console.log(('  ' + (r.fl === 0 ? 'PASS' : 'FAIL')).padEnd(8) + r.f.padEnd(28) + ('通过 ' + r.p).padEnd(11) + (r.fl ? '失败 ' + r.fl : ''));
});
console.log('------------------------------------------');
console.log('套件 ' + rows.length + ' 个 ｜ 断言 ' + totalPass + ' 通过 / ' + totalFail + ' 失败');
console.log('==========================================\n');

if (totalFail) {
  console.log('失败详情：');
  rows.filter((r) => r.fl).forEach((r) => console.log('  [' + r.f + '] ' + r.tail));
}

process.exit(totalFail ? 1 : 0);
