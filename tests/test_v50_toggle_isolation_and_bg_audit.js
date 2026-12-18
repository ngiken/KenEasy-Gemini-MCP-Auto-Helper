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
    createElement(tag, elOpts) { return new MockEl(tag, doc, elOpts); },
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

  // =========================================================================
  // 7. Anti-Immediate-Cancel Guard: No Send->Stop Double-Click & Fresh Chat Shield
  // =========================================================================
  test('v5.0.1 anti-cancel guard: single-channel Send never hits morphed Stop, blocks Enter on Send/Stop, and shields new chats from background ModelGuard', () => {
    // 1) Sending via missing-chip / handoff must NEVER double-click a Send button that morphs into Stop in-place
    const { doc, win } = createEnv(`${ORIGIN}/app`, { hidden: true, focused: false });
    let now = 500000;
    const editor = doc.createElement('div', {
      className: 'ql-editor',
      attrs: { contenteditable: 'true', role: 'textbox' }
    });
    const sendStopBtn = doc.createElement('button', {
      className: 'send-button',
      attrs: { 'aria-label': 'Send message' }
    });
    let cancelHits = 0;
    let enterEvents = 0;
    sendStopBtn.addEventListener('keydown', (ev) => {
      if (ev && ev.key === 'Enter') enterEvents += 1;
    });
    sendStopBtn.addEventListener('click', () => {
      if (sendStopBtn.className.includes('stop')) {
        cancelHits += 1;
        return;
      }
      // Realistic Gemini: Send button morphs into Stop in-place while Quill clears editor asynchronously!
      sendStopBtn.className = 'send-button stop';
      sendStopBtn.setAttribute('aria-label', 'Cancel response');
      sendStopBtn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'square' }, text: 'square' }));
    });
    doc.body.appendChild(editor);
    doc.body.appendChild(sendStopBtn);

    const mwClicks = [];
    const mwFills = [];
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: { enabled: true, modelLockEnabled: false, humanPacingEnabled: false },
      onMainWorldClick: (p) => {
        mwClicks.push(p);
        withGlobalDom(doc, win, () => {
          mainWorldClickByToken(p.token, p.attempt, p.kind, p.guardOpts);
        });
      },
      onMainWorldFillPrompt: (p) => {
        mwFills.push(p);
        withGlobalDom(doc, win, () => {
          mainWorldFillPromptByToken(p.token, p.text, p.autoSend, p.guardOpts);
        });
      }
    });

    // Deliver a new-chat handoff in background tab -> must send cleanly via single channel and NEVER click morphed Stop!
    const summary = '1. 核心目标：验证新对话发送后不会被立刻取消\n5. 下一步：继续执行任务';
    engine.setPendingNewChatHandoff({
      summaryText: summary,
      mcpName: '',
      createdAt: now,
      expiresAt: now + 120000
    });
    assert.strictEqual(engine.scanOnce().reason, 'handoff_fill_settle');
    now += 500;
    const sentRes = engine.scanOnce();
    assert.strictEqual(sentRes.action, 'handoff_new_chat_sent');
    assert.strictEqual(mwClicks.length, 1, 'Background handoff Send must execute via single MAIN-world click');
    assert.strictEqual(cancelHits, 0, 'Must NEVER cancel newly sent conversation by clicking morphed Stop');

    // Even if composer still holds text after 2.5s, morphed Stop button ("Cancel response" / square icon) cancels pendingPromptSendVerify!
    now += 2500;
    engine.scanOnce();
    assert.strictEqual(engine.pendingPromptSendVerify, null, 'Visible morphed Stop button must clear pendingPromptSendVerify');
    assert.strictEqual(cancelHits, 0);

    // 2) Hardware guard in background.js: recently_sent timestamp, "Cancel response" / square Stop icon, and NO Enter on attempt>=3 for send
    withGlobalDom(doc, win, () => {
      const freshBtn = doc.createElement('button', {
        className: 'send-button',
        attrs: { 'aria-label': 'Send message', 'data-gmah-click-target': 'tok-send-once' }
      });
      let freshEnters = 0;
      freshBtn.addEventListener('keydown', (ev) => {
        if (ev && ev.key === 'Enter') freshEnters += 1;
      });
      doc.body.appendChild(freshBtn);
      editor.textContent = '继续';
      // Remove morphed stop button first so freshBtn is tested cleanly
      sendStopBtn.remove();

      const firstRes = mainWorldClickByToken('tok-send-once', 3, 'send', null);
      assert.strictEqual(firstRes.clicked, true);
      assert.strictEqual(freshEnters, 0, 'mainWorldClickByToken(kind="send") must NEVER dispatch Enter even on attempt >= 3');

      // Immediate second send click on same button within 2.5s MUST be blocked as recently_sent!
      freshBtn.setAttribute('data-gmah-click-target', 'tok-send-dup');
      const dupClick = mainWorldClickByToken('tok-send-dup', 1, 'send', null);
      assert.strictEqual(dupClick.clicked, false);
      assert.strictEqual(dupClick.reason, 'recently_sent');

      freshBtn.setAttribute('data-gmah-click-target', 'tok-send-cdp-dup');
      const dupCdp = mainWorldLocateClickTargetByToken('tok-send-cdp-dup', 'send', null);
      assert.strictEqual(dupCdp.blocked, true);
      assert.strictEqual(dupCdp.reason, 'recently_sent');

      editor.setAttribute('data-gmah-fill-target', 'tok-fill-dup');
      const dupFill = mainWorldFillPromptByToken('tok-fill-dup', '继续', true, null);
      assert.strictEqual(dupFill.sent, false);
      assert.strictEqual(dupFill.reason, 'recently_sent');

      // Localized "取消回答" Stop button is blocked in MAIN-world send
      const zhCancelBtn = doc.createElement('button', {
        className: 'send-button',
        attrs: { 'aria-label': '取消回答', 'data-gmah-click-target': 'tok-zh-cancel' }
      });
      doc.body.appendChild(zhCancelBtn);
      const zhBlocked = mainWorldClickByToken('tok-zh-cancel', 1, 'send', { allowRetry: true });
      assert.strictEqual(zhBlocked.clicked, false);
      assert.strictEqual(zhBlocked.reason, 'already_sending');
    });

    // 3) Fresh chat (/app -> /app/<newId>) + immediate tab switch MUST shield ModelGuard from popping open menu and interrupting first turn
    const envNew = createEnv(`${ORIGIN}/app`, { hidden: false, focused: true });
    const header = envNew.doc.createElement('header');
    const switcher = envNew.doc.createElement('button', {
      className: 'gds-mode-switch-button',
      attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'menu' },
      text: 'Auto'
    });
    header.appendChild(switcher);
    envNew.doc.body.appendChild(header);

    let nowNew = 800000;
    const engNew = new GmahEngine({
      doc: envNew.doc,
      win: envNew.win,
      now: () => nowNew,
      settings: { enabled: true, modelLockEnabled: true, preferredModel: '4 Neon' }
    });
    // User sends first prompt on /app -> URL transitions to /app/brand-new-123 and user immediately switches tabs (hidden=true)
    engNew.onUserManualPrompt();
    envNew.win.location.href = `${ORIGIN}/app/brand-new-123`;
    envNew.doc.hidden = true;
    envNew.doc._focused = false;
    nowNew += 300;
    const scanRightAfterSend = engNew.scanOnce();
    assert.notStrictEqual(scanRightAfterSend.action, 'model_switch_open', 'ModelGuard MUST NOT pop open model menu right after sending a new chat even when hidden');
    assert.strictEqual(switcher.clickCount, 0);

    // After 8s guard window expires (and chat is idle with no Stop button), ModelGuard resumes normally
    nowNew += 8500;
    const scanAfterGuard = engNew.scanOnce();
    assert.strictEqual(scanAfterGuard.action, 'model_switch_open');
    assert.strictEqual(switcher.clickCount, 1);
  });

  // =========================================================================
  // 8. Never Click Left Redo/Undo or Modify Menu "Longer" — Click Right Yes/继续
  // =========================================================================
  test('v5.0.1 anti-misclick guard: never clicks bottom-left Redo/Undo or Longer menu, and reliably clicks right-side Yes / Yes, Please / 继续 in foreground & background', () => {
    const {
      isSingleOptionContinuationBar,
      isFollowUpRecommendationCard,
      findOpenModelMenu
    } = require('../content.js');

    // 1) Realistic Gemini turn: historical tool-error status inside turn + left feedback toolbar (👍 👎 ↻Redo ↶Undo Share Copy)
    //    + right-side single [Yes, Please] button sharing the SAME footer wrapper!
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/redo-undo-longer-guard`, { hidden: true, focused: false });
      const turn = doc.createElement('model-response');
      const toolStatus = doc.createElement('div', {
        className: 'tool-call-error',
        attrs: { role: 'status' },
        text: 'Tool error: command timed out'
      });
      const prose = doc.createElement('p', {
        text: '已完成上一轮工具排查并修复了报错问题。要不要现在继续执行剩余修复并跑完测试？'
      });
      const code = doc.createElement('code', { text: 'error_recover_retry' });
      prose.appendChild(code);
      turn.appendChild(toolStatus);
      turn.appendChild(prose);

      // Shared footer wrapper holding BOTH left feedback toolbar AND right continuation pill
      const footer = doc.createElement('div', { className: 'response-footer' });
      const toolbar = doc.createElement('div', { className: 'response-actions' });
      const thumbUp = doc.createElement('button', { attrs: { 'aria-label': 'Good response' } });
      thumbUp.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'thumb_up' }, text: 'thumb_up' }));
      const thumbDown = doc.createElement('button', { attrs: { 'aria-label': 'Bad response' } });
      thumbDown.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'thumb_down' }, text: 'thumb_down' }));
      const redoBtn = doc.createElement('button', {
        attrs: { 'aria-label': 'Redo', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }
      });
      redoBtn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'refresh' }, text: 'refresh' }));
      const undoBtn = doc.createElement('button', { attrs: { 'aria-label': 'Undo' }, text: 'Undo' });
      undoBtn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'undo' }, text: 'undo' }));
      const copyBtn = doc.createElement('button', { attrs: { 'aria-label': 'Copy' } });
      copyBtn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'content_copy' }, text: 'content_copy' }));
      toolbar.appendChild(thumbUp);
      toolbar.appendChild(thumbDown);
      toolbar.appendChild(redoBtn);
      toolbar.appendChild(undoBtn);
      toolbar.appendChild(copyBtn);
      footer.appendChild(toolbar);

      // Right-side single continuation pill (even WITHOUT arrow glyph!)
      const rightWrap = doc.createElement('div', { className: 'follow-up-card' });
      rightWrap.appendChild(doc.createElement('span', { text: '继续执行剩余修复并跑完测试？' }));
      const rightYesBtn = doc.createElement('button', { text: 'Yes, Please' });
      rightWrap.appendChild(rightYesBtn);
      footer.appendChild(rightWrap);
      turn.appendChild(footer);
      doc.body.appendChild(turn);

      // Verify single-option continuation bar ignores left toolbar icons and recognizes right-side Yes, Please
      assert.strictEqual(isSingleOptionContinuationBar(rightYesBtn, 'Yes, Please', turn), true);
      assert.strictEqual(isFollowUpRecommendationCard(rightYesBtn, 'Yes, Please', turn), null);
      assert.strictEqual(isSingleOptionContinuationBar(undoBtn, 'Undo', turn), false);
      assert.strictEqual(isSingleOptionContinuationBar(redoBtn, 'Redo', turn), false);

      const mwClicks = [];
      let now = 900000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          autoContinue: true,
          autoErrorRecoverEnabled: true,
          autoClickFollowUpCards: false,
          humanPacingEnabled: false,
          backgroundMode: true
        },
        onMainWorldClick: (p) => mwClicks.push(p)
      });

      const res = engine.scanOnce();
      assert.strictEqual(res.action, 'clicked_continue', 'Must click right-side Yes, Please instead of error_recover_retry on left Redo');
      assert.strictEqual(rightYesBtn.clickCount, 1, 'Right-side Yes, Please must be clicked');
      assert.strictEqual(redoBtn.clickCount, 0, 'Left-side Redo MUST NEVER be clicked');
      assert.strictEqual(undoBtn.clickCount, 0, 'Left-side Undo MUST NEVER be clicked');
      assert.ok(mwClicks.some((c) => c.kind === 'continue'), 'Hidden background tab must escalate right-side Continue to MAIN world');
    }

    // 2) Short reply mentioning "error" with left Redo + open Modify menu ("Shorter"/"Longer"/"Redo with 4 Neon")
    //    + right-side "Yes": ModelGuard ignores Modify menu, ErrorRecovery ignores left Redo & menu, Auto-Continue clicks right Yes!
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/modify-menu-longer-guard`);
      const turn = doc.createElement('model-response', { text: '刚才的 error 已经定位，是否继续修复？' });
      const actions = doc.createElement('div', { className: 'message-actions' });
      const thumbUp = doc.createElement('button', { attrs: { 'aria-label': 'Good response' } });
      thumbUp.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'thumb_up' } }));
      const redoNoPopup = doc.createElement('button', { attrs: { 'aria-label': 'Redo' } });
      redoNoPopup.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'refresh' } }));
      actions.appendChild(thumbUp);
      actions.appendChild(redoNoPopup);
      turn.appendChild(actions);

      const followUp = doc.createElement('div', { className: 'follow-up-card' });
      followUp.appendChild(doc.createElement('span', { text: '继续修复这个问题？' }));
      const yesBtn = doc.createElement('button', { text: 'Yes' });
      followUp.appendChild(yesBtn);
      turn.appendChild(followUp);
      doc.body.appendChild(turn);

      // Even if a Modify/Redo menu panel is open in DOM with Shorter / Longer / Redo with 4 Neon:
      const modifyMenu = doc.createElement('div', { className: 'mat-mdc-menu-panel', attrs: { role: 'menu' } });
      const tryAgainOpt = doc.createElement('button', { attrs: { role: 'menuitem' }, text: 'Try again' });
      const shorterOpt = doc.createElement('button', { attrs: { role: 'menuitem' }, text: 'Shorter' });
      const longerOpt = doc.createElement('button', { attrs: { role: 'menuitem' }, text: 'Longer' });
      const redoModelOpt = doc.createElement('button', { attrs: { role: 'menuitem' }, text: 'Redo with 4 Neon' });
      modifyMenu.appendChild(tryAgainOpt);
      modifyMenu.appendChild(shorterOpt);
      modifyMenu.appendChild(longerOpt);
      modifyMenu.appendChild(redoModelOpt);
      doc.body.appendChild(modifyMenu);

      assert.strictEqual(
        findOpenModelMenu(doc, win, null, null, '4 Neon'),
        null,
        'Modify response menu (Shorter/Longer/Redo with 4 Neon) MUST NEVER be mistaken for Model Picker'
      );

      const engine = new GmahEngine({
        doc,
        win,
        now: () => 950000,
        settings: {
          enabled: true,
          autoContinue: true,
          autoErrorRecoverEnabled: true,
          modelLockEnabled: false,
          humanPacingEnabled: false
        }
      });

      const res = engine.scanOnce();
      assert.strictEqual(res.action, 'clicked_continue');
      assert.strictEqual(yesBtn.clickCount, 1, 'Must click right-side Yes');
      assert.strictEqual(redoNoPopup.clickCount, 0, 'Must NEVER click Redo inside feedback toolbar');
      assert.strictEqual(longerOpt.clickCount, 0, 'Must NEVER click Longer');
      assert.strictEqual(shorterOpt.clickCount, 0, 'Must NEVER click Shorter');
      assert.strictEqual(tryAgainOpt.clickCount, 0, 'Must NEVER click menu Try again');
    }
  });

  // =========================================================================
  // 9. Minimalist HUD + Collapsible More Tools + 4-Tab Popup
  // =========================================================================
  test('v5.0.1 minimalist HUD & 4-tab Popup: clean text rows without emoji clutter, collapsible secondary tools with numeric badge, and 4-tab Popup', () => {
    const { createHud } = require('../hud.js');
    const { doc, win } = createEnv(`${ORIGIN}/app/slim-hud-minimal`);
    withGlobalDom(doc, win, () => {
      const hud = createHud({});
      const rootEl = hud.mount();
      hud.update({
        conversationKey: 'chat:slim1',
        settings: D.mergeSettings({
          enabled: true,
          autoAllow: true,
          autoContinue: true,
          backgroundMode: true,
          silentAudioKeepalive: true,
          handoffMode: 'semi',
          modelLockEnabled: true,
          preferredModel: '4 Neon',
          autoBranchOnRepeatedError: false
        }),
        globalSettings: D.mergeSettings({}),
        chatOverride: {},
        hasChatOverride: false,
        stats: D.createEmptyStats(),
        pageAllowCount: 0,
        pageContinueCount: 0,
        taskContinueCount: 0,
        isGenerating: false,
        isNonChatPage: false,
        circuitBreaker: { tripped: false },
        logs: []
      });

      // Clean text-only rows without cluttered emoji prefix spans
      const rows = rootEl.querySelectorAll('.gmah-row');
      assert.strictEqual(rows.length, 8);
      assert.strictEqual(rootEl.querySelectorAll('.gmah-row-ico').length, 0, 'Rows should not render cluttered emoji prefix icons');

      // Secondary 4 rows start collapsed inside .gmah-more-group; toggle button displays clean numeric active count
      const moreToggle = rootEl.querySelector('.gmah-more-toggle');
      const moreGroup = rootEl.querySelector('.gmah-more-group');
      const badges = rootEl.querySelector('.gmah-more-badges');
      assert.ok(moreToggle && moreGroup && badges);
      assert.strictEqual(moreGroup.style.display, 'none', 'More Tools drawer must start collapsed to keep HUD slim');
      assert.strictEqual(badges.textContent, '3/4', 'More Tools badge must show clean active count (3/4)');
      moreToggle.click();
      assert.strictEqual(moreGroup.style.display, 'flex', 'Clicking More Tools must expand secondary controls');
      moreToggle.click();
      assert.strictEqual(moreGroup.style.display, 'none', 'Clicking More Tools again must collapse secondary controls');

      // Bottom action buttons use clean plain labels without emoji clutter
      const stopBtn = rootEl.querySelector('.gmah-action-stop');
      const settingsBtn = rootEl.querySelector('.gmah-action-settings');
      assert.strictEqual(stopBtn.textContent, D.t('zh-CN', 'btnEmergency'));
      assert.strictEqual(settingsBtn.textContent, D.t('zh-CN', 'btnDetailedSettings'));
      hud.unmount();
    });

    // 4-tab Popup navigation switches active tab & panel cleanly
    const pEnv = createEnv('chrome-extension://test/popup.html');
    const tabBtns = ['btnTabCore', 'btnTabModel', 'btnTabSafety', 'btnTabKeywords'].map((id, idx) => {
      const b = pEnv.doc.createElement('button', { id, className: idx === 0 ? 'popup-tab active' : 'popup-tab' });
      pEnv.doc.body.appendChild(b);
      return b;
    });
    const tabPanels = ['tabPanelCore', 'tabPanelModel', 'tabPanelSafety', 'tabPanelKeywords'].map((id, idx) => {
      const p = pEnv.doc.createElement('div', { id, className: idx === 0 ? 'tab-panel active' : 'tab-panel' });
      pEnv.doc.body.appendChild(p);
      return p;
    });
    const popupCtrl = createPopupController(pEnv.doc, {
      runtime: { lastError: null, sendMessage: (_m, cb) => { if (cb) cb({ ok: true }); } },
      storage: {
        local: {
          get: (_k, cb) => cb({ [D.STORAGE_KEY]: D.mergeSettings({}), [D.STATS_KEY]: D.createEmptyStats() }),
          set: (_p, cb) => { if (cb) cb(); }
        }
      },
      tabs: { query: (_q, cb) => cb([]) }
    });
    popupCtrl.init();

    tabBtns[1].click();
    assert.ok(tabBtns[1].className.includes('active'));
    assert.ok(tabPanels[1].className.includes('active'));
    assert.strictEqual(tabPanels[0].className.includes('active'), false);

    tabBtns[3].click();
    assert.ok(tabBtns[3].className.includes('active'));
    assert.ok(tabPanels[3].className.includes('active'));
    assert.strictEqual(tabPanels[1].className.includes('active'), false);
  });

  // =========================================================================
  // 10. Handoff Auto-Send Reliability in Background & After New-Chat Nav
  // =========================================================================
  test('v5.0.1 handoff auto-send: background handoff never gets stuck after filling text & post-send retry escalates to MAIN world', () => {
    const { doc, win } = createEnv(`${ORIGIN}/app`, { hidden: true, focused: false });
    let now = 1200000;
    const editor = doc.createElement('div', {
      className: 'ql-editor',
      attrs: { contenteditable: 'true', role: 'textbox' }
    });
    // Button starts disabled in Angular until input event/text arrives, then becomes enabled
    const sendBtn = doc.createElement('button', {
      className: 'send-button',
      attrs: { 'aria-label': 'Send message' },
      disabled: true
    });
    doc.body.appendChild(editor);
    doc.body.appendChild(sendBtn);

    const mwClicks = [];
    const mwFills = [];
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: { enabled: true, autoContinue: true, modelLockEnabled: false, humanPacingEnabled: false },
      onMainWorldFillPrompt: (p) => {
        mwFills.push(p);
        // Simulate MAIN-world fill enabling Send button without clearing editor immediately
        editor.textContent = p.text;
        sendBtn.disabled = false;
      },
      onMainWorldClick: (p) => {
        mwClicks.push(p);
      }
    });

    engine.setPendingNewChatHandoff({
      summaryText: '1. 核心目标：交接单填好后必须自动发出\n5. 下一步：继续执行',
      mcpName: '',
      createdAt: now,
      expiresAt: now + 120000
    });

    // Tick 1: fills & waits 450ms settle
    const r1 = engine.scanOnce();
    assert.strictEqual(r1.reason, 'handoff_awaiting_send');

    // Tick 2 (+500ms): dispatches single MAIN-world Send click (does NOT stop at filling/pasting!)
    now += 500;
    const r2 = engine.scanOnce();
    assert.strictEqual(r2.action, 'handoff_new_chat_sent');
    assert.strictEqual(mwClicks.length, 1);
    assert.strictEqual(r2.pendingRetryInMs, 1900, 'Must schedule 1.9s post-send verify when text still remains in hidden tab');

    // Tick 3 (+1900ms): text still in composer & no Stop button -> post-send verifier retries via MAIN world
    now += 1900;
    const r3 = engine.scanOnce();
    assert.strictEqual(r3.action, 'prompt_send_retry');
    assert.strictEqual(r3.attempt, 1);
    assert.strictEqual(mwClicks.length, 2);
  });

  // =========================================================================
  // 11. SPA Reused Send Button + @MCP Multiline Quill Handoff + Creation Risk Gate Removal
  // =========================================================================
  test('v5.0.1 E2E: SPA reused send-button clears data-gmah-sent-at, @MCP multiline Quill writes <p> paragraphs & unlocks disabled Send, and "新建" is not high-risk', () => {
    const { detectHighRiskAction, readPromptInputText } = require('../content.js');

    // 1) SPA reused button.send-button with stale data-gmah-sent-at + @MCP mention chip + multiline Quill + disabled->enabled Send
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/old-chat-1`, { hidden: false, focused: true });
      let now = 1500000;
      let execInsertCalls = 0;
      // Simulate real Chrome Quill where execCommand('insertText') on multiline strings truncates to line 1!
      doc.execCommand = (cmd, _ui, val) => {
        if (cmd === 'insertText') {
          execInsertCalls += 1;
          const firstLine = String(val || '').split(/\r?\n/)[0];
          const p = doc.createElement('p', { text: firstLine });
          editor.appendChild(p);
          return true;
        }
        return false;
      };

      const editor = doc.createElement('div', {
        className: 'ql-editor ql-blank',
        attrs: { contenteditable: 'true', role: 'textbox' }
      });
      const sendBtn = doc.createElement('button', {
        className: 'send-button',
        attrs: {
          'aria-label': 'Send message',
          // Stale stamp left on the SPA-reused DOM node from previous chat < 500ms ago!
          'data-gmah-sent-at': String(Date.now())
        },
        disabled: true
      });
      // Angular unlocks Send button once an input event fires with non-empty text
      editor.addEventListener('input', () => {
        if (readPromptInputText(editor).length > 0) {
          sendBtn.disabled = false;
        }
      });
      let submittedText = '';
      sendBtn.addEventListener('click', () => {
        if (sendBtn.disabled) return;
        submittedText = readPromptInputText(editor);
        editor.textContent = '';
      });
      doc.body.appendChild(editor);
      doc.body.appendChild(sendBtn);

      const mwClicks = [];
      const mwFills = [];
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, autoContinue: true, modelLockEnabled: false, humanPacingEnabled: false },
        onMainWorldFillPrompt: (p) => {
          mwFills.push(p);
          withGlobalDom(doc, win, () => {
            mainWorldFillPromptByToken(p.token, p.text, p.autoSend, p.guardOpts);
          });
        },
        onMainWorldClick: (p) => {
          mwClicks.push(p);
          withGlobalDom(doc, win, () => {
            mainWorldClickByToken(p.token, p.attempt, p.kind, p.guardOpts);
          });
        }
      });

      // Transition from old chat to fresh /app via SPA -> must clear stale data-gmah-sent-at on reused Send button!
      win.location.href = `${ORIGIN}/app`;
      engine.onConversationChange(`${ORIGIN}/app`);
      assert.strictEqual(sendBtn.getAttribute('data-gmah-sent-at'), null, 'onConversationChange must clear stale data-gmah-sent-at on SPA-reused Send button');

      // Pre-place an @Desktop Commander mention chip in the first <p>, simulating mention menu pick
      const mentionP = doc.createElement('p');
      const mentionChip = doc.createElement('span', {
        className: 'mention-chip',
        attrs: { contenteditable: 'false', 'data-mention': 'Desktop Commander' },
        text: '@Desktop Commander'
      });
      mentionP.appendChild(mentionChip);
      editor.appendChild(mentionP);

      const multilineSummary = [
        '1. 核心目标：完整多行交接单测试',
        '2. 已完成工作：清理冗余图标与多行修复',
        '3. 下一步：继续执行并验证所有用例'
      ].join('\n');

      engine.setPendingNewChatHandoff({
        summaryText: multilineSummary,
        mcpName: 'Desktop Commander',
        mentionHandled: true,
        mentionBoundViaMenu: true,
        createdAt: now,
        expiresAt: now + 120000
      });

      // Tick 1: appends multiline <p> paragraphs after @Desktop Commander without truncating via execCommand, unlocks disabled Send
      const r1 = engine.scanOnce();
      assert.strictEqual(r1.action, 'wait');
      assert.strictEqual(execInsertCalls, 0, 'Multiline handoff must NOT use execCommand("insertText") which truncates Quill to 1 line');
      assert.strictEqual(sendBtn.disabled, false, 'Input event chain must unlock disabled Send button');
      assert.ok(editor.querySelector('.mention-chip'), '@Desktop Commander mention chip must stay intact');
      assert.ok(editor.children.length >= 5, 'Multiline handoff must be written as multiple <p> paragraphs in .ql-editor');
      const editorTextAfterFill = readPromptInputText(editor);
      assert.ok(editorTextAfterFill.includes('=== HANDOFF START ==='));
      assert.ok(editorTextAfterFill.includes('3. 下一步：继续执行并验证所有用例'));
      assert.ok(editorTextAfterFill.includes('=== HANDOFF END ==='));

      // Tick 2 (+500ms): automatically sends without being blocked by recently_sent or handoff_text_incomplete!
      now += 500;
      const r2 = engine.scanOnce();
      assert.strictEqual(r2.action, 'handoff_new_chat_sent');
      assert.ok(submittedText.includes('@Desktop Commander'), 'Submitted message must preserve @Desktop Commander');
      assert.ok(submittedText.includes('3. 下一步：继续执行并验证所有用例'), 'Submitted message must include all lines');
      assert.strictEqual(readPromptInputText(editor), '', 'Composer must be empty after auto-send');
    }

    // 2) "新建" / "新建仓库" / "create repo" must NOT trigger high-risk gate; destructive/git-push actions still pause
    {
      const { doc } = createEnv(`${ORIGIN}/app/creation-not-high-risk`);
      const turnCreate = doc.createElement('model-response', {
        text: '下一步我将新建一个组件文件并新建配置目录，是否继续？'
      });
      const contBtn = doc.createElement('button', { text: '继续' });
      turnCreate.appendChild(contBtn);
      doc.body.appendChild(turnCreate);

      assert.strictEqual(
        detectHighRiskAction(contBtn, '继续', [turnCreate], D.DEFAULT_SETTINGS),
        null,
        '"新建" must NOT trip the default high-risk action gate'
      );

      const turnRepo = doc.createElement('model-response', {
        text: 'Would you like me to create repo and initialize the starter template?'
      });
      const yesBtn = doc.createElement('button', { text: 'Continue' });
      turnRepo.appendChild(yesBtn);
      assert.strictEqual(
        detectHighRiskAction(yesBtn, 'Continue', [turnRepo], D.DEFAULT_SETTINGS),
        null,
        '"create repo" must NOT trip the default high-risk action gate'
      );

      // Users who explicitly add "新建" to customHighRiskActionKeywords can still opt in
      const customSettings = D.mergeSettings({ customHighRiskActionKeywords: ['新建'] });
      const customHit = detectHighRiskAction(contBtn, '继续', [turnCreate], customSettings);
      assert.ok(customHit && customHit.keyword === '新建', 'User custom high-risk keyword must still work when opted in');

      // v14 migration strips legacy "新建" / "create repo" from stored highRiskActionKeywords while keeping git push/delete
      const mig = D.migrateStoredSettings({
        settingsVersion: 13,
        highRiskActionKeywords: ['git push', '删除', '新建', '新建仓库', 'create repo'],
        customHighRiskActionKeywords: ['drop database']
      });
      assert.strictEqual(mig.migrated, true);
      assert.strictEqual(mig.settings.highRiskActionKeywords.includes('新建'), false);
      assert.strictEqual(mig.settings.highRiskActionKeywords.includes('新建仓库'), false);
      assert.strictEqual(mig.settings.highRiskActionKeywords.includes('create repo'), false);
      assert.strictEqual(mig.settings.highRiskActionKeywords.includes('git push'), true);
      assert.strictEqual(mig.settings.highRiskActionKeywords.includes('删除'), true);
      assert.strictEqual(mig.settings.customHighRiskActionKeywords.includes('drop database'), true);
    }
  });

  // =========================================================================
  // 12. Single-Row Scope Bar UI Polish & 6 Anti-Stall Runtime Optimizations
  // =========================================================================
  test('v5.0.1 anti-stall & polished HUD: single-row scope bar, primary group card, human-pacing survives DOM re-render, CDP retry, sidebar noise filter & fast Send-visible spinner unblock', () => {
    const fs = require('fs');
    const path = require('path');
    const ROOT = path.resolve(__dirname, '..');
    const { isNoisyMutationTarget } = require('../content.js');
    const { createHud } = require('../hud.js');
    const hudCss = fs.readFileSync(path.join(ROOT, 'hud.css'), 'utf8');

    // 1) HUD polished structure: single-row scope bar, grouped primary card, semantic status classes
    assert.ok(/\.gmah-scope-bar\s*\{[^}]*flex-direction\s*:\s*row/.test(hudCss), 'Scope bar must use single-row horizontal layout');
    assert.ok(hudCss.includes('.gmah-primary-group') && hudCss.includes('.gmah-status.running') && hudCss.includes('.gmah-status.stopped'));

    const hudEnv = createEnv(`${ORIGIN}/app/polished-hud`);
    withGlobalDom(hudEnv.doc, hudEnv.win, () => {
      const hud = createHud({});
      const rootEl = hud.mount();
      hud.update({
        conversationKey: 'chat:abc123def',
        settings: D.mergeSettings({ enabled: true, autoAllow: true, autoContinue: true }),
        globalSettings: D.mergeSettings({}),
        chatOverride: {},
        hasChatOverride: false,
        stats: D.createEmptyStats(),
        pageAllowCount: 1,
        pageContinueCount: 2,
        taskContinueCount: 2,
        isGenerating: false,
        isNonChatPage: false,
        circuitBreaker: { tripped: false },
        logs: []
      });
      assert.ok(rootEl.querySelector('.gmah-primary-group'), 'Primary 4 toggles must be wrapped in .gmah-primary-group');
      assert.ok(rootEl.querySelector('.gmah-status.running'), 'Active monitoring status box must carry .running class');

      hud.update({
        conversationKey: 'chat:abc123def',
        settings: D.mergeSettings({ enabled: false }),
        globalSettings: D.mergeSettings({ enabled: false }),
        chatOverride: {},
        hasChatOverride: false,
        stats: D.createEmptyStats(),
        pageAllowCount: 1,
        pageContinueCount: 2,
        taskContinueCount: 2,
        isGenerating: false,
        isNonChatPage: false,
        circuitBreaker: { tripped: false },
        logs: []
      });
      assert.ok(rootEl.querySelector('.gmah-status.paused'), 'Paused status box must carry .paused class');
      hud.unmount();
    });

    // 2) Sidebar / navigation mutations are filtered by isNoisyMutationTarget so they never reset idleSettleMs
    {
      const { doc } = createEnv(`${ORIGIN}/app/sidebar-noise`);
      const nav = doc.createElement('nav');
      const historyItem = doc.createElement('div', { className: 'conversation-list', text: 'New chat title' });
      nav.appendChild(historyItem);
      doc.body.appendChild(nav);
      assert.strictEqual(isNoisyMutationTarget(historyItem), true, 'Sidebar/nav updates must be ignored as noisy mutations');
    }

    // 3) Human pacing survives Angular re-rendering a new Continue button DOM node without resetting countdown
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/human-rerender`);
      let now = 2000000;
      const turn = doc.createElement('model-response', { text: '本轮已完成第一阶段。' });
      const btn1 = doc.createElement('button', { text: '继续' });
      turn.appendChild(btn1);
      doc.body.appendChild(turn);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        randomFn: () => 0.5,
        humanPreClickDelay: true,
        settings: { enabled: true, autoContinue: true, humanPacingEnabled: true }
      });

      const r1 = engine.scanOnce();
      assert.strictEqual(r1.action, 'wait');
      assert.strictEqual(r1.reason, 'human_pacing');
      const firstReadyAt = engine.pendingHumanAction.readyAt;

      // Angular replaces btn1 with a brand-new DOM node btn2 having the same label
      btn1.remove();
      const btn2 = doc.createElement('button', { text: '继续' });
      turn.appendChild(btn2);

      now += 600;
      const r2 = engine.scanOnce();
      assert.strictEqual(r2.reason, 'human_pacing');
      assert.strictEqual(engine.pendingHumanAction.readyAt, firstReadyAt, 'DOM node replacement must preserve readyAt instead of restarting countdown');

      now = firstReadyAt + 50;
      const r3 = engine.scanOnce();
      assert.strictEqual(r3.action, 'clicked_continue');
      assert.strictEqual(btn2.clickCount, 1);
    }

    // 4) CDP active mode enables background safety retries even when focused=true (emulated focus)
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/cdp-retry`, { hidden: false, focused: true });
      let now = 2200000;
      const turn = doc.createElement('model-response', { text: '等待继续执行下一步' });
      const contBtn = doc.createElement('button', { text: '继续' });
      turn.appendChild(contBtn);
      doc.body.appendChild(turn);

      const mwClicks = [];
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, autoContinue: true, humanPacingEnabled: false },
        onMainWorldClick: (p) => mwClicks.push(p)
      });
      engine.setCdpState('active');

      const c1 = engine.scanOnce();
      assert.strictEqual(c1.action, 'clicked_continue');
      assert.strictEqual(c1.pendingRetryInMs, 3500, 'CDP active click must arm safety retry when button remains visible');
      assert.strictEqual(mwClicks.length, 1);

      // Button stayed in DOM after 3.6s -> CDP safety retry triggers cleanly even though doc.hasFocus() is true!
      now += 3600;
      const c2 = engine.scanOnce();
      assert.strictEqual(c2.action, 'retried_continue');
      assert.strictEqual(mwClicks.length, 2);
    }

    // 5) Residual foreground spinner unblocks fast (1.4s instead of 2.8s) when live Send button is already enabled
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/fast-spinner-unblock`, { hidden: false, focused: true });
      let now = 2500000;
      const turn = doc.createElement('model-response', { text: '阶段一完成，请继续。' });
      const spinner = doc.createElement('mat-progress-spinner');
      const contBtn = doc.createElement('button', { text: '继续' });
      turn.appendChild(spinner);
      turn.appendChild(contBtn);
      const sendBtn = doc.createElement('button', { className: 'send-button', attrs: { 'aria-label': 'Send message' } });
      doc.body.appendChild(turn);
      doc.body.appendChild(sendBtn);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, autoContinue: true, humanPacingEnabled: false, idleSettleMs: 1800 }
      });

      const w1 = engine.scanOnce();
      assert.strictEqual(w1.reason, 'generating');

      // At +1500ms (< 2800ms), live Send button without Stop button unblocks residual spinner!
      now += 1500;
      const w2 = engine.scanOnce();
      assert.strictEqual(w2.action, 'clicked_continue');
      assert.strictEqual(contBtn.clickCount, 1);
    }
  });

  // =========================================================================
  // 13. Auto-Continue Recovery Regression Guards (Single-Option, Native Continue,
  //     Narrowed High-Risk Gate & Stale MCP Approval Mutex Release)
  // =========================================================================
  test('v5.0.2 auto-continue unblocking: chrome-filtered single-option bars, direct continue FollowUp cards, code/negated/past-tense risk exemptions & non-deadlocking MCP approval mutex', () => {
    const {
      isSingleOptionContinuationBar,
      isFollowUpRecommendationCard,
      detectHighRiskAction
    } = require('../content.js');

    // 1) Single-option continuation bar ignores Show thinking / Copy code / aria-expanded MCP headers
    //    and recognizes expanded continuation labels (开始执行 / Proceed / 确认)
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/single-opt-chrome-filter`);
      const turn = doc.createElement('model-response');
      const thinkingBtn = doc.createElement('button', {
        attrs: { 'aria-expanded': 'false' },
        text: 'Show thinking'
      });
      const pre = doc.createElement('pre');
      const copyCodeBtn = doc.createElement('button', { text: 'Copy code' });
      pre.appendChild(copyCodeBtn);
      const prose = doc.createElement('div', {
        className: 'markdown',
        text: '重构方案已经确认，接下来立即实现并验证单元测试。'
      });
      const card = doc.createElement('div', { className: 'follow-up-card' });
      card.appendChild(doc.createElement('span', { text: '开始实现剩余模块并运行测试？' }));
      const startBtn = doc.createElement('button', { text: '开始执行' });
      card.appendChild(startBtn);
      turn.appendChild(thinkingBtn);
      turn.appendChild(pre);
      turn.appendChild(prose);
      turn.appendChild(card);
      doc.body.appendChild(turn);

      assert.strictEqual(isSingleOptionContinuationBar(startBtn, '开始执行', turn), true);
      assert.strictEqual(isFollowUpRecommendationCard(startBtn, '开始执行', turn), null);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => 3000000,
        settings: {
          enabled: true,
          autoContinue: true,
          autoClickFollowUpCards: false,
          humanPacingEnabled: false
        }
      });
      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'clicked_continue');
      assert.strictEqual(startBtn.clickCount, 1);
    }

    // 2) Single-button native FollowUp card with explicit "继续" / "Continue" is NOT blocked by autoClickFollowUpCards=false,
    //    while multi-option cards & side suggestions ("顺便") remain isolated!
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/native-continue-card`);
      const turn = doc.createElement('model-response', { text: '第一部分已完成。' });
      const card = doc.createElement('follow-up-card', {
        attrs: { 'data-query': '继续' }
      });
      const contBtn = doc.createElement('button', { text: '继续' });
      card.appendChild(contBtn);
      turn.appendChild(card);
      doc.body.appendChild(turn);

      assert.strictEqual(isFollowUpRecommendationCard(contBtn, '继续', turn), null);
      const engine = new GmahEngine({
        doc,
        win,
        now: () => 3100000,
        settings: { enabled: true, autoContinue: true, autoClickFollowUpCards: false, humanPacingEnabled: false }
      });
      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'clicked_continue');
      assert.strictEqual(contBtn.clickCount, 1);

      // Side suggestion ("顺便") MUST still be isolated even on a single-button card
      const sideTurn = doc.createElement('model-response', { text: '修改完成。' });
      const sideCard = doc.createElement('div', { className: 'follow-up-card' });
      sideCard.appendChild(doc.createElement('span', { text: '顺便帮你重写整个 README 吗？' }));
      const sideBtn = doc.createElement('button', { text: '继续' });
      sideCard.appendChild(sideBtn);
      sideTurn.appendChild(sideCard);
      assert.ok(isFollowUpRecommendationCard(sideBtn, '继续', sideTurn), 'Side suggestion card must remain isolated');
    }

    // 3) Narrowed High-Risk Gate: code snippets, .push()/.delete(), negations & past-tense summaries never false-trip,
    //    v15 migration strips bare push/publish/deploy/delete/destroy, while real git push / destructive proposals still pause!
    {
      const { doc } = createEnv(`${ORIGIN}/app/risk-narrowed`);
      const safeCases = [
        '这里使用 `arr.push(item)` 和 `cache.delete(key)` 处理队列，接下来继续改下一个文件？',
        '我们已经把旧逻辑删除了，并清空了缓存，接下来继续跑回归测试？',
        '本次改动不会删除任何用户文件，也无需推送远程，是否继续？',
        'We updated the helper without deleting existing records; shall I continue?'
      ];
      for (const txt of safeCases) {
        const t = doc.createElement('model-response', { text: txt });
        const b = doc.createElement('button', { text: '继续' });
        t.appendChild(b);
        assert.strictEqual(
          detectHighRiskAction(b, '继续', [t], D.DEFAULT_SETTINGS),
          null,
          `Safe coding/past-tense/negated text must NOT trip high-risk gate: ${txt}`
        );
      }

      const riskyTurn = doc.createElement('model-response', {
        text: '本地验证完成。下一步执行 `git push` 并删除旧构建目录后正式打包发布，是否继续？'
      });
      const riskyBtn = doc.createElement('button', { text: '继续' });
      riskyTurn.appendChild(riskyBtn);
      assert.ok(
        detectHighRiskAction(riskyBtn, '继续', [riskyTurn], D.DEFAULT_SETTINGS),
        'Real git push / destructive publish proposal MUST still pause'
      );

      const mig15 = D.migrateStoredSettings({
        settingsVersion: 14,
        highRiskActionKeywords: ['git push', 'push', 'publish', 'deploy', 'delete', 'destroy', '删除'],
        customHighRiskActionKeywords: ['delete']
      });
      assert.strictEqual(mig15.migrated, true);
      assert.strictEqual(mig15.settings.settingsVersion, D.SETTINGS_VERSION);
      for (const stripped of ['push', 'publish', 'deploy', 'delete', 'destroy']) {
        assert.strictEqual(
          mig15.settings.highRiskActionKeywords.includes(stripped),
          false,
          `v15 migration must strip broad coding keyword "${stripped}" from defaults`
        );
      }
      assert.strictEqual(mig15.settings.highRiskActionKeywords.includes('git push'), true);
      assert.strictEqual(mig15.settings.highRiskActionKeywords.includes('删除'), true);
      assert.strictEqual(mig15.settings.customHighRiskActionKeywords.includes('delete'), true);
    }

    // 4) Residual / older-turn / post-settle MCP approval card NEVER deadlocks Auto-Continue or missing-chip continue
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/mcp-mutex-no-deadlock`);
      let now = 3200000;

      // Older turn still has a lingering "始终允许" button in DOM
      const oldTurn = doc.createElement('model-response', { text: '旧回合已授权完成。' });
      const oldAllowBtn = doc.createElement('button', { text: '始终允许' });
      oldTurn.appendChild(oldAllowBtn);
      doc.body.appendChild(oldTurn);

      const uq = doc.createElement('user-query', { text: '继续下一步' });
      doc.body.appendChild(uq);

      // Current turn has an already-pressed Allow button AND a live Continue button
      const curTurn = doc.createElement('model-response', { text: '本轮修改完毕，请点击继续执行下一步。' });
      const pressedAllow = doc.createElement('button', {
        text: '始终允许',
        attrs: { 'aria-pressed': 'true' }
      });
      const contBtn = doc.createElement('button', { text: '继续' });
      curTurn.appendChild(pressedAllow);
      curTurn.appendChild(contBtn);
      doc.body.appendChild(curTurn);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, autoAllow: false, autoContinue: true, humanPacingEnabled: false }
      });

      const r1 = engine.scanOnce();
      assert.strictEqual(r1.action, 'clicked_continue', 'Older-turn & aria-pressed Allow buttons must NOT deadlock Auto-Continue');
      assert.strictEqual(contBtn.clickCount, 1);

      // Also verify a clicked foreground Allow button that fails to unmount releases mutex after MCP_APPROVAL_SETTLE_MS (2s)
      const { doc: doc2, win: win2 } = createEnv(`${ORIGIN}/app/mcp-mutex-lingering`);
      let now2 = 3300000;
      const t2 = doc2.createElement('model-response', { text: '本轮已完成，继续下一步？' });
      const stickyAllow = doc2.createElement('button', { text: '始终允许' });
      const cont2 = doc2.createElement('button', { text: '继续' });
      t2.appendChild(stickyAllow);
      t2.appendChild(cont2);
      doc2.body.appendChild(t2);

      const eng2 = new GmahEngine({
        doc: doc2,
        win: win2,
        now: () => now2,
        settings: { enabled: true, autoAllow: true, autoContinue: true, humanPacingEnabled: false }
      });
      assert.strictEqual(eng2.scanOnce().action, 'clicked_allow');
      // Within 2s settle window -> waits cleanly
      now2 += 800;
      assert.strictEqual(eng2.scanOnce().reason, 'mcp_approval_pending');
      // Past 2s settle window -> releases mutex and clicks Continue even if Allow button lingered in DOM!
      now2 += 1500;
      const rAfterSettle = eng2.scanOnce();
      assert.strictEqual(rAfterSettle.action, 'clicked_continue');
      assert.strictEqual(cont2.clickCount, 1);
    }

    // 5) Single-option native arrow [↳ Yes] below ANY non-side-suggestion question (even without narrow prompt verbs)
    //    auto-clicks cleanly, while high-risk git commit proposal still pauses!
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/arrow-yes-any-verb`);
      const turn = doc.createElement('model-response', {
        text: '汇总好了。需要我把结果整理成表格并保存吗？'
      });
      const footer = doc.createElement('div', { className: 'followup-footer' });
      const yesBtn = doc.createElement('button', { text: '↳ Yes' });
      footer.appendChild(yesBtn);
      turn.appendChild(footer);
      doc.body.appendChild(turn);

      assert.strictEqual(isSingleOptionContinuationBar(yesBtn, '↳ Yes', turn), true);
      assert.strictEqual(isFollowUpRecommendationCard(yesBtn, '↳ Yes', turn), null);

      const eng = new GmahEngine({
        doc,
        win,
        now: () => 3400000,
        settings: { enabled: true, autoContinue: true, autoClickFollowUpCards: false, humanPacingEnabled: false }
      });
      const rOk = eng.scanOnce();
      assert.strictEqual(rOk.action, 'clicked_continue');
      assert.strictEqual(yesBtn.clickCount, 1);

      // Same single-option [↳ Yes] with git commit proposal MUST still pause on high-risk gate
      const { doc: docRisk, win: winRisk } = createEnv(`${ORIGIN}/app/arrow-yes-git-commit`);
      const riskTurn = docRisk.createElement('model-response', {
        text: '需要我帮你把这批改动 git commit 并打上 tag 吗？'
      });
      const riskFooter = docRisk.createElement('div', { className: 'followup-footer' });
      const riskYes = docRisk.createElement('button', { text: '↳ Yes' });
      riskFooter.appendChild(riskYes);
      riskTurn.appendChild(riskFooter);
      docRisk.body.appendChild(riskTurn);

      const engRisk = new GmahEngine({
        doc: docRisk,
        win: winRisk,
        now: () => 3500000,
        settings: {
          enabled: true,
          autoContinue: true,
          autoClickFollowUpCards: false,
          stopOnHighRiskActions: true,
          humanPacingEnabled: false
        }
      });
      const rRisk = engRisk.scanOnce();
      assert.strictEqual(rRisk.action, 'skipped');
      assert.strictEqual(rRisk.reason, 'high_risk_action');
      assert.strictEqual(riskYes.clickCount, 0);
    }
  });
}

module.exports = { runTests };
