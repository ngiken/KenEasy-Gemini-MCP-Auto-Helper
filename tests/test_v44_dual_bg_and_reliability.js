'use strict';

const assert = require('assert');
const D = require('../defaults.js');
const {
  GmahEngine,
  WebRtcLoopbackKeepalive,
  WorkerHeartbeatKeepalive,
  isSingleOptionContinuationBar,
  isFollowUpRecommendationCard
} = require('../content.js');
const { installStealthBackgroundEngine } = require('../src/bg-stealth-main.js');
const {
  createBackgroundController,
  mainWorldLocateClickTargetByToken
} = require('../background.js');
const { createHud } = require('../hud.js');
const { createPopupController } = require('../popup.js');

const ORIGIN = 'https://' + 'gemini.google.com';

// ---------------------------------------------------------------------------
// Minimal Mock DOM helpers (mirrors existing suites)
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
  const segs = [];
  let cur = '';
  let inB = false;
  let inQ = false;
  for (let i = 0; i < part.length; i++) {
    const ch = part[i];
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch === '[') inB = true;
    else if (!inQ && ch === ']') inB = false;
    if (!inB && !inQ && /\s/.test(ch)) {
      if (cur) { segs.push(cur); cur = ''; }
    } else {
      cur += ch;
    }
  }
  if (cur) segs.push(cur);
  if (segs.length === 0) return false;
  if (!matchSingle(el, segs[segs.length - 1])) return false;
  let p = el.parentNode;
  for (let i = segs.length - 2; i >= 0; i--) {
    let found = false;
    while (p && p.nodeType === 1) {
      if (matchSingle(p, segs[i])) {
        found = true;
        p = p.parentNode;
        break;
      }
      p = p.parentNode;
    }
    if (!found) return false;
  }
  return true;
}

function matchesSelectorList(el, list) {
  return String(list || '').split(',').some((p) => matchCompound(el, p.trim()));
}

class MockNode {
  constructor(tag, doc, opts) {
    const o = opts || {};
    this.nodeType = o.nodeType || 1;
    this.tagName = String(tag || 'DIV').toUpperCase();
    this.ownerDocument = doc;
    this.attrs = new Map();
    this.children = [];
    this.parentNode = null;
    this.shadowRoot = null;
    this.host = o.host || null;
    this.style = Object.assign(
      { display: '', visibility: '', opacity: '', pointerEvents: '', width: '', height: '' },
      o.style || {}
    );
    this.disabled = Boolean(o.disabled);
    this.hidden = Boolean(o.hidden);
    this.checked = Boolean(o.checked);
    this.value = o.value !== undefined ? String(o.value) : '';
    this.rect = o.rect || { left: 120, top: 180, width: 100, height: 36 };
    this._ownText = o.text || '';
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

  get classList() {
    const self = this;
    return {
      add(c) {
        const arr = String(self.className || '').split(/\s+/).filter(Boolean);
        if (!arr.includes(c)) arr.push(c);
        self.className = arr.join(' ');
      },
      remove(c) {
        const arr = String(self.className || '').split(/\s+/).filter((x) => x && x !== c);
        self.className = arr.join(' ');
      },
      contains(c) {
        return String(self.className || '').split(/\s+/).includes(c);
      }
    };
  }

  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }

  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.body || cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentNode || cur.host || null;
    }
    return false;
  }

  get textContent() {
    if (this.children.length === 0) return this._ownText;
    return this._ownText + this.children.map((c) => c.textContent).join('\n');
  }
  set textContent(v) {
    this.children = [];
    this._ownText = String(v === null || v === undefined ? '' : v);
  }

  get innerText() { return this.textContent; }
  set innerText(v) { this.textContent = v; }

  setAttribute(k, v) { this.attrs.set(String(k), String(v)); }
  getAttribute(k) { return this.attrs.has(String(k)) ? this.attrs.get(String(k)) : null; }
  removeAttribute(k) { this.attrs.delete(String(k)); }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument;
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

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  getRootNode() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur;
  }

  getBoundingClientRect() { return Object.assign({}, this.rect); }

  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const ch of n.children) {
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

  removeEventListener(type, fn) {
    const arr = this._listeners.get(type) || [];
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
  }

  dispatchEvent(ev) {
    const event = typeof ev === 'string' ? { type: ev, target: this } : (ev || { type: '' });
    const arr = this._listeners.get(event.type) || [];
    for (const fn of arr.slice()) fn(event);
    return true;
  }

  focus() {}

  click() {
    if (this.disabled) return;
    this.clickCount += 1;
    this.dispatchEvent({ type: 'click', target: this, stopPropagation() {}, preventDefault() {} });
  }
}

function createEnv(url, opts) {
  const o = opts || {};
  const doc = {
    hidden: Boolean(o.hidden),
    visibilityState: o.hidden ? 'hidden' : 'visible',
    activeElement: null,
    hasFocus: () => (typeof o.hasFocus === 'boolean' ? o.hasFocus : !o.hidden),
    createElement(tag, nodeOpts) { return new MockNode(tag, doc, nodeOpts); },
    getElementById(id) { return doc.body.querySelector(`#${id}`); },
    querySelectorAll(sel) { return doc.body.querySelectorAll(sel); },
    querySelector(sel) { return doc.body.querySelector(sel); }
  };
  doc.documentElement = new MockNode('html', doc);
  doc.body = new MockNode('body', doc);
  doc.documentElement.appendChild(doc.body);
  doc.activeElement = doc.body;

  class FakeEvent {
    constructor(type, init) { Object.assign(this, init || {}, { type }); }
  }

  const win = {
    location: { href: url || `${ORIGIN}/app/v44-test` },
    innerWidth: 1440,
    innerHeight: 900,
    Event: FakeEvent,
    InputEvent: FakeEvent,
    MouseEvent: FakeEvent,
    PointerEvent: FakeEvent,
    KeyboardEvent: FakeEvent,
    getComputedStyle(node) {
      return Object.assign(
        { display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto', width: '100px', height: '36px' },
        node.style || {}
      );
    },
    addEventListener() {},
    removeEventListener() {}
  };
  return { doc, win };
}

function runTests(test) {
  // -------------------------------------------------------------------------
  // 1. Mode 1: Stealth Anti-Throttle Engine (Visibility Shield + WebRTC + Worker)
  // -------------------------------------------------------------------------
  test('mode 1 stealth engine: masks hidden/visibilityState/hasFocus & events in MAIN world and drives WebRTC + Worker keepalive', () => {
    // 1A. Stealth visibility shield
    const docListeners = new Map();
    const winListeners = new Map();
    let realHidden = true;
    let realVis = 'hidden';
    let realFocus = false;
    const htmlAttrs = new Map([['data-gmah-bg-stealth', '1']]);

    const fakeDoc = {
      documentElement: {
        getAttribute: (k) => (htmlAttrs.has(k) ? htmlAttrs.get(k) : null),
        dataset: { gmahBgStealth: '1' }
      },
      hasFocus: () => realFocus,
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = docListeners.get(type) || [];
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      }
    };
    Object.defineProperty(fakeDoc, 'hidden', { configurable: true, get: () => realHidden });
    Object.defineProperty(fakeDoc, 'visibilityState', { configurable: true, get: () => realVis });

    const scheduledTimeouts = [];
    const fakeWin = {
      requestAnimationFrame: () => 99,
      cancelAnimationFrame: () => {},
      setTimeout: (fn, ms) => { scheduledTimeouts.push({ fn, ms }); return scheduledTimeouts.length; },
      clearTimeout: () => {},
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, []);
        winListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = winListeners.get(type) || [];
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      }
    };

    const stealth = installStealthBackgroundEngine(fakeWin, fakeDoc);
    assert.ok(stealth && stealth.installed);
    assert.strictEqual(fakeDoc.hidden, false, 'MAIN world must see hidden=false while stealth active');
    assert.strictEqual(fakeDoc.visibilityState, 'visible');
    assert.strictEqual(fakeDoc.hasFocus(), true);

    let visFired = 0;
    let winBlurFired = 0;
    let elemBlurFired = 0;
    fakeDoc.addEventListener('visibilitychange', () => { visFired += 1; });
    fakeWin.addEventListener('blur', (ev) => {
      if (ev.target === fakeWin) winBlurFired += 1;
      else elemBlurFired += 1;
    });
    for (const fn of docListeners.get('visibilitychange') || []) fn({ type: 'visibilitychange' });
    for (const fn of winListeners.get('blur') || []) {
      fn({ type: 'blur', target: fakeWin });
      fn({ type: 'blur', target: { tagName: 'INPUT' } });
    }
    assert.strictEqual(visFired, 0, 'visibilitychange must be blocked in MAIN world while stealth is active');
    assert.strictEqual(winBlurFired, 0, 'window blur must be blocked while stealth is active');
    assert.strictEqual(elemBlurFired, 1, 'element-level blur must still pass through');

    // Disabling stealth restores real browser values immediately
    htmlAttrs.set('data-gmah-bg-stealth', '0');
    fakeDoc.documentElement.dataset.gmahBgStealth = '0';
    assert.strictEqual(fakeDoc.hidden, true);
    assert.strictEqual(fakeDoc.visibilityState, 'hidden');
    assert.strictEqual(fakeDoc.hasFocus(), false);

    // 1B. WebRTC Loopback Keepalive handshake, pulse & teardown
    let createdPcs = 0;
    let sentPings = 0;
    class FakePeerConnection {
      constructor() {
        createdPcs += 1;
        this.closed = false;
      }
      createDataChannel() {
        this._dc = {
          readyState: 'open',
          send: () => { sentPings += 1; },
          close: () => { this._dc.readyState = 'closed'; }
        };
        return this._dc;
      }
      createOffer() { return Promise.resolve({ type: 'offer', sdp: 'v=0' }); }
      createAnswer() { return Promise.resolve({ type: 'answer', sdp: 'v=0' }); }
      setLocalDescription() { return Promise.resolve(); }
      setRemoteDescription() { return Promise.resolve(); }
      addIceCandidate() { return Promise.resolve(); }
      close() { this.closed = true; }
    }
    const rtc = new WebRtcLoopbackKeepalive({
      RTCPeerConnection: FakePeerConnection,
      setInterval: () => 1,
      clearInterval: () => {}
    });
    rtc.sync(true);
    assert.strictEqual(createdPcs, 2);
    assert.strictEqual(rtc.pulse(), true);
    assert.strictEqual(sentPings, 1);
    rtc.sync(false);
    assert.strictEqual(rtc.state, 'off');

    // 1C. Blob Web Worker Heartbeat lifecycle
    let workerTicks = 0;
    let terminated = false;
    let revoked = false;
    class FakeWorker {
      constructor(url) { this.url = url; this.messages = []; }
      postMessage(m) {
        this.messages.push(m);
        if (m && m.cmd === 'start' && this.onmessage) {
          this.onmessage({ data: 12345 });
        }
      }
      terminate() { terminated = true; }
    }
    const workerHb = new WorkerHeartbeatKeepalive(
      {
        Worker: FakeWorker,
        Blob: function FakeBlob(parts) { this.parts = parts; },
        URL: {
          createObjectURL: () => 'blob:gmah-worker',
          revokeObjectURL: () => { revoked = true; }
        }
      },
      () => { workerTicks += 1; },
      { intervalMs: 500 }
    );
    assert.strictEqual(workerHb.sync(true), 'active');
    assert.strictEqual(workerTicks, 1);
    assert.strictEqual(workerHb.sync(false), 'off');
    assert.strictEqual(terminated, true);
    assert.strictEqual(revoked, true);
  });

  // -------------------------------------------------------------------------
  // 2. Mode 2: CDP Kernel Keepalive Engine (background.js + HUD + Popup)
  // -------------------------------------------------------------------------
  test('mode 2 CDP engine: attaches debugger, locks active lifecycle, dispatches trusted clicks, and wires Popup/HUD', () => {
    const cdpCommands = [];
    const attached = new Set();
    const detachedTabs = [];
    const sentMessages = [];
    let scriptResults = [{ result: { found: true, hasCoords: true, x: 240, y: 360 } }];

    const mockChrome = {
      runtime: { lastError: null },
      storage: {
        local: {
          get: (_keys, cb) => cb({
            [D.STORAGE_KEY]: { enabled: true, backgroundMode: true, cdpKeepaliveEnabled: true }
          })
        }
      },
      permissions: {
        contains: (_req, cb) => cb(true)
      },
      debugger: {
        attach: (target, _ver, cb) => {
          attached.add(target.tabId);
          if (cb) cb();
        },
        detach: (target, cb) => {
          attached.delete(target.tabId);
          detachedTabs.push(target.tabId);
          if (cb) cb();
        },
        sendCommand: (target, method, params, cb) => {
          cdpCommands.push({ tabId: target.tabId, method, params });
          if (cb) cb({});
        },
        onDetach: { addListener() {} }
      },
      scripting: {
        executeScript: (_opts, cb) => {
          if (cb) cb(scriptResults);
        }
      },
      tabs: {
        query: (_q, cb) => cb([{ id: 77, url: `${ORIGIN}/app/cdp-chat` }]),
        update: (_id, _p, cb) => cb && cb(),
        sendMessage: (tabId, msg, cb) => {
          sentMessages.push({ tabId, msg });
          if (cb) cb({ ok: true });
        }
      },
      alarms: { create() {}, clear() {} }
    };

    const bg = createBackgroundController(mockChrome);
    bg.init();
    assert.deepStrictEqual(bg.getCdpAttachedTabIds(), [77], 'CDP must attach automatically when cdpKeepaliveEnabled=true');
    assert.ok(cdpCommands.some((c) => c.method === 'Page.setWebLifecycleState' && c.params.state === 'active'));
    assert.ok(cdpCommands.some((c) => c.method === 'Emulation.setFocusEmulationEnabled' && c.params.enabled === true));

    // Trusted click via CDP Input.dispatchMouseEvent
    let clickResp = null;
    bg.executeMainWorldClick(77, 'tok_1', 1, (r) => { clickResp = r; }, 'continue', null);
    assert.ok(clickResp && clickResp.ok && clickResp.result && clickResp.result.method === 'cdp_trusted');
    const mouseEvents = cdpCommands.filter((c) => c.method === 'Input.dispatchMouseEvent');
    assert.strictEqual(mouseEvents.length, 3);
    assert.deepStrictEqual(mouseEvents.map((e) => e.params.type), ['mouseMoved', 'mousePressed', 'mouseReleased']);
    assert.strictEqual(mouseEvents[1].params.x, 240);
    assert.strictEqual(mouseEvents[1].params.y, 360);

    // User cancels Chrome infobar -> respects cancellation and does not immediately re-attach
    bg.handleDebuggerDetached({ tabId: 77 }, 'canceled_by_user');
    assert.deepStrictEqual(bg.getCdpAttachedTabIds(), []);
    bg.syncCdpForTab(77, `${ORIGIN}/app/cdp-chat`);
    assert.deepStrictEqual(bg.getCdpAttachedTabIds(), [], 'Must not spam re-attach after user canceled debugger bar');

    // Explicit re-enable via GMAH_CDP_SYNC clears user-canceled flag and re-attaches
    let syncResp = null;
    bg.handleRuntimeMessage({ type: 'GMAH_CDP_SYNC', enabled: true }, { tab: { id: 77, url: `${ORIGIN}/app/cdp-chat` } }, (r) => { syncResp = r; });
    assert.ok(syncResp && syncResp.ok && syncResp.state === 'active');
    assert.deepStrictEqual(bg.getCdpAttachedTabIds(), [77]);

    // Turning cdpKeepaliveEnabled off detaches cleanly
    bg.handleStorageChanged({
      [D.STORAGE_KEY]: { newValue: { enabled: true, backgroundMode: true, cdpKeepaliveEnabled: false } }
    }, 'local');
    assert.deepStrictEqual(bg.getCdpAttachedTabIds(), []);
    assert.ok(detachedTabs.includes(77));

    // Verify mainWorldLocateClickTargetByToken handles 0x0 fallback safely
    const { doc, win } = createEnv();
    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;
    try {
      const btn = doc.createElement('button', {
        text: '继续',
        rect: { left: 0, top: 0, width: 0, height: 0 },
        attrs: { 'data-gmah-click-target': 'tok_zero' }
      });
      doc.body.appendChild(btn);
      const loc = mainWorldLocateClickTargetByToken('tok_zero', 'continue', null);
      assert.strictEqual(loc.found, true);
      assert.strictEqual(loc.hasCoords, false);
      assert.strictEqual(btn.getAttribute('data-gmah-click-target'), 'tok_zero', 'Must keep token for script fallback when 0x0');
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }

    // HUD renders inline CDP pill in Row 4 and switches to ⚡ CDP when active
    const hudEnv = createEnv();
    let cdpClicked = 0;
    const prevHudDoc = global.document;
    const prevHudWin = global.window;
    global.document = hudEnv.doc;
    global.window = hudEnv.win;
    try {
      const hud = createHud({ onToggleCdpMode: () => { cdpClicked += 1; } });
      hud.mount();
      const stateBase = {
        settings: D.mergeSettings({ cdpKeepaliveEnabled: false }),
        globalSettings: D.mergeSettings({ cdpKeepaliveEnabled: false }),
        stats: D.createEmptyStats(),
        taskContinueCount: 0,
        cdpState: 'off',
        circuitBreaker: { tripped: false },
        logs: []
      };
      hud.update(stateBase);
      const cdpBtn = hudEnv.doc.querySelector('.gmah-cdp-pill');
      assert.ok(cdpBtn, 'HUD must render inline CDP pill');
      assert.strictEqual(cdpBtn.textContent, 'CDP');
      cdpBtn.click();
      assert.strictEqual(cdpClicked, 1);

      hud.update(Object.assign({}, stateBase, {
        globalSettings: D.mergeSettings({ cdpKeepaliveEnabled: true }),
        cdpState: 'active'
      }));
      assert.strictEqual(cdpBtn.textContent, '⚡ CDP');
      hud.unmount();
    } finally {
      global.document = prevHudDoc;
      global.window = prevHudWin;
    }

    // Popup requests optional debugger permission when enabling CDP
    const popEnv = createEnv();
    const cdpInput = popEnv.doc.createElement('input', { id: 'cdpKeepaliveEnabled' });
    const bgInput = popEnv.doc.createElement('input', { id: 'backgroundMode' });
    const toastEl = popEnv.doc.createElement('div', { id: 'toast' });
    popEnv.doc.body.appendChild(cdpInput);
    popEnv.doc.body.appendChild(bgInput);
    popEnv.doc.body.appendChild(toastEl);

    let permRequested = false;
    let allowGrant = false;
    const popCtrl = createPopupController(popEnv.doc, {
      runtime: { lastError: null, sendMessage: () => {} },
      permissions: {
        request: (req, cb) => {
          permRequested = req.permissions.includes('debugger');
          cb(allowGrant);
        }
      },
      storage: {
        local: {
          get: (_k, cb) => cb({}),
          set: (_v, cb) => cb && cb()
        }
      },
      tabs: { query: (_q, cb) => cb([]) }
    });
    popCtrl.init();
    cdpInput.checked = true;
    cdpInput.dispatchEvent('change');
    assert.strictEqual(permRequested, true, 'Popup must request debugger permission');
    assert.strictEqual(cdpInput.checked, false, 'Denied permission must revert CDP checkbox to unchecked');
  });

  // -------------------------------------------------------------------------
  // 3. Default Model Auto-Switch: Empty Composer Autofocus + "Neon is in high demand right now"
  // -------------------------------------------------------------------------
  test('model lock fix: auto-switches past idle empty composer autofocus & handles "Neon is in high demand right now"', () => {
    // 3A. Status notice is NEVER treated as an active model name match
    assert.strictEqual(D.isNonModelDescriptionText('Neon is in high demand right now'), true);
    assert.strictEqual(D.isModelNameMatch('Neon is in high demand right now', '4 Neon'), false);

    // 3B. Empty composer auto-focused by Gemini on page load: defers briefly (<4.5s), then auto-switches!
    const { doc, win } = createEnv(`${ORIGIN}/app/model-autofocus`);
    let activeModel = '4 Hydrogen';
    let menuEl = null;

    const switcherWrap = doc.createElement('bard-mode-switcher');
    const triggerBtn = doc.createElement('button', {
      attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'menu' },
      text: activeModel
    });
    switcherWrap.appendChild(triggerBtn);
    doc.body.appendChild(switcherWrap);

    triggerBtn.addEventListener('click', () => {
      if (menuEl && menuEl.parentNode) { menuEl.remove(); menuEl = null; return; }
      menuEl = doc.createElement('bard-mode-switcher-menu', { className: 'mat-mdc-menu-panel', attrs: { role: 'menu' } });
      for (const m of ['4 Hydrogen', '4 Neon', '4 Carbon']) {
        const opt = doc.createElement('button', {
          className: 'mat-mdc-menu-item',
          attrs: { role: 'menuitemradio', 'aria-checked': m === activeModel ? 'true' : 'false' },
          text: m
        });
        opt.addEventListener('click', () => {
          activeModel = m;
          triggerBtn.textContent = m;
          if (menuEl) { menuEl.remove(); menuEl = null; }
        });
        menuEl.appendChild(opt);
      }
      doc.body.appendChild(menuEl);
    });

    const composer = doc.createElement('div', {
      className: 'ql-editor',
      attrs: { contenteditable: 'true', role: 'textbox' }
    });
    doc.body.appendChild(composer);
    doc.activeElement = composer; // Gemini auto-focuses empty composer

    let now = 100000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: { enabled: true, autoContinue: false, modelLockEnabled: true, preferredModel: '4 Neon' }
    });

    // Immediately after autofocus: defers cleanly so user typing isn't interrupted
    assert.strictEqual(engine.scanOnce().action, 'noop');
    assert.strictEqual(triggerBtn.clickCount, 0);

    // After 5s of empty idle autofocus with no user typing: auto-switches to 4 Neon!
    now += 5000;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switched');
    assert.strictEqual(activeModel, '4 Neon');

    // 3C. Later Gemini displays "Neon is in high demand right now" notice & silently degrades back to Hydrogen
    const notice = doc.createElement('div', {
      attrs: { role: 'alert' },
      text: 'Neon is in high demand right now. Try again later.'
    });
    doc.body.appendChild(notice);
    activeModel = '4 Hydrogen';
    triggerBtn.textContent = 'Model'; // Compact/generic label after fallback
    engine.detectedModel = '4 Neon';
    engine.lastModelVerifiedAt = now;

    // Must NOT trip quota_error from "Try again later" AND must re-verify & switch back to 4 Neon!
    now += 2000;
    const rReopen = engine.scanOnce();
    assert.strictEqual(engine.circuitBreaker.tripped, false, 'High-demand notice with Try again later must NOT trip quota_error');
    assert.strictEqual(rReopen.action, 'model_switch_open', 'High-demand notice must invalidate cache and open model menu');
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switched');
    assert.strictEqual(activeModel, '4 Neon');
  });

  // -------------------------------------------------------------------------
  // 4. Single-Option "↳ Yes" Continuation Bar Fix
  // -------------------------------------------------------------------------
  test('single-option continuation bar: auto-clicks single "↳ Yes" continuation prompt while isolating multi-option cards & high-risk', () => {
    // 4A. Single-option continuation bar (like screenshot: "继续收尾剩余改动并运行全量测试验证通过" + single [↳ Yes])
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/single-yes-bar`);
      const turn = doc.createElement('model-response', { text: '只差最后一步收尾并跑测。' });
      const bar = doc.createElement('div', { className: 'follow-up-card' });
      bar.appendChild(doc.createElement('div', { text: '继续收尾剩余改动并运行全量测试验证通过' }));
      const yesBtn = doc.createElement('button', { text: '↳ Yes' });
      bar.appendChild(yesBtn);
      turn.appendChild(bar);
      doc.body.appendChild(turn);

      assert.strictEqual(isSingleOptionContinuationBar(yesBtn, '↳ Yes', turn), true);
      assert.strictEqual(isFollowUpRecommendationCard(yesBtn, '↳ Yes', turn), null);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => 200000,
        settings: { enabled: true, autoContinue: true, autoClickFollowUpCards: false, humanPacingEnabled: false }
      });
      const res = engine.scanOnce();
      assert.strictEqual(res.action, 'clicked_continue');
      assert.strictEqual(yesBtn.clickCount, 1);
    }

    // 4B. Multi-option card with 2 buttons is STILL isolated!
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/multi-option-card`);
      const turn = doc.createElement('model-response', { text: '请选择下一步方案：' });
      const group = doc.createElement('div', { className: 'follow-up-card' });
      group.appendChild(doc.createElement('div', { text: '继续方案 A 或方案 B？' }));
      const yesBtn = doc.createElement('button', { text: '↳ Yes' });
      const opt2 = doc.createElement('button', { text: '方案 B' });
      group.appendChild(yesBtn);
      group.appendChild(opt2);
      turn.appendChild(group);
      doc.body.appendChild(turn);

      assert.strictEqual(isSingleOptionContinuationBar(yesBtn, '↳ Yes', turn), false);
      assert.ok(isFollowUpRecommendationCard(yesBtn, '↳ Yes', turn));
    }
  });

  // -------------------------------------------------------------------------
  // 5. "An error occurred" + "Try again" Card Auto-Retry & Quota False-Positive Guard
  // -------------------------------------------------------------------------
  test('error recovery & quota guard: clicks nested "An error occurred" + "Try again" card and eliminates quota false positives', () => {
    // 5A. Deeply nested error card inside <model-response> with both "Try again" button & reload icon
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/try-again-card`);
      const uq = doc.createElement('user-query', { text: '继续' });
      doc.body.appendChild(uq);

      const turn = doc.createElement('model-response');
      const outer = doc.createElement('div', { className: 'response-box' });
      const pill = doc.createElement('div', { className: 'notice-pill' });
      pill.appendChild(doc.createElement('span', { text: 'An error occurred' }));
      const tryAgainBtn = doc.createElement('button', { text: 'Try again' });
      const btnWrap = doc.createElement('div');
      btnWrap.appendChild(tryAgainBtn);
      pill.appendChild(btnWrap);
      outer.appendChild(pill);

      const footer = doc.createElement('div', { className: 'footer-actions' });
      const reloadIconBtn = doc.createElement('button', { attrs: { 'aria-label': 'Retry' } });
      reloadIconBtn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'refresh' }, text: 'refresh' }));
      footer.appendChild(reloadIconBtn);
      outer.appendChild(footer);
      turn.appendChild(outer);
      doc.body.appendChild(turn);

      const mwClicks = [];
      let now = 300000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          autoContinue: true,
          autoErrorRecoverEnabled: true,
          errorRecoverCooldownMs: 2000,
          humanPacingEnabled: false
        },
        onMainWorldClick: (p) => mwClicks.push(p)
      });

      // Attempt 1: finds and prefers explicit "Try again" button
      const r1 = engine.scanOnce();
      assert.strictEqual(r1.action, 'error_recover_retry');
      assert.strictEqual(tryAgainBtn.clickCount, 1, 'Must prefer explicit "Try again" button over small reload icon');

      // Attempt 2 (if card is still there after cooldown): NOT blocked by duplicate_empty_turn_guard & escalates to MAIN world!
      now += 2500;
      const r2 = engine.scanOnce();
      assert.strictEqual(r2.action, 'error_recover_retry');
      assert.strictEqual(tryAgainBtn.clickCount, 2);
      assert.strictEqual(mwClicks.length, 1, 'Retry attempt >= 2 must escalate to MAIN world / CDP click');
    }

    // 5B. Formatted coding reply mentioning "rate limit" / "已达上限" does NOT trip quota_error
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/quota-false-positive`);
      const turn = doc.createElement('model-response');
      const p = doc.createElement('p', { text: '已修复 rate limit 和 已达上限 误判问题：' });
      const code = doc.createElement('code', { text: 'quota_error' });
      turn.appendChild(p);
      turn.appendChild(code);
      doc.body.appendChild(turn);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => 400000,
        settings: { enabled: true, stopOnQuotaOrError: true }
      });
      const r = engine.scanOnce();
      assert.strictEqual(engine.circuitBreaker.tripped, false, 'Formatted coding reply mentioning rate limit must NOT trip quota_error');
      assert.notStrictEqual(r.reason, 'quota_error');
    }

    // 5C. Transient error banner with "Please try again later." + Try again button does NOT falsely trip quota_error
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/transient-try-later`);
      const banner = doc.createElement('div', {
        attrs: { role: 'alert' },
        text: 'Something went wrong. Please try again later.'
      });
      const retryBtn = doc.createElement('button', { text: 'Try again' });
      banner.appendChild(retryBtn);
      doc.body.appendChild(banner);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => 450000,
        settings: { enabled: true, stopOnQuotaOrError: true, autoErrorRecoverEnabled: true, humanPacingEnabled: false }
      });
      const r = engine.scanOnce();
      assert.strictEqual(engine.circuitBreaker.tripped, false, 'Transient error with Try again button must auto-retry instead of tripping quota_error');
      assert.strictEqual(r.action, 'error_recover_retry');
      assert.strictEqual(retryBtn.clickCount, 1);
    }

    // 5D. Genuine hard quota alert STILL trips quota_error immediately
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/real-quota-alert`);
      const banner = doc.createElement('div', {
        attrs: { role: 'alert' },
        text: 'You have reached your limit for Gemini 4.'
      });
      doc.body.appendChild(banner);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => 500000,
        settings: { enabled: true, stopOnQuotaOrError: true }
      });
      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'tripped');
      assert.strictEqual(r.reason, 'quota_error');
    }
  });

  // -------------------------------------------------------------------------
  // 6. Auto-Handoff Reliability: Long Generation (>120s), Copy Fallback, Multi-Account URL,
  //    Self-Healing Recovery & Delayed Fresh-Chat Send
  // -------------------------------------------------------------------------
  test('handoff reliability: survives >120s thinking, copies via execCommand fallback, preserves /u/1/app, self-heals & awaits delayed Send', () => {
    const H = require('../src/handoff-flow.js');

    // 6A. Multi-account fresh chat URL preservation
    assert.strictEqual(H.buildFreshChatUrl(`${ORIGIN}/u/2/app/chat-xyz`), `${ORIGIN}/u/2/app`);
    assert.strictEqual(H.buildFreshChatUrl(`${ORIGIN}/app/chat-xyz`), `${ORIGIN}/app`);

    // 6B. Long summary generation (>150s) does NOT abort at 120s, waits past empty skeleton & unclosed marker,
    //     copies with execCommand fallback, preserves /u/1/app, and survives same-chat hash change
    {
      const { doc, win } = createEnv(`${ORIGIN}/u/1/app/long-handoff-chat`);
      let navigatedTo = null;
      win.location.assign = (u) => { navigatedTo = u; win.location.href = u; };
      const ss = new Map();
      win.sessionStorage = {
        getItem: (k) => (ss.has(k) ? ss.get(k) : null),
        setItem: (k, v) => ss.set(k, String(v)),
        removeItem: (k) => ss.delete(k)
      };
      // Simulate unfocused clipboard API unavailable -> forces execCommand('copy') fallback
      win.navigator = {};
      let copiedViaExec = '';
      doc.execCommand = (cmd) => {
        if (cmd === 'copy') {
          const ta = doc.querySelector('textarea');
          copiedViaExec = ta ? String(ta.value || '') : '';
          return Boolean(copiedViaExec);
        }
        return false;
      };

      for (let i = 0; i < 6; i++) {
        doc.body.appendChild(doc.createElement('user-query', { text: i === 0 ? '@Desktop Commander 处理任务' : `继续 ${i}` }));
        doc.body.appendChild(doc.createElement('model-response', { text: `完成第 ${i} 步` }));
      }
      const inputEl = doc.createElement('div', {
        className: 'ql-editor',
        attrs: { contenteditable: 'true', role: 'textbox', 'aria-label': 'Enter a prompt' }
      });
      const sendBtn = doc.createElement('button', {
        className: 'send-button',
        attrs: { 'aria-label': 'Send message' }
      });
      doc.body.appendChild(inputEl);
      doc.body.appendChild(sendBtn);

      let now = 100000;
      let relayedPayload = null;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          handoffMode: 'auto',
          handoffTurnThreshold: 5,
          idleSettleMs: 1000
        },
        onHandoffNavigate: (p) => { relayedPayload = p; }
      });
      engine.lastMutationAt = now - 5000;

      // Fill & send summary prompt
      assert.strictEqual(engine.scanOnce().action, 'handoff_summary_fill');
      now += 400;
      assert.strictEqual(engine.scanOnce().action, 'handoff_summary_sent');
      assert.strictEqual(sendBtn.clickCount, 1);

      // Same-conversation hash change must NOT wipe active handoffFlow!
      win.location.href = `${ORIGIN}/u/1/app/long-handoff-chat#bottom`;

      // Gemini actively thinks/generates for 160 seconds (> old 120s hard timeout!)
      const stopBtn = doc.createElement('button', { className: 'stop-button', attrs: { 'aria-label': 'Stop' } });
      doc.body.appendChild(stopBtn);
      const pendingQ = doc.createElement('user-query', { text: inputEl.textContent });
      doc.body.appendChild(pendingQ);
      inputEl.textContent = '';

      now += 140000;
      const waitLong = engine.scanOnce();
      assert.strictEqual(waitLong.action, 'wait');
      assert.strictEqual(waitLong.reason, 'handoff_awaiting_reply');
      assert.ok(engine.handoffFlow, 'Active generation >120s must NOT kill handoffFlow');

      // Empty skeleton <model-response> with flickering Stop -> still waits (never navigates with empty summary!)
      stopBtn.remove();
      const skeletonTurn = doc.createElement('model-response', { text: '' });
      doc.body.appendChild(skeletonTurn);
      now += 3000;
      assert.strictEqual(engine.scanOnce().reason, 'handoff_awaiting_reply');
      assert.strictEqual(navigatedTo, null);

      // Partial unclosed === HANDOFF START === -> waits briefly for === HANDOFF END ===
      skeletonTurn.textContent = '=== HANDOFF START ===\n1. 正在流式输出交接单...';
      engine.lastMutationAt = now;
      now += 2500;
      assert.strictEqual(engine.scanOnce().reason, 'handoff_reply_incomplete');
      assert.strictEqual(navigatedTo, null);

      // Complete handoff summary settles -> copies via execCommand fallback & opens /u/1/app!
      skeletonTurn.textContent =
        '=== HANDOFF START ===\n1. 核心目标：完整验证自动交接与新对话跳转\n5. 下一步：继续执行回归测试\n=== HANDOFF END ===';
      engine.lastMutationAt = now;
      now += 2500;
      const navRes = engine.scanOnce();
      assert.strictEqual(navRes.action, 'handoff_navigating');
      assert.strictEqual(navigatedTo, `${ORIGIN}/u/1/app`, 'Must preserve /u/1/ account index when opening fresh chat');
      assert.ok(copiedViaExec.includes('@Desktop Commander'), 'Must fall back to execCommand copy when clipboard API is unavailable');
      assert.ok(copiedViaExec.includes('完整验证自动交接与新对话跳转'));
      assert.ok(relayedPayload && relayedPayload.summaryText.includes('完整验证自动交接与新对话跳转'));
      assert.ok(ss.has(H.HANDOFF_SESSION_KEY));
    }

    // 6C. Self-healing recovery when in-memory handoffFlow was lost AFTER Gemini printed completed handoff block
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/self-heal-chat`);
      let navigatedTo = null;
      win.location.assign = (u) => { navigatedTo = u; };
      doc.body.appendChild(doc.createElement('user-query', {
        text: '当前对话已达 15 轮。请整理交接单：\n=== HANDOFF START ===\n1. 核心目标\n=== HANDOFF END ==='
      }));
      doc.body.appendChild(doc.createElement('model-response', {
        text: '=== HANDOFF START ===\n1. 【核心目标】：修复自动交接并自动跳转新对话\n5. 【下一步立即执行】：运行全量测试并确认 0 失败\n=== HANDOFF END ==='
      }));

      let now = 200000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, handoffMode: 'auto', handoffTurnThreshold: 15, idleSettleMs: 1000 }
      });
      engine.lastMutationAt = now - 3000;
      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'handoff_navigating');
      assert.strictEqual(r.recovered, true);
      assert.strictEqual(navigatedTo, `${ORIGIN}/app`);
    }

    // 6D. Pasted continuation handoff in a fresh chat must NOT falsely trigger detectCompletedHandoffTurn
    {
      const { doc } = createEnv(`${ORIGIN}/app/new-chat-with-handoff`);
      const q = doc.createElement('user-query', {
        text: '以下是上一个对话整理的结构化交接单。请先完整阅读：\n\n=== HANDOFF START ===\n1. 目标\n=== HANDOFF END ==='
      });
      const t = doc.createElement('model-response', {
        text: '收到，我会按照 === HANDOFF START === 和 === HANDOFF END === 里的步骤继续执行。'
      });
      doc.body.appendChild(q);
      doc.body.appendChild(t);
      assert.strictEqual(H.detectCompletedHandoffTurn([t], [q]), null);
    }

    // 6E. Fresh chat /app where Send button mounts 500ms AFTER filling handoff text -> waits then sends!
    {
      const { doc, win } = createEnv(`${ORIGIN}/app`);
      const inputEl = doc.createElement('div', {
        className: 'ql-editor',
        attrs: { contenteditable: 'true', role: 'textbox', 'aria-label': 'Enter a prompt' }
      });
      doc.body.appendChild(inputEl);

      let now = 300000;
      const mwFills = [];
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, modelLockEnabled: false },
        onMainWorldFillPrompt: (p) => mwFills.push(p)
      });
      engine.setPendingNewChatHandoff({
        summaryText: '1. 核心目标：新对话延迟发送验证',
        mcpName: '',
        createdAt: now,
        expiresAt: now + 120000
      });

      // Tick 1: Send button not rendered yet -> fills text, wakes MAIN world, waits cleanly (keeps pendingNewChatHandoff!)
      const r1 = engine.scanOnce();
      assert.strictEqual(r1.action, 'wait');
      assert.strictEqual(r1.reason, 'handoff_awaiting_send');
      assert.ok(inputEl.textContent.includes('新对话延迟发送验证'));
      assert.ok(engine.pendingNewChatHandoff, 'Must NOT discard pendingNewChatHandoff before Send button appears');
      assert.strictEqual(mwFills.length, 1);

      // Tick 2: Angular mounts the Send button 450ms later -> clicks Send and delivers!
      const sendBtn = doc.createElement('button', {
        className: 'send-button',
        attrs: { 'aria-label': 'Send message' }
      });
      doc.body.appendChild(sendBtn);
      now += 450;
      const r2 = engine.scanOnce();
      assert.strictEqual(r2.action, 'handoff_new_chat_sent');
      assert.strictEqual(sendBtn.clickCount, 1);
      assert.strictEqual(engine.pendingNewChatHandoff, null);
    }
  });

  // -------------------------------------------------------------------------
  // 7. User-Reported Real-World Fixes:
  //    (A) CDP standalone auth window & popup GMAH_CDP_SYNC syncAll without sender.tab
  //    (B) Handoff native New Chat SPA button (zero account switch) + authuser/in-page /u/ preservation
  //    (C) Handoff strict START+END wait, Quill multiline <p> fill, @MCP append & post-send retry
  //    (D) In-chat model & thinking-level change NEVER overwrites global default model
  // -------------------------------------------------------------------------
  test('real-world fixes: CDP standalone grant + syncAll, account-safe New Chat SPA handoff, Quill multiline fill/send & per-chat model isolation', () => {
    const H = require('../src/handoff-flow.js');
    const Q = require('../src/dom-queries.js');
    const { mainWorldFillPromptByToken } = require('../background.js');

    // 7A. CDP focus='cdp' opens standalone window (not action.openPopup) & syncAll attaches from popup (no sender.tab)
    {
      let openPopupCalls = 0;
      const createdWindows = [];
      const attachedTabs = [];
      let detachListenerAdded = false;
      const mockChrome = {
        runtime: { lastError: null, getURL: (u) => `chrome-extension://test/${u}` },
        action: { openPopup: () => { openPopupCalls += 1; } },
        windows: {
          get: (_id, cb) => cb({ left: 100, top: 40, width: 1200 }),
          create: (opts, cb) => { createdWindows.push(opts); if (cb) cb({ id: 901 }); }
        },
        storage: {
          local: { get: (_k, cb) => cb({ [D.STORAGE_KEY]: D.mergeSettings({ enabled: true, backgroundMode: true, cdpKeepaliveEnabled: false }) }) },
          onChanged: { addListener() {} }
        },
        permissions: { contains: (_req, cb) => cb(true) },
        debugger: {
          attach: (target, _v, cb) => { attachedTabs.push(target.tabId); if (cb) cb(); },
          detach: (_t, cb) => { if (cb) cb(); },
          sendCommand: (_t, _m, _p, cb) => { if (cb) cb({}); },
          onDetach: { addListener: () => { detachListenerAdded = true; } }
        },
        tabs: {
          query: (_q, cb) => cb([
            { id: 31, url: `${ORIGIN}/u/2/app/chat-a`, discarded: false },
            { id: 32, url: `${ORIGIN}/u/2/app/chat-b`, discarded: false }
          ]),
          update: () => {},
          sendMessage: (_id, _m, cb) => { if (cb) cb({ ok: true }); }
        },
        alarms: { create() {}, clear() {} }
      };

      const bg = createBackgroundController(mockChrome);
      let popResp = null;
      bg.handleRuntimeMessage(
        { type: 'GMAH_OPEN_POPUP', focus: 'cdp' },
        { tab: { id: 31, windowId: 5 } },
        (r) => { popResp = r; }
      );
      assert.strictEqual(openPopupCalls, 0, 'focus=cdp must bypass action.openPopup so Chrome permission dialog does not close popup');
      assert.strictEqual(createdWindows.length, 1);
      assert.ok(createdWindows[0].url.includes('standalone=1') && createdWindows[0].url.includes('focus=cdp') && createdWindows[0].url.includes('tabId=31'));
      assert.ok(popResp && popResp.ok && popResp.method === 'window');

      // Popup sends GMAH_CDP_SYNC with syncAll: true and NO sender.tab -> must attach to all Gemini tabs!
      let syncResp = null;
      bg.handleRuntimeMessage(
        { type: 'GMAH_CDP_SYNC', enabled: true, syncAll: true },
        {},
        (r) => { syncResp = r; }
      );
      assert.ok(syncResp && syncResp.ok && syncResp.state === 'active' && syncResp.attachedCount === 2);
      assert.deepStrictEqual(attachedTabs, [31, 32]);
      assert.strictEqual(detachListenerAdded, true);

      // Popup standalone ?focus=cdp shows #cdpAuthCard and one-click #btnCdpGrantNow requests debugger + syncAll
      const popEnv = createEnv();
      const cdpCard = popEnv.doc.createElement('section', { id: 'cdpAuthCard', style: { display: 'none' } });
      const btnGrant = popEnv.doc.createElement('button', { id: 'btnCdpGrantNow', text: 'Grant' });
      const cdpToggle = popEnv.doc.createElement('input', { id: 'cdpKeepaliveEnabled' });
      const bgToggle = popEnv.doc.createElement('input', { id: 'backgroundMode' });
      const toastEl = popEnv.doc.createElement('div', { id: 'toast' });
      cdpCard.appendChild(btnGrant);
      popEnv.doc.body.appendChild(cdpCard);
      popEnv.doc.body.appendChild(cdpToggle);
      popEnv.doc.body.appendChild(bgToggle);
      popEnv.doc.body.appendChild(toastEl);

      const sentMsgs = [];
      let permRequested = false;
      const prevWin = global.window;
      global.window = Object.assign({}, popEnv.win, { location: { search: '?standalone=1&tabId=31&focus=cdp' } });
      try {
        const ctrl = createPopupController(popEnv.doc, {
          runtime: { lastError: null, sendMessage: (m, cb) => { sentMsgs.push(m); if (cb) cb({ ok: true, state: 'active' }); } },
          permissions: { request: (_p, cb) => { permRequested = true; cb(true); } },
          storage: {
            local: {
              get: (_k, cb) => cb({ [D.STORAGE_KEY]: D.mergeSettings({ cdpKeepaliveEnabled: false }), [D.STATS_KEY]: D.createEmptyStats() }),
              set: (_p, cb) => { if (cb) cb(); }
            }
          },
          tabs: { query: (_q, cb) => cb([]) }
        });
        ctrl.init();
        assert.strictEqual(cdpCard.style.display, 'flex', 'cdpAuthCard must be visible when focus=cdp');
        btnGrant.click();
        assert.strictEqual(permRequested, true);
        assert.ok(sentMsgs.some((m) => m.type === 'GMAH_CDP_SYNC' && m.enabled === true && m.syncAll === true && m.tabId === 31));
      } finally {
        global.window = prevWin;
      }
    }

    // 7B. Account-preserving fresh chat: native New Chat SPA button preferred + URL authuser / in-page /u/<n> fallback
    {
      const linkDoc = createEnv(`${ORIGIN}/app/chat-sub`).doc;
      linkDoc.body.appendChild(linkDoc.createElement('a', { attrs: { href: '/u/3/app' }, text: 'New chat' }));
      assert.strictEqual(H.buildFreshChatUrl(`${ORIGIN}/app/chat-sub`, linkDoc), `${ORIGIN}/u/3/app`);
      assert.strictEqual(H.buildFreshChatUrl(`${ORIGIN}/app/chat-sub?authuser=2`), `${ORIGIN}/app?authuser=2`);
      assert.strictEqual(H.buildFreshChatUrl(`${ORIGIN}/u/1/app/chat-sub?authuser=1`), `${ORIGIN}/u/1/app?authuser=1`);

      const { doc, win } = createEnv(`${ORIGIN}/u/2/app/coding-chat-7`);
      let hardNavCalled = false;
      win.location.assign = () => { hardNavCalled = true; };
      const newChatBtn = doc.createElement('a', {
        attrs: { 'data-test-id': 'new-chat-button', 'aria-label': 'New chat', href: '/u/2/app' },
        text: 'New chat'
      });
      doc.body.appendChild(newChatBtn);
      const oldTurn = doc.createElement('model-response', { text: '=== HANDOFF START ===\n1. 内容\n=== HANDOFF END ===' });
      doc.body.appendChild(oldTurn);

      let now = 500000;
      const engine = new GmahEngine({ doc, win, now: () => now, settings: { enabled: true, modelLockEnabled: false } });
      engine.navigateToFreshChatForHandoff('1. 完整交接单内容\n5. 下一步测试', '', true);
      assert.strictEqual(newChatBtn.clickCount, 1, 'Must click native in-page New Chat button first to stay in current Google account');
      assert.strictEqual(hardNavCalled, false, 'Must NOT hard-redirect location.assign when native New Chat button exists');

      // Before SPA finishes leaving old chat, consumePendingNewChatHandoff waits instead of pasting into old chat
      now += 300;
      const waitNav = engine.scanOnce();
      assert.strictEqual(waitNav.action, 'wait');
      assert.strictEqual(waitNav.reason, 'handoff_awaiting_new_chat_nav');

      // SPA transitions to fresh /u/2/app (same account!) and mounts empty composer + Send
      win.location.href = `${ORIGIN}/u/2/app`;
      oldTurn.remove();
      const freshInput = doc.createElement('div', {
        className: 'ql-editor',
        attrs: { contenteditable: 'true', role: 'textbox', 'aria-label': 'Enter a prompt' }
      });
      const freshSend = doc.createElement('button', { className: 'send-button', attrs: { 'aria-label': 'Send message' } });
      doc.body.appendChild(freshInput);
      doc.body.appendChild(freshSend);

      now += 500;
      const sentRes = engine.scanOnce();
      assert.strictEqual(sentRes.action, 'handoff_new_chat_sent');
      assert.strictEqual(freshSend.clickCount, 1);
      assert.ok(freshInput.textContent.includes('1. 完整交接单内容') && freshInput.textContent.includes('=== HANDOFF END ==='));
    }

    // 7C. Handoff strict START+END wait, Quill multiline <p> fill, @MCP append & post-send retry
    {
      const { doc, win } = createEnv(`${ORIGIN}/u/1/app/strict-handoff`);
      let navigatedTo = null;
      win.location.assign = (u) => { navigatedTo = u; };
      const q0 = doc.createElement('user-query', { text: '开始重构' });
      const t0 = doc.createElement('model-response', { text: '好的' });
      const inputEl = doc.createElement('div', {
        className: 'ql-editor',
        attrs: { contenteditable: 'true', role: 'textbox', 'aria-label': 'Enter a prompt' }
      });
      const sendBtn = doc.createElement('button', { className: 'send-button', attrs: { 'aria-label': 'Send message' } });
      doc.body.appendChild(q0);
      doc.body.appendChild(t0);
      doc.body.appendChild(inputEl);
      doc.body.appendChild(sendBtn);

      let now = 600000;
      const engine = new GmahEngine({ doc, win, now: () => now, settings: { enabled: true, idleSettleMs: 1000 } });
      engine.triggerManualHandoff({ manual: true });
      now += 400;
      assert.strictEqual(engine.scanOnce().action, 'handoff_summary_sent');

      // Gemini prints ONLY an intro header without === HANDOFF START === / === HANDOFF END === -> MUST WAIT, never copy header only!
      const replyTurn = doc.createElement('model-response', { text: '好的，以下是本次对话的交接总结：' });
      doc.body.appendChild(replyTurn);
      engine.lastMutationAt = now;
      now += 3000;
      const rWaitIntro = engine.scanOnce();
      assert.strictEqual(rWaitIntro.action, 'wait');
      assert.strictEqual(rWaitIntro.reason, 'handoff_reply_incomplete');
      assert.strictEqual(navigatedTo, null);

      // Once both START and END arrive -> extracts complete block & navigates!
      replyTurn.textContent = '好的：\n=== HANDOFF START ===\n1. 核心目标：验证完整复制\n2. 改动物件：src/handoff-flow.js\n=== HANDOFF END ===';
      engine.lastMutationAt = now;
      now += 2000;
      const rDone = engine.scanOnce();
      assert.strictEqual(rDone.action, 'handoff_navigating');
      assert.ok(rDone.summaryText.includes('2. 改动物件：src/handoff-flow.js'));

      // Quill multiline <p> splitting in defaultFillPromptInput & mainWorldFillPromptByToken (with appendAfterMention)
      const ql = doc.createElement('div', { className: 'ql-editor', attrs: { contenteditable: 'true' } });
      doc.body.appendChild(ql);
      const multi = '第一行引导\n\n=== HANDOFF START ===\n1. 目标\n2. 状态\n=== HANDOFF END ===';
      assert.strictEqual(Q.defaultFillPromptInput(ql, multi, doc, win), true);
      assert.ok(ql.querySelectorAll('p').length >= 5, 'Quill editor must receive separate <p> paragraphs per line');

      // Append after @MCP mention chip in MAIN world preserves chip and verifies complete text
      ql.textContent = '';
      const chip = doc.createElement('span', { className: 'mention-chip', text: '@Desktop Commander' });
      ql.appendChild(chip);
      ql.setAttribute('data-gmah-fill-target', 'tok-mention-append');
      const prevDoc = global.document;
      const prevWin = global.window;
      global.document = doc;
      global.window = win;
      try {
        const mwRes = mainWorldFillPromptByToken('tok-mention-append', multi, false, {
          handoff: true,
          manual: true,
          appendAfterMention: true
        });
        assert.strictEqual(mwRes.filled, true);
        assert.ok(ql.querySelector('.mention-chip'), 'MAIN-world appendAfterMention must preserve @MCP mention chip');
        assert.ok(ql.textContent.includes('=== HANDOFF END ==='));
      } finally {
        global.document = prevDoc;
        global.window = prevWin;
      }
    }

    // 7D. Global default model protection: in-chat model / thinking level changes ONLY affect current chat
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/chat-one`);
      const engine = new GmahEngine({
        doc,
        win,
        settings: {
          enabled: true,
          modelLockEnabled: true,
          preferredModel: '4 Neon',
          preferredThinkingLevel: 'XHigh'
        }
      });

      assert.strictEqual(engine.recordUserSelectedModel('4 Carbon'), true);
      assert.strictEqual(engine.settings.preferredModel, '4 Carbon', 'Current chat must switch to 4 Carbon');
      assert.strictEqual(engine.globalSettings.preferredModel, '4 Neon', 'Global default model MUST remain 4 Neon');

      assert.strictEqual(engine.recordUserSelectedThinkingLevel('Medium'), true);
      assert.strictEqual(engine.settings.preferredThinkingLevel, 'Medium', 'Current chat thinking level must switch to Medium');
      assert.strictEqual(engine.globalSettings.preferredThinkingLevel, 'XHigh', 'Global default thinking level MUST remain XHigh');

      // Opening a brand-new conversation inherits global default ('4 Neon' / 'XHigh'), NOT the per-chat override!
      win.location.href = `${ORIGIN}/app/chat-two`;
      engine.onConversationChange(`${ORIGIN}/app/chat-two`);
      assert.strictEqual(engine.settings.preferredModel, '4 Neon');
      assert.strictEqual(engine.settings.preferredThinkingLevel, 'XHigh');
    }

    // 7E. mainWorldClickByToken allows opacity:0 Allow card in unfocused window & popup skips permissions.request when debugger already granted
    {
      const { mainWorldClickByToken } = require('../background.js');
      const { doc, win } = createEnv(`${ORIGIN}/app/unfocused-allow`, { hidden: false, hasFocus: false });
      const card = doc.createElement('div', { style: { opacity: '0' } });
      const allowBtn = doc.createElement('button', { text: 'Always Allow' });
      allowBtn.setAttribute('data-gmah-click-target', 'tok-unfocused-allow');
      card.appendChild(allowBtn);
      doc.body.appendChild(card);

      const prevDoc = global.document;
      const prevWin = global.window;
      global.document = doc;
      global.window = win;
      try {
        const resUnfocused = mainWorldClickByToken('tok-unfocused-allow', 1, 'allow', null);
        assert.strictEqual(resUnfocused.clicked, true, 'Unfocused window (hidden=false, hasFocus=false) must NOT reject opacity:0 allow button');
        assert.strictEqual(allowBtn.clickCount, 1);

        // When window IS focused and visible, opacity:0 animating-out card is still safely rejected
        doc.hasFocus = () => true;
        allowBtn.setAttribute('data-gmah-click-target', 'tok-focused-fading');
        const resFocused = mainWorldClickByToken('tok-focused-fading', 1, 'allow', null);
        assert.strictEqual(resFocused.clicked, false);
        assert.strictEqual(resFocused.reason, 'approval_dismissed');
      } finally {
        global.document = prevDoc;
        global.window = prevWin;
      }

      // Popup with permissions.contains => true skips permissions.request completely (real Chrome manifest permission)
      const popEnv = createEnv();
      const cdpToggle = popEnv.doc.createElement('input', { id: 'cdpKeepaliveEnabled' });
      const bgToggle = popEnv.doc.createElement('input', { id: 'backgroundMode' });
      const toastEl = popEnv.doc.createElement('div', { id: 'toast' });
      popEnv.doc.body.appendChild(cdpToggle);
      popEnv.doc.body.appendChild(bgToggle);
      popEnv.doc.body.appendChild(toastEl);

      let requestCalled = false;
      const syncMsgs = [];
      const ctrl = createPopupController(popEnv.doc, {
        runtime: { lastError: null, sendMessage: (m, cb) => { syncMsgs.push(m); if (cb) cb({ ok: true, state: 'active' }); } },
        permissions: {
          contains: (_p, cb) => cb(true),
          request: () => { requestCalled = true; }
        },
        storage: {
          local: {
            get: (_k, cb) => cb({ [D.STORAGE_KEY]: D.mergeSettings({ cdpKeepaliveEnabled: false }), [D.STATS_KEY]: D.createEmptyStats() }),
            set: (_p, cb) => { if (cb) cb(); }
          }
        },
        tabs: { query: (_q, cb) => cb([]) }
      });
      ctrl.init();
      cdpToggle.checked = true;
      cdpToggle.dispatchEvent('change');
      assert.strictEqual(requestCalled, false, 'Must NOT call permissions.request when debugger permission is already granted via manifest');
      assert.ok(syncMsgs.some((m) => m.type === 'GMAH_CDP_SYNC' && m.enabled === true && m.syncAll === true));
    }

    // 7F. Anti-double-insert ("继续继续"), Stop-button CDP guard, SVG-arrow [↳ Yes] bar, pre-send draft guard & handoff stop release
    {
      // 1) defaultFillPromptInput must NEVER dispatch synthetic ClipboardEvent('paste') (prevents Quill async double-insert "继续继续")
      const { doc, win } = createEnv(`${ORIGIN}/app/no-double-insert`);
      let pasteDispatched = 0;
      win.ClipboardEvent = function FakePasteEvent(type, init) {
        pasteDispatched += 1;
        return Object.assign({ type }, init || {});
      };
      win.DataTransfer = function FakeDT() { this.setData = () => {}; };
      const ql = doc.createElement('div', { className: 'ql-editor', attrs: { contenteditable: 'true' } });
      doc.body.appendChild(ql);
      assert.strictEqual(Q.defaultFillPromptInput(ql, '继续', doc, win), true);
      assert.strictEqual(pasteDispatched, 0, 'Must NOT dispatch synthetic paste event that causes Quill double-insert');
      assert.strictEqual(ql.textContent.trim(), '继续');

      // 2) mainWorldLocateClickTargetByToken blocks Send if button morphed into Stop OR composer already empty, and preserves token on occlusion
      const prevDoc = global.document;
      const prevWin = global.window;
      global.document = doc;
      global.window = win;
      try {
        const stopBtn = doc.createElement('button', {
          className: 'send-button',
          attrs: { 'data-gmah-click-target': 'tok-morphed-stop' }
        });
        stopBtn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'stop' }, text: 'stop' }));
        doc.body.appendChild(stopBtn);
        const rStop = mainWorldLocateClickTargetByToken('tok-morphed-stop', 'send', null);
        assert.strictEqual(rStop.blocked, true);
        assert.strictEqual(rStop.reason, 'already_sending');

        // Empty composer blocks duplicate send even before Stop icon mounts
        ql.textContent = '';
        const sendBtn = doc.createElement('button', {
          className: 'send-button',
          attrs: { 'aria-label': 'Send', 'data-gmah-click-target': 'tok-empty-comp' }
        });
        doc.body.appendChild(sendBtn);
        stopBtn.remove();
        const rEmpty = mainWorldLocateClickTargetByToken('tok-empty-comp', 'send', null);
        assert.strictEqual(rEmpty.blocked, true);
        assert.strictEqual(rEmpty.reason, 'already_sent');

        // Non-blocked target keeps token intact so DOM fallback still succeeds if CDP click fails
        ql.textContent = '继续';
        sendBtn.setAttribute('data-gmah-click-target', 'tok-keep-for-fallback');
        const rKeep = mainWorldLocateClickTargetByToken('tok-keep-for-fallback', 'send', null);
        assert.strictEqual(rKeep.found, true);
        assert.strictEqual(rKeep.hasCoords, true);
        assert.strictEqual(sendBtn.getAttribute('data-gmah-click-target'), 'tok-keep-for-fallback');
      } finally {
        global.document = prevDoc;
        global.window = prevWin;
      }

      // 3) Single [svg-arrow + "Yes"] pill placed in its own wrapper below the bold question sentence inside latestTurn
      const svgEnv = createEnv(`${ORIGIN}/app/svg-arrow-yes`);
      const turn = svgEnv.doc.createElement('model-response', {
        text: '修改方案已确认。\n现在就把这 4 处底层 Bug 一次性修复并跑完所有回归测试？'
      });
      const pillWrap = svgEnv.doc.createElement('div', { className: 'followup-footer' });
      const yesPill = svgEnv.doc.createElement('button', { className: 'follow-up-chip' });
      yesPill.appendChild(svgEnv.doc.createElement('svg'));
      yesPill.appendChild(svgEnv.doc.createElement('span', { text: 'Yes' }));
      pillWrap.appendChild(yesPill);
      turn.appendChild(pillWrap);
      svgEnv.doc.body.appendChild(turn);

      assert.strictEqual(isSingleOptionContinuationBar(yesPill, 'Yes', turn), true, 'Must recognize SVG-arrow single Yes button below question tail');
      const engSvg = new GmahEngine({
        doc: svgEnv.doc,
        win: svgEnv.win,
        now: () => 700000,
        settings: { enabled: true, autoContinue: true, autoClickFollowUpCards: false, humanPacingEnabled: false }
      });
      const rSvg = engSvg.scanOnce();
      assert.strictEqual(rSvg.action, 'clicked_continue');
      assert.strictEqual(yesPill.clickCount, 1);

      // 4) Pre-send draft guard + recordUserInteraction({ abortPendingAutoSend: true }) & handoff stop release
      const draftEnv = createEnv(`${ORIGIN}/app/draft-guard-send`);
      const dTurn = draftEnv.doc.createElement('model-response', { text: '请回复「继续」以执行下一步。' });
      const dInput = draftEnv.doc.createElement('div', {
        className: 'ql-editor',
        attrs: { contenteditable: 'true', role: 'textbox' }
      });
      const dSend = draftEnv.doc.createElement('button', { className: 'send-button', attrs: { 'aria-label': 'Send' } });
      draftEnv.doc.body.appendChild(dTurn);
      draftEnv.doc.body.appendChild(dInput);
      draftEnv.doc.body.appendChild(dSend);

      let nowD = 800000;
      const engDraft = new GmahEngine({
        doc: draftEnv.doc,
        win: draftEnv.win,
        now: () => nowD,
        settings: { enabled: true, autoContinue: true, autoTypeContinueWhenNoChip: true, missingChipContinueDelayMs: 1000, humanPacingEnabled: false }
      });
      engDraft.scanOnce();
      nowD += 1200;
      assert.strictEqual(engDraft.scanOnce().action, 'missing_chip_fill');
      // User starts typing their own message during sending settle window!
      dInput.textContent = '等等，我先改一下需求';
      nowD += 400;
      const rDraftSkip = engDraft.scanOnce();
      assert.strictEqual(rDraftSkip.reason, 'missing_chip_draft_present');
      assert.strictEqual(dSend.clickCount, 0, 'Must NEVER send user draft typed during settle window');

      // User typing event immediately clears pending auto-send state
      engDraft.missingChipContinue = { phase: 'waiting', fp: 'x' };
      engDraft.pendingPromptSendVerify = { promptText: '继续', attempts: 0 };
      engDraft.recordUserInteraction({ abortAutoModelSwitch: true, abortPendingAutoSend: true });
      assert.strictEqual(engDraft.missingChipContinue, null);
      assert.strictEqual(engDraft.pendingPromptSendVerify, null);

      // Handoff awaiting_summary immediately exits when userStoppedNotice is true (never stalls 3-10 min!)
      engDraft.handoffFlow = { phase: 'awaiting_summary', startedAt: nowD, phaseAt: nowD, lastActivityAt: nowD };
      const rStopRelease = engDraft.stepHandoffFlow(nowD + 500, [dTurn], [draftEnv.doc], [], { userStoppedNotice: true });
      assert.strictEqual(rStopRelease, null);
      assert.strictEqual(engDraft.handoffFlow, null);
    }

    // 7G. Anti-"@Desktop Commander@Desktop Commander" bug:
    //     1) Never types @MCP twice, never clicks Send before Quill settles & verifies full HANDOFF body
    //     2) MAIN-world / CDP Send hard-blocks if composer lacks === HANDOFF START ===
    {
      const { doc, win } = createEnv(`${ORIGIN}/app`);
      const inputEl = doc.createElement('div', {
        className: 'ql-editor',
        attrs: { contenteditable: 'true', role: 'textbox', 'aria-label': 'Enter a prompt' }
      });
      const sendBtn = doc.createElement('button', {
        className: 'send-button',
        attrs: { 'aria-label': 'Send message' }
      });
      doc.body.appendChild(inputEl);
      doc.body.appendChild(sendBtn);

      let nowH = 900000;
      const mwFills = [];
      const mwClicks = [];
      const engine = new GmahEngine({
        doc,
        win,
        now: () => nowH,
        settings: { enabled: true, modelLockEnabled: false },
        onMainWorldFillPrompt: (p) => mwFills.push(p),
        onMainWorldClick: (p) => mwClicks.push(p)
      });
      engine.setCdpState('active');
      engine.setPendingNewChatHandoff({
        summaryText: '1. 核心目标：完整验证交接单不会变成空 @Desktop Commander\n5. 下一步：继续开发',
        mcpName: 'Desktop Commander',
        createdAt: nowH,
        expiresAt: nowH + 120000
      });

      // Tick 1: types @Desktop Commander ONCE (never calls MAIN-world fill on top of already-filled text!)
      const t1 = engine.scanOnce();
      assert.strictEqual(t1.action, 'handoff_mention_type');
      assert.strictEqual(inputEl.textContent, '@Desktop Commander');
      assert.strictEqual(mwFills.length, 0, 'Must NOT double-fill @MCP in MAIN world when isolated fill succeeded');

      // Tick 2 (+950ms, no dropdown): fills full body, then MUST wait 1 settle tick (NEVER same-tick CDP Send!)
      nowH += 950;
      const t2 = engine.scanOnce();
      assert.strictEqual(t2.action, 'wait');
      assert.strictEqual(t2.reason, 'handoff_fill_settle');
      assert.strictEqual(mwClicks.length, 0, 'Must NOT click Send on the exact same tick Quill DOM was mutated');
      assert.strictEqual(sendBtn.clickCount, 0);

      // Simulate Quill reverting the DOM back to bare "@Desktop Commander" -> MUST refuse to send & retry fill!
      inputEl.textContent = '@Desktop Commander';
      nowH += 500;
      const t3 = engine.scanOnce();
      assert.strictEqual(t3.action, 'wait');
      assert.strictEqual(t3.reason, 'handoff_fill_retry');
      assert.strictEqual(mwClicks.length, 0, 'Must NEVER send bare @Desktop Commander without full handoff body!');
      assert.ok(engine.pendingNewChatHandoff, 'Must preserve pendingNewChatHandoff when composer lacks full body');

      // Simulate MAIN-world fill succeeding cleanly -> next tick verifies full text & sends ONCE with mustContain guard!
      const fullExpected = H.formatHandoffContinuationMessage(
        '1. 核心目标：完整验证交接单不会变成空 @Desktop Commander\n5. 下一步：继续开发',
        'Desktop Commander',
        'zh-CN'
      );
      inputEl.textContent = fullExpected;
      nowH += 500;
      const t4 = engine.scanOnce();
      assert.strictEqual(t4.action, 'handoff_new_chat_sent');
      assert.strictEqual(mwClicks.length, 1);
      assert.strictEqual(mwClicks[0].guardOpts.mustContain, '=== HANDOFF START ===');

      // Hardware guard in background.js: mainWorldLocateClickTargetByToken & mainWorldClickByToken refuse Send if composer only has "@Desktop Commander"
      const { mainWorldClickByToken } = require('../background.js');
      const prevDoc = global.document;
      const prevWin = global.window;
      global.document = doc;
      global.window = win;
      try {
        inputEl.textContent = '@Desktop Commander';
        sendBtn.setAttribute('data-gmah-click-target', 'tok-bare-mcp-cdp');
        const cdpBlocked = mainWorldLocateClickTargetByToken('tok-bare-mcp-cdp', 'send', {
          handoff: true,
          mustContain: '=== HANDOFF START ==='
        });
        assert.strictEqual(cdpBlocked.blocked, true);
        assert.strictEqual(cdpBlocked.reason, 'handoff_text_incomplete');

        sendBtn.setAttribute('data-gmah-click-target', 'tok-bare-mcp-mw');
        const mwBlocked = mainWorldClickByToken('tok-bare-mcp-mw', 1, 'send', {
          handoff: true,
          mustContain: '=== HANDOFF START ==='
        });
        assert.strictEqual(mwBlocked.clicked, false);
        assert.strictEqual(mwBlocked.reason, 'handoff_text_incomplete');
      } finally {
        global.document = prevDoc;
        global.window = prevWin;
      }
    }

    // 7H. False "model_unavailable" fix:
    //     1) Focused "Auto" (.mat-mdc-option-active) + checked "4 Neon" (✓, even with aria-disabled="true") + locked "4 Carbon" (🔒)
    //        must NEVER trip model_unavailable!
    //     2) Transiently disabled "Neon" switcher pill waits gracefully instead of tripping model_unavailable
    //     3) Benign "Switched to 4 Neon" snackbar is not treated as an error banner
    {
      const { doc, win } = createEnv(`${ORIGIN}/app/neon-false-lock`);
      const switcherWrap = doc.createElement('bard-mode-switcher');
      const triggerBtn = doc.createElement('button', {
        className: 'input-area-switch',
        attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'menu', 'aria-expanded': 'true' },
        text: 'Neon'
      });
      switcherWrap.appendChild(triggerBtn);
      doc.body.appendChild(switcherWrap);

      const menu = doc.createElement('bard-mode-switcher-menu', { className: 'mat-mdc-menu-panel', attrs: { role: 'menu' } });
      // Auto has Angular Material focus ring class `mat-mdc-option-active` (NOT selected!)
      const optAuto = doc.createElement('button', {
        className: 'mat-mdc-menu-item mat-mdc-option-active',
        attrs: { role: 'menuitemradio', 'aria-checked': 'false' },
        text: 'Auto\nAdapts to your needs'
      });
      const optHydrogen = doc.createElement('button', {
        className: 'mat-mdc-menu-item',
        attrs: { role: 'menuitemradio', 'aria-checked': 'false' },
        text: 'Everyday help\n4 Hydrogen'
      });
      // 4 Neon is actively checked (✓) — even if Angular sets aria-disabled="true" on the active item
      const optNeon = doc.createElement('button', {
        className: 'mat-mdc-menu-item',
        attrs: { role: 'menuitemradio', 'aria-checked': 'true', 'aria-disabled': 'true' },
        text: 'Deeper analysis\n4 Neon'
      });
      optNeon.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'check' }, text: 'check' }));
      // 4 Carbon has a lock icon
      const optCarbon = doc.createElement('button', {
        className: 'mat-mdc-menu-item',
        attrs: { role: 'menuitemradio', 'aria-disabled': 'true' },
        text: 'Code & complex work\n4 Carbon'
      });
      optCarbon.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'lock' }, text: 'lock' }));
      const optThinkingSub = doc.createElement('button', {
        className: 'mat-mdc-menu-item',
        attrs: { role: 'menuitem', 'aria-haspopup': 'menu' },
        text: 'Thinking level'
      });

      menu.appendChild(optAuto);
      menu.appendChild(optHydrogen);
      menu.appendChild(optNeon);
      menu.appendChild(optCarbon);
      menu.appendChild(optThinkingSub);
      doc.body.appendChild(menu);

      let nowM = 950000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => nowM,
        settings: {
          enabled: true,
          modelLockEnabled: true,
          preferredModel: '4 Neon',
          preferredThinkingLevel: 'High',
          stopOnModelUnavailable: true
        }
      });

      // Must recognize 4 Neon is ALREADY selected and open Thinking level submenu — NEVER trip model_unavailable!
      const rOpenSub = engine.scanOnce();
      assert.strictEqual(engine.circuitBreaker.tripped, false, 'Active 4 Neon must NEVER trip model_unavailable');
      assert.strictEqual(rOpenSub.action, 'model_switch_thinking_open');
      assert.strictEqual(optThinkingSub.clickCount, 1);

      // Clean up menu and test transiently disabled switcher button showing "Neon"
      menu.remove();
      engine.modelGuard = null;
      engine.lastThinkingLevelVerifiedAt = 0;
      triggerBtn.disabled = true;
      const rBusy = engine.scanOnce();
      assert.strictEqual(engine.circuitBreaker.tripped, false, 'Transiently disabled Neon switcher must wait instead of tripping breaker');
      assert.strictEqual(rBusy.action, 'wait');
      assert.strictEqual(rBusy.reason, 'model_switcher_busy');

      // Benign confirmation snackbar "Switched to 4 Neon" must NOT be flagged as switch error
      const okSnack = doc.createElement('mat-snack-bar-container', { text: 'Switched to 4 Neon' });
      doc.body.appendChild(okSnack);
      assert.strictEqual(engine.detectModelSwitchErrorBanner([doc], '4 Neon'), null);
      okSnack.textContent = 'Limit reached for 4 Neon';
      assert.ok(engine.detectModelSwitchErrorBanner([doc], '4 Neon'), 'Real limit-reached error banner must still be detected');
    }
  });
}

module.exports = { runTests };
