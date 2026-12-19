# Privacy Policy for KenEasy Gemini MCP Auto Helper

**Last updated:** 2026-12-20  
**Extension Version:** 5.1.2

## 1. Overview
KenEasy Gemini MCP Auto Helper ("the Extension") is an open-source browser extension designed to automate permission approvals for MCP (Model Context Protocol) tools, continuation confirmation chips, Gemini 4 model & thinking-level locking, per-conversation controls, dual-engine background anti-freeze keepalive, summarize-and-handoff workflows, and stall auto-recovery exclusively on Google Gemini (`https://gemini.google.com/*`).

The developer respects user privacy. This Extension operates entirely on the client side inside the user's browser. **It does not collect, record, process, sell, transmit, or share any personal data, conversation content, or telemetry.**

## 2. Information Handled by the Extension
The Extension interacts only with the web DOM of the active Google Gemini tab:
- **Button Labels, Confirmation Dialogs & Native Model Menus**: The Extension inspects visible button/chip labels (e.g. "Always allow", "Continue", "↪ Yes") and native Gemini model picker menu labels to perform automated clicks, detect available Gemini models (e.g. `4 Helium`), and maintain user-selected model locks.
- **Local User Preferences, Per-Chat Overrides & Handoff Continuity**: Global settings (cooldowns, breaker thresholds, theme/language, HUD position coordinates, custom keywords), daily click statistics (`gmah_stats_v1`), per-conversation overrides / isolated emergency stops (`gmah_chat_overrides_v1`), locally discovered Gemini model labels (`gmah_discovered_models_v1`), and temporary one-shot Summarize & Handoff payloads (`gmah_pending_handoff_v1`, cleared immediately upon delivery or expiry) are stored strictly on your local device via Chrome's `chrome.storage.local` API (with `localStorage` fallback for HUD layout). Ephemeral `/app` drafts stay strictly in tab-local memory.
- **Zero Third-Party Telemetry**: No third-party SDKs, analytics services (such as Google Analytics or Mixpanel), advertising trackers, or telemetry beacons are embedded in this Extension.

## 3. Network Communications
- The Extension **does not communicate with any external backend servers**.
- All script execution, circuit-breaker algorithms, background keepalive engines (Stealth WebRTC/Worker/Silent Audio and optional local CDP), and DOM analysis occur strictly within your local browser sandbox.
- The Extension makes no outbound API calls and loads no remote code.

## 4. Permissions Usage
- `storage`: Used solely to persist local user preferences (`gmah_settings_v1`), daily local click statistics (`gmah_stats_v1`), per-conversation overrides (`gmah_chat_overrides_v1`), discovered model names (`gmah_discovered_models_v1`), and short-lived local handoff state (`gmah_pending_handoff_v1`) on your device.
- `tabs`: Used to identify Google Gemini tabs and their conversation route for per-chat control matching, toggle `autoDiscardable` on background-enabled Gemini tabs to prevent premature tab discarding, and bring the matching Gemini tab into focus when clicking a desktop alert notification.
- `alarms`: Used to schedule periodic background heartbeat checks, minimized-window follow-up wakeups, and post-sleep/background continuation ticks in the Manifest V3 service worker so that tasks do not stall while the browser window is minimized, inactive, or waking from sleep.
- `scripting`: Used exclusively on `https://gemini.google.com/*` tabs to (1) inject bundled local content scripts (`defaults.js`, `src/*.js`, `hud.js`, `content.js`) into already-open Gemini tabs upon install or update without requiring a browser restart, and (2) execute strictly local, self-contained `world: "MAIN"` helpers (`mainWorldClickByToken`, `mainWorldFillPromptByToken`, `mainWorldInstallOrFlushHiddenRafBridge`, and optional Stealth visibility keepalive) when background, minimized, or unfocused tab throttling affects isolated-world clicks, prompt submission, or Angular rendering. No remote code is fetched or executed.
- `notifications`: Used solely to display native operating system desktop alerts when an MCP tool execution or Gemini text generation hangs or stalls longer than the user-configured timeout threshold or when a safety circuit breaker trips.
- `debugger`: Used **only** when the user explicitly enables optional **Mode 2 (CDP Background Anti-Freeze Engine)** in settings, and **strictly scoped to active `https://gemini.google.com/*` tabs**. It issues local Chrome DevTools Protocol lifecycle/focus/input commands (`Page.setWebLifecycleState`, `Emulation.setFocusEmulationEnabled`, `Input.dispatchMouseEvent`) to keep background or minimized Gemini tabs from freezing and to dispatch reliable clicks. It detaches immediately when turned off, paused, or navigating away from Gemini, and never inspects network traffic, cookies, or credentials, nor transmits any data off-device.
- Host Permissions (`https://gemini.google.com/*`): The Extension's scope is strictly restricted to `https://gemini.google.com/*`. It has no access to any other website, tab, or domain.

## 5. Children's Privacy
The Extension does not knowingly collect or solicit any information from anyone under the age of 13.

## 6. Open Source & Auditability
The Extension is open source under the MIT License. Anyone can inspect, build, and verify the source code at:  
https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper

## 7. Contact
If you have questions regarding this Privacy Policy or the Extension's security practices, please open an issue at:  
https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper/issues
