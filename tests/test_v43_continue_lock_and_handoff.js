'use strict';

const assert = require('assert');
const D = require('../defaults.js');
const H = require('../src/handoff-flow.js');
const { GmahEngine } = require('../content.js');
const { createHud } = require('../hud.js');
const {
  createBackgroundController,
  mainWorldClickByToken,
  mainWorldFillPromptByToken
} = require('../background.js');
const { createPopupController } = require('../popup.js');

const ORIGIN = 'https://' + ['gemini', 'google', 'com'].join('.');

function matchSingle(el, sel) {
  const s = sel.trim();
  if (!s || el.nodeType !== 1) return false;
  if (s === '*') return true;
  let rem = s;
  const tagM = rem.match(/^([a-zA-Z0-9_-]+)/);
  if (tagM) {
    if (el.tagName.toLowerCase() !== tagM[1].toLowerCase()) return false;
    rem = rem.slice(tagM[0].length);
  }
  while (rem.length > 0) {
    if (rem[0] === '#') {
      const m = rem.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m || el.id !== m[1]) return false;
      rem = rem.slice(m[0].length);
    } else if (rem[0] === '.') {
      const m = rem.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m) return false;
      const cls = String(el.className || '').split(/\s+/).filter(Boolean);
      if (!cls.includes(m[1])) return false;
      rem = rem.slice(m[0].length);
    } else if (rem[0] === '[') {
      const m = rem.match(/^\[([a-zA-Z0-9_-]+)(?:(\*?=)"([^"]*)"(\s+i)?)?\]/);
      if (!m) return false;
      const actual = el.getAttribute(m[1]);
      if (actual === null || actual === undefined) return false;
      if (m[2] === '=') {
        if (m[4] ? actual.toLowerCase() !== m[3].toLowerCase() : actual !== m[3]) return false;
      } else if (m[2] === '*=') {
        if (m[4] ? !actual.toLowerCase().includes(m[3].toLowerCase()) : !actual.includes(m[3])) return false;
      }
      rem = rem.slice(m[0].length);
    } else {
      return false;
    }
  }
  return true;
}

function matchesSelectorList(el, list) {
  return String(list || '').split(',').some((part) => {
    const normalized = part.trim().replace(/\s+i\]/g, '__ICASE__]');
    const tokens = normalized.split(/\s+/).filter(Boolean).map((t) => t.replace(/__ICASE__\]/g, ' i]'));
    if (tokens.length === 0) return false;
    if (!matchSingle(el, tokens[tokens.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = tokens.length - 2; i >= 0; i--) {
      let found = false;
      while (cur && cur.nodeType === 1) {
        if (matchSingle(cur, tokens[i])) {
          found = true;
          cur = cur.parentNode;
          break;
        }
        cur = cur.parentNode;
      }
      if (!found) return false;
    }
    return true;
  });
}

class FakeElement {
  constructor(tag, opts) {
    const o = opts || {};
    this.nodeType = 1;
    this.tagName = String(tag || 'DIV').toUpperCase();
    this.id = o.id || '';
    this.className = o.className || '';
    this._text = o.text || '';
    this.value = o.value !== undefined ? o.value : '';
    this.checked = Boolean(o.checked);
    this.disabled = Boolean(o.disabled);
    this.hidden = Boolean(o.hidden);
    this.type = o.type || '';
    this.title = '';
    this.style = Object.assign({ display: '', visibility: 'visible', opacity: '1', pointerEvents: 'auto' }, o.style || {});
    this.attrs = Object.assign({}, o.attrs || {});
    if (o.id) this.attrs.id = o.id;
    if (o.className) this.attrs.class = o.className;
    if (o.role) this.attrs.role = o.role;
    if (o.ariaLabel) this.attrs['aria-label'] = o.ariaLabel;
    if (o.contenteditable) this.attrs.contenteditable = o.contenteditable;
    this.children = [];
    this.parentNode = null;
    this.parentElement = null;
    this.ownerDocument = null;
    this.isConnected = false;
    this._rect = o.rect || { width: 120, height: 32, top: 100, left: 100, right: 220, bottom: 132 };
    this._listeners = {};
    this.clicks = 0;
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return [this._text].concat(this.children.map((c) => c.textContent)).filter(Boolean).join(' ');
  }

  set textContent(v) {
    this._text = String(v || '');
    this.children = [];
  }

  get innerText() {
    return this.textContent;
  }

  set innerText(v) {
    this.textContent = v;
  }

  getAttribute(k) {
    if (k === 'id') return this.id || null;
    if (k === 'class') return this.className || null;
    return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
  }

  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === 'id') this.id = String(v);
    if (k === 'class') this.className = String(v);
  }

  removeAttribute(k) {
    delete this.attrs[k];
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentNode && child.parentNode !== this) {
      child.parentNode.removeChild(child);
    }
    child.parentNode = this;
    child.parentElement = this;
    child.ownerDocument = this.ownerDocument;
    this.children.push(child);
    if (this.isConnected) markConnected(child, true, this.ownerDocument);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
      child.parentElement = null;
      markConnected(child, false, this.ownerDocument);
    }
    return child;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  getBoundingClientRect() {
    return Object.assign({}, this._rect);
  }

  closest(sel) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (matchesSelectorList(cur, sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const ch of node.children) {
        if (matchesSelectorList(ch, sel)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }

  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }

  addEventListener(ev, fn) {
    if (!this._listeners[ev]) this._listeners[ev] = [];
    this._listeners[ev].push(fn);
  }

  dispatchEvent(ev) {
    const type = typeof ev === 'string' ? ev : ev && ev.type;
    const list = this._listeners[type] || [];
    for (const fn of list) fn(ev || { type, target: this });
    return true;
  }

  click() {
    this.clicks += 1;
    this.dispatchEvent({ type: 'click', target: this });
  }

  focus() {}
}

function markConnected(node, val, doc) {
  node.isConnected = val;
  node.ownerDocument = doc || node.ownerDocument;
  for (const ch of node.children) markConnected(ch, val, doc);
}

function createFakeEnv(url) {
  const html = new FakeElement('html');
  const body = new FakeElement('body');
  html.appendChild(body);

  const sessionMap = new Map();
  let navigatedUrl = null;
  let clipboardText = '';

  const win = {
    location: {
      href: url || `${ORIGIN}/app/chat-abc123`,
      assign(nextUrl) {
        navigatedUrl = nextUrl;
        win.location.href = nextUrl;
      }
    },
    innerWidth: 1280,
    innerHeight: 800,
    sessionStorage: {
      getItem: (k) => (sessionMap.has(k) ? sessionMap.get(k) : null),
      setItem: (k, v) => sessionMap.set(k, String(v)),
      removeItem: (k) => sessionMap.delete(k)
    },
    navigator: {
      clipboard: {
        writeText: (txt) => {
          clipboardText = String(txt || '');
          return Promise.resolve();
        }
      }
    },
    Event: function (type, opts) {
      return Object.assign({ type }, opts || {});
    },
    InputEvent: function (type, opts) {
      return Object.assign({ type }, opts || {});
    },
    KeyboardEvent: function (type, opts) {
      return Object.assign({ type }, opts || {});
    },
    MouseEvent: function (type, opts) {
      return Object.assign({ type }, opts || {});
    },
    PointerEvent: function (type, opts) {
      return Object.assign({ type }, opts || {});
    },
    getComputedStyle: (el) => ({
      display: (el && el.style && el.style.display) || 'block',
      visibility: (el && el.style && el.style.visibility) || 'visible',
      opacity: (el && el.style && el.style.opacity) || '1',
      pointerEvents: (el && el.style && el.style.pointerEvents) || 'auto'
    })
  };

  const doc = {
    documentElement: html,
    body,
    hidden: false,
    visibilityState: 'visible',
    defaultView: win,
    activeElement: null,
    createElement: (tag) => {
      const el = new FakeElement(tag);
      el.ownerDocument = doc;
      return el;
    },
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    hasFocus: () => true
  };
  markConnected(html, true, doc);
  win.document = doc;

  return {
    doc,
    win,
    body,
    html,
    sessionMap,
    getNavigatedUrl: () => navigatedUrl,
    getClipboardText: () => clipboardText
  };
}

function runTests(test) {
  test('bugfix #1: per-chat autoContinue=false blocks stall recovery, pending verify, DOM flag, MAIN-world executors & BG messages', () => {
    const { doc, win, body, html } = createFakeEnv(`${ORIGIN}/app/chat-lock-1`);

    const q1 = new FakeElement('user-query', { text: '开始执行任务' });
    const t1 = new FakeElement('model-response', { text: '正在执行步骤一...' });
    const inputEl = new FakeElement('div', {
      className: 'ql-editor',
      contenteditable: 'true',
      role: 'textbox',
      attrs: { 'aria-label': 'Enter a prompt' }
    });
    const sendBtn = new FakeElement('button', {
      className: 'send-button',
      ariaLabel: 'Send message'
    });
    const contBtn = new FakeElement('button', { text: '继续' });
    body.appendChild(q1);
    body.appendChild(t1);
    body.appendChild(inputEl);
    body.appendChild(sendBtn);
    body.appendChild(contBtn);

    let now = 10000;
    const filled = [];
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        enabled: true,
        autoContinue: true,
        stallAutoRecoverEnabled: true,
        stallAutoRecoverMinutes: 1,
        autoErrorRecoverEnabled: true,
        autoBranchOnRepeatedError: true,
        handoffMode: 'off'
      },
      fillInputFn: (el, txt) => {
        el.textContent = txt;
        filled.push(txt);
        return true;
      }
    });

    // Initially autoContinue is enabled -> flag must NOT be set
    assert.strictEqual(html.getAttribute('data-gmah-continue-disabled'), null);

    // Seed pending verify from stall_recover & error_recover + active non-manual stallRecovery
    engine.stallRecovery = { phase: 'filling', manual: false, startedAt: now, phaseAt: now };
    engine.pendingPromptSendVerify = {
      promptText: '继续，刚才mcp连接断开了',
      sentAt: now - 1500,
      attempts: 0,
      prevQueryCount: 1,
      source: 'stall_recover'
    };

    // Turn OFF autoContinue for THIS chat only!
    engine.updateChatOverride({ autoContinue: false }, true);
    assert.strictEqual(engine.settings.autoContinue, false);
    assert.strictEqual(html.getAttribute('data-gmah-continue-disabled'), '1');
    assert.strictEqual(engine.stallRecovery, null, 'Non-manual stallRecovery must be cleared immediately');
    assert.strictEqual(engine.pendingPromptSendVerify, null, 'stall_recover pending verify must be cleared immediately');

    // Stale async storage callback must NOT clobber our pending chat override back to autoContinue=true!
    engine.setChatOverridesMap({});
    assert.strictEqual(engine.settings.autoContinue, false, 'pendingChatOverrideWrites must protect against stale storage rollback');
    assert.strictEqual(html.getAttribute('data-gmah-continue-disabled'), '1');

    // Even if waiting/stalled for 10 minutes, stepStallRecovery must NOT auto-send when autoContinue=false
    engine.stallStartAt = now - 600000;
    engine.isGenerating = true;
    const stallRes = engine.stepStallRecovery(now, [t1], [doc]);
    assert.strictEqual(stallRes, null, 'stepStallRecovery must refuse auto-send when autoContinue=false');
    assert.strictEqual(filled.length, 0);

    // Manual forceStallRecovery() must STILL work even when autoContinue=false!
    const manualRes = engine.forceStallRecovery();
    assert.ok(manualRes && manualRes.action && manualRes.action.startsWith('stall_recover_'), 'Manual force recovery must still work');
    engine.stallRecovery = null;

    // MAIN-world click & fill executors must refuse non-manual/non-handoff calls when data-gmah-continue-disabled="1"
    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;
    try {
      contBtn.setAttribute('data-gmah-click-target', 'tok-cont-1');
      const blockedClick = mainWorldClickByToken('tok-cont-1', 1, 'continue', null);
      assert.strictEqual(blockedClick.clicked, false);
      assert.strictEqual(blockedClick.reason, 'continue_disabled');

      sendBtn.setAttribute('data-gmah-click-target', 'tok-send-1');
      const blockedSend = mainWorldClickByToken('tok-send-1', 1, 'send', null);
      assert.strictEqual(blockedSend.clicked, false);
      assert.strictEqual(blockedSend.reason, 'continue_disabled');

      inputEl.setAttribute('data-gmah-fill-target', 'tok-fill-1');
      const blockedFill = mainWorldFillPromptByToken('tok-fill-1', '继续', true, null);
      assert.strictEqual(blockedFill.filled, false);
      assert.strictEqual(blockedFill.reason, 'continue_disabled');

      // Handoff bypass MUST still be allowed in MAIN-world executors
      inputEl.textContent = '';
      inputEl.setAttribute('data-gmah-fill-target', 'tok-fill-2');
      const allowedHandoffFill = mainWorldFillPromptByToken('tok-fill-2', '@Desktop Commander handoff', false, {
        handoff: true
      });
      assert.strictEqual(allowedHandoffFill.filled, true, 'Handoff fill must bypass continue_disabled guard');
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }

    // Background controller isTabAutoContinueEnabled must block per-chat autoContinue=false while allowing other chats & handoff
    const executedMainWorld = [];
    const lockChatKey = D.extractConversationKey(`${ORIGIN}/app/chat-lock-1`);
    const storageData = {
      [D.STORAGE_KEY]: D.mergeSettings({ enabled: true, autoContinue: true }),
      [D.CHAT_OVERRIDES_KEY]: {
        [lockChatKey]: { autoContinue: false }
      }
    };
    const fakeChrome = {
      runtime: { lastError: null },
      storage: {
        local: {
          get: (keys, cb) => cb(storageData)
        },
        onChanged: { addListener: () => {} }
      },
      scripting: {
        executeScript: (spec, cb) => {
          executedMainWorld.push(spec);
          if (cb) cb([{ result: { clicked: true, filled: true } }]);
        }
      },
      alarms: { create: () => {}, clear: () => {} },
      tabs: { query: (_q, cb) => cb([]) }
    };
    const bg = createBackgroundController(fakeChrome);
    let respBlockedCont = null;
    bg.handleRuntimeMessage(
      { type: 'GMAH_MAIN_WORLD_CLICK', token: 't1', attempt: 1, kind: 'continue' },
      { tab: { id: 11, url: `${ORIGIN}/app/chat-lock-1` } },
      (r) => {
        respBlockedCont = r;
      }
    );
    assert.deepStrictEqual(respBlockedCont, { ok: false, reason: 'continue_disabled' });

    let respBlockedFill = null;
    bg.handleRuntimeMessage(
      { type: 'GMAH_MAIN_WORLD_FILL_PROMPT', token: 't2', text: '继续', autoSend: true },
      { tab: { id: 11, url: `${ORIGIN}/app/chat-lock-1` } },
      (r) => {
        respBlockedFill = r;
      }
    );
    assert.deepStrictEqual(respBlockedFill, { ok: false, reason: 'continue_disabled' });
    assert.strictEqual(executedMainWorld.length, 0);

    // Another chat without override MUST be allowed
    bg.handleRuntimeMessage(
      { type: 'GMAH_MAIN_WORLD_CLICK', token: 't3', attempt: 1, kind: 'continue' },
      { tab: { id: 12, url: `${ORIGIN}/app/chat-other-2` } },
      () => {}
    );
    assert.strictEqual(executedMainWorld.length, 1);

    // Handoff fill on the continue-disabled chat MUST also be allowed
    bg.handleRuntimeMessage(
      {
        type: 'GMAH_MAIN_WORLD_FILL_PROMPT',
        token: 't4',
        text: 'handoff summary',
        autoSend: false,
        guardOpts: { handoff: true }
      },
      { tab: { id: 11, url: `${ORIGIN}/app/chat-lock-1` } },
      () => {}
    );
    assert.strictEqual(executedMainWorld.length, 2);
  });

  test('feature #2: 3-state handoff mode (grey off / yellow semi / green auto), HUD banner & defer +5 turns', () => {
    // 1. defaults.js mergeSettings clamps & validates all 4 handoff fields
    const merged = D.mergeSettings({
      handoffMode: 'AUTO',
      handoffTurnThreshold: 2,
      handoffPressureThreshold: 120,
      handoffMcpName: '  @Desktop Commander  '
    });
    assert.strictEqual(merged.handoffMode, 'auto');
    assert.strictEqual(merged.handoffTurnThreshold, 5);
    assert.strictEqual(merged.handoffPressureThreshold, 98);
    assert.strictEqual(merged.handoffMcpName, 'Desktop Commander');

    // 2. HUD renders 3 distinct colors & yellow semi-auto banner + defer button
    const { doc, win } = createFakeEnv(`${ORIGIN}/app/chat-handoff-ui`);
    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;
    try {
      const engine = new GmahEngine({
        doc,
        win,
        settings: {
          language: 'zh-CN',
          handoffMode: 'semi',
          handoffTurnThreshold: 10
        }
      });

      const deferred = [];
      const hud = createHud({
        onCycleHandoffMode: (scope) => {
          const order = ['off', 'semi', 'auto'];
          const cur = scope === 'global' ? engine.globalSettings.handoffMode : engine.settings.handoffMode;
          const next = order[(order.indexOf(cur) + 1) % order.length];
          if (scope === 'global') engine.updateSettings({ handoffMode: next }, false);
          else engine.updateChatOverride({ handoffMode: next }, false);
          hud.update(engine.getState());
        },
        onDeferHandoff: (delta) => {
          deferred.push(delta);
          engine.deferHandoffByTurns(delta);
          hud.update(engine.getState());
        }
      });
      const rootEl = hud.mount();

      // Semi-auto -> yellow (warn + gmah-handoff-semi)
      engine.handoffTurnCount = 12;
      engine.handoffPressurePct = 62;
      engine.handoffPromptActive = true;
      hud.update(engine.getState());

      const modeBtn = rootEl.querySelector('.gmah-handoff-mode');
      assert.ok(modeBtn.className.includes('warn') && modeBtn.className.includes('gmah-handoff-semi'));
      assert.strictEqual(modeBtn.textContent, '半自动');

      const banner = rootEl.querySelector('.gmah-handoff-banner');
      assert.strictEqual(banner.style.display, 'flex');
      assert.ok(banner.textContent.includes('12'));
      assert.ok(banner.textContent.includes('62%'));

      // Click "+5 轮" -> defers threshold and hides banner
      const bannerBtns = banner.querySelectorAll('.gmah-handoff-banner-btn');
      bannerBtns[2].click();
      assert.deepStrictEqual(deferred, [5]);
      assert.strictEqual(engine.handoffDeferredTurns, 5);
      assert.strictEqual(banner.style.display, 'none');

      // Cycle semi -> auto (green: on + gmah-handoff-auto)
      modeBtn.click();
      assert.strictEqual(engine.settings.handoffMode, 'auto');
      assert.strictEqual(engine.globalSettings.handoffMode, 'semi', 'Chat scope cycle must isolate from global');
      assert.ok(modeBtn.className.includes('on') && modeBtn.className.includes('gmah-handoff-auto'));
      assert.strictEqual(modeBtn.textContent, '全自动');

      // Cycle auto -> off (grey: gmah-handoff-off, no on/warn)
      modeBtn.click();
      assert.strictEqual(engine.settings.handoffMode, 'off');
      assert.ok(modeBtn.className.includes('gmah-handoff-off'));
      assert.ok(!modeBtn.className.includes('on') && !modeBtn.className.includes('warn'));
      assert.strictEqual(modeBtn.textContent, '关闭');

      hud.unmount();
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }
  });

  test('feature #3: custom @MCP detection, full auto handoff lifecycle, native @mention chip preservation & BG relay', () => {
    // 1. Custom @MCP extraction handles multi-word names without swallowing trailing CJK prose
    assert.deepStrictEqual(
      H.extractMcpMentionsFromText('@Desktop Commander 帮我检查这个目录的文件'),
      ['Desktop Commander']
    );
    assert.deepStrictEqual(
      H.extractMcpMentionsFromText('请调用 @My Local MCP Server 运行测试'),
      ['My Local MCP']
    );
    assert.deepStrictEqual(
      H.extractMcpMentionsFromText('contact user@example.com or @scope/pkg and @本地工具'),
      ['本地工具']
    );

    // 2. Full auto-handoff on old chat (6 turns >= threshold 5)
    const oldEnv = createFakeEnv(`${ORIGIN}/app/old-chat-999`);
    for (let i = 0; i < 6; i++) {
      const q = new FakeElement('user-query', {
        text: i === 0 ? '@Desktop Commander 请帮我重构项目模块' : `继续第 ${i} 步`
      });
      const t = new FakeElement('model-response', { text: `已完成第 ${i} 步改动。` });
      oldEnv.body.appendChild(q);
      oldEnv.body.appendChild(t);
    }
    const oldInput = new FakeElement('div', {
      className: 'ql-editor',
      contenteditable: 'true',
      role: 'textbox',
      attrs: { 'aria-label': 'Enter a prompt' }
    });
    const oldSend = new FakeElement('button', { className: 'send-button', ariaLabel: 'Send message' });
    oldEnv.body.appendChild(oldInput);
    oldEnv.body.appendChild(oldSend);

    let now = 50000;
    let savedHandoffPayload = null;
    const oldEngine = new GmahEngine({
      doc: oldEnv.doc,
      win: oldEnv.win,
      now: () => now,
      settings: {
        enabled: true,
        handoffMode: 'auto',
        handoffTurnThreshold: 5,
        handoffPressureThreshold: 80,
        handoffMcpName: '', // auto-detect @Desktop Commander!
        idleSettleMs: 1000
      },
      onHandoffNavigate: (payload) => {
        savedHandoffPayload = payload;
      }
    });
    oldEngine.lastMutationAt = now - 5000;

    // Step 1: auto triggers & fills structured 6-section handoff prompt
    const r1 = oldEngine.scanOnce();
    assert.strictEqual(r1.action, 'handoff_summary_fill');
    assert.strictEqual(oldEngine.detectedHandoffMcpName, 'Desktop Commander');
    assert.ok(oldInput.textContent.includes('=== HANDOFF START ==='));
    assert.ok(oldInput.textContent.includes('@Desktop Commander'));

    // Step 2: after 400ms settle, clicks Send
    now += 450;
    const r2 = oldEngine.scanOnce();
    assert.strictEqual(r2.action, 'handoff_summary_sent');
    assert.strictEqual(oldSend.clicks, 1);

    // Step 3: Gemini outputs the structured handoff summary turn
    const summaryTurn = new FakeElement('model-response', {
      text: `好的，以下是交接单：\n=== HANDOFF START ===\n1. 核心目标：完成模块重构\n5. 下一步：运行全量测试\n=== HANDOFF END ===`
    });
    oldEnv.body.appendChild(summaryTurn);
    oldEngine.lastMutationAt = now;
    now += 2500;
    const r3 = oldEngine.scanOnce();
    assert.strictEqual(r3.action, 'handoff_navigating');
    assert.strictEqual(r3.mcpName, 'Desktop Commander');
    assert.strictEqual(oldEnv.getNavigatedUrl(), `${ORIGIN}/app`);
    assert.ok(savedHandoffPayload && savedHandoffPayload.mcpName === 'Desktop Commander');
    assert.ok(savedHandoffPayload.summaryText.includes('1. 核心目标：完成模块重构'));
    assert.ok(oldEnv.getClipboardText().includes('@Desktop Commander'));
    assert.ok(oldEnv.sessionMap.has(H.HANDOFF_SESSION_KEY), 'One-shot payload must be persisted in sessionStorage');

    // 3. Fresh chat landing on /app with native @mention dropdown menu
    const freshEnv = createFakeEnv(`${ORIGIN}/app`);
    // Copy sessionStorage entry across same-origin navigation
    freshEnv.sessionMap.set(H.HANDOFF_SESSION_KEY, oldEnv.sessionMap.get(H.HANDOFF_SESSION_KEY));
    const freshInput = new FakeElement('div', {
      className: 'ql-editor',
      contenteditable: 'true',
      role: 'textbox',
      attrs: { 'aria-label': 'Enter a prompt' }
    });
    const freshSend = new FakeElement('button', { className: 'send-button', ariaLabel: 'Send message' });
    freshEnv.body.appendChild(freshInput);
    freshEnv.body.appendChild(freshSend);

    const freshEngine = new GmahEngine({
      doc: freshEnv.doc,
      win: freshEnv.win,
      now: () => now,
      settings: { enabled: true, modelLockEnabled: false }
    });
    assert.strictEqual(freshEngine.restorePendingHandoffFromStorage(), true);
    assert.strictEqual(freshEnv.sessionMap.has(H.HANDOFF_SESSION_KEY), false, 'sessionStorage payload must be one-shot');

    // Step A: types @Desktop Commander to trigger Gemini's @ mention menu
    const f1 = freshEngine.scanOnce();
    assert.strictEqual(f1.action, 'handoff_mention_type');
    assert.strictEqual(freshInput.textContent, '@Desktop Commander');

    // Gemini opens @ mention dropdown with Desktop Commander option
    const mentionOpt = new FakeElement('div', { role: 'option', text: 'Desktop Commander' });
    mentionOpt.addEventListener('click', () => {
      // Simulate Gemini replacing typed text with a native mention chip element inside the editor
      freshInput.textContent = '';
      const chip = new FakeElement('span', { className: 'mention-chip', text: '@Desktop Commander' });
      freshInput.appendChild(chip);
    });
    freshEnv.body.appendChild(mentionOpt);

    // Step B: picks the mention option from dropdown
    now += 400;
    const f2 = freshEngine.scanOnce();
    assert.strictEqual(f2.action, 'handoff_mention_pick');
    assert.strictEqual(mentionOpt.clicks, 1);

    // Step C: appends continuation body WITHOUT wiping the native mention chip, then clicks Send!
    now += 450;
    const f3 = freshEngine.scanOnce();
    assert.strictEqual(f3.action, 'handoff_new_chat_sent');
    assert.strictEqual(freshSend.clicks, 1);
    assert.ok(freshInput.querySelector('.mention-chip'), 'Native @Desktop Commander mention chip must be preserved');
    assert.ok(freshInput.textContent.includes('1. 核心目标：完成模块重构'));
    assert.strictEqual(freshEngine.pendingNewChatHandoff, null);

    // 4. Background one-shot handoff payload relay (GMAH_SAVE_HANDOFF_PAYLOAD / GMAH_TAKE_HANDOFF_PAYLOAD)
    const bg = createBackgroundController({ runtime: { lastError: null } }, null, () => now);
    bg.handleRuntimeMessage(
      { type: 'GMAH_SAVE_HANDOFF_PAYLOAD', payload: savedHandoffPayload },
      { tab: { id: 55 } }
    );
    let taken1 = null;
    bg.handleRuntimeMessage({ type: 'GMAH_TAKE_HANDOFF_PAYLOAD' }, { tab: { id: 55 } }, (r) => {
      taken1 = r;
    });
    assert.strictEqual(taken1.ok, true);
    assert.strictEqual(taken1.payload.mcpName, 'Desktop Commander');

    let taken2 = null;
    bg.handleRuntimeMessage({ type: 'GMAH_TAKE_HANDOFF_PAYLOAD' }, { tab: { id: 55 } }, (r) => {
      taken2 = r;
    });
    assert.strictEqual(taken2.payload, null, 'Background handoff payload must be consumed once');
  });

  test('feature #4: Popup renders, color-codes, auto-syncs & presets all handoff settings cleanly', () => {
    const { doc, body } = createFakeEnv(`${ORIGIN}/popup.html`);
    const makeEl = (tag, id, extra) => {
      const el = new FakeElement(tag, Object.assign({ id }, extra || {}));
      body.appendChild(el);
      return el;
    };

    const handoffMode = makeEl('select', 'handoffMode', { value: 'semi' });
    const handoffTurnThreshold = makeEl('input', 'handoffTurnThreshold', { type: 'number', value: '15' });
    const handoffTurnPresets = makeEl('div', 'handoffTurnPresets');
    const handoffPressureThreshold = makeEl('input', 'handoffPressureThreshold', { type: 'number', value: '75' });
    const handoffMcpName = makeEl('input', 'handoffMcpName', { type: 'text', value: '' });
    makeEl('div', 'toast');

    let stored = {
      [D.STORAGE_KEY]: D.mergeSettings({
        handoffMode: 'semi',
        handoffTurnThreshold: 15,
        handoffPressureThreshold: 75,
        handoffMcpName: ''
      }),
      [D.STATS_KEY]: D.createEmptyStats()
    };
    const appliedToTabs = [];
    const fakeChrome = {
      runtime: { lastError: null },
      storage: {
        local: {
          get: (_keys, cb) => cb(stored),
          set: (patch, cb) => {
            stored = Object.assign({}, stored, patch);
            if (cb) cb();
          }
        }
      },
      tabs: {
        query: (_q, cb) => cb([{ id: 7, active: true, windowId: 1 }]),
        sendMessage: (_tabId, msg, cb) => {
          if (msg.type === 'GMAH_APPLY_SETTINGS') appliedToTabs.push(msg.settings);
          if (cb) cb({ ok: true, state: { settings: stored[D.STORAGE_KEY] } });
        }
      }
    };

    const ctrl = createPopupController(doc, fakeChrome);
    ctrl.init();

    // Initial render: semi -> yellow class + 4 turn preset chips (10, 15 ★, 20, 30)
    assert.strictEqual(handoffMode.value, 'semi');
    assert.ok(handoffMode.className.includes('handoff-mode-semi'));
    assert.strictEqual(handoffTurnPresets.children.length, 4);
    assert.ok(handoffTurnPresets.children[1].className.includes('active'));
    assert.strictEqual(handoffTurnPresets.children[1].textContent, '15 ★');

    // Change mode to 'auto', pressure to 85, MCP name to '@Desktop Commander' and click preset '20'
    handoffMode.value = 'auto';
    handoffMode.dispatchEvent('change');
    assert.strictEqual(stored[D.STORAGE_KEY].handoffMode, 'auto');
    assert.ok(handoffMode.className.includes('handoff-mode-auto'));

    handoffTurnPresets.children[2].click(); // 20
    assert.strictEqual(stored[D.STORAGE_KEY].handoffTurnThreshold, 20);
    assert.strictEqual(handoffTurnThreshold.value, '20');

    handoffPressureThreshold.value = '85';
    handoffPressureThreshold.dispatchEvent('change');
    assert.strictEqual(stored[D.STORAGE_KEY].handoffPressureThreshold, 85);

    handoffMcpName.value = '@Desktop Commander';
    handoffMcpName.dispatchEvent('change');
    assert.strictEqual(stored[D.STORAGE_KEY].handoffMcpName, 'Desktop Commander');
    assert.ok(appliedToTabs.length >= 4, 'Each handoff change must live-sync to Gemini tabs');
  });

  test('bugfix #5: broad affirmatives (是/是的/好/好的/Yes/确认/はい/係/开始执行) are pruned from default continueKeywords & migrated out of v12 storage', () => {
    const forbidden = [
      '是', '是的', '好', '好的', '确认', '确定', '开始执行', '立即执行', '马上执行',
      '確認', '確定', '開始執行', '立即執行', '馬上執行',
      '係', '係呀', '好呀',
      'yes', 'yes, proceed', 'yes, go ahead', 'confirm', 'proceed', 'go ahead',
      'はい', 'いいよ'
    ];
    for (const kw of forbidden) {
      assert.ok(
        !D.DEFAULT_SETTINGS.continueKeywords.includes(kw),
        `Overly broad keyword "${kw}" must NOT be in default continueKeywords`
      );
    }
    // Genuine explicit continue keywords MUST remain
    for (const keep of ['继续', '继续生成', '好的，继续', '繼續', 'continue', 'yes, continue', 'resume', '続ける', '続行']) {
      assert.ok(
        D.DEFAULT_SETTINGS.continueKeywords.includes(keep),
        `Explicit continue keyword "${keep}" must remain in default continueKeywords`
      );
    }

    // Upgrading v12 stored settings automatically strips all broad legacy defaults without touching customContinueKeywords
    const mig = D.migrateStoredSettings({
      settingsVersion: 12,
      continueKeywords: ['继续', '是', '是的', '好', '好的', '确认', 'yes', 'proceed', 'はい', '係', 'continue'],
      customContinueKeywords: ['我的专属继续词']
    });
    assert.strictEqual(mig.migrated, true);
    assert.strictEqual(mig.settings.settingsVersion, D.SETTINGS_VERSION);
    for (const kw of forbidden) {
      assert.ok(!mig.settings.continueKeywords.includes(kw), `v13 migration must strip "${kw}"`);
    }
    assert.ok(mig.settings.continueKeywords.includes('继续'));
    assert.ok(mig.settings.continueKeywords.includes('continue'));
    assert.deepStrictEqual(mig.settings.customContinueKeywords, ['我的专属继续词']);

    // Engine never auto-clicks bare affirmative follow-up chips ("是"/"是的"/"好"/"好的"/"Yes"/"确认"/"はい")
    const { doc, win, body } = createFakeEnv(`${ORIGIN}/app/no-broad-yes`);
    const turn = new FakeElement('model-response', { text: '分析完毕，请问需要我顺便为您生成一份详细总结报告吗？' });
    const chips = ['是', '是的', '好', '好的', '确认', 'Yes', 'Proceed', 'はい'].map((lbl) => {
      const btn = new FakeElement('button', { className: 'follow-up-chip', text: lbl });
      turn.appendChild(btn);
      return btn;
    });
    body.appendChild(turn);

    const engine = new GmahEngine({
      doc,
      win,
      now: () => 200000,
      settings: { enabled: true, autoContinue: true, humanPacingEnabled: false }
    });
    const res = engine.scanOnce();
    assert.strictEqual(res.action, 'noop');
    for (const btn of chips) {
      assert.strictEqual(btn.clicks, 0, `Bare affirmative button "${btn.textContent}" must never be auto-clicked`);
    }
  });

  test('bugfix #6: handoff with modelLock never crashes, mention picker ignores page buttons, old chats never auto-hijack & modelLock=false stays off', () => {
    // 1. Fresh-chat handoff with modelLockEnabled=true & preferredModel='4 Neon' never throws TypeError & aligns cleanly
    {
      const env = createFakeEnv(`${ORIGIN}/app`);
      const switcherWrap = new FakeElement('bard-mode-switcher');
      const triggerBtn = new FakeElement('button', {
        className: 'input-area-switch',
        attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'menu' },
        text: '4 Neon'
      });
      switcherWrap.appendChild(triggerBtn);
      env.body.appendChild(switcherWrap);

      const inputEl = new FakeElement('div', {
        className: 'ql-editor',
        contenteditable: 'true',
        role: 'textbox',
        attrs: { 'aria-label': 'Enter a prompt' }
      });
      const sendBtn = new FakeElement('button', { className: 'send-button', ariaLabel: 'Send message' });
      env.body.appendChild(inputEl);
      env.body.appendChild(sendBtn);

      let now = 300000;
      const engine = new GmahEngine({
        doc: env.doc,
        win: env.win,
        now: () => now,
        settings: { enabled: true, modelLockEnabled: true, preferredModel: '4 Neon' }
      });
      engine.setPendingNewChatHandoff({
        summaryText: '1. Continue work',
        mcpName: '',
        createdAt: now,
        expiresAt: now + 60000
      });
      engine.detectedModel = '4 Neon';
      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'handoff_new_chat_sent', 'Handoff with locked model must not throw or stall when model already matches');
      assert.strictEqual(sendBtn.clicks, 1);
    }

    // 2. findOpenMentionOption NEVER clicks arbitrary page <button> (e.g. sidebar chat titled "Desktop Commander")
    {
      const env = createFakeEnv(`${ORIGIN}/app`);
      const nav = new FakeElement('nav');
      const sidebarBtn = new FakeElement('button', { text: 'Desktop Commander' });
      nav.appendChild(sidebarBtn);
      const strayBtn = new FakeElement('button', { text: 'Desktop Commander' });
      env.body.appendChild(nav);
      env.body.appendChild(strayBtn);

      assert.strictEqual(
        H.findOpenMentionOption(env.doc, [env.doc], 'Desktop Commander'),
        null,
        'Must NEVER match sidebar or stray page <button> outside an open mention overlay'
      );

      const overlay = new FakeElement('div', { className: 'cdk-overlay-pane', role: 'listbox' });
      const opt = new FakeElement('button', { text: 'Desktop Commander' });
      overlay.appendChild(opt);
      env.body.appendChild(overlay);
      assert.strictEqual(
        H.findOpenMentionOption(env.doc, [env.doc], 'Desktop Commander'),
        opt,
        'Must match genuine option inside open overlay/listbox'
      );
    }

    // 3. Opening an untouched 20-turn historical chat with handoffMode='auto' NEVER hijacks it (even after 2s window)
    {
      const env = createFakeEnv(`${ORIGIN}/app/old-history-20`);
      for (let i = 0; i < 20; i++) {
        env.body.appendChild(new FakeElement('user-query', { text: `历史消息 ${i}` }));
        env.body.appendChild(new FakeElement('model-response', { text: `历史回复 ${i}` }));
      }
      const inputEl = new FakeElement('div', {
        className: 'ql-editor',
        contenteditable: 'true',
        role: 'textbox',
        attrs: { 'aria-label': 'Enter a prompt' }
      });
      env.body.appendChild(inputEl);

      let now = 400000;
      const engine = new GmahEngine({
        doc: env.doc,
        win: env.win,
        now: () => now,
        ignoreStaleInitialContinue: true,
        settings: { enabled: true, handoffMode: 'auto', handoffTurnThreshold: 10, autoContinue: false }
      });
      engine.lastMutationAt = now - 5000;

      // Initial scan inside 2s window captures initialStaleTurnFp and does NOT auto-handoff
      const r1 = engine.scanOnce();
      assert.strictEqual(r1.action, 'noop');
      assert.strictEqual(engine.handoffFlow, null);
      assert.strictEqual(inputEl.textContent, '');

      // Even 10 seconds later, reading the untouched old chat still does NOT hijack it!
      now += 10000;
      const r2 = engine.scanOnce();
      assert.strictEqual(r2.action, 'noop');
      assert.strictEqual(engine.handoffFlow, null);
      assert.strictEqual(inputEl.textContent, '');
    }

    // 4. recordUserSelectedModel respects modelLockEnabled=false & isolates per-chat model overrides from global
    {
      const env = createFakeEnv(`${ORIGIN}/app/chat-unlocked-model`);
      const engineOff = new GmahEngine({
        doc: env.doc,
        win: env.win,
        settings: { enabled: true, modelLockEnabled: false, preferredModel: '4 Neon' }
      });
      assert.strictEqual(engineOff.recordUserSelectedModel('4 Hydrogen'), false);
      assert.strictEqual(engineOff.settings.modelLockEnabled, false, 'Must NEVER secretly re-enable modelLockEnabled=true');
      assert.strictEqual(engineOff.globalSettings.preferredModel, '4 Neon', 'Must NOT overwrite global preferredModel when lock is OFF');
      assert.strictEqual(engineOff.detectedModel, '4 Hydrogen');

      const chatKey = D.extractConversationKey(`${ORIGIN}/app/chat-unlocked-model`);
      const engineScoped = new GmahEngine({
        doc: env.doc,
        win: env.win,
        settings: { enabled: true, modelLockEnabled: true, preferredModel: '4 Neon' },
        chatOverrides: { [chatKey]: { preferredModel: '4 Carbon', updatedAt: 1000 } }
      });
      assert.strictEqual(engineScoped.recordUserSelectedModel('4 Hydrogen'), true);
      assert.strictEqual(engineScoped.settings.preferredModel, '4 Hydrogen');
      assert.strictEqual(
        engineScoped.globalSettings.preferredModel,
        '4 Neon',
        'Picking model in a chat with per-chat model override must NOT hijack other tabs global preferredModel'
      );
    }
  });

  test('feature #7: sleek HUD inline turn input + handoff drawer + zero-reply dead-branch auto-branch / fresh-chat recovery', () => {
    // 1. Sleek HUD inline turn input & collapsible handoff drawer (no cramped button on main row!)
    {
      const { doc, win } = createFakeEnv(`${ORIGIN}/app/hud-sleek-handoff`);
      const prevDoc = global.document;
      const prevWin = global.window;
      global.document = doc;
      global.window = win;
      try {
        const engine = new GmahEngine({
          doc,
          win,
          settings: { language: 'zh-CN', handoffMode: 'semi', handoffTurnThreshold: 15 }
        });
        const setTurnsCalls = [];
        const setMcpCalls = [];
        const triggerCalls = [];
        let dismissCalls = 0;

        const hud = createHud({
          onSetHandoffTurnThreshold: (n) => {
            setTurnsCalls.push(n);
            engine.updateSettings({ handoffTurnThreshold: n }, false);
            hud.update(engine.getState());
          },
          onSetHandoffMcpName: (name, scope) => {
            setMcpCalls.push({ name, scope });
            engine.updateChatOverride({ handoffMcpName: name }, false);
            hud.update(engine.getState());
          },
          onTriggerHandoff: (opts) => triggerCalls.push(opts),
          onDismissHandoffPrompt: () => {
            dismissCalls += 1;
            engine.dismissHandoffPrompt();
            hud.update(engine.getState());
          }
        });
        const rootEl = hud.mount();
        engine.handoffTurnCount = 16;
        engine.handoffPressurePct = 68;
        engine.handoffPromptActive = true;
        hud.update(engine.getState());

        // Main row has NO cramped "⚡ 总结并换新" button; instead has direct inline number input + mode pill + drawer toggle
        const rowHandoff = rootEl.querySelectorAll('.gmah-row')[5];
        assert.strictEqual(rowHandoff.querySelector('.gmah-handoff-run'), null, 'Cramped run button must be moved out of main row');
        const turnInput = rowHandoff.querySelector('.gmah-handoff-turns-input');
        assert.ok(turnInput, 'Direct inline turn threshold input must exist on row');
        assert.strictEqual(turnInput.value, '15');

        // Type 25 directly into inline input -> saves immediately without opening Detailed Settings!
        turnInput.value = '25';
        turnInput.dispatchEvent('change');
        assert.deepStrictEqual(setTurnsCalls, [25]);
        assert.strictEqual(engine.settings.handoffTurnThreshold, 25);

        // Open sleek collapsible handoff drawer via panel toggle button
        const panelBtn = rowHandoff.querySelector('.gmah-handoff-panel-btn');
        panelBtn.click();
        assert.strictEqual(hud.getActivePanel(), 'handoff');
        const panel = rootEl.querySelector('.gmah-panel');
        assert.ok(panel.textContent.includes('16 / 25'));
        const mcpInp = panel.querySelector('.gmah-model-input');
        mcpInp.value = '@Desktop Commander';
        panel.querySelector('.gmah-model-save').click();
        assert.strictEqual(setMcpCalls.length, 1);
        assert.strictEqual(setMcpCalls[0].name, '@Desktop Commander');

        // Trigger "⚡ 总结并换新" from drawer
        panel.querySelector('.gmah-guide-primary-btn').click();
        assert.strictEqual(triggerCalls.length, 1);
        assert.strictEqual(triggerCalls[0].summaryOnly, false);

        // Dismiss banner via × button
        const closeBtn = rootEl.querySelector('.gmah-handoff-banner-close');
        closeBtn.click();
        assert.strictEqual(dismissCalls, 1);
        assert.strictEqual(rootEl.querySelector('.gmah-handoff-banner').style.display, 'none');

        hud.unmount();
      } finally {
        global.document = prevDoc;
        global.window = prevWin;
      }
    }

    // 2. Zero-reply dead-branch recovery: 10 consecutive "继续" with ZERO AI reply -> opens fresh chat when autoBranchOnRepeatedError=true
    {
      const env = createFakeEnv(`${ORIGIN}/app/dead-branch-zero-reply`);
      env.body.appendChild(new FakeElement('user-query', { text: '@Desktop Commander 请帮我完成整个后端迁移' }));
      env.body.appendChild(new FakeElement('model-response', { text: '已完成步骤 1 和步骤 2，核心路由已经重构完毕，接下来准备执行数据库迁移脚本。' }));
      for (let i = 0; i < 10; i++) {
        env.body.appendChild(new FakeElement('user-query', { text: '继续' }));
        env.body.appendChild(new FakeElement('model-response', { text: '' }));
      }

      let now = 500000;
      let navigatedPayload = null;
      const engine = new GmahEngine({
        doc: env.doc,
        win: env.win,
        now: () => now,
        settings: {
          enabled: true,
          autoContinue: true,
          autoBranchOnRepeatedError: true,
          maxErrorBranchesPerTask: 2,
          handoffMode: 'off',
          humanPacingEnabled: false
        },
        onHandoffNavigate: (p) => {
          navigatedPayload = p;
        }
      });
      engine.lastMutationAt = now - 5000;

      const res = engine.scanOnce();
      assert.strictEqual(res.action, 'error_branch_created');
      assert.strictEqual(res.method, 'fresh_chat_handoff');
      assert.strictEqual(res.unproductiveCount, 10);
      assert.strictEqual(res.mcpName, 'Desktop Commander');
      assert.strictEqual(env.getNavigatedUrl(), `${ORIGIN}/app`);
      assert.ok(navigatedPayload && navigatedPayload.mcpName === 'Desktop Commander');
      assert.ok(navigatedPayload.summaryText.includes('数据库迁移脚本'), 'Must carry last healthy AI progress into fresh chat');
      assert.ok(navigatedPayload.summaryText.includes('后端迁移'), 'Must carry last real user instruction into fresh chat');
      assert.ok(env.getClipboardText().includes('@Desktop Commander'));
    }

    // 3. When native Branch button exists on last healthy turn during zero-reply dead branch -> clicks native Branch first!
    {
      const env = createFakeEnv(`${ORIGIN}/app/dead-branch-native`);
      env.body.appendChild(new FakeElement('user-query', { text: '开始重构' }));
      const healthyTurn = new FakeElement('model-response', { text: '已完成第一阶段代码修改并验证通过，下一步处理第二阶段。' });
      const branchBtn = new FakeElement('button', { ariaLabel: 'Branch from here', text: '从此处展开新分支' });
      healthyTurn.appendChild(branchBtn);
      env.body.appendChild(healthyTurn);
      for (let i = 0; i < 5; i++) {
        env.body.appendChild(new FakeElement('user-query', { text: '继续' }));
        env.body.appendChild(new FakeElement('model-response', { text: '' }));
      }

      let now = 600000;
      const engine = new GmahEngine({
        doc: env.doc,
        win: env.win,
        now: () => now,
        settings: {
          enabled: true,
          autoContinue: true,
          autoBranchOnRepeatedError: true,
          handoffMode: 'off',
          humanPacingEnabled: false
        }
      });
      engine.lastMutationAt = now - 5000;

      const res = engine.scanOnce();
      assert.strictEqual(res.action, 'error_branch_created');
      assert.strictEqual(res.method, 'native_branch');
      assert.strictEqual(branchBtn.clicks, 1);
    }
  });

  // =========================================================================
  // 8. Summarize & Handoff inherits source chat settings WITHOUT polluting Global Default
  // =========================================================================
  test('feature #8: handoff fresh chat inherits per-chat model, thinking level & toggles, aligns before sending, and keeps global defaults clean', () => {
    const env = createFakeEnv(`${ORIGIN}/app/old-helium-chat`);
    let activeModel = 'Hydrogen';
    let activeLevel = 'Medium';
    let mainMenu = null;
    let subMenu = null;

    const switcherWrap = new FakeElement('bard-mode-switcher');
    const triggerBtn = new FakeElement('button', {
      className: 'input-area-switch',
      attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      text: `${activeModel} ${activeLevel}`
    });
    switcherWrap.appendChild(triggerBtn);
    env.body.appendChild(switcherWrap);

    const closeMenus = () => {
      if (subMenu && subMenu.parentNode) subMenu.remove();
      if (mainMenu && mainMenu.parentNode) mainMenu.remove();
      subMenu = null;
      mainMenu = null;
      triggerBtn.setAttribute('aria-expanded', 'false');
    };

    const openSubmenu = (subTrig) => {
      if (subMenu && subMenu.parentNode) subMenu.remove();
      subMenu = new FakeElement('div', {
        id: 'handoff-think-sub',
        className: 'mat-mdc-menu-panel',
        attrs: { role: 'menu' }
      });
      subTrig.setAttribute('aria-controls', 'handoff-think-sub');
      for (const lvl of ['Low', 'Medium', 'High', 'XHigh']) {
        const b = new FakeElement('button', {
          className: 'mat-mdc-menu-item',
          attrs: { role: 'menuitemradio', 'aria-checked': lvl === activeLevel ? 'true' : 'false' },
          text: lvl
        });
        b.addEventListener('click', () => {
          activeLevel = lvl;
          triggerBtn.textContent = `${activeModel} ${activeLevel}`;
          closeMenus();
        });
        subMenu.appendChild(b);
      }
      env.body.appendChild(subMenu);
    };

    const openMainMenu = () => {
      closeMenus();
      triggerBtn.setAttribute('aria-expanded', 'true');
      mainMenu = new FakeElement('bard-mode-switcher-menu', {
        className: 'mat-mdc-menu-panel',
        attrs: { role: 'menu' }
      });
      for (const m of [
        { key: 'Hydrogen', label: '4 Hydrogen' },
        { key: 'Helium', label: '4 Helium' },
        { key: 'Neon', label: '4 Neon' }
      ]) {
        const b = new FakeElement('button', {
          className: 'mat-mdc-menu-item bard-mode-list-button',
          attrs: { role: 'menuitemradio', 'aria-checked': m.key === activeModel ? 'true' : 'false' },
          text: m.label
        });
        b.addEventListener('click', () => {
          activeModel = m.key;
          triggerBtn.textContent = `${activeModel} ${activeLevel}`;
          closeMenus();
        });
        mainMenu.appendChild(b);
      }
      const subTrig = new FakeElement('button', {
        className: 'mat-mdc-menu-item mat-mdc-menu-item-submenu-trigger',
        attrs: { role: 'menuitem', 'aria-haspopup': 'menu' },
        text: 'Thinking level'
      });
      subTrig.addEventListener('click', () => openSubmenu(subTrig));
      mainMenu.appendChild(subTrig);
      env.body.appendChild(mainMenu);
    };

    triggerBtn.addEventListener('click', () => {
      if (mainMenu) closeMenus();
      else openMainMenu();
    });

    const inputEl = new FakeElement('div', {
      className: 'ql-editor',
      contenteditable: 'true',
      role: 'textbox',
      attrs: { 'aria-label': 'Enter a prompt' }
    });
    const sendBtn = new FakeElement('button', { className: 'send-button', ariaLabel: 'Send message' });
    env.body.appendChild(inputEl);
    env.body.appendChild(sendBtn);

    let now = 800000;
    let savedNewChatMeta = null;
    const engine = new GmahEngine({
      doc: env.doc,
      win: env.win,
      now: () => now,
      settings: {
        enabled: true,
        autoContinue: true,
        modelLockEnabled: true,
        preferredModel: '4 Neon',
        preferredThinkingLevel: 'Medium',
        silentAudioKeepalive: false,
        handoffMode: 'semi',
        humanPacingEnabled: false
      },
      chatOverrides: {
        'chat:old-helium-chat': {
          preferredModel: '4 Helium',
          preferredThinkingLevel: 'XHigh',
          handoffMode: 'auto',
          handoffMcpName: 'Desktop Commander',
          silentAudioKeepalive: true, // global is false -> must NOT resurrect on new chat!
          emergencyStopped: true, // emergencyStopped must NEVER carry over to fresh chat!
          updatedAt: now - 1000
        }
      },
      onChatOverridesSave: (_map, meta) => { savedNewChatMeta = meta; }
    });

    // Clear emergency stop on old chat only to trigger handoff navigation cleanly
    engine.clearBreaker();
    engine.chatOverrides['chat:old-helium-chat'].emergencyStopped = true;
    engine.navigateToFreshChatForHandoff(
      '=== HANDOFF START ===\n1. Done.\n2. Next step.\n=== HANDOFF END ===',
      'Desktop Commander',
      true
    );

    const payload = engine.pendingNewChatHandoff;
    assert.ok(payload && payload.inheritedChatOverride, 'Handoff payload must carry inheritedChatOverride');
    assert.strictEqual(payload.inheritedChatOverride.preferredModel, '4 Helium');
    assert.strictEqual(payload.inheritedChatOverride.preferredThinkingLevel, 'XHigh');
    assert.strictEqual(payload.inheritedChatOverride.handoffMode, 'auto');
    assert.strictEqual(payload.inheritedChatOverride.handoffMcpName, 'Desktop Commander');
    assert.strictEqual(payload.inheritedChatOverride.emergencyStopped, undefined, 'emergencyStopped must NEVER be copied into fresh chat');

    // Simulate landing on fresh /app chat (where Gemini auto-focuses the empty composer AND starts on Hydrogen Medium!)
    env.win.location.href = `${ORIGIN}/app`;
    env.doc.activeElement = inputEl;
    engine.onConversationChange(`${ORIGIN}/app`);
    engine.markPromptSentGuard(now, 8000); // Even with recent send guard active, handoff alignment must NOT stall!

    // Step 1: Applies inherited override (4 Helium · XHigh, handoffMode='auto', respects global silentAudioKeepalive=false)
    //         and immediately opens model menu to switch Hydrogen -> 4 Helium BEFORE sending handoff!
    const rOpen = engine.scanOnce();
    assert.strictEqual(rOpen.action, 'model_switch_open');
    assert.strictEqual(engine.settings.preferredModel, '4 Helium');
    assert.strictEqual(engine.settings.preferredThinkingLevel, 'XHigh');
    assert.strictEqual(engine.settings.handoffMode, 'auto');
    assert.strictEqual(engine.settings.handoffMcpName, 'Desktop Commander');
    assert.strictEqual(engine.settings.silentAudioKeepalive, false, 'Must respect global silentAudioKeepalive=false (never resurrect global OFF)');
    assert.strictEqual(engine.globalSettings.preferredModel, '4 Neon', 'Global default model MUST remain untouched');
    assert.strictEqual(engine.globalSettings.preferredThinkingLevel, 'Medium', 'Global default thinking level MUST remain untouched');
    assert.strictEqual(sendBtn.clicks, 0, 'Must NOT send handoff before aligning inherited model');

    // Step 2: Selects 4 Helium
    now += 400;
    const rSel = engine.scanOnce();
    assert.strictEqual(rSel.action, 'model_switch_select');
    assert.strictEqual(activeModel, 'Helium');

    // Step 3: Re-opens menu for XHigh thinking level
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_thinking_open');
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_thinking_level');
    assert.strictEqual(activeLevel, 'XHigh');
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switched');

    // Step 4: Now that fresh chat is on Helium XHigh, handoff injects & sends cleanly!
    now += 300;
    const rMention = engine.scanOnce();
    assert.strictEqual(rMention.action, 'handoff_mention_type');
    now += 1000;
    const rSent = engine.scanOnce();
    assert.strictEqual(rSent.action, 'handoff_new_chat_sent');
    assert.strictEqual(sendBtn.clicks, 1);

    // Step 5: Gemini assigns fresh chat URL /app/new-helium-99 -> inherited settings migrate & persist to chat:new-helium-99!
    env.win.location.href = `${ORIGIN}/app/new-helium-99`;
    engine.onConversationChange(`${ORIGIN}/app/new-helium-99`);
    assert.strictEqual(engine.conversationKey, 'chat:new-helium-99');
    assert.strictEqual(engine.settings.preferredModel, '4 Helium');
    assert.strictEqual(engine.settings.preferredThinkingLevel, 'XHigh');
    assert.strictEqual(engine.settings.handoffMode, 'auto');
    assert.strictEqual(engine.settings.handoffMcpName, 'Desktop Commander');
    assert.ok(savedNewChatMeta && savedNewChatMeta.conversationKey === 'chat:new-helium-99');
    assert.strictEqual(savedNewChatMeta.override.preferredModel, '4 Helium');

    // Step 6: Meanwhile, manually opening a normal brand-new /app chat (NOT via handoff) still uses clean Global default!
    env.win.location.href = `${ORIGIN}/app`;
    engine.onConversationChange(`${ORIGIN}/app`);
    assert.strictEqual(engine.conversationKey, 'landing');
    assert.strictEqual(engine.settings.preferredModel, '4 Neon', 'Manual new chat must cleanly follow Global default');
    assert.strictEqual(engine.settings.preferredThinkingLevel, 'Medium');
    assert.strictEqual(engine.settings.handoffMode, 'semi');
  });
}

module.exports = { runTests };
