<div align="center">
  <h1>KenEasy Gemini MCP Auto Helper</h1>

  <p>
    <b>Hands-free automation for Google Gemini + MCP tools.</b><br>
    Auto-approve tool permissions, auto-continue long tasks, lock your Gemini 4 model, and keep running safely in the background.
  </p>

  <p>
    <a href="https://chromewebstore.google.com/detail/keneasy-gemini-mcp-auto-h/dbhnboponfjmdpmkdnbbkdnibghhgmga?hl=zh_CN">
      <img src="assets/cta-chrome-store-en.svg" alt="Install on Chrome Web Store" height="58">
    </a>
  </p>

  <p>
    <b>English</b> · <a href="README.zh-CN.md">简体中文</a>
    · <a href="https://chromewebstore.google.com/detail/keneasy-gemini-mcp-auto-h/dbhnboponfjmdpmkdnbbkdnibghhgmga?hl=zh_CN">Chrome Web Store</a>
    · <a href="CHANGELOG.md">Changelog</a>
    · <a href="PRIVACY.md">Privacy</a>
    · <a href="https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper/issues">Issues</a>
  </p>

  <p>
    <img alt="Version" src="https://img.shields.io/badge/version-v5.1.1-16a34a?logo=googlechrome&logoColor=white">
    <img alt="Manifest" src="https://img.shields.io/badge/manifest-v3-00aeec">
    <img alt="License" src="https://img.shields.io/badge/license-MIT-27c499">
  </p>

  <br>
  <img src="assets/hero-banner.png" alt="KenEasy Gemini MCP Auto Helper running inside Google Gemini" width="100%">
</div>

---

## Why Use It?

Running multi-step coding or MCP workflows in Google Gemini usually means babysitting the tab and clicking **Always allow** or **Continue** over and over. This extension handles the repetitive clicks for you — quietly, locally, and with built-in safety stops.

- **Auto-Approve MCP Tools** — Automatically clicks **Always allow** (with optional **Allow once** fallback) for Desktop Commander, filesystem, and other MCP tools.
- **Auto-Continue & Self-Recover** — Clicks **Continue** chips, resumes when Gemini pauses mid-task, and retries transient errors automatically.
- **Gemini 4 & Auto-Synced Model Lock** — Supports `Auto`, `4 Hydrogen`, `4 Helium`, `4 Neon`, `4 Carbon`, `4 Argon` and automatically syncs newly added models directly from Gemini's native picker (with `Low / Medium / High / XHigh` thinking level lock), stopping with an alert if unavailable.
- **True Dual Background Anti-Freeze** — Mode 1 zero-intrusion stealth keepalive (WebRTC Loopback + Web Worker + SW heartbeat + Web Lock) plus optional Mode 2 CDP kernel lock & trusted clicks keep background tabs responsive, and tear down cleanly when turned off.
- **Airtight Toggle Isolation & Safety First** — Every global or per-chat OFF switch immediately cancels in-flight flows and blocks MAIN-world/CDP execution; built-in circuit breakers halt on quota limits, completion signals, stagnant loops, or high-risk actions (`git push`, delete, publish).

---

## Quick Install (1 Minute)

### Option 1: Chrome Web Store (Recommended — 1-Click Install)

👉 **[Install directly from Chrome Web Store](https://chromewebstore.google.com/detail/keneasy-gemini-mcp-auto-h/dbhnboponfjmdpmkdnbbkdnibghhgmga?hl=zh_CN)** — One click to install, automatic updates, no manual setup required.

### Option 2: Manual Install (Developer Mode · v5.1.1)

1. **Download & unzip** the latest release:
   - **[Download v5.1.1 Manual Install Bundle (.zip)](https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper/releases/download/v5.1.1/KenEasy-Gemini-MCP-Auto-Helper-v5.1.1-manual-install.zip)**
   - [Download Clean Extension Zip (.zip)](https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper/releases/download/v5.1.1/KenEasy-Gemini-MCP-Auto-Helper-v5.1.1-store.zip)
2. Open **`chrome://extensions/`** (or **`edge://extensions/`**), enable **Developer mode** (top-right), and click **Load unpacked**.
3. Select the extracted folder containing `manifest.json`, then open or refresh **Google Gemini**.

---

## What It Looks Like

### 1. On-Page Floating HUD (Light & Dark)
Drag anywhere by the header. Toggle automation for **this chat only** or **globally**, lock your Gemini 4 model, watch live MCP wait timers, and check recent logs without leaving Gemini.

<p align="center">
  <img src="assets/hud-drag-demo.png" alt="Floating HUD in Paper Light and Charcoal Dark themes" width="100%">
</p>

### 2. Clean 2-Column Control Panel
Click the toolbar icon for full settings: per-chat overrides, Gemini 4 model & thinking-level presets, visual keyword management, and instant emergency stop — synced across 4 languages (**EN / 简体中文 / 繁體中文 / 日本語**).

<p align="center">
  <img src="assets/popup-demo.png" alt="Wide 2-column Notion-style extension popup in Light and Dark modes" width="100%">
</p>

### 3. Background Keepalive & Safety Guardrails
Switch to another app or minimize Chrome without stalling. If an MCP call hangs or hits a rate limit, the helper either auto-recovers or stops cleanly and notifies you.

<p align="center">
  <img src="assets/notification-toggle-demo.png" alt="Background keepalive, desktop stall notifications, and safety circuit breakers" width="100%">
</p>

---

## Core Features at a Glance

| Feature | What It Does |
| :--- | :--- |
| **MCP Auto-Approval** | Prefers **Always allow** and strictly ignores destructive buttons like Deny, Cancel, or Delete. |
| **Smart Auto-Continue** | Clicks explicit **Continue** chips, sends `"Continue"` if a chip is missing mid-task, and recovers from transient errors. |
| **Gemini 4 Model Lock** | Auto-switches back if Gemini drifts from your preferred model or thinking level; halts cleanly (`ERR` badge + alert) if quota-locked. |
| **Per-Chat Isolation** | Toggle features or trigger **E-Stop** for one conversation without interrupting your other open Gemini tabs. |
| **Background & Stall Recovery** | Optional inaudible keepalive prevents Chrome from freezing background tabs; auto-cancels stuck turns after timeout (default 5 min) and sends your custom reconnect prompt. |
| **Safety Circuit Breakers** | Per-task & daily caps, streaming settle wait, completion cue detection, stagnant-output stop, human-like pacing, and a high-risk action pause gate. |
| **Visual Keyword Manager** | Inspect, mute, delete, add, or restore built-in trigger keywords across 5 clear groups — no hidden black box. |

---

## Privacy

- **100% local execution** — runs strictly inside your browser on Google Gemini pages.
- **Zero data collection** — no analytics, no remote servers, and no chat content ever leaves your device.
- See [PRIVACY.md](PRIVACY.md) for the full permission breakdown.

---

## FAQ

<details>
<summary><b>Why does the Gemini tab show a 🔊 speaker icon?</b></summary>

Chrome automatically freezes background tabs after ~5 minutes of inactivity, which pauses Gemini and MCP runs. When **Silent Audio Keepalive** is enabled, the extension plays an inaudible ultra-low-level signal so Chrome keeps the tab awake — it makes zero audible sound and will not interfere with music or videos. Turn it off anytime in the HUD or popup and the 🔊 icon disappears immediately.
</details>

<details>
<summary><b>Will it accidentally click Delete, Deny, or run risky commands like git push?</b></summary>

No. Destructive and negative labels (Delete, Remove, Deny, Cancel, Surveys) are strictly blacklisted, follow-up suggestion cards are isolated by default, and the **High-Risk Action Gate** pauses automatically before actions like `git commit`, `git push`, delete, or publish so you can confirm manually.
</details>

<details>
<summary><b>How do I pause or emergency-stop just one chat?</b></summary>

In the on-page HUD, keep the top tab on **This chat** (default) and toggle switches or click **E-Stop**. Only that conversation pauses — every other Gemini tab keeps running normally. You can also use **Stop All Chats** in the popup if you want a global halt.
</details>

<details>
<summary><b>Why isn't the floating HUD showing up?</b></summary>

1. Make sure you have refreshed your Google Gemini tab after installing.
2. Click the extension toolbar icon and confirm both the master switch and **Show floating HUD** are enabled.
3. If you dragged it near a screen edge, click **Reset HUD** in the popup to snap it back to the bottom-right corner.
</details>

<details>
<summary><b>How do I switch language or Light / Dark theme?</b></summary>

Use the language button (`EN / 简体 / 繁體 / 日本語`) and theme icon (`☀ / ☾`) directly in the HUD header or extension popup — both sync immediately.
</details>

---

## What's New in v5.1.1

- **Explicit Per-Chat Model Pinning & Zero Global Drift**: Models and thinking levels explicitly selected for a conversation stay pinned even if they currently match Global Defaults, raised `MAX_CHAT_OVERRIDES` to 250 with active-chat LRU protection, and switched global toggle pruning to targeted field merges so concurrent tabs never overwrite each other's locked models.
- **Tab-Local `/app` Isolation & Dual-Channel Native Capture**: Kept `/app` landing drafts strictly tab-local (preventing cross-tab leaks or resets) with atomic migration for both `/app -> /app/<id>` and `/gem/<gemId> -> /gem/<gemId>/<chatId>`, and added `pointerdown` + `click` + `keydown` capture plus dialog menu support so manual Gemini model switches are never missed.
- **Summarize & Handoff Full Settings Inheritance**: Auto-summarize & fresh-chat handoff now inherits the source conversation's per-chat model, thinking level, toggles, `handoffMode`, and `@MCP` binding (excluding `emergencyStopped`), aligns model + thinking level before sending, and persists to the new chat ID — while normal manually opened `/app` chats cleanly follow Global Defaults. Verified with **222/222** passing automated tests.

See the full release history in [CHANGELOG.md](CHANGELOG.md).

---

## Community & License

- Community: [LINUX DO](https://linux.do)
- License: [MIT License](LICENSE)
