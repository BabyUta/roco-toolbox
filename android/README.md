# RocoCapture · Roco Kingdom Android Capture Tool

**English** · [简体中文](./README.zh-CN.md)

> This directory is the **Android project** inside the same repository. The web client
> source lives in [`web/`](../web/) at the repo root; both sides share the same
> parsing layer.

Brings the PC "Re洛克工具箱" capture capability to Android: **no root needed**, captures
the game's own traffic, and shows the same results page as the PC client.

---

## 1. How it works

The PC and Android clients share the **same parsing layer** (`web/js/engine.js`) and
differ only in the capture layer:

```
PC     : cap-bridge.exe (Npcap bypass mirror) ──┐
                                                ├─→ engine.js (TCP reassembly / key / AES / protobuf)
Android: VpnService + user-space forward ──────┘        → result.html
```

### The key point: why Android must forward

This is the most fundamental difference from the PC side, and the reason
"start capturing and the network dies":

| | PC (Npcap) | Android (VpnService) |
|---|---|---|
| How it works | **Bypass mirror**: traffic flows through the NIC as usual; we just get an extra copy | **Takes over and forwards**: all IP packets of the selected app are delivered to the tun, and the kernel no longer forwards them |
| If you don't forward | No impact | **That app loses network entirely** |

So `TunForwarder.kt` must genuinely send the tun packets out and write the replies back:

- **UDP** → forwarded via a `protect()`ed `DatagramSocket` (DNS goes this way too)
- **TCP** → a `protect()`ed `Socket` terminates TCP: it maintains the client-side
  seq / ACK / FIN state machine itself and writes forged segments back to the game
- **ICMP** → replies with echo reply directly

`protect()` makes those sockets bypass our own VPN; otherwise it loops forever.

Capture happens in **both directions** at once: the original packets sent by the game
plus the reply packets we synthesize are both fed into `PcapWriter`, producing pcap
equivalent to the PC side (same 4-tuple, continuous sequence numbers).

---

## 2. Project layout

```
android/
├── app/src/main/java/com/roco/capture/
│   ├── MainActivity.kt        Plain WebView shell (all UI lives in web pages) + JS bridge + local JSON save
│   ├── CaptureVpnService.kt   VpnService: build tun, filter by app, start/stop forwarding
│   ├── TunForwarder.kt        User-space forwarding (TCP state machine / UDP relay / ICMP)
│   ├── LiveFeed.kt            Streams pcap bytes to the page in real time (= Android's SSE, parse while playing)
│   ├── Overlay.kt             In-game overlay hints (black bg, white text, top-center; unseen pets in red)
│   ├── Packets.kt             IPv4 / TCP / UDP / ICMP parsing and construction
│   ├── HotUpdater.kt          Web hot update (assets fallback + remote override layer)
│   └── Diag.kt                In-app ring buffer log (for the "diagnostics" popup)
├── app/src/main/assets/web/   ← ⚠ NOT in this repo: a full copy of the PC `web-dist/` (incl. engine.js)
│   ├── js/android-bridge.js   In-page capture card + removes PC-only blocks + saves JSON
│   ├── js/android-mobile.js   Injects phone-specific styles (toggle)
│   └── css/android-mobile.css Phone-specific styles
└── README.md
```

> **`assets/web/` is not tracked** (see `.gitignore`): it is a copy of the PC release
> package `web-dist/` (~2.8 MB). How to generate it: see
> [§6 After changing web code](#6-after-changing-web-code).

### Interaction: everything happens in the web page

Just like the PC version, **all operations happen on the web page** — there are no
native buttons:

1. Open the app → you land directly on the home page (`index.html`); the
   "Capture (root-free · VPN)" card is at the top
2. Tap "**Start capture**" → the system asks for VPN permission → allow
3. When done, tap "**Stop and parse**" → it parses automatically, saves the JSON to
   the phone, and navigates to `result.html`

**The capture target is fixed**: `com.tencent.nrc` (no app picker needed).
To target a different game, change `CaptureVpnService.TARGET_PACKAGE`; the app checks
whether it is installed before starting and says so explicitly if not.

The Android client also **removes the PC-only blocks** (cap-bridge companion service
status bar, Npcap/WinDivert driver management, NIC and port selection, live byte
monitor) — Android needs no companion service at all.

Native provides 6 things a browser cannot do (see the header comment in
`android-bridge.js`): VPN permission, capture service start/stop, handing pcap bytes to
the page via `/pcap.bin`, saving the parsed result JSON locally, **streaming captured
bytes to the page in real time** (`LiveFeed`), and **in-game overlay hints plus
notification sound** (`Overlay`).

When the same `index.html` is opened in a PC browser, `android-bridge.js` /
`android-mobile.js` **silently exit** if `RocoNative` is absent — no effect on PC.

### Where results are saved

After parsing, a JSON copy is saved to the phone:

| System | Location |
|---|---|
| Android 10+ | **"Downloads / 多多工具箱 / 洛克王国_全部数据_xxx.json"** (visible in file managers, no storage permission needed) |
| Android 9 and below | App external private dir `Android/data/com.roco.capture/files/多多工具箱/` |

The saved format is the same **compact merged format** as the PC side (small, and
importable by the V112 mini program). The card shows the full save path.

### Phone UI adaptation

`css/android-mobile.css` is the Android-only adaptation layer (injected by
`js/android-mobile.js` once `RocoNative` is detected; never loaded on PC). It solves
three Android WebView-specific problems:

- **Disables WebView font boosting** — the most common cause of broken mobile layouts
- **Tap targets grow to ≥36px**; the 7 tabs become horizontally scrollable instead of
  wrapping onto two rows
- **Popups are near-fullscreen and scrollable on narrow screens**; inputs are taller
  with font size ≥16px
- Plus sticky navigation, safe-area insets, and a narrowed measure on tablets/landscape

---

## 3. Building

A combination verified on this machine (versions must match or the build fails):

| Component | Version | Notes |
|---|---|---|
| Gradle | **9.4.1** | see `gradle/wrapper/gradle-wrapper.properties` |
| AGP | **9.2.1** | see the top-level `build.gradle.kts` |
| JDK | **JBR 21** | **Do not use the JBR 25 bundled with Android Studio** — the Kotlin DSL compiler shipped with Gradle 8.13+ crashes on JDK 25 (`IllegalArgumentException: 25.0.2`) |
| compileSdk | 37 | matches the installed `platforms;android-37.0` |
| build-tools | 36.0.0 | |

> **Why AGP 9.x is required**: after Android 16 the SDK gained a minor version, and the
> platform directory name carries a `.0` suffix (`platforms/android-37.0`). AGP 8.x's
> `AndroidVersion` has no minor-version field and only looks for
> `platforms;android-37`, failing with
> `Failed to find Platform SDK with path: platforms;android-37`.

### Option A: Android Studio (recommended)

1. `Open` → select the `android/` directory of this repo
2. Wait for Sync to finish (dependencies download on first run)
3. Connect your phone → `Run ▶`

### Option B: command line

```bash
cd android
export JAVA_HOME=<your JBR 21 path>
./gradlew --no-daemon --console=plain assembleDebug
```

Output: `app/build/outputs/apk/debug/app-debug.apk`

Install: `adb install -r app/build/outputs/apk/debug/app-debug.apk`
(or let Android Studio's Run install it directly)

> `local.properties` must use **forward slashes** for `sdk.dir`, e.g. `D:/sdk`.
> Writing `D\:\sdk` makes Java Properties parse it as `D:sdk` and you get
> `Invalid file path`. A fresh clone has no `local.properties` — copy
> `local.properties.example` and edit it, or just open the project in Android Studio
> once and it generates one.

---

## 4. Usage

**Order matters: start capturing BEFORE logging into the game.**

1. Install the APK → open the app → you land on the capture home page
2. Tap "**Start capture**" → the system asks for VPN permission → allow
   (only `com.tencent.nrc` goes through the VPN; other apps are unaffected)
3. Switch to the game → **log in again** → once in the open world, open
   **Bag / Warehouse / Egg Vault / Compendium** and wait a moment
4. Switch back to the app → tap "**Stop and parse**" → the JSON is saved and you jump
   to the results page

> ⚠️ The session key is delivered exactly once, at login / server entry.
> **Miss that moment and nothing in the capture can be decrypted.**
> Hence "start capture first, then log in".

### In-game overlay hints (grass badge)

While the Android app is in the **background** (the game is in the foreground), a web
page `Notification` cannot show at all — so the grass badge hints are drawn natively on
top of the game instead:

1. Enable "**🌿 Grass badge mode**" on the home page → tap "Start capture" → the first
   time you will be asked for "**Display over other apps**" permission
2. Afterwards, switch to the game: a black, white-text panel appears **top-center**:
   `This pick: 嘟嘟煲  画精灵  小绒茧★`
   - **Unseen pets are red with a ★**, seen pets are white, non-pet options
     (e.g. "Source of Magic") are yellow
   - The sub-line shows the current region and "seen x/y"
3. It hides when you are not in a stage, auto-collapses when capture stops, and is also
   hidden while you are inside this app (you can see your own page; no need to stack a
   layer on it)

The implementation is split in two, **with all content computed on the web side**;
native only draws:

| Who | Does what |
|---|---|
| `web/js/android-bridge.js` | Subscribes to `grassTrial.onChange`, computes "which pets / which unseen / subtitle", pushes JSON to native |
| `Overlay.kt` | Creates a `TYPE_APPLICATION_OVERLAY` window with `FLAG_NOT_TOUCHABLE` (**never blocks game input**) |

> The overlay needs its own permission: `System settings → Apps → Display over other apps`.
> Without it the app shows a hint, and other features still work.

> ⚠ The overlay is driven by the **home page** (`android-bridge.js` only attaches to
> index.html): if you switch to the game from the results page, the overlay will not
> update — going back to the home page reconnects it. The normal flow (start capture on
> the home page → switch to game) is unaffected.

### Real-time parsing (the premise of "watch while playing")

The PC side feeds bytes to the engine in real time via cap-bridge's SSE; the Android
side originally could only parse in one shot after stopping. Now `LiveFeed.kt` pushes
new pcap bytes (32 KB chunks, base64 over the JS bridge) to
`window.__rocoPcapChunk` by offset, and the page feeds them into the **same**
`liveParser` — the parsing code is identical on both sides.

- ⚠ When pushing from offset 0 you must include the 24-byte pcap global header (it sits
  at position 0 right after `PcapWriter.reset()`); when the page changes or capture
  restarts it calls `liveStart(true)` to request a **replay from the start**.
- ⚠ Only one message in flight at a time (backpressure): if the page cannot keep up, it
  slows down automatically instead of flooding the WebView queue.

---

## 5. Known boundaries

- **The target app must be selected**: a `VpnService` without app filtering swallows all
  device traffic into the tun, while our forwarding only covers TCP/UDP/ICMP — other
  protocols break, which looks like the whole device losing network. Therefore the code
  **refuses to start without a selected app** (rather than degrading to
  "capture everything").
- **TCP forwarding is a minimal implementation**: no window scaling / SACK / selective
  retransmit, and no packet retransmission — loss relies on the peer retransmitting.
  Good enough for game data, not suitable as a general-purpose VPN.
- **pcapng is not supported**: the engine only understands classic pcap
  (magic `0xa1b2c3d4` family). If you export from another capture app, choose pcap.
- **A notification permission is requested on first launch** (needed by the foreground
  service).

---

## 6. After changing web code

`assets/web/` is a copy of the PC **release package `web-dist/`** (the
comment-stripped one, byte-identical to what is live). After changing the web side on PC:

```bash
# ① Rebuild the release package on the PC side first (strip comments + generate both manifests)
cd <repo root>
1-生成上线包.bat          # or: node strip-comments.js && node gen-hot-manifest.js web-dist

# ② Sync into the Android project (⚠ delete first, then copy — overwriting without
#    cleaning leaves stale files behind)
SRC="<repo root>/web-dist"
DST="android/app/src/main/assets/web"
rm -rf "$DST" && cp -rf "$SRC"/. "$DST"/

# ③ Verify file-by-file (mandatory — a mismatch affects the app's first-launch delta check)
diff -rq "$SRC" "$DST"

# ④ Rebuild the APK
```

⚠ **Why it must match the live manifest**: `HotUpdater` compares the md5 in the remote
`version.json` against the **built-in manifest** (`assets/web/version.json`); if they
match it does not download. If the built-in one is from a different version, the app
re-downloads the whole package (~1 MB) on first launch.

⚠ The **sources of truth for `android-bridge.js` / `android-mobile.js` are in the PC
`web/js/`** — do not edit only the copy in `assets/web/` (it will be overwritten on the
next sync).

---

## 7. Changing the native interface

1. `HotUpdater.NATIVE_API_VERSION` **+1**
2. The same-named constant in the PC `gen-hot-manifest.js` **+1**
3. `NEED_NATIVE_API` in the PC `web/js/native-update-notice.js` **+1**
   (all three must agree; `tools/checks/nativeapi-check.js` catches mismatches)
4. Regenerate the manifest and upload
5. When using new native methods in `web/js/android-bridge.js`, keep the `typeof` guard
   (old APKs degrade quietly)

⚠⚠ **Do not raise `minNativeVersion` in the manifest along with them** — it is a
**hard gate**: once it exceeds the device's `NATIVE_API_VERSION`, `HotUpdater` returns
wholesale and downloads nothing, only writing the reason into `lastResult`, while the
old APK's UI has **nowhere to read it** → from the user's side it is "the app looks
exactly the same, nothing is announced". Worse: once the update is blocked by your own
gate, there is **no channel left** to deliver the notice.

> 📌 This actually happened (2026-09-29): both constants were bumped to 2 and every old
> APK was silently frozen, unable to receive even data / style / UI fixes. The user's
> words: **"Android hot update seems broken"**. `minNativeVersion` is now pinned to 1
> (only raise it if "the page goes white on old native", and then you must ship a new
> APK at the same time).

"Please update the app" is therefore said by the **web page**:
`web/js/native-update-notice.js` reads `RocoNative.getHotStatus()`'s `nativeApi`,
compares it with its own `NEED_NATIVE_API`, and if it is too low hangs a banner at the
**top of the home page** (with a download-page button + copy-link) plus a persistent
hot-update status line (with a "Check for updates" button). The premise is that the old
APK **can receive this page** — i.e. `minNativeVersion` must be 1.

⚠ Consequently **the web side must not call new native methods bare**: either probe with
`typeof x.y === "function"` first, or only use old methods that "every shipped APK has"
(there is a whitelist in `nativeapi-check.js`). Break this and old APKs throw.

---

## 8. Quick reference

| Item | Value |
|---|---|
| applicationId | `com.roco.capture` |
| versionName / versionCode | see `app/build.gradle.kts` |
| Capture target package | `CaptureVpnService.TARGET_PACKAGE` (default `com.tencent.nrc`) |
| Hot update source | `HotUpdater.BASE_URL` |
| App download page | `HotUpdater.APP_UPDATE_URL` |
| Native API version | `HotUpdater.NATIVE_API_VERSION` (three places must agree — see §7) |
