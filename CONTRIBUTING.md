# Contributing

[English](./CONTRIBUTING.md) · **[简体中文](./CONTRIBUTING.zh-CN.md)**

Thanks for taking the time to make this project better. This document tells you
**the rules for working in this repository** — many of them exist because someone
already stepped on the rake. Following them saves everyone time.

---

## 1. Before you start

### Requirements

| Tool | Version | Used for |
|---|---|---|
| Python | 3.8+ | Running `cap-bridge` (capture service, stdlib only) |
| Node.js | 18+ | Check scripts / hot-update manifest / release packaging |
| Git | any | Committing |
| Windows | 10 / 11 | Capture depends on Winsock raw sockets and drivers, **Windows only for now** |
| JDK | JBR 21 | Only if you build the Android app (see [`android/`](./android/)) |

```bash
# Clone
git clone <your fork's URL>
cd roco-toolbox

# One-click start (needs administrator rights; capture requires them)
start-web.bat
```

Once it is up:

- Web UI: <http://127.0.0.1:8080/index.html>
- Capture API: <http://127.0.0.1:8765>

### Want to change code without a capture environment?

`web/` is purely static — serve it with any static file server and edit the UI freely
(without cap-bridge the "start capture" button fails, but page rendering and data
display all work).

---

## 2. Hard rules of this repo

### 1. Source must stay readable

- **No minified or obfuscated JS.** What you submit must be something a human can read.
- Comments cover exactly two things: **what this file does** and **how to add new data**.
  Do not write a changelog of edits — that belongs in the commit message.
- Data and code are separated: **all data lives in `web/data/`**, one category per file.
  Data changes should not touch `web/js/engine.js`.

### 2. Windows batch files must be pure ASCII

`.bat` **content must be ASCII only**. cmd.exe reads `.bat` using the system ANSI code
page (cp936); UTF-8 Chinese comments garble and **drag the following commands off
course**. Chinese characters in *paths* are fine (they go through the Unicode API), but
do not put Chinese in the file *content*.

Use **CRLF** line endings.

### 3. User-facing copy avoids jargon

User-visible text (UI strings, changelog, hints) must **not** contain:

- Script names / file names / field names / protocol numbers
- Implementation details like "refactor", "compat layer", "fingerprint", "checksum"
- Maintainer-oriented explanations

Write **what a player can perceive**, in plain language, playful is fine, but keep the
AI flavor out.

### 4. Do not put temporary files in `web/`

Everything in `web/` gets scanned into the release package. Debug artifacts, sample
data and intermediate files go in the repo root or `/tmp`, or into `.gitignore`.

### 5. Bump the version after changing js / css

Resources referenced in `web/index.html` and `web/result.html` carry `?v=`; after
changing any js/css, bump it, or the Android WebView keeps serving stale files from its
HTTP cache.

```bash
node tools/checks/bump-v.js
```

### 6. Changing the Android native interface: bump three constants together

`HotUpdater.NATIVE_API_VERSION`, the same-named constant in the PC `gen-hot-manifest.js`,
and `NEED_NATIVE_API` in `web/js/native-update-notice.js` — all three must agree
(`tools/checks/nativeapi-check.js` catches mismatches). See
[`android/README.md` §7](./android/README.md#7-changing-the-native-interface).

⚠⚠ In particular **do not raise `minNativeVersion` while you are at it**: it is a hard
gate. Raise it and every old APK gets frozen wholesale, with no channel left to deliver
the notice (this actually happened — see the note in the Android README).

### 7. Never commit capture samples or real user data

`*.pcap`, player save exports and the `_acquire/` collection directory must **not** be
committed. `.gitignore` already blocks them; do not force them in with `git add -f`.

---

## 3. What to run before committing

The repo ships 40+ check scripts (`tools/checks/`); a full run takes a few minutes.

**Only run the full suite when you touched functional code**:

```bash
bash tools/checks/run-all.sh
```

**Copy / text-only changes, no functional code touched** → run the relevant ones, not
the full suite:

| What you changed | Run these |
|---|---|
| Data files / HTML | `node tools/checks/hotupdate-check.js` + `node gen-hot-manifest.js` |
| Usage-step copy | the above two + `node tools/checks/guide-step-check.js` |
| CSS | `copyable-check.js` + `pcscale-check.js` |
| Release package / `.bat` | `strip-check.js` |
| Pet box filtering / mutation detection | `mutfilter-check.js` + `mutfilter-e2e.js` + `mutverify.js` |
| Android bridge / native API version | `androidbridge-check.js` + `nativeapi-check.js` |

> Some scripts need `NODE_PATH` pointing at a directory containing `jsdom`:
> ```bash
> export NODE_PATH=<your node_modules path>
> ```

Pass criteria: **all green = "0 failures" for every suite**.

---

## 4. Commit convention

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <one-line summary>
```

| Type | Purpose |
|---|---|
| `feat` | New feature |
| `fix` | Bug fix |
| `docs` | Documentation only |
| `refactor` | Refactor (behavior unchanged) |
| `perf` | Performance |
| `test` | Tests |
| `chore` | Build / chores |

Scope is a directory or module name, e.g. `web`, `cap-bridge`, `android`, `audit`, `checks`.

**Good examples**

```
fix(web): grass badge same-name forms overwrote each other — go through event → param1 → exact form id
feat(cap-bridge): fall back to WinDivert when Npcap is unavailable
fix(android): live feed stopped pushing after page switch
docs: changelog reworded for players
```

**Bad examples**

```
update
fix bug
changed index
```

A commit message is written for **yourself three years from now**; explaining "why"
matters more than "what".

---

## 5. Pull request flow

1. Fork this repo, branch off `main`: `feat/your-feature` or `fix/short-summary`.
2. Make the change, run the checks from section 3.
3. Commit; the PR title follows Conventional Commits as well.
4. In the PR description, spell out:
   - **what changed**
   - **why** (linking the issue is even better)
   - **how you verified it** (paste check output / screenshots)
5. Merge after at least one approving review.

### What gets a PR rejected

- Real captures, player saves or `_acquire/` content smuggled in
- Minified / obfuscated JS
- Developer-facing copy added to the UI
- Skipping the checks that should have run, or output full of red
- Three or four unrelated features crammed into one PR

---

## 6. Docs live in the repo too

- `README.md` / `README.zh-CN.md` — project overview, how to use it
- `android/README.md` / `android/README.zh-CN.md` — Android internals, build, usage
- `SECURITY.md` / `SECURITY.zh-CN.md` — how to report security issues
- `tools/audit/README.md` — how the audit scripts work
- `tools/checks/README.md` — what each check suite covers
- Header of `cap-bridge/cap-bridge.py` — capture service workflow and startup

After changing a feature, update the docs in the same change — **a commit that ships
code and docs together is a complete commit**.
