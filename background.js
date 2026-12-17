(function (root) {
  'use strict';

  if (!root.GMAH_DEFAULTS && typeof importScripts === 'function') {
    try {
      importScripts('defaults.js');
    } catch (_) {}
  }

  const D =
    root.GMAH_DEFAULTS ||
    (typeof require === 'function' ? require('./defaults.js') : null);

  const GEMINI_URL_PATTERN = 'https://gemini.google.com/*';
  const ALARM_NAME = 'gmah_bg_keepalive';
  const STORAGE_KEY = 'gmah_settings_v1';
  const CHAT_OVERRIDES_KEY = (D && D.CHAT_OVERRIDES_KEY) || 'gmah_chat_overrides_v1';
  const HEARTBEAT_INTERVAL_MS = 1500;
  const KEEPALIVE_EVERY_N_TICKS = 8; // ~12s: reliably resets Chrome MV3 30s SW idle timer
  const RESYNC_EVERY_N_TICKS = 6; // ~9s: rediscovers & wakes any unattached background Gemini tabs
  const PORT_ROTATE_MS = 4 * 60 * 1000; // Rotate long-lived MV3 port before Chrome's 5-min hard disconnect
  const PONG_TIMEOUT_MS = 5 * 1000; // Fast 5s zombie-port watchdog so background tabs never stall
  const PONG_RECOVERY_COOLDOWN_MS = 3500;
  const MIN_SCHEDULED_TICK_MS = 150;
  const MAX_SCHEDULED_TICK_MS = 30000;

  function isGeminiUrl(url) {
    return typeof url === 'string' && /^https:\/\/gemini\.google\.com(\/|$|\?)/i.test(url);
  }

  /**
   * Self-contained MAIN-world click executor for background / minimized tabs.
   * Pierces open ShadowRoots and Angular Material chips, wakes page Zone.js handlers,
   * and executes a complete Pointer + Mouse + click() sequence inside the page's MAIN world.
   */
  function mainWorldClickByToken(token, attempt, kind, guardOpts) {
    try {
      if (typeof token !== 'string' || !token) return { clicked: false, reason: 'invalid_token' };
      const gOpts = guardOpts && typeof guardOpts === 'object' ? guardOpts : null;
      const isExplicitManual = Boolean(gOpts && gOpts.manual === true);
      const docEl = document && document.documentElement;
      const hasFlag = (attr) => Boolean(docEl && typeof docEl.getAttribute === 'function' && docEl.getAttribute(attr) === '1');
      if (!isExplicitManual && hasFlag('data-gmah-disabled')) {
        return { clicked: false, reason: 'extension_disabled' };
      }
      const isBypassContinueGuard = Boolean(
        gOpts && (gOpts.manual === true || gOpts.handoff === true)
      );
      if (kind === 'allow' && !isExplicitManual && hasFlag('data-gmah-allow-disabled')) {
        return { clicked: false, reason: 'allow_disabled' };
      }
      if (
        (kind === 'continue' || kind === 'send') &&
        !isBypassContinueGuard &&
        hasFlag('data-gmah-continue-disabled')
      ) {
        return { clicked: false, reason: 'continue_disabled' };
      }
      if (
        (kind === 'model_trigger' ||
          kind === 'model_option' ||
          kind === 'thinking_level' ||
          kind === 'thinking_submenu_trigger') &&
        !isExplicitManual &&
        hasFlag('data-gmah-model-lock-disabled')
      ) {
        return { clicked: false, reason: 'model_lock_disabled' };
      }
      const prevQueryCount =
        gOpts && typeof gOpts.prevQueryCount === 'number' && gOpts.prevQueryCount >= 0
          ? gOpts.prevQueryCount
          : -1;
      const selector = `[data-gmah-click-target="${token.replace(/["\\]/g, '')}"]`;
      const visited = new Set();
      const findInRoot = (rootNode, depth) => {
        if (!rootNode || depth > 32 || visited.has(rootNode)) return null;
        visited.add(rootNode);
        if (typeof rootNode.querySelector === 'function') {
          const direct = rootNode.querySelector(selector);
          if (direct) return direct;
        }
        const scanStart = rootNode === document ? (document.body || document.documentElement || document) : rootNode;
        if (scanStart && scanStart.children && typeof scanStart.children.length === 'number') {
          const stack = [];
          for (let i = scanStart.children.length - 1; i >= 0; i--) stack.push(scanStart.children[i]);
          let guard = 0;
          while (stack.length > 0 && guard++ < 60000) {
            const cur = stack.pop();
            if (!cur || visited.has(cur)) continue;
            visited.add(cur);
            const sr = cur.shadowRoot;
            if (sr && !visited.has(sr)) {
              const hit = findInRoot(sr, depth + 1);
              if (hit) return hit;
            }
            const ch = cur.children;
            if (ch && ch.length > 0) {
              for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i]);
            }
          }
        } else if (typeof rootNode.querySelectorAll === 'function') {
          const all = rootNode.querySelectorAll('*');
          for (let i = 0; i < all.length; i++) {
            const sr = all[i] && all[i].shadowRoot;
            if (sr && !visited.has(sr)) {
              const hit = findInRoot(sr, depth + 1);
              if (hit) return hit;
            }
          }
        }
        return null;
      };

      const el = findInRoot(document, 0);
      if (!el || el.isConnected === false) return { clicked: false, reason: 'not_found' };
      try {
        el.removeAttribute('data-gmah-click-target');
      } catch (_) {}

      if (el.disabled === true || el.hidden === true) return { clicked: false, reason: 'disabled' };
      if (el.getAttribute && (el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-hidden') === 'true')) {
        return { clicked: false, reason: 'aria_disabled' };
      }
      const isStopBtnEl = (node) => {
        if (!node || node.nodeType !== 1) return false;
        const nCls = typeof node.className === 'string' ? node.className : '';
        const nAria = (node.getAttribute && node.getAttribute('aria-label')) || '';
        const nTestId = (node.getAttribute && node.getAttribute('data-test-id')) || '';
        if (
          /\bstop(?:-button)?\b/i.test(nCls) ||
          /stop/i.test(nTestId) ||
          /\bstop\b|\bcancel\s+(?:response|generating|generation)\b|停止|取消生成|取消回答|取消回覆|终止|終止|中止|生成をキャンセル/i.test(nAria)
        ) {
          return true;
        }
        try {
          if (typeof node.querySelector === 'function') {
            if (
              node.querySelector(
                'mat-icon[fonticon="stop"], mat-icon[fonticon="stop_circle"], mat-icon[fonticon="square"], mat-icon[data-mat-icon-name="stop"], mat-icon[data-mat-icon-name="stop_circle"], mat-icon[data-mat-icon-name="square"], .stop-icon'
              )
            ) {
              return true;
            }
          }
          if (typeof node.querySelectorAll === 'function') {
            const icons = node.querySelectorAll('mat-icon, .material-symbols-outlined, .material-symbols-rounded, .material-symbols-sharp, .google-symbols');
            for (let i = 0; i < icons.length; i++) {
              const icTxt = String(icons[i].textContent || '').trim().toLowerCase();
              if (icTxt === 'stop' || icTxt === 'stop_circle' || icTxt === 'square') return true;
            }
          }
        } catch (_) {}
        return false;
      };

      const hasVisibleStopBtnOnPage = () => {
        const stopSel =
          'button.stop-button, button.stop, .send-button.stop, button[aria-label*="Stop" i], button[aria-label*="Cancel response" i], button[aria-label*="停止"], button[aria-label*="取消生成"], button[aria-label*="取消回答"], button[aria-label*="取消回覆"], [data-test-id*="stop"], mat-icon[fonticon="stop"], mat-icon[fonticon="stop_circle"], mat-icon[fonticon="square"], mat-icon[data-mat-icon-name="stop"], mat-icon[data-mat-icon-name="stop_circle"], mat-icon[data-mat-icon-name="square"], .stop-icon, .response-streaming';
        const rootsToCheck = [document];
        try {
          const allHosts = document.body ? document.body.children : [];
          const stack = [];
          for (let i = 0; i < allHosts.length; i++) stack.push(allHosts[i]);
          let guard = 0;
          while (stack.length > 0 && rootsToCheck.length < 64 && guard++ < 12000) {
            const cur = stack.pop();
            if (!cur) continue;
            if (cur.shadowRoot) rootsToCheck.push(cur.shadowRoot);
            const ch = cur.children;
            if (ch && ch.length > 0) {
              for (let j = 0; j < ch.length; j++) stack.push(ch[j]);
            }
          }
        } catch (_) {}
        for (let r = 0; r < rootsToCheck.length; r++) {
          const rootObj = rootsToCheck[r];
          if (!rootObj || typeof rootObj.querySelectorAll !== 'function') continue;
          const stopBtns = rootObj.querySelectorAll(stopSel);
          for (let i = 0; i < stopBtns.length; i++) {
            const sb = stopBtns[i];
            if (!sb || sb.hidden === true || sb.disabled === true) continue;
            if (sb.getAttribute && (sb.getAttribute('aria-hidden') === 'true' || sb.getAttribute('aria-disabled') === 'true')) {
              continue;
            }
            if (typeof window.getComputedStyle === 'function') {
              const sst = window.getComputedStyle(sb);
              if (sst) {
                if (sst.display === 'none' || sst.visibility === 'hidden' || sst.pointerEvents === 'none') continue;
                const op = parseFloat(sst.opacity);
                if (sst.opacity !== '' && Number.isFinite(op) && op === 0) continue;
                if (sst.width === '0px' && sst.height === '0px') continue;
              }
            }
            return true;
          }
        }
        return false;
      };

      if (kind === 'send') {
        if (isStopBtnEl(el)) {
          return { clicked: false, reason: 'already_sending' };
        }
        if (!(gOpts && gOpts.allowRetry === true) && el.getAttribute) {
          const prevSentAt = Number(el.getAttribute('data-gmah-sent-at') || 0);
          if (Number.isFinite(prevSentAt) && prevSentAt > 0 && Date.now() - prevSentAt < 2500) {
            return { clicked: false, reason: 'recently_sent' };
          }
        }
        // Guard against double-sending if isolated-world click already submitted the prompt or started generation
        try {
          if (prevQueryCount >= 0) {
            const uqsNow = document.querySelectorAll('user-query, .user-query, [data-message-author-role="user"]');
            if (uqsNow && uqsNow.length > prevQueryCount) {
              return { clicked: false, reason: 'already_submitted' };
            }
          }
          if (hasVisibleStopBtnOnPage()) {
            return { clicked: false, reason: 'already_sending' };
          }
          const composer = document.querySelector(
            '.ql-editor[contenteditable="true"], [contenteditable="true"][role="textbox"], textarea.prompt-textarea, textarea'
          );
          if (composer) {
            const cTag = (composer.tagName || '').toUpperCase();
            const raw = cTag === 'TEXTAREA' || cTag === 'INPUT'
              ? String(composer.value || '')
              : String(composer.innerText || composer.textContent || '');
            const cleanComp = raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
            if (cleanComp.length === 0) {
              return { clicked: false, reason: 'already_sent' };
            }
            if (
              gOpts &&
              typeof gOpts.mustContain === 'string' &&
              gOpts.mustContain &&
              !cleanComp.replace(/\s+/g, ' ').toUpperCase().includes(gOpts.mustContain.replace(/\s+/g, ' ').toUpperCase())
            ) {
              return { clicked: false, reason: 'handoff_text_incomplete' };
            }
          }
        } catch (_) {}
        try {
          if (typeof el.setAttribute === 'function') {
            el.setAttribute('data-gmah-sent-at', String(Date.now()));
          }
        } catch (_) {}
      } else if (kind === 'continue') {
        // Guard against double-submitting a persistent FollowUp / Continue button when the isolated-world
        // click already triggered generation or appended a <user-query> after this button.
        try {
          if (prevQueryCount >= 0) {
            const uqsNow = document.querySelectorAll('user-query, .user-query, [data-message-author-role="user"]');
            if (uqsNow && uqsNow.length > prevQueryCount) {
              return { clicked: false, reason: 'already_submitted' };
            }
          }
          if (hasVisibleStopBtnOnPage()) {
            return { clicked: false, reason: 'already_generating' };
          }
          let lightAnchor = el;
          let hostDepth = 0;
          while (lightAnchor && typeof lightAnchor.getRootNode === 'function' && hostDepth++ < 16) {
            const rn = lightAnchor.getRootNode();
            if (rn && rn !== document && rn.host) {
              lightAnchor = rn.host;
            } else {
              break;
            }
          }
          if (lightAnchor && typeof lightAnchor.compareDocumentPosition === 'function') {
            const uqs = document.querySelectorAll('user-query, .user-query, [data-message-author-role="user"]');
            if (uqs.length > 0) {
              const lastUq = uqs[uqs.length - 1];
              if (lastUq && lastUq !== lightAnchor && (lightAnchor.compareDocumentPosition(lastUq) & 4) !== 0) {
                return { clicked: false, reason: 'already_submitted' };
              }
            }
          }
        } catch (_) {}
      } else if (kind === 'allow') {
        // Guard against double-clicking an MCP permission button that was already accepted/disabled,
        // is animating out behind an inert/hidden ancestor, or whose turn has already advanced past it.
        if (el.getAttribute && el.getAttribute('aria-pressed') === 'true') {
          return { clicked: false, reason: 'already_approved' };
        }
        try {
          let anc = el;
          let depth = 0;
          while (anc && anc.nodeType === 1 && depth++ < 12) {
            if (anc.hidden === true || anc.inert === true) {
              return { clicked: false, reason: 'approval_dismissed' };
            }
            if (
              anc.getAttribute &&
              (anc.getAttribute('aria-hidden') === 'true' || anc.getAttribute('aria-disabled') === 'true')
            ) {
              return { clicked: false, reason: 'approval_dismissed' };
            }
            if (typeof window.getComputedStyle === 'function') {
              const ast = window.getComputedStyle(anc);
              if (ast) {
                if (ast.display === 'none' || ast.visibility === 'hidden' || ast.pointerEvents === 'none') {
                  return { clicked: false, reason: 'approval_dismissed' };
                }
                if (!document.hidden && (typeof document.hasFocus !== 'function' || document.hasFocus())) {
                  const op = parseFloat(ast.opacity);
                  if (ast.opacity !== '' && Number.isFinite(op) && op === 0) {
                    return { clicked: false, reason: 'approval_dismissed' };
                  }
                }
              }
            }
            anc = anc.parentElement || (anc.getRootNode && anc.getRootNode().host) || null;
          }
          let lightAnchor = el;
          let hostDepth = 0;
          while (lightAnchor && typeof lightAnchor.getRootNode === 'function' && hostDepth++ < 16) {
            const rn = lightAnchor.getRootNode();
            if (rn && rn !== document && rn.host) {
              lightAnchor = rn.host;
            } else {
              break;
            }
          }
          if (lightAnchor && typeof lightAnchor.compareDocumentPosition === 'function') {
            const uqs = document.querySelectorAll('user-query, .user-query, [data-message-author-role="user"]');
            if (uqs.length > 0) {
              const lastUq = uqs[uqs.length - 1];
              if (lastUq && lastUq !== lightAnchor && (lightAnchor.compareDocumentPosition(lastUq) & 4) !== 0) {
                return { clicked: false, reason: 'already_advanced' };
              }
            }
          }
        } catch (_) {}
      } else if (kind === 'model_trigger') {
        // Prevent double-toggling an already-opened model switcher menu
        if (el.getAttribute && el.getAttribute('aria-expanded') === 'true') {
          return { clicked: false, reason: 'already_expanded' };
        }
        try {
          const panels = document.querySelectorAll(
            'bard-mode-switcher-menu, .mat-mdc-menu-panel, mat-bottom-sheet-container, .cdk-overlay-pane [role="menu"]'
          );
          for (let i = 0; i < panels.length; i++) {
            const p = panels[i];
            if (!p || p.hidden === true) continue;
            if (p.getAttribute && p.getAttribute('aria-hidden') === 'true') continue;
            if (typeof window.getComputedStyle === 'function') {
              const pst = window.getComputedStyle(p);
              if (pst && (pst.display === 'none' || pst.visibility === 'hidden')) continue;
            }
            return { clicked: false, reason: 'menu_already_open' };
          }
        } catch (_) {}
      } else if (kind === 'model_option') {
        if (
          el.getAttribute &&
          (el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true')
        ) {
          return { clicked: false, reason: 'already_selected' };
        }
      }
      if (typeof window.getComputedStyle === 'function') {
        const st = window.getComputedStyle(el);
        if (st && (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none')) {
          return { clicked: false, reason: 'hidden' };
        }
      }

      let target = el;
      try {
        if (target.shadowRoot && typeof target.shadowRoot.querySelector === 'function') {
          const inner = target.shadowRoot.querySelector('button, [role="button"]');
          if (inner && !inner.disabled) target = inner;
        } else if (typeof target.querySelector === 'function') {
          const tag = (target.tagName || '').toUpperCase();
          const cls = typeof target.className === 'string' ? target.className : '';
          if (
            tag === 'MAT-CHIP' ||
            tag === 'MAT-CHIP-OPTION' ||
            tag === 'MAT-ACTION-CHIP' ||
            tag === 'SUGGESTION-CHIP' ||
            tag === 'ACTION-CHIP' ||
            tag === 'FOLLOW-UP-CHIP' ||
            /\b(suggestion-chip|follow-up-chip|action-chip|mat-mdc-chip|mdc-evolution-chip)\b/i.test(cls)
          ) {
            const inner = target.querySelector('button, [role="button"]');
            if (inner && !inner.disabled) {
              target = (inner.shadowRoot && inner.shadowRoot.querySelector('button, [role="button"]')) || inner;
            }
          }
        }
      } catch (_) {}

      let coords = {};
      let approachCoords = null;
      let releaseCoords = null;
      if (typeof target.getBoundingClientRect === 'function') {
        try {
          const r = target.getBoundingClientRect();
          if (r && Number.isFinite(r.width) && Number.isFinite(r.height) && r.width > 0 && r.height > 0) {
            const tryNum = Number(attempt) || 1;
            const bell = tryNum < 2 ? ((Math.random() + Math.random()) / 2 - 0.5) : 0;
            const bellY = tryNum < 2 ? ((Math.random() + Math.random()) / 2 - 0.5) : 0;
            const offsetX = bell * 0.44;
            const offsetY = bellY * 0.44;
            const cx = Math.round((Number.isFinite(r.left) ? r.left : 0) + r.width * (0.5 + offsetX));
            const cy = Math.round((Number.isFinite(r.top) ? r.top : 0) + r.height * (0.5 + offsetY));
            coords = { clientX: cx, clientY: cy };
            if (tryNum < 2) {
              approachCoords = {
                clientX: cx + Math.round((offsetX >= 0 ? -1 : 1) * Math.max(4, Math.min(16, r.width * 0.15))),
                clientY: cy + Math.round((offsetY >= 0 ? -1 : 1) * Math.max(3, Math.min(10, r.height * 0.18)))
              };
              releaseCoords = {
                clientX: cx + (offsetX >= 0 ? 1 : -1),
                clientY: cy + (offsetY >= 0 ? 1 : -1)
              };
            }
          }
        } catch (_) {}
      }

      if (typeof target.focus === 'function') {
        try {
          target.focus({ preventScroll: true });
        } catch (_) {
          try { target.focus(); } catch (_) {}
        }
      }

      const base = Object.assign({ bubbles: true, cancelable: true, composed: true, button: 0, view: window }, coords);
      const enterOpts = Object.assign({ bubbles: false, cancelable: false, composed: true, buttons: 0, detail: 0, view: window }, coords);
      const hoverOpts = Object.assign({ buttons: 0, detail: 0 }, base);
      const approachOpts = approachCoords ? Object.assign({}, hoverOpts, approachCoords) : null;
      const downOpts = Object.assign({ buttons: 1, detail: 1 }, base);
      const upOpts = Object.assign({ buttons: 0, detail: 1 }, base, releaseCoords || {});

      try {
        if (typeof window.PointerEvent === 'function') {
          target.dispatchEvent(new window.PointerEvent('pointerenter', Object.assign({ pointerId: 1, isPrimary: true }, enterOpts)));
          target.dispatchEvent(new window.PointerEvent('pointerover', Object.assign({ pointerId: 1, isPrimary: true }, hoverOpts)));
          if (approachOpts) {
            target.dispatchEvent(new window.PointerEvent('pointermove', Object.assign({ pointerId: 1, isPrimary: true }, approachOpts)));
          }
          target.dispatchEvent(new window.PointerEvent('pointermove', Object.assign({ pointerId: 1, isPrimary: true }, hoverOpts)));
        }
        if (typeof window.MouseEvent === 'function') {
          target.dispatchEvent(new window.MouseEvent('mouseenter', enterOpts));
          target.dispatchEvent(new window.MouseEvent('mouseover', hoverOpts));
          if (approachOpts) {
            target.dispatchEvent(new window.MouseEvent('mousemove', approachOpts));
          }
          target.dispatchEvent(new window.MouseEvent('mousemove', hoverOpts));
        }
        if (typeof window.PointerEvent === 'function') {
          target.dispatchEvent(new window.PointerEvent('pointerdown', Object.assign({ pointerId: 1, isPrimary: true }, downOpts)));
        }
        if (typeof window.MouseEvent === 'function') {
          target.dispatchEvent(new window.MouseEvent('mousedown', downOpts));
        }
        if (typeof window.PointerEvent === 'function') {
          target.dispatchEvent(new window.PointerEvent('pointerup', Object.assign({ pointerId: 1, isPrimary: true }, upOpts)));
        }
        if (typeof window.MouseEvent === 'function') {
          target.dispatchEvent(new window.MouseEvent('mouseup', upOpts));
        }
      } catch (_) {}

      if (typeof target.click === 'function') {
        target.click();
      } else if (typeof window.MouseEvent === 'function') {
        target.dispatchEvent(new window.MouseEvent('click', upOpts));
      }

      if (
        Number(attempt) >= 3 &&
        kind !== 'send' &&
        kind !== 'stop' &&
        kind !== 'stop_confirm' &&
        typeof window.KeyboardEvent === 'function'
      ) {
        const keyOpts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
        for (const kt of ['keydown', 'keypress', 'keyup']) {
          try { target.dispatchEvent(new window.KeyboardEvent(kt, keyOpts)); } catch (_) {}
        }
      }
      return { clicked: true };
    } catch (err) {
      return { clicked: false, reason: String(err && err.message || 'exception') };
    }
  }

  /**
   * Self-contained MAIN-world target locator for CDP trusted Input.dispatchMouseEvent clicks.
   * Respects extension/continue kill-switches, resolves nested Shadow DOM & Material chip buttons,
   * and returns viewport center coordinates without removing the token if coordinates are 0x0
   * (so caller can seamlessly fall back to mainWorldClickByToken).
   */
  function mainWorldLocateClickTargetByToken(token, kind, guardOpts) {
    try {
      if (typeof token !== 'string' || !token) return { found: false, blocked: true, reason: 'invalid_token' };
      const gOpts = guardOpts && typeof guardOpts === 'object' ? guardOpts : null;
      const isExplicitManual = Boolean(gOpts && gOpts.manual === true);
      const docEl = document && document.documentElement;
      const hasFlag = (attr) => Boolean(docEl && typeof docEl.getAttribute === 'function' && docEl.getAttribute(attr) === '1');
      if (!isExplicitManual && hasFlag('data-gmah-disabled')) {
        return { found: false, blocked: true, reason: 'extension_disabled' };
      }
      const isBypassContinueGuard = Boolean(gOpts && (gOpts.manual === true || gOpts.handoff === true));
      if (kind === 'allow' && !isExplicitManual && hasFlag('data-gmah-allow-disabled')) {
        return { found: false, blocked: true, reason: 'allow_disabled' };
      }
      if (
        (kind === 'continue' || kind === 'send') &&
        !isBypassContinueGuard &&
        hasFlag('data-gmah-continue-disabled')
      ) {
        return { found: false, blocked: true, reason: 'continue_disabled' };
      }
      if (
        (kind === 'model_trigger' ||
          kind === 'model_option' ||
          kind === 'thinking_level' ||
          kind === 'thinking_submenu_trigger') &&
        !isExplicitManual &&
        hasFlag('data-gmah-model-lock-disabled')
      ) {
        return { found: false, blocked: true, reason: 'model_lock_disabled' };
      }
      const prevQueryCount =
        gOpts && typeof gOpts.prevQueryCount === 'number' && gOpts.prevQueryCount >= 0
          ? gOpts.prevQueryCount
          : -1;
      if ((kind === 'continue' || kind === 'send') && prevQueryCount >= 0) {
        const uqsNow = document.querySelectorAll('user-query, .user-query, [data-message-author-role="user"]');
        if (uqsNow && uqsNow.length > prevQueryCount) {
          return { found: false, blocked: true, reason: 'already_submitted' };
        }
      }

      const selector = `[data-gmah-click-target="${token.replace(/["\\]/g, '')}"]`;
      const visited = new Set();
      const findInRoot = (rootNode, depth) => {
        if (!rootNode || depth > 32 || visited.has(rootNode)) return null;
        visited.add(rootNode);
        if (typeof rootNode.querySelector === 'function') {
          const direct = rootNode.querySelector(selector);
          if (direct) return direct;
        }
        const scanStart = rootNode === document ? (document.body || document.documentElement || document) : rootNode;
        if (scanStart && scanStart.children && typeof scanStart.children.length === 'number') {
          const stack = [];
          for (let i = scanStart.children.length - 1; i >= 0; i--) stack.push(scanStart.children[i]);
          let guard = 0;
          while (stack.length > 0 && guard++ < 60000) {
            const cur = stack.pop();
            if (!cur || visited.has(cur)) continue;
            visited.add(cur);
            if (cur.shadowRoot && !visited.has(cur.shadowRoot)) {
              const hit = findInRoot(cur.shadowRoot, depth + 1);
              if (hit) return hit;
            }
            const ch = cur.children;
            if (ch && ch.length > 0) {
              for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i]);
            }
          }
        }
        return null;
      };

      const el = findInRoot(document, 0);
      if (!el || el.isConnected === false) return { found: false, blocked: true, reason: 'not_found' };
      const clearToken = () => {
        try { el.removeAttribute('data-gmah-click-target'); } catch (_) {}
      };
      if (el.disabled === true || el.hidden === true) {
        clearToken();
        return { found: false, blocked: true, reason: 'disabled' };
      }
      if (el.getAttribute && (el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-hidden') === 'true')) {
        clearToken();
        return { found: false, blocked: true, reason: 'aria_disabled' };
      }
      const isStopBtnNode = (node) => {
        if (!node || node.nodeType !== 1) return false;
        const cls = typeof node.className === 'string' ? node.className : '';
        const aria = (node.getAttribute && node.getAttribute('aria-label')) || '';
        const testId = (node.getAttribute && node.getAttribute('data-test-id')) || '';
        if (
          /\bstop(?:-button)?\b/i.test(cls) ||
          /stop/i.test(testId) ||
          /\bstop\b|\bcancel\s+(?:response|generating|generation)\b|停止|取消生成|取消回答|取消回覆|终止|終止|中止|生成をキャンセル/i.test(aria)
        ) {
          return true;
        }
        try {
          if (typeof node.querySelector === 'function') {
            if (
              node.querySelector(
                'mat-icon[fonticon="stop"], mat-icon[fonticon="stop_circle"], mat-icon[fonticon="square"], mat-icon[data-mat-icon-name="stop"], mat-icon[data-mat-icon-name="stop_circle"], mat-icon[data-mat-icon-name="square"], .stop-icon'
              )
            ) {
              return true;
            }
          }
          if (typeof node.querySelectorAll === 'function') {
            const icons = node.querySelectorAll('mat-icon, .material-symbols-outlined, .material-symbols-rounded, .material-symbols-sharp, .google-symbols');
            for (let i = 0; i < icons.length; i++) {
              const icTxt = String(icons[i].textContent || '').trim().toLowerCase();
              if (icTxt === 'stop' || icTxt === 'stop_circle' || icTxt === 'square') return true;
            }
          }
        } catch (_) {}
        return false;
      };
      const hasVisibleStopBtn = () => {
        try {
          const stopSel =
            'button.stop-button, button.stop, .send-button.stop, button[aria-label*="Stop" i], button[aria-label*="Cancel response" i], button[aria-label*="停止"], button[aria-label*="取消生成"], button[aria-label*="取消回答"], button[aria-label*="取消回覆"], [data-test-id*="stop"], mat-icon[fonticon="stop"], mat-icon[fonticon="stop_circle"], mat-icon[fonticon="square"], mat-icon[data-mat-icon-name="stop"], mat-icon[data-mat-icon-name="stop_circle"], mat-icon[data-mat-icon-name="square"], .stop-icon, .response-streaming';
          const rootsToCheck = [document];
          const allHosts = document.body ? document.body.children : [];
          const stack = [];
          for (let i = 0; i < allHosts.length; i++) stack.push(allHosts[i]);
          let guard = 0;
          while (stack.length > 0 && rootsToCheck.length < 64 && guard++ < 12000) {
            const cur = stack.pop();
            if (!cur) continue;
            if (cur.shadowRoot) rootsToCheck.push(cur.shadowRoot);
            const ch = cur.children;
            if (ch && ch.length > 0) {
              for (let j = 0; j < ch.length; j++) stack.push(ch[j]);
            }
          }
          for (let r = 0; r < rootsToCheck.length; r++) {
            const rootObj = rootsToCheck[r];
            if (!rootObj || typeof rootObj.querySelectorAll !== 'function') continue;
            const stopBtns = rootObj.querySelectorAll(stopSel);
            for (let i = 0; i < stopBtns.length; i++) {
              const sb = stopBtns[i];
              if (!sb || sb.hidden === true || sb.disabled === true) continue;
              if (sb.getAttribute && (sb.getAttribute('aria-hidden') === 'true' || sb.getAttribute('aria-disabled') === 'true')) {
                continue;
              }
              if (typeof window.getComputedStyle === 'function') {
                const sst = window.getComputedStyle(sb);
                if (sst) {
                  if (sst.display === 'none' || sst.visibility === 'hidden' || sst.pointerEvents === 'none') continue;
                  const op = parseFloat(sst.opacity);
                  if (sst.opacity !== '' && Number.isFinite(op) && op === 0) continue;
                  if (sst.width === '0px' && sst.height === '0px') continue;
                }
              }
              return true;
            }
          }
        } catch (_) {}
        return false;
      };
      if (kind === 'send') {
        if (isStopBtnNode(el) || hasVisibleStopBtn()) {
          clearToken();
          return { found: false, blocked: true, reason: 'already_sending' };
        }
        if (!(gOpts && gOpts.allowRetry === true) && el.getAttribute) {
          const prevSentAt = Number(el.getAttribute('data-gmah-sent-at') || 0);
          if (Number.isFinite(prevSentAt) && prevSentAt > 0 && Date.now() - prevSentAt < 2500) {
            clearToken();
            return { found: false, blocked: true, reason: 'recently_sent' };
          }
        }
        try {
          const composer = document.querySelector(
            '.ql-editor[contenteditable="true"], [contenteditable="true"][role="textbox"], textarea.prompt-textarea, textarea'
          );
          if (composer) {
            const cTag = (composer.tagName || '').toUpperCase();
            const raw = cTag === 'TEXTAREA' || cTag === 'INPUT'
              ? String(composer.value || '')
              : String(composer.innerText || composer.textContent || '');
            const cleanComp = raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
            if (cleanComp.length === 0) {
              clearToken();
              return { found: false, blocked: true, reason: 'already_sent' };
            }
            if (
              gOpts &&
              typeof gOpts.mustContain === 'string' &&
              gOpts.mustContain &&
              !cleanComp.replace(/\s+/g, ' ').toUpperCase().includes(gOpts.mustContain.replace(/\s+/g, ' ').toUpperCase())
            ) {
              clearToken();
              return { found: false, blocked: true, reason: 'handoff_text_incomplete' };
            }
          }
        } catch (_) {}
      } else if (kind === 'continue') {
        if (hasVisibleStopBtn()) {
          clearToken();
          return { found: false, blocked: true, reason: 'already_generating' };
        }
      } else if (kind === 'model_trigger' && el.getAttribute && el.getAttribute('aria-expanded') === 'true') {
        clearToken();
        return { found: false, blocked: true, reason: 'already_expanded' };
      } else if (
        kind === 'model_option' &&
        el.getAttribute &&
        (el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true')
      ) {
        clearToken();
        return { found: false, blocked: true, reason: 'already_selected' };
      }

      let target = el;
      try {
        if (target.shadowRoot && typeof target.shadowRoot.querySelector === 'function') {
          const inner = target.shadowRoot.querySelector('button, [role="button"]');
          if (inner && !inner.disabled) target = inner;
        }
      } catch (_) {}

      if (typeof target.getBoundingClientRect !== 'function') {
        return { found: true, hasCoords: false };
      }
      let r = target.getBoundingClientRect();
      if (
        r &&
        r.width > 0 &&
        r.height > 0 &&
        (r.top < 0 || r.left < 0 || (window.innerHeight > 0 && r.bottom > window.innerHeight)) &&
        typeof target.scrollIntoView === 'function'
      ) {
        try {
          target.scrollIntoView({ block: 'center', inline: 'nearest' });
          r = target.getBoundingClientRect();
        } catch (_) {}
      }
      if (
        !r ||
        !Number.isFinite(r.width) ||
        !Number.isFinite(r.height) ||
        r.width <= 0 ||
        r.height <= 0 ||
        !Number.isFinite(r.left) ||
        !Number.isFinite(r.top)
      ) {
        return { found: true, hasCoords: false };
      }

      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);
      if (
        x < 0 ||
        y < 0 ||
        (window.innerWidth > 0 && x >= window.innerWidth) ||
        (window.innerHeight > 0 && y >= window.innerHeight)
      ) {
        // Out of viewport (common in hidden background tabs where scrollIntoView doesn't commit):
        // keep token intact so caller falls back to mainWorldClickByToken DOM click!
        return { found: true, hasCoords: false, reason: 'out_of_viewport' };
      }
      // Verify the target is not occluded by an unrelated overlay (e.g. HUD or modal) at (x, y)
      if (typeof document.elementFromPoint === 'function') {
        try {
          const hit = document.elementFromPoint(x, y);
          if (!hit && document.hidden === true) {
            return { found: true, hasCoords: false, reason: 'hidden_no_hit' };
          }
          if (hit) {
            const matchesTarget =
              hit === target ||
              hit === el ||
              (typeof target.contains === 'function' && target.contains(hit)) ||
              (typeof el.contains === 'function' && el.contains(hit)) ||
              (typeof hit.contains === 'function' && (hit.contains(target) || hit.contains(el)));
            if (!matchesTarget) {
              // Keep token intact so caller seamlessly falls back to DOM click!
              return { found: true, hasCoords: false, reason: 'occluded' };
            }
          }
        } catch (_) {}
      }
      if (kind === 'send' && typeof el.setAttribute === 'function') {
        try {
          el.setAttribute('data-gmah-sent-at', String(Date.now()));
        } catch (_) {}
      }
      // Do NOT remove data-gmah-click-target yet so fallback mainWorldClickByToken can still find it if CDP click fails!
      return { found: true, hasCoords: true, x, y, width: r.width, height: r.height };
    } catch (err) {
      return { found: false, blocked: false, reason: String((err && err.message) || 'exception') };
    }
  }

  /**
   * Self-contained MAIN-world prompt filler & optional sender for background / minimized tabs.
   * Directly updates Gemini's Quill .ql-editor / textarea inside MAIN world so Angular Zone.js
   * detects the text and enables the Send button even when the tab is hidden or occluded.
   */
  function mainWorldFillPromptByToken(token, text, autoSend, guardOpts) {
    try {
      const cleanText = typeof text === 'string' ? text.trim() : '';
      if (!cleanText) return { filled: false, sent: false, reason: 'empty_text' };
      const gOpts = guardOpts && typeof guardOpts === 'object' ? guardOpts : null;
      const isExplicitManual = Boolean(gOpts && gOpts.manual === true);
      if (
        !isExplicitManual &&
        document &&
        document.documentElement &&
        typeof document.documentElement.getAttribute === 'function' &&
        document.documentElement.getAttribute('data-gmah-disabled') === '1'
      ) {
        return { filled: false, sent: false, reason: 'extension_disabled' };
      }
      const isBypassFillGuard = Boolean(
        gOpts && (gOpts.manual === true || gOpts.handoff === true)
      );
      if (
        !isBypassFillGuard &&
        document &&
        document.documentElement &&
        typeof document.documentElement.getAttribute === 'function' &&
        document.documentElement.getAttribute('data-gmah-continue-disabled') === '1'
      ) {
        return { filled: false, sent: false, reason: 'continue_disabled' };
      }
      const onlyIfStillPresent = Boolean(gOpts && gOpts.onlyIfStillPresent === true);
      const prevQueryCount =
        gOpts && typeof gOpts.prevQueryCount === 'number' && gOpts.prevQueryCount >= 0
          ? gOpts.prevQueryCount
          : -1;

      // Single-pass ShadowRoot collector (iterative child DFS, zero repeated querySelectorAll('*'))
      const collectSearchRootsOnce = (startRoot) => {
        const roots = [];
        const seen = new Set();
        const walk = (rootNode, depth) => {
          if (!rootNode || depth > 32 || roots.length >= 256 || seen.has(rootNode)) return;
          seen.add(rootNode);
          roots.push(rootNode);
          const scanStart = rootNode === document ? (document.body || document.documentElement || document) : rootNode;
          if (scanStart && scanStart.children && typeof scanStart.children.length === 'number') {
            const stack = [];
            for (let i = scanStart.children.length - 1; i >= 0; i--) stack.push(scanStart.children[i]);
            let guard = 0;
            while (stack.length > 0 && roots.length < 256 && guard++ < 60000) {
              const cur = stack.pop();
              if (!cur || seen.has(cur)) continue;
              seen.add(cur);
              if (cur.shadowRoot && !seen.has(cur.shadowRoot)) {
                walk(cur.shadowRoot, depth + 1);
              }
              const ch = cur.children;
              if (ch && ch.length > 0) {
                for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i]);
              }
            }
          } else if (typeof rootNode.querySelectorAll === 'function') {
            try {
              const all = rootNode.querySelectorAll('*');
              for (let i = 0; i < all.length; i++) {
                const sr = all[i] && all[i].shadowRoot;
                if (sr && !seen.has(sr)) walk(sr, depth + 1);
              }
            } catch (_) {}
          }
        };
        walk(startRoot, 0);
        return roots;
      };

      const searchRoots = collectSearchRootsOnce(document);

      const findFirstInRoots = (sel) => {
        for (let r = 0; r < searchRoots.length; r++) {
          const rn = searchRoots[r];
          if (rn && typeof rn.querySelector === 'function') {
            try {
              const hit = rn.querySelector(sel);
              if (hit) return hit;
            } catch (_) {}
          }
        }
        return null;
      };

      const collectAllInRoots = (sel, out) => {
        for (let r = 0; r < searchRoots.length; r++) {
          const rn = searchRoots[r];
          if (rn && typeof rn.querySelectorAll === 'function') {
            try {
              const matched = rn.querySelectorAll(sel);
              for (let i = 0; i < matched.length; i++) {
                if (matched[i]) out.push(matched[i]);
              }
            } catch (_) {}
          }
        }
        return out;
      };

      let el = null;
      if (typeof token === 'string' && token) {
        const selector = `[data-gmah-fill-target="${token.replace(/["\\]/g, '')}"]`;
        el = findFirstInRoots(selector);
      }
      if (!el) {
        el = findFirstInRoots('.ql-editor[contenteditable="true"], [contenteditable="true"][role="textbox"], textarea');
      }
      if (!el || el.isConnected === false) return { filled: false, sent: false, reason: 'not_found' };
      try {
        el.removeAttribute('data-gmah-fill-target');
      } catch (_) {}

      const readText = (node) => {
        const tag = (node.tagName || '').toUpperCase();
        let raw = '';
        if (tag === 'TEXTAREA' || tag === 'INPUT') {
          raw = String(node.value || '');
        } else if (node.children && node.children.length > 0) {
          let hasBlock = false;
          for (let i = 0; i < node.children.length; i++) {
            const ct = ((node.children[i] && node.children[i].tagName) || '').toUpperCase();
            if (ct === 'P' || ct === 'DIV' || ct === 'LI' || ct === 'BLOCKQUOTE' || ct === 'PRE') {
              hasBlock = true;
              break;
            }
          }
          if (hasBlock) {
            const chNodes = node.childNodes && node.childNodes.length ? node.childNodes : node.children;
            const parts = [];
            for (let i = 0; i < chNodes.length; i++) {
              if (chNodes[i]) parts.push(String(chNodes[i].textContent || ''));
            }
            raw = parts.join('\n');
          } else {
            raw = String(node.innerText || node.textContent || '');
          }
        } else {
          raw = String(node.innerText || node.textContent || '');
        }
        return raw.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
      };

      const existing = readText(el);
      const normWs = (s) => String(s || '').replace(/\s+/g, ' ').trim();
      const normExisting = normWs(existing).toLowerCase();
      const normTarget = normWs(cleanText).toLowerCase();
      const appendAfterMention = Boolean(gOpts && gOpts.appendAfterMention === true);
      const isHandoffFill = Boolean(gOpts && gOpts.handoff === true);
      if (prevQueryCount >= 0) {
        const uqsNow = collectAllInRoots('user-query, .user-query, [data-message-author-role="user"]', []);
        if (uqsNow.length > prevQueryCount) {
          return { filled: false, sent: false, reason: 'already_submitted' };
        }
      }
      if (onlyIfStillPresent && !normExisting) {
        return { filled: false, sent: false, reason: 'already_sent' };
      }
      const isSafeHandoffReplace = Boolean(
        isHandoffFill &&
          (normExisting.startsWith('@') ||
            normTarget.includes(normExisting) ||
            normExisting.includes('=== handoff start ==='))
      );
      if (
        !appendAfterMention &&
        !isSafeHandoffReplace &&
        normExisting &&
        normExisting !== normTarget &&
        !normTarget.startsWith(normExisting)
      ) {
        return { filled: false, sent: false, reason: 'draft_present' };
      }

      if (typeof el.focus === 'function') {
        try {
          el.focus({ preventScroll: true });
        } catch (_) {
          try { el.focus(); } catch (_) {}
        }
      }

      const fireEvent = (node, type, extra) => {
        try {
          if ((type === 'input' || type === 'beforeinput') && typeof window.InputEvent === 'function') {
            node.dispatchEvent(new window.InputEvent(type, Object.assign({ bubbles: true, cancelable: true, composed: true }, extra || {})));
            return;
          }
          if (typeof window.Event === 'function') {
            node.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true, composed: true }));
          }
        } catch (_) {}
      };

      const targetNorm = normWs(cleanText);
      const compactWs = (s) => normWs(s).replace(/\s+/g, '');
      const targetCompact = compactWs(cleanText);
      const matchesFilled = () => {
        const cur = normWs(readText(el));
        if (appendAfterMention ? cur.includes(targetNorm) : cur === targetNorm) return true;
        const curCompact = compactWs(cur);
        return Boolean(curCompact && targetCompact && (appendAfterMention ? curCompact.includes(targetCompact) : curCompact === targetCompact));
      };

      const hasNewline = /\r?\n/.test(cleanText);
      const tag = (el.tagName || '').toUpperCase();
      if (!matchesFilled()) {
        if (tag === 'TEXTAREA' || tag === 'INPUT') {
          const nextVal = appendAfterMention
            ? `${String(el.value || '')}${String(el.value || '') && !/\s$/.test(String(el.value || '')) ? '\n' : ''}${cleanText}`
            : cleanText;
          try {
            const proto = tag === 'TEXTAREA'
              ? window.HTMLTextAreaElement && window.HTMLTextAreaElement.prototype
              : window.HTMLInputElement && window.HTMLInputElement.prototype;
            const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
            if (desc && typeof desc.set === 'function') desc.set.call(el, nextVal);
            else el.value = nextVal;
          } catch (_) {
            el.value = nextVal;
          }
          fireEvent(el, 'beforeinput', { inputType: 'insertText', data: cleanText });
          fireEvent(el, 'input', { inputType: 'insertText', data: cleanText });
          fireEvent(el, 'change');
        } else {
          // NOTE: Never dispatch synthetic ClipboardEvent('paste') before execCommand('insertText') —
          // Quill handles paste asynchronously, which causes double text insertion ("继续继续")!
          // For multiline strings, skip execCommand and construct <p> paragraphs directly so Quill never truncates to line 1.
          let inserted = false;
          if (!hasNewline && typeof document.execCommand === 'function') {
            try {
              if (typeof window.getSelection === 'function' && typeof document.createRange === 'function') {
                const range = document.createRange();
                if (appendAfterMention) {
                  const lastP = el.lastElementChild;
                  range.selectNodeContents(lastP || el);
                  range.collapse(false);
                } else {
                  range.selectNodeContents(el);
                }
                const sel = window.getSelection();
                if (sel) {
                  sel.removeAllRanges();
                  sel.addRange(range);
                }
              }
              if (!appendAfterMention && readText(el).length > 0) {
                try { document.execCommand('delete', false, null); } catch (_) {}
              }
              inserted = Boolean(document.execCommand('insertText', false, appendAfterMention ? `\n${cleanText}` : cleanText));
            } catch (_) {
              inserted = false;
            }
          }
          if (!inserted || !matchesFilled()) {
            if (el.classList && typeof el.classList.remove === 'function') {
              try { el.classList.remove('ql-blank'); } catch (_) {}
            }
            const cls = typeof el.className === 'string' ? el.className : '';
            if ((/\bql-editor\b/i.test(cls) || hasNewline) && typeof document.createElement === 'function' && typeof el.appendChild === 'function') {
              if (!appendAfterMention) {
                el.textContent = '';
              }
              const lines = cleanText.split(/\r?\n/);
              for (let li = 0; li < lines.length; li++) {
                const p = document.createElement('p');
                if (lines[li]) {
                  p.textContent = lines[li];
                } else {
                  p.appendChild(document.createElement('br'));
                }
                el.appendChild(p);
              }
            } else if (appendAfterMention) {
              const cur = String(el.textContent || '');
              el.textContent = cur ? `${cur}\n${cleanText}` : cleanText;
            } else {
              el.textContent = cleanText;
            }
            if (typeof window.getSelection === 'function' && typeof document.createRange === 'function') {
              try {
                const range = document.createRange();
                const lastP = el.lastElementChild;
                range.selectNodeContents(lastP || el);
                range.collapse(false);
                const sel = window.getSelection();
                if (sel) {
                  sel.removeAllRanges();
                  sel.addRange(range);
                }
              } catch (_) {}
            }
            fireEvent(el, 'beforeinput', { inputType: 'insertText', data: cleanText });
            fireEvent(el, 'input', { inputType: 'insertText', data: cleanText });
            fireEvent(el, 'compositionend');
            if (typeof window.KeyboardEvent === 'function') {
              try {
                el.dispatchEvent(new window.KeyboardEvent('keyup', { key: cleanText.slice(-1) || ' ', bubbles: true, composed: true }));
              } catch (_) {}
            }
            fireEvent(el, 'change');
          }
        }
      } else {
        // Text already matches (e.g. isolated-world fill wrote DOM in a hidden tab, but Angular/Quill
        // Zone.js never observed the input event so the Send button stayed disabled):
        // fire MAIN-world input/change sync events without duplicating text!
        if (el.classList && typeof el.classList.remove === 'function') {
          try { el.classList.remove('ql-blank'); } catch (_) {}
        }
        fireEvent(el, 'beforeinput', { inputType: 'insertText', data: cleanText });
        fireEvent(el, 'input', { inputType: 'insertText', data: cleanText });
        fireEvent(el, 'compositionend');
        if (typeof window.KeyboardEvent === 'function') {
          try {
            el.dispatchEvent(new window.KeyboardEvent('keyup', { key: cleanText.slice(-1) || ' ', bubbles: true, composed: true }));
          } catch (_) {}
        }
        fireEvent(el, 'change');
      }

      const filledOk = matchesFilled();
      if (!filledOk || !autoSend) {
        return { filled: filledOk, sent: false };
      }

      const isDisplayedEl = (node) => {
        if (!node || node.isConnected === false || node.hidden === true) return false;
        if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return false;
        if (typeof window.getComputedStyle === 'function') {
          try {
            const st = window.getComputedStyle(node);
            if (st && (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none')) {
              return false;
            }
          } catch (_) {}
        }
        return true;
      };

      const isIgnoredOrModalNode = (node) => {
        let cur = node;
        let depth = 0;
        const seen = new Set();
        while (cur && cur.nodeType === 1 && depth++ < 48) {
          if (seen.has(cur)) break;
          seen.add(cur);
          if (cur.id === 'gmah-hud') return true;
          if (cur.getAttribute && cur.getAttribute('data-gmah-ignore') === 'true') return true;
          const tname = (cur.tagName || '').toUpperCase();
          if (tname === 'DIALOG' || tname === 'MAT-DIALOG-CONTAINER' || tname === 'USER-QUERY') return true;
          const role = cur.getAttribute ? (cur.getAttribute('role') || '').toLowerCase() : '';
          if (role === 'dialog' || role === 'alertdialog') return true;
          try {
            cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
          } catch (_) {
            cur = null;
          }
        }
        return false;
      };

      // Guard: never auto-send behind an open confirmation modal (e.g. "Cancel generating response?")
      try {
        const modals = collectAllInRoots(
          '[role="dialog"], [role="alertdialog"], mat-dialog-container, dialog[open], [aria-modal="true"]',
          []
        );
        for (let i = 0; i < modals.length; i++) {
          const m = modals[i];
          if (m && m.id !== 'gmah-hud' && !(m.getAttribute && m.getAttribute('data-gmah-ignore') === 'true') && isDisplayedEl(m)) {
            return { filled: filledOk, sent: false, reason: 'modal_open' };
          }
        }
      } catch (_) {}

      const isStopBtn = (btn) => {
        if (!btn) return false;
        const cls = typeof btn.className === 'string' ? btn.className : '';
        const aria = (btn.getAttribute && btn.getAttribute('aria-label')) || '';
        const testId = (btn.getAttribute && btn.getAttribute('data-test-id')) || '';
        if (
          /\bstop(?:-button)?\b/i.test(cls) ||
          /stop/i.test(testId) ||
          /\bstop\b|\bcancel\s+(?:response|generating|generation)\b|停止|取消生成|取消回答|取消回覆|终止|終止|中止|生成をキャンセル/i.test(aria)
        ) {
          return true;
        }
        try {
          if (
            typeof btn.querySelector === 'function' &&
            btn.querySelector(
              'mat-icon[fonticon="stop"], mat-icon[fonticon="stop_circle"], mat-icon[fonticon="square"], mat-icon[data-mat-icon-name="stop"], mat-icon[data-mat-icon-name="stop_circle"], mat-icon[data-mat-icon-name="square"], .stop-icon'
            )
          ) {
            return true;
          }
          if (typeof btn.querySelectorAll === 'function') {
            const icons = btn.querySelectorAll('mat-icon, .material-symbols-outlined, .material-symbols-rounded, .material-symbols-sharp, .google-symbols');
            for (let i = 0; i < icons.length; i++) {
              const icTxt = String(icons[i].textContent || '').trim().toLowerCase();
              if (icTxt === 'stop' || icTxt === 'stop_circle' || icTxt === 'square') return true;
            }
          }
        } catch (_) {}
        return false;
      };

      let sent = false;
      try {
        // Never auto-send if generation has already started (visible Stop button or streaming indicator present)
        const stopCandidates = collectAllInRoots(
          'button.stop-button, button.stop, .send-button.stop, button[aria-label*="Stop" i], button[aria-label*="Cancel response" i], button[aria-label*="停止"], button[aria-label*="取消生成"], button[aria-label*="取消回答"], button[aria-label*="取消回覆"], [data-test-id*="stop"], mat-icon[fonticon="stop"], mat-icon[fonticon="stop_circle"], mat-icon[fonticon="square"], mat-icon[data-mat-icon-name="stop"], mat-icon[data-mat-icon-name="stop_circle"], mat-icon[data-mat-icon-name="square"], .stop-icon, .response-streaming',
          []
        );
        for (let i = 0; i < stopCandidates.length; i++) {
          const sb = stopCandidates[i];
          if (!sb || sb.disabled === true || !isDisplayedEl(sb)) continue;
          if (typeof window.getComputedStyle === 'function') {
            const sst = window.getComputedStyle(sb);
            if (sst) {
              const op = parseFloat(sst.opacity);
              if (sst.opacity !== '' && Number.isFinite(op) && op === 0) continue;
            }
          }
          return { filled: filledOk, sent: false, reason: 'already_generating' };
        }

        const sendSelectors = [
          'button.send-button',
          'button.submit',
          'button[aria-label*="Send" i]',
          'button[aria-label*="Submit" i]',
          'button[aria-label*="提交"]',
          'button[aria-label*="发送"]',
          'button[aria-label*="發送"]',
          'button[aria-label*="傳送"]',
          'button[aria-label*="送信"]',
          'button[data-test-id*="send"]',
          'button[data-test-id*="submit"]'
        ];
        let sendBtn = null;
        for (const s of sendSelectors) {
          const candidates = collectAllInRoots(s, []);
          for (let i = 0; i < candidates.length; i++) {
            const candidate = candidates[i];
            if (
              candidate &&
              !candidate.disabled &&
              !(candidate.getAttribute && candidate.getAttribute('aria-disabled') === 'true') &&
              !isStopBtn(candidate) &&
              !isIgnoredOrModalNode(candidate) &&
              isDisplayedEl(candidate)
            ) {
              sendBtn = candidate;
              break;
            }
          }
          if (sendBtn) break;
        }
        if (!sendBtn) {
          const icons = collectAllInRoots(
            'mat-icon[fonticon="send"], mat-icon[data-mat-icon-name="send"], mat-icon[fonticon="arrow_upward"], mat-icon[data-mat-icon-name="arrow_upward"], mat-icon[fonticon="north"], mat-icon[data-mat-icon-name="north"], .send-icon',
            []
          );
          for (let i = 0; i < icons.length; i++) {
            let cur = icons[i];
            let depth = 0;
            while (cur && cur.nodeType === 1 && depth++ < 12) {
              const t = (cur.tagName || '').toUpperCase();
              const r = (cur.getAttribute && cur.getAttribute('role') || '').toLowerCase();
              if (t === 'BUTTON' || r === 'button') {
                if (
                  !cur.disabled &&
                  !(cur.getAttribute && cur.getAttribute('aria-disabled') === 'true') &&
                  !isStopBtn(cur) &&
                  !isIgnoredOrModalNode(cur) &&
                  isDisplayedEl(cur)
                ) {
                  sendBtn = cur;
                }
                break;
              }
              cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
            }
            if (sendBtn) break;
          }
        }
        if (sendBtn) {
          if (!(gOpts && gOpts.allowRetry === true) && sendBtn.getAttribute) {
            const prevSentAt = Number(sendBtn.getAttribute('data-gmah-sent-at') || 0);
            if (Number.isFinite(prevSentAt) && prevSentAt > 0 && Date.now() - prevSentAt < 2500) {
              return { filled: filledOk, sent: false, reason: 'recently_sent' };
            }
          }
          try {
            if (typeof sendBtn.setAttribute === 'function') {
              sendBtn.setAttribute('data-gmah-sent-at', String(Date.now()));
            }
            if (typeof sendBtn.focus === 'function') sendBtn.focus({ preventScroll: true });
            const baseOpts = { bubbles: true, cancelable: true, composed: true, button: 0, view: window };
            if (typeof window.PointerEvent === 'function') {
              sendBtn.dispatchEvent(new window.PointerEvent('pointerdown', Object.assign({ pointerId: 1, isPrimary: true, buttons: 1 }, baseOpts)));
              sendBtn.dispatchEvent(new window.PointerEvent('pointerup', Object.assign({ pointerId: 1, isPrimary: true, buttons: 0 }, baseOpts)));
            }
            if (typeof window.MouseEvent === 'function') {
              sendBtn.dispatchEvent(new window.MouseEvent('mousedown', Object.assign({ buttons: 1 }, baseOpts)));
              sendBtn.dispatchEvent(new window.MouseEvent('mouseup', Object.assign({ buttons: 0 }, baseOpts)));
            }
          } catch (_) {}
          if (typeof sendBtn.click === 'function') sendBtn.click();
          sent = true;
        } else if (typeof window.KeyboardEvent === 'function') {
          const keyOpts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
          for (const kt of ['keydown', 'keypress', 'keyup']) {
            try { el.dispatchEvent(new window.KeyboardEvent(kt, keyOpts)); } catch (_) {}
          }
          sent = true;
        }
      } catch (_) {}

      return { filled: filledOk, sent };
    } catch (err) {
      return { filled: false, sent: false, reason: String(err && err.message || 'exception') };
    }
  }

  /**
   * Installs (once) and flushes a lightweight MAIN-world hidden-tab requestAnimationFrame bridge.
   * Chrome suspends native rAF (0 FPS) in hidden/minimized tabs, which stalls Angular/Gemini UI mounts
   * (MCP Allow dialogs, Continue chips, Stop-button removal) until the user focuses the tab.
   * When document.hidden && dataset.gmahBgActive === '1', queued rAF callbacks run via timer fallback
   * AND via SW executeScript flushes — each callback runs at most once, with zero overhead when visible.
   */
  function mainWorldInstallOrFlushHiddenRafBridge() {
    try {
      const w = window;
      const d = document;
      if (!w || !d || typeof w.requestAnimationFrame !== 'function') {
        return { installed: false, flushed: 0 };
      }

      const isBgBridgeEnabled = () => {
        try {
          return Boolean(
            d.hidden === true &&
              d.documentElement &&
              d.documentElement.dataset &&
              d.documentElement.dataset.gmahBgActive === '1' &&
              !(typeof d.documentElement.getAttribute === 'function' && d.documentElement.getAttribute('data-gmah-disabled') === '1')
          );
        } catch (_) {
          return false;
        }
      };

      let bridge = w.__GMAH_RAF_BRIDGE__;
      if (!bridge) {
        const origRaf = w.requestAnimationFrame.bind(w);
        const origCancel =
          typeof w.cancelAnimationFrame === 'function' ? w.cancelAnimationFrame.bind(w) : () => {};
        let seq = 1;
        const pending = new Map(); // id -> { cb, nativeId, timerId }

        const runOne = (id) => {
          const entry = pending.get(id);
          if (!entry) return false;
          pending.delete(id);
          if (entry.nativeId !== null) {
            try { origCancel(entry.nativeId); } catch (_) {}
          }
          if (entry.timerId !== null) {
            try { w.clearTimeout(entry.timerId); } catch (_) {}
          }
          try {
            const ts = w.performance && typeof w.performance.now === 'function' ? w.performance.now() : Date.now();
            entry.cb(ts);
          } catch (_) {}
          return true;
        };

        const flush = () => {
          if (!isBgBridgeEnabled() || pending.size === 0) return 0;
          // Snapshot current IDs so callbacks that re-schedule rAF run on the NEXT flush (never infinite loop)
          const batch = Array.from(pending.keys()).slice(0, 64);
          let ran = 0;
          for (let i = 0; i < batch.length; i++) {
            if (runOne(batch[i])) ran += 1;
          }
          return ran;
        };

        w.requestAnimationFrame = function gmahRequestAnimationFrame(cb) {
          if (typeof cb !== 'function') return origRaf(cb);
          if (!isBgBridgeEnabled()) return origRaf(cb);
          const id = seq++;
          const entry = { cb, nativeId: null, timerId: null };
          pending.set(id, entry);
          try {
            entry.nativeId = origRaf(() => {
              runOne(id);
            });
          } catch (_) {
            entry.nativeId = null;
          }
          try {
            entry.timerId = w.setTimeout(() => {
              if (!isBgBridgeEnabled()) return;
              runOne(id);
            }, 350);
          } catch (_) {
            entry.timerId = null;
          }
          return id;
        };

        w.cancelAnimationFrame = function gmahCancelAnimationFrame(id) {
          const entry = pending.get(id);
          if (entry) {
            pending.delete(id);
            if (entry.nativeId !== null) {
              try { origCancel(entry.nativeId); } catch (_) {}
            }
            if (entry.timerId !== null) {
              try { w.clearTimeout(entry.timerId); } catch (_) {}
            }
            return;
          }
          return origCancel(id);
        };

        bridge = { flush, pendingCount: () => pending.size };
        w.__GMAH_RAF_BRIDGE__ = bridge;
      }

      const flushed = typeof bridge.flush === 'function' ? bridge.flush() : 0;
      return { installed: true, flushed, hidden: Boolean(d.hidden) };
    } catch (err) {
      return { installed: false, flushed: 0, reason: String((err && err.message) || 'exception') };
    }
  }

  function createBackgroundController(chromeApi, timers, clockFn) {
    const api = chromeApi || (typeof chrome !== 'undefined' ? chrome : null);
    const t = Object.assign({ setInterval, clearInterval, setTimeout, clearTimeout }, timers || {});
    const nowFn = typeof clockFn === 'function' ? clockFn : () => Date.now();
    const ports = new Map(); // tabId -> port
    const portMeta = new Map(); // tabId -> { connectedAt, lastPongAt, rotateSent }
    const scheduledTicks = new Map(); // tabId -> { timerId, dueAt }
    const pendingHandoffPayloads = new Map(); // tabId -> payload
    const cdpAttachedTabs = new Map(); // tabId -> { attachedAt, active: true }
    const cdpAttachingTabs = new Set(); // tabId currently awaiting debugger.attach
    const cdpUserCanceledTabs = new Set(); // tabId where user dismissed Chrome debugger infobar
    let heartbeatTimer = null;
    let heartbeatTickCount = 0;
    let settingsLoaded = false;
    let chatOverrides = {};
    let settings = {
      language: 'zh-CN',
      enabled: true,
      backgroundMode: true,
      preventTabDiscard: true,
      bgStealthKeepalive: true,
      cdpKeepaliveEnabled: false,
      stallAlertEnabled: true,
      autoAllow: true,
      autoContinue: true,
      modelLockEnabled: false,
      handoffMode: 'semi'
    };

    function trBg(key, vars, fallback) {
      if (D && typeof D.t === 'function') {
        return D.t(settings.language, key, vars);
      }
      return fallback || key;
    }

    function applyRawSettings(raw) {
      if (!raw || typeof raw !== 'object') return;
      settings = {
        language:
          D && typeof D.resolveLanguage === 'function'
            ? D.resolveLanguage(raw.language)
            : typeof raw.language === 'string'
              ? raw.language
              : 'zh-CN',
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
        backgroundMode: typeof raw.backgroundMode === 'boolean' ? raw.backgroundMode : true,
        preventTabDiscard:
          typeof raw.preventTabDiscard === 'boolean' ? raw.preventTabDiscard : true,
        bgStealthKeepalive:
          typeof raw.bgStealthKeepalive === 'boolean' ? raw.bgStealthKeepalive : true,
        cdpKeepaliveEnabled:
          typeof raw.cdpKeepaliveEnabled === 'boolean' ? raw.cdpKeepaliveEnabled : false,
        stallAlertEnabled:
          typeof raw.stallAlertEnabled === 'boolean' ? raw.stallAlertEnabled : true,
        autoAllow:
          typeof raw.autoAllow === 'boolean' ? raw.autoAllow : true,
        autoContinue:
          typeof raw.autoContinue === 'boolean' ? raw.autoContinue : true,
        modelLockEnabled:
          typeof raw.modelLockEnabled === 'boolean' ? raw.modelLockEnabled : false,
        handoffMode:
          raw.handoffMode === 'off' || raw.handoffMode === 'semi' || raw.handoffMode === 'auto'
            ? raw.handoffMode
            : 'semi'
      };
    }

    function applyRawChatOverrides(raw) {
      if (D && typeof D.sanitizeChatOverridesMap === 'function') {
        chatOverrides = D.sanitizeChatOverridesMap(raw);
      } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        chatOverrides = Object.assign({}, raw);
      } else {
        chatOverrides = {};
      }
    }

    function isAnyBackgroundActive() {
      if (settings.enabled && settings.backgroundMode) return true;
      if (!chatOverrides || typeof chatOverrides !== 'object') return false;
      for (const key of Object.keys(chatOverrides)) {
        const ov = chatOverrides[key];
        if (!ov || typeof ov !== 'object' || ov.emergencyStopped === true) continue;
        const effEnabled = typeof ov.enabled === 'boolean' ? ov.enabled : settings.enabled;
        const effBg = typeof ov.backgroundMode === 'boolean' ? ov.backgroundMode : settings.backgroundMode;
        if (effEnabled && effBg) return true;
      }
      return false;
    }

    function isTabEnabled(tabUrl) {
      if (typeof tabUrl === 'string' && tabUrl && D && typeof D.extractConversationKey === 'function') {
        const chatKey = D.extractConversationKey(tabUrl);
        if (chatKey && chatOverrides && chatOverrides[chatKey]) {
          const ov = chatOverrides[chatKey];
          if (ov.emergencyStopped === true) return false;
          return typeof ov.enabled === 'boolean' ? ov.enabled : Boolean(settings.enabled);
        }
        return Boolean(settings.enabled);
      }
      if (settings.enabled) return true;
      if (chatOverrides && typeof chatOverrides === 'object') {
        for (const key of Object.keys(chatOverrides)) {
          const ov = chatOverrides[key];
          if (ov && typeof ov === 'object' && ov.emergencyStopped !== true && ov.enabled === true) {
            return true;
          }
        }
      }
      return false;
    }

    function isTabAutoAllowEnabled(tabUrl) {
      if (!isTabEnabled(tabUrl)) return false;
      if (typeof tabUrl === 'string' && tabUrl && D && typeof D.extractConversationKey === 'function') {
        const chatKey = D.extractConversationKey(tabUrl);
        if (chatKey && chatOverrides && chatOverrides[chatKey]) {
          const ov = chatOverrides[chatKey];
          if (typeof ov.autoAllow === 'boolean') return ov.autoAllow;
        }
      }
      return settings.autoAllow !== false;
    }

    function isTabAutoContinueEnabled(tabUrl) {
      if (!isTabEnabled(tabUrl)) return false;
      if (typeof tabUrl === 'string' && tabUrl && D && typeof D.extractConversationKey === 'function') {
        const chatKey = D.extractConversationKey(tabUrl);
        if (chatKey && chatOverrides && chatOverrides[chatKey]) {
          const ov = chatOverrides[chatKey];
          if (typeof ov.autoContinue === 'boolean') return ov.autoContinue;
        }
      }
      return settings.autoContinue !== false;
    }

    function isTabModelLockEnabled(tabUrl) {
      if (!isTabEnabled(tabUrl)) return false;
      if (typeof tabUrl === 'string' && tabUrl && D && typeof D.extractConversationKey === 'function') {
        const chatKey = D.extractConversationKey(tabUrl);
        if (chatKey && chatOverrides && chatOverrides[chatKey]) {
          const ov = chatOverrides[chatKey];
          if (typeof ov.modelLockEnabled === 'boolean') return ov.modelLockEnabled;
        }
      }
      return Boolean(settings.modelLockEnabled);
    }

    function isTabHandoffEnabled(tabUrl) {
      if (!isTabEnabled(tabUrl)) return false;
      if (typeof tabUrl === 'string' && tabUrl && D && typeof D.extractConversationKey === 'function') {
        const chatKey = D.extractConversationKey(tabUrl);
        if (chatKey && chatOverrides && chatOverrides[chatKey]) {
          const ov = chatOverrides[chatKey];
          if (ov.handoffMode === 'off' || ov.handoffMode === 'semi' || ov.handoffMode === 'auto') {
            return ov.handoffMode !== 'off';
          }
        }
      }
      return settings.handoffMode !== 'off';
    }

    function savePendingHandoffPayload(tabId, payload) {
      if (!payload || typeof payload !== 'object') return false;
      const key = typeof tabId === 'number' ? tabId : 'latest';
      pendingHandoffPayloads.set(key, payload);
      if (api && api.storage && api.storage.session && typeof api.storage.session.set === 'function') {
        try {
          api.storage.session.set({ gmah_pending_handoff_v1: { tabId: key, payload } }, () => {
            void (api.runtime && api.runtime.lastError);
          });
        } catch (_) {}
      }
      return true;
    }

    function takePendingHandoffPayload(tabId, cb) {
      const now = nowFn();
      const key = typeof tabId === 'number' ? tabId : 'latest';
      const mem = pendingHandoffPayloads.get(key) || (key !== 'latest' ? pendingHandoffPayloads.get('latest') : null);
      if (mem) {
        pendingHandoffPayloads.delete(key);
        if (key !== 'latest') pendingHandoffPayloads.delete('latest');
        if (api && api.storage && api.storage.session && typeof api.storage.session.remove === 'function') {
          try {
            api.storage.session.remove(['gmah_pending_handoff_v1'], () => {
              void (api.runtime && api.runtime.lastError);
            });
          } catch (_) {}
        }
        const valid = !mem.expiresAt || now <= mem.expiresAt ? mem : null;
        if (typeof cb === 'function') cb(valid);
        return;
      }
      if (api && api.storage && api.storage.session && typeof api.storage.session.get === 'function') {
        try {
          api.storage.session.get(['gmah_pending_handoff_v1'], (res) => {
            void (api.runtime && api.runtime.lastError);
            const entry = res && res.gmah_pending_handoff_v1;
            const rawPayload = entry && entry.payload ? entry.payload : entry;
            const matchesTab = !entry || entry.tabId === undefined || entry.tabId === 'latest' || entry.tabId === key;
            if (rawPayload && matchesTab && (!rawPayload.expiresAt || now <= rawPayload.expiresAt)) {
              if (typeof api.storage.session.remove === 'function') {
                try {
                  api.storage.session.remove(['gmah_pending_handoff_v1'], () => {
                    void (api.runtime && api.runtime.lastError);
                  });
                } catch (_) {}
              }
              if (typeof cb === 'function') cb(rawPayload);
              return;
            }
            if (typeof cb === 'function') cb(null);
          });
          return;
        } catch (_) {}
      }
      if (typeof cb === 'function') cb(null);
    }

    function isTabBackgroundActive(tabUrl) {
      if (typeof tabUrl === 'string' && tabUrl && D && typeof D.extractConversationKey === 'function') {
        const chatKey = D.extractConversationKey(tabUrl);
        if (chatKey && chatOverrides && chatOverrides[chatKey]) {
          const ov = chatOverrides[chatKey];
          if (ov.emergencyStopped === true) return false;
          const effEnabled = typeof ov.enabled === 'boolean' ? ov.enabled : settings.enabled;
          const effBg = typeof ov.backgroundMode === 'boolean' ? ov.backgroundMode : settings.backgroundMode;
          return Boolean(effEnabled && effBg);
        }
        return Boolean(settings.enabled && settings.backgroundMode);
      }
      return isAnyBackgroundActive();
    }

    function loadSettings(cb) {
      if (!api || !api.storage || !api.storage.local) {
        settingsLoaded = true;
        if (cb) cb(settings);
        return;
      }
      api.storage.local.get([STORAGE_KEY, CHAT_OVERRIDES_KEY], (res) => {
        const raw = res && res[STORAGE_KEY];
        applyRawSettings(raw);
        if (res && Object.prototype.hasOwnProperty.call(res, CHAT_OVERRIDES_KEY)) {
          applyRawChatOverrides(res[CHAT_OVERRIDES_KEY]);
        }
        settingsLoaded = true;
        if (cb) cb(settings);
      });
    }

    function withLoadedSettings(cb) {
      if (settingsLoaded) {
        cb(settings);
      } else {
        loadSettings(cb);
      }
    }

    function applyDiscardProtection(tabId, tabUrl) {
      if (!api || !api.tabs || typeof api.tabs.update !== 'function') return;
      if (typeof tabId !== 'number') return;
      const resolvedUrl = tabUrl || (portMeta.has(tabId) && portMeta.get(tabId).url) || null;
      const shouldProtect = Boolean(
        isTabBackgroundActive(resolvedUrl) && settings.preventTabDiscard
      );
      try {
        const res = api.tabs.update(tabId, { autoDiscardable: !shouldProtect }, () => {
          // Consume chrome.runtime.lastError if tab closed
          void (api.runtime && api.runtime.lastError);
        });
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch (_) {
        // Ignore transient tab errors
      }
    }

    function injectIntoTab(tabId, onDone) {
      if (!api || !api.scripting || typeof api.scripting.executeScript !== 'function') {
        if (onDone) onDone(false);
        return;
      }
      if (typeof tabId !== 'number') {
        if (onDone) onDone(false);
        return;
      }
      try {
        if (typeof api.scripting.insertCSS === 'function') {
          const cssRes = api.scripting.insertCSS(
            { target: { tabId }, files: ['hud.css'] },
            () => {
              void (api.runtime && api.runtime.lastError);
            }
          );
          if (cssRes && typeof cssRes.catch === 'function') {
            cssRes.catch(() => {});
          }
        }
        const jsRes = api.scripting.executeScript(
          {
            target: { tabId },
            files: [
              'defaults.js',
              'src/dom-cache.js',
              'src/keepalive.js',
              'src/dom-queries.js',
              'src/model-guard.js',
              'src/recovery-flows.js',
              'src/handoff-flow.js',
              'hud.js',
              'content.js'
            ]
          },
          () => {
            const hadErr = Boolean(api.runtime && api.runtime.lastError);
            if (onDone) onDone(!hadErr);
          }
        );
        if (jsRes && typeof jsRes.catch === 'function') {
          jsRes.catch(() => {
            if (onDone) onDone(false);
          });
        }
      } catch (_) {
        if (onDone) onDone(false);
      }
    }

    function ensureTabInjected(tabId) {
      if (api && api.tabs && typeof api.tabs.sendMessage === 'function') {
        try {
          const res = api.tabs.sendMessage(
            tabId,
            { type: 'GMAH_GET_STATE' },
            () => {
              const hadErr = Boolean(api.runtime && api.runtime.lastError);
              if (hadErr) {
                injectIntoTab(tabId);
              }
            }
          );
          if (res && typeof res.catch === 'function') {
            res.catch(() => {});
          }
          return;
        } catch (_) {
          // Fall through to direct injection
        }
      }
      injectIntoTab(tabId);
    }

    function syncAllGeminiTabs(sendTick, autoInject) {
      if (!api || !api.tabs || typeof api.tabs.query !== 'function') return;
      try {
        api.tabs.query({ url: GEMINI_URL_PATTERN }, (tabs) => {
          if (api.runtime && api.runtime.lastError) return;
          if (!Array.isArray(tabs)) return;
          const bgActive = isAnyBackgroundActive();
          for (const tab of tabs) {
            if (!tab || typeof tab.id !== 'number') continue;
            if (tab.url && !isGeminiUrl(tab.url)) continue;
            applyDiscardProtection(tab.id, tab.url);
            syncCdpForTab(tab.id, tab.url);
            if (tab.discarded) continue;
            const tabBgActive = tab.url ? isTabBackgroundActive(tab.url) : bgActive;
            if (sendTick && tabBgActive) {
              // If no active port yet (e.g. after SW restart or background throttle), wake renderer first
              if (!ports.has(tab.id)) {
                wakeTabRenderer(tab.id);
              }
              // pingTab already probes via port or sendMessage and falls back to injectIntoTab if missing
              pingTab(tab.id, 'alarm');
            } else if (autoInject && !ports.has(tab.id)) {
              if (
                tabBgActive &&
                api.tabs &&
                typeof api.tabs.sendMessage === 'function'
              ) {
                // Wake unattached background tab via tabs.sendMessage (also auto-injects if missing)
                pingTab(tab.id, 'resync');
              } else {
                ensureTabInjected(tab.id);
              }
            }
          }
        });
      } catch (_) {
        // Ignore
      }
    }

    function pingTab(tabId, source) {
      if (!isAnyBackgroundActive()) return;
      const meta = portMeta.get(tabId);
      if (meta && meta.url && !isTabBackgroundActive(meta.url)) return;
      const port = ports.get(tabId);
      if (port) {
        try {
          port.postMessage({ type: 'GMAH_BG_TICK', source, ts: nowFn() });
          return;
        } catch (_) {
          ports.delete(tabId);
          portMeta.delete(tabId);
        }
      }
      if (api && api.tabs && typeof api.tabs.sendMessage === 'function') {
        try {
          const res = api.tabs.sendMessage(
            tabId,
            { type: 'GMAH_BG_TICK', source, ts: nowFn() },
            () => {
              const hadErr = Boolean(api.runtime && api.runtime.lastError);
              if (hadErr && source !== 'post_inject') {
                injectIntoTab(tabId, (ok) => {
                  if (ok) pingTab(tabId, 'post_inject');
                });
              }
            }
          );
          if (res && typeof res.catch === 'function') {
            res.catch(() => {});
          }
        } catch (_) {
          // Tab might still be loading
        }
      }
    }

    function keepServiceWorkerAlive() {
      if (!api) return;
      try {
        if (api.runtime && typeof api.runtime.getPlatformInfo === 'function') {
          api.runtime.getPlatformInfo(() => {
            void (api.runtime && api.runtime.lastError);
          });
        } else if (api.storage && api.storage.local && typeof api.storage.local.get === 'function') {
          api.storage.local.get([STORAGE_KEY], () => {
            void (api.runtime && api.runtime.lastError);
          });
        }
      } catch (_) {
        // Ignore transient SW keepalive errors
      }
    }

    function persistScheduledTicks() {
      if (!api || !api.storage || !api.storage.session || typeof api.storage.session.set !== 'function') return;
      try {
        const rows = [];
        for (const [tabId, entry] of scheduledTicks.entries()) {
          if (typeof tabId === 'number' && entry && typeof entry.dueAt === 'number') {
            rows.push([tabId, { dueAt: entry.dueAt, source: entry.source || 'scheduled' }]);
          }
        }
        api.storage.session.set({ gmah_scheduled_ticks: rows }, () => {
          void (api.runtime && api.runtime.lastError);
        });
      } catch (_) {}
    }

    function clearScheduledTick(tabId) {
      const entry = scheduledTicks.get(tabId);
      if (entry) {
        try {
          t.clearTimeout(entry.timerId);
        } catch (_) {}
        scheduledTicks.delete(tabId);
        persistScheduledTicks();
      }
    }

    function clearAllScheduledTicks() {
      for (const tabId of Array.from(scheduledTicks.keys())) {
        clearScheduledTick(tabId);
      }
      persistScheduledTicks();
    }

    function scheduleDelayedTick(tabId, delayMs, source) {
      if (typeof tabId !== 'number') return false;
      if (!isAnyBackgroundActive()) return false;
      const numericDelay = Number(delayMs);
      const clamped = Number.isFinite(numericDelay)
        ? Math.min(MAX_SCHEDULED_TICK_MS, Math.max(MIN_SCHEDULED_TICK_MS, Math.round(numericDelay)))
        : 1000;
      const now = nowFn();
      const dueAt = now + clamped;
      const existing = scheduledTicks.get(tabId);
      if (existing && existing.dueAt <= dueAt + 120) {
        return true;
      }
      if (existing) {
        clearScheduledTick(tabId);
      }
      const tickSource = source || 'scheduled';
      const timerId = t.setTimeout(() => {
        scheduledTicks.delete(tabId);
        persistScheduledTicks();
        withLoadedSettings(() => {
          if (isAnyBackgroundActive()) {
            const meta = portMeta.get(tabId);
            if (meta && meta.url && !isTabBackgroundActive(meta.url)) {
              return;
            }
            if (!meta || nowFn() - meta.lastPongAt >= 3000) {
              wakeTabRenderer(tabId);
            }
            pingTab(tabId, tickSource);
          }
        });
      }, clamped);
      scheduledTicks.set(tabId, { timerId, dueAt, source: tickSource });
      persistScheduledTicks();
      return true;
    }

    function restorePersistedScheduledTicks() {
      if (!api || !api.storage || !api.storage.session || typeof api.storage.session.get !== 'function') return;
      if (!isAnyBackgroundActive()) return;
      try {
        api.storage.session.get(['gmah_scheduled_ticks'], (res) => {
          if (api.runtime && api.runtime.lastError) return;
          if (!isAnyBackgroundActive()) return;
          if (!res || !Array.isArray(res.gmah_scheduled_ticks)) return;
          const now = nowFn();
          const STALE_TICK_MS = 5 * 60 * 1000;
          let changed = false;
          for (const item of res.gmah_scheduled_ticks) {
            if (!Array.isArray(item) || typeof item[0] !== 'number' || !item[1]) {
              changed = true;
              continue;
            }
            const tabId = item[0];
            const dueAt = Number(item[1].dueAt);
            const src = item[1].source || 'restored_tick';
            if (!Number.isFinite(dueAt) || scheduledTicks.has(tabId)) {
              changed = true;
              continue;
            }
            if (dueAt <= now) {
              changed = true;
              if (now - dueAt <= STALE_TICK_MS) {
                pingTab(tabId, src);
              }
            } else {
              scheduleDelayedTick(tabId, dueAt - now, src);
            }
          }
          if (changed) {
            persistScheduledTicks();
          }
        });
      } catch (_) {}
    }

    function wakeTabRenderer(tabId) {
      const meta = portMeta.get(tabId);
      if (meta && meta.url && !isTabBackgroundActive(meta.url)) return;
      if (settings.cdpKeepaliveEnabled && cdpAttachedTabs.has(tabId)) {
        sendCdpKeepaliveCommands(tabId);
      }
      if (!api || !api.scripting || typeof api.scripting.executeScript !== 'function') return;
      if (typeof tabId !== 'number') return;
      try {
        const res = api.scripting.executeScript(
          {
            target: { tabId },
            world: 'MAIN',
            func: mainWorldInstallOrFlushHiddenRafBridge
          },
          () => {
            void (api.runtime && api.runtime.lastError);
          }
        );
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {}
    }

    function sendCdpCommand(tabId, method, params, cb) {
      if (!api || !api.debugger || typeof api.debugger.sendCommand !== 'function') {
        if (typeof cb === 'function') cb(false, null, 'debugger_unavailable');
        return;
      }
      try {
        const res = api.debugger.sendCommand({ tabId }, method, params || {}, (result) => {
          const err = api.runtime && api.runtime.lastError;
          if (typeof cb === 'function') {
            cb(!err, result || null, err ? err.message || 'cdp_error' : null);
          }
        });
        if (res && typeof res.then === 'function') {
          res.then(
            (r) => {
              if (typeof cb === 'function') cb(true, r || null, null);
            },
            (e) => {
              if (typeof cb === 'function') cb(false, null, (e && e.message) || 'cdp_rejected');
            }
          );
        }
      } catch (e) {
        if (typeof cb === 'function') cb(false, null, (e && e.message) || 'cdp_exception');
      }
    }

    function sendCdpKeepaliveCommands(tabId) {
      if (!cdpAttachedTabs.has(tabId)) return;
      // Lock Blink page lifecycle to 'active' and emulate focused state so background/minimized
      // tabs never throttle timers, pause rAF, or suspend Gemini's Angular UI rendering.
      sendCdpCommand(tabId, 'Page.setWebLifecycleState', { state: 'active' });
      sendCdpCommand(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true });
    }

    function notifyTabCdpState(tabId, state) {
      const port = ports.get(tabId);
      if (port) {
        try {
          port.postMessage({ type: 'GMAH_CDP_STATE', state });
          return;
        } catch (_) {}
      }
      if (api && api.tabs && typeof api.tabs.sendMessage === 'function') {
        try {
          const res = api.tabs.sendMessage(tabId, { type: 'GMAH_CDP_STATE', state }, () => {
            void (api.runtime && api.runtime.lastError);
          });
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch (_) {}
      }
    }

    let debuggerDetachRegistered = false;

    function ensureDebuggerDetachListener() {
      if (debuggerDetachRegistered) return;
      if (api && api.debugger && api.debugger.onDetach && typeof api.debugger.onDetach.addListener === 'function') {
        try {
          api.debugger.onDetach.addListener(handleDebuggerDetached);
          debuggerDetachRegistered = true;
        } catch (_) {}
      }
    }

    function checkDebuggerPermission(cb) {
      if (!api || !api.debugger || typeof api.debugger.attach !== 'function') {
        if (typeof cb === 'function') cb(false);
        return;
      }
      if (api.permissions && typeof api.permissions.contains === 'function') {
        try {
          api.permissions.contains({ permissions: ['debugger'] }, (granted) => {
            const err = api.runtime && api.runtime.lastError;
            const ok = Boolean(!err && granted);
            if (ok) ensureDebuggerDetachListener();
            if (typeof cb === 'function') cb(ok);
          });
          return;
        } catch (_) {}
      }
      ensureDebuggerDetachListener();
      if (typeof cb === 'function') cb(true);
    }

    function attachCdpToTab(tabId, opts, cb) {
      const options = opts && typeof opts === 'object' ? opts : {};
      const done = typeof cb === 'function' ? cb : () => {};
      if (typeof tabId !== 'number') {
        done({ ok: false, state: 'off', reason: 'invalid_tab' });
        return;
      }
      if (!options.force && cdpUserCanceledTabs.has(tabId)) {
        done({ ok: false, state: 'off', reason: 'user_canceled' });
        return;
      }
      if (cdpAttachedTabs.has(tabId)) {
        sendCdpKeepaliveCommands(tabId);
        done({ ok: true, state: 'active' });
        return;
      }
      if (cdpAttachingTabs.has(tabId)) {
        done({ ok: true, state: 'attaching' });
        return;
      }
      checkDebuggerPermission((granted) => {
        if (!granted) {
          notifyTabCdpState(tabId, 'permission_needed');
          done({ ok: false, state: 'permission_needed', reason: 'permission_needed' });
          return;
        }
        cdpAttachingTabs.add(tabId);
        try {
          api.debugger.attach({ tabId }, '1.3', () => {
            cdpAttachingTabs.delete(tabId);
            const err = api.runtime && api.runtime.lastError;
            if (err) {
              const msg = String(err.message || '');
              if (/another debugger|already attached/i.test(msg)) {
                cdpAttachedTabs.set(tabId, { attachedAt: nowFn(), active: true });
                sendCdpKeepaliveCommands(tabId);
                notifyTabCdpState(tabId, 'active');
                done({ ok: true, state: 'active' });
                return;
              }
              notifyTabCdpState(tabId, 'off');
              done({ ok: false, state: 'off', error: msg || 'attach_failed' });
              return;
            }
            cdpUserCanceledTabs.delete(tabId);
            const metaNow = portMeta.get(tabId);
            const resolvedTabUrl = options.tabUrl || (metaNow && metaNow.url) || null;
            if (!settings.cdpKeepaliveEnabled || !isTabBackgroundActive(resolvedTabUrl)) {
              cdpAttachedTabs.set(tabId, { attachedAt: nowFn(), active: true });
              detachCdpFromTab(tabId, () => {
                done({ ok: false, state: 'off', reason: 'disabled_during_attach' });
              });
              return;
            }
            cdpAttachedTabs.set(tabId, { attachedAt: nowFn(), active: true });
            sendCdpCommand(tabId, 'Page.enable', {}, () => {
              if (cdpAttachedTabs.has(tabId)) {
                sendCdpKeepaliveCommands(tabId);
              }
            });
            notifyTabCdpState(tabId, 'active');
            done({ ok: true, state: 'active' });
          });
        } catch (e) {
          cdpAttachingTabs.delete(tabId);
          done({ ok: false, state: 'off', error: String((e && e.message) || 'attach_exception') });
        }
      });
    }

    function detachCdpFromTab(tabId, cb) {
      const done = typeof cb === 'function' ? cb : () => {};
      if (typeof tabId !== 'number') {
        done({ ok: true, state: 'off' });
        return;
      }
      const wasAttached = cdpAttachedTabs.has(tabId);
      cdpAttachedTabs.delete(tabId);
      cdpAttachingTabs.delete(tabId);
      if (!wasAttached || !api || !api.debugger || typeof api.debugger.detach !== 'function') {
        notifyTabCdpState(tabId, 'off');
        done({ ok: true, state: 'off' });
        return;
      }
      try {
        sendCdpCommand(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: false }, () => {
          try {
            api.debugger.detach({ tabId }, () => {
              void (api.runtime && api.runtime.lastError);
              notifyTabCdpState(tabId, 'off');
              done({ ok: true, state: 'off' });
            });
          } catch (_) {
            notifyTabCdpState(tabId, 'off');
            done({ ok: true, state: 'off' });
          }
        });
      } catch (_) {
        notifyTabCdpState(tabId, 'off');
        done({ ok: true, state: 'off' });
      }
    }

    function detachAllCdpTabs() {
      for (const tabId of Array.from(cdpAttachedTabs.keys())) {
        detachCdpFromTab(tabId);
      }
    }

    function syncCdpForTab(tabId, tabUrl) {
      if (typeof tabId !== 'number') return;
      const shouldAttach = Boolean(settings.cdpKeepaliveEnabled && isTabBackgroundActive(tabUrl));
      if (shouldAttach) {
        attachCdpToTab(tabId, { force: false, tabUrl });
      } else if (cdpAttachedTabs.has(tabId)) {
        detachCdpFromTab(tabId);
      }
    }

    function executeCdpTrustedClick(tabId, x, y, cb) {
      if (!cdpAttachedTabs.has(tabId)) {
        if (typeof cb === 'function') cb(false);
        return;
      }
      const cx = Math.round(Number(x));
      const cy = Math.round(Number(y));
      if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx < 0 || cy < 0) {
        if (typeof cb === 'function') cb(false);
        return;
      }
      sendCdpCommand(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy, button: 'none', clickCount: 0 }, () => {
        sendCdpCommand(
          tabId,
          'Input.dispatchMouseEvent',
          { type: 'mousePressed', x: cx, y: cy, button: 'left', buttons: 1, clickCount: 1 },
          (okDown) => {
            if (!okDown) {
              if (typeof cb === 'function') cb(false);
              return;
            }
            sendCdpCommand(
              tabId,
              'Input.dispatchMouseEvent',
              { type: 'mouseReleased', x: cx, y: cy, button: 'left', buttons: 0, clickCount: 1 },
              (okUp) => {
                if (typeof cb === 'function') cb(Boolean(okUp));
              }
            );
          }
        );
      });
    }

    function executeMainWorldClick(tabId, token, attempt, sendResponse, kind, guardOpts) {
      if (
        !api ||
        !api.scripting ||
        typeof api.scripting.executeScript !== 'function' ||
        typeof tabId !== 'number' ||
        typeof token !== 'string' ||
        !token
      ) {
        if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'unavailable' });
        return;
      }
      const safeGuardOpts = guardOpts && typeof guardOpts === 'object' ? guardOpts : null;
      const runScriptClick = () => {
        try {
          const res = api.scripting.executeScript(
            {
              target: { tabId },
              world: 'MAIN',
              func: mainWorldClickByToken,
              args: [token, Number(attempt) || 2, typeof kind === 'string' ? kind : '', safeGuardOpts]
            },
            (results) => {
              const err = api.runtime && api.runtime.lastError;
              if (typeof sendResponse === 'function') {
                if (err) {
                  sendResponse({ ok: false, error: err.message || 'execute_failed' });
                } else {
                  const payload = Array.isArray(results) && results[0] ? results[0].result : null;
                  sendResponse({ ok: true, result: payload });
                }
              }
            }
          );
          if (res && typeof res.catch === 'function') {
            res.catch(() => {
              if (typeof sendResponse === 'function') sendResponse({ ok: false, error: 'rejected' });
            });
          }
        } catch (_) {
          if (typeof sendResponse === 'function') sendResponse({ ok: false, error: 'exception' });
        }
      };

      // Mode 2 (CDP Kernel Attached): locate target coordinates in MAIN world and dispatch
      // native trusted browser input events (`isTrusted: true`). Automatically falls back to
      // mainWorldClickByToken if target rect is 0x0 or CDP input fails.
      if (cdpAttachedTabs.has(tabId)) {
        try {
          const locRes = api.scripting.executeScript(
            {
              target: { tabId },
              world: 'MAIN',
              func: mainWorldLocateClickTargetByToken,
              args: [token, typeof kind === 'string' ? kind : '', safeGuardOpts]
            },
            (results) => {
              const err = api.runtime && api.runtime.lastError;
              const loc = !err && Array.isArray(results) && results[0] ? results[0].result : null;
              if (loc && loc.blocked) {
                if (typeof sendResponse === 'function') {
                  sendResponse({ ok: true, result: { clicked: false, reason: loc.reason || 'blocked' } });
                }
                return;
              }
              if (loc && loc.found && loc.hasCoords) {
                executeCdpTrustedClick(tabId, loc.x, loc.y, (cdpOk) => {
                  if (cdpOk) {
                    if (typeof sendResponse === 'function') {
                      sendResponse({ ok: true, result: { clicked: true, method: 'cdp_trusted' } });
                    }
                  } else {
                    runScriptClick();
                  }
                });
                return;
              }
              runScriptClick();
            }
          );
          if (locRes && typeof locRes.catch === 'function') {
            locRes.catch(() => runScriptClick());
          }
          return;
        } catch (_) {}
      }

      runScriptClick();
    }

    function executeMainWorldFillPrompt(tabId, token, text, autoSend, sendResponse, guardOpts) {
      if (
        !api ||
        !api.scripting ||
        typeof api.scripting.executeScript !== 'function' ||
        typeof tabId !== 'number' ||
        typeof text !== 'string' ||
        !text.trim()
      ) {
        if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'unavailable' });
        return;
      }
      try {
        const safeGuardOpts = guardOpts && typeof guardOpts === 'object' ? guardOpts : null;
        const res = api.scripting.executeScript(
          {
            target: { tabId },
            world: 'MAIN',
            func: mainWorldFillPromptByToken,
            args: [typeof token === 'string' ? token : '', text, Boolean(autoSend), safeGuardOpts]
          },
          (results) => {
            const err = api.runtime && api.runtime.lastError;
            if (typeof sendResponse === 'function') {
              if (err) {
                sendResponse({ ok: false, error: err.message || 'execute_failed' });
              } else {
                const payload = Array.isArray(results) && results[0] ? results[0].result : null;
                sendResponse({ ok: true, result: payload });
              }
            }
          }
        );
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            if (typeof sendResponse === 'function') sendResponse({ ok: false, error: 'rejected' });
          });
        }
      } catch (_) {
        if (typeof sendResponse === 'function') sendResponse({ ok: false, error: 'exception' });
      }
    }

    let standalonePopupWindowId = null;

    function openStandaloneSettingsWindow(tab, sendResponse, opts) {
      const tabIdParam = tab && typeof tab.id === 'number' ? `&tabId=${tab.id}` : '';
      const focusParam = opts && typeof opts.focus === 'string' && opts.focus ? `&focus=${encodeURIComponent(opts.focus)}` : '';
      const relUrl = `popup.html?standalone=1${tabIdParam}${focusParam}`;
      const url =
        api && api.runtime && typeof api.runtime.getURL === 'function'
          ? api.runtime.getURL(relUrl)
          : relUrl;
      if (!api || !api.windows || typeof api.windows.create !== 'function') {
        if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'windows_unavailable' });
        return;
      }
      const createWin = (pos) => {
        const createOpts = Object.assign(
          { url, type: 'popup', width: 700, height: 680, focused: true },
          pos || {}
        );
        try {
          const res = api.windows.create(
            createOpts,
            (win) => {
              const err = api.runtime && api.runtime.lastError;
              if (!err && win && typeof win.id === 'number') {
                standalonePopupWindowId = win.id;
              }
              if (typeof sendResponse === 'function') {
                sendResponse(err ? { ok: false, error: err.message || 'create_failed' } : { ok: true, method: 'window' });
              }
            }
          );
          if (res && typeof res.catch === 'function') {
            res.catch(() => {
              if (typeof sendResponse === 'function') sendResponse({ ok: false, error: 'create_rejected' });
            });
          }
        } catch (_) {
          if (typeof sendResponse === 'function') sendResponse({ ok: false, error: 'create_exception' });
        }
      };

      const createPositionedWin = () => {
        const winId = tab && typeof tab.windowId === 'number' ? tab.windowId : null;
        if (winId !== null && typeof api.windows.get === 'function') {
          try {
            api.windows.get(winId, (srcWin) => {
              const err = api.runtime && api.runtime.lastError;
              if (
                !err &&
                srcWin &&
                typeof srcWin.left === 'number' &&
                typeof srcWin.top === 'number' &&
                typeof srcWin.width === 'number'
              ) {
                createWin({
                  left: Math.max(0, Math.round(srcWin.left + srcWin.width - 716)),
                  top: Math.max(0, Math.round(srcWin.top + 64))
                });
              } else {
                createWin(null);
              }
            });
            return;
          } catch (_) {}
        }
        createWin(null);
      };

      if (typeof standalonePopupWindowId === 'number' && typeof api.windows.update === 'function') {
        try {
          api.windows.update(standalonePopupWindowId, { focused: true }, (win) => {
            const err = api.runtime && api.runtime.lastError;
            if (!err && win) {
              if (
                api.tabs &&
                typeof api.tabs.query === 'function' &&
                typeof api.tabs.update === 'function'
              ) {
                try {
                  api.tabs.query({ windowId: standalonePopupWindowId }, (popupTabs) => {
                    const qErr = api.runtime && api.runtime.lastError;
                    if (!qErr && Array.isArray(popupTabs) && popupTabs[0] && popupTabs[0].url !== url) {
                      try {
                        api.tabs.update(popupTabs[0].id, { url }, () => {
                          void (api.runtime && api.runtime.lastError);
                        });
                      } catch (_) {}
                    }
                  });
                } catch (_) {}
              }
              if (typeof sendResponse === 'function') sendResponse({ ok: true, method: 'window_reused' });
            } else {
              standalonePopupWindowId = null;
              createPositionedWin();
            }
          });
          return;
        } catch (_) {
          standalonePopupWindowId = null;
        }
      }
      createPositionedWin();
    }

    function openDetailedSettingsPopup(tab, sendResponse, opts) {
      if (!api) {
        if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'unavailable' });
        return;
      }
      // For optional permission prompts (e.g. focus === 'cdp'), always open the standalone window
      // because Chrome's native action popup auto-closes when chrome.permissions.request() opens its dialog!
      if (opts && opts.focus === 'cdp') {
        openStandaloneSettingsWindow(tab, sendResponse, opts);
        return;
      }
      const winId = tab && typeof tab.windowId === 'number' ? tab.windowId : undefined;
      if (api.action && typeof api.action.openPopup === 'function') {
        try {
          const popOpts = typeof winId === 'number' ? { windowId: winId } : undefined;
          const res = popOpts ? api.action.openPopup(popOpts) : api.action.openPopup();
          if (res && typeof res.then === 'function') {
            res.then(
              () => {
                if (typeof sendResponse === 'function') sendResponse({ ok: true, method: 'action_popup' });
              },
              () => {
                openStandaloneSettingsWindow(tab, sendResponse, opts);
              }
            );
            return;
          }
          if (typeof sendResponse === 'function') sendResponse({ ok: true, method: 'action_popup' });
          return;
        } catch (_) {
          // Fall through to standalone settings popup window positioned at top-right
        }
      }
      openStandaloneSettingsWindow(tab, sendResponse, opts);
    }

    function tickConnectedPorts() {
      if (!isAnyBackgroundActive()) {
        stopHeartbeat();
        return;
      }
      if (ports.size === 0) {
        stopHeartbeat();
        return;
      }
      heartbeatTickCount += 1;
      const now = nowFn();
      for (const tabId of Array.from(ports.keys())) {
        const meta = portMeta.get(tabId);
        const port = ports.get(tabId);
        if (meta && meta.url && !isTabBackgroundActive(meta.url)) {
          continue;
        }
        if (meta && port && !meta.rotateSent && now - meta.connectedAt >= PORT_ROTATE_MS) {
          meta.rotateSent = true;
          try {
            port.postMessage({ type: 'GMAH_ROTATE_PORT', ts: now });
            continue;
          } catch (_) {
            ports.delete(tabId);
            portMeta.delete(tabId);
          }
        }
        // Zombie-port watchdog: if tab hasn't returned PONG in >= 5s, wake renderer + poke via tabs.sendMessage
        let wokeThisTick = false;
        if (
          meta &&
          now - meta.lastPongAt >= PONG_TIMEOUT_MS &&
          (!meta.lastRecoveryAt || now - meta.lastRecoveryAt >= PONG_RECOVERY_COOLDOWN_MS)
        ) {
          meta.lastRecoveryAt = now;
          wakeTabRenderer(tabId);
          wokeThisTick = true;
          if (api && api.tabs && typeof api.tabs.sendMessage === 'function') {
            try {
              const res = api.tabs.sendMessage(
                tabId,
                { type: 'GMAH_BG_TICK', source: 'pong_recovery', ts: now },
                () => {
                  const hadErr = Boolean(api.runtime && api.runtime.lastError);
                  if (hadErr) {
                    injectIntoTab(tabId, (ok) => {
                      if (ok) pingTab(tabId, 'post_inject');
                    });
                  }
                }
              );
              if (res && typeof res.catch === 'function') res.catch(() => {});
            } catch (_) {}
          }
        }
        // For hidden tabs with backgroundMode active, flush the MAIN-world hidden-rAF bridge every ~3s
        // so Chrome's 0-FPS rAF pause & 5-min intensive timer throttling cannot stall Gemini UI mounting.
        if (!wokeThisTick && meta && meta.hidden === true && heartbeatTickCount % 2 === 0) {
          wakeTabRenderer(tabId);
        }
        pingTab(tabId, 'heartbeat');
      }
      if (heartbeatTickCount % KEEPALIVE_EVERY_N_TICKS === 0) {
        keepServiceWorkerAlive();
      }
      if (heartbeatTickCount % RESYNC_EVERY_N_TICKS === 0) {
        syncAllGeminiTabs(false, true);
      }
    }

    function startHeartbeat() {
      if (heartbeatTimer !== null) return;
      if (!isAnyBackgroundActive()) return;
      if (ports.size === 0) return;
      heartbeatTickCount = 0;
      heartbeatTimer = t.setInterval(tickConnectedPorts, HEARTBEAT_INTERVAL_MS);
    }

    function stopHeartbeat() {
      if (heartbeatTimer !== null) {
        t.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      heartbeatTickCount = 0;
    }

    function ensureAlarm() {
      if (!api || !api.alarms || typeof api.alarms.create !== 'function') return;
      if (isAnyBackgroundActive()) {
        try {
          api.alarms.create(ALARM_NAME, { periodInMinutes: 0.5 });
        } catch (_) {
          // Older Chromium fallback: 1 minute minimum
          try {
            api.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
          } catch (_) {
            // Ignore
          }
        }
      } else if (typeof api.alarms.clear === 'function') {
        api.alarms.clear(ALARM_NAME);
      }
    }

    const STALL_NOTIF_PREFIX = 'gmah_stall_';
    const BREAKER_NOTIF_PREFIX = 'gmah_breaker_';
    const notifTabMap = new Map(); // notificationId -> tabId
    const breakerBadgeMap = new Map(); // tabId -> { text, color }

    function persistBreakerBadges() {
      if (api && api.storage && api.storage.session && typeof api.storage.session.set === 'function') {
        try {
          const entries = Array.from(breakerBadgeMap.entries());
          api.storage.session.set({ gmah_breaker_badges: entries }, () => {
            void (api.runtime && api.runtime.lastError);
          });
        } catch (_) {}
      }
    }

    if (api && api.storage && api.storage.session && typeof api.storage.session.get === 'function') {
      try {
        api.storage.session.get(['gmah_breaker_badges'], (res) => {
          if (res && Array.isArray(res.gmah_breaker_badges)) {
            for (const [tabId, data] of res.gmah_breaker_badges) {
              if (typeof tabId === 'number' && data && !breakerBadgeMap.has(tabId)) {
                breakerBadgeMap.set(tabId, data);
              }
            }
          }
        });
      } catch (_) {}
    }

    function setTabBadge(tabId, text, bgColor) {
      if (!api || !api.action || typeof api.action.setBadgeText !== 'function') return;
      if (typeof tabId !== 'number') return;
      try {
        const res = api.action.setBadgeText({ tabId, text }, () => {
          void (api.runtime && api.runtime.lastError);
        });
        if (res && typeof res.catch === 'function') res.catch(() => {});
        if (text && typeof api.action.setBadgeBackgroundColor === 'function') {
          const colorRes = api.action.setBadgeBackgroundColor({ tabId, color: bgColor || '#ea4335' }, () => {
            void (api.runtime && api.runtime.lastError);
          });
          if (colorRes && typeof colorRes.catch === 'function') colorRes.catch(() => {});
        }
      } catch (_) {
        // Ignore transient tab badge errors
      }
    }

    function showBreakerAlert(tabId, payload) {
      if (typeof tabId !== 'number') return;
      const reasonCode = (payload && payload.reasonCode) || 'breaker';
      const reason = (payload && payload.reason) || '';
      const isEmergency = reasonCode === 'emergency_stop';
      const isModelError = reasonCode === 'model_unavailable';
      const badgeText = isModelError ? 'ERR' : isEmergency ? '!' : '!!';
      const badgeColor = isEmergency || isModelError ? '#ea4335' : '#fbbc04';
      breakerBadgeMap.set(tabId, { text: badgeText, color: badgeColor });
      persistBreakerBadges();
      setTabBadge(tabId, badgeText, badgeColor);

      const shouldNotify = Boolean(payload && payload.notify && settings.stallAlertEnabled && !isEmergency);
      if (!shouldNotify) return;

      const notifId = `${BREAKER_NOTIF_PREFIX}${tabId}`;
      notifTabMap.set(notifId, tabId);
      if (!api || !api.notifications || typeof api.notifications.create !== 'function') return;
      const iconUrl =
        api.runtime && typeof api.runtime.getURL === 'function'
          ? api.runtime.getURL('icons/icon128.png')
          : 'icons/icon128.png';
      try {
        const title = isModelError
          ? trBg('bgNotifModelErrorTitle', null, 'Gemini 默认模型不可用，已报错停止')
          : trBg('bgNotifBreakerTitle', null, 'Gemini 自动助手已触发安全熔断');
        const message = isModelError
          ? trBg(
              'bgNotifModelErrorMsg',
              { reason: reason || reasonCode },
              `${reason || reasonCode}。点击此处切回对应 Gemini 标签页处理。`
            )
          : trBg(
              'bgNotifBreakerMsg',
              { reason: reason || reasonCode },
              `${reason || reasonCode}。点击此处切回对应 Gemini 标签页查看。`
            );
        const res = api.notifications.create(
          notifId,
          {
            type: 'basic',
            iconUrl,
            title,
            message,
            priority: 2,
            requireInteraction: true
          },
          () => {
            void (api.runtime && api.runtime.lastError);
          }
        );
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {
        // Ignore notification errors
      }
    }

    function clearBreakerAlert(tabId, keepBadge) {
      if (typeof tabId !== 'number') return;
      const notifId = `${BREAKER_NOTIF_PREFIX}${tabId}`;
      notifTabMap.delete(notifId);
      if (!keepBadge) {
        breakerBadgeMap.delete(tabId);
        persistBreakerBadges();
        if (notifTabMap.has(`${STALL_NOTIF_PREFIX}${tabId}`)) {
          setTabBadge(tabId, '!', '#ea4335');
        } else {
          setTabBadge(tabId, '');
        }
      }
      if (!api || !api.notifications || typeof api.notifications.clear !== 'function') return;
      try {
        const res = api.notifications.clear(notifId, () => {
          void (api.runtime && api.runtime.lastError);
        });
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {}
    }

    function clearAllBreakerAlerts(keepBadge) {
      const tabIds = new Set(breakerBadgeMap.keys());
      for (const [notifId, tabId] of notifTabMap.entries()) {
        if (notifId.startsWith(BREAKER_NOTIF_PREFIX)) {
          tabIds.add(tabId);
        }
      }
      for (const tabId of tabIds) {
        clearBreakerAlert(tabId, keepBadge);
      }
    }

    function showStallNotification(tabId, payload) {
      if (typeof tabId !== 'number') return;
      const mins = Math.max(1, Number((payload && payload.minutes) || 5));
      const notifId = `${STALL_NOTIF_PREFIX}${tabId}`;
      notifTabMap.set(notifId, tabId);
      setTabBadge(tabId, '!', '#ea4335');

      if (!api || !api.notifications || typeof api.notifications.create !== 'function') return;
      const iconUrl =
        api.runtime && typeof api.runtime.getURL === 'function'
          ? api.runtime.getURL('icons/icon128.png')
          : 'icons/icon128.png';
      try {
        const res = api.notifications.create(
          notifId,
          {
            type: 'basic',
            iconUrl,
            title: trBg('bgNotifStallTitle', { mins }, `Gemini 连接已超过 ${mins} 分钟`),
            message: trBg(
              'bgNotifStallMsg',
              { mins },
              `检测到该对话连续连接/等待超过 ${mins} 分钟仍无新进展，点击此处立即切回对应标签页检查。`
            ),
            priority: 2,
            requireInteraction: true
          },
          () => {
            void (api.runtime && api.runtime.lastError);
          }
        );
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {
        // Ignore notification errors
      }
    }

    function clearStallNotification(tabId) {
      if (typeof tabId !== 'number') return;
      const notifId = `${STALL_NOTIF_PREFIX}${tabId}`;
      notifTabMap.delete(notifId);
      const activeBreakerBadge = breakerBadgeMap.get(tabId);
      if (activeBreakerBadge) {
        setTabBadge(tabId, activeBreakerBadge.text, activeBreakerBadge.color);
      } else {
        setTabBadge(tabId, '');
      }
      if (!api || !api.notifications || typeof api.notifications.clear !== 'function') return;
      try {
        const res = api.notifications.clear(notifId, () => {
          void (api.runtime && api.runtime.lastError);
        });
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {
        // Ignore
      }
    }

    function clearAllStallNotifications() {
      const stallTabIds = [];
      for (const [notifId, tabId] of notifTabMap.entries()) {
        if (notifId.startsWith(STALL_NOTIF_PREFIX)) {
          stallTabIds.push(tabId);
        }
      }
      for (const tabId of stallTabIds) {
        clearStallNotification(tabId);
      }
    }

    function showTestNotification(sendResponse) {
      if (!api || !api.notifications || typeof api.notifications.create !== 'function') {
        if (typeof sendResponse === 'function') sendResponse({ ok: false, error: 'notifications_unavailable' });
        return;
      }
      const iconUrl =
        api.runtime && typeof api.runtime.getURL === 'function'
          ? api.runtime.getURL('icons/icon128.png')
          : 'icons/icon128.png';
      try {
        const res = api.notifications.create(
          `gmah_test_${Date.now()}`,
          {
            type: 'basic',
            iconUrl,
            title: trBg('bgNotifTestTitle', null, 'KenEasy Gemini MCP 助手 · 桌面通知正常'),
            message: trBg(
              'bgNotifTestMsg',
              null,
              '当 Gemini 连接或等待超时无进展时，系统将弹出此类提醒，点击即可切回对应标签页。'
            ),
            priority: 2
          },
          () => {
            const err = api.runtime && api.runtime.lastError;
            if (typeof sendResponse === 'function') {
              sendResponse(err ? { ok: false, error: err.message || 'failed' } : { ok: true });
            }
          }
        );
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            if (typeof sendResponse === 'function') sendResponse({ ok: false, error: 'failed' });
          });
        }
      } catch (_) {
        if (typeof sendResponse === 'function') sendResponse({ ok: false, error: 'exception' });
      }
    }

    function focusWindowForTab(windowId) {
      if (typeof windowId !== 'number' || !api || !api.windows || typeof api.windows.update !== 'function') {
        return;
      }
      const doFocus = (props) => {
        try {
          const winRes = api.windows.update(windowId, props, () => {
            void (api.runtime && api.runtime.lastError);
          });
          if (winRes && typeof winRes.catch === 'function') winRes.catch(() => {});
        } catch (_) {}
      };

      if (typeof api.windows.get === 'function') {
        try {
          api.windows.get(windowId, (win) => {
            if (api.runtime && api.runtime.lastError) {
              doFocus({ focused: true });
              return;
            }
            const props = { focused: true };
            if (win && win.state === 'minimized') {
              props.state = 'normal';
            }
            doFocus(props);
          });
        } catch (_) {
          doFocus({ focused: true });
        }
      } else {
        doFocus({ focused: true });
      }
    }

    function handleNotificationClicked(notifId) {
      if (typeof notifId !== 'string') return;
      const isStall = notifId.startsWith(STALL_NOTIF_PREFIX);
      const isBreaker = notifId.startsWith(BREAKER_NOTIF_PREFIX);
      if (!isStall && !isBreaker) return;

      const prefix = isStall ? STALL_NOTIF_PREFIX : BREAKER_NOTIF_PREFIX;
      let tabId = notifTabMap.get(notifId);
      if (typeof tabId !== 'number') {
        const parsed = Number(notifId.slice(prefix.length));
        if (Number.isFinite(parsed)) tabId = parsed;
      }
      if (typeof tabId !== 'number') return;

      if (isStall) {
        clearStallNotification(tabId);
      } else {
        clearBreakerAlert(tabId);
      }
      if (!api || !api.tabs) return;
      try {
        if (typeof api.tabs.get === 'function') {
          api.tabs.get(tabId, (tab) => {
            if (api.runtime && api.runtime.lastError) return;
            if (tab && typeof tab.windowId === 'number') {
              focusWindowForTab(tab.windowId);
            }
            if (typeof api.tabs.update === 'function') {
              try {
                const tabRes = api.tabs.update(tabId, { active: true }, () => {
                  void (api.runtime && api.runtime.lastError);
                });
                if (tabRes && typeof tabRes.catch === 'function') tabRes.catch(() => {});
              } catch (_) {}
            }
          });
        } else if (typeof api.tabs.update === 'function') {
          api.tabs.update(tabId, { active: true }, () => {
            void (api.runtime && api.runtime.lastError);
          });
        }
      } catch (_) {
        // Ignore
      }
    }

    function handleTabRemoved(tabId) {
      ports.delete(tabId);
      portMeta.delete(tabId);
      clearScheduledTick(tabId);
      cdpUserCanceledTabs.delete(tabId);
      detachCdpFromTab(tabId);
      if (ports.size === 0) {
        stopHeartbeat();
      }
      clearStallNotification(tabId);
      clearBreakerAlert(tabId);
    }

    function handleDebuggerDetached(source, reason) {
      const tabId = source && typeof source.tabId === 'number' ? source.tabId : null;
      if (tabId === null) return;
      cdpAttachedTabs.delete(tabId);
      cdpAttachingTabs.delete(tabId);
      if (reason === 'canceled_by_user') {
        cdpUserCanceledTabs.add(tabId);
      }
      notifyTabCdpState(tabId, 'off');
    }

    function handleTabActivated() {
      withLoadedSettings(() => {
        if (!isAnyBackgroundActive()) return;
        ensureAlarm();
        keepServiceWorkerAlive();
        if (ports.size > 0 && heartbeatTimer === null) {
          startHeartbeat();
        }
        syncAllGeminiTabs(true, true);
      });
    }

    function handleWindowFocusChanged(windowId) {
      withLoadedSettings(() => {
        if (!isAnyBackgroundActive()) return;
        ensureAlarm();
        keepServiceWorkerAlive();
        if (ports.size > 0 && heartbeatTimer === null) {
          startHeartbeat();
        }
        syncAllGeminiTabs(true, true);
        // When Chrome loses focus or is minimized (WINDOW_ID_NONE === -1), schedule a fast follow-up wake tick
        if (windowId === -1) {
          for (const tabId of ports.keys()) {
            const meta = portMeta.get(tabId);
            if (!meta || !meta.url || isTabBackgroundActive(meta.url)) {
              scheduleDelayedTick(tabId, 1200, 'window_minimized_followup');
            }
          }
        }
      });
    }

    function handleRuntimeMessage(msg, sender, sendResponse) {
      if (!msg || typeof msg !== 'object') return;
      const tabId = sender && sender.tab && sender.tab.id;
      const tabUrl = sender && sender.tab && sender.tab.url;
      if (msg.type === 'GMAH_SCHEDULE_TICK' && typeof tabId === 'number') {
        withLoadedSettings(() => {
          const ok = scheduleDelayedTick(tabId, msg.delayMs, msg.reason || 'scheduled');
          if (typeof sendResponse === 'function') sendResponse({ ok });
        });
        return true;
      } else if (msg.type === 'GMAH_MAIN_WORLD_CLICK' && typeof tabId === 'number') {
        withLoadedSettings(() => {
          const isManualKind = msg.kind === 'stop' || msg.kind === 'stop_confirm';
          const isExplicitManual = Boolean(msg.guardOpts && msg.guardOpts.manual === true);
          const isAllowedHandoff = Boolean(
            msg.guardOpts && msg.guardOpts.handoff === true && (isExplicitManual || isTabHandoffEnabled(tabUrl))
          );
          if (!isManualKind && !isExplicitManual && !isAllowedHandoff && !isTabEnabled(tabUrl)) {
            if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'disabled' });
            return;
          }
          if (msg.kind === 'allow' && !isExplicitManual && !isTabAutoAllowEnabled(tabUrl)) {
            if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'allow_disabled' });
            return;
          }
          const isContinueOrSend = msg.kind === 'continue' || msg.kind === 'send';
          if (!isManualKind && isContinueOrSend && !isExplicitManual && !isAllowedHandoff && !isTabAutoContinueEnabled(tabUrl)) {
            if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'continue_disabled' });
            return;
          }
          const isModelKind =
            msg.kind === 'model_trigger' ||
            msg.kind === 'model_option' ||
            msg.kind === 'thinking_level' ||
            msg.kind === 'thinking_submenu_trigger';
          if (isModelKind && !isExplicitManual && !isTabModelLockEnabled(tabUrl)) {
            if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'model_lock_disabled' });
            return;
          }
          executeMainWorldClick(tabId, msg.token, msg.attempt, sendResponse, msg.kind, msg.guardOpts);
        });
        return true;
      } else if (msg.type === 'GMAH_MAIN_WORLD_FILL_PROMPT' && typeof tabId === 'number') {
        withLoadedSettings(() => {
          const isExplicitManual = Boolean(msg.guardOpts && msg.guardOpts.manual === true);
          const isAllowedHandoff = Boolean(
            msg.guardOpts && msg.guardOpts.handoff === true && (isExplicitManual || isTabHandoffEnabled(tabUrl))
          );
          if (!isExplicitManual && !isAllowedHandoff && !isTabEnabled(tabUrl)) {
            if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'disabled' });
            return;
          }
          if (!isExplicitManual && !isAllowedHandoff && !isTabAutoContinueEnabled(tabUrl)) {
            if (typeof sendResponse === 'function') sendResponse({ ok: false, reason: 'continue_disabled' });
            return;
          }
          executeMainWorldFillPrompt(tabId, msg.token, msg.text, msg.autoSend, sendResponse, msg.guardOpts);
        });
        return true;
      } else if (msg.type === 'GMAH_SAVE_HANDOFF_PAYLOAD') {
        const saved = savePendingHandoffPayload(tabId, msg.payload);
        if (typeof sendResponse === 'function') sendResponse({ ok: saved });
      } else if (msg.type === 'GMAH_CLEAR_HANDOFF_PAYLOAD') {
        const key = typeof tabId === 'number' ? tabId : 'latest';
        pendingHandoffPayloads.delete(key);
        if (key !== 'latest') pendingHandoffPayloads.delete('latest');
        if (api && api.storage && api.storage.session && typeof api.storage.session.remove === 'function') {
          try {
            api.storage.session.remove(['gmah_pending_handoff_v1'], () => {
              void (api.runtime && api.runtime.lastError);
            });
          } catch (_) {}
        }
        if (typeof sendResponse === 'function') sendResponse({ ok: true });
      } else if (msg.type === 'GMAH_TAKE_HANDOFF_PAYLOAD') {
        takePendingHandoffPayload(tabId, (payload) => {
          if (typeof sendResponse === 'function') sendResponse({ ok: true, payload });
        });
        return true;
      } else if (msg.type === 'GMAH_OPEN_POPUP') {
        openDetailedSettingsPopup(sender && sender.tab ? sender.tab : null, sendResponse, {
          focus: typeof msg.focus === 'string' ? msg.focus : ''
        });
        return true;
      } else if (msg.type === 'GMAH_OPEN_GITHUB') {
        const repoUrl = (D && D.GITHUB_REPO_URL) || 'https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper';
        if (api && api.tabs && typeof api.tabs.create === 'function') {
          try {
            api.tabs.create({ url: repoUrl }, () => {
              void (api.runtime && api.runtime.lastError);
              if (typeof sendResponse === 'function') sendResponse({ ok: true });
            });
            return true;
          } catch (_) {}
        }
        if (typeof sendResponse === 'function') sendResponse({ ok: false });
      } else if (msg.type === 'GMAH_TAB_KEEPALIVE' && typeof tabId === 'number') {
        withLoadedSettings(() => {
          const meta = portMeta.get(tabId);
          const resolvedUrl = (typeof msg.url === 'string' && msg.url) || tabUrl || (meta && meta.url) || '';
          if (meta) {
            if (resolvedUrl) meta.url = resolvedUrl;
            if (typeof msg.hidden === 'boolean') meta.hidden = msg.hidden;
          }
          applyDiscardProtection(tabId, resolvedUrl);
          syncCdpForTab(tabId, resolvedUrl);
          ensureAlarm();
          if (isAnyBackgroundActive()) {
            keepServiceWorkerAlive();
            if (ports.size > 0 && heartbeatTimer === null) {
              startHeartbeat();
            }
            if (!ports.has(tabId) && isTabBackgroundActive(resolvedUrl)) {
              pingTab(tabId, 'keepalive_sync');
            }
          } else {
            stopHeartbeat();
            clearAllScheduledTicks();
          }
          if (typeof sendResponse === 'function') {
            sendResponse({
              ok: true,
              connected: ports.has(tabId),
              cdpState: cdpAttachedTabs.has(tabId) ? 'active' : 'off'
            });
          }
        });
        return true;
      } else if (msg.type === 'GMAH_CDP_SYNC') {
        const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : tabId;
        withLoadedSettings(() => {
          if (msg.enabled === false) {
            settings.cdpKeepaliveEnabled = false;
            if (typeof targetTabId === 'number' && !msg.syncAll) {
              detachCdpFromTab(targetTabId, (res) => {
                detachAllCdpTabs();
                if (typeof sendResponse === 'function') sendResponse(res);
              });
            } else {
              detachAllCdpTabs();
              if (typeof sendResponse === 'function') sendResponse({ ok: true, state: 'off' });
            }
            return;
          }
          if (msg.enabled === true) {
            settings.cdpKeepaliveEnabled = true;
            cdpUserCanceledTabs.clear();
            ensureDebuggerDetachListener();
            if (typeof targetTabId === 'number' && !msg.syncAll) {
              if (!isTabBackgroundActive(tabUrl)) {
                detachCdpFromTab(targetTabId, () => {
                  if (typeof sendResponse === 'function') {
                    sendResponse({ ok: false, state: 'off', reason: 'tab_bg_inactive' });
                  }
                });
                return;
              }
              attachCdpToTab(targetTabId, { force: true, tabUrl }, (res) => {
                syncAllGeminiTabs(false, false);
                if (typeof sendResponse === 'function') sendResponse(res);
              });
              return;
            }
            checkDebuggerPermission((granted) => {
              if (!granted) {
                if (typeof sendResponse === 'function') {
                  sendResponse({ ok: false, state: 'permission_needed', reason: 'permission_needed' });
                }
                return;
              }
              if (!api || !api.tabs || typeof api.tabs.query !== 'function') {
                if (typeof sendResponse === 'function') sendResponse({ ok: true, state: 'active', attachedCount: 0 });
                return;
              }
              api.tabs.query({ url: GEMINI_URL_PATTERN }, (tabs) => {
                if (api.runtime && api.runtime.lastError) {
                  if (typeof sendResponse === 'function') sendResponse({ ok: false, state: 'off' });
                  return;
                }
                const allGemini = Array.isArray(tabs)
                  ? tabs.filter((tb) => tb && typeof tb.id === 'number' && !tb.discarded && (!tb.url || isGeminiUrl(tb.url)))
                  : [];
                const list = [];
                for (const tb of allGemini) {
                  if (!tb.url || isTabBackgroundActive(tb.url)) {
                    list.push(tb);
                  } else if (cdpAttachedTabs.has(tb.id)) {
                    detachCdpFromTab(tb.id);
                  }
                }
                if (list.length === 0) {
                  if (typeof sendResponse === 'function') sendResponse({ ok: true, state: 'standby', attachedCount: 0 });
                  return;
                }
                let remaining = list.length;
                let attachedCount = 0;
                let lastErr = '';
                for (const tb of list) {
                  attachCdpToTab(tb.id, { force: true, tabUrl: tb.url }, (res) => {
                    if (res && res.ok) attachedCount += 1;
                    else if (res && res.error) lastErr = res.error;
                    remaining -= 1;
                    if (remaining === 0 && typeof sendResponse === 'function') {
                      sendResponse({
                        ok: attachedCount > 0,
                        state: attachedCount > 0 ? 'active' : 'off',
                        attachedCount,
                        error: attachedCount > 0 ? undefined : (lastErr || undefined)
                      });
                    }
                  });
                }
              });
            });
            return;
          }
          if (typeof targetTabId === 'number') {
            syncCdpForTab(targetTabId, tabUrl);
            if (typeof sendResponse === 'function') {
              sendResponse({ ok: true, state: cdpAttachedTabs.has(targetTabId) ? 'active' : 'off' });
            }
          } else {
            syncAllGeminiTabs(false, false);
            if (typeof sendResponse === 'function') {
              sendResponse({ ok: true, state: cdpAttachedTabs.size > 0 ? 'active' : 'off' });
            }
          }
        });
        return true;
      } else if (msg.type === 'GMAH_CDP_GET_STATE') {
        const targetTabId = typeof msg.tabId === 'number' ? msg.tabId : tabId;
        checkDebuggerPermission((granted) => {
          const attached = typeof targetTabId === 'number' && cdpAttachedTabs.has(targetTabId);
          if (typeof sendResponse === 'function') {
            sendResponse({
              ok: true,
              granted,
              state: attached ? 'active' : granted ? 'off' : 'permission_needed'
            });
          }
        });
        return true;
      } else if (msg.type === 'GMAH_STALL_ALERT' && typeof tabId === 'number') {
        showStallNotification(tabId, msg);
        if (typeof sendResponse === 'function') sendResponse({ ok: true });
      } else if (msg.type === 'GMAH_STALL_CLEAR' && typeof tabId === 'number') {
        clearStallNotification(tabId);
        if (typeof sendResponse === 'function') sendResponse({ ok: true });
      } else if (msg.type === 'GMAH_BREAKER_ALERT' && typeof tabId === 'number') {
        withLoadedSettings(() => {
          showBreakerAlert(tabId, msg);
          if (typeof sendResponse === 'function') sendResponse({ ok: true });
        });
        return true;
      } else if (msg.type === 'GMAH_BREAKER_CLEAR' && typeof tabId === 'number') {
        clearBreakerAlert(tabId);
        if (typeof sendResponse === 'function') sendResponse({ ok: true });
      } else if (msg.type === 'GMAH_CLEAR_ALL_STALL_NOTIFICATIONS') {
        clearAllStallNotifications();
        clearAllBreakerAlerts(true);
        if (typeof sendResponse === 'function') sendResponse({ ok: true });
      } else if (msg.type === 'GMAH_TEST_NOTIFICATION') {
        showTestNotification(sendResponse);
        return true;
      }
    }

    function handleConnect(port) {
      if (!port || port.name !== 'gmah-tab') return;
      const tabId = port.sender && port.sender.tab && port.sender.tab.id;
      if (typeof tabId !== 'number') return;

      ports.set(tabId, port);
      const connectedNow = nowFn();
      const senderUrl = port.sender && port.sender.tab && port.sender.tab.url ? port.sender.tab.url : '';
      portMeta.set(tabId, { connectedAt: connectedNow, lastPongAt: connectedNow, rotateSent: false, url: senderUrl, hidden: false });

      port.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'GMAH_TAB_HELLO') {
          const meta = portMeta.get(tabId);
          if (meta && typeof msg.url === 'string' && msg.url) {
            meta.url = msg.url;
          }
          if (meta && typeof msg.hidden === 'boolean') {
            meta.hidden = msg.hidden;
          }
          if (!msg.stallAlertActive) {
            clearStallNotification(tabId);
          }
          if (
            !msg.breakerTripped &&
            (breakerBadgeMap.has(tabId) || notifTabMap.has(`${BREAKER_NOTIF_PREFIX}${tabId}`))
          ) {
            clearBreakerAlert(tabId);
          }
          withLoadedSettings(() => {
            applyDiscardProtection(tabId, msg.url);
            syncCdpForTab(tabId, msg.url);
            if (msg.hidden === true && isTabBackgroundActive(msg.url)) {
              wakeTabRenderer(tabId);
            }
            pingTab(tabId, 'hello_ack');
          });
        } else if (msg.type === 'GMAH_TAB_PONG') {
          // Two-way port traffic keeps the MV3 service worker awake while monitoring in background
          const meta = portMeta.get(tabId);
          if (meta) {
            meta.lastPongAt = nowFn();
            if (typeof msg.hidden === 'boolean') meta.hidden = msg.hidden;
          }
          void msg.ts;
        } else if (msg.type === 'GMAH_SCHEDULE_TICK') {
          withLoadedSettings(() => {
            scheduleDelayedTick(tabId, msg.delayMs, msg.reason || 'scheduled');
          });
        } else if (msg.type === 'GMAH_MAIN_WORLD_CLICK') {
          withLoadedSettings(() => {
            const meta = portMeta.get(tabId);
            const resolvedUrl = (meta && meta.url) || senderUrl || '';
            const isManualKind = msg.kind === 'stop' || msg.kind === 'stop_confirm';
            const isExplicitManual = Boolean(msg.guardOpts && msg.guardOpts.manual === true);
            const isAllowedHandoff = Boolean(
              msg.guardOpts && msg.guardOpts.handoff === true && (isExplicitManual || isTabHandoffEnabled(resolvedUrl))
            );
            if (!isManualKind && !isExplicitManual && !isAllowedHandoff && !isTabEnabled(resolvedUrl)) return;
            if (msg.kind === 'allow' && !isExplicitManual && !isTabAutoAllowEnabled(resolvedUrl)) return;
            const isContinueOrSend = msg.kind === 'continue' || msg.kind === 'send';
            if (!isManualKind && isContinueOrSend && !isExplicitManual && !isAllowedHandoff && !isTabAutoContinueEnabled(resolvedUrl)) {
              return;
            }
            const isModelKind =
              msg.kind === 'model_trigger' ||
              msg.kind === 'model_option' ||
              msg.kind === 'thinking_level' ||
              msg.kind === 'thinking_submenu_trigger';
            if (isModelKind && !isExplicitManual && !isTabModelLockEnabled(resolvedUrl)) return;
            executeMainWorldClick(tabId, msg.token, msg.attempt, null, msg.kind, msg.guardOpts);
          });
        } else if (msg.type === 'GMAH_MAIN_WORLD_FILL_PROMPT') {
          withLoadedSettings(() => {
            const meta = portMeta.get(tabId);
            const resolvedUrl = (meta && meta.url) || senderUrl || '';
            const isExplicitManual = Boolean(msg.guardOpts && msg.guardOpts.manual === true);
            const isAllowedHandoff = Boolean(
              msg.guardOpts && msg.guardOpts.handoff === true && (isExplicitManual || isTabHandoffEnabled(resolvedUrl))
            );
            if (!isExplicitManual && !isAllowedHandoff && !isTabEnabled(resolvedUrl)) return;
            if (!isExplicitManual && !isAllowedHandoff && !isTabAutoContinueEnabled(resolvedUrl)) return;
            executeMainWorldFillPrompt(tabId, msg.token, msg.text, msg.autoSend, null, msg.guardOpts);
          });
        } else if (msg.type === 'GMAH_SAVE_HANDOFF_PAYLOAD') {
          savePendingHandoffPayload(tabId, msg.payload);
        } else if (msg.type === 'GMAH_CLEAR_HANDOFF_PAYLOAD') {
          const key = typeof tabId === 'number' ? tabId : 'latest';
          pendingHandoffPayloads.delete(key);
          if (key !== 'latest') pendingHandoffPayloads.delete('latest');
          if (api && api.storage && api.storage.session && typeof api.storage.session.remove === 'function') {
            try {
              api.storage.session.remove(['gmah_pending_handoff_v1'], () => {
                void (api.runtime && api.runtime.lastError);
              });
            } catch (_) {}
          }
        } else if (msg.type === 'GMAH_OPEN_POPUP') {
          openDetailedSettingsPopup(port.sender && port.sender.tab ? port.sender.tab : null, null, {
            focus: typeof msg.focus === 'string' ? msg.focus : ''
          });
        } else if (msg.type === 'GMAH_STALL_ALERT') {
          showStallNotification(tabId, msg);
        } else if (msg.type === 'GMAH_STALL_CLEAR') {
          clearStallNotification(tabId);
        } else if (msg.type === 'GMAH_BREAKER_ALERT') {
          withLoadedSettings(() => {
            showBreakerAlert(tabId, msg);
          });
        } else if (msg.type === 'GMAH_BREAKER_CLEAR') {
          clearBreakerAlert(tabId);
        } else if (msg.type === 'GMAH_CLEAR_ALL_STALL_NOTIFICATIONS') {
          clearAllStallNotifications();
          clearAllBreakerAlerts(true);
        }
      });

      port.onDisconnect.addListener(() => {
        if (ports.get(tabId) === port) {
          ports.delete(tabId);
          portMeta.delete(tabId);
        }
        if (ports.size === 0) {
          stopHeartbeat();
        }
      });

      withLoadedSettings(() => {
        if (ports.get(tabId) !== port) return;
        applyDiscardProtection(tabId, senderUrl);
        syncCdpForTab(tabId, senderUrl);
        ensureAlarm();
        if (isAnyBackgroundActive()) {
          startHeartbeat();
        } else {
          stopHeartbeat();
        }
      });
    }

    function handleAlarm(alarm) {
      if (!alarm || alarm.name !== ALARM_NAME) return;
      loadSettings(() => {
        syncAllGeminiTabs(true, true);
        if (isAnyBackgroundActive() && ports.size > 0 && heartbeatTimer === null) {
          startHeartbeat();
        }
      });
    }

    function handleTabUpdated(tabId, changeInfo, tab) {
      const url = (changeInfo && changeInfo.url) || (tab && tab.url);
      if (!isGeminiUrl(url)) {
        if (
          url &&
          (ports.has(tabId) ||
            portMeta.has(tabId) ||
            scheduledTicks.has(tabId) ||
            cdpAttachedTabs.has(tabId) ||
            cdpAttachingTabs.has(tabId) ||
            breakerBadgeMap.has(tabId) ||
            notifTabMap.has(`${STALL_NOTIF_PREFIX}${tabId}`))
        ) {
          handleTabRemoved(tabId);
        }
        return;
      }
      if (portMeta.has(tabId) && url) {
        portMeta.get(tabId).url = url;
      }
      const meaningfulChange =
        !changeInfo ||
        Boolean(changeInfo.url) ||
        changeInfo.status === 'complete' ||
        changeInfo.discarded === false;
      if (!meaningfulChange) return;
      withLoadedSettings(() => {
        applyDiscardProtection(tabId, url);
        syncCdpForTab(tabId, url);
        if (changeInfo && changeInfo.status === 'complete' && isTabBackgroundActive(url) && !ports.has(tabId)) {
          ensureTabInjected(tabId);
        }
      });
    }

    function handleStorageChanged(changes, area) {
      if (area !== 'local' || !changes) return;
      let shouldResync = false;
      if (changes[STORAGE_KEY] && changes[STORAGE_KEY].newValue) {
        const prevCdp = Boolean(settings.cdpKeepaliveEnabled);
        applyRawSettings(changes[STORAGE_KEY].newValue);
        if (settings.cdpKeepaliveEnabled && !prevCdp) {
          cdpUserCanceledTabs.clear();
        }
        if (!settings.cdpKeepaliveEnabled || !isAnyBackgroundActive()) {
          detachAllCdpTabs();
        }
        if (!settings.enabled && !isAnyBackgroundActive()) {
          clearAllStallNotifications();
          clearAllBreakerAlerts(false);
        } else if (!settings.stallAlertEnabled) {
          clearAllStallNotifications();
          clearAllBreakerAlerts(true);
        }
        shouldResync = true;
      }
      if (Object.prototype.hasOwnProperty.call(changes, CHAT_OVERRIDES_KEY)) {
        applyRawChatOverrides(changes[CHAT_OVERRIDES_KEY] ? changes[CHAT_OVERRIDES_KEY].newValue : {});
        shouldResync = true;
      }
      if (shouldResync) {
        ensureAlarm();
        if (isAnyBackgroundActive() && ports.size > 0) {
          startHeartbeat();
        } else {
          stopHeartbeat();
          if (!isAnyBackgroundActive()) {
            clearAllScheduledTicks();
          }
        }
        syncAllGeminiTabs(false);
      }
    }

    function init() {
      loadSettings(() => {
        ensureAlarm();
        syncAllGeminiTabs(false, true);
        restorePersistedScheduledTicks();
      });

      if (!api) return;
      if (api.runtime && api.runtime.onConnect) {
        api.runtime.onConnect.addListener(handleConnect);
      }
      if (api.runtime && api.runtime.onMessage) {
        api.runtime.onMessage.addListener(handleRuntimeMessage);
      }
      if (api.alarms && api.alarms.onAlarm) {
        api.alarms.onAlarm.addListener(handleAlarm);
      }
      if (api.tabs && api.tabs.onUpdated) {
        api.tabs.onUpdated.addListener(handleTabUpdated);
      }
      if (api.tabs && api.tabs.onRemoved) {
        api.tabs.onRemoved.addListener(handleTabRemoved);
      }
      if (api.tabs && api.tabs.onActivated) {
        api.tabs.onActivated.addListener(handleTabActivated);
      }
      if (api.windows && api.windows.onFocusChanged) {
        api.windows.onFocusChanged.addListener(handleWindowFocusChanged);
      }
      if (api.notifications && api.notifications.onClicked) {
        api.notifications.onClicked.addListener(handleNotificationClicked);
      }
      if (api.storage && api.storage.onChanged) {
        api.storage.onChanged.addListener(handleStorageChanged);
      }
      ensureDebuggerDetachListener();
      if (api.runtime && api.runtime.onInstalled) {
        api.runtime.onInstalled.addListener(() => {
          loadSettings(() => {
            ensureAlarm();
            syncAllGeminiTabs(false, true);
            restorePersistedScheduledTicks();
          });
        });
      }
      if (api.runtime && api.runtime.onStartup) {
        api.runtime.onStartup.addListener(() => {
          loadSettings(() => {
            ensureAlarm();
            syncAllGeminiTabs(false, true);
            restorePersistedScheduledTicks();
          });
        });
      }
    }

    return {
      init,
      handleConnect,
      handleRuntimeMessage,
      handleNotificationClicked,
      handleAlarm,
      handleTabUpdated,
      handleTabRemoved,
      handleTabActivated,
      handleWindowFocusChanged,
      handleStorageChanged,
      handleDebuggerDetached,
      syncAllGeminiTabs,
      injectIntoTab,
      scheduleDelayedTick,
      clearScheduledTick,
      restorePersistedScheduledTicks,
      keepServiceWorkerAlive,
      tickConnectedPorts,
      clearAllStallNotifications,
      clearStallNotification,
      showBreakerAlert,
      clearBreakerAlert,
      clearAllBreakerAlerts,
      executeMainWorldClick,
      executeMainWorldFillPrompt,
      openDetailedSettingsPopup,
      wakeTabRenderer,
      attachCdpToTab,
      detachCdpFromTab,
      detachAllCdpTabs,
      syncCdpForTab,
      getCdpAttachedTabIds: () => Array.from(cdpAttachedTabs.keys()),
      getConnectedTabIds: () => Array.from(ports.keys()),
      getScheduledTickTabIds: () => Array.from(scheduledTicks.keys()),
      getPortMeta: (tabId) => (portMeta.has(tabId) ? Object.assign({}, portMeta.get(tabId)) : null),
      isHeartbeatRunning: () => heartbeatTimer !== null,
      isAnyBackgroundActive,
      isTabBackgroundActive,
      getSettings: () => Object.assign({}, settings),
      getChatOverrides: () => Object.assign({}, chatOverrides),
      ALARM_NAME,
      PORT_ROTATE_MS,
      STALL_NOTIF_PREFIX,
      BREAKER_NOTIF_PREFIX
    };
  }

  root.GMAH_BG = {
    createBackgroundController,
    mainWorldClickByToken,
    mainWorldLocateClickTargetByToken,
    mainWorldFillPromptByToken,
    mainWorldInstallOrFlushHiddenRafBridge,
    isGeminiUrl,
    ALARM_NAME,
    PORT_ROTATE_MS
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.GMAH_BG;
  }

  // Auto-init inside real Chrome MV3 Service Worker
  if (
    typeof chrome !== 'undefined' &&
    chrome.runtime &&
    chrome.runtime.id &&
    typeof window === 'undefined'
  ) {
    const controller = createBackgroundController(chrome);
    controller.init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
