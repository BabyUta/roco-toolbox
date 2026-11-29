#!/usr/bin/env node
/**
 * gen-hot-manifest.js —— 生成 web/version.json（安卓端「网页资源热更新」清单）
 *
 * 用法：在工程目录下执行 `node gen-hot-manifest.js`
 *
 * ## 这个文件是干什么的
 *
 * 安卓版启动时会去 `https://roco.lua.hk/version.json` 拉这份清单，和手机上的版本比对，
 * **只下载「不一样」的文件** —— 于是改网页不用再让所有人重装 APK。
 *
 * 这一个文件一举三用：
 *   ① 传到线上  → App 拉它比对差异
 *   ② 打进 APK  → 作为「内置基线」清单（assets/web/version.json）
 *   ③ version 是**内容指纹**（不是时间戳）→ 内容没变就不会触发无意义的更新
 *
 * ## 什么时候要跑
 *
 * **改了 web/ 里任何东西、准备传到 roco.lua.hk 之前**，都要重跑一次。
 * 它是**幂等**的：内容没变时重复跑不会产生任何差异（连 generatedAt 都沿用上次的）。
 *
 * ⚠ 清单里**不能**包含 version.json 自己，否则每次生成都自我变化、版本永远在变。
 *
 * ⚠⚠ 「原生接口版本」有**两个**概念，别混（2026-09-29 分的家，之前混用一个，出过事）：
 *
 *   ① `appNativeVersion`（= 本包 APK 提供的接口版本，跟着原生代码走）
 *      只用来「告诉网页：最新 App 到几了」，**不拦任何东西**。
 *      网页侧（`web/js/native-update-notice.js` 的 `NEED_NATIVE_API`）拿它和自己需要的比，
 *      不够就在首页挂「App 版本过旧，请更新」横幅 —— 这是提示，不是刹车。
 *
 *   ② `minNativeVersion`（= **硬门禁**，默认 1 = 不挡）
 *      ⚠⚠ 一旦把它抬上去，`HotUpdater` 对旧 APK 的表现是**整块 return、一个文件都不下**，
 *         而且只把理由写进 `lastResult` —— 旧 APK 的界面**没有任何地方读它**，
 *         于是用户那边就是「App 打开跟以前一模一样，什么都不提示」。
 *         更死的是：更新被自己挡住了，就再没有渠道把提示送进去（死循环）。
 *      👉 所以**加了原生方法不要动它**，靠网页的能力探测 + 上面的横幅提示就够了。
 *         它只在「网页与旧原生彻底不兼容（打开就白屏）」这种极端情况下才该 > 1，
 *         而且那种时候你也**必须**同时发一个新 APK，否则旧用户永远静默卡死。
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

// 目录参数：默认 web/（带注释的源码）；生成上线包清单时传 web-dist
//   node gen-hot-manifest.js            → web/version.json       （源码，本地用）
//   node gen-hot-manifest.js web-dist   → web-dist/version.json  （上线用）
// ⚠ 清单是**对目录内容的描述**，所以必须对着"要上传的那个目录"生成，
//   两份内容不同 → md5 不同 → 传错清单会让 App 判定"版本没变"、什么都不做。
const WEB = path.resolve(__dirname, process.argv[2] || 'web')
const OUT = path.join(WEB, 'version.json')

/** 本 APK 提供的原生接口版本 —— 必须与 HotUpdater.kt 的 NATIVE_API_VERSION、
 *  `web/js/native-update-notice.js` 的 NEED_NATIVE_API 三处一致
 *  （tools/checks/nativeapi-check.js 会拦住不一致）。*/
const NATIVE_API_VERSION = 2

/**
 * 硬门禁（写进清单的 `minNativeVersion`）：**默认 1 = 不拦**。
 * 抬到 >1 的后果见文件头部 ② —— 旧 APK 会被整块冻结且**没有任何渠道**通知它。
 * 真要抬，请先确认「网页在旧原生上打开就白屏」。
 */
const HARD_MIN_NATIVE = 1

/** App 下载页 —— 网页那条「App 版本过旧」横幅上的按钮指向它 */
const APP_UPDATE_URL = 'https://roco.lua.hk/download/'

/** 网页资源站（与 PC 端同一套 web/）*/
const BASE_URL = 'https://roco.lua.hk/'

const SELF = 'version.json'

const md5 = (p) => crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex')

function walk(dir, prefix, out) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name)
    const rel = prefix ? prefix + '/' + name : name
    const st = fs.statSync(full)
    if (st.isDirectory()) walk(full, rel, out)
    else if (rel !== SELF) out.push({ rel, size: st.size, md5: md5(full) })
  }
}

const files = []
walk(WEB, '', files)
// 按路径字典序排：清单的键顺序可预测，指纹也好在别处独立复现
files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))

// version = 所有「路径:md5」排序拼接后的指纹。内容不变 → 指纹不变。
const version = crypto
  .createHash('sha256')
  .update(files.map((f) => f.rel + ':' + f.md5).join('\n'))
  .digest('hex')
  .slice(0, 12)

const doc = {
  version,
  // ⚠ 字段名不能改：已经发出去的旧 APK 只认 `minNativeVersion` 这一个名字，
  //   改名等于对旧 APK 宣告「没有门禁」（optInt 默认 0 → 永不拦）。
  minNativeVersion: HARD_MIN_NATIVE,
  // 只作展示 / 提示用，不参与任何拦截判定
  appNativeVersion: NATIVE_API_VERSION,
  appUpdateUrl: APP_UPDATE_URL,
  generatedAt: new Date().toISOString(),
  baseUrl: BASE_URL,
  files: {},
}
for (const f of files) doc.files[f.rel] = { size: f.size, md5: f.md5 }

// 幂等：内容指纹没变时沿用上一次的 generatedAt，否则每次重跑都产生新时间戳 →
// version.json 每次都"变了" → 明明什么都没改却要重新同步 assets、重新打包 APK。
try {
  const prev = JSON.parse(fs.readFileSync(OUT, 'utf8'))
  if (prev.version === version && prev.generatedAt) doc.generatedAt = prev.generatedAt
} catch (_) {
  /* 首次生成 / 旧文件损坏：用当前时间 */
}

const json = JSON.stringify(doc, null, 2) + '\n'
fs.writeFileSync(OUT, json, 'utf8')

const total = files.reduce((a, f) => a + f.size, 0)
const byDir = {}
for (const f of files) {
  const top = f.rel.includes('/') ? f.rel.split('/')[0] + '/' : '(根目录)'
  byDir[top] = byDir[top] || { n: 0, bytes: 0 }
  byDir[top].n++
  byDir[top].bytes += f.size
}

console.log('已写出', OUT)
console.log('  version 指纹 :', version, '（内容不变则不变）')
console.log('  文件数       :', files.length, ' 合计', (total / 1048576).toFixed(2), 'MB')
console.log('  JSON 大小    :', Buffer.byteLength(json), '字节')
console.log('  原生接口     : 本包提供 ' + NATIVE_API_VERSION,
  '｜ 硬门禁 minNativeVersion = ' + HARD_MIN_NATIVE, HARD_MIN_NATIVE > 1 ? '⚠ 会让旧 APK 静默冻结' : '（不拦，正常）')
console.log('  按目录：')
for (const [k, v] of Object.entries(byDir).sort((a, b) => b[1].bytes - a[1].bytes)) {
  console.log(
    '    ' + k.padEnd(12) + String(v.n).padStart(4) + ' 个  ' +
    (v.bytes / 1048576).toFixed(2).padStart(6) + ' MB'
  )
}

console.log()
console.log('────────────────────────────────────────────────────────────')
if (path.basename(WEB) === 'web-dist') {
  console.log(' 下一步：把 web-dist\\ 里的内容传到服务器（version.json 在里面）')
  console.log('         传完跑一次「2-核对线上.bat」确认没漏传（它默认就核对 web-dist\\）')
} else {
  console.log(' 注意：这是**源码目录** ' + path.basename(WEB) + '\\ 的清单 —— **不要上传它**。')
  console.log('       上线包请跑 1-生成上线包.bat（它会去注释 → 再写 web-dist\\version.json）')
}
console.log('────────────────────────────────────────────────────────────')
