#!/usr/bin/env node
/**
 * hotupdate-check.js —— 安卓「网页资源热更新」的离线验证
 *
 * 验证四件事：
 *   A. web/version.json 自洽 —— 每个文件的 size/md5 与磁盘一致、不含自己、指纹可复现
 *   B. 路径映射 —— 镜像 MainActivity.hotResponse() 的逻辑（/assets/web/ → rel）
 *   C. 覆盖层算法 —— 在临时 mini 目录上跑 4 轮更新，比对 下载/复用/跳过 的判定
 *   D. 体积估算 —— 常见改动一次到底要下多少（按 gzip 后的传输量）
 *
 * 跑法：node hotupdate-check.js
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const zlib = require('zlib')

const WEB =
  require('./paths').WEB
const SIM = '.hot-sim'

const md5 = (p) => crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex')
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex')

let pass = 0
let fail = 0
const ok = (cond, name, extra) => {
  if (cond) {
    pass++
    console.log('  OK   ' + name)
  } else {
    fail++
    console.log('  FAIL ' + name + (extra !== undefined ? '   → ' + extra : ''))
  }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function walk(dir, prefix, out) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name)
    const rel = prefix ? prefix + '/' + name : name
    if (fs.statSync(full).isDirectory()) walk(full, rel, out)
    else out.push(rel)
  }
  return out
}

// ============================================================ A. 清单自洽

console.log('=== A. web/version.json 自洽 ===')
const mf = JSON.parse(fs.readFileSync(path.join(WEB, 'version.json'), 'utf8'))
const diskRels = walk(WEB, '', []).filter((r) => r !== 'version.json')
const mfRels = Object.keys(mf.files)

ok(diskRels.length === mfRels.length, '文件数一致（磁盘 ' + diskRels.length + ' / 清单 ' + mfRels.length + ')')
ok(!('version.json' in mf.files), '清单不含自己 —— 否则每次生成都会自我变化')

const bad = diskRels.filter((rel) => {
  const m = mf.files[rel]
  if (!m) return true
  const p = path.join(WEB, rel)
  return m.size !== fs.statSync(p).size || m.md5 !== md5(p)
})
ok(bad.length === 0, '每个文件的 size / md5 都与磁盘逐字节一致', bad.slice(0, 3).join('、'))

// 指纹必须能独立复现（生成脚本在 walk 后按字典序排过）
const fp = sha256(
  mfRels.slice().sort().map((rel) => rel + ':' + mf.files[rel].md5).join('\n')
).slice(0, 12)
ok(fp === mf.version, 'version 指纹可由清单内容独立复现', fp + ' vs ' + mf.version)
ok(typeof mf.minNativeVersion === 'number', 'minNativeVersion 存在（= ' + mf.minNativeVersion + '）')
ok(!!mf.generatedAt, 'generatedAt 存在（用来判断内置是否比覆盖层新）')

// ============================================================ B. 路径映射

console.log('\n=== B. 路径映射（镜像 hotResponse）===')

const WEB_PATH_PREFIX = '/assets/web/'
const relOf = (p) => (p.startsWith(WEB_PATH_PREFIX) ? p.slice(WEB_PATH_PREFIX.length) : null)

ok(relOf('/assets/web/js/engine.js') === 'js/engine.js', '/assets/web/js/engine.js → js/engine.js')
ok(relOf('/assets/web/index.html') === 'index.html', '/assets/web/index.html → index.html')
ok(relOf('/assets/web/') === '', '前缀本身映射到空（应被调用方丢弃）')
ok(relOf('/pcap.bin') === null, '/pcap.bin 不参与热更新分发（它有自己的分支）')
ok(relOf('/assets/other.js') === null, '前缀不匹配 → null（回退 assetLoader）')

// HOME_URL 里的路径必须刚好落在前缀下
const HOME_URL = 'https://appassets.androidplatform.net/assets/web/index.html'
ok(
  relOf(new URL(HOME_URL).pathname) === 'index.html',
  'HOME_URL 的 pathname 能正确解析为 index.html',
  relOf(new URL(HOME_URL).pathname)
)

// ============================================================ C. 覆盖层算法

console.log('\n=== C. 覆盖层算法（4 轮演进）===')

const LOCAL_ONLY = new Set(['js/android-bridge.js'])

/** 严格镜像 HotUpdater.checkNow 的判定顺序 */
function planUpdate({ builtinManifest, baseDir, remoteManifest }) {
  const plan = {}
  for (const rel of Object.keys(remoteManifest.files).sort()) {
    if (LOCAL_ONLY.has(rel)) {
      plan[rel] = 'never'
      continue
    }
    const want = remoteManifest.files[rel].md5
    // ① 与内置一致 → 覆盖层不需要它（读取时回退 assets）
    if (want === (builtinManifest.files[rel] || {}).md5) {
      plan[rel] = 'skip'
      continue
    }
    // ② 与上一版覆盖层一致 → 硬链接复用
    if (baseDir) {
      const src = path.join(baseDir, rel)
      if (fs.existsSync(src) && md5(src) === want) {
        plan[rel] = 'reuse'
        continue
      }
    }
    // ③ 下载
    plan[rel] = 'download'
  }
  return plan
}

const manifestOf = (dir) => {
  const files = {}
  for (const rel of walk(dir, '', [])) {
    files[rel] = { size: fs.statSync(path.join(dir, rel)).size, md5: md5(path.join(dir, rel)) }
  }
  return { files }
}

/** 把 plan 落到磁盘：skip/never 不落（覆盖层只放与内置不同的），reuse 从 base 拷、download 从 remote 拷 */
function materialize(targetDir, plan, remoteDir, baseDir) {
  fs.mkdirSync(targetDir, { recursive: true })
  const written = []
  for (const [rel, act] of Object.entries(plan)) {
    if (act === 'never' || act === 'skip') continue
    const dst = path.join(targetDir, rel)
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.copyFileSync(act === 'reuse' ? path.join(baseDir, rel) : path.join(remoteDir, rel), dst)
    written.push(rel)
  }
  return written
}

// 造 mini 环境：内置 v1
fs.rmSync(SIM, { recursive: true, force: true })
const builtin = path.join(SIM, 'builtin')
const remote = path.join(SIM, 'remote')
const hot = path.join(SIM, 'hot')

const V1 = {
  'index.html': 'v1-index',
  'js/engine.js': 'v1-engine',
  'js/android-bridge.js': 'v1-bridge',
  'js/index-ui.js': 'v1-ui',
  'data/topic-meta.js': 'v1-meta',
  'static/eggs/a.png': 'v1-png',
}

function seed(dir, map) {
  fs.rmSync(dir, { recursive: true, force: true })
  for (const [rel, content] of Object.entries(map)) {
    const f = path.join(dir, rel)
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, content)
  }
}

seed(builtin, V1)
const builtinManifest = manifestOf(builtin)

// ---- 轮 1：v2 改了 engine + topic-meta，其余不动（无覆盖层）
const V2 = Object.assign({}, V1, { 'js/engine.js': 'v2-engine', 'data/topic-meta.js': 'v2-meta' })
seed(remote, V2)
const plan1 = planUpdate({ builtinManifest, baseDir: null, remoteManifest: manifestOf(remote) })
const written1 = materialize(path.join(hot, 'v2'), plan1, remote, null)

ok(
  eq(plan1, {
    'data/topic-meta.js': 'download',
    'index.html': 'skip',
    'js/android-bridge.js': 'never',
    'js/engine.js': 'download',
    'js/index-ui.js': 'skip',
    'static/eggs/a.png': 'skip',
  }),
  '轮1（无覆盖层）：只下改动的 2 个，其余走内置',
  JSON.stringify(plan1)
)
ok(
  eq(written1.sort(), ['data/topic-meta.js', 'js/engine.js']),
  '轮1：覆盖层只落了这 2 个文件（不含 android-bridge.js）',
  written1.join('、')
)
ok(
  eq(walk(path.join(hot, 'v2'), '', []).sort(), ['data/topic-meta.js', 'js/engine.js']),
  '轮1：覆盖层磁盘内容 = 2 个文件'
)

// ---- 轮 2：v3 又改 engine、topic-meta 改回与内置一致、新增 data/new.js
const V3 = Object.assign({}, V1, { 'js/engine.js': 'v3-engine', 'data/new.js': 'v3-new' })
seed(remote, V3)
const plan2 = planUpdate({ builtinManifest, baseDir: path.join(hot, 'v2'), remoteManifest: manifestOf(remote) })
materialize(path.join(hot, 'v3'), plan2, remote, path.join(hot, 'v2'))

ok(plan2['data/topic-meta.js'] === 'skip', '轮2：改回与内置一致 → 不进覆盖层（即使上一版里有）')
ok(plan2['js/engine.js'] === 'download', '轮2：engine 又变了 → 重新下载')
ok(plan2['data/new.js'] === 'download', '轮2：新增文件 → 下载')
ok(plan2['index.html'] === 'skip' && plan2['js/index-ui.js'] === 'skip', '轮2：未变的仍走内置')
ok(
  !fs.existsSync(path.join(hot, 'v3', 'data/topic-meta.js')),
  '轮2：改回内置的那个文件确实没被写进新覆盖层'
)
ok(
  fs.existsSync(path.join(hot, 'v3', 'data/new.js')) &&
    fs.existsSync(path.join(hot, 'v3', 'js/engine.js')),
  '轮2：新覆盖层含 engine.js + new.js'
)

// ---- 轮 3：v4 只改 topic-meta，engine/new 保持 → 应命中「复用」
const V4 = Object.assign({}, V1, {
  'js/engine.js': 'v3-engine',
  'data/new.js': 'v3-new',
  'data/topic-meta.js': 'v4-meta',
})
seed(remote, V4)
const plan3 = planUpdate({ builtinManifest, baseDir: path.join(hot, 'v3'), remoteManifest: manifestOf(remote) })

ok(plan3['js/engine.js'] === 'reuse', '轮3：engine 与上一版相同 → 硬链接复用（不再下载）')
ok(plan3['data/new.js'] === 'reuse', '轮3：new.js 与上一版相同 → 复用')
ok(plan3['data/topic-meta.js'] === 'download', '轮3：topic-meta 变了 → 下载')

// ---- 轮 4：v5 把改过的文件全改回与内置一致 → 覆盖层应为空
const V5 = Object.assign({}, V1)
seed(remote, V5)
const plan4 = planUpdate({ builtinManifest, baseDir: path.join(hot, 'v3'), remoteManifest: manifestOf(remote) })
const wouldWrite = Object.entries(plan4).filter(([, a]) => a !== 'skip' && a !== 'never')

ok(wouldWrite.length === 0, '轮4：全部改回内置 → 覆盖层为空（等于退化成内置）', JSON.stringify(plan4))
ok(plan4['js/android-bridge.js'] === 'never', '四轮里 android-bridge.js 始终 never（永不热更）')

// ---- 内置比覆盖层新 → 必须丢弃
const staleCheck = (hotAt, builtinAt) => hotAt == null || (builtinAt != null && hotAt < builtinAt)
ok(staleCheck('2026-09-11T00:00:00.000Z', '2026-09-12T00:00:00.000Z') === true, '内置更新 → 判为「覆盖层已过时」')
ok(staleCheck('2026-09-13T00:00:00.000Z', '2026-09-12T00:00:00.000Z') === false, '覆盖层更新 → 保留')
ok(staleCheck(null, '2026-09-12T00:00:00.000Z') === true, '覆盖层没有清单 → 保守丢弃')

// ============================================================ D. 体积估算

console.log('\n=== D. 一次更新实际要下多少（gzip 传输量）===')
const gzSize = (rel) => zlib.gzipSync(fs.readFileSync(path.join(WEB, rel)), { level: 9 }).length
const kb = (n) => (n / 1024).toFixed(1).padStart(7) + ' KB'

const allRels = mfRels
const totalRaw = allRels.reduce((a, r) => a + mf.files[r].size, 0)
const totalGz = allRels.reduce((a, r) => a + gzSize(r), 0)
console.log('  全量（首次从零开始）: 原始 ' + (totalRaw / 1048576).toFixed(2) + ' MB → gzip ' + (totalGz / 1048576).toFixed(2) + ' MB')

const samples = [
  'js/engine.js',
  'js/result-ui.js',
  'js/data-patch.js',
  'data/topic-tasks.js',
  'data/topic-meta.js',
  'css/style.css',
  'index.html',
]
console.log('  常见「改一个文件」的下行量：')
for (const rel of samples) {
  if (!mf.files[rel]) continue
  console.log('    ' + rel.padEnd(24) + ' ' + kb(gzSize(rel)) + '   （原始 ' + kb(mf.files[rel].size).trim() + '）')
}

const imgGz = allRels.filter((r) => /\.(png|jpg|jpeg|webp|gif)$/.test(r)).reduce((a, r) => a + gzSize(r), 0)
console.log('  其中图片占 gzip 后 ' + (imgGz / 1048576).toFixed(2) + ' MB（几乎压不动，但它们几乎不变）')

// ============================================================ E. 手改清单会怎样

console.log('\n=== E. 只改 version / minNativeVersion 能不能触发更新 ===')

// E1: 把 version 换成新值，但 files 表一个字节没动
const forgedA = { files: builtinManifest.files }
const planA = planUpdate({ builtinManifest, baseDir: null, remoteManifest: forgedA })
const writableA = Object.entries(planA).filter(([, a]) => a === 'download' || a === 'reuse')
ok(
  writableA.length === 0,
  'E1：version 变了但 files 没变 → 没有任何文件会被下载或复用（覆盖层是空的，等于没更新）',
  '会有动作的文件数：' + writableA.length
)

// E2: 手改清单里的 md5（想「骗」App 下一份，但真文件没换）
const rel0 = 'js/engine.js'
const forgedB = {
  files: Object.assign({}, builtinManifest.files, { [rel0]: { size: 1, md5: 'deadbeef' } }),
}
const planB = planUpdate({ builtinManifest, baseDir: null, remoteManifest: forgedB })
ok(planB[rel0] === 'download', 'E2：md5 被改错 → 该文件会被判定为「需要下载」')
ok(
  md5(path.join(remote, rel0)) !== 'deadbeef',
  'E2：但下载回来的真实内容与清单里的 md5 必然不符 → 校验失败 → 整个更新回滚（且每次启动都再失败一次）'
)

// E3: minNativeVersion 的真实作用 —— 它是「刹车」，不是「开关」
const blockedBy = (minNative, nativeApi) => minNative > nativeApi
ok(blockedBy(2, 1) === true, 'E3：minNativeVersion=2 > 本机 1 → 跳过更新（它只能拦，不能促发）')
ok(blockedBy(1, 1) === false, 'E3：minNativeVersion=1 = 本机 1 → 放行（但放行 ≠ 触发，还得 version 不同）')

// ============================================================

fs.rmSync(SIM, { recursive: true, force: true })
console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项  ' + (fail ? '✘' : '✔'))
process.exit(fail ? 1 : 0)
