# Changelog

All notable changes to the **KenEasy Gemini MCP Auto Helper** extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [5.1.2] - 2026-12-20

### 📦 Chrome Web Store Compliance, Permission Transparency & Refreshed Release Assets (`PRIVACY.md`, `store-submission/*`, `manifest.json`, `defaults.js`, `popup.html`, `README.md`, `README.zh-CN.md`, `tests/test_manifest_and_assets.js`, `tests/test_engine_and_background.js`)
- **Complete Privacy Policy & Reviewer Permission Justifications (`PRIVACY.md`, `store-submission/06-privacy-and-permissions/*`, `store-submission/00_CHROME_STORE_SUBMISSION_GUIDE.md`)**:
  - Updated `PRIVACY.md` and `store-submission/06-privacy-and-permissions/PRIVACY_POLICY.md` to `v5.1.2`, documenting all 6 Manifest V3 permissions — including opt-in Mode 2 CDP (`debugger`) strictly scoped to active `https://gemini.google.com/*` tabs — and all local-only `chrome.storage.local` keys (`gmah_settings_v1`, `gmah_stats_v1`, `gmah_chat_overrides_v1`, `gmah_discovered_models_v1`, `gmah_pending_handoff_v1`).
  - Added dedicated `debugger` permission justification to `PERMISSIONS_JUSTIFICATIONS_FOR_REVIEWER.txt` and refreshed `DATA_DISCLOSURE_DECLARATION.txt` and `00_CHROME_STORE_SUBMISSION_GUIDE.md` to `v5.1.2`.
- **Cleaned 4-Locale Store Listings & Fresh Real-UI Screenshots (`store-submission/05-listing-texts/*`, `store-submission/generate_store_assets.py`, `store-submission/03-screenshots/*`, `store-submission/04-promotional-tiles/*`)**:
  - Rewrote and normalized section numbering across all 4 Chrome Web Store listing files (`en`, `zh-CN`, `zh-TW`, `ja`), verified strict title (≤45) & summary (≤132) limits, and added `WHATS_NEW_v5.1.2.txt`.
  - Upgraded `store-submission/generate_store_assets.py` to `v5.1.2` (`settingsVersion: 15`, `4 Helium` live model catalog, `222/222` test badge) and re-rendered all 5 `1280×800` store screenshots and both promotional tiles (`440×280` & `1400×560`) in headless Chrome.
- **Verification & Release Packaging**: Verified **222/222** passing automated tests and rebuilt `v5.1.2` Chrome Web Store and Manual Install zip packages.

---

## [5.1.1] - 2026-12-19

### 🛡️ Per-Chat Model Pinning (Zero Global Drift), Multi-Tab `/app` Isolation & Handoff Settings Inheritance (`defaults.js`, `content.js`, `src/model-guard.js`, `src/handoff-flow.js`, `tests/test_model_lock.js`, `tests/test_v43_continue_lock_and_handoff.js`)
- **Explicit Per-Chat Model & Thinking-Level Pinning (`content.js`, `defaults.js`)**:
  - `updateChatOverride()` now pins explicitly chosen non-empty `preferredModel` and `preferredThinkingLevel` per conversation even when the value currently matches `globalSettings`, preventing later global default changes from hijacking pinned conversations.
  - Raised `MAX_CHAT_OVERRIDES` to `250` and added `protectedKey` support to `sanitizeChatOverridesMap()` so the active conversation is never evicted by LRU truncation.
- **Tab-Local `/app` Landing Isolation, Gem Migration & Merge-Safe Pruning (`content.js`, `src/model-guard.js`)**:
  - Kept ephemeral `/app` (`landing`) overrides strictly tab-local in memory instead of writing `landing` into shared `chrome.storage.local`, stopping concurrent tabs from leaking drafts into fresh chats or deleting each other's `/app` picks; both `/app` → `/app/<id>` and `/gem/<gemId>` → `/gem/<gemId>/<chatId>` migrate and persist atomically on first message.
  - Replaced blind full-map override writes during global toggle-off pruning with targeted `pruneFields` merge writes (`saveChatOverrides`), preserving other tabs' per-chat model settings and in-flight writes.
  - Added dual-channel `pointerdown` + `click` + `keydown` native model/thinking-level capture (600ms dedup) plus `MAT-DIALOG-CONTAINER` / `[role="dialog"]` menu recognition, and scoped `GMAH_APPLY_SETTINGS` model re-checks to effective per-chat changes.
- **Summarize & Handoff Full Settings Inheritance Without Polluting Global Defaults (`src/handoff-flow.js`, `src/model-guard.js`)**:
  - `navigateToFreshChatForHandoff()` now packages the source chat's per-chat model, thinking level, toggles, `handoffMode`, and `handoffMcpName` into one-shot `inheritedChatOverride` (excluding `emergencyStopped`).
  - `applyHandoffInheritedOverride()` applies those settings strictly to the new handoff chat (respecting global OFF switches and leaving `globalSettings` untouched), aligns both model and thinking level via `stepModelGuard(..., { bypassDefer: true })` before sending the handoff prompt, and migrates them to `chat:<newId>` while normal manually opened `/app` chats cleanly follow global defaults.
- **Verification**: Added regression suites covering explicit pinning, multi-tab `/app` isolation, Gem migration, LRU protection, targeted `pruneFields`, dialog menus, and full handoff inheritance; verified **222/222** passing automated tests and rebuilt `v5.1.1` store and manual-install packages.

---

## [5.1.0] - 2026-12-19

### ✨ New Model Support (`4 Helium`) & Accurate Auto-Discovery of Live Native Gemini Models (`defaults.js`, `src/model-guard.js`, `content.js`, `hud.js`, `hud.css`, `popup.html`, `popup.js`, `popup.css`, `manifest.json`, `tests/test_model_lock.js`)
- **`4 Helium` & Future Version/Codename Model Support (`defaults.js`)**:
  - Added **`4 Helium`** to `MODEL_PRESETS`, `MODEL_ALIAS_GROUPS`, and full thinking-level support (`Low / Medium / High / XHigh`), replacing index-based thinking-level checks with explicit model-name checks so adding new models never shifts other models' supported levels.
  - Upgraded `isRecognizedModelName()`, `canonicalizeModelName()`, and `scoreModelMatch()` with generic future `<version> <codename>` matching (e.g. `4 Krypton` ↔ `Krypton High`, `5 Alpha`) while blocking cross-version collisions and numbered non-model phrases (`4 Steps`, `3 Options`).
  - Added `DISCOVERED_MODELS_KEY` (`gmah_discovered_models_v1`) and pure sanitization helpers (`stripModelBadgeNoise`, `stripTrailingThinkingLevel`, `isPlausibleDiscoveredModelLabel`, `sanitizeDiscoveredModels`, `resolveSelectableModels`) to strip `NEW/Beta` badges, PUA glyphs, icon ligatures, upsell CTAs, thinking-level tokens, and MCP tool items (`Desktop Commander`).
- **Accurate, Pollution-Free Auto-Discovery (`src/model-guard.js`, `content.js`)**:
  - Refactored `extractStructuredOptionLines()` to unwrap up to 8-level Angular Material MDC wrappers while strictly skipping `<mat-icon>` / decorative nodes (fixing `check` / `lock` icon text concatenating onto model names like `4 Neoncheck`).
  - Hardened `isModelMenuContainerNode()` / `isExplicitModelMenuContainer()` with strict CSS class token boundaries and item-role exclusions so `button.bard-mode-list-button` is never misclassified as a menu container.
  - Added two-line sibling layout consensus (`collectModelOptionsInContainer`) and verified menu capture (`extractVerifiedModelMenuOptionsFromEvent`) so opening or picking from Gemini's native model menu automatically discovers brand-new models (even unknown codenames) without random focus-stealing popups, persists them to `chrome.storage.local`, and syncs live across tabs and Popup.
- **Live Selectable Model Chips & One-Click Detect Refresh (`hud.js`, `hud.css`, `popup.html`, `popup.js`, `popup.css`)**:
  - HUD model panel and Popup Model Lock card now render verified live page models automatically via `D.resolveSelectableModels()` (falling back cleanly to curated presets including `4 Helium` before first scan), display a `Live (N)` / `Presets` source badge, and include a one-click **Detect** refresh button cleanly positioned in the card header so the custom model input stays wide across all 4 locales.
- **Verification**: Verified **220/220** automated unit/integration tests plus real headless Google Chrome E2E validation (6-level MDC DOM + HUD switching + 4-locale light/dark Popup geometry with zero overflow or JS errors), and rebuilt `v5.1.0` store and manual-install packages.

---

## [5.0.2] - 2026-12-18

### 🔧 Auto-Continue Unblocking, Narrowed High-Risk Gate (v15) & Non-Deadlocking MCP Approval Mutex (`defaults.js`, `src/dom-queries.js`, `content.js`, `manifest.json`, `popup.html`, `README.md`, `README.zh-CN.md`, `tests/test_v50_toggle_isolation_and_bg_audit.js`)
- **Single-Option Continuation & Chrome Button Filtering (`src/dom-queries.js`)**:
  - Expanded `CONTINUATION_YES_TEXT_RE` / `ARROW_YES_CHIP_RE` and `SINGLE_CONTINUATION_PROMPT_RE` to cover single-option continuation labels (`开始执行`, `立即执行`, `马上执行`, `是的`, `确认`, `继续执行`, `继续下一步`, `好的，继续`, `Yes, continue`, `Proceed`, `Go ahead`, `Confirm`, `Resume`, `はい`, `続行`) and task-advancement verbs.
  - Added `isNonOptionChromeButton()` inside `countButtonsInContainer()` to ignore non-option UI controls (`Show thinking` / `显示思路`, `aria-expanded` accordions, `Copy code`, `<pre>` / `<tool-call>` buttons) and stop parent climbing once reaching prose containers (`.markdown`, `message-content`, `pre`), preventing single continuation bars from being misclassified as multi-option cards.
- **Native Single-Button Continue Card Pass-Through (`src/dom-queries.js`)**:
  - Added `EXPLICIT_DIRECT_CONTINUE_SET` so native single-button FollowUp containers carrying explicit continue verbs (`继续`, `Continue`, `Yes, continue`, `继续执行`, `続行`, etc.) are no longer falsely blocked by default `autoClickFollowUpCards: false`, while multi-option cards and side suggestions (`顺便` / `by the way`) remain isolated.
- **Narrowed High-Risk Action Gate & v15 Auto-Migration (`defaults.js`, `src/dom-queries.js`)**:
  - Removed overly broad bare coding tokens (`push`, `publish`, `deploy`, `delete`, `destroy`) from default `highRiskActionKeywords` in favor of explicit destructive/release phrases (`deploy to production`, `delete files`, `delete all`, `destroy database`) while keeping `git commit`, `git push`, `rm -rf`, `删除`, `发布`, etc.; bumped `SETTINGS_VERSION` to `15` to auto-scrub legacy stored defaults without touching user custom keywords.
  - Added `sanitizeRiskText()` to exempt non-command inline code snippets (e.g. `` `arr.push()` ``, `` `deleteBtn` ``), `.push()` / `.delete()` method calls, negated sentences (`不会删除`, `无需推送`, `without deleting`), and past-tense summaries (`把…删除了`, `清空了`).
- **Non-Deadlocking MCP Approval Mutex (`content.js`)**:
  - Scoped `hasVisibleMcpApprovalCard()` / `isMcpApprovalPending()` to skip older-turn (`isInsideOlderTurn`), pre-query (`isBeforeLatestUserQuery`), and `aria-pressed="true"` permission buttons, and to release already-handled approval cards once `MCP_APPROVAL_SETTLE_MS` (2s) elapses or the turn advances — eliminating stale DOM permission cards deadlocking Auto-Continue and missing-chip auto-send.
- **Verification**: Added regression test #13 in `tests/test_v50_toggle_isolation_and_bg_audit.js`, verified **218/218** passing automated tests, and rebuilt `v5.0.2` store and manual-install packages.

---

## [5.0.1] - 2026-12-17

### ✨ Minimalist UI Polish, 6 Anti-Stall Runtime Optimizations, Reliable Multiline Auto-Handoff Send, Anti-Cancel / Anti-Misclick Guards & Relaxed Creation Gate (`manifest.json`, `hud.js`, `hud.css`, `popup.html`, `popup.css`, `popup.js`, `defaults.js`, `content.js`, `background.js`, `src/dom-cache.js`, `src/dom-queries.js`, `src/handoff-flow.js`, `src/model-guard.js`, `src/recovery-flows.js`, `tests/test_v50_toggle_isolation_and_bg_audit.js`)
- **Minimalist HUD & 4-Tab Popup Polish (`hud.js`, `hud.css`, `popup.html`, `popup.css`, `popup.js`, `defaults.js`)**:
  - Removed excess emojis from HUD rows, header controls, scope bar, bottom actions, and Popup tabs/cards/switches across all 4 locales (`zh-CN`, `zh-TW`, `en`, `ja`).
  - Upgraded the floating HUD to a refined `288px` glass-surface card (`12px` radius, dual soft shadows, top hairline inner highlight), consolidated `[This Chat | Global] + Chat ID + Reset` into a single `30px` row, grouped primary 4 controls into a dedicated `.gmah-primary-group` surface, added semantic left-accent status bars (`.running` / `.paused` / `.alert` / `.stopped`) with `tabular-nums`, and paired a slim collapsible **More Tools** drawer with a clean numeric badge (`N/4`).
  - Streamlined the 660px Popup into 4 crisp tabs (**Essentials**, **Model & Handoff**, **Safety & Alerts**, **Keywords**), standardized typography (`14 / 12 / 11 / 10px`) and control heights (`26px` header, `30px` inputs/dock), polished card surfaces and tab rail contrast, and removed redundant nested `<details>` wrappers in Tabs 3 & 4.
- **6 Anti-Stall Auto-Run Engine Optimizations (`content.js`, `src/dom-cache.js`, `src/recovery-flows.js`)**:
  - **Urgent Scan Preemption (`scheduleLocalTimer`)**: Earlier urgent scans (e.g., MCP Allow dialogs arriving during a 3.5s Continue cooldown) now preempt pending longer timers instead of being dropped.
  - **Re-Render-Safe Human Pacing (`stepHumanPreClickDelay`)**: Preserves countdown across Angular DOM button re-renders by matching `kind + label`, removes double-stacked burst delays on Continue, and tightens natural reaction ranges.
  - **CDP-Aware Safety Retries & Worker Heartbeat**: Includes `cdpState === 'active'` in background safety retries, `pendingRetryInMs`, and Web Worker heartbeat ticks even when CDP focus emulation reports `hasFocus() === true`.
  - **Local Fallback Timers & Full Follow-Up Coverage**: Keeps a local `setTimeout` safety net alongside MV3 Service Worker `GMAH_SCHEDULE_TICK` and covers `clicked_allow`, `clicked_continue`, `retried_allow`, and `retried_continue`.
  - **Sidebar Noise Filtering & Post-Mutation Tick Responsiveness**: Filters Gemini sidebar/navigation mutations (`nav`, `aside`, `bard-sidenav`, `.conversation-list`) out of `idleSettleMs` resets, and prevents `GMAH_BG_TICK` idle-skipping right after recent mutations.
  - **Fast Residual Spinner Unblock**: Shortens lingering no-Stop spinner grace from `2.8s` to `1.4s` when a live Send button is already enabled and no cancel dialog or active tool/thinking state is present.
- **Reliable Multiline Auto-Handoff Fill & Auto-Send (`src/dom-queries.js`, `src/handoff-flow.js`, `background.js`, `content.js`, `src/recovery-flows.js`)**:
  - Fixed Quill `.ql-editor` multiline handoff truncation (previously collapsing to line 1 via `execCommand('insertText')`): multiline handoff bodies now write clean `<p>` paragraphs directly while keeping `@MCP` mention chips intact, remove `ql-blank`, move caret to the end, and fire the full `beforeinput / input / compositionend / keyup / change` event chain to unlock disabled Send buttons; also fixed multiline `<p>` text reading.
  - Added `clearReusedSendButtonGuard()` on `onConversationChange` and fresh-chat handoff transitions so SPA-reused `button.send-button` nodes no longer inherit stale `data-gmah-sent-at` stamps and get blocked by `recently_sent`.
  - Relaxed whitespace/newline normalization in `hasCompleteHandoffText`, `mustContain`, and `stepPendingPromptSendVerify`, and added a Send-unlock nudge while waiting on disabled buttons.
- **Single-Channel Anti-Cancel & Anti-Misclick Protection (`content.js`, `background.js`, `src/dom-queries.js`, `src/model-guard.js`, `src/recovery-flows.js`)**:
  - Enforced strictly single-channel Send clicks (`dispatchSingleSendClick`) and blocked `Enter` on Send/Stop toggle buttons so an in-place morphed Stop button (`Cancel response` / `取消回答` / `square` icon) is never clicked immediately after sending, plus an 8s fresh-chat shield preventing background `ModelGuard` menu popups during first-turn submission.
  - Strictly excluded response feedback toolbars (`👍 👎 ↻ Redo ↶ Undo Share Copy`) and Modify menus (`Shorter / Longer / Redo with ...`) from retry and model-picker matching while keeping right-side `Yes / Yes, Please / 继续` continuation bars working in foreground and background.
- **Relaxed Default High-Risk Action Gate (`defaults.js`, `src/dom-queries.js`)**:
  - Removed overly strict creation terms (`新建`, `新建仓库`, `创建仓库`, `create repo`, `new repo`, `gh repo create`, etc.) from default `highRiskActionKeywords` and `CRITICAL_UNCONDITIONAL_RISK_KEYWORDS` (retaining destructive/git-push/publish guards), bumped `SETTINGS_VERSION` to `14` to automatically clean legacy stored defaults while preserving user custom keywords.
- **Verification**: Expanded `tests/test_v50_toggle_isolation_and_bg_audit.js` and verified **217/217** passing tests across consecutive full runs, plus rebuilt and SHA-256 verified all `v5.0.1` store and manual-install packages.

---

## [5.0.0] - 2026-12-17

### 🚀 Airtight Toggle-OFF Isolation, Dual Background Anti-Freeze Engine (Stealth + CDP Kernel), Account-Safe Auto-Handoff & Model Guard Hardening (`manifest.json`, `background.js`, `content.js`, `popup.js`, `popup.html`, `hud.js`, `defaults.js`, `src/keepalive.js`, `src/model-guard.js`, `src/recovery-flows.js`, `src/handoff-flow.js`, `src/dom-queries.js`, `tests/test_v50_toggle_isolation_and_bg_audit.js`)
- **Zero-Leak Feature Toggle Isolation (Every OFF Switch Truly Stops)**:
  - **Service Worker & MAIN-World Kill-Switches**: Added `data-gmah-allow-disabled="1"` and `data-gmah-model-lock-disabled="1"` alongside `data-gmah-disabled="1"` / `data-gmah-continue-disabled="1"`, synced `autoAllow` / `modelLockEnabled` / `handoffMode` into `background.js`, and removed automatic `model_trigger` / `model_option` / `thinking_level` / `thinking_submenu_trigger` clicks from the `isManualKind` bypass so disabling **Auto-Allow**, **Auto-Continue**, **Model Lock**, **Handoff**, or the **Master Switch** blocks execution across `content.js`, `background.js`, MAIN-world scripts, and CDP trusted clicks (explicit user-initiated `manual: true` actions remain supported).
  - **Immediate Mid-Flight Cancellation & Zero-Resurrection Override Pruning**: Disabling any toggle now immediately cancels in-flight `errorContinueFlow`, `errorBranchFlow`, `stallRecovery`, `missingChipContinue`, `pendingPromptSendVerify`, non-manual `modelGuard`, non-manual `handoffFlow` / `pendingNewChatHandoff`, and `scanTimer`. Fixed `updateSettings()`, `saveChatOverrides()`, and `popup.js` (`btnSave`, checkbox toggle-off, `btnDefaults`, `btnToggleNotif`, `handoffMode: 'off'`) so pruning conflicting per-chat `true` overrides also reconciles `pendingChatOverrideWrites` and never resurrects disabled features on `storage.onChanged`.
- **Dual Background Anti-Throttling & Anti-Freeze Engine**:
  - **Mode 1 (Default Stealth Keepalive — Zero Page Pollution)**: Combines MV3 Service Worker 1.5s Port heartbeat + Alarms + Web Lock + local WebRTC Loopback DataChannel (`WebRtcLoopbackKeepalive`) + Blob Web Worker 500ms heartbeat (`WorkerHeartbeatKeepalive`) + MAIN-world hidden-tab `rAF` flush bridge + optional Silent Audio (`SilentAudioKeepalive`), strictly isolated per-tab (`isTabBackgroundActive`) and cleanly torn down when disabled. Removed `document_start` MAIN-world injection that conflicted with Gemini's Angular Zone.js.
  - **Mode 2 (Optional CDP Kernel Anti-Freeze)**: Moved `debugger` into `manifest.json` `permissions` (disabled by default: `cdpKeepaliveEnabled: false`, zero debug banner unless turned on) for instant 1-click HUD/Popup activation. Locks `Page.setWebLifecycleState('active')`, `Emulation.setFocusEmulationEnabled(true)`, and native trusted `Input.dispatchMouseEvent` clicks; enforces per-tab isolation, mid-flight cancel detach, automatic detach on navigation to disabled chats or external URLs, and 900ms `ignoreTrustedClickUntil` shielding so CDP clicks never self-trip `manualStopBlocked`.
- **Model Lock Precision & Per-Chat Isolation**:
  - Conversation-level model / thinking-level changes (`recordUserSelectedModel`, `recordUserSelectedThinkingLevel`, HUD "This chat" scope) strictly modify only the current chat and never overwrite global default settings.
  - Fixed empty-composer autofocus grace (`4.5s`), added high-demand / silent-fallback notice detection (`"Neon is in high demand right now"`), fixed focus-ring `mat-mdc-option-active` false detection, allowed active checked (`✓`) models and transiently disabled pills, and fixed benign `"Switched to <targetModel>"` confirmation toasts no longer triggering false `model_unavailable` trips.
- **Reliable Auto-Handoff, Single-Option `↳ Yes` & Error Recovery**:
  - Strictly waits for closed `=== HANDOFF START ===` ... `=== HANDOFF END ===` markers, prefers Gemini's native in-page **New chat** button (preserving the active multi-account session without jumping to the primary Google account) with `/u/<n>` + `?authuser=` URL fallback, eliminates `"继续继续"` and `@MCP@MCP` double-paste by replacing synthetic `ClipboardEvent('paste')` with synchronous `execCommand` + Quill `<p>` insertion + `mustContain` pre-send verification, and stops same-frame double-clicks onto the Stop button (`"You stopped this response"`).
  - Supports `<svg>` / `<mat-icon>` arrow single-option `↳ Yes` continuation bars, nested `"An error occurred"` + `"Try again"` cards, and soft `"try again later"` exclusion from hard quota trips.
- **Verification**: Added `tests/test_v50_toggle_isolation_and_bg_audit.js` and verified **211/211** automated tests across 3 consecutive full runs with zero failures, 100% 4-locale i18n parity, and 20,000-node performance budgets green.

---

## [4.3.1] - 2026-12-16

### 🛡️ Anti-Spam Continue-Loop Breaker, Error-Recovery Guard & MAIN-World Double-Send Fix (`content.js`, `background.js`, `src/dom-queries.js`, `src/recovery-flows.js`, `manifest.json`, `defaults.js`, `popup.html`, `tests/test_v42_mcp_safety_guards.js`)
- **Blocked Runaway Error-Recovery `"继续"` Loops (`content.js`, `src/recovery-flows.js`)**:
  - Removed the `|| !findStopButton(..., true)` bypass so transient error recovery never fires while Gemini is waiting, connecting to MCP, pending a `<user-query>`, or manually stopped (`manualStopBlocked` / `userStoppedNotice`), and cleared in-flight `errorContinueFlow` as soon as generation starts.
  - Scoped `detectTransientError()` & `findStandaloneErrorWithReload()` to ignore pre-query historical errors, pending-query error turns, and non-retryable tool error cards inside already-completed long replies (>360 chars).
  - Decoupled in-place Retry (`↻`) clicks from composer `"继续"` fallback sends: added per-container and per-turn `WeakSet` locks (`handledErrorContainers` / `handledContinueTurns`), enforced a hard cap of **2** consecutive error-recovery `"继续"` sends without real progress, enforced `maxContinuesPerTask`, and immediately tripped `stagnant_output` on repeats instead of sending 10+ messages.
- **Same-Turn DOM Lock, Long-Accordion Empty Detection & Global Unproductive-Continue Breaker (`src/dom-queries.js`, `content.js`, `src/recovery-flows.js`)**:
  - Added per-turn `<model-response>` DOM-node deduplication (`handledContinueTurns`) across button-click continue, missing-chip auto-type, and error-recovery continue so minor in-turn DOM text updates (e.g., thinking timer or badge changes) can never bypass fingerprint deduplication.
  - Hardened `isTurnNodeEmpty()` / `isLatestTurnEmpty()` to check `.markdown, message-content` unconditionally (catching aborted MCP turns with >180-char collapsed tool metadata) and strip UI chrome labels (`Show thinking`, `显示思路`, `Gemini`, icon ligatures).
  - Added `countUnproductiveTrailingContinues()` as a cross-channel hard breaker: when the conversation ends with 2+ consecutive continue prompts that produced no substantive new reply, all auto-continue channels immediately trip `stagnant_output` (normal productive multi-step tasks stay at `0`).
- **Eliminated Async MAIN-World Double-Send Race (`background.js`, `content.js`, `src/recovery-flows.js`)**:
  - Passed `guardOpts` (`onlyIfStillPresent` + `prevQueryCount`) into `mainWorldFillPromptByToken()` and `mainWorldClickByToken()` so async composer clearing or an already-appended `<user-query>` aborts cleanly instead of refilling and sending a second `"继续"`.
  - Removed the redundant synchronous `Enter` fallback right after `sendBtn.click()` in `mainWorldFillPromptByToken()`.
- **Airtight Per-Chat `autoContinue: false` Lock (`content.js`, `background.js`, `src/recovery-flows.js`)**:
  - Enforced `autoContinue === true` across `stepStallRecovery`, `stepErrorRecovery` Strategy C, and `stepPendingPromptSendVerify` (while preserving explicit manual recovery and handoff bypasses).
  - Synced `data-gmah-continue-disabled="1"` on `document.documentElement`, checked it in both MAIN-world executors (`mainWorldClickByToken` & `mainWorldFillPromptByToken`) and `background.js` `isTabAutoContinueEnabled(tabUrl)` across both `continue` and `send` / fill operations, and added `pendingChatOverrideWrites` protection to prevent async `chrome.storage.onChanged` rollbacks.
- **3-State Auto-Summarize & Fresh Chat Handoff + Custom `@MCP` Binding (`src/handoff-flow.js`, `defaults.js`, `hud.js`, `hud.css`, `popup.html`, `popup.js`, `popup.css`, `content.js`, `background.js`, `manifest.json`)**:
  - Added per-chat / global 3-state Handoff control: **Grey = Off (`off`)**, **Yellow = Semi-Auto (`semi`)** with bottom-docked threshold callout (`⚡ Summarize & New` / `📝 Summary Only` / `+5 Turns` / `×`), and **Green = Full Auto (`auto`)** with structured 6-section handoff prompt, clipboard fallback, and one-shot `sessionStorage` + background payload handoff to a fresh `/app` chat.
  - Designed a sleek Notion-style HUD row with a **direct inline turn threshold number input** right beside the 3-color mode pill (edit `5–100` turns without opening Detailed Settings) plus a collapsible `handoff` drawer for live pressure stats, `10 / 15 ★ / 20 / 30` presets, `@MCP` input, and instant handoff actions.
  - Added custom `@MCP` auto-detection & manual override (e.g., `@Desktop Commander`): types `@<MCP>` in the fresh chat, picks Gemini's native `@` mention menu option inside open overlay/listbox containers while preserving the rich mention chip, and falls back cleanly to plain-text `@<MCP>` prefix if no menu opens.
- **Zero-Reply Dead-Branch Auto-Branch & Fresh-Chat Recovery (`content.js`, `src/recovery-flows.js`)**:
  - When `autoBranchOnRepeatedError` is enabled and Gemini gets stuck in a silent zero-reply dead branch (consecutive `"继续"` prompts returning 0-word empty replies), automatically forks via Gemini's native Branch button on the last healthy non-empty turn or opens a brand-new `/app` chat carrying the last healthy progress + last user instruction + `@MCP` binding.
- **Tightened Built-in Continue Keywords & v13 Auto-Migration (`defaults.js`, `src/dom-queries.js`)**:
  - Removed 25 overly broad bare affirmative / confirmation / auto-execute trigger words (`是`, `是的`, `好`, `好的`, `确认`, `确定`, `开始执行`, `立即执行`, `马上执行`, `確認`, `確定`, `開始執行`, `立即執行`, `馬上執行`, `係`, `係呀`, `好呀`, `yes`, `yes, proceed`, `yes, go ahead`, `confirm`, `proceed`, `go ahead`, `はい`, `いいよ`) from `DEFAULT_SETTINGS.continueKeywords` so normal follow-up suggestion chips never trigger runaway continuation chains.
  - Bumped `SETTINGS_VERSION` to `13` and added automatic migration in `migrateStoredSettings()` to scrub those legacy broad defaults from existing users' persisted settings while preserving user-added `customContinueKeywords`.
- **Verification & Release Packages**:
  - Added regression test guards #6–#8 in `tests/test_v42_mcp_safety_guards.js` and full per-chat continue-lock + 3-state handoff + `@MCP` + pruned-keyword + model-lock stability + zero-reply dead-branch tests in `tests/test_v43_continue_lock_and_handoff.js`, verified **198/198** passing automated tests, and rebuilt all `v4.3.1` store and manual-install packages.

---

## [4.3.0] - 2026-12-15

### 🛡️ MCP Safety Guards, High-Risk Action Gate, Thinking-Level Persistence & True Global Disable (`manifest.json`, `defaults.js`, `content.js`, `background.js`, `hud.js`, `popup.html`, `popup.js`, `src/dom-queries.js`, `src/model-guard.js`, `src/recovery-flows.js`, `tests/test_v42_mcp_safety_guards.js`, `tests/test_v40_silent_audio_and_onboarding.js`)
- **MCP Approval Mutex, Empty-Turn Guard, FollowUp Isolation & High-Risk Action Gate**:
  - Added an MCP approval mutex that pauses error recovery and auto-continue while an MCP tool approval card is active or settling, preventing background allow double-clicks.
  - Hardened empty-turn fingerprinting so aborted empty turns never return `null` or trigger duplicate resends.
  - Isolated `<FollowUp>` recommendation cards by default (`autoClickFollowUpCards: false`) and prevented bare question marks from bypassing completion cues.
  - Added a **High-Risk Action Pause Gate** (`stopOnHighRiskActions: true`) with a 6th visual keyword group (`highRiskActionKeywords` across all 4 locales) that pauses auto-continue for manual confirmation on `git commit`, `git push`, delete, publish, or new-repo actions while allowing safe next steps.
- **Persistent Thinking Level (`Low / Medium / High / XHigh`)**:
  - Preserved `preferredThinkingLevel` across model switches (`Auto` / `Fast` / `4 Carbon` / `4 Neon`) in `defaults.js` (`sanitizeThinkingLevel`), `src/model-guard.js` (`recordUserSelectedModel`), `popup.js`, and `hud.js`, adapting dynamically at runtime and UI highlight time without erasing saved preferences back to "Any".
  - Persisting model or thinking-level selections from the HUD on fresh `/app` landing pages (or when no global default is set yet) now writes to global settings so new chats and Popup always remember them.
- **True Global Disable & Consistent Silent Audio Toggle**:
  - Serialized Popup's per-chat override pruning (`pruneChatOverridesForDisabledKeys`) strictly before `saveSettings()` so disabling global switches has zero async storage race.
  - Extended `engine.updateSettings()` and `chrome.storage.onChanged` to prune conflicting per-chat `true` overrides across **all** `CHAT_OVERRIDE_KEYS` (`enabled`, `autoAllow`, `autoContinue`, `backgroundMode`, `silentAudioKeepalive`, `modelLockEnabled`, etc.) when disabled globally.
  - Unified the HUD Silent Audio pill so it cleanly reflects ON / Off without showing a confusing gray `Paused` label while the underlying Web Audio engine stays stopped.
- **Redesigned README, Authentic Screenshots & Direct Chrome Web Store Links**:
  - Streamlined `README.md` and `README.zh-CN.md`, added top Chrome Web Store 1-click install CTA buttons, updated the repository homepage link, refreshed Chrome Web Store screenshots & promo tiles, and verified **188/188** passing automated tests.

---

## [4.2.0] - 2026-12-14

### ⚡ 6-Module Architecture Refactor, 20,000-Node Long-Conversation Performance Overhaul & Official GitHub Release Artifacts (`manifest.json`, `src/dom-cache.js`, `src/keepalive.js`, `src/dom-queries.js`, `src/model-guard.js`, `src/recovery-flows.js`, `content.js`, `background.js`, `popup.js`, `tests/test_performance_benchmark.js`)
- **Clean 6-Module Decomposition (`src/*` + `content.js`)**:
  - Split the 12,645-line monolithic `content.js` into five dedicated, browser-global & CommonJS compatible, Trusted-Types CSP-safe modules:
    - `src/dom-cache.js`: Incremental `ShadowRootRegistry`, per-scan `ScanContext` memoization (`getComputedStyle`, `getBoundingClientRect`, 3-state ancestor visibility chain, `isIgnoredAncestor`, `qsaCache`, turn text snapshots, older-turn O(depth) `Set`/`WeakMap`), and zero-reflow `readNodeTextFast`.
    - `src/keepalive.js`: Standalone `SilentAudioKeepalive` 18Hz Web Audio anti-freeze engine.
    - `src/dom-queries.js`: Unified DOM queries, clickable button collection, human-paced pointer/input executors, and standalone error/retry detectors.
    - `src/model-guard.js`: Gemini 4 (`Auto`, `4 Hydrogen`, `4 Neon`, `4 Carbon`, `4 Argon`) + Thinking Level (`Low / Medium / High / XHigh`) switcher detection and `ModelGuardMixin` state machine.
    - `src/recovery-flows.js`: Stall monitoring, auto-recovery, anti-bot/error recovery, and missing-chip auto-continue `RecoveryFlowsMixin`.
  - Synchronized module script order across `manifest.json`, `background.js` (`injectIntoTab`), `popup.js` (`injectIntoTabs`), and all VM sandbox test harnesses.
- **20,000-Node Long-Conversation Hotspot Elimination (Benchmarked)**:
  - **Zero `querySelectorAll('*')`**: Replaced full-tree wildcard scans with incremental `ShadowRootRegistry` in `content.js` and single-pass iterative child DFS in `background.js` (`mainWorldClickByToken` & `mainWorldFillPromptByToken`).
  - **Older-Turn O(depth) Short-Circuit**: `collectClickableElements()` and `findStandaloneErrorWithReload()` skip historical Copy/Share buttons inside older turns before calling `isElementVisible()` / `isStopButtonElement()` / `isRetryButtonElement()`, cutting `getComputedStyle` from `1,444 → 4` (-99.7%) and `getBoundingClientRect` from `242 → 1` (-99.6%) in idle scans.
  - **Combined Strong-First Selectors & O(N) Deduplication**: Combined `MODEL_SWITCHER_SELECTORS` (strong-first short-circuit), `MODEL_MENU_CONTAINER_SELECTORS`, `MODEL_SWITCHER_DOM_PRESENCE_SELECTORS`, `PROMPT_INPUT_SELECTORS`, and `SEND_BUTTON_SELECTORS`; memoized `findStopButton()` per scan; upgraded `getUserQueries()` top-level filtering from $O(N^2)$ to $O(N)$.
  - **Zero-Reflow Pre-Filtering**: `detectConnectingStatus()` pre-checks cached `latestTurn` `textContent` before scanning 500+ streaming `<span>` nodes (cutting streaming `getComputedStyle` from `3,236 → 5`, -99.85%, and `.innerText` reflows from `630 → 2`, -99.68%); `hasUserStoppedResponseNotice()` scans only explicit stop selectors + `latestTurn` (when relevant) + trailing sibling subtrees instead of full-document `p, span, div` (cutting idle `.innerText` reflows from `1,376 → 1`, -99.93%).
  - **Post-Click Cache Invalidation & Adaptive Quiet-Foreground Scheduling**: Added `invalidateScanContext()` right after synchronous `clickFn` calls in `content.js` and `src/model-guard.js` so post-click DOM verification never reads stale scan caches; quiet observed foreground tabs automatically calm heartbeat fallback from 1.2s to 4.5s and skip redundant `GMAH_BG_TICK` scans while keeping `MutationObserver` and background responsiveness instant.
- **Official GitHub Release Artifacts & Issue #2 Resolution (Fixes #2)**:
  - Packaged updated `v4.2.0` manual-install and store `.zip` archives including `src/` with POSIX forward-slash paths, published on GitHub Releases, and verified **181/181** passing automated, E2E, and 20,000-node performance budget tests.

---

## [4.1.0] - 2026-12-13

### 🛡️ Deep Human-Like Anti-Bot Pacing, Silent Audio Keepalive, Strict Per-Chat Isolation, GitHub Shortcuts & 10-Second Quick Guide (`manifest.json`, `defaults.js`, `content.js`, `background.js`, `hud.js`, `hud.css`, `popup.html`, `popup.js`, `popup.css`, `tests/test_v40_silent_audio_and_onboarding.js`)
- **Deep Human-Like Anti-Bot Pacing & Instant Unusual-Traffic Breaker (`content.js`, `background.js`, `defaults.js`)**:
  - **Bell-Curve Randomized Pre-Click Delays & Mid-Wait Hover (`humanPreClickDelay`)**: Eliminates robotic 0ms instant clicks in live browser sessions. Schedules natural bell-curve reaction delays before clicking **Always allow** (`1.1–2.7s`) and reading+reaction delays before **Continue** (`1.8–4.6s` + text-length reading bonus + occasional human pause), dispatches `pointerenter/over/move` hover warm-up mid-wait, and displays live `🛡️ 拟人防风控等待中` status in HUD.
  - **Organic Pointer Approach & Off-Center Clicks**: Upgraded both `defaultClickElement()` and `background.js`'s `mainWorldClickByToken()` with bell-curve non-center coordinates inside the safe inner box, multi-step `pointermove`/`mousemove` approach trajectories, and subtle release micro-offsets.
  - **3-Tier Long-Session Burst Throttling & Exponential Error Backoff**: Extended anti-burst pacing to a rolling **20s / 60s / 5-minute** window, added randomized grace/send jitter to missing-chip auto-continue, and added exponential randomized backoff on consecutive transient error retries so rapid loops never trigger rate limits.
  - **Instant Anti-Bot / Unusual-Traffic / CAPTCHA Circuit Breaker (`anti_bot`)**: Added `detectAntiBotChallenge()` running at the top of `scanOnce()` before any Allow/Continue click—detecting `/sorry` redirects, visible `reCAPTCHA` iframes/containers, and multilingual unusual-traffic notices (including `"我們的系統偵測到您的電腦網路送出的流量有異常情況"` / `"unusual traffic"` / `"異常なトラフィック"`), immediately halting all automation, stopping Silent Audio, and alerting the user.
- **🔊 Silent Audio Anti-Freeze Keepalive (`content.js`, `hud.js`, `popup.html`, `popup.js`, `defaults.js`)**:
  - Added opt-in `SilentAudioKeepalive` using an inaudible 18Hz Web Audio sine wave at ultra-low gain (`0.0008`) with smooth fade-in/out so Chromium never freezes background Gemini tabs after 5 minutes; automatically stops on pause, circuit breaker, non-chat page, or page freeze.
  - Hardened with `ctx.onstatechange` listener, async `resume()` generation lock (`opGen`) to prevent stale Promise callbacks from re-activating after shutdown, and automatic resync on `visibilitychange` / `window.focus`.
  - Added concise, transparent `?` explainer cards in HUD and Popup explaining why the browser shows a `🔊` tab icon (clean functional explanation without defensive phrasing).
- **Strict Per-Chat vs Global Default Isolation (`defaults.js`, `content.js`, `hud.js`, `popup.html`, `popup.js`)**:
  - Added `silentAudioKeepalive` to `CHAT_OVERRIDE_KEYS` and `preferredModel` / `preferredThinkingLevel` to `CHAT_STRING_OVERRIDE_KEYS`; added `chatSilentAudioKeepalive` to Popup's "This Conversation" card and serialized `saveChatOverrides` storage writes via a promise queue with live URL key syncing (`syncConversationKeyFromLocation`).
  - HUD's Silent Audio pill, Model Picker, and all core toggles now strictly respect the selected `This chat` vs `Global` scope and show `[This chat]` / `[Global]` prefixes on toggle toasts—changing a setting in one conversation never leaks to other tabs.
- **One-Click GitHub Buttons & 10-Second 4-Step Quick Guide (`hud.js`, `popup.html`, `popup.js`, `background.js`, `defaults.js`)**:
  - Added one-click **GitHub** buttons in both the HUD header (`GH`) and Popup header (`GitHub`) opening `https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper`.
  - Streamlined the 4-step Quick Guide into crisp one-sentence steps across all 4 locales (`zh-CN`, `zh-TW`, `en`, `ja`) and updated the Skip spotlight card so users who already enabled Silent Audio see a confirm-and-close button instead of accidentally toggling it off.
  - Verified **178/178** automated & E2E tests passing across 3 consecutive full runs with 100% 4-locale i18n parity.

---

## [3.2.0] - 2026-12-13

### 🚀 Responsive Narrow-Window Model Guard, Anti-Pollution Protection, Page Action Toasts, Thinking-Level Pill & Strict Kill-Switch (`manifest.json`, `defaults.js`, `content.js`, `background.js`, `hud.js`, `hud.css`, `popup.html`, `popup.js`, `tests/test_model_lock.js`, `tests/test_v23_bg_missing_chip_and_presets.js`)
- **Narrow Window / Split-Screen / Zoom Responsive Model-Switcher Hardening (`content.js`, `defaults.js`, `popup.js`, `tests/test_model_lock.js`)**:
  - **Zero False `model_unavailable` Stops When Narrowed or Resized**: Detects responsive-hidden `bard-mode-switcher` / model-picker nodes across Light & Shadow DOM (`display: none`, `visibility: hidden`, `0×0`, offscreen, collapsed parents), narrow viewports (`innerWidth <= 960` / `visualViewport.width <= 960`, cleanly excluding minimized `0×0` hidden tabs), and a 5-second post-`resize` grace window (`recordViewportResize()` on `window.resize` & `visualViewport.resize`). Enters a gentle `modelDeferredNarrow` pause with zero failure count so Auto-Allow and Auto-Continue stay uninterrupted and auto-resume model locking once widened; mid-switch resizes abort safely without tripping errors.
  - **Upward Chevron (`^`), Compact Icon-Only & Dual-Switcher Support**: Expanded `hasDropdownArrowIcon()` to cover Gemini 4's upward chevrons (`keyboard_arrow_up`, `expand_less`, `arrow_drop_up`, `chevron_up`, `stat_1`) alongside downward arrows and `<svg>`, added fallback label extraction through `aria-label` / `title` / `data-model*` / CSS-hidden child spans while treating ellipsis-truncated pills (`Neo...`) safely, prioritized visible enabled triggers when desktop & mobile switchers coexist, and added bottom-sheet Close-button fallback while strictly excluding Send (`↑` `arrow_upward`/`north`), Stop, Mic, Upload (`+`), Tools, Sidebar, Account Avatar, and `Show thinking` buttons.
  - **Gentle Manual "Switch Now" Hint & Strict Real-Error Protection**: Clicking `🔄 立即切回` while the model button is hidden by a narrow window logs a clear 4-language guidance notice and toast instead of tripping the red `ERR` breaker, while genuinely locked (`🔒`), quota-exhausted, repeatedly-reverted, or wide-screen missing switchers continue to strictly trigger `model_unavailable`.
- **Anti-Pollution Model Guard, No Random Menu Popups, Page Action Toasts & HUD Layout + Thinking-Level Display (`defaults.js`, `content.js`, `hud.js`, `hud.css`, `tests/test_model_lock.js`)**:
  - **Blocked Non-Model MCP Menu Pollution (`SETTINGS_VERSION = 12`)**: Fixed a self-matching bug in `extractUserSelectedModelFromEvent()` that could record clicked MCP/Tools menu items (e.g., `Desktop Commander`) as `preferredModel`, enforced `isRecognizedModelName()` in `recordUserSelectedModel()`, and added automatic v12 storage cleanup in `mergeSettings()` / `migrateStoredSettings()`.
  - **Eliminated Random Model-Picker Popups**: Replaced the 15-second verification expiry on compact/icon-only model triggers with per-conversation caching (re-verifying only on settings change, conversation change, or manual `🔄 立即切回`), and added a 5-minute cooldown (`thinkingLevelCooldownUntil`) when thinking-level submenus are skipped or unavailable.
  - **Non-Intrusive Page Action Notification Toasts (`#gmah-toast-stack`)**: Added 4-language, dark/light-themed, Trusted-Types-safe top-right action toasts whenever Auto-Continue clicks or sends `"继续"`, Auto-Allow approves MCP, Default Model Lock / Auto-Branch toggles or acts, Stall Auto-Recovery fires, or a safety breaker trips.
  - **HUD Model·Level Pill, Reliable Thinking-Level Enforcement & Layout Fix**: Added `flex-shrink: 0` on `.gmah-scope-bar`, `.gmah-row`, `.gmah-status`, and `.gmah-actions` with taller card max-height so bottom buttons never clip when breaker notices wrap; displayed both model name and thinking level directly on the HUD model pill (`4 Neon · High`, `Hydrogen · XHigh`) and status banner; hardened thinking-level enforcement so setting `Low / Medium / High / XHigh` in HUD or Popup switches Gemini immediately (even when the page pill omits the level text, menu items lack `aria-checked`, or submenu entries include descriptions like `"High (Recommended)"`).
- **Strict Master Kill-Switch & Disabled-State Enforcement (`content.js`, `background.js`, `popup.js`, `tests/test_v23_bg_missing_chip_and_presets.js`)**:
  - **Global Off Prunes Conflicting Per-Chat Overrides**: Turning off the global Master Switch (`enabled: false`) or global Auto-Continue (`autoContinue: false`) now clears conflicting per-chat `enabled: true` / `autoContinue: true` overrides so previously customized chats never keep running after global shutdown.
  - **Immediate Flow Cancellation, Cold-Start Lock & MAIN-World Kill Flag**: Disabling `enabled` or `autoContinue` immediately clears in-flight `missingChipContinue`, `pendingPromptSendVerify`, `errorContinueFlow`, `errorBranchFlow`, `clickAttempts`, and `scanTimer`, marks `<html data-gmah-disabled="1">`, strips lingering click/fill target tokens, and refuses MAIN-world click/fill execution in both `background.js` and MAIN-world injected helpers. `bootstrapBrowser()` also starts with `enabled: false` until `chrome.storage.local` loads and warns if two duplicate extension copies (`data-gmah-ext-id`) are installed simultaneously in Chrome.
  - Verified **170/170** automated & E2E tests passing with 100% 4-locale i18n parity.

---

## [3.1.0] - 2026-12-11

### 🛠️ UI Cleanup, Accurate Gemini 4 Model & Thinking-Level Guard, Typing Protection & Anti-False-Stop Hardening (`defaults.js`, `content.js`, `background.js`, `hud.js`, `popup.html`, `popup.js`, `popup.css`, `manifest.json`, `assets/render_notion_preview.py`)
- **Clean, Uncluttered Notion 2-Column Popup (`popup.html`, `popup.css`, `popup.js`, `background.js`, `assets/render_notion_preview.py`)**:
  - Collapsed the 5-tab **Visual Keyword Detection Manager** (`🏷 检测关键词可视化管理`) into a sleek full-width `<details>` drawer alongside **Advanced & Safety Settings**, eliminating the cluttered wall of keyword chips on default open.
  - Fixed a Chrome toolbar popup collapse bug where narrow initial viewport measurement triggered global `@media (max-width: 540px)` + `max-width: 100vw` rules and squeezed the popup into a ~260px vertical strip with wrapped button text: locked both `html` and `body` to **`660px`** (`700 × 680` standalone window), scoped narrow single-column fallback strictly to `body.standalone-mode`, turned the stats bar and per-chat header into crisp single-line rows, and enforced `white-space: nowrap` on per-chat toggle pills so labels never break mid-word.
  - Removed duplicate `.popup-wrap` CSS rules and shortened the model action button label (`🔄 立即切回` / `🔄 Switch Now`) so the model input bar stays roomy and aligned.
- **Curated Real Gemini 4 Models & Dynamic Per-Model Thinking Level Support (`defaults.js`, `popup.js`, `hud.js`, `content.js`)**:
  - Removed non-existent/API-only phantom presets (`4 Oxygen`, `3.5 Flash-Lite`) and refined presets to Gemini's real web selector: **`Auto`, `4 Hydrogen`, `4 Neon`, `4 Carbon`, `4 Argon`** (`SETTINGS_VERSION = 10`, with automatic migration cleaning stale phantom/description records).
  - Added `getSupportedThinkingLevels()` & `normalizeThinkingLevelForModel()` across Popup, HUD, and Engine: **`4 Hydrogen` / `4 Neon`** expose `Low / Medium / High / XHigh`; **`4 Carbon` / `4 Argon`** cap at `High` (hiding `XHigh` and automatically clamping `XHigh → High` with a toast notice); **`Auto` / `Fast`** hide manual thinking-level chips completely.
  - Added `isNonModelDescriptionText()` & `canonicalizeModelName()` to reject Gemini UI descriptions (`Deep analyze`, `Deeper analysis`, `Everyday help`, `Code & complex work`) and pure thinking-level labels from being recorded as the default model, while canonicalizing compound menu picks (e.g., `"4 Neon Deeper analysis"` → `"4 Neon"`).
- **Fixed False "Cannot Switch to Default Model" Stops, Focus Stealing While Writing & Mid-Thought Auto-Stops (`defaults.js`, `content.js`)**:
  - **Compound Label & Single-CJK Safety**: Normalized `· / • / | / -` separators in `normalizeModelName()`, allowed Gemini 4 models to match compound labels (`Gemini 4 · Carbon`, `Thinking · 4 Neon`, `Pro (4 Carbon)`), and enforced standalone boundaries for single CJK level tokens (`低 / 中 / 高`) so labels containing `高速` or `思考中` never false-trigger thinking-level mismatch loops.
  - **Switcher Priority & Open-Menu Reuse**: Hard-blocked non-switcher buttons (`Show thinking`, `Show model thoughts`, `模型思考过程`, `模型信息`, `重新生成`) even when they contain `"model"` / `"模型"`, weighted genuine `bard-mode-switcher` triggers above broad fallbacks, and reused already-open menus instead of toggling them closed.
  - **Two-Phase Model → Thinking Level Switch**: Selects and verifies the target model first before applying a supported thinking level, preventing same-tick menu dismissal or reset loops.
  - **Active Typing & Screen-Click Protection**: Added `shouldDeferAutoModelSwitch()` + `recordUserInteraction()` (`pointerdown`, `focusin`, `input`, `keydown`, `click` outside HUD, plus `onUserManualPrompt()`), ensuring automatic model checks never steal focus or pop open menus while the composer is focused, contains an unsent draft, or within 4 seconds of clicking/sending.
  - **Collapsed Thinking Progress Guard**: Included raw `textContent` length inside `computeStallProgressFingerprint()` so Gemini 4's collapsed deep-thinking stream continuously resets the 5-minute stall clock instead of falsely clicking Stop mid-answer.
- **Anti-Spam Repeat-Submit Guard & Manual Stop Respect (`defaults.js`, `background.js`, `content.js`, `tests/test_v23_bg_missing_chip_and_presets.js`)**:
  - **Stripped Persistent Follow-Up Card Triggers (`SETTINGS_VERSION = 11`)**: Removed `'yes, please'` and `'はい、お願いします'` from default `continueKeywords` (with automatic migration stripping them from existing persisted settings) so persistent Gemini Follow-Up action cards are never spam-clicked.
  - **`<user-query>` DOM Order & Pending MCP Wait Protection**: Added `getUserQueries()`, `hasPendingUserQueryAfterLatestTurn()`, and `isBeforeLatestUserQuery()` across `scanOnce()`, `findContinueCandidate()`, `stepMissingChipContinue()`, `detectConnectingStatus()`, and `markExistingContinueCandidatesSeen()` — whenever a `<user-query>` already appears after the latest `<model-response>`, all auto-continue clicks, background retries, missing-chip fallbacks, and automatic model switches immediately yield while detecting pending `... Connecting to Desktop Commander` status rows.
  - **Zero Background Double-Submit (`content.js`, `background.js`)**: Verifies whether the isolated-world Continue click already took effect (button detached/hidden, Stop button visible, or `<user-query>` count increased) before escalating to `triggerMainWorldClick`, and added `already_generating` / `already_submitted` checks directly inside `mainWorldClickByToken(kind="continue")`.
  - **Manual Stop & `"You stopped this response"` Respect**: Wired `onUserManualStop()` on Stop-button clicks plus `hasUserStoppedResponseNotice()` (detecting `"You stopped this response"` / `"你已停止此回答"` / `"この回答を停止しました"`) so manually stopped turns never get auto-re-submitted until the user sends a fresh prompt.
- **Real Gemini 4 Nested `Thinking level ▸` Submenu Switching, Hidden-Tab `rAF` Bridge & Natural Reply-Continue Matching (`defaults.js`, `background.js`, `content.js`, `tests/test_model_lock.js`, `tests/test_v03_background_and_reliability.js`, `tests/test_v23_bg_missing_chip_and_presets.js`)**:
  - **Two-Line Model Items + Nested `Thinking level ▸` Submenu**: Automatically extracts the real model name from Gemini 4's two-line menu entries (`Deeper analysis / 4 Neon`, `Everyday help / 4 Hydrogen`, `Code & complex work / 4 Carbon`) and executes the full two-phase flow (`model pick` → re-open menu if auto-closed → hover/click `Thinking level ▸` → select `Low / Medium / High / XHigh` → verify `Neon High` / `Neon XHigh` pill). Changing only the thinking level or clicking `🔄 立即切回` now also opens the submenu and aligns the thinking level even when the model already matches.
  - **Background Hidden-Tab `rAF` Bridge & Stale Stop-Remnant Unblock**: Added a lightweight MAIN-world `mainWorldInstallOrFlushHiddenRafBridge()` (zero overhead when visible; flushed every ~3s via `chrome.scripting.executeScript` while hidden with Background Mode enabled) so Chrome's 0-FPS hidden-tab `requestAnimationFrame` pause no longer freezes Angular UI mounting; tightened `findStopButton()`, `hasActiveToolOrThinking()`, and `mainWorldClickByToken(kind="continue")` so `opacity: 0` fade-out Stop remnants never stall background auto-continue when a live Send button is already visible.
  - **Expanded Missing-Chip & Turn-Tool-Budget Continue Recognition**: Expanded `TURN_TOOL_LIMIT_CONTINUE_RE` and added `MISSING_CHIP_CONTINUE_RE` so natural phrasing like `"本轮工具额度...用完"`, `"回我「继续」"`, `"回复我「继续」"`, `"发「继续」"`, and `'reply "continue"'` automatically triggers missing-chip `"继续"` without false-triggering on normal prose or hard quota errors.
- **Anti-Stuck Prompt Send (`↑` Button + 1.2s Post-Send Verification) & Strict Current-Page HUD Monitor Isolation (`defaults.js`, `background.js`, `content.js`, `hud.js`, `tests/test_engine_and_background.js`, `tests/test_v23_bg_missing_chip_and_presets.js`)**:
  - **Gemini 4 `↑` Send Button & Post-Send 1.2s Auto-Retry**: Added `arrow_upward` / `arrow_upward_alt` / `north` icon, `.submit`, `Submit`, `提交`, and `發送` detection in both `content.js` and `background.js`, prioritized `stepMissingChipContinue` sending ahead of `idleSettleMs` so composer mutations never self-stall sending, unified foreground/background MAIN-world send fallback with `already_sent` / `already_generating` double-send guards, and added `stepPendingPromptSendVerify()` to automatically retry up to 2 times (without double-counting stats) if `"继续"` ever remains stuck unsent in the composer after 1.2s.
  - **Strict Current-Page HUD Monitor Isolation**: Added per-page `pageAllowCount` / `pageContinueCount` counters in `GmahEngine`, updated HUD monitor labels across all 4 locales (`本页允许 / 本页继续`), ignored cross-tab `gmah_stats_v1` broadcasts in HUD rendering, and cleared page counts, logs, model state, and status text on conversation switch so the bottom HUD monitor box ALWAYS reflects only the current page regardless of `This Chat` vs `Global` scope.
- **Deep Auto-Continue Reliability & Anti-Silent-Stall Audit (`content.js`, `tests/test_v23_bg_missing_chip_and_presets.js`)**:
  - **Foreground Lingering Spinner & Old-Turn `[aria-busy]` Unblock**: Scoped `detectLoadingIndicator()` to ignore historical turns and pre-query nodes, extended the post-Stop grace unblock to foreground tabs (`max(2.8s, idleSettleMs + 0.8s)`) while strictly preserving active Cancel-Generation modals, so lingering spinners never permanently freeze Auto-Continue in `"Generating"` state.
  - **Completed MCP Tool Panel & Noisy DOM Mutation Isolation**: Ensured static completed `mat-expansion-panel-header` / `.tool-call` cards without a live Stop button or active spinner never falsely lock `detectConnectingStatus()`; filtered tooltip/backdrop/ripple/SVG-animation `childList` churn out of `MutationObserver` so hover animations never reset `idleSettleMs`.
  - **Accurate Manual Stop / Prompt Detection & Explicit Reply-Continue Priority**: Restricted `handleClick()` manual-stop detection strictly to genuine Stop buttons (logging a HUD notice when triggered), recognized Gemini 4 `↑` (`arrow_upward` / `north`) Send buttons and follow-up chips to reset `taskContinueCount`, excluded `<user-query>` quotes from `hasUserStoppedResponseNotice()`, and prioritized explicit reply-continue cues (`回复「继续」` / `回我「继续」` / `请确认` / `是否现在执行`) over completion cues and polite closing remarks.
  - Verified **163/163** automated & E2E tests passing with 100% 4-locale i18n parity and refreshed 2× dark/light previews.

---

## [3.0.0] - 2026-12-10

### ✨ Post-Release Feature Update: Wide 2-Column Dashboard UI, Gemini 4 + Thinking Level Lock & Visual Keyword Manager (`defaults.js`, `content.js`, `background.js`, `hud.js`, `hud.css`, `popup.html`, `popup.js`, `popup.css`, `assets/render_notion_preview.py`)
- **Wide 2-Column Dashboard UI (`popup.html`, `popup.css`, `background.js`, `assets/render_notion_preview.py`)**:
  - Refactored the Extension Popup and standalone settings window into a clean **680px wide 2-column dashboard** (`max-width: 780px` centered in standalone mode, with `@media (max-width: 620px)` graceful fallback to single-column layout).
  - Consolidated language selector, Dark/Light theme toggle, compact `v3.0.0` badge, and master switch into a single top header bar; grouped high-frequency controls (**This Conversation 2×4 grid**, **Default Model & Thinking Level Lock**, and **Quick Emergency & Save Dock**) in the left column, and **Core Automation**, **Visual Keyword Manager**, and collapsible **Advanced & Safety Settings** in the right column.
  - Upgraded readability and click ergonomics (`13px` base font, `1.48` line-height, `15px` checkboxes, `28–32px` row height, `30px` action buttons) and widened `openStandaloneSettingsWindow` in `background.js` from `416px` to **`740 × 700`** (right-aligned at `srcWin.width - 756`), refreshing 2× dark/light wide-screen previews.
- **Gemini 4 Series Presets & Thinking Level Lock (`defaults.js`, `content.js`, `hud.js`, `hud.css`, `popup.html`, `popup.js`)**:
  - Updated built-in model presets to the current **Gemini 4 element series**: `4 Hydrogen`, `4 Neon`, `4 Argon`, `4 Carbon`, `4 Oxygen`, and `3.5 Flash-Lite` (`SETTINGS_VERSION = 9`), isolating each element model into its own alias group in `MODEL_ALIAS_GROUPS` so cross-model drift (e.g., `4 Carbon` ↔ `4 Neon`, `4 Hydrogen` ↔ `4 Oxygen`) is never misclassified as a match while preserving legacy `Pro` / `Thinking` / `Fast` alias compatibility.
  - Expanded `KNOWN_MODEL_NAME_HINTS` for Gemini 4 detection and added **Thinking Level (`preferredThinkingLevel`)** chips (`Any` / `Low` / `Medium` / `High` / `XHigh`) in both Popup and HUD Model Panel, backed by multilingual alias matching (`scoreThinkingLevelMatch` / `isThinkingLevelMatch`), thinking-level weighted model scoring, and automatic selection of matching thinking-level options inside Gemini's picker.
- **Visual Keyword Detection Manager (`defaults.js`, `content.js`, `popup.html`, `popup.js`, `popup.css`)**:
  - Replaced black-box default keyword lists with an interactive 5-tab **Keyword Detection Manager** (**Continue**, **Always Allow**, **Completion**, **Truncation**, **Quota / Stop**), displaying a clear plain-language description and live **`Active · Off · Deleted · Custom`** counters for each group.
  - Added real-time keyword search/filtering, Enter-to-add custom keywords across all 5 groups (`customCompletionCueKeywords`, `customTruncationCueKeywords`, `customQuotaErrorKeywords` wired directly into `content.js`), one-click **mute/unmute** on built-in default chips (`disabledDefaultKeywords` — stays visible with dashed strikethrough for instant re-enabling), one-click **`×` deletion** of built-in or custom keywords (`deletedDefaultKeywords`, group-scoped via `groupId::keyword`), and per-group **Restore Defaults**.
  - Verified 100% 4-locale i18n parity (`zh-CN`, `zh-TW`, `en`, `ja`) and expanded automated verification to **156/156 passing tests**.

### 🚀 v3.0 Major Overhaul: True Background Automation, Missing-Chip Auto-Continue, Preset-Only Model Lock & Simplified UI (`background.js`, `content.js`, `defaults.js`, `hud.js`, `hud.css`, `popup.html`, `popup.js`, `popup.css`, `manifest.json`)
- **True Background Execution & `MAIN`-World Prompt Fill/Send (`background.js`, `content.js`)**:
  - Added `mainWorldFillPromptByToken` (`GMAH_MAIN_WORLD_FILL_PROMPT`) executing directly inside Gemini's `MAIN` world with full Pointer + Mouse + click / Enter sequences so Quill `.ql-editor` / `<textarea>` input updates and Send actions work reliably even when the Gemini tab is hidden, unfocused, or minimized, while verifying fill success (`filledOk`), blocking sends behind open confirmation modals (`modal_open`), skipping hidden/`pointer-events: none`/`<user-query>` buttons, and supporting `Send` / `发送` / `發送` / `傳送` / `送信`.
  - Fixed a background deadlock where completed collapsed `"Show thinking"` / `"Used tool"` DOM blocks falsely triggered `hasActiveToolOrThinking` / `detectGenerating` for up to 45s in background tabs, and scoped `detectConnectingStatus` away from historical turns.
  - Tightened MV3 Service Worker keepalive (`~12s`), zombie-port renderer wakeup (`5s` PONG watchdog + `wakeTabRenderer` on alarm/delayed ticks), initial post-load scan trigger, and background port reconnect resilience.
- **Missing Bottom-Right Recommended Chip & Per-Turn Tool-Limit Auto-Continue (`stepMissingChipContinue`, `defaults.js`, `content.js`)**:
  - Added `autoTypeContinueWhenNoChip` (enabled by default), `missingChipContinueDelayMs` (default 4s grace wait for late-rendering chips), `missingChipContinuePrompt` (default `"继续"`), and multilingual per-turn tool-call limit recognition (`isTurnToolLimitContinuePrompt`, e.g. `"本轮工具调用次数已达上限，请直接回复 「继续」"`, `"本輪工具調用次數已達上限，請直接回覆「繼續」"`, `'Tool call limit reached for this turn, please reply "Continue"'`, `'このターンのツール呼び出し回数の上限に達しました。「続行」と返信してください'`).
  - When Gemini finishes a multi-step turn asking to continue/proceed, hits output truncation, or hits a per-turn tool-call limit without rendering the bottom-right recommended chip, the engine isolates it from hard account quota limits, verifies no unsent user draft, excludes polite closing remarks (`POLITE_CLOSING_EXCLUSION_CUES`), enforces all 6 circuit-breaker layers and Model Lock, and automatically types and sends `"继续"` (with `MAIN`-world background escalation).
- **Default-On Preset Model Lock, Auto-Record User Selection & Anti-Garbled DOM Hardening (`defaults.js`, `content.js`, `hud.js`, `popup.html`, `popup.js`)**:
  - Enabled `modelLockEnabled` by default (`true`, `SETTINGS_VERSION = 8`), replaced fragile DOM model scraping ("Detect Models" / "Use Current" auto-fetch buttons) with curated built-in presets (`Pro`, `Thinking`, `Fast`, `3 Pro`, `2.5 Pro`, `2.5 Flash`) plus optional manual entry in Popup, and added `extractUserSelectedModelFromEvent` + `recordUserSelectedModel()` so any trusted model pick you make in Gemini's native menu is automatically recorded and enforced whenever Gemini switches away to another model.
  - Added `stripIconGlyphsAndLigatures` and `isGarbledModelText` to strip Private Use Area icon glyphs (`\uE000-\uF8FF`), `\uFFFD`, and Material Icon ligatures (`keyboard_arrow_down`, `expand_more`, `check_circle`, etc.), expanded `<svg>` chevron & exact-preset trigger detection, doubled background open/verify timeouts (`3.6s`), decayed stale reverts across turns/windows, and added immediate `250ms` post-switch follow-up scans.
- **Simplified Settings UI & One-Click "Detailed Settings" Top-Right Popup (`hud.js`, `hud.css`, `popup.html`, `popup.js`, `popup.css`, `background.js`)**:
  - Streamlined the Floating HUD into clean core rows (Master, Auto Allow, Auto Continue, Background Run, Preset Model Lock, opt-in Auto-Branch) with inline `"立即续接"` inside the live wait bar and a prominent **`⚙ 详细设置` (Detailed Settings)** button.
  - Clicking **`⚙ 详细设置`** sends `GMAH_OPEN_POPUP` directly via `chrome.runtime.sendMessage` to invoke `chrome.action.openPopup()` natively in the top-right toolbar (falling back to a reusable standalone popup window positioned at the top-right of the source Gemini window and synced to `&tabId=<id>` even when reopened from another tab).
  - Simplified Popup layout with a balanced 2×4 per-chat grid and a collapsible **`⚙ 高级与安全设置` (Advanced & Safety Settings)** drawer.
- **Smart All-Type Transient Error Auto-Recovery & Optional `>10` Auto-Branch (`stepErrorRecovery`, `defaults.js`, `content.js`, `hud.js`, `popup.html`, `popup.js`)**:
  - Separated **hard quota / rate-limit errors** (`quotaErrorKeywords` — immediately trips `quota_error` breaker) from **recoverable transient UI / server / network / MCP errors** (`transientErrorKeywords` + right-side standalone error + reload `↻` icon button, snackbar/toast errors, short error turns, and MCP tool error cards), with `SETTINGS_VERSION = 7` automatic migration stripping moved transient phrases from legacy persisted `quotaErrorKeywords`.
  - Auto-detects all transient errors, clicks the adjacent **Retry / Reload (`↻`)** button (with `MAIN`-world background escalation) or dismisses stale error banners and auto-continues, and resets the error counter cleanly once normal output resumes (while ignoring `Error` mentions inside `<code>`/`<pre>` and normal short replies).
  - Added opt-in **Auto-Branch on Repeated Errors (`autoBranchOnRepeatedError`, default OFF)** toggle button in both the Floating HUD (`报错新分支`) and Popup: when explicitly enabled and consecutive failed error retries strictly exceed the threshold (**`> 10`**, configurable `3–50`), automatically forks a fresh branch from that exact point via native Gemini Branch button or `Edit -> Update` on the last `<user-query>` (capped by `maxErrorBranchesPerTask: 2` for safety).
- **Cancel-Generation Confirmation Dialog Auto-Confirm during Stall Recovery (Fixes #1, `content.js`, `defaults.js`)**:
  - Added `findCancelGenerationDialog` and updated `stepStallRecovery` (`stopping` phase) + `forceStallRecovery` to recognize Gemini's cancel confirmation modal (`要取消生成回答吗？` / `要取消產生回答嗎？` / `Cancel generating response?` / `回答の生成をキャンセルしますか？`, across `[role="dialog"]`, `[role="alertdialog"]`, `<dialog open>`, `mat-dialog-container`, `mat-bottom-sheet-container`, and `.cdk-overlay-pane`) even when Gemini hides the Stop button before the modal closes.
  - Waits for the confirm button (`是，取消` / `是，取消生成` / `Yes, cancel` / `はい、キャンセル`, never clicking `不要` / `No` / `Keep generating`) to become enabled, clicks it (with `MAIN`-world retry escalation), extends timeout budget cleanly for slow-appearing dialogs while strictly aborting permanently stuck dialogs, and waits until the dialog closes and generation stops before typing/sending the recovery prompt.
- **Verification & Release Packages**:
  - Added `tests/test_v23_bg_missing_chip_and_presets.js` and real headless Chrome visual verification (**155/155 passing tests** across 9 suites) and rebuilt all `v3.0.0` store and manual-install packages.

---

## [2.2.1] - 2026-12-08

### 🛡️ MV3 Background Resilience & Stalled-Spinner Safety Cap (`background.js`, `content.js`, `manifest.json`, `defaults.js`, `popup.html`)
- **MV3 Scheduled-Tick Session Persistence (`persistScheduledTicks`, `restorePersistedScheduledTicks`)**:
  - Persists pending per-tab delayed wake ticks into `chrome.storage.session` (`gmah_scheduled_ticks`) and restores them automatically on Service Worker cold start (`init`, `onStartup`, `onInstalled`).
  - Immediately pings recently-overdue tabs, reschedules still-pending future ticks, and prunes stale (>5 min) entries so background continuation survives Chrome MV3 worker suspension cleanly.
- **45-Second Safety Cap for Stalled Background Connecting / Thinking Indicators (`content.js`)**:
  - Preserves grace-period protection for active MCP connecting / tool / thinking indicators in background/unfocused tabs while capping frozen no-Stop-button states at 45 seconds when response output has stopped changing, preventing indefinite stalls.
- **Verification & Release Packages**:
  - Added automated unit coverage for session-backed tick persistence/restoration and the 45s stalled-indicator cap (**131/131 passing tests** across 8 suites) and rebuilt `v2.2.1` store and manual-install packages.

---

## [2.2] - 2026-11-24

### 🎯 Default Model Lock & Auto-Switch Guard (`defaults.js`, `content.js`, `background.js`, `hud.js`, `hud.css`, `popup.html`, `popup.js`, `popup.css`)
- **Automatic Default Model Enforcement (`modelLockEnabled`, `preferredModel`)**:
  - Users can configure a default working model (via presets, free-text input, or one-click **"Use Current" / "Detect Models"** in both the Floating HUD and Extension Popup) and lock it globally or independently per conversation (`CHAT_OVERRIDE_KEYS`).
  - Whenever Gemini is idle (including brand-new `/app` chats, before clicking **Continue**, and before **Stall Auto-Recovery** sends its reconnect prompt), the engine verifies the active model and automatically switches back if it drifted or was reset, without interrupting active streaming or MCP tool execution.
- **Smart Cross-Language Matching & Adversarial Guard (`scoreModelMatch`, `isModelNameMatch`)**:
  - Supports cross-language canonical aliases (`Fast` / `快速` / `高速`, `Thinking` / `思考` / `思考模式` / `思考モード` / `深度思考`), brand-prefix normalization (`2.5 Pro` ↔ `Gemini 2.5 Pro`), and `.0` version normalization (`3.0 Pro` ↔ `3 Pro`).
  - Strictly blocks upsell/promotional items (`Upgrade to Google AI Pro`, `升级`, etc.), cross-tier collisions (e.g., target `Pro` will never match `Thinking with 3 Pro`), and decoy buttons inside `<model-response>`, `<nav>`, or `<code>`.
- **Hard Error Stop & Anti-Flap Protection (`model_unavailable`)**:
  - Cleanly dismisses open menus and stops all automation (Allow, Continue, and Stall Auto-Recovery) when the preferred model is disabled/quota-locked, missing from the picker, rejected by a rate-limit snackbar, lacks a usable switcher, or keeps being reverted by Gemini beyond `maxModelSwitchRetries` (configurable 1–10, default 3).
  - Displays a red status indicator in HUD/Popup, sets a red `ERR` toolbar badge, and sends a localized OS desktop notification in `background.js` (clicking the alert restores and focuses the affected Gemini tab).
- **Multi-Size, Zoom & Background/Minimized Hardening**:
  - Detects model switchers across desktop `<header>` bars, bottom prompt composers, nested ShadowRoots, duplicate responsive triggers (prioritizing strictly visible active triggers), narrow/mobile icon-only triggers + `mat-bottom-sheet-container`, and Angular Material nested menu wrappers while ignoring hidden check/lock icons.
  - Prevents background double-toggling of opened model menus in both `content.js` and `background.js` (`mainWorldClickByToken`), scrolls menu options into view on short screens, and adds responsive HUD clamping (`max-width`, `max-height`, scrollable `.gmah-body`, compact `@media` rules, and `visualViewport` resize tracking).
- **Documentation & Verification**:
  - Repaired `README.md` and `README.zh-CN.md` changelog history (restoring `v1.0.1` and aligning `v2.0` + `v2.2` entries) and expanded automated verification to **129/129 passing tests** across 8 suites (`tests/test_model_lock.js`).

---

## [2.0] - 2026-11-24

### 🚀 Background, Minimized & Screen-Off / Sleep Continuity Overhaul (`content.js`, `manifest.json`, `defaults.js`, `popup.html`)
- **Version 2.0 Bump**:
  - Updated `manifest.json` `"version"` to `"2.0"` and aligned HUD/Popup release badges and localized labels to `2.0` / `v2.0`.
- **Enhanced Background, Minimized & Screen-Off / Sleep Detection (`isBackgroundOrUnfocused`)**:
  - Expanded visibility and window-state checks to cover minimized or occluded windows (`minimized`, `isMinimized`, `windowState === 'minimized'`, zero dimensions, off-screen coordinates, and `!doc.hasFocus()`).
- **Immediate `MAIN`-World Click Escalation in Background / Minimized / Unfocused States**:
  - Triggered `MAIN`-world click escalation (`triggerMainWorldClick`) on initial clicks for both `Always allow` and `Continue` chips when the tab is hidden, minimized, or unfocused in addition to retry and stall-recovery send flows.
- **Post-Sleep / Screen-Off / Visibility Wakeup Recovery**:
  - Re-acquires the shared background keepalive Web Lock (`syncBackgroundKeepaliveLock`), rotates/reconnects the Service Worker port (`forceReconnectBackgroundPort`), and sends a `GMAH_TAB_KEEPALIVE` wakeup when returning from hidden, screen-off, or sleep states.
- **Test Suite & Package Alignment**:
  - Updated version and background/sleep wakeup tests (`116/116` passing) and rebuilt `v2.0` store and manual-install packages alongside updated store listing and permission files.

---

## [1.0.1] - 2026-11-24

### 🎨 Notion-Style UI Complete Refactor (`hud.css`, `popup.css`, `popup.html`, `hud.js`)
- **Paper Light & Charcoal Dark Neutral Palette**:
  - Rebuilt both Floating HUD and Popup stylesheets around Notion's signature flat aesthetic: warm paper light (`#FFFFFF / #F7F6F3`, `#37352F` ink) and calm charcoal dark (`#191919 / #1F1F1F / #262626`, `#E6E6E4` text), 1px hairline borders, subtle hover fills, restrained radii, and low-saturation semantic tones (`#0F7B6C` green, `#2383E2` blue, `#D9730D` amber, `#EB5757` red) with zero neon glows.
- **Refined Component Layout & Zero-`innerHTML` Compliance**:
  - Restructured Popup's per-chat header into a clean two-row layout preventing text wrapping at `382px` width; added active-state highlights (`.gmah-action-active`) for HUD Logs/Inspect drawers plus inline **Clear Logs** and **Refresh Inspect** toolbars while preserving strict Trusted Types CSP compatibility.
- **Automated Visual Verification**:
  - Added `assets/render_notion_preview.py` to capture real-DOM 2x headless Chrome previews (`assets/notion-ui-preview.png` and individual light/dark Popup & HUD captures).

### 🎛️ Per-Chat Independent Controls & Isolated Emergency Stop (`defaults.js`, `content.js`, `hud.js`, `popup.html`, `popup.js`)
- **Per-Conversation Override Persistence (`gmah_chat_overrides_v1`)**:
  - Added URL-based conversation key extraction (`extractConversationKey`) supporting `/app/<id>`, `/u/<n>/app/<id>`, `/gem/<gemId>/<chatId>`, and `/app` landing (with automatic override migration to `/app/<newId>` upon creating a new chat).
  - Each conversation can independently enable or disable 6 core controls (`enabled`, `autoAllow`, `autoContinue`, `backgroundMode`, `stallAlertEnabled`, `stallAutoRecoverEnabled`) without altering global defaults or other open tabs.
- **Isolated Single-Chat Emergency Stop**:
  - Triggering **Emergency Stop** in HUD or Popup now stops **only the current conversation** and persists its stopped state across SPA navigation (auto-restoring when returning to that chat while other conversations keep running normally).
  - Popup now features a dedicated top **「当前对话独立控制 / This Conversation」** card (6 independent toggles, override indicator, **Stop/Resume this chat**, and **Reset to global**) alongside a separate **「停止全部对话 / Stop All Chats」** broadcast button.
- **HUD Scope Switcher**:
  - Added a Notion-style segmented **「本对话 / 全局默认」** switcher, conversation ID pill, per-row blue custom override indicators, and one-click **「恢复全局」** reset right inside the floating HUD.

### ⚡ Background & Minimized Window Clicking Hardening (`background.js`, `content.js`)
- **MAIN-World Click Escalation (`mainWorldClickByToken`, `GMAH_MAIN_WORLD_CLICK`)**:
  - Added self-contained `MAIN`-world click execution piercing ShadowRoots and Angular Material chips (`<mat-chip>`, `<suggestion-chip>`, MWC) when isolated-world clicks are throttled or ignored in hidden/minimized tabs—now covering Allow retries, Continue retries, and Stall-Recovery Stop/Send buttons.
- **Per-Chat Background Heartbeat & Discard Isolation**:
  - `background.js` now loads and listens to `gmah_chat_overrides_v1` with precise per-tab evaluation (`isTabBackgroundActive`), keeping Service Worker heartbeats and `autoDiscardable: false` active for chats that individually enable background mode even if global background mode is off, without leaking to other tabs or emergency-stopped chats.
- **Minimized Window Follow-Up Wakeup**:
  - When Chrome loses focus or minimizes (`windowId === -1`), `handleWindowFocusChanged` schedules an extra `1200ms` follow-up wake tick (`window_minimized_followup`) for background-active tabs to prevent compositor-throttled misses.

### 🛡️ Deep Boundary Stress, Concurrency & Defensive Hardening
- **DOM / ShadowRoot Cycle Defense (`content.js`)**:
  - Guarded `collectSearchRoots` with `depth < 32` and `visited = new Set()` to completely prevent `RangeError: Maximum call stack size exceeded` in adversarial or cyclic Shadow DOM structures.
- **Throwing DOM API Isolation (`content.js` / `hud.js`)**:
  - Wrapped `querySelectorAll` in `queryAllFromRoots`, and all `getBoundingClientRect()` / `getComputedStyle()` calls across content engine and HUD in `try ... catch` blocks with safe bounding fallbacks.
- **Ancestor Traversal Depth Bounds (`content.js`)**:
  - Hardened all 13 ancestor/parent traversal loops (`isIgnoredAncestor`, `hasAncestorRoleOrTag`, `isElementVisible`, `collectClickableElements`, `containsDeep`, `isInsideHudOrNonComposer`, `findClosestButtonAncestor`, `isInsideRichTextareaOrInputArea`, `hasClickedSiblingButton`, `hasSiblingApprovalContext`, `isNoisyMutationTarget`, `isFollowUpChipElement`, `hasNegativeSiblingInGroup`) with strict `depth < 64` guards, `visited = new Set()`, and exception handling.
- **Timing & Backward NTP Clock-Skew Defense (`content.js`)**:
  - Implemented `safeNow()` and `sanitizeTimestamps(now)` to clamp past event timestamps on backward clock jumps (NTP synchronization or DST rollbacks), ensuring cooldowns, settle delays, and stall monitors never freeze (clamped `retryInMs <= 30000ms`).
- **ReDoS & Oversized Keyword Guards (`defaults.js`)**:
  - Added 256-character length guards before dynamic regular expression creation in `containsKeyword` and skipped oversized keywords in `matchButtonLabel`, wrapping all regex compilation in `try ... catch` with `.includes()` fallback to eliminate `SyntaxError: Regular expression too large` and ReDoS lockups.
- **Prototype Pollution Isolation (`defaults.js`)**:
  - Explicitly filtered `__proto__`, `constructor`, and `prototype` keys in `sanitizeKeywordArray`.
- **Multi-Tab Stall Notification Isolation (`content.js`)**:
  - Removed `GMAH_CLEAR_ALL_STALL_NOTIFICATIONS` from `onStallResolved()` so resolving a stall in one tab sends only tab-specific `GMAH_STALL_CLEAR`, preserving active stall alerts and desktop notifications in other concurrent tabs.
- **Tab Navigation Cleanup (`background.js`)**:
  - In `handleTabUpdated`, detect when a monitored tab navigates away from Gemini to an external URL and cleanly unregister its port, badge, scheduled ticks, and stall alerts via `handleTabRemoved(tabId)`.
- **Breaker Badge Persistence & Restoration (`background.js`)**:
  - Persisted `breakerBadgeMap` in `chrome.storage.session` to restore active breaker badges across Service Worker restarts while preventing stall clear operations from clobbering active breaker badges.
- **Port Rotation Race Hardening (`content.js`)**:
  - Tagged rotating ports with `port.__gmahRotating = true` prior to disconnect, preventing asynchronous `onDisconnect` events from triggering redundant duplicate reconnects.
- **Web Locks Atomic Stats Write (`content.js`)**:
  - Wrapped statistics read-modify-write (`flushPendingStatsDelta`) in Web Locks API (`navigator.locks.request('gmah_stats_write_lock', ...)`) with graceful fallback, preventing undercounts from concurrent multi-tab writes.
- **Memory Bounding & Early-Return Pruning (`content.js`)**:
  - Enforced a strict 500-entry FIFO maximum capacity on `clickedElements` and `clickAttempts` (`boundTrackingSets`), and pruned unmounted/disconnected DOM nodes unconditionally at the start of `scanOnce()` before any disabled/early return.
- **HUD Event Listener Deduplication & Mid-Drag State Commit (`hud.js`)**:
  - Guarded window event listener attachment (`resize`, `blur`, `pagehide`, `beforeunload`) to attach exactly once per HUD lifecycle, eliminating listener leaks on rapid re-mounts (<= 12 listeners across 10 mounts), and safely committed position via `savePosition` if blur or pagehide interrupts a drag mid-flight.

### 🛠️ Background, Occlusion & Minimized Window Deep Optimization
- **Non-Fullscreen & Occluded Window Auto-Continue Fix (`content.js`)**:
  - Relaxed hidden layout checks (`relaxHiddenLayout`) whenever `isBackgroundOrUnfocused(doc)` is active (`doc.hidden || !doc.hasFocus()`), solving the Chromium compositor bug where paused CSS fade-in animations left buttons at `opacity: 0` and blocked clicking.
- **Windows Real Minimization Detection Fix (`content.js`)**:
  - Removed flawed assumption that minimized windows in Windows Chrome have `innerWidth === 0`; now properly detects Windows taskbar minimization (`screenX <= -32000`, `windowState === 'minimized'`, etc.).
- **Lingering Generation Spinner Deadlock Release (`content.js`)**:
  - Extended the 2.2-second frozen spinner bypass in `detectGenerating` to all unfocused and background states while adding explicit safeguards (`hasActiveToolOrThinking` and `connectingText`) so active MCP tool calls and deep thinking phases are never cut short.
- **Deep Button Piercing (`resolveClickTarget`)**:
  - Enhanced click resolution to directly pierce `<mat-chip>`, `<mat-chip-option>`, `<suggestion-chip>` and nested Shadow DOM inner buttons on background attempts.
- **Expanded Keyword Coverage (`defaults.js`)**:
  - Added traditional Chinese, Cantonese, and English continue keywords (`接續`, `接着写`, `接着说`, `keep writing`, `continue answering`, etc.).
- **Cold-Start Storage Safeguard (`content.js`)**:
  - Added a 1.5s fallback timer ensuring `settingsReady` activates with defaults even if `chrome.storage.local.get` is delayed by background tab throttling on cold start.
- **All 115 Automated Tests Passing**:
  - Verified across 7 comprehensive test suites in `tests/run_all.js` (81 regression + 27 deep boundary stress/fuzz + 7 per-chat override, isolated emergency stop, MAIN-world click & Notion UI tests).

---

## [1.0.0] - 2026-11-23

### 🎉 Official Stable Release (v1.0.0)

#### ✨ New Features
- **Stall Auto-Stop & Custom Reconnect Prompt (`defaults.js` / `content.js` / `popup.html` / `popup.js` / `hud.js`)**:
  - Automatically detects when Gemini or an MCP tool (such as Desktop Commander) has been stuck connecting/waiting for the configured threshold (default **5 minutes**, adjustable 1–60 minutes), cancels the stuck turn, and sends a customizable reconnect message (default: **`继续，刚才mcp连接断开了`**, editable up to 200 characters in Popup).
  - Includes draft protection (never overwrites user-typed unsent text), quota/error circuit-breaker check, and per-task max auto-recovery cap (default 3, auto-resets upon new response progress).
- **Live Connection / Wait Elapsed Timer (`content.js` / `hud.js` / `popup.js`)**:
  - Displays live wait duration and connecting status label right in the floating HUD (e.g., `⏳ 正在连接 Desktop Commander · 已等 2分15秒 / 5分钟`) and Popup live status, turning amber as it approaches the threshold.
  - Strips volatile connecting status text from response progress fingerprints so animated timers/ellipsis inside `<model-response>` never falsely reset the stall clock.
- **One-Click Immediate "Resume Now" Button (`hud.js` / `popup.html` / `content.js`)**:
  - Added an immediate **「立即续接 / Resume Now」** button right next to the HUD stall auto-recovery toggle (and in Popup) to force stop + send the reconnect message immediately without waiting for the timeout.
- **Human-Like Anti-Throttling Pacing (`humanPacingEnabled`, default ON)**:
  - Applies randomized natural delays after stopping (2.0–3.4s auto / 1.5–2.4s manual), character-by-character / chunked typing (140–280ms per step), pre-send review pauses (1.1–2.2s auto / 0.9–1.7s manual), natural hover + safe off-center click coordinates, and a 60-second rolling anti-burst governor to prevent rapid-action rate-limiting.
- **Settings Migration v4 → v5 & Smooth Live Editing**:
  - Automatically upgrades the legacy `'继续'` default to `'继续，刚才mcp连接断开了'` while preserving user-customized prompts; prevents Popup debounced auto-save from overwriting an actively focused text input mid-keystroke.
- **Circuit Breaker Desktop Alerts & Badge Wiring (`content.js` / `background.js`)**:
  - Wired `GMAH_BREAKER_ALERT` / `GMAH_BREAKER_CLEAR` across runtime messages and long-lived Port handshakes (`GMAH_TAB_HELLO`), displaying an amber `!!` badge + localized OS notification for non-emergency breaker trips (and a silent red `!` badge for manual Emergency Stop), restoring/focusing the corresponding Gemini tab on notification click, and cleaning up cleanly on tab close or breaker reset.
- **Quality Assurance & Tests**:
  - Expanded automated test suite to **76 passing tests** across 5 suites covering end-to-end circuit breaker alert wiring, stall auto-recovery, custom reconnect prompt chunk typing, Web Lock anti-freeze hardening, and 30-minute background marathon resilience.

---

## [0.3.0] - 2026-11-22

### 🚀 Ultimate Background Persistence, Smart Click Retries & UI Stability Overhaul (v0.3 Beta)

#### 🔥 Background & Minimized Tab Reliability Fixes
- **MV3 Service Worker Never-Sleep Keepalive & 4-Min Seamless Port Rotation (`background.js` / `content.js`)**:
  - Added periodic lightweight `chrome.runtime.getPlatformInfo` keepalive calls (~19.5s) while Gemini tabs are active so Chrome MV3 never terminates the Service Worker after 30 seconds of idle time.
  - Added proactive 4-minute Port rotation (`GMAH_ROTATE_PORT`) before Chrome's 5-minute hard disconnect limit, plus `GMAH_TAB_KEEPALIVE` wakeup before reconnecting on unexpected drops.
  - Added `chrome.tabs.onActivated`, `chrome.windows.onFocusChanged`, `window.blur`, and `window.focus` listeners to wake and scan Gemini tabs the instant you switch tabs or Alt+Tab to another application.
- **Unthrottled Service Worker Delayed Tick Scheduling (`GMAH_SCHEDULE_TICK`)**:
  - Solved the background `settling` / `cooldown` deadlock: whenever a hidden or unfocused tab waits for output settle (`1.8s`) or cooldown (`4s`), it delegates an unthrottled delayed callback to the Service Worker so Chrome's 1-minute background timer throttling can never freeze Auto-Continue.
- **Shadow DOM Recursive MutationObserver & Noise Filtering**:
  - Automatically attaches `MutationObserver` into open `ShadowRoot` trees (including dynamically mounted Material Web Components), while ignoring `.mat-ripple` and `role="tooltip"` UI noise so idle settle timers aren't endlessly reset.
- **Minimized-Window False `isGenerating` Lock Fix**:
  - Strengthened visibility checks for loading spinners and Stop buttons (`opacity: 0`, `0px` dimensions, `scale(0)`, `.ng-hide`) so hidden/collapsed spinners in minimized windows (`0×0` viewport) never permanently block Auto-Continue.
- **Safe Background Click Retry with MWC Shadow Piercing**:
  - If a permission Allow or Continue button fails to dismiss while the tab is hidden/unfocused, the engine safely retries once after 2.5s / 3.5s (max 2 attempts) with center coordinates, safe `focus({ preventScroll: true })`, and `@material/web` ShadowRoot inner `<button>` piercing — without double-counting stats or falsely tripping `stagnant_output`.
- **Smart Non-Duplicate Tab Probing**:
  - Probes tabs with `GMAH_GET_STATE` before dynamic script injection so existing Gemini tabs never receive duplicate `hud.css` / script injections.

#### 🐛 Everyday UX & Logic Bug Fixes
- **Fixed HUD Snapping to `(0, 0)` on Windows Minimize**: `hud.js` now ignores minimized `0×0` resize events, preserving your exact HUD coordinates when restoring the browser window.
- **Fixed HUD Off-Screen Clipping on Expand / Panel Open**: Expanding a minimized HUD or opening the Logs / Inspect panel automatically re-clamps the HUD inside the viewport.
- **Eliminated Duplicate Drag Events & Unnecessary DOM Re-renders**: Deduplicated bubbling `pointer*`/`mouse*` events, extended post-drag click lock to 250ms, guarded async position restoration during active drags, and added render-signature diffing to eliminate redundant 900ms HUD repaints.
- **Fixed New Chat `/app` → `/app/<chatId>` Suppression**: Creating a brand-new conversation from `/app` no longer falsely suppresses the first Continue button, while switching between historical chats still protects against stale chips.
- **Fixed Split Inline `<span>` Labels, Zero-Width Chars, Cookie Guard & Live 4-Language Status**: Strips zero-width characters while inserting spaces between split ASCII spans (e.g. `<span>Always\u200B</span><span>allow</span>` → `"Always allow"`), protects both `alwaysAllow` and `singleAllow` against cookie/notification/camera/mic/location prompts across all 4 languages, lets explicit `"Continue generating"` buttons override completion cues across all supported locales, and localizes all live engine status and breaker messages (with 100% i18n key & placeholder parity across `zh-CN`/`zh-TW`/`en`/`ja`).
- **Popup Auto-Save & Race-Free Breaker Reconciliation**: Numeric inputs and custom keywords now auto-save on change/input and immediately push `GMAH_APPLY_SETTINGS` to open Gemini tabs so raising limits clears tripped breakers instantaneously; multi-tab stats use serialized delta-merged storage writes.

#### 🧪 Quality Assurance & Tests
- Expanded automated test suite to **64 tests** across 5 suites including a **30-minute background marathon VM sandbox** (7+ Port rotations, SW crash recovery, frozen background timers), recycled DOM node verification, 3-level Shadow DOM + 500-mutation noise storm, 20+ adversarial false-positive matrix, 4-language i18n parity audit, and multi-tab concurrent stats merge (**64/64 passing**).

---

## [0.2.0] - 2026-11-22

### ✨ Multi-Language, Light/Dark Mode, Drag & Multi-Window Guard Fixes (v0.2 Beta)

#### 🐛 Critical Bug Fixes
- **Fixed Floating HUD Hover-Sticking Drag Bug**:
  - Added strict left-button press gating (`isPointerDown`) so hovering or moving the mouse over `.gmah-header` never drags or sticks the HUD to the cursor.
  - Deferred `setPointerCapture` until after the 4px drag threshold is exceeded and excluded header buttons (`−`/`+`, theme toggle, language switch) from drag initiation so clicking to expand/collapse works reliably on the first click.
  - Deduplicated `pointer*` and `mouse*` listeners, added `buttons === 0` off-window auto-release (preserving final dragged coordinates), `blur` cleanup, `resize` viewport re-clamping, and a **Reset HUD Position** button in the popup.
- **Fixed Unintended Auto-Clicks on Non-Chat Pages & Secondary Browser Windows**:
  - Added `isNonChatGeminiUrl` route guard to pause automation on non-chat Gemini pages (`/gems`, `/extensions`, `/saved-info`, `/settings`, `/updates`, `/faq`, `/pricing`, `/about`, etc.).
  - Required at least one assistant response turn (`turns.length > 0`) before auto-clicking any continue/affirmative button, and removed overly broad localized "Start" triggers from built-in defaults (with automatic `v2 -> v3` storage migration).
  - Required sibling approval context for standalone generic single-allow words (`Allow`, `Accept`, and localized equivalents) and required follow-up chip or latest-turn containment for generic affirmative replies (`Yes`, `Confirm`, and localized equivalents).
  - Added `hasFocus()` check in Foreground-Only mode and `ignoreStaleInitialContinue` startup/navigation snapshot so restoring or switching to historical chats in a 2nd browser window never auto-clicks pre-existing stale chips.

#### 🆕 New Features
- **4-Language Interface & Keyword Support (`zh-CN`, `zh-TW`, `en`, `ja`)**:
  - Full live i18n across HUD, Popup, and OS desktop notifications, plus built-in Japanese and Cantonese/Traditional Chinese MCP approval and continue keywords.
  - Switch language seamlessly from either the HUD header pill or the Popup settings bar.
- **Dark & Light Mode**:
  - Toggle between Dark Night and Light Daylight themes directly from the HUD (`☀` / `☾`) or Popup (`🌙` / `☀️`), synced in real time across tabs.
- **Redesigned 2x Retina Promotional & Store Assets**:
  - Rebuilt all README banners, feature walkthroughs, and Chrome Web Store screenshots/tiles at 2x DPI with clean non-overlapping Dark + Light showcases.

#### 🧪 Quality Assurance & Tests
- Expanded automated test suite to 49 unit and integration tests covering HUD hover-drag safety, off-window release, non-chat/0-turn/restored-tab guards, and 4-language/theme rendering (49/49 passing).

---

## [0.1.0] - 2026-11-21

### 🚀 Public Beta Initial Release (v0.1 Beta Preview)

The first public beta release of **KenEasy Gemini MCP Auto Helper**, an intelligent automation and workflow acceleration extension tailored specifically for Google Gemini (`gemini.google.com`).

#### ✨ Core Automation Features
- **Smart MCP Tool Permission Approval**:
  - Automatically identifies and clicks "Always allow" authorization dialogs (and localized equivalents) on `gemini.google.com`.
  - Pierces through Material Web Components Shadow DOM, `<slot>` projected labels, and `role="menu"` dropdown items.
  - Safe fallback: Optionally falls back to clicking "Allow once" when no permanent option exists.
  - Strict context protection: Prevents clicking destructive buttons (Deny, Delete, Cancel, Block, Sign out).
- **Auto-Continue & Yes Action Chips**:
  - Automatically clicks confirmation follow-up chips (such as `↪ Yes`) and bottom "Continue" buttons.
  - Filters out surveys, long prompts, rating dialogs, and navigation history.
- **Background & Minimized Tab Operation**:
  - Sustains background execution through Port keep-alive heartbeats and `chrome.tabs.onUpdated` discard protection.

#### 🆕 New in v0.1
- **Freely Draggable Floating HUD**:
  - Header drag handle supporting smooth pointer tracking across the browser viewport.
  - Viewport boundary clamping guarantees the HUD never drifts off-screen.
  - 4px movement deadzone distinguishes clicks from drags, preventing accidental displacement when clicking the minimize button or pills.
  - Coordinate persistence: Automatically saves position in `localStorage` (`gmah_hud_position`) and restores upon reload.
- **Desktop Stall Alerts & One-Click Toggle**:
  - Triggers native desktop notifications and flags a red `!` toolbar icon badge if tool execution hangs or model output stalls longer than the configured threshold (default 5 minutes).
  - 1-Click interactive toggle pill (`Desktop Alert: [On / Off]`) directly inside the on-page HUD.
  - Prominent toggle switch and "Test Notification" button in the popup panel.
  - Immediately purges and clears pending desktop notifications upon deactivation.

#### 🛡️ Circuit Breaker Subsystem (6-Layer Anti-Loop Protection)
- **Layer 1 (Error Cutoff)**: Immediate halt on quota exhaustion, rate limit, or server error keywords.
- **Layer 2 (Per-Task Limit)**: Caps consecutive continue clicks per task (default 10); resets automatically on new user prompts.
- **Layer 3 (Output Settle Guard)**: Enforces streaming idle settle delay (1.8s) followed by click cooldown (4s).
- **Layer 4 (Daily Continue Limit)**: Optional daily continue cap (default 0 = unlimited); resets automatically at midnight.
- **Layer 5 (Completion Semantics)**: Skips continue when task completion cues are detected without truncation.
- **Layer 6 (Stagnant Output Breaker)**: Hash-based repetition detection halts bot loops if DOM content does not advance.

#### 🧪 Quality Assurance & Tests
- Comprehensive automated regression suite: 45 unit and integration tests under `tests/` covering manifest, assets, keyword parsing, breaker boundaries, draggable HUD, and background notification lifecycles (45/45 passing).
