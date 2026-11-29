#!/usr/bin/env node
/**
 * verify-hot-site.js —— 核对「线上文件」与「线上清单」是否一致
 *
 * ## 为什么需要它
 *
 * 安卓端只认 `version.json`：
 *   拉清单 → version 和本地一致 → **直接结束，什么都不做**。
 *
 * 所以如果你改完 `web/`、把文件传上服务器，却**忘了重跑 gen-hot-manifest.js**
 * （或忘了传新的清单），App 会认为「版本没变」而完全不动 ——
 * **文件明明换了，用户却永远看不到**。这个工具就是用来提前发现这件事的。
 *
 * 它同时报告两件事：
 *   ① 线上文件 vs 线上清单 —— 不一致 = **App 拿不到更新**（严重）
 *   ② 线上文件 vs 本地目录 —— 不一致 = 本地和线上不同步（该把哪边当准要想清楚）
 *
 * ## 用法
 *
 *     node verify-hot-site.js                    # 默认比 web/（**源码**，带注释）
 *     node verify-hot-site.js --dir web-dist     # ✅ 核对线上用这个（线上跑的就是它）
 *     node verify-hot-site.js --quick            # 只比大小（HEAD），快但可能漏掉同大小的改动
 *     node verify-hot-site.js --dir web-dist --pull   # 把「线上与本地不同」的文件拉回本地
 *
 * ⚠⚠ **核对线上必须带 `--dir web-dist`**。线上放的是**去注释的上线包**，
 *   而 `web/` 是带注释的源码 —— 拿源码去比，**每个文件都会被判成不同**（那不是故障，
 *   是注释还在）。双击 `2-核对线上.bat` 就行，它默认已经带上这个参数。
 *
 * ⚠ `--pull` 是**以线上为准**：会把目标目录里那些文件覆盖成线上的版本。
 *   - 目标是 `web-dist/`（建议）：拉回来的是**去注释的产物**，下次 `1-生成上线包.bat`
 *     会把它整个重建掉 —— 所以真要长期保留的改动，得手动挪回 `web/`（源码）。
 *   - 目标是 `web/`：会把**去注释的内容**盖到源码上，**注释就没了**。慎用。
 *   如果你的本地才是新的（改了还没传），别用 --pull —— 那会把本地改动丢掉。
 *   它专门用来收拾「不小心直接改了服务器」的情况；拉完**必须按提示重跑清单生成**。
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const BASE = 'https://roco.lua.hk/'
// 本地比对目录：默认 web/（源码）；核对线上要指到**上传的那个目录**：
//   node verify-hot-site.js --dir web-dist     （双击 2-核对线上.bat 就是这个）
const DIR_ARG = (() => {
  const i = process.argv.indexOf('--dir')
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null
})()
const WEB = path.resolve(__dirname, DIR_ARG || 'web')
// 用于打印：目录名（web / web-dist / 别的）
const WEB_NAME = path.basename(WEB) || WEB
const IS_DEPLOY_COPY = WEB_NAME === 'web-dist'
// ⚠ 线上放的是去注释的上线包；拿带注释的源码去比，② 段会把**每个文件**都报成不同
const COMPARING_SOURCE = !IS_DEPLOY_COPY && WEB_NAME === 'web'
// 拉回来之后该跑哪个清单命令（清单要跟着**目标目录**走）
const MANIFEST_CMD = 'node gen-hot-manifest.js' + (IS_DEPLOY_COPY ? '' : ' ' + WEB_NAME)
const CONCURRENCY = 8
const QUICK = process.argv.includes('--quick')
const PULL = process.argv.includes('--pull')

const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex')
const localPath = (rel) => path.join(WEB, rel.split('/').join(path.sep))
const localMd5 = (rel) => {
  try {
    return md5(fs.readFileSync(localPath(rel)))
  } catch (_) {
    return null
  }
}

async function fetchBuf(url) {
  const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return Buffer.from(await res.arrayBuffer())
}

async function headSize(url) {
  const res = await fetch(url, { method: 'HEAD', headers: { 'Cache-Control': 'no-cache' } })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const n = res.headers.get('content-length')
  return n == null ? null : Number(n)
}

// 小并发池
async function pool(items, worker, n) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (true) {
        const k = i++
        if (k >= items.length) return
        out[k] = await worker(items[k], k)
      }
    })
  )
  return out
}

async function main() {
  console.log('线上站点:', BASE)
  console.log('本地目录:', WEB_NAME, '（' + WEB + '）')
  console.log('模式    :', QUICK ? '快速（只比大小）' : '全量（下载比 md5）')
  if (COMPARING_SOURCE) {
    console.log()
    console.log('⚠ 正在拿「源码 web/」跟线上比 —— 线上放的是**去注释的上线包 web-dist/**，')
    console.log('  所以下面第 ② 段会把每个文件都报成「不同」，那是注释还在，不是故障。')
    console.log('  想核对线上请加：--dir web-dist（或直接双击 2-核对线上.bat，它默认就带这个）。')
  }
  console.log()

  // ---- 1. 线上清单
  let remoteManifest
  try {
    const buf = await fetchBuf(BASE + 'version.json?t=' + Date.now())
    remoteManifest = JSON.parse(buf.toString('utf8'))
  } catch (e) {
    console.log('✘ 拉不到线上 version.json：' + e.message)
    console.log('  → App 会安静地退回内置版本，不会更新。先把 web-dist/（含 version.json）传上线。')
    process.exit(1)
  }

  const remoteVersion = remoteManifest.version
  let localManifest = null
  let localVersion = '(本地没有清单)'
  try {
    localManifest = JSON.parse(fs.readFileSync(path.join(WEB, 'version.json'), 'utf8'))
    localVersion = localManifest.version
  } catch (_) {}

  console.log('线上清单 version:', remoteVersion, '｜ 文件', Object.keys(remoteManifest.files).length, '个')
  console.log('本地清单 version:', localVersion)
  if (remoteVersion === localVersion) {
    console.log('  → 两边清单相同')
  } else {
    console.log('  → ⚠ 两边清单不同：本地改过但没传上线（或线上改过但没拉回本地）')
  }
  if (!localManifest) {
    console.log('  ⚠ ' + WEB_NAME + '/version.json 不存在 —— ')
    console.log('    第 ② 段会没有可比对象（只剩 ① 段「线上文件 vs 线上清单」还有效）。')
    if (IS_DEPLOY_COPY) console.log('    先跑 1-生成上线包.bat 把 web-dist/ 建出来。')
    else console.log('    核对线上请加 --dir web-dist。')
  }
  console.log()

  const rels = Object.keys(remoteManifest.files).sort()
  console.log('正在核对', rels.length, '个文件...')

  let done = 0
  const results = await pool(
    rels,
    async (rel) => {
      const expect = remoteManifest.files[rel]
      const r = { rel, expect, liveSize: null, liveMd5: null, localMd5: localMd5(rel), err: null }
      try {
        if (QUICK) {
          r.liveSize = await headSize(BASE + rel)
        } else {
          const buf = await fetchBuf(BASE + rel)
          r.liveSize = buf.length
          r.liveMd5 = md5(buf)
        }
      } catch (e) {
        r.err = e.message
      }
      if (++done % 40 === 0) process.stdout.write('  ...' + done + '/' + rels.length + '\n')
      return r
    },
    CONCURRENCY
  )

  const missing = results.filter((r) => r.err)
  const sizeBad = results.filter((r) => !r.err && r.liveSize !== null && r.liveSize !== r.expect.size)
  const md5Bad = QUICK
    ? []
    : results.filter((r) => !r.err && r.liveMd5 && r.liveMd5 !== r.expect.md5)
  const localDiff = results.filter((r) => {
    if (r.err || !r.localMd5) return false
    const remoteMd5 = QUICK ? r.expect.md5 : r.liveMd5
    return remoteMd5 ? r.localMd5 !== remoteMd5 : false
  })

  console.log()
  console.log('=== ① 线上文件 vs 线上清单 ===')
  if (missing.length) {
    console.log('  ✘ 线上下载失败的 ' + missing.length + ' 个：')
    missing.slice(0, 10).forEach((r) => console.log('      ' + r.rel + '  (' + r.err + ')'))
  }
  const bad = QUICK ? sizeBad : md5Bad
  if (!bad.length && !missing.length) {
    console.log('  ✔ 全部一致 —— App 能正确拿到这个版本')
  } else {
    console.log('  ✘ ' + bad.length + ' 个文件的' + (QUICK ? '大小' : '内容') + '与清单不符：')
    bad.slice(0, 20).forEach((r) => {
      console.log(
        '      ' + r.rel.padEnd(30) +
        ' 清单 ' + String(r.expect.size).padStart(9) + ' 字节' +
        (QUICK ? '' : ' / ' + r.expect.md5.slice(0, 12)) +
        '   线上 ' + String(r.liveSize).padStart(9) + ' 字节' +
        (QUICK ? '' : ' / ' + String(r.liveMd5).slice(0, 12))
      )
    })
    if (bad.length > 20) console.log('      ...还有 ' + (bad.length - 20) + ' 个')
    console.log()
    console.log('  ⚠ 这些文件 App 永远拿不到 —— 它只看清单，清单说没变就什么都不做。')
    console.log('     修法：把**线上为准**的那几份拉回来（--dir web-dist --pull）→')
    console.log('          1-生成上线包.bat → 重新传 web-dist/ → 再核对一次。')
  }

  console.log()
  console.log('=== ② 线上文件 vs 本地 ' + WEB_NAME + '/ ===')
  if (!localDiff.length) {
    console.log('  ✔ 一致（本地与线上同步）')
  } else {
    console.log('  ⚠ ' + localDiff.length + ' 个文件本地与线上不同：')
    localDiff.slice(0, 20).forEach((r) => {
      console.log('      ' + r.rel.padEnd(30) + ' 本地 ' + String(r.localMd5).slice(0, 12) +
        '   线上 ' + (QUICK ? '(未取内容)' : String(r.liveMd5).slice(0, 12)))
    })
    if (localDiff.length > 20) console.log('      ...还有 ' + (localDiff.length - 20) + ' 个')
    console.log()
    if (COMPARING_SOURCE) {
      console.log('  → ⚠ 这是**假警报**：线上是去注释的上线包，本地是带注释的源码，两边本来就不同。')
      console.log('    要核对上传结果，请跑：node verify-hot-site.js --dir web-dist')
    } else {
      console.log('  → 哪边是准的由你决定：线上为准就把它们拉回 ' + WEB_NAME + '/（加 --pull）；')
      console.log('    本地为准就跑 1-生成上线包.bat，再把 web-dist/ 重新传一遍。')
    }
  }

  if (PULL) {
    console.log()
    console.log('=== ③ 拉取（--pull：以线上为准，覆盖本地 ' + WEB_NAME + '/）===')
    if (!localDiff.length) {
      console.log('  （没有差异，无需拉取）')
    } else {
      let pulled = 0
      for (const r of localDiff) {
        try {
          const buf = await fetchBuf(BASE + r.rel)
          const dst = localPath(r.rel)
          fs.mkdirSync(path.dirname(dst), { recursive: true })
          fs.writeFileSync(dst, buf)
          console.log('    ↓ ' + r.rel + '  ' + buf.length + ' 字节')
          pulled++
        } catch (e) {
          console.log('    ✘ ' + r.rel + '  ' + e.message)
        }
      }
      console.log('  已拉取 ' + pulled + '/' + localDiff.length + ' 个文件到本地 ' + WEB_NAME + '/')
      console.log()
      console.log('  ⚠ 现在必须重跑：' + MANIFEST_CMD)
      console.log('    （本地文件变了，清单要跟着更新；跑完再核对一次）')
      if (IS_DEPLOY_COPY) {
        console.log()
        console.log('  ⚠⚠ 拉回来的是**去注释的产物**，而且下次 1-生成上线包.bat 会把 web-dist/ 整个重建掉。')
        console.log('      所以：这些改动如果是要长期保留的，请手动挪进源码 web/，别只留在 web-dist/。')
      } else if (WEB_NAME === 'web') {
        console.log()
        console.log('  ⚠⚠ 你往**源码 web/** 里拉回来的是「去注释的内容」—— 这些文件的注释没了。')
        console.log('      git diff 能看到具体是哪几个；要保住注释就 git checkout 回来、改走 web-dist/。')
      }
    }
  }

  console.log()
  const okAll = !missing.length && !bad.length
  console.log(okAll ? '核对通过 ✔' : '核对发现问题 ✘')
  process.exit(okAll ? 0 : 1)
}

main().catch((e) => {
  console.error('运行出错:', e)
  process.exit(2)
})
