'use strict';

const assert = require('assert');
const D = require('../defaults.js');
const {
  GmahEngine,
  WebRtcLoopbackKeepalive,
  WorkerHeartbeatKeepalive,
  SilentAudioKeepalive
} = require('../content.js');
const {
  createBackgroundController,
  mainWorldClickByToken,
  mainWorldLocateClickTargetByToken,
  mainWorldFillPromptByToken,
  mainWorldInstallOrFlushHiddenRafBridge
} = require('../background.js');
const { createPopupController } = require('../popup.js');

const ORIGIN = 'https://' + 'gemini.google.com';

// ---------------------------------------------------------------------------
// Minimal deterministic DOM harness
// ---------------------------------------------------------------------------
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
      const op = m[2];
      const expected = m[3];
      const ci = Boolean(m[4]);
      if (op === '=') {
        if (ci ? actual.toLowerCase() !== expected.toLowerCase() : actual !== expected) return false;
      } else if (op === '*=') {
        if (ci ? !actual.toLowerCase().includes(expected.toLowerCase()) : !actual.includes(expected)) return false;
      }
      rem = rem.slice(m[0].length);
    } else {
      return false;
    }
  }
  return true;
}

function matchCompound(el, part) {
  const segs = part.trim().split(/\s+/).filter(Boolean);
  if (segs.length === 0) return false;
  if (!matchSingle(el, segs[segs.length - 1])) return false;
  let cur = el.parentNode;
  for (let i = segs.length - 2; i >= 0; i--) {
    let hit = false;
    while (cur && cur.nodeType === 1) {
      if (matchSingle(cur, segs[i])) {
        hit = true;
        cur = cur.parentNode;
        break;
      }
      cur = cur.parentNode;
    }
    if (!hit) return false;
  }
  return true;
}

function matchesSelectorList(el, selList) {
  return String(selList || '')
    .split(',')
    .some((p) => matchCompound(el, p));
}

class MockEl {
  constructor(tag, doc, opts) {
    const o = opts || {};
    this.nodeType = 1;
    this.tagName = String(tag || 'DIV').toUpperCase();
    this.ownerDocument = doc;
    this.attrs = new Map();
    this.dataset = {};
    this.children = [];
    this.parentNode = null;
    this.shadowRoot = null;
    this.style = Object.assign({}, o.style || {});
    this.disabled = Boolean(o.disabled);
    this.hidden = Boolean(o.hidden);
    this.checked = Boolean(o.checked);
    this.value = o.value !== undefined ? String(o.value) : '';
    this.rect = o.rect || { left: 100, top: 200, width: 120, height: 36 };
    this._text = o.text || '';
    this._listeners = new Map();
    this.clickCount = 0;
    if (o.id) this.id = o.id;
    if (o.className) this.className = o.className;
    if (o.attrs) {
      for (const [k, v] of Object.entries(o.attrs)) this.setAttribute(k, v);
    }
  }

  get id() { return this.attrs.get('id') || ''; }
  set id(v) { this.attrs.set('id', String(v)); }
  get className() { return this.attrs.get('class') || ''; }
  set className(v) { this.attrs.set('class', String(v)); }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.documentElement || cur === this.ownerDocument.body) return true;
      cur = cur.parentNode || cur.host || null;
    }
    return false;
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return [this._text, ...this.children.map((c) => c.textContent)].filter(Boolean).join('\n');
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  get innerText() { return this.textContent; }
  set innerText(v) { this.textContent = v; }
  get classList() {
    const self = this;
    return {
      add(c) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        set.add(c);
        self.className = Array.from(set).join(' ');
      },
      remove(c) {
        const set = new Set(self.className.split(/\s+/).filter(Boolean));
        set.delete(c);
        self.className = Array.from(set).join(' ');
      },
      contains(c) { return self.className.split(/\s+/).filter(Boolean).includes(c); }
    };
  }
  appendChild(child) {
    if (!child) return child;
    if (child.parentNode && Array.isArray(child.parentNode.children)) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx >= 0) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) {
    this.attrs.delete(k);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      delete this.dataset[camel];
    }
  }
  hasAttribute(k) { return this.attrs.has(k); }
  getBoundingClientRect() {
    const r = this.rect;
    return {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
      right: r.left + r.width,
      bottom: r.top + r.height
    };
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode || cur.host || null;
    }
    return false;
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
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    const list = this._listeners.get(ev && ev.type) || [];
    for (const fn of list) fn(ev);
    return true;
  }
  focus() { this.ownerDocument.activeElement = this; }
  click() {
    this.clickCount += 1;
    this.dispatchEvent({ type: 'click', target: this });
  }
}

function createEnv(url, opts) {
  const o = opts || {};
  const doc = {
    hidden: Boolean(o.hidden),
    visibilityState: o.hidden ? 'hidden' : 'visible',
    activeElement: null,
    createElement(tag) { return new MockEl(tag, doc); },
    getElementById(id) { return doc.documentElement.querySelector(`#${id}`); },
    querySelector(sel) { return doc.documentElement.querySelector(sel); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); },
    hasFocus() { return o.focused !== undefined ? Boolean(o.focused) : !doc.hidden; }
  };
  doc.documentElement = new MockEl('html', doc);
  doc.body = new MockEl('body', doc);
  doc.documentElement.appendChild(doc.body);

  const win = {
    location: { href: url || `${ORIGIN}/app/chat-v50-audit` },
    innerWidth: o.innerWidth || 1440,
    innerHeight: o.innerHeight || 900,
    navigator: {},
    getComputedStyle(el) {
      return Object.assign(
        { display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
        (el && el.style) || {}
      );
    },
    Event: function (t, init) { this.type = t; Object.assign(this, init || {}); },
    InputEvent: function (t, init) { this.type = t; Object.assign(this, init || {}); },
    MouseEvent: function (t, init) { this.type = t; Object.assign(this, init || {}); },
    PointerEvent: function (t, init) { this.type = t; Object.assign(this, init || {}); },
    KeyboardEvent: function (t, init) { this.type = t; Object.assign(this, init || {}); }
  };
  return { doc, win };
}

function withGlobalDom(doc, win, fn) {
  const prevDoc = global.document;
  const prevWin = global.window;
  global.document = doc;
  global.window = win;
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) delete global.document;
    else global.document = prevDoc;
    if (prevWin === undefined) delete global.window;
    else global.window = prevWin;
  }
}

function runTests(test) {
  // =========================================================================
  // 1. Exhaustive Toggle-OFF Audit: Every Feature Toggle Truly Stops
  // =========================================================================
  test('v5.0 toggle-OFF audit: every disabled feature stops engine scans, cancels mid-flight flows, sets DOM kill-switches & blocks MAIN-world/CDP', () => {
    let now = 50000;
    const { doc, win } = createEnv(`${ORIGIN}/app/chat-toggle-off`, { hidden: true, focused: false });

    const turn = new MockEl('model-response', doc, { text: 'Step 1 done. Shall I proceed with the next batch?' });
    const allowCard = new MockEl('div', doc, { className: 'mcp-approval' });
    const allowBtn = new MockEl('button', doc, { text: 'Always allow' });
    const denyBtn = new MockEl('button', doc, { text: 'Deny' });
    allowCard.appendChild(allowBtn);
    allowCard.appendChild(denyBtn);

    const contBtn = new MockEl('button', doc, { text: 'Continue' });
    const switcher = new MockEl('button', doc, {
      className: 'bard-mode-switcher',
      text: 'Fast',
      attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }
    });
    switcher.appendChild(new MockEl('mat-icon', doc, { attrs: { fonticon: 'keyboard_arrow_down' } }));
    const composer = new MockEl('div', doc, {
      className: 'ql-editor',
      attrs: { contenteditable: 'true', role: 'textbox' }
    });
    const sendBtn = new MockEl('button', doc, {
      className: 'send-button',
      attrs: { 'aria-label': 'Send' }
    });
    const errCard = new MockEl('div', doc, { attrs: { role: 'alert' }, text: 'An error occurred.' });
    const retryBtn = new MockEl('button', doc, { text: 'Try again' });
    errCard.appendChild(retryBtn);

    doc.body.appendChild(switcher);
    doc.body.appendChild(turn);
    doc.body.appendChild(allowCard);
    doc.body.appendChild(contBtn);
    doc.body.appendChild(errCard);
    doc.body.appendChild(composer);
    doc.body.appendChild(sendBtn);

    const mwClicks = [];
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      ignoreStaleInitialContinue: false,
      humanPreClickDelay: false,
      onMainWorldClick: (p) => mwClicks.push(p),
      settings: {
        enabled: true,
        autoAllow: false,
        autoContinue: false,
        autoTypeContinueWhenNoChip: false,
        autoErrorRecoverEnabled: false,
        autoBranchOnRepeatedError: false,
        modelLockEnabled: false,
        preferredModel: '4 Neon',
        stallAlertEnabled: false,
        stallAutoRecoverEnabled: false,
        handoffMode: 'off',
        humanPacingEnabled: false,
        idleSettleMs: 0
      }
    });

    // DOM kill-switches must be active immediately on init
    assert.strictEqual(doc.documentElement.getAttribute('data-gmah-disabled'), null);
    assert.strictEqual(doc.documentElement.getAttribute('data-gmah-allow-disabled'), '1');
    assert.strictEqual(doc.documentElement.getAttribute('data-gmah-continue-disabled'), '1');
    assert.strictEqual(doc.documentElement.getAttribute('data-gmah-model-lock-disabled'), '1');

    // Scan with every sub-feature OFF: NOTHING may be clicked
    const r0 = engine.scanOnce();
    assert.strictEqual(r0.action, 'noop');
    assert.strictEqual(r0.reason, 'auto_continue_off');
    assert.strictEqual(allowBtn.clickCount, 0, 'autoAllow=false must never click Always allow');
    assert.strictEqual(contBtn.clickCount, 0, 'autoContinue=false must never click Continue');
    assert.strictEqual(switcher.clickCount, 0, 'modelLockEnabled=false must never click model switcher');
    assert.strictEqual(retryBtn.clickCount, 0, 'autoErrorRecoverEnabled=false must never click Try again');
    assert.strictEqual(mwClicks.length, 0);

    // Native user thinking-level pick when modelLockEnabled=false must NOT write override
    assert.strictEqual(engine.recordUserSelectedThinkingLevel('High'), false);
    assert.strictEqual(Object.keys(engine.getCurrentChatOverride()).length, 0);

    // MAIN-world click & CDP locator MUST reject allow, continue, send, and model_* when kill-switches are set
    withGlobalDom(doc, win, () => {
      allowBtn.setAttribute('data-gmah-click-target', 'tok-allow');
      assert.strictEqual(mainWorldClickByToken('tok-allow', 1, 'allow').reason, 'allow_disabled');
      assert.strictEqual(mainWorldLocateClickTargetByToken('tok-allow', 'allow').reason, 'allow_disabled');

      contBtn.setAttribute('data-gmah-click-target', 'tok-cont');
      assert.strictEqual(mainWorldClickByToken('tok-cont', 1, 'continue').reason, 'continue_disabled');
      assert.strictEqual(mainWorldLocateClickTargetByToken('tok-cont', 'continue').reason, 'continue_disabled');

      switcher.setAttribute('data-gmah-click-target', 'tok-model');
      assert.strictEqual(mainWorldClickByToken('tok-model', 1, 'model_trigger').reason, 'model_lock_disabled');
      assert.strictEqual(mainWorldLocateClickTargetByToken('tok-model', 'model_trigger').reason, 'model_lock_disabled');
      assert.strictEqual(mainWorldClickByToken('tok-model', 1, 'model_option').reason, 'model_lock_disabled');
      assert.strictEqual(mainWorldClickByToken('tok-model', 1, 'thinking_level').reason, 'model_lock_disabled');

      // Explicit manual: true still works for user-initiated manual model switch
      const manualRes = mainWorldLocateClickTargetByToken('tok-model', 'model_trigger', { manual: true });
      assert.strictEqual(manualRes.found, true);
    });

    // Mid-flight cancellation: seed in-flight automatic flows and disable their toggles -> all abort immediately
    engine.updateSettings({
      enabled: true,
      autoContinue: true,
      autoErrorRecoverEnabled: true,
      autoBranchOnRepeatedError: true,
      modelLockEnabled: true,
      stallAutoRecoverEnabled: true,
      handoffMode: 'auto'
    }, false);
    engine.errorContinueFlow = { phase: 'sending', phaseAt: now - 1000, promptText: '继续', inputEl: composer };
    engine.errorBranchFlow = { startedAt: now - 100, userQueryEl: null };
    engine.modelGuard = { phase: 'selecting', targetModel: '4 Neon', manual: false, phaseAt: now, startedAt: now };
    engine.stallRecovery = { phase: 'sending', manual: false, promptText: '继续', phaseAt: now - 1000, startedAt: now - 2000 };
    engine.handoffFlow = { phase: 'awaiting_summary', manual: false, startedAt: now, phaseAt: now };
    engine.pendingNewChatHandoff = { summaryText: '=== HANDOFF START ===\nx\n=== HANDOFF END ===', manual: false, expiresAt: now + 60000 };

    // Turn off autoContinue -> cancels errorContinueFlow & stallRecovery
    engine.updateSettings({ autoContinue: false }, false);
    assert.strictEqual(engine.errorContinueFlow, null);
    assert.strictEqual(engine.stallRecovery, null);

    // Re-seed errorContinueFlow directly (with errorBranchFlow clear) and confirm stepErrorRecovery itself aborts when autoContinue=false
    engine.errorBranchFlow = null;
    engine.errorContinueFlow = { phase: 'sending', phaseAt: now - 1000, promptText: '继续', inputEl: composer };
    engine.stepErrorRecovery(now, [turn], [doc], []);
    assert.strictEqual(engine.errorContinueFlow, null, 'stepErrorRecovery must abort sending flow when autoContinue=false');

    // Re-seed errorBranchFlow and turn off autoBranchOnRepeatedError -> cancels errorBranchFlow
    engine.errorBranchFlow = { startedAt: now - 100, userQueryEl: null };
    engine.updateSettings({ autoBranchOnRepeatedError: false }, false);
    assert.strictEqual(engine.errorBranchFlow, null);

    // Turn off modelLockEnabled -> cancels automatic modelGuard
    engine.updateSettings({ modelLockEnabled: false }, false);
    assert.strictEqual(engine.modelGuard, null);

    // Turn off handoffMode -> cancels non-manual handoffFlow & non-manual pendingNewChatHandoff
    engine.updateSettings({ handoffMode: 'off' }, false);
    assert.strictEqual(engine.handoffFlow, null);
    assert.strictEqual(engine.pendingNewChatHandoff, null);

    // Turn off master enabled -> non-manual pendingNewChatHandoff CANNOT bypass !enabled in scanOnce()
    engine.updateSettings({ enabled: true, handoffMode: 'auto' }, false);
    engine.pendingNewChatHandoff = { summaryText: '=== HANDOFF START ===\nx\n=== HANDOFF END ===', manual: false, expiresAt: now + 60000 };
    engine.updateSettings({ enabled: false }, false);
    assert.strictEqual(doc.documentElement.getAttribute('data-gmah-disabled'), '1');
    assert.strictEqual(engine.pendingNewChatHandoff, null);
    // Even if re-assigned artificially, scanOnce must still return noop/disabled!
    engine.pendingNewChatHandoff = { summaryText: '=== HANDOFF START ===\nx\n=== HANDOFF END ===', manual: false, expiresAt: now + 60000 };
    const disabledScan = engine.scanOnce();
    assert.strictEqual(disabledScan.action, 'noop');
    assert.strictEqual(disabledScan.reason, 'disabled');
    assert.strictEqual(sendBtn.clickCount, 0);
  });

  // =========================================================================
  // 2. background.js Service Worker Enforcement for Every Action Kind
  // =========================================================================
  test('v5.0 background.js guard audit: blocks allow, continue, send, fill, and automatic model_*/thinking_* when disabled globally or per-chat', () => {
    const chatUrl = `${ORIGIN}/app/chat-sw-guard`;
    const execCalls = [];
    const storageData = {
      [D.STORAGE_KEY]: {
        enabled: true,
        autoAllow: false,
        autoContinue: false,
        modelLockEnabled: false,
        handoffMode: 'off',
        backgroundMode: true
      },
      [D.CHAT_OVERRIDES_KEY]: {}
    };

    const api = {
      runtime: { lastError: null, onConnect: { addListener() {} }, onMessage: { addListener() {} } },
      storage: {
        local: {
          get(keys, cb) { cb(Object.assign({}, storageData)); },
          set(obj, cb) { Object.assign(storageData, obj); if (cb) cb(); }
        },
        onChanged: { addListener() {} }
      },
      scripting: {
        executeScript(spec, cb) {
          execCalls.push(spec);
          if (cb) cb([{ result: { clicked: true, filled: true, sent: true } }]);
        }
      },
      tabs: { query(_q, cb) { cb([]); }, update() {}, onUpdated: { addListener() {} }, onRemoved: { addListener() {} }, onActivated: { addListener() {} } },
      alarms: { create() {}, clear() {}, onAlarm: { addListener() {} } },
      windows: { onFocusChanged: { addListener() {} } },
      notifications: { onClicked: { addListener() {} } }
    };

    const bg = createBackgroundController(api);
    bg.init();

    const responses = [];
    const send = (msg) => {
      let resp = null;
      bg.handleRuntimeMessage(msg, { tab: { id: 7, url: chatUrl } }, (r) => { resp = r; });
      responses.push(resp);
      return resp;
    };

    // Automatic allow -> blocked
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't1', kind: 'allow' }).reason, 'allow_disabled');
    // Automatic continue & send -> blocked
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't2', kind: 'continue' }).reason, 'continue_disabled');
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't3', kind: 'send' }).reason, 'continue_disabled');
    // Automatic fill -> blocked
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_FILL_PROMPT', token: 't4', text: '继续', autoSend: true }).reason, 'continue_disabled');
    // Automatic model_trigger / model_option / thinking_level / thinking_submenu_trigger -> ALL blocked!
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't5', kind: 'model_trigger' }).reason, 'model_lock_disabled');
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't6', kind: 'model_option' }).reason, 'model_lock_disabled');
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't7', kind: 'thinking_level' }).reason, 'model_lock_disabled');
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't8', kind: 'thinking_submenu_trigger' }).reason, 'model_lock_disabled');
    // Non-manual handoff when handoffMode === 'off' -> blocked!
    assert.strictEqual(
      send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't9', kind: 'send', guardOpts: { handoff: true, manual: false } }).reason,
      'continue_disabled'
    );
    assert.strictEqual(execCalls.length, 0, 'ZERO executeScript calls allowed while features are OFF');

    // Explicit manual: true for model switch IS allowed
    const manualModelResp = send({
      type: 'GMAH_MAIN_WORLD_CLICK',
      token: 't10',
      kind: 'model_trigger',
      guardOpts: { manual: true }
    });
    assert.strictEqual(manualModelResp.ok, true);
    assert.strictEqual(execCalls.length, 1);

    // Master switch OFF -> blocks even if modelLockEnabled/autoAllow/autoContinue are true
    bg.handleStorageChanged(
      {
        [D.STORAGE_KEY]: {
          newValue: {
            enabled: false,
            autoAllow: true,
            autoContinue: true,
            modelLockEnabled: true,
            handoffMode: 'auto',
            backgroundMode: false
          }
        }
      },
      'local'
    );
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't11', kind: 'model_trigger' }).reason, 'disabled');
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't12', kind: 'allow' }).reason, 'disabled');
    assert.strictEqual(send({ type: 'GMAH_MAIN_WORLD_CLICK', token: 't13', kind: 'continue' }).reason, 'disabled');
    assert.strictEqual(execCalls.length, 1);
  });

  // =========================================================================
  // 3. Global Disable Prunes Conflicting Per-Chat Overrides & Pending Writes
  // =========================================================================
  test('v5.0 override pruning audit: global disable prunes chatOverrides & pendingChatOverrideWrites without resurrection (Engine + Popup)', () => {
    const { doc, win } = createEnv(`${ORIGIN}/app/chat-prune-1`);
    let savedOverrides = null;
    const engine = new GmahEngine({
      doc,
      win,
      settings: { enabled: true, autoContinue: true, modelLockEnabled: true, handoffMode: 'auto' },
      chatOverrides: {
        'chat:chat-prune-1': {
          enabled: true,
          autoContinue: true,
          modelLockEnabled: true,
          handoffMode: 'auto'
        },
        'chat:chat-prune-2': {
          autoContinue: true,
          modelLockEnabled: true
        }
      },
      onChatOverridesSave: (map) => { savedOverrides = JSON.parse(JSON.stringify(map)); }
    });

    // Simulate stale in-flight pendingChatOverrideWrites trying to resurrect autoContinue=true & modelLockEnabled=true
    engine.pendingChatOverrideWrites.set('chat:chat-prune-1', {
      seq: 5,
      override: { enabled: true, autoContinue: true, modelLockEnabled: true, handoffMode: 'auto' }
    });

    // Turn off globally (even if repeated when prevGlobal was already false via targeted patch)
    engine.updateSettings({ autoContinue: false }, true);
    engine.updateSettings({ modelLockEnabled: false }, true);
    engine.updateSettings({ handoffMode: 'off' }, true);

    assert.strictEqual(engine.settings.autoContinue, false);
    assert.strictEqual(engine.settings.modelLockEnabled, false);
    assert.strictEqual(engine.settings.handoffMode, 'off');
    assert.strictEqual(savedOverrides['chat:chat-prune-2'], undefined, 'empty pruned chat entry must be removed');
    assert.strictEqual(savedOverrides['chat:chat-prune-1'].autoContinue, undefined);
    assert.strictEqual(savedOverrides['chat:chat-prune-1'].modelLockEnabled, undefined);
    assert.strictEqual(savedOverrides['chat:chat-prune-1'].handoffMode, undefined);

    // Incoming storage.onChanged with pruned map MUST NOT resurrect autoContinue/modelLockEnabled from pendingChatOverrideWrites
    engine.setChatOverridesMap(savedOverrides);
    assert.strictEqual(engine.settings.autoContinue, false, 'autoContinue must NOT resurrect after setChatOverridesMap');
    assert.strictEqual(engine.settings.modelLockEnabled, false, 'modelLockEnabled must NOT resurrect after setChatOverridesMap');
    assert.strictEqual(engine.settings.handoffMode, 'off', 'handoffMode must NOT resurrect after setChatOverridesMap');

    // Popup pruning audit: unchecking toggle, changing handoffMode='off', and clicking btnDefaults all prune chatOverrides
    const popupDoc = createEnv(`${ORIGIN}/app/chat-prune-1`).doc;
    const makeEl = (tag, id, extra) => {
      const e = new MockEl(tag, popupDoc, Object.assign({ id }, extra || {}));
      popupDoc.body.appendChild(e);
      return e;
    };
    const autoContChk = makeEl('input', 'autoContinue', { checked: true });
    const modelLockChk = makeEl('input', 'modelLockEnabled', { checked: true });
    const handoffSel = makeEl('select', 'handoffMode', { value: 'auto' });
    const btnDefaults = makeEl('button', 'btnDefaults');
    const toastEl = makeEl('div', 'toast');
    void toastEl;

    const store = {
      [D.STORAGE_KEY]: Object.assign({}, D.DEFAULT_SETTINGS, {
        autoContinue: true,
        modelLockEnabled: true,
        handoffMode: 'auto'
      }),
      [D.CHAT_OVERRIDES_KEY]: {
        'chat:chat-prune-1': {
          autoContinue: true,
          modelLockEnabled: true,
          handoffMode: 'auto',
          silentAudioKeepalive: true
        }
      },
      [D.STATS_KEY]: D.createEmptyStats()
    };

    const popupApi = {
      runtime: { lastError: null, sendMessage(_m, cb) { if (cb) cb({ ok: true }); } },
      storage: {
        local: {
          get(keys, cb) {
            const out = {};
            for (const k of (Array.isArray(keys) ? keys : [keys])) out[k] = store[k];
            cb(out);
          },
          set(obj, cb) {
            Object.assign(store, obj);
            if (cb) cb();
          }
        }
      },
      tabs: { query(_q, cb) { cb([]); } }
    };

    const popupCtrl = createPopupController(popupDoc, popupApi);
    popupCtrl.init();

    // Uncheck autoContinue in Popup -> must prune per-chat autoContinue: true
    autoContChk.checked = false;
    autoContChk.dispatchEvent({ type: 'change' });
    assert.strictEqual(store[D.CHAT_OVERRIDES_KEY]['chat:chat-prune-1'].autoContinue, undefined);

    // Set handoffMode to 'off' in Popup -> must prune per-chat handoffMode: 'auto'
    handoffSel.value = 'off';
    handoffSel.dispatchEvent({ type: 'change' });
    assert.strictEqual(store[D.CHAT_OVERRIDES_KEY]['chat:chat-prune-1'].handoffMode, undefined);

    // Uncheck modelLockEnabled in Popup -> must prune per-chat modelLockEnabled: true
    modelLockChk.checked = false;
    modelLockChk.dispatchEvent({ type: 'change' });
    assert.strictEqual(store[D.CHAT_OVERRIDES_KEY]['chat:chat-prune-1'].modelLockEnabled, undefined);

    // Click btnDefaults (where silentAudioKeepalive=false) -> prunes silentAudioKeepalive and deletes empty entry
    btnDefaults.click();
    assert.strictEqual(store[D.CHAT_OVERRIDES_KEY]['chat:chat-prune-1'], undefined);
  });

  // =========================================================================
  // 4. Positive Functionality Audit: Every Feature ON Works Properly
  // =========================================================================
  test('v5.0 toggle-ON audit: Allow, Continue, Model Lock (ignoring benign confirmation toast), Error Retry & Stall Recover all work when ON', () => {
    let now = 80000;
    const { doc, win } = createEnv(`${ORIGIN}/app/chat-toggle-on`);

    const switcherHost = new MockEl('bard-mode-switcher', doc);
    const switcher = new MockEl('button', doc, {
      className: 'bard-mode-switcher-button',
      text: 'Fast',
      attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }
    });
    switcher.appendChild(new MockEl('mat-icon', doc, { attrs: { fonticon: 'keyboard_arrow_down' } }));
    switcherHost.appendChild(switcher);
    const turn = new MockEl('model-response', doc, { text: 'Phase 1 complete. Ready to proceed with Phase 2.' });
    const allowCard = new MockEl('div', doc, { className: 'mcp-approval' });
    const allowBtn = new MockEl('button', doc, { text: 'Always allow' });
    allowCard.appendChild(allowBtn);
    const contBtn = new MockEl('button', doc, { text: 'Continue' });
    doc.body.appendChild(switcherHost);
    doc.body.appendChild(turn);
    doc.body.appendChild(allowCard);
    doc.body.appendChild(contBtn);

    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      ignoreStaleInitialContinue: false,
      humanPreClickDelay: false,
      settings: {
        enabled: true,
        autoAllow: true,
        autoContinue: true,
        modelLockEnabled: true,
        preferredModel: '4 Neon',
        humanPacingEnabled: false,
        idleSettleMs: 0,
        continueCooldownMs: 0
      }
    });

    // 1) Auto-Allow runs first
    const rAllow = engine.scanOnce();
    assert.strictEqual(rAllow.action, 'clicked_allow');
    assert.strictEqual(allowBtn.clickCount, 1);
    allowCard.remove();

    // 2) Model Lock opens switcher next (after allow settle window)
    now += 6500;
    const rModelOpen = engine.scanOnce();
    assert.strictEqual(rModelOpen.action, 'model_switch_open');
    assert.strictEqual(switcher.clickCount, 1);

    // Open menu with 4 Neon option
    const menu = new MockEl('div', doc, { attrs: { role: 'menu' } });
    const optNeon = new MockEl('button', doc, {
      attrs: { role: 'menuitemradio', 'aria-checked': 'false' },
      text: 'Deeper analysis\n4 Neon'
    });
    menu.appendChild(optNeon);
    doc.body.appendChild(menu);

    now += 400;
    const rModelSelect = engine.scanOnce();
    assert.strictEqual(rModelSelect.action, 'model_switch_select');
    assert.strictEqual(optNeon.clickCount, 1);

    // Benign "Switched to 4 Neon" toast appears + switcher updates to 4 Neon
    menu.remove();
    switcher.textContent = '4 Neon';
    const benignToast = new MockEl('div', doc, { attrs: { role: 'alert' }, text: 'Switched to 4 Neon' });
    doc.body.appendChild(benignToast);

    now += 400;
    const rModelVerify = engine.scanOnce();
    assert.strictEqual(rModelVerify.action, 'model_switched', 'benign "Switched to 4 Neon" must NOT trip error');
    assert.strictEqual(engine.circuitBreaker.tripped, false);
    benignToast.remove();

    // Wrong-model toast "Switched to 4 Hydrogen" MUST still be caught as error
    const wrongToast = new MockEl('div', doc, { attrs: { role: 'alert' }, text: 'Switched to 4 Hydrogen' });
    doc.body.appendChild(wrongToast);
    assert.strictEqual(engine.detectModelSwitchErrorBanner([doc], '4 Neon'), 'switched to');
    wrongToast.remove();

    // 3) Auto-Continue clicks Continue now that model is locked
    now += 400;
    const rCont = engine.scanOnce();
    assert.strictEqual(rCont.action, 'clicked_continue');
    assert.strictEqual(contBtn.clickCount, 1);
  });

  // =========================================================================
  // 5. Background Anti-Freeze Audit: Mode 1 (WebRTC + Worker + rAF + Per-Tab SW)
  // =========================================================================
  test('v5.0 background Mode 1 audit: WebRTC + Worker + rAF bridge + SW heartbeat isolate per-tab bg state and tear down cleanly', () => {
    // 5A. WebRtcLoopbackKeepalive lifecycle
    let closedPcs = 0;
    let closedDcs = 0;
    let sentPings = 0;
    let clearedIntervals = 0;
    class FakePC {
      constructor() { this.ice = null; }
      createDataChannel() {
        const dc = {
          readyState: 'open',
          send() { sentPings += 1; },
          close() { closedDcs += 1; }
        };
        this._dc = dc;
        return dc;
      }
      async createOffer() { return { type: 'offer' }; }
      async createAnswer() { return { type: 'answer' }; }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      async addIceCandidate() {}
      close() { closedPcs += 1; }
    }
    const fakeWin1 = {
      RTCPeerConnection: FakePC,
      setInterval() { return 99; },
      clearInterval() { clearedIntervals += 1; }
    };
    const rtc = new WebRtcLoopbackKeepalive(fakeWin1);
    rtc.sync(true);
    assert.strictEqual(rtc.state, 'connecting');
    // Simulate DataChannel open -> pulse -> deactivate
    rtc.dc1.onopen();
    assert.strictEqual(rtc.state, 'active');
    assert.strictEqual(rtc.pulse(), true);
    assert.strictEqual(sentPings, 1);
    rtc.sync(false);
    assert.strictEqual(rtc.state, 'off');
    assert.strictEqual(closedPcs, 2);
    assert.ok(closedDcs >= 1);
    assert.ok(clearedIntervals >= 1);

    // 5B. WorkerHeartbeatKeepalive lifecycle
    let workerTicks = 0;
    let workerTerminated = false;
    let blobRevoked = false;
    let lastWorker = null;
    class FakeWorker {
      constructor() { lastWorker = this; this.msgs = []; }
      postMessage(m) { this.msgs.push(m); }
      terminate() { workerTerminated = true; }
    }
    const fakeWin2 = {
      Worker: FakeWorker,
      Blob: function (parts) { this.parts = parts; },
      URL: {
        createObjectURL() { return 'blob:gmah-test'; },
        revokeObjectURL() { blobRevoked = true; }
      }
    };
    const wh = new WorkerHeartbeatKeepalive(fakeWin2, () => { workerTicks += 1; }, { intervalMs: 500 });
    assert.strictEqual(wh.sync(true), 'active');
    lastWorker.onmessage({ data: 12345 });
    assert.strictEqual(workerTicks, 1);
    assert.strictEqual(wh.sync(false), 'off');
    assert.strictEqual(workerTerminated, true);
    assert.strictEqual(blobRevoked, true);
    // Late message after stop must be ignored
    lastWorker.onmessage({ data: 12346 });
    assert.strictEqual(workerTicks, 1);

    // 5C. MAIN-world hidden rAF bridge honors data-gmah-bg-active AND data-gmah-disabled
    const { doc: rafDoc, win: rafWin } = createEnv(`${ORIGIN}/app/chat-raf`, { hidden: true });
    let pendingTimeouts = [];
    rafWin.requestAnimationFrame = () => 1;
    rafWin.cancelAnimationFrame = () => {};
    rafWin.setTimeout = (fn) => { pendingTimeouts.push(fn); return pendingTimeouts.length; };
    rafWin.clearTimeout = () => {};
    rafWin.performance = { now: () => 100 };

    rafDoc.documentElement.setAttribute('data-gmah-bg-active', '1');
    let rafRan = 0;
    withGlobalDom(rafDoc, rafWin, () => {
      mainWorldInstallOrFlushHiddenRafBridge();
      rafWin.requestAnimationFrame(() => { rafRan += 1; });
      const res1 = mainWorldInstallOrFlushHiddenRafBridge();
      assert.strictEqual(res1.flushed, 1);
      assert.strictEqual(rafRan, 1);

      // Now disable extension -> bridge must NOT flush or run fallback timers!
      pendingTimeouts = [];
      rafWin.requestAnimationFrame(() => { rafRan += 1; });
      rafDoc.documentElement.setAttribute('data-gmah-disabled', '1');
      const res2 = mainWorldInstallOrFlushHiddenRafBridge();
      assert.strictEqual(res2.flushed, 0);
      for (const fn of pendingTimeouts) fn();
      assert.strictEqual(rafRan, 1, 'rAF timer fallback must NOT fire once data-gmah-disabled=1');
    });

    // 5D. Service Worker per-tab isolation in tickConnectedPorts & discard protection
    let clock = 10000;
    const intervals = [];
    const pingsByTab = { 1: 0, 2: 0 };
    const wakesByTab = { 1: 0, 2: 0 };
    const discardUpdates = [];
    const tab1Url = `${ORIGIN}/app/chat-bg-on`;
    const tab2Url = `${ORIGIN}/app/chat-bg-off`;

    const swStorage = {
      [D.STORAGE_KEY]: { enabled: true, backgroundMode: true, preventTabDiscard: true },
      [D.CHAT_OVERRIDES_KEY]: {
        'chat:chat-bg-off': { backgroundMode: false }
      }
    };
    const swApi = {
      runtime: { lastError: null, onConnect: { addListener() {} }, onMessage: { addListener() {} } },
      storage: {
        local: { get(_k, cb) { cb(Object.assign({}, swStorage)); } },
        onChanged: { addListener() {} }
      },
      scripting: {
        executeScript(spec, cb) {
          if (spec && spec.func === mainWorldInstallOrFlushHiddenRafBridge) {
            wakesByTab[spec.target.tabId] = (wakesByTab[spec.target.tabId] || 0) + 1;
          }
          if (cb) cb([{ result: { installed: true, flushed: 0 } }]);
        }
      },
      tabs: {
        update(tabId, props, cb) { discardUpdates.push({ tabId, props }); if (cb) cb(); },
        query(_q, cb) { cb([{ id: 1, url: tab1Url }, { id: 2, url: tab2Url }]); },
        onUpdated: { addListener() {} },
        onRemoved: { addListener() {} },
        onActivated: { addListener() {} }
      },
      alarms: { create() {}, clear() {}, onAlarm: { addListener() {} } },
      windows: { onFocusChanged: { addListener() {} } },
      notifications: { onClicked: { addListener() {} } }
    };

    const bg = createBackgroundController(
      swApi,
      {
        setInterval(fn) { intervals.push(fn); return intervals.length; },
        clearInterval() {},
        setTimeout(fn) { return 1; },
        clearTimeout() {}
      },
      () => clock
    );
    bg.init();

    const makePort = (tabId, url) => {
      const msgListeners = [];
      return {
        name: 'gmah-tab',
        sender: { tab: { id: tabId, url } },
        postMessage(m) { if (m && m.type === 'GMAH_BG_TICK') pingsByTab[tabId] += 1; },
        onMessage: { addListener(fn) { msgListeners.push(fn); } },
        onDisconnect: { addListener() {} },
        emit(m) { for (const fn of msgListeners) fn(m); }
      };
    };

    const p1 = makePort(1, tab1Url);
    const p2 = makePort(2, tab2Url);
    bg.handleConnect(p1);
    bg.handleConnect(p2);
    p1.emit({ type: 'GMAH_TAB_HELLO', url: tab1Url, hidden: true });
    p2.emit({ type: 'GMAH_TAB_HELLO', url: tab2Url, hidden: true });

    // Run 2 heartbeat ticks -> Tab 1 gets woken & pinged; Tab 2 (bg=false) gets ZERO wakes & ZERO pings!
    const tickFn = intervals[intervals.length - 1];
    assert.strictEqual(typeof tickFn, 'function');
    clock += 1500;
    tickFn();
    clock += 1500;
    tickFn();

    assert.ok(pingsByTab[1] >= 2, 'active bg tab must receive heartbeat ticks');
    assert.ok(wakesByTab[1] >= 1, 'active hidden bg tab must receive renderer wake');
    assert.strictEqual(pingsByTab[2], 0, 'bg-disabled tab must NEVER receive heartbeat ticks');
    assert.strictEqual(wakesByTab[2], 0, 'bg-disabled tab must NEVER receive renderer wakes');
    const lastDiscardTab1 = discardUpdates.filter((u) => u.tabId === 1).pop();
    const lastDiscardTab2 = discardUpdates.filter((u) => u.tabId === 2).pop();
    assert.strictEqual(lastDiscardTab1.props.autoDiscardable, false);
    assert.strictEqual(lastDiscardTab2.props.autoDiscardable, true);
  });

  // =========================================================================
  // 6. Background Anti-Freeze Audit: Mode 2 CDP Kernel Attach/Isolate/Detach
  // =========================================================================
  test('v5.0 background Mode 2 CDP audit: per-tab attach isolation, mid-flight cancel detach, navigation detach & full shutdown', () => {
    const tabOnUrl = `${ORIGIN}/app/chat-cdp-on`;
    const tabOffUrl = `${ORIGIN}/app/chat-cdp-off`;
    const attached = new Set();
    const cdpCommands = [];
    let pendingAttachCb = null;
    let deferNextAttach = false;

    const swStorage = {
      [D.STORAGE_KEY]: { enabled: true, backgroundMode: true, cdpKeepaliveEnabled: false },
      [D.CHAT_OVERRIDES_KEY]: {
        'chat:chat-cdp-off': { backgroundMode: false }
      }
    };

    const swApi = {
      runtime: { lastError: null, onConnect: { addListener() {} }, onMessage: { addListener() {} } },
      storage: {
        local: { get(_k, cb) { cb(Object.assign({}, swStorage)); } },
        onChanged: { addListener() {} }
      },
      permissions: { contains(_p, cb) { cb(true); } },
      debugger: {
        attach(target, _ver, cb) {
          const finish = () => {
            attached.add(target.tabId);
            if (cb) cb();
          };
          if (deferNextAttach) {
            deferNextAttach = false;
            pendingAttachCb = finish;
            return;
          }
          finish();
        },
        detach(target, cb) {
          attached.delete(target.tabId);
          if (cb) cb();
        },
        sendCommand(target, method, params, cb) {
          cdpCommands.push({ tabId: target.tabId, method, params });
          if (cb) cb({});
        },
        onDetach: { addListener() {} }
      },
      tabs: {
        query(_q, cb) { cb([{ id: 10, url: tabOnUrl }, { id: 20, url: tabOffUrl }]); },
        update() {},
        sendMessage(_id, _m, cb) { if (cb) cb(); },
        onUpdated: { addListener() {} },
        onRemoved: { addListener() {} },
        onActivated: { addListener() {} }
      },
      scripting: {
        executeScript(spec, cb) {
          if (cb) cb([{ result: { found: true, hasCoords: true, x: 150, y: 240 } }]);
        }
      },
      alarms: { create() {}, clear() {}, onAlarm: { addListener() {} } },
      windows: { onFocusChanged: { addListener() {} } },
      notifications: { onClicked: { addListener() {} } }
    };

    const bg = createBackgroundController(swApi);
    bg.init();

    // 1) Enable CDP with syncAll: true -> MUST attach ONLY to tab 10 (bg active), NEVER tab 20 (bg off)!
    let syncRes = null;
    bg.handleRuntimeMessage({ type: 'GMAH_CDP_SYNC', enabled: true, syncAll: true }, {}, (r) => { syncRes = r; });
    assert.strictEqual(syncRes.ok, true);
    assert.strictEqual(syncRes.attachedCount, 1);
    assert.strictEqual(attached.has(10), true);
    assert.strictEqual(attached.has(20), false);
    assert.ok(cdpCommands.some((c) => c.tabId === 10 && c.method === 'Page.setWebLifecycleState' && c.params.state === 'active'));
    assert.ok(cdpCommands.some((c) => c.tabId === 10 && c.method === 'Emulation.setFocusEmulationEnabled' && c.params.enabled === true));

    // 2) CDP trusted click dispatches full Input.dispatchMouseEvent sequence on tab 10
    cdpCommands.length = 0;
    let clickRes = null;
    bg.handleRuntimeMessage(
      { type: 'GMAH_MAIN_WORLD_CLICK', token: 'tok-cdp', kind: 'continue', attempt: 1 },
      { tab: { id: 10, url: tabOnUrl } },
      (r) => { clickRes = r; }
    );
    assert.strictEqual(clickRes.ok, true);
    assert.strictEqual(clickRes.result.method, 'cdp_trusted');
    assert.deepStrictEqual(
      cdpCommands.filter((c) => c.method === 'Input.dispatchMouseEvent').map((c) => c.params.type),
      ['mouseMoved', 'mousePressed', 'mouseReleased']
    );

    // 3) Navigating tab 10 to a bg-disabled conversation MUST immediately detach CDP!
    cdpCommands.length = 0;
    bg.handleTabUpdated(10, { url: tabOffUrl }, { id: 10, url: tabOffUrl });
    assert.strictEqual(attached.has(10), false, 'navigating to bg-disabled chat must immediately detach CDP');
    assert.ok(cdpCommands.some((c) => c.tabId === 10 && c.method === 'Emulation.setFocusEmulationEnabled' && c.params.enabled === false));

    // 4) Mid-flight attach race: if user disables CDP while debugger.attach is pending, callback must immediately detach!
    bg.handleRuntimeMessage({ type: 'GMAH_CDP_SYNC', enabled: false, syncAll: true }, {}, () => {});
    deferNextAttach = true;
    let raceRes = null;
    bg.handleRuntimeMessage({ type: 'GMAH_CDP_SYNC', enabled: true, tabId: 10 }, { tab: { id: 10, url: tabOnUrl } }, (r) => { raceRes = r; });
    assert.strictEqual(typeof pendingAttachCb, 'function');
    // User turns CDP OFF before Chrome finishes attach
    bg.handleRuntimeMessage({ type: 'GMAH_CDP_SYNC', enabled: false, syncAll: true }, {}, () => {});
    pendingAttachCb();
    assert.strictEqual(attached.has(10), false, 'mid-flight disabled attach must immediately detach');
    assert.strictEqual(raceRes.reason, 'disabled_during_attach');
  });
}

module.exports = { runTests };
