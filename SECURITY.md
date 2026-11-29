# Security Policy

[English](./SECURITY.md) · **[简体中文](./SECURITY.zh-CN.md)**

## Supported versions

| Version | Supported |
|---|---|
| Latest `web/` source | ✅ |
| Old archived releases (e.g. `20260908`) | ❌ no longer patched |

## What risks this project involves (please read first)

This project is a **local packet capture and protocol analysis tool**. Using it means
you understand and accept the following:

1. **Capture requires administrator rights.** `cap-bridge` in this project collects
   packets in kernel mode, and the launcher requests administrator rights. Only obtain
   the code from sources you trust.
2. **It may violate the game's Terms of Service.** Capturing game traffic with
   third-party tools may be treated as a violation by the operator, who may take
   action against your account (we ourselves hit a temporary ban notice during
   development). **Whether and how you use it is entirely your own decision, and the
   consequences are yours.**
3. **This repo contains no original game assets.** Pet images come from the official
   CDN; config-table data was compiled from public information and client analysis,
   and no copyrighted material is distributed with this repo.

## Reporting a security issue

If you find a **code-level** security problem (for example the local API lacking
origin validation, captured data written to a predictable path, a dependency with a
known vulnerability), please **report it privately** instead of opening a public issue:

- Option 1: GitHub **private vulnerability reporting** (Security → Report a vulnerability)
- Option 2: open an issue titled `[SECURITY]`, **without any exploit details in the
  body**; we will move it to a private channel.

Please include as much as you can:

- Affected file / function (line numbers help)
- Reproduction steps (locally reproducible is best)
- Impact scope (what can be read, what can be written)
- A suggested fix, if you have one

We will **acknowledge within 7 days** and credit you in the release notes after the fix
(you can opt out of being named).

## Please do not report these

- "I got banned for using this tool" — that is a usage risk, not a code vulnerability
  (see point 2 above).
- Bugs in the game itself / server-side issues — please use the game's official
  feedback channels.
- Just wanting to complain that this project exists — nothing stops you from forking
  it and turning it into whatever you want.

## Dependencies & supply chain

- `cap-bridge` uses only the Python standard library (`ctypes` / `http.server` /
  `argparse`, etc.), **zero third-party dependencies**.
- Capture prefers the built-in Raw Socket engine; Npcap / WinDivert are **optional
  third-party drivers** installed by the user, and this repo distributes no driver
  binaries.
- The Android app depends only on the Android framework and Kotlin stdlib; no
  third-party SDKs are bundled.
