# Re洛克工具箱 · Roco Kingdom Toolbox

<div align="center">

**Turn Roco Kingdom packet captures into a compendium you can actually read**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows-blue.svg)](#)
[![Python](https://img.shields.io/badge/python-3.8%2B-blue.svg)](#)
[![Node](https://img.shields.io/badge/node-18%2B-green.svg)](#)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)

**English** · [简体中文](./README.zh-CN.md)

</div>

---

## ⚠️ Disclaimer & Data Provenance (read this first)

This project is **for learning, technical research and personal data backup only**.
Please understand the following before using it:

1. **This project provides no cheating functionality.** It does exactly three things:
   capture packets, decrypt them, and render the data into a readable UI.
   It does not modify game files, inject into processes, or play the game for you.
2. **Using third-party tools to capture game traffic may violate the game's Terms of
   Service.** The operator may take action against your account — during development we
   actually received a temporary ban notice. **Whether and how you use it is entirely
   your own decision, and the consequences are yours.**
3. **Data comes from analysis of the game client.** The compendium, skill, height/weight
   and quest tables in this repository were compiled by **parsing the game client's
   configuration tables** (generator scripts in `tools/audit/`). They are shipped here,
   and **contain no copyrighted original assets**.
4. **All images are served from the official CDN.** No game artwork is bundled in this
   repo, to avoid copyright infringement; a few icons with no official CDN are filled
   in on demand by scripts.
5. This project is **not affiliated with** the game developer and is not an official tool.

If you represent the game publisher and believe this repository is problematic,
please reach out via the channel described in [SECURITY.md](./SECURITY.md) —
we will cooperate fully.

---

## ✨ Features

### Capture & decryption

- **Three capture engines, auto-selected by quality**: system Raw Socket (zero drivers,
  zero install) → Npcap (used when already installed, best quality) → WinDivert (last
  resort). Rationale in [Why these engines](#-why-these-engines).
- **Full protocol stack built in-house**: TCP reassembly → AES-128-CBC decryption →
  protobuf parsing → business aggregation, all in `web/js/engine.js`, pure JS and
  cross-platform.
- **Live streaming**: captured bytes are pushed to the page over SSE and parsed
  incrementally as they arrive.

### Data display (7 tabs on the results page)

| Tab | Contents |
|---|---|
| Pet Box | All pets + search / filters / shiny & iridescent **two independent switches** / form labels |
| Egg Vault | Regular eggs / den eggs / **shiny eggs** (three-criterion detection, not name-based) |
|咕噜球 | Ball type stats and name completion |
| Fruits | Fruit collection status |
| Outfits | Costume / outfit list |
| Quests | 11 categories (capture / talent / evolution / intimacy / fruit / iridescent / shiny / form / boss / medal / skill), 468 pets / 2351 tasks |
| Grass Badge | Grass trial progress, **judged by exact form id** (same-name forms no longer overwrite each other) |

### Other

- **Height & weight visualization**: auto-detects Big Guy / Tiny One (weight only — ≤2 tiny, ≥98 big)
- **Export**: one-click JSON export, re-importable
- **Android client**: the same web pages run inside the app's WebView, with native
  overlay window and notification sound — root-free VPN capture, live parsing while you
  play. See [`android/`](./android/) (Kotlin source + bilingual docs)
- **Hot update**: manifest fingerprint + `?v=` in HTML as a double safety net,
  changes take effect immediately

---

## 🚀 Quick start

### Option 1: one-click launcher (recommended)

```bat
Right-click start-web.bat  →  Run as administrator
```

The script automatically:

1. Finds Python (tries `where python`, then common install locations)
2. Starts `cap-bridge` (capture API on `127.0.0.1:8765`)
3. Serves `web/` as static files (`127.0.0.1:8080`)
4. Opens your browser at <http://127.0.0.1:8080/index.html>

> **Why administrator rights**: capturing happens in kernel mode.
> The Raw Socket engine needs them too.

### Option 2: run the pieces separately

```bash
# Terminal 1: capture service
python cap-bridge/cap-bridge.py

# Terminal 2: web UI
python -m http.server 8080 --directory web
```

Then open <http://127.0.0.1:8080/index.html> in your browser.

### Requirements

| Dependency | Version | Notes |
|---|---|---|
| Windows | 10 / 11 | Windows only for now (depends on Winsock and the driver model) |
| Python | 3.8+ | `cap-bridge` uses **stdlib only**, zero third-party dependencies |
| Node.js | 18+ | For check scripts / manifest generation / release packaging |
| Browser | Chrome / Edge | Needs SSE and Web Crypto support |

---

## 🎮 Usage

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│ 1. Pick NIC  │ ──▶ │ 2. Start     │ ──▶ │ 3. Log into  │ ──▶ │ 4. Stop      │
│  (8195 def.) │     │  then log in │     │  the game    │     │  auto-parses │
└──────────────┘     └──────────────┘     └──────────────┘     └──────────────┘
```

| Step | Key point |
|---|---|
| 1 | Pick the NIC you are actually using; port defaults to `8195`. The page auto-selects the default NIC. |
| 2 | **Click "start capture" BEFORE logging in** — the AES key is delivered exactly once, in the login handshake frame. Miss it and the whole session stays undecryptable. |
| 3 | Once in game, wait in the open world until you see the "data collection complete" hint |
| 4 | Go back to the page, click "stop capture"; it parses automatically and jumps to the results page |

### Why these engines

| Engine | Driver needed | Blocked by AV? | Real-time | License |
|---|---|---|---|---|
| **Raw Socket (primary)** | **No** | **No** (uses built-in `tcpip.sys`) | Yes | none |
| Npcap (when present) | Yes | No (EV + WHQL signed) | Yes | free edition forbids redistribution, 5-machine limit |
| WinDivert (fallback) | No install | **Very likely** (BYOVD blacklist) | Yes | LGPLv3 |

- **Why WinDivert is only a fallback**: `WinDivert64.sys` is a well-known BYOVD driver;
  Huorong / 360 / Tencent PC Manager all blacklist it under "vulnerable driver
  blocking", so loading it gets blocked immediately.
- **Why Npcap is not auto-installed**: `wpcap.dll` is only a user-mode shell; the real
  packet collection is done by kernel-mode `npf.sys`, and Windows does not allow a
  user-mode program to load a `.sys` directly — **it must be installed**.
  The free edition of Npcap also **does not support silent install** (`/S` is OEM-only)
  and **explicitly forbids redistribution**. So this project **neither bundles nor
  auto-installs Npcap** — if it is already on the machine (e.g. you have Wireshark /
  Nmap) it is preferred; otherwise the zero-driver engine is used.

---

## 📁 Repository layout

```
roco-toolbox/
├── start-web.bat            ← one-click launcher (needs administrator)
├── README.md / CONTRIBUTING.md / SECURITY.md / LICENSE
│
├── web/                     ← web client source (commented; open this to debug)
│   ├── index.html           ← capture home page
│   ├── result.html          ← results viewer (7 tabs)
│   ├── web-bridge.js        ← browser ↔ cap-bridge bridge
│   ├── about.html / robots.txt / sitemap.xml
│   ├── css/
│   │   ├── style.css        ← site-wide styles (with CSS variables)
│   │   └── android-mobile.css ← Android only (injected by android-mobile.js)
│   ├── js/                  ← code only, all loaded by pages, no dead weight
│   │   ├── shim.js          ← uni-app → browser adapter layer
│   │   ├── engine.js        ← ★ capture / decryption / protobuf / aggregation (pure JS, cross-platform)
│   │   ├── data-patch.js    ← data patch layer: this is what actually feeds the UI
│   │   ├── capture-session.js ← cross-page capture session state (localStorage / IndexedDB)
│   │   ├── index-ui.js      ← home page UI
│   │   ├── result-ui.js     ← results UI (7 tabs + search + filters)
│   │   ├── grass-trial.js   ← grass badge parsing
│   │   ├── app-menu.js      ← top-right menu (shared by both pages)
│   │   ├── android-bridge.js   ← Android native bridge (auto-skipped on PC)
│   │   ├── android-mobile.js   ← Android style injection
│   │   └── native-update-notice.js
│   ├── data/                ← ★ all data lives here; touch only this dir for data changes
│   │   ├── client-config.js        ← config tables compiled from client analysis (skill names / height-weight / egg groups)
│   │   ├── encyclopedia-patch.js   ← compendium backfill (generated)
│   │   ├── encyclopedia-fixes.js   ← compendium field manual fixes
│   │   ├── size-weight-patch.js    ← height & weight (generated)
│   │   ├── size-fixes.js           ← height & weight manual entry table
│   │   ├── topic-tasks.js          ← quest task table (generated)
│   │   ├── topic-skill-tasks.js    ← skill list for skill-type quests
│   │   ├── topic-meta.js           ← quest categories / descriptions / rewards
│   │   ├── grass-trial.js          ← grass trial data
│   │   ├── egg-icons.js / yise-sprites.js / gulu-ball-names.js
│   │   ├── glass-colors.js         ← iridescent card palette
│   │   └── changelog.js            ← player-facing changelog (shown in an in-page popup)
│   └── static/              ← local icons / tip QR codes (images mostly via official CDN)
│
├── cap-bridge/              ← capture service (Python, stdlib only)
│   ├── cap-bridge.py        ← ★ source (workflow & engine priority in the file header)
│   ├── cap-bridge.spec      ← PyInstaller config (see this if you want an exe)
│   ├── runtime_hook_cleanup.py ← silently cleans the _MEI temp dir on exit
│   ├── icon-source.png / cap-bridge.ico
│   └── windivert_lib/       ← ⚠ NOT tracked: WinDivert driver binaries, download from the official site
│
├── android/                 ← Android client (Kotlin, no root; VPN capture + overlay + hot update)
│   ├── app/src/main/java/com/roco/capture/   ← 9 Kotlin files (~2.8k lines)
│   ├── app/src/main/assets/web/              ← ⚠ NOT tracked: copy of web-dist/, generate per android/README.md §6
│   └── README.md / README.zh-CN.md           ← how it works, build matrix, usage, known limits
│
├── tools/
│   ├── checks/              ← 40+ check scripts (run after changes, see below)
│   └── audit/               ← data generation & protocol audit scripts
│
├── gen-hot-manifest.js      ← hot-update manifest generator (accepts a directory argument)
├── strip-comments.js        ← comment stripping: web/ → web-dist/
├── verify-hot-site.js       ← verify the live site matches the manifest
├── 1-生成上线包.bat          ← [before release] strip comments + generate both manifests
├── 1-生成清单.bat            ← only recompute web/version.json
└── 2-核对线上.bat            ← [after upload] verify the live site (defaults to --dir web-dist)
```

> **Not tracked** (see `.gitignore`): `*.pcap`, player save exports, the `_acquire/`
> collection directory, `web-dist/` build output, `cap-bridge/build` and `dist`,
> `*.exe` / `*.sys` driver binaries, `.idea/`, underscore-prefixed debug pages, and
> `android/app/src/main/assets/web/` (a generated copy of `web-dist/`).

---

## 🔌 cap-bridge local API

`cap-bridge` runs headless in the background and only exposes a local HTTP API
(default `127.0.0.1:8765`). The web page uses it to install/uninstall drivers, check
status, and capture.

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/health` | GET | Whether the service started + currently available capture engines |
| `/api/devices` | GET | Enumerate NICs; each carries a **`default`** field (the NIC the system is currently using — the page auto-selects it) |
| `/api/driver/status` | GET | Query Npcap / WinDivert driver install status |
| `/api/driver/install` | POST | Install a driver, body `{"type":"npcap"}` or `{"type":"windivert"}` |
| `/api/driver/uninstall` | POST | Uninstall a driver, same body |
| `/api/start` `/api/stop` | POST | Start / stop capturing |
| `/api/stream` | GET | **SSE** stream of pcap bytes to the page |

Capture requires administrator rights; so do driver install / uninstall.

---

## 📱 Android client

The repo also contains the Android app (`android/`, Kotlin, ~2.8k lines): it reuses
**the exact same parsing layer** as the PC side (`web/js/engine.js`) and only swaps the
capture layer:

```
PC      : cap-bridge.exe (Npcap bypass mirror) ──┐
                                                 ├─→ engine.js → result.html
Android : VpnService + user-space forwarding ───┘
```

What native adds that a browser cannot do: VPN permission, capture start/stop, handing
pcap bytes to the page, saving result JSON locally, **streaming bytes to the page in
real time** (parse while you play), and **in-game overlay hints + sound** (the grass
badge panel is drawn over the game, since a backgrounded WebView cannot post
notifications).

Two things worth knowing before you build:

- **`android/app/src/main/assets/web/` is not tracked** — it is a copy of the PC release
  package `web-dist/`. Generate and sync it per
  [`android/README.md` §6](./android/README.md#6-after-changing-web-code); it must be
  byte-identical to the live manifest or the app re-downloads the whole bundle on first
  launch.
- **Use JBR 21, not the JBR 25 bundled with Android Studio** — the Kotlin DSL compiler
  shipped with Gradle 8.13+ crashes on JDK 25.

Full details (why forwarding is mandatory, TCP state machine, build matrix, overlay
permissions, the `minNativeVersion` hard gate) are in
[`android/README.md`](./android/README.md) (English) and
[`android/README.zh-CN.md`](./android/README.zh-CN.md) (中文).

---

## 📊 Where the data comes from

| Data | Source | Generator |
|---|---|---|
| Skill id → name | Parsing the game client's config tables | `tools/audit/gen-client-config.js` |
| Compendium backfill / height & weight | Client config tables + cross-referenced public data | `tools/audit/gen-client-config.js`, `tools/audit/gen-grass-trial.js` |
| Quest task table | Compiled from client config tables | scripts in the same directory |
| Grass trials | Capture events + config tables | `tools/audit/gen-grass-trial.js` |

A few hard rules:

1. **Do not reorder script loading**: `engine.js` → `data/*` → `data-patch.js` → UI scripts.
2. **Do not hand-edit files marked "generated"** — the next run overwrites them.
   Anything the official data cannot supply goes into the matching `*-fixes.js`.
3. Generator scripts read config tables from the directory pointed at by the
   `ROCO_UNPACK` environment variable. **You do not need an unpacking environment to
   use the data already in this repo.**

---

## 🛠️ Development

### Running the checks

The repo ships 40+ check scripts covering styles, data consistency, hot-update
manifests, image fallback, pet box filtering, the Android bridge, and more.
**Only run the full suite when you touched functional code** (a few minutes):

```bash
bash tools/checks/run-all.sh
```

For copy / text-only changes, running the relevant ones is enough:

| What you changed | Run these |
|---|---|
| Data files / HTML | `hotupdate-check.js` + `gen-hot-manifest.js` |
| Usage-step copy | the above two + `guide-step-check.js` |
| CSS | `copyable-check.js` + `pcscale-check.js` |
| Release package / `.bat` | `strip-check.js` |
| Pet box filtering / mutation detection | `mutfilter-check.js` + `mutfilter-e2e.js` + `mutverify.js` |

Pass criteria: **all green = "0 failures" for every suite**.

Some scripts need jsdom:

```bash
export NODE_PATH=<your node_modules path>
```

### Bump the version after changing js / css

```bash
node tools/checks/bump-v.js
```

It syncs the `?v=` in `index.html` / `result.html`, plus the Android style version.
Without it, the Android WebView keeps serving stale files from its HTTP cache.

### Building the release package

```bash
1-生成上线包.bat
```

It does three things: strip comments from `web/` → generate `web-dist/version.json` →
refresh `web/version.json`. **What gets uploaded is `web-dist/`, not `web/`**
(the latter still has comments). Run `2-核对线上.bat` afterwards to confirm nothing
was missed.

### Building a cap-bridge exe

```bash
pip install pyinstaller
pyinstaller cap-bridge/cap-bridge.spec
```

---

## 🗺️ Roadmap

Explorations that already work but are not yet merged into the mainline
(sorted by data completeness):

- [ ] **Where to catch this pet**: a "map encounter table" (map id + 122 entries of
      `{pet id, unique code, count/level}`) has been decoded from captures; running a
      few more maps will accumulate a map compendium
- [ ] **Battle report enrichment**: the summary frame carries both teams' final HP, and
      a suspected "damage dealt by each side" field awaiting in-game verification
- [ ] **Game event calendar**: the event list (Duel Under the Moon / Spectator Bets /
      7-Day Reunion Sign-in…) is readable from captures
- [ ] **Real-time titles / achievements**: title text such as "War God" and
      "Dullness Is No Sin" has been observed; the progress field is still unlocated

Contribution guide: [CONTRIBUTING.md](./CONTRIBUTING.md).

---

## 🤝 Contributing

PRs are welcome. Please read [CONTRIBUTING.md](./CONTRIBUTING.md) first — it lists the
hard rules of this repo (no minified source, `.bat` must be pure ASCII, no jargon in
user-facing copy, never commit capture samples, and more). Following them saves a
review round-trip.

Report security issues privately per [SECURITY.md](./SECURITY.md) instead of opening a
public issue.

---

## 📄 License

[MIT](./LICENSE)

You may freely use, modify, distribute and commercialize it, as long as you keep the
copyright notice and license text. **You bear the usage risk yourself**
(see the disclaimer at the top).

---

## 🙏 Acknowledgements

- Inspired by the approach of other community packet-parsing tools
- Capture engines reuse built-in OS capabilities first; Npcap / WinDivert are optional
  third-party components
- Thanks to everyone who files an issue, reports a bug, or contributes code

---

<div align="center">

**If this project is useful to you, a Star is the best encouragement.**

</div>
