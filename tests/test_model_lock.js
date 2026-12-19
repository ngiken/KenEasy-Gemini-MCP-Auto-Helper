'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const GEMINI_ORIGIN = 'https://' + 'gemini.google.com';
const D = require('../defaults.js');
const {
  GmahEngine,
  findModelSwitcherButton,
  findOpenModelMenu,
  cleanModelTriggerText,
  extractModelLabelFromTrigger,
  hasDropdownArrowIcon,
  isDisallowedModelTrigger,
  hasHiddenModelSwitcherInDom,
  isViewportNarrow,
  extractUserSelectedModelFromEvent,
  extractVerifiedModelMenuOptionsFromEvent
} = require('../content.js');
const { createBackgroundController, mainWorldClickByToken } = require('../background.js');
const { createHud } = require('../hud.js');
const { createPopupController } = require('../popup.js');

// ---------------------------------------------------------------------------
// Lightweight Mock DOM supporting descendant selectors, Shadow DOM, visualViewport
// ---------------------------------------------------------------------------

function matchSingleSelector(el, sel) {
  const s = sel.trim();
  if (!s || el.nodeType !== 1) return false;
  if (s === '*') return true;
  let rem = s;
  const tagMatch = rem.match(/^([a-zA-Z0-9_-]+)/);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
    rem = rem.slice(tagMatch[0].length);
  }
  while (rem.length > 0) {
    if (rem[0] === '#') {
      const m = rem.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m || el.id !== m[1]) return false;
      rem = rem.slice(m[0].length);
    } else if (rem[0] === '.') {
      const m = rem.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m) return false;
      const classes = String(el.className || '').split(/\s+/).filter(Boolean);
      if (!classes.includes(m[1])) return false;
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
        if (ci ? !actual.toLowerCase().includes(expected.toLowerCase()) : !actual.includes(expected)) {
          return false;
        }
      }
      rem = rem.slice(m[0].length);
    } else {
      return false;
    }
  }
  return true;
}

function splitDescendantSegments(part) {
  const segments = [];
  let cur = '';
  let inBracket = false;
  let inQuote = false;
  for (let i = 0; i < part.length; i++) {
    const ch = part[i];
    if (ch === '"') inQuote = !inQuote;
    else if (!inQuote && ch === '[') inBracket = true;
    else if (!inQuote && ch === ']') inBracket = false;
    if (!inBracket && !inQuote && /\s/.test(ch)) {
      if (cur) {
        segments.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) segments.push(cur);
  return segments;
}

function matchCompoundSelector(el, part) {
  const segments = splitDescendantSegments(part.trim());
  if (segments.length === 0) return false;
  if (!matchSingleSelector(el, segments[segments.length - 1])) return false;
  let cur = el.parentNode;
  for (let i = segments.length - 2; i >= 0; i--) {
    let found = false;
    while (cur && cur.nodeType === 1) {
      if (matchSingleSelector(cur, segments[i])) {
        found = true;
        cur = cur.parentNode;
        break;
      }
      cur = cur.parentNode;
    }
    if (!found) return false;
  }
  return true;
}

function matchesSelectorList(el, selectorList) {
  return String(selectorList || '').split(',').some((part) => matchCompoundSelector(el, part));
}

class MockNode {
  constructor(tagName, ownerDocument, options) {
    const opts = options || {};
    this.nodeType = opts.nodeType || 1;
    this.tagName = (tagName || 'DIV').toUpperCase();
    this.ownerDocument = ownerDocument;
    this.attrs = new Map();
    this.children = [];
    this.parentNode = null;
    this.shadowRoot = null;
    this.host = opts.host || null;
    this.style = Object.assign(
      { display: '', visibility: '', opacity: '', pointerEvents: '', width: '', height: '', transform: '' },
      opts.style || {}
    );
    this.disabled = Boolean(opts.disabled);
    this.hidden = Boolean(opts.hidden);
    this.checked = Boolean(opts.checked);
    this.value = opts.value !== undefined ? String(opts.value) : '';
    this.rect = opts.rect || { left: 100, top: 200, width: 120, height: 36 };
    this._ownText = opts.text || '';
    this._listeners = new Map();
    this.clickCount = 0;
    this.scrollIntoViewCount = 0;
    this.dispatchedEvents = [];

    if (opts.id) this.id = opts.id;
    if (opts.className) this.className = opts.className;
    if (opts.attrs) {
      for (const [k, v] of Object.entries(opts.attrs)) this.setAttribute(k, v);
    }
  }

  get id() { return this.attrs.get('id') || ''; }
  set id(val) { this.attrs.set('id', String(val)); }

  get className() { return this.attrs.get('class') || ''; }
  set className(val) { this.attrs.set('class', String(val)); }

  get classList() {
    const self = this;
    return {
      add(cls) {
        const parts = String(self.className || '').split(/\s+/).filter(Boolean);
        if (!parts.includes(cls)) parts.push(cls);
        self.className = parts.join(' ');
      },
      remove(cls) {
        const parts = String(self.className || '').split(/\s+/).filter((c) => c && c !== cls);
        self.className = parts.join(' ');
      },
      contains(cls) {
        return String(self.className || '').split(/\s+/).includes(cls);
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
  set textContent(val) {
    this.children = [];
    this._ownText = String(val);
  }

  get innerText() { return this.textContent; }
  set innerText(val) { this.textContent = val; }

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

  attachShadow() {
    const sr = new MockNode('#shadow-root', this.ownerDocument, { nodeType: 11, host: this });
    this.shadowRoot = sr;
    return sr;
  }

  getBoundingClientRect() { return Object.assign({}, this.rect); }

  scrollIntoView() {
    this.scrollIntoViewCount += 1;
  }

  querySelectorAll(sel) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (matchesSelectorList(child, sel)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }

  removeEventListener(type, fn) {
    const list = this._listeners.get(type) || [];
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(ev) {
    const event = ev || { type: '' };
    this.dispatchedEvents.push(event);
    const list = this._listeners.get(event.type) || [];
    for (const fn of list.slice()) fn(event);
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
  const options = opts || {};
  const doc = {
    hidden: Boolean(options.hidden),
    visibilityState: options.hidden ? 'hidden' : 'visible',
    hasFocus: () => (typeof options.hasFocus === 'boolean' ? options.hasFocus : !options.hidden),
    _listeners: new Map(),
    createElement(tag, nodeOpts) {
      return new MockNode(tag, doc, nodeOpts);
    },
    getElementById(id) {
      return doc.body.querySelector(`#${id}`);
    },
    querySelectorAll(sel) {
      return doc.body.querySelectorAll(sel);
    },
    querySelector(sel) {
      return doc.body.querySelector(sel);
    },
    addEventListener(type, fn) {
      if (!doc._listeners.has(type)) doc._listeners.set(type, []);
      doc._listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = doc._listeners.get(type) || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const list = doc._listeners.get(ev.type) || [];
      for (const fn of list.slice()) fn(ev);
      return true;
    }
  };
  doc.documentElement = new MockNode('html', doc);
  doc.body = new MockNode('body', doc);
  doc.documentElement.appendChild(doc.body);

  class FakeEvent {
    constructor(type, init) {
      Object.assign(this, init || {}, { type });
    }
  }

  const vvListeners = new Map();
  const winListeners = new Map();
  const win = {
    location: { href: url || `${GEMINI_ORIGIN}/app/model-test` },
    innerWidth: typeof options.innerWidth === 'number' ? options.innerWidth : 1280,
    innerHeight: typeof options.innerHeight === 'number' ? options.innerHeight : 800,
    visualViewport: {
      width: typeof options.vvWidth === 'number' ? options.vvWidth : (typeof options.innerWidth === 'number' ? options.innerWidth : 1280),
      height: typeof options.vvHeight === 'number' ? options.vvHeight : (typeof options.innerHeight === 'number' ? options.innerHeight : 800),
      addEventListener(type, fn) {
        if (!vvListeners.has(type)) vvListeners.set(type, []);
        vvListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = vvListeners.get(type) || [];
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatchResize() {
        for (const fn of (vvListeners.get('resize') || []).slice()) fn();
      }
    },
    Event: FakeEvent,
    InputEvent: FakeEvent,
    MouseEvent: FakeEvent,
    PointerEvent: FakeEvent,
    KeyboardEvent: FakeEvent,
    getComputedStyle(node) {
      return Object.assign(
        { display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto', width: '120px', height: '36px', transform: 'none' },
        node.style || {}
      );
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const list = winListeners.get(ev.type) || [];
      for (const fn of list.slice()) fn(ev);
      return true;
    }
  };

  return { doc, win };
}

/**
 * Helper to mount a realistic Gemini model switcher (header, composer, shadow, or narrow mobile bottom-sheet).
 */
function mountGeminiModelSwitcher(doc, config) {
  const cfg = Object.assign(
    {
      layout: 'composer', // 'composer' | 'header' | 'shadow' | 'mobile_icon'
      initialModel: 'Fast',
      models: [
        { title: 'Fast', desc: 'Answers quickly', disabled: false },
        { title: 'Thinking', desc: 'Solves complex problems with 3 Pro', disabled: false },
        { title: 'Pro', desc: 'Advanced math and code', disabled: false }
      ],
      refuseSwitch: false,
      emitErrorBanner: '',
      includeUpsell: true,
      triggerDisabled: false
    },
    config || {}
  );

  let activeModel = cfg.initialModel;
  let menuContainer = null;

  let hostContainer = doc.body;
  if (cfg.layout === 'header') {
    const header = doc.createElement('header', { className: 'top-bar-actions' });
    doc.body.appendChild(header);
    hostContainer = header;
  } else if (cfg.layout === 'shadow') {
    const host = doc.createElement('bard-mode-switcher');
    doc.body.appendChild(host);
    hostContainer = host.attachShadow();
  } else {
    const inputArea = doc.createElement('input-area-v2', { className: 'input-area-container' });
    doc.body.appendChild(inputArea);
    hostContainer = inputArea;
  }

  const switcherWrap = cfg.layout === 'shadow' ? hostContainer : doc.createElement('bard-mode-switcher');
  if (cfg.layout !== 'shadow') hostContainer.appendChild(switcherWrap);

  const triggerBtn = doc.createElement('button', {
    className: cfg.layout === 'header' ? 'gds-mode-switch-button' : 'input-area-switch',
    disabled: cfg.triggerDisabled,
    attrs: {
      'data-test-id': 'bard-mode-menu-button',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      'aria-label': cfg.layout === 'mobile_icon' ? '切换模型' : `Switch model, currently ${activeModel}`
    },
    text: cfg.layout === 'mobile_icon' ? '' : activeModel
  });
  switcherWrap.appendChild(triggerBtn);

  function closeMenu() {
    if (menuContainer && menuContainer.parentNode) {
      menuContainer.remove();
    }
    menuContainer = null;
    triggerBtn.setAttribute('aria-expanded', 'false');
  }

  function openMenu() {
    closeMenu();
    triggerBtn.setAttribute('aria-expanded', 'true');
    const isBottomSheet = cfg.layout === 'mobile_icon';
    const overlay = doc.createElement(
      isBottomSheet ? 'mat-bottom-sheet-container' : 'div',
      {
        className: isBottomSheet ? 'mat-bottom-sheet-container' : 'cdk-overlay-pane mat-mdc-menu-panel',
        attrs: { role: isBottomSheet ? 'dialog' : 'menu' }
      }
    );
    const list = doc.createElement('div', { className: 'bard-mode-list' });
    overlay.appendChild(list);

    for (const m of cfg.models) {
      const isSelected = m.title.toLowerCase() === activeModel.toLowerCase();
      const itemBtn = doc.createElement('button', {
        className: 'mat-mdc-menu-item bard-mode-list-button' + (m.disabled ? ' mat-mdc-menu-item-disabled' : ''),
        disabled: Boolean(m.disabled),
        attrs: {
          role: 'menuitemradio',
          'aria-checked': isSelected ? 'true' : 'false',
          'aria-disabled': m.disabled ? 'true' : 'false'
        }
      });
      const titleSpan = doc.createElement('span', { className: 'mode-title', text: m.title });
      const descSpan = doc.createElement('span', { className: 'mode-desc', text: m.desc || '' });
      itemBtn.appendChild(titleSpan);
      if (m.desc) itemBtn.appendChild(descSpan);
      if (m.lockIcon) {
        const icon = doc.createElement('mat-icon', { attrs: { fonticon: 'lock' }, text: 'lock' });
        itemBtn.appendChild(icon);
      }

      itemBtn.addEventListener('click', () => {
        if (m.disabled) return;
        if (cfg.emitErrorBanner) {
          const alert = doc.createElement('div', {
            className: 'rate-limit-banner',
            attrs: { role: 'alert' },
            text: cfg.emitErrorBanner
          });
          doc.body.appendChild(alert);
          closeMenu();
          return;
        }
        if (!cfg.refuseSwitch) {
          activeModel = m.title;
          if (cfg.layout !== 'mobile_icon') {
            triggerBtn.textContent = activeModel;
            triggerBtn.setAttribute('aria-label', `Switch model, currently ${activeModel}`);
          }
        }
        closeMenu();
      });

      list.appendChild(itemBtn);
    }

    if (cfg.includeUpsell) {
      const upsell = doc.createElement('button', {
        className: 'mat-mdc-menu-item',
        attrs: { role: 'menuitem' },
        text: 'Upgrade to Google AI Pro'
      });
      list.appendChild(upsell);
    }

    overlay.addEventListener('keydown', (e) => {
      if (e && e.key === 'Escape') closeMenu();
    });
    doc.body.appendChild(overlay);
    menuContainer = overlay;
  }

  triggerBtn.addEventListener('click', () => {
    if (triggerBtn.disabled) return;
    if (menuContainer) closeMenu();
    else openMenu();
  });

  return {
    triggerBtn,
    getActiveModel: () => activeModel,
    setActiveModel: (next) => {
      activeModel = next;
      if (cfg.layout !== 'mobile_icon') {
        triggerBtn.textContent = next;
        triggerBtn.setAttribute('aria-label', `Switch model, currently ${next}`);
      }
    },
    isMenuOpen: () => Boolean(menuContainer && menuContainer.isConnected),
    getMenuContainer: () => menuContainer,
    closeMenu
  };
}

function runTests(test) {
  test('model lock defaults: mergeSettings clamps retries, sanitizes names, and rejects prototype keys', () => {
    const def = D.mergeSettings(null);
    assert.strictEqual(def.modelLockEnabled, true);
    assert.strictEqual(def.preferredModel, '');
    assert.strictEqual(def.maxModelSwitchRetries, 3);
    assert.strictEqual(def.stopOnModelUnavailable, true);

    const custom = D.mergeSettings({
      modelLockEnabled: true,
      preferredModel: '  2.5\u200B Pro\n ',
      maxModelSwitchRetries: 99,
      stopOnModelUnavailable: false
    });
    assert.strictEqual(custom.modelLockEnabled, true);
    assert.strictEqual(custom.preferredModel, '2.5 Pro');
    assert.strictEqual(custom.maxModelSwitchRetries, 10);
    assert.strictEqual(custom.stopOnModelUnavailable, false);

    assert.strictEqual(D.mergeSettings({ maxModelSwitchRetries: 0 }).maxModelSwitchRetries, 1);
    assert.strictEqual(D.mergeSettings({ preferredModel: '__proto__' }).preferredModel, '');
    assert.strictEqual(D.mergeSettings({ preferredModel: 'x'.repeat(200) }).preferredModel.length, 80);
  });

  test('model name matcher: handles cross-language aliases, Gemini prefix, and blocks tier/upsell collisions', () => {
    // Exact & brand prefix
    assert.strictEqual(D.scoreModelMatch('Pro', 'Pro Advanced math', 'Pro'), 100);
    assert.strictEqual(D.scoreModelMatch('Gemini 2.5 Pro', 'Gemini 2.5 Pro', '2.5 Pro'), 95);
    assert.strictEqual(D.scoreModelMatch('2.5 Pro', '2.5 Pro', 'Gemini 2.5 Pro'), 95);

    // Cross-language canonical aliases
    assert.ok(D.isModelNameMatch('快速', 'Fast'));
    assert.ok(D.isModelNameMatch('高速', 'Fast'));
    assert.ok(D.isModelNameMatch('思考', 'Thinking'));
    assert.ok(D.isModelNameMatch('思考モード', 'Thinking'));
    assert.ok(D.isModelNameMatch('深度思考', 'Thinking'));

    // CRITICAL: target "Pro" MUST NOT match "Thinking with 3 Pro" or "Fast" or upsell!
    assert.strictEqual(D.scoreModelMatch('Thinking with 3 Pro', 'Thinking with 3 Pro', 'Pro'), 0);
    assert.strictEqual(D.scoreModelMatch('Fast', 'Fast answers', 'Pro'), 0);
    assert.strictEqual(D.scoreModelMatch('Upgrade to Google AI Pro', 'Upgrade to Google AI Pro', 'Pro'), 0);
    assert.strictEqual(D.scoreModelMatch('升级至 Pro', '升级至 Google AI Pro', 'Pro'), 0);

    // Clean narrow-screen trigger aria-label patterns
    assert.strictEqual(cleanModelTriggerText('Switch model, currently 2.5 Pro'), '2.5 Pro');
    assert.strictEqual(cleanModelTriggerText('切换模型 (Pro)'), 'Pro');
    assert.strictEqual(cleanModelTriggerText('当前模型：思考'), '思考');
  });

  test('model lock auto-switch: switches Fast -> Pro before clicking Continue and skips while streaming', () => {
    const { doc, win } = createEnv();
    const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });

    const turn = doc.createElement('model-response', { text: 'Step 1 finished.' });
    doc.body.appendChild(turn);
    const contBtn = doc.createElement('button', { text: '继续' });
    doc.body.appendChild(contBtn);

    let now = 10000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        enabled: true,
        autoContinue: true,
        modelLockEnabled: true,
        preferredModel: 'Pro',
        humanPacingEnabled: false
      }
    });

    // While Gemini is actively generating (Stop button present), Model Guard must NOT interrupt!
    const stopBtn = doc.createElement('button', { attrs: { 'aria-label': 'Stop generating' } });
    doc.body.appendChild(stopBtn);
    const rGen = engine.scanOnce();
    assert.strictEqual(rGen.action, 'wait');
    assert.strictEqual(rGen.reason, 'generating');
    assert.strictEqual(ui.getActiveModel(), 'Fast');
    assert.strictEqual(contBtn.clickCount, 0);
    stopBtn.remove();

    // Now idle: Model Guard detects Fast != Pro, blocks Continue, and opens model menu
    now += 3000;
    const rOpen = engine.scanOnce();
    assert.strictEqual(rOpen.action, 'model_switch_open');
    assert.strictEqual(ui.isMenuOpen(), true);
    assert.strictEqual(contBtn.clickCount, 0, 'Auto-Continue must NOT fire while model is mismatched');

    // Step 2: selects Pro (ignoring Thinking with 3 Pro and Upgrade to Google AI Pro)
    now += 400;
    const rSelect = engine.scanOnce();
    assert.strictEqual(rSelect.action, 'model_switch_select');
    assert.strictEqual(rSelect.model, 'Pro');
    assert.strictEqual(ui.getActiveModel(), 'Pro');

    // Step 3: verifies switch succeeded
    now += 600;
    const rVerify = engine.scanOnce();
    assert.strictEqual(rVerify.action, 'model_switched');
    assert.strictEqual(engine.detectedModel, 'Pro');
    assert.strictEqual(engine.modelMismatchActive, false);

    // Step 4: now that model is Pro, Auto-Continue runs cleanly!
    now += 2500;
    const rCont = engine.scanOnce();
    assert.strictEqual(rCont.action, 'clicked_continue');
    assert.strictEqual(contBtn.clickCount, 1);
  });

  test('responsive layouts: works in desktop <header>, nested Shadow DOM, and narrow mobile icon + bottom sheet', () => {
    // 1. Desktop <header> switcher (wide 1920x1080)
    {
      const { doc, win } = createEnv(null, { innerWidth: 1920, innerHeight: 1080 });
      const ui = mountGeminiModelSwitcher(doc, { layout: 'header', initialModel: 'Fast' });
      let now = 5000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { modelLockEnabled: true, preferredModel: 'Thinking' }
      });
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      now += 400;
      assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
      now += 600;
      assert.strictEqual(engine.scanOnce().action, 'model_switched');
      assert.strictEqual(ui.getActiveModel(), 'Thinking');
    }

    // 2. Shadow DOM switcher (split-screen 768x700)
    {
      const { doc, win } = createEnv(null, { innerWidth: 768, innerHeight: 700 });
      const ui = mountGeminiModelSwitcher(doc, { layout: 'shadow', initialModel: 'Fast' });
      let now = 5000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { modelLockEnabled: true, preferredModel: 'Pro' }
      });
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      now += 400;
      const selRes = engine.scanOnce();
      assert.strictEqual(selRes.action, 'model_switch_select');
      assert.strictEqual(selRes.element.scrollIntoViewCount, 1, 'Scrolls option into view for compact viewports');
      now += 600;
      assert.strictEqual(engine.scanOnce().action, 'model_switched');
      assert.strictEqual(ui.getActiveModel(), 'Pro');
    }

    // 3. Narrow mobile viewport (375x667) with icon-only trigger & mat-bottom-sheet-container
    {
      const { doc, win } = createEnv(null, { innerWidth: 375, innerHeight: 667 });
      const ui = mountGeminiModelSwitcher(doc, { layout: 'mobile_icon', initialModel: 'Pro' });
      let now = 5000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { modelLockEnabled: true, preferredModel: 'Pro' }
      });

      // Trigger is icon-only -> opens bottom sheet to inspect aria-checked="true" -> sees Pro is already selected -> closes cleanly!
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      assert.strictEqual(ui.isMenuOpen(), true);
      now += 400;
      const rVer = engine.scanOnce();
      assert.strictEqual(rVer.action, 'model_verified');
      assert.strictEqual(engine.detectedModel, 'Pro');
      assert.strictEqual(ui.isMenuOpen(), false, 'Bottom sheet must be dismissed cleanly after verification');

      // Subsequent tick within 15s caches verification without reopening bottom sheet
      now += 1000;
      const rCached = engine.scanOnce();
      assert.strictEqual(rCached.action, 'noop');
      assert.strictEqual(ui.isMenuOpen(), false);
    }
  });

  test('minimized & background tab: relaxes 0x0 layout, prevents double-toggle, and escalates throttled clicks to MAIN world', () => {
    // 1. When isolated-world click is throttled (no-op), engine escalates to MAIN-world click which opens & selects cleanly
    const { doc, win } = createEnv(null, { hidden: true, innerWidth: 0, innerHeight: 0 });
    const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });
    ui.triggerBtn.rect = { left: 0, top: 0, width: 0, height: 0 };

    const mainWorldCalls = [];
    let now = 10000;
    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;
    try {
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        // Simulate isolated-world click being throttled/dropped by Chromium in minimized tab
        clickFn: () => {},
        settings: { modelLockEnabled: true, preferredModel: 'Pro', backgroundMode: true },
        onMainWorldClick: (p) => {
          mainWorldCalls.push(p);
          const res = mainWorldClickByToken(p.token, p.attempt, p.kind);
          assert.strictEqual(res.clicked, true, `MAIN-world click for ${p.kind} must succeed`);
        }
      });

      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      assert.ok(mainWorldCalls.some((c) => c.kind === 'model_trigger'));
      assert.strictEqual(ui.isMenuOpen(), true);

      // Calling mainWorldClickByToken again on an already-expanded model_trigger MUST NOT double-toggle it closed!
      ui.triggerBtn.setAttribute('data-gmah-click-target', 'dup_guard_token');
      const dupRes = mainWorldClickByToken('dup_guard_token', 1, 'model_trigger');
      assert.strictEqual(dupRes.clicked, false);
      assert.strictEqual(dupRes.reason, 'already_expanded');
      assert.strictEqual(ui.isMenuOpen(), true, 'Menu must stay open when duplicate trigger guard fires');

      now += 400;
      assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
      assert.ok(mainWorldCalls.some((c) => c.kind === 'model_option'));

      now += 600;
      assert.strictEqual(engine.scanOnce().action, 'model_switched');
      assert.strictEqual(ui.getActiveModel(), 'Pro');
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }

    // 2. When isolated-world click ALREADY opens the menu, engine skips redundant model_trigger MAIN-world escalation
    {
      const env2 = createEnv(null, { hidden: true, innerWidth: 0, innerHeight: 0 });
      const ui2 = mountGeminiModelSwitcher(env2.doc, { layout: 'composer', initialModel: 'Fast' });
      const calls2 = [];
      let t2 = 10000;
      const eng2 = new GmahEngine({
        doc: env2.doc,
        win: env2.win,
        now: () => t2,
        settings: { modelLockEnabled: true, preferredModel: 'Pro', backgroundMode: true },
        onMainWorldClick: (p) => calls2.push(p)
      });
      assert.strictEqual(eng2.scanOnce().action, 'model_switch_open');
      assert.strictEqual(ui2.isMenuOpen(), true);
      assert.strictEqual(
        calls2.filter((c) => c.kind === 'model_trigger').length,
        0,
        'Must not double-toggle an already-opened menu via MAIN-world escalation'
      );
    }
  });

  test('error stop: disabled/quota-locked model trips model_unavailable, blocks ALL actions, and notifies via background.js', () => {
    const { doc, win } = createEnv();
    const ui = mountGeminiModelSwitcher(doc, {
      layout: 'composer',
      initialModel: 'Fast',
      models: [
        { title: 'Fast', desc: 'Answers quickly', disabled: false },
        { title: 'Pro', desc: 'Limit reached until 5:00 PM', disabled: true, lockIcon: true }
      ]
    });

    const badges = [];
    const notifs = [];
    const mockChrome = {
      runtime: { lastError: null, getURL: (p) => p },
      storage: { local: { get: (_k, cb) => cb({}), set: () => {} } },
      action: {
        setBadgeText: (o, cb) => { badges.push(o); if (cb) cb(); },
        setBadgeBackgroundColor: (o, cb) => { badges.push(o); if (cb) cb(); }
      },
      notifications: {
        create: (id, opt, cb) => { notifs.push({ id, opt }); if (cb) cb(); },
        clear: (_id, cb) => { if (cb) cb(); }
      }
    };
    const bg = createBackgroundController(mockChrome);

    let now = 10000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        modelLockEnabled: true,
        preferredModel: 'Pro',
        maxModelSwitchRetries: 2,
        stopOnModelUnavailable: true,
        stallAlertEnabled: true
      },
      onBreakerTrip: (payload) => {
        bg.showBreakerAlert(77, payload);
      }
    });

    // Attempt 1: opens menu, finds Pro disabled, dismisses menu, enters retry backoff
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    const rFail1 = engine.scanOnce();
    assert.strictEqual(rFail1.action, 'wait');
    assert.strictEqual(rFail1.reason, 'model_switch_retry_backoff');
    assert.strictEqual(ui.isMenuOpen(), false, 'Menu must be dismissed after disabled hit');

    // Attempt 2: after backoff, rechecks once -> still disabled -> trips hard error breaker!
    now += 1500;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    const rTrip = engine.scanOnce();
    assert.strictEqual(rTrip.action, 'tripped');
    assert.strictEqual(rTrip.reason, 'model_unavailable');
    assert.strictEqual(engine.circuitBreaker.tripped, true);
    assert.strictEqual(engine.circuitBreaker.reasonCode, 'model_unavailable');

    // Verify background.js set red 'ERR' badge & desktop notification
    assert.ok(badges.some((b) => b.tabId === 77 && b.text === 'ERR'));
    assert.ok(badges.some((b) => b.tabId === 77 && b.color === '#ea4335'));
    assert.strictEqual(notifs.length, 1);
    assert.ok(notifs[0].opt.title.includes('默认模型不可用'));

    // While tripped with model_unavailable, EVEN MCP Allow and Continue MUST BE BLOCKED!
    const allowBtn = doc.createElement('button', { text: '始终允许' });
    doc.body.appendChild(allowBtn);
    now += 5000;
    const rBlocked = engine.scanOnce();
    assert.strictEqual(rBlocked.action, 'blocked');
    assert.strictEqual(rBlocked.reason, 'model_unavailable');
    assert.strictEqual(allowBtn.clickCount, 0);

    // Changing preferredModel to a working model auto-clears model_unavailable!
    engine.updateSettings({ preferredModel: 'Fast' }, false);
    assert.strictEqual(engine.circuitBreaker.tripped, false);
  });

  test('error stop: anti-flap protection catches Gemini repeatedly reverting model back to Fast', () => {
    const { doc, win } = createEnv();
    const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });

    let now = 10000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        modelLockEnabled: true,
        preferredModel: 'Pro',
        maxModelSwitchRetries: 2,
        stopOnModelUnavailable: true
      }
    });

    // Switch #1 succeeds: Fast -> Pro
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switched');
    assert.strictEqual(ui.getActiveModel(), 'Pro');

    // Gemini silently reverts back to Fast after 2s! (Revert #1 -> retries switch)
    now += 2000;
    ui.setActiveModel('Fast');
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switched');

    // Gemini reverts back to Fast AGAIN after 2s! (Revert #2 === maxRetries -> error stop!)
    now += 2000;
    ui.setActiveModel('Fast');
    const rTripped = engine.scanOnce();
    assert.strictEqual(rTripped.action, 'tripped');
    assert.strictEqual(rTripped.reason, 'model_unavailable');
    assert.strictEqual(rTripped.detail, 'breakerReasonModelReverted');
  });

  test('error stop: catches missing model, error snackbar after click, missing switcher, and soft-warn mode', () => {
    // 1. Target model missing from menu
    {
      const { doc, win } = createEnv();
      mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });
      let now = 10000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { modelLockEnabled: true, preferredModel: 'Gemini 9 Ultra', maxModelSwitchRetries: 1 }
      });
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      now += 400;
      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'tripped');
      assert.strictEqual(r.detail, 'breakerReasonModelNotFound');
    }

    // 2. Error snackbar pops up during verifying phase
    {
      const { doc, win } = createEnv();
      mountGeminiModelSwitcher(doc, {
        layout: 'composer',
        initialModel: 'Fast',
        emitErrorBanner: "You've reached your limit for Pro"
      });
      let now = 10000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { modelLockEnabled: true, preferredModel: 'Pro', maxModelSwitchRetries: 1 }
      });
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      now += 400;
      assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
      now += 300;
      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'tripped');
      assert.strictEqual(r.reason, 'model_unavailable');
    }

    // 3. Missing switcher + stopOnModelUnavailable=false -> soft warning with cooldown, no breaker trip
    {
      const { doc, win } = createEnv();
      let now = 10000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          modelLockEnabled: true,
          preferredModel: 'Pro',
          maxModelSwitchRetries: 1,
          stopOnModelUnavailable: false
        }
      });
      const rWarn = engine.scanOnce();
      assert.strictEqual(rWarn.action, 'model_unavailable_warn');
      assert.strictEqual(engine.circuitBreaker.tripped, false);
    }
  });

  test('adversarial & fuzz safety: ignores chat response/nav/code buttons, survives clock jumps & throwing DOM', () => {
    const { doc, win } = createEnv();
    // Adversarial fake model buttons in chat reply, nav sidebar, and code block
    const resp = doc.createElement('model-response');
    const fakeRespBtn = doc.createElement('button', {
      attrs: { 'aria-label': 'Switch model', 'aria-haspopup': 'menu' },
      text: 'Fast'
    });
    resp.appendChild(fakeRespBtn);
    doc.body.appendChild(resp);

    const nav = doc.createElement('nav');
    const fakeNavBtn = doc.createElement('button', {
      attrs: { 'aria-label': 'Model selector' },
      text: 'Fast'
    });
    nav.appendChild(fakeNavBtn);
    doc.body.appendChild(nav);

    assert.strictEqual(findModelSwitcherButton(doc, win, null, 'Pro'), null);

    // Real switcher with throwing scrollIntoView + backward clock jump mid-switch
    const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });
    let now = 50000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: { modelLockEnabled: true, preferredModel: 'Pro' }
    });
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    const menu = findOpenModelMenu(doc, win, null, ui.triggerBtn, 'Pro');
    assert.ok(menu && menu.options.length === 3, 'Upsell option must be excluded from model options');
    for (const o of menu.options) {
      o.el.scrollIntoView = () => { throw new Error('scrollIntoView crash'); };
    }
    // Backward clock jump (-10s) must be sanitized without freezing!
    now -= 10000;
    const rSel = engine.scanOnce();
    assert.strictEqual(rSel.action, 'model_switch_select');
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switched');
  });

  test('per-chat override, HUD model panel (Trusted Types safe + visualViewport clamp), and Popup wiring', () => {
    const { doc, win } = createEnv(`${GEMINI_ORIGIN}/app/chatA`, { innerWidth: 360, innerHeight: 480 });
    const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });

    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;
    try {
      const engine = new GmahEngine({
        doc,
        win,
        settings: { modelLockEnabled: false, preferredModel: 'Pro', showHud: true }
      });

      // Enable modelLockEnabled ONLY for chatA via per-chat override
      engine.updateChatOverride({ modelLockEnabled: true }, false);
      assert.strictEqual(engine.settings.modelLockEnabled, true);
      assert.strictEqual(engine.globalSettings.modelLockEnabled, false);

      // Switch to chatB -> follows global (false)
      engine.onConversationChange(`${GEMINI_ORIGIN}/app/chatB`);
      assert.strictEqual(engine.settings.modelLockEnabled, false);

      // Return to chatA -> restores per-chat modelLockEnabled=true
      engine.onConversationChange(`${GEMINI_ORIGIN}/app/chatA`);
      assert.strictEqual(engine.settings.modelLockEnabled, true);

      // HUD Model Panel & visualViewport clamping on small 360x480 screen
      let setModelCalls = [];
      let detectCalls = 0;
      const hud = createHud({
        onSetPreferredModel: (m) => {
          setModelCalls.push(m);
          engine.updateSettings({ preferredModel: m }, false);
          hud.update(engine.getState());
        },
        onDetectModels: () => {
          detectCalls += 1;
          engine.forceModelCheckOrSwitch({ inspectOnly: true });
          hud.update(engine.getState());
        }
      });

      const rootEl = hud.mount();
      hud.setPosition({ left: 900, top: 900 });
      const clamped = hud.getPosition();
      assert.ok(clamped.left >= 0 && clamped.left <= 360, 'HUD left clamped to small viewport');
      assert.ok(clamped.top >= 0 && clamped.top <= 480, 'HUD top clamped to small viewport');

      // Shrink visualViewport (e.g. zoom in) and fire resize -> HUD re-clamps safely
      win.visualViewport.width = 300;
      win.visualViewport.height = 320;
      win.visualViewport.dispatchResize();
      const reclamped = hud.getPosition();
      assert.ok(reclamped.left >= 0 && reclamped.left <= 300);
      assert.ok(reclamped.top >= 0 && reclamped.top <= 320);

      // Open HUD 'model' panel and verify zero innerHTML + interactive preset chips
      engine.detectCurrentModelInfo();
      hud.update(engine.getState());
      hud.setActivePanel('model');
      const chips = rootEl.querySelectorAll('.gmah-model-chip');
      assert.ok(chips.length >= 3, 'Model panel renders preset chips');
      chips.find((c) => c.textContent === '4 Neon').click();
      assert.deepStrictEqual(setModelCalls, ['4 Neon']);
      assert.strictEqual(engine.settings.preferredModel, '4 Neon');

      // Verify hud.js source has no innerHTML assignments
      const hudSrc = fs.readFileSync(path.join(ROOT, 'hud.js'), 'utf8');
      assert.ok(!/\.innerHTML\s*=/.test(hudSrc), 'hud.js must never assign innerHTML (Trusted Types CSP)');

      hud.unmount();
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }

    // Popup controller test: renders model lock fields, chips, and handles liveModelError status
    const pEnv = createEnv();
    const ids = [
      'enabled', 'autoAllow', 'preferAlwaysAllow', 'fallbackSingleAllow', 'autoContinue',
      'autoTypeContinueWhenNoChip', 'missingChipContinueDelaySec', 'missingChipContinuePrompt',
      'backgroundMode', 'preventTabDiscard', 'showHud', 'stopOnCompletionCues', 'stopOnStagnantOutput',
      'stopOnQuotaOrError', 'humanPacingEnabled', 'stallAlertEnabled', 'stallAutoRecoverEnabled',
      'modelLockEnabled', 'stopOnModelUnavailable', 'preferredModel', 'maxModelSwitchRetries',
      'modelPresetChips', 'btnSwitchModelNow',
      'chatControlCard', 'chatLabel', 'chatOverrideBadge', 'btnResetChatOverride',
      'chatEnabled', 'chatAutoAllow', 'chatAutoContinue', 'chatBackgroundMode',
      'chatStallAlertEnabled', 'chatStallAutoRecoverEnabled', 'chatModelLockEnabled',
      'btnChatEmergency', 'statAllow', 'statContinue', 'statLive', 'toast'
    ];
    for (const id of ids) {
      const tag = id.startsWith('btn') ? 'button' : (id === 'modelPresetChips' || id === 'chatControlCard' || id === 'toast' ? 'div' : 'input');
      pEnv.doc.body.appendChild(pEnv.doc.createElement(tag, { id }));
    }

    const sentMsgs = [];
    const mockPopupChrome = {
      runtime: { lastError: null },
      storage: { local: { get: (_k, cb) => cb({}), set: (_v, cb) => { if (cb) cb(); } } },
      tabs: {
        query: (_q, cb) => cb([{ id: 1, active: true, highlighted: true, windowId: 1 }]),
        sendMessage: (_id, msg, cb) => {
          sentMsgs.push(msg);
          if (cb) {
            cb({
              ok: true,
              state: {
                settings: D.mergeSettings({ modelLockEnabled: true, preferredModel: 'Pro' }),
                detectedModel: 'Fast',
                availableModels: ['Fast', 'Thinking', 'Pro'],
                modelMismatchActive: true,
                circuitBreaker: { tripped: true, reasonCode: 'model_unavailable', reason: 'unavailable' }
              }
            });
          }
        }
      }
    };

    const popup = createPopupController(pEnv.doc, mockPopupChrome);
    popup.init();
    assert.strictEqual(pEnv.doc.getElementById('statLive').textContent, '模型异常停止');
    const chips = pEnv.doc.getElementById('modelPresetChips').querySelectorAll('.model-chip');
    assert.deepStrictEqual(
      chips.map((c) => c.textContent),
      ['Fast', 'Thinking', 'Pro'],
      'Popup renders verified live page models when available (filtering any garbage)'
    );

    pEnv.doc.getElementById('preferredModel').value = 'Pro';
    pEnv.doc.getElementById('btnSwitchModelNow').click();
    assert.ok(sentMsgs.some((m) => m.type === 'GMAH_FORCE_MODEL_SWITCH' && m.model === 'Pro'));
    void ui;
  });

  test('audit hardening: duplicate responsive switchers prefer active visible trigger, .0 versions match, and stall recovery switches model before sending', () => {
    // 1. .0 version normalization
    assert.ok(D.isModelNameMatch('3.0 Pro', '3 Pro'));
    assert.ok(D.isModelNameMatch('3 Pro', '3.0 Pro'));
    assert.ok(!D.isModelNameMatch('2.5 Pro', '2 Pro'));

    // 2. Duplicate responsive switchers in DOM while tab is in background: prefer strictly visible active switcher over 0x0 hidden duplicate
    {
      const { doc, win } = createEnv(null, { hidden: true, innerWidth: 500, innerHeight: 700 });
      const hiddenDesktop = doc.createElement('button', {
        className: 'gds-mode-switch-button',
        rect: { left: 0, top: 0, width: 0, height: 0 },
        style: { opacity: '0', width: '0px', height: '0px' },
        attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-label': '切换模型' },
        text: ''
      });
      const visibleMobile = doc.createElement('button', {
        className: 'input-area-switch',
        rect: { left: 20, top: 600, width: 90, height: 32 },
        attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-label': 'Switch model, currently Pro' },
        text: 'Pro'
      });
      doc.body.appendChild(hiddenDesktop);
      doc.body.appendChild(visibleMobile);

      const picked = findModelSwitcherButton(doc, win, null, 'Pro');
      assert.ok(picked && picked.el === visibleMobile, 'Must pick strictly visible responsive trigger over 0x0 hidden duplicate');
      assert.strictEqual(picked.label, 'Pro');
    }

    // 3. Stall auto-recovery switches model Fast -> Pro BEFORE filling & sending reconnect prompt
    {
      const { doc, win } = createEnv();
      const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });
      const turn = doc.createElement('model-response', { text: 'Working...' });
      doc.body.appendChild(turn);
      const statusNode = doc.createElement('div', { attrs: { role: 'status' }, text: '正在连接 Desktop Commander...' });
      doc.body.appendChild(statusNode);
      const inputEl = doc.createElement('div', {
        className: 'ql-editor',
        attrs: { contenteditable: 'true', role: 'textbox' }
      });
      doc.body.appendChild(inputEl);
      const sendBtn = doc.createElement('button', { className: 'send-button', attrs: { 'aria-label': 'Send message' } });
      doc.body.appendChild(sendBtn);

      let now = 10000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          stallAutoRecoverEnabled: true,
          stallAutoRecoverMinutes: 1,
          humanPacingEnabled: false,
          modelLockEnabled: true,
          preferredModel: 'Pro'
        }
      });

      // Start stall timer
      engine.scanOnce();
      // Advance 61s -> stall recovery starts direct fill, detects Fast != Pro, opens model switcher FIRST!
      now += 61000;
      const r1 = engine.scanOnce();
      assert.strictEqual(r1.action, 'model_switch_open');
      assert.strictEqual(sendBtn.clickCount, 0);

      now += 400;
      assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
      now += 600;
      assert.strictEqual(engine.scanOnce().action, 'model_switched');
      assert.strictEqual(ui.getActiveModel(), 'Pro');

      // Now model is Pro -> stall recovery immediately fills & sends reconnect prompt!
      now += 200;
      const rFill = engine.scanOnce();
      assert.strictEqual(rFill.action, 'stall_recover_fill');
      now += 500;
      const rSend = engine.scanOnce();
      assert.strictEqual(rSend.action, 'stall_recover_sent');
      assert.strictEqual(sendBtn.clickCount, 1);
    }
  });

  test('audit round 2: hidden check/lock icons ignored, nested Angular Material wrappers unwrapped, and fresh /app landing switches before first prompt', () => {
    // 1. Hidden check icon on Fast and hidden lock icon on Pro must NOT misclassify options
    {
      const { doc, win } = createEnv(`${GEMINI_ORIGIN}/app`);
      const overlay = doc.createElement('div', {
        className: 'cdk-overlay-pane mat-mdc-menu-panel',
        attrs: { role: 'menu' }
      });

      const mkWrappedItem = (titleText, descText, checkVisible, lockVisible) => {
        const btn = doc.createElement('button', {
          className: 'mat-mdc-menu-item',
          attrs: { role: 'menuitem' }
        });
        const outerSpan = doc.createElement('span', { className: 'mat-mdc-menu-item-text' });
        const stack = doc.createElement('div');
        const line1 = doc.createElement('div', { text: titleText });
        const line2 = doc.createElement('div', { text: descText });
        stack.appendChild(line1);
        stack.appendChild(line2);
        outerSpan.appendChild(stack);
        btn.appendChild(outerSpan);

        const checkIcon = doc.createElement('mat-icon', {
          attrs: { fonticon: 'check' },
          style: checkVisible ? {} : { visibility: 'hidden' },
          text: 'check'
        });
        btn.appendChild(checkIcon);

        const lockIcon = doc.createElement('mat-icon', {
          attrs: { fonticon: 'lock' },
          style: lockVisible ? {} : { display: 'none' },
          text: 'lock'
        });
        btn.appendChild(lockIcon);
        return btn;
      };

      overlay.appendChild(mkWrappedItem('Fast', 'Everyday fast answers', true, false));
      overlay.appendChild(mkWrappedItem('Pro', 'Complex coding and math', false, false));
      doc.body.appendChild(overlay);

      const menu = findOpenModelMenu(doc, win, null, null, 'Pro');
      assert.ok(menu && menu.options.length === 2);
      assert.strictEqual(menu.options[0].title, 'Fast');
      assert.strictEqual(menu.options[0].selected, true);
      assert.strictEqual(menu.options[0].disabled, false);

      assert.strictEqual(menu.options[1].title, 'Pro');
      assert.strictEqual(menu.options[1].selected, false, 'Hidden check icon must NOT mark Pro as selected');
      assert.strictEqual(menu.options[1].disabled, false, 'Hidden lock icon must NOT mark Pro as disabled');
    }

    // 2. Fresh /app landing page (0 turns) immediately switches default model before user sends first prompt
    {
      const { doc, win } = createEnv(`${GEMINI_ORIGIN}/app`);
      const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });
      let now = 5000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, modelLockEnabled: true, preferredModel: 'Pro' }
      });

      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      now += 400;
      assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
      now += 600;
      assert.strictEqual(engine.scanOnce().action, 'model_switched');
      assert.strictEqual(ui.getActiveModel(), 'Pro');
    }
  });

  test('E2E integration: background.js + GmahEngine + HUD complete background model switch, Continue, and ERR notification focus', () => {
    const { doc, win } = createEnv(`${GEMINI_ORIGIN}/app/e2e-model`, {
      hidden: true,
      innerWidth: 0,
      innerHeight: 0
    });
    const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });
    const turn = doc.createElement('model-response', { text: 'Chunk 1 done' });
    doc.body.appendChild(turn);
    const contBtn = doc.createElement('button', { text: '继续' });
    doc.body.appendChild(contBtn);

    const badges = [];
    const notifs = [];
    const focusedWins = [];
    const activatedTabs = [];
    const scheduledCallbacks = [];

    const mockChrome = {
      runtime: { lastError: null, getURL: (p) => p },
      storage: {
        local: {
          get: (_k, cb) => cb({
            [D.STORAGE_KEY]: D.mergeSettings({
              enabled: true,
              backgroundMode: true,
              stallAlertEnabled: true,
              modelLockEnabled: true,
              preferredModel: 'Pro'
            })
          }),
          set: () => {}
        }
      },
      tabs: {
        get: (id, cb) => cb({ id, windowId: 55, url: `${GEMINI_ORIGIN}/app/e2e-model` }),
        update: (id, props, cb) => { activatedTabs.push({ id, props }); if (cb) cb(); },
        query: (_q, cb) => cb([]),
        sendMessage: () => {}
      },
      windows: {
        get: (id, cb) => cb({ id, state: 'minimized' }),
        update: (id, props, cb) => { focusedWins.push({ id, props }); if (cb) cb(); }
      },
      action: {
        setBadgeText: (o, cb) => { badges.push(o); if (cb) cb(); },
        setBadgeBackgroundColor: (o, cb) => { badges.push(o); if (cb) cb(); }
      },
      notifications: {
        create: (id, opt, cb) => { notifs.push({ id, opt }); if (cb) cb(); },
        clear: (_id, cb) => { if (cb) cb(); }
      },
      alarms: { create: () => {}, clear: () => {} }
    };

    let now = 20000;
    const bg = createBackgroundController(
      mockChrome,
      {
        setInterval: () => 1,
        clearInterval: () => {},
        setTimeout: (fn, delay) => {
          const id = scheduledCallbacks.length + 1;
          scheduledCallbacks.push({ id, fn, delay, cleared: false });
          return id;
        },
        clearTimeout: (id) => {
          const item = scheduledCallbacks.find((c) => c.id === id);
          if (item) item.cleared = true;
        }
      },
      () => now
    );

    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;

    let hud = null;
    try {
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          autoContinue: true,
          backgroundMode: true,
          humanPacingEnabled: false,
          stallAlertEnabled: true,
          modelLockEnabled: true,
          preferredModel: 'Pro',
          maxModelSwitchRetries: 1,
          stopOnModelUnavailable: true
        },
        onMainWorldClick: (p) => mainWorldClickByToken(p.token, p.attempt, p.kind),
        onBreakerTrip: (payload) => bg.showBreakerAlert(9, payload),
        onBreakerClear: () => bg.clearBreakerAlert(9),
        onStateChange: (st) => { if (hud) hud.update(st); }
      });

      hud = createHud({});
      const hudRoot = hud.mount();
      hud.update(engine.getState());

      // Phase 1: Background scan switches Fast -> Pro, then auto-continues!
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      now += 400;
      assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
      now += 600;
      assert.strictEqual(engine.scanOnce().action, 'model_switched');
      assert.strictEqual(ui.getActiveModel(), 'Pro');
      now += 2500;
      assert.strictEqual(engine.scanOnce().action, 'clicked_continue');
      assert.ok(contBtn.clickCount >= 1, 'Continue button clicked (including MAIN-world escalation in hidden tab)');

      // Phase 2: Later Gemini switches model away and target becomes unavailable -> ERR trip + notification + HUD red dot
      now += 5000;
      ui.setActiveModel('Fast');
      const rTrip = engine.scanOnce();
      assert.strictEqual(rTrip.action, 'tripped');
      assert.strictEqual(rTrip.reason, 'model_unavailable');
      assert.ok(hudRoot.querySelector('.gmah-dot').className.includes('stopped'));
      assert.ok(badges.some((b) => b.tabId === 9 && b.text === 'ERR'));
      assert.strictEqual(notifs.length, 1);

      // Phase 3: Clicking the OS notification restores minimized window & focuses tab 9!
      bg.handleNotificationClicked(notifs[0].id);
      assert.ok(focusedWins.some((w) => w.id === 55 && w.props.focused === true && w.props.state === 'normal'));
      assert.ok(activatedTabs.some((t) => t.id === 9 && t.props.active === true));

      hud.unmount();
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }
  });

  // =========================================================================
  // 14. Gemini 4 series presets, thinking-level lock & visual keyword manager
  // =========================================================================
  test('Gemini 4 series presets stay isolated per model, thinking level guides selection, and keyword manager disables/deletes/restores defaults', () => {
    // 1. Curated Gemini 4 presets (no phantom 4 Oxygen / 3.5 Flash-Lite) and strict cross-model isolation
    assert.ok(D.MODEL_PRESETS.includes('Auto'));
    assert.ok(D.MODEL_PRESETS.includes('4 Hydrogen'));
    assert.ok(D.MODEL_PRESETS.includes('4 Neon'));
    assert.ok(D.MODEL_PRESETS.includes('4 Carbon'));
    assert.ok(D.MODEL_PRESETS.includes('4 Argon'));
    assert.strictEqual(D.MODEL_PRESETS.includes('4 Oxygen'), false, 'Phantom 4 Oxygen must not be in presets');
    assert.strictEqual(D.MODEL_PRESETS.includes('3.5 Flash-Lite'), false, 'API-only 3.5 Flash-Lite must not be in presets');
    assert.ok(D.isModelNameMatch('Gemini 4 Carbon', '4 Carbon'));
    assert.strictEqual(D.isModelNameMatch('Gemini 4 Neon', '4 Carbon'), false, '4 Neon must not match 4 Carbon');
    assert.strictEqual(D.isModelNameMatch('4 Hydrogen', '4 Carbon'), false, '4 Hydrogen must not match 4 Carbon');

    // 2. Thinking level scoring boosts the exact requested level over other levels
    const scoreHigh = D.scoreModelMatch('4 Carbon (High)', '4 Carbon (High thinking)', '4 Carbon', 'High');
    const scoreLow = D.scoreModelMatch('4 Carbon (Low)', '4 Carbon (Low thinking)', '4 Carbon', 'High');
    const scoreXHigh = D.scoreModelMatch('4 Neon (XHigh)', '4 Neon (Extra High)', '4 Neon', 'XHigh');
    assert.ok(scoreHigh > scoreLow, `Expected High (${scoreHigh}) > Low (${scoreLow}) when targetThinkingLevel=High`);
    assert.ok(scoreXHigh > scoreHigh || D.isThinkingLevelMatch('Extra High', 'XHigh'), 'XHigh alias matches Extra High');
    assert.strictEqual(D.isThinkingLevelMatch('High', 'XHigh'), false, 'High must not false-match XHigh');

    // 3. Engine switches Gemini 4 Hydrogen -> Gemini 4 Carbon and selects High thinking level option in menu
    const { doc, win } = createEnv();
    const ui = mountGeminiModelSwitcher(doc, {
      initialModel: '4 Hydrogen',
      models: [
        { title: '4 Hydrogen', desc: 'Fast everyday Gemini 4 model', disabled: false },
        { title: '4 Carbon (High)', desc: 'Deepest Gemini 4 reasoning', disabled: false },
        { title: '4 Carbon (Low)', desc: 'Fast Gemini 4 reasoning', disabled: false }
      ]
    });
    const turn = doc.createElement('model-response', { text: 'Step 1 done.' });
    doc.body.appendChild(turn);

    let now = 50000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        enabled: true,
        autoContinue: false,
        humanPacingEnabled: false,
        modelLockEnabled: true,
        preferredModel: '4 Carbon',
        preferredThinkingLevel: 'High'
      }
    });

    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    const rSel = engine.scanOnce();
    assert.strictEqual(rSel.action, 'model_switch_select');
    assert.strictEqual(rSel.model, '4 Carbon (High)');
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switched');
    assert.strictEqual(ui.getActiveModel(), '4 Carbon (High)');

    // 4. Visual keyword manager: disable, re-enable, delete default, add custom, and restore defaults
    const pEnv = createEnv();
    const kwIds = [
      'enabled', 'autoAllow', 'autoContinue', 'modelLockEnabled', 'preferredModel',
      'modelPresetChips', 'thinkingLevelChips', 'keywordGroupTabs', 'keywordGroupDesc',
      'keywordFilterInput', 'keywordAddInput', 'btnAddKeyword', 'btnRestoreGroupKeywords',
      'keywordCountSummary', 'keywordChipList', 'customAlwaysAllowKeywords', 'customContinueKeywords',
      'toast'
    ];
    for (const id of kwIds) {
      const tag = id.startsWith('btn') ? 'button' : (id.includes('Input') || id === 'preferredModel' || id.startsWith('custom') ? 'input' : 'div');
      pEnv.doc.body.appendChild(pEnv.doc.createElement(tag, { id }));
    }

    let storedObj = {};
    const mockChrome = {
      runtime: { lastError: null },
      storage: {
        local: {
          get: (_k, cb) => cb({ [D.STORAGE_KEY]: storedObj }),
          set: (patch, cb) => {
            if (patch && patch[D.STORAGE_KEY]) storedObj = patch[D.STORAGE_KEY];
            if (cb) cb();
          }
        }
      },
      tabs: { query: (_q, cb) => cb([]) }
    };

    const ctrl = createPopupController(pEnv.doc, mockChrome);
    ctrl.init();

    // Pick thinking level 'XHigh' via chip (when preferredModel is unset or 4 Hydrogen/4 Neon)
    const lvlChips = pEnv.doc.getElementById('thinkingLevelChips').querySelectorAll('.thinking-chip');
    assert.strictEqual(lvlChips.length, D.THINKING_LEVEL_PRESETS.length + 1);
    lvlChips.find((c) => c.textContent === 'XHigh').click();
    assert.strictEqual(storedObj.preferredThinkingLevel, 'XHigh');

    // Switching to 4 Carbon hides XHigh, highlights effective High in UI, AND preserves saved XHigh preference
    const modelChips = pEnv.doc.getElementById('modelPresetChips').querySelectorAll('.model-chip');
    modelChips.find((c) => c.textContent === '4 Carbon').click();
    assert.strictEqual(storedObj.preferredModel, '4 Carbon');
    assert.strictEqual(storedObj.preferredThinkingLevel, 'XHigh', '4 Carbon must preserve saved XHigh preference instead of erasing it');
    assert.strictEqual(D.normalizeThinkingLevelForModel('4 Carbon', storedObj.preferredThinkingLevel), 'High', 'Runtime effective level for 4 Carbon must still adapt XHigh -> High');
    const carbonLvlChips = pEnv.doc.getElementById('thinkingLevelChips').querySelectorAll('.thinking-chip');
    assert.strictEqual(carbonLvlChips.some((c) => c.textContent === 'XHigh'), false, '4 Carbon must not display XHigh chip');
    assert.ok(carbonLvlChips.find((c) => c.textContent === 'High').className.includes('active'), '4 Carbon UI must highlight effective High chip');

    // Switching to Auto hides all manual thinking chips while STILL preserving saved preferredThinkingLevel
    pEnv.doc.getElementById('modelPresetChips').querySelectorAll('.model-chip').find((c) => c.textContent === 'Auto').click();
    assert.strictEqual(storedObj.preferredModel, 'Auto');
    assert.strictEqual(storedObj.preferredThinkingLevel, 'XHigh', 'Switching to Auto must NOT wipe saved preferredThinkingLevel');
    assert.strictEqual(pEnv.doc.getElementById('thinkingLevelChips').querySelectorAll('.thinking-chip').length, 0);

    // Switching back to 4 Neon restores XHigh immediately without resetting to "Any"
    pEnv.doc.getElementById('modelPresetChips').querySelectorAll('.model-chip').find((c) => c.textContent === '4 Neon').click();
    assert.strictEqual(storedObj.preferredModel, '4 Neon');
    assert.strictEqual(storedObj.preferredThinkingLevel, 'XHigh');
    const neonLvlChips = pEnv.doc.getElementById('thinkingLevelChips').querySelectorAll('.thinking-chip');
    assert.ok(neonLvlChips.find((c) => c.textContent === 'XHigh').className.includes('active'), 'Switching back to 4 Neon must keep XHigh active');

    // Disable default continue keyword '继续' (stays visible with .disabled, removed from effective continueKeywords)
    const chipList = pEnv.doc.getElementById('keywordChipList');
    const toggleBtn = chipList.querySelectorAll('.kw-chip-toggle').find((b) => b.textContent === '继续');
    assert.ok(toggleBtn, 'Default keyword "继续" must be visible in visual keyword manager');
    toggleBtn.click();
    assert.strictEqual(storedObj.continueKeywords.includes('继续'), false, 'Disabled default keyword must be excluded from active list');
    assert.ok(
      pEnv.doc.getElementById('keywordChipList').querySelectorAll('.kw-chip.disabled').length === 1,
      'Disabled default keyword remains visible as muted chip'
    );

    // Delete default continue keyword '继续生成' via × button (removed from visible list & active list)
    const chipsAfterDisable = pEnv.doc.getElementById('keywordChipList').querySelectorAll('.kw-chip');
    const targetChip = chipsAfterDisable.find((c) => c.querySelector('.kw-chip-toggle') && c.querySelector('.kw-chip-toggle').textContent === '继续生成');
    assert.ok(targetChip);
    targetChip.querySelector('.kw-chip-del').click();
    assert.strictEqual(storedObj.continueKeywords.includes('继续生成'), false, 'Deleted default keyword must be excluded');
    assert.strictEqual(
      pEnv.doc.getElementById('keywordChipList').querySelectorAll('.kw-chip-toggle').some((b) => b.textContent === '继续生成'),
      false,
      'Deleted default keyword must disappear from chip list'
    );

    // Add a custom keyword via input + button
    pEnv.doc.getElementById('keywordAddInput').value = '马上接着写';
    pEnv.doc.getElementById('btnAddKeyword').click();
    assert.ok(storedObj.customContinueKeywords.includes('马上接着写'));

    // Restore group defaults -> both disabled and deleted defaults come back!
    pEnv.doc.getElementById('btnRestoreGroupKeywords').click();
    assert.ok(storedObj.continueKeywords.includes('继续'), 'Restored disabled default keyword');
    assert.ok(storedObj.continueKeywords.includes('继续生成'), 'Restored deleted default keyword');
  });

  // =========================================================================
  // 15. v3.1.0 Hardening: anti-false-stop, typing protection, compound labels & thinking progress
  // =========================================================================
  test('v3.1.0 hardening: compound labels match, non-model descriptions rejected, typing protected, and collapsed thinking resets stall timer', () => {
    // 1. Compound Gemini 4 labels and single-char CJK safety
    assert.ok(D.isModelNameMatch('Gemini 4 · Carbon', '4 Carbon'));
    assert.ok(D.isModelNameMatch('Thinking · 4 Neon', '4 Neon'));
    assert.ok(D.isModelNameMatch('Pro (4 Carbon)', '4 Carbon'));
    assert.ok(D.isModelNameMatch('4-Hydrogen', '4 Hydrogen'));
    assert.strictEqual(D.isThinkingLevelMatch('高速模式', 'High'), false, 'Single CJK 高 inside 高速 must NOT match High');
    assert.strictEqual(D.isThinkingLevelMatch('思考中', 'Medium'), false, 'Single CJK 中 inside 思考中 must NOT match Medium');
    assert.strictEqual(D.isThinkingLevelMatch('4 Carbon (中)', 'Medium'), true, 'Standalone 中 in parens matches Medium');
    assert.strictEqual(D.isNonModelDescriptionText('Deep analyze'), true);
    assert.strictEqual(D.isNonModelDescriptionText('Deeper analysis'), true);
    assert.strictEqual(D.isNonModelDescriptionText('4 Oxygen'), true);
    assert.strictEqual(D.canonicalizeModelName('4 Neon Deeper analysis'), '4 Neon');

    // v9 -> v10 migration cleans phantom models & clamps unsupported XHigh
    const migPhantom = D.migrateStoredSettings({ settingsVersion: 9, preferredModel: '4 Oxygen', preferredThinkingLevel: 'XHigh' });
    assert.strictEqual(migPhantom.migrated, true);
    assert.strictEqual(migPhantom.settings.preferredModel, '');
    assert.strictEqual(migPhantom.settings.preferredThinkingLevel, '');

    const migCarbon = D.migrateStoredSettings({ settingsVersion: 9, preferredModel: '4 Carbon', preferredThinkingLevel: 'XHigh' });
    assert.strictEqual(migCarbon.settings.preferredModel, '4 Carbon');
    assert.strictEqual(migCarbon.settings.preferredThinkingLevel, 'High');

    // 2. Switcher selector ignores stray "Show model thoughts" / "模型思考过程" button and picks real bard-mode-switcher
    {
      const { doc, win } = createEnv();
      const strayBtn = doc.createElement('button', {
        attrs: { 'aria-label': 'Show model thoughts' },
        text: 'Show thinking'
      });
      doc.body.appendChild(strayBtn);
      const realUi = mountGeminiModelSwitcher(doc, { initialModel: '4 Carbon' });
      const picked = findModelSwitcherButton(doc, win, null, '4 Carbon');
      assert.ok(picked && picked.el === realUi.triggerBtn, 'Must pick real bard-mode-switcher over stray Show model thoughts button');
    }

    // 3. Typing / composer focus / screen-click / manual prompt send NEVER steals focus or opens model menu
    {
      const { doc, win } = createEnv();
      const ui = mountGeminiModelSwitcher(doc, { initialModel: '4 Hydrogen' });
      const inputEl = doc.createElement('div', {
        className: 'ql-editor',
        attrs: { contenteditable: 'true', role: 'textbox' }
      });
      doc.body.appendChild(inputEl);

      let now = 10000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, modelLockEnabled: true, preferredModel: '4 Carbon', autoContinue: false }
      });

      // Focus inside composer -> must NOT click model switcher!
      doc.activeElement = inputEl;
      const rFocused = engine.scanOnce();
      assert.strictEqual(rFocused.action, 'noop');
      assert.strictEqual(ui.triggerBtn.clickCount, 0, 'Must not click model switcher while composer is focused');

      // Blur composer, but user just clicked screen (within 4s grace) -> still deferred
      doc.activeElement = doc.body;
      engine.recordUserInteraction({ abortAutoModelSwitch: true });
      now += 1500;
      assert.strictEqual(engine.scanOnce().action, 'noop');
      assert.strictEqual(ui.triggerBtn.clickCount, 0, 'Must not click model switcher right after user clicks screen');

      // Unsent draft text in composer -> still deferred even after 4s grace expires
      now += 5000;
      inputEl.textContent = '帮我写一段代码';
      assert.strictEqual(engine.scanOnce().action, 'noop');
      assert.strictEqual(ui.triggerBtn.clickCount, 0, 'Must not click model switcher while user has unsent draft');

      // Clear draft -> once idle & past grace, auto-switch proceeds normally
      inputEl.textContent = '';
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      assert.strictEqual(ui.triggerBtn.clickCount, 1);

      // If user clicks composer mid-switch, auto switch aborts cleanly
      engine.recordUserInteraction({ abortAutoModelSwitch: true });
      assert.strictEqual(engine.modelGuard, null);
    }

    // 4. Rejects recording "Deep analyze" / "Deeper analysis" as default model; canonicalizes compound selection
    {
      const { doc, win } = createEnv();
      const engine = new GmahEngine({
        doc,
        win,
        settings: { enabled: true, modelLockEnabled: true, preferredModel: '4 Carbon' }
      });
      assert.strictEqual(engine.recordUserSelectedModel('Deep analyze'), false);
      assert.strictEqual(engine.recordUserSelectedModel('Deeper analysis'), false);
      assert.strictEqual(engine.recordUserSelectedModel('XHigh'), false);
      assert.strictEqual(engine.settings.preferredModel, '4 Carbon');
      assert.strictEqual(engine.recordUserSelectedModel('4 Neon Deeper analysis'), true);
      assert.strictEqual(engine.settings.preferredModel, '4 Neon');
    }

    // 5. Collapsed thinking progress (textContent growing while innerText stays constant) resets stall timer
    {
      const { doc, win } = createEnv();
      const stopBtn = doc.createElement('button', { className: 'stop-button', attrs: { 'aria-label': 'Stop generating' } });
      doc.body.appendChild(stopBtn);
      const turn = doc.createElement('model-response', { text: '' });
      let hiddenThoughts = 'Step 1 analyzing...';
      Object.defineProperty(turn, 'innerText', { get: () => 'Thinking...', configurable: true });
      Object.defineProperty(turn, 'textContent', { get: () => 'Thinking... ' + hiddenThoughts, configurable: true });
      doc.body.appendChild(turn);

      let now = 100000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, stallAutoRecoverEnabled: true, stallAutoRecoverMinutes: 5, stallAlertMinutes: 5 }
      });

      engine.scanOnce();
      now += 4 * 60 * 1000;
      engine.scanOnce();
      assert.strictEqual(engine.stallElapsedMs, 4 * 60 * 1000);

      // Model produces more collapsed thoughts -> stall timer MUST reset instead of tripping 5-min auto-stop!
      hiddenThoughts += ' Step 2 deeper derivation of architecture...';
      now += 2 * 60 * 1000;
      engine.scanOnce();
      assert.strictEqual(engine.stallElapsedMs, 0, 'Collapsed thinking progress must reset stall timer');
      assert.strictEqual(stopBtn.clickCount, 0, 'Must NOT click Stop button while collapsed thinking is progressing');
    }
  });

  // =========================================================================
  // 16. Real Gemini 4 Two-Line Menu + Nested "Thinking level ▸" Submenu Switching
  // =========================================================================
  test('v3.1.0 Gemini 4 two-line menu ("Deeper analysis / 4 Neon") & nested "Thinking level ▸" submenu switch model and thinking level accurately', () => {
    const { doc, win } = createEnv();
    let activeModel = 'Hydrogen';
    let activeLevel = 'High';
    let mainMenu = null;
    let subMenu = null;

    const switcherWrap = doc.createElement('bard-mode-switcher');
    const triggerBtn = doc.createElement('button', {
      attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'menu' },
      text: `${activeModel} ${activeLevel}`
    });
    switcherWrap.appendChild(triggerBtn);
    doc.body.appendChild(switcherWrap);

    const updateTriggerText = () => {
      triggerBtn.textContent = activeModel === 'Auto' ? 'Auto' : `${activeModel} ${activeLevel}`;
    };

    const closeAllMenus = () => {
      if (subMenu && subMenu.parentNode) subMenu.remove();
      if (mainMenu && mainMenu.parentNode) mainMenu.remove();
      subMenu = null;
      mainMenu = null;
      triggerBtn.setAttribute('aria-expanded', 'false');
    };

    const openThinkingSubmenu = (subTriggerBtn) => {
      if (subMenu && subMenu.parentNode) subMenu.remove();
      subMenu = doc.createElement('div', {
        id: 'thinking-submenu-panel',
        className: 'mat-mdc-menu-panel',
        attrs: { role: 'menu' }
      });
      subTriggerBtn.setAttribute('aria-controls', 'thinking-submenu-panel');
      for (const lvl of ['Low', 'Medium', 'High', 'XHigh']) {
        const optBtn = doc.createElement('button', {
          className: 'mat-mdc-menu-item',
          attrs: { role: 'menuitemradio', 'aria-checked': lvl === activeLevel ? 'true' : 'false' },
          text: lvl
        });
        optBtn.addEventListener('click', () => {
          activeLevel = lvl;
          updateTriggerText();
          closeAllMenus();
        });
        subMenu.appendChild(optBtn);
      }
      doc.body.appendChild(subMenu);
    };

    const openMainMenu = () => {
      closeAllMenus();
      triggerBtn.setAttribute('aria-expanded', 'true');
      mainMenu = doc.createElement('bard-mode-switcher-menu', {
        className: 'mat-mdc-menu-panel',
        attrs: { role: 'menu' }
      });
      const items = [
        { desc: 'Auto', name: 'Adapts to your needs', key: 'Auto', locked: false },
        { desc: 'Everyday help', name: '4 Hydrogen', key: 'Hydrogen', locked: false },
        { desc: 'Deeper analysis', name: '4 Neon', key: 'Neon', locked: false },
        { desc: 'Code & complex work', name: '4 Carbon', key: 'Carbon', locked: true }
      ];
      for (const item of items) {
        const btn = doc.createElement('button', {
          className: 'mat-mdc-menu-item bard-mode-list-button',
          attrs: { role: 'menuitemradio', 'aria-checked': item.key === activeModel ? 'true' : 'false' }
        });
        btn.appendChild(doc.createElement('div', { className: 'mode-title', text: item.desc }));
        btn.appendChild(doc.createElement('div', { className: 'mode-desc', text: item.name }));
        if (item.locked) {
          btn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'lock' } }));
        }
        btn.addEventListener('click', () => {
          if (item.locked) return;
          activeModel = item.key;
          updateTriggerText();
          closeAllMenus();
        });
        mainMenu.appendChild(btn);
      }
      const subTrigger = doc.createElement('button', {
        className: 'mat-mdc-menu-item mat-mdc-menu-item-submenu-trigger',
        attrs: { role: 'menuitem', 'aria-haspopup': 'menu' },
        text: 'Thinking level'
      });
      subTrigger.addEventListener('click', () => openThinkingSubmenu(subTrigger));
      mainMenu.appendChild(subTrigger);
      doc.body.appendChild(mainMenu);
    };

    triggerBtn.addEventListener('click', () => {
      if (mainMenu) closeAllMenus();
      else openMainMenu();
    });

    doc.body.appendChild(doc.createElement('model-response', { text: 'Initial response.' }));

    let now = 500000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        enabled: true,
        autoContinue: false,
        humanPacingEnabled: false,
        modelLockEnabled: true,
        preferredModel: '4 Neon',
        preferredThinkingLevel: 'XHigh'
      }
    });

    // Phase 1: Switch Hydrogen High -> Neon High (two-line item "Deeper analysis" / "4 Neon")
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    const rPickModel = engine.scanOnce();
    assert.strictEqual(rPickModel.action, 'model_switch_select');
    assert.strictEqual(rPickModel.model, '4 Neon', 'Two-line option must promote "4 Neon" over "Deeper analysis"');
    assert.strictEqual(activeModel, 'Neon');

    // Phase 2: Main menu auto-closed -> re-open menu -> click "Thinking level ▸" -> select XHigh -> verify "Neon XHigh"
    now += 600;
    const rReopen = engine.scanOnce();
    assert.strictEqual(rReopen.action, 'model_switch_open');
    assert.strictEqual(rReopen.forThinkingLevel, 'XHigh');

    now += 400;
    const rSubOpen = engine.scanOnce();
    assert.strictEqual(rSubOpen.action, 'model_switch_thinking_open');
    assert.ok(subMenu && subMenu.isConnected, 'Thinking level submenu must open');

    now += 400;
    const rPickLvl = engine.scanOnce();
    assert.strictEqual(rPickLvl.action, 'model_switch_thinking_level');
    assert.strictEqual(rPickLvl.thinkingLevel, 'XHigh');
    assert.strictEqual(activeLevel, 'XHigh');
    assert.strictEqual(triggerBtn.textContent, 'Neon XHigh');

    now += 600;
    const rDone = engine.scanOnce();
    assert.strictEqual(rDone.action, 'model_switched');
    assert.strictEqual(rDone.thinkingLevel, 'XHigh');

    // Phase 3: Model is already Neon, user changes only thinking level to Low -> forceModelCheckOrSwitch adjusts level!
    engine.updateSettings({ preferredThinkingLevel: 'Low' });
    now += 1000;
    const rForceOpen = engine.forceModelCheckOrSwitch({ inspectOnly: false });
    assert.strictEqual(rForceOpen.action, 'model_switch_open', 'Force switch must open menu when model matches but thinking level differs');
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_thinking_open');
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_thinking_level');
    assert.strictEqual(activeLevel, 'Low');
    assert.strictEqual(triggerBtn.textContent, 'Neon Low');
  });

  // =========================================================================
  // 17. Narrow / Split-Screen / Zoom Responsive Switcher Hardening (All 9 Cases)
  // =========================================================================
  test('v3.1.0 narrow viewport & responsive-hidden switcher: never trips model_unavailable, never blocks Allow/Continue, auto-recovers on widen', () => {
    // 1. Switcher hidden via display:none inside narrow split-screen (720px) + Shadow DOM hidden switcher
    const { doc, win } = createEnv(null, { innerWidth: 720, innerHeight: 800 });
    const ui = mountGeminiModelSwitcher(doc, {
      layout: 'composer',
      initialModel: '4 Hydrogen',
      models: [
        { title: 'Auto', desc: 'Adapts to your needs', disabled: false },
        { title: '4 Hydrogen', desc: 'Everyday help', disabled: false },
        { title: '4 Neon', desc: 'Deeper analysis', disabled: false }
      ]
    });
    // Hide switcher via responsive CSS (display: none)
    ui.triggerBtn.style.display = 'none';

    const turn = doc.createElement('model-response', { text: 'Step 1 done. Would you like me to continue?' });
    doc.body.appendChild(turn);
    const allowBtn = doc.createElement('button', { text: '始终允许' });
    doc.body.appendChild(allowBtn);
    const contBtn = doc.createElement('button', { className: 'follow-up-chip', text: '继续' });
    doc.body.appendChild(contBtn);

    let now = 100000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        enabled: true,
        autoAllow: true,
        autoContinue: true,
        idleSettleMs: 1000,
        humanPacingEnabled: false,
        modelLockEnabled: true,
        preferredModel: '4 Neon',
        maxModelSwitchRetries: 1,
        stopOnModelUnavailable: true
      }
    });

    assert.strictEqual(isViewportNarrow(win, doc), true);
    assert.strictEqual(hasHiddenModelSwitcherInDom(doc, win), true);

    // Even with maxModelSwitchRetries=1, multiple scans MUST NOT fail or trip breaker,
    // and Auto-Allow + Auto-Continue MUST continue working normally!
    const rAllow = engine.scanOnce();
    assert.strictEqual(rAllow.action, 'clicked_allow', 'Auto-Allow must NOT be blocked when model button is hidden on narrow screen');
    assert.strictEqual(engine.circuitBreaker.tripped, false);
    assert.strictEqual(engine.modelSwitchFailures, 0);

    allowBtn.remove();
    now += 2000;
    const rCont = engine.scanOnce();
    assert.strictEqual(rCont.action, 'clicked_continue', 'Auto-Continue must NOT be blocked when model button is hidden on narrow screen');
    assert.strictEqual(engine.circuitBreaker.tripped, false);
    assert.strictEqual(engine.modelSwitchFailures, 0);
    assert.strictEqual(engine.modelDeferredNarrow, true);

    // Also test offscreen / 0x0 / visibility:hidden switcher inside Shadow DOM on wide viewport -> still recognized as responsive-hidden
    {
      const envShadow = createEnv(null, { innerWidth: 1440, innerHeight: 900 });
      const host = envShadow.doc.createElement('bard-mode-switcher');
      const sr = host.attachShadow();
      const hiddenShadowBtn = envShadow.doc.createElement('button', {
        attrs: { 'data-test-id': 'bard-mode-menu-button' },
        style: { visibility: 'hidden' },
        text: '4 Hydrogen'
      });
      sr.appendChild(hiddenShadowBtn);
      envShadow.doc.body.appendChild(host);
      assert.strictEqual(hasHiddenModelSwitcherInDom(envShadow.doc, envShadow.win), true);

      let tS = 50000;
      const engS = new GmahEngine({
        doc: envShadow.doc,
        win: envShadow.win,
        now: () => tS,
        settings: { modelLockEnabled: true, preferredModel: '4 Neon', maxModelSwitchRetries: 1, stopOnModelUnavailable: true }
      });
      engS.scanOnce();
      tS += 5000;
      engS.scanOnce();
      assert.strictEqual(engS.circuitBreaker.tripped, false, 'Hidden Shadow DOM switcher must defer instead of tripping model_unavailable');
      assert.strictEqual(engS.modelDeferredNarrow, true);
      assert.strictEqual(engS.modelSwitchFailures, 0);
    }

    // Widen window back to desktop & unhide switcher -> Model Lock automatically recovers & switches 4 Hydrogen -> 4 Neon!
    win.innerWidth = 1440;
    win.visualViewport.width = 1440;
    ui.triggerBtn.style.display = 'inline-flex';
    now += 6000;
    const rOpen = engine.scanOnce();
    assert.strictEqual(rOpen.action, 'model_switch_open', 'Widening window must automatically resume model lock switch');
    assert.strictEqual(engine.modelDeferredNarrow, false);
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switched');
    assert.strictEqual(ui.getActiveModel(), '4 Neon');
  });

  test('v3.1.0 upward arrows (^), icon-only / hidden-span / truncated triggers & strict non-model button exclusion', () => {
    const { doc, win } = createEnv(null, { innerWidth: 820, innerHeight: 700 });

    // 1. Upward & downward dropdown arrow icons all supported
    for (const iconName of [
      'keyboard_arrow_up', 'expand_less', 'arrow_drop_up', 'chevron_up', 'stat_1',
      'keyboard_arrow_down', 'expand_more', 'arrow_drop_down', 'chevron_down', 'unfold_more', 'stat_minus_1'
    ]) {
      const btn = doc.createElement('button');
      btn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: iconName } }));
      assert.strictEqual(hasDropdownArrowIcon(btn), true, `hasDropdownArrowIcon must accept ${iconName}`);
    }

    // 2. Strictly reject Send (↑ arrow_upward / north), Stop, Mic, Upload/+, Tools, Sidebar, Account, Show thinking, Regenerate
    const disallowedSamples = [
      doc.createElement('button', { className: 'send-button', attrs: { 'aria-label': 'Send message' } }),
      (() => {
        const b = doc.createElement('button', { attrs: { 'aria-label': 'Submit' } });
        b.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'arrow_upward' }, text: 'arrow_upward' }));
        return b;
      })(),
      (() => {
        const b = doc.createElement('button');
        b.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'north' }, text: 'north' }));
        return b;
      })(),
      doc.createElement('button', { text: '+' }),
      (() => {
        const b = doc.createElement('button', { attrs: { 'aria-label': 'Upload file' } });
        b.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'add' } }));
        return b;
      })(),
      (() => {
        const b = doc.createElement('button', { attrs: { 'aria-label': 'Use microphone' } });
        b.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'mic' } }));
        return b;
      })(),
      doc.createElement('button', { attrs: { 'aria-haspopup': 'menu', 'aria-label': 'Tools' }, text: 'Tools' }),
      doc.createElement('button', { attrs: { 'aria-label': 'Main menu' } }),
      doc.createElement('button', { attrs: { 'aria-label': 'Google Account' } }),
      doc.createElement('button', { text: 'Show thinking' }),
      doc.createElement('button', { text: 'Show model thoughts' }),
      doc.createElement('button', { text: '模型思考过程' }),
      doc.createElement('button', { text: '模型信息' }),
      doc.createElement('button', { text: '重新生成' })
    ];
    for (const bad of disallowedSamples) {
      assert.strictEqual(isDisallowedModelTrigger(bad), true, `Must reject non-model trigger: ${bad.textContent || bad.getAttribute('aria-label')}`);
    }

    // 3. Label extraction fallback chain: CSS-hidden span inside button + truncated "Neo..." pill
    {
      const hiddenSpanBtn = doc.createElement('button', { attrs: { 'aria-haspopup': 'menu' } });
      hiddenSpanBtn.appendChild(doc.createElement('span', { style: { display: 'none' }, text: '4 Neon' }));
      hiddenSpanBtn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'keyboard_arrow_up' } }));
      const extracted = extractModelLabelFromTrigger(hiddenSpanBtn);
      assert.strictEqual(extracted.isGeneric, false, 'Must read CSS-hidden label span when visible text is empty');
      assert.strictEqual(extracted.label, '4 Neon');

      const truncBtn = doc.createElement('button', { attrs: { 'aria-haspopup': 'menu' }, text: 'Neo...' });
      truncBtn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'keyboard_arrow_up' } }));
      const extractedTrunc = extractModelLabelFromTrigger(truncBtn);
      assert.strictEqual(extractedTrunc.isGeneric, true, 'Truncated "Neo..." without full aria-label must be treated as generic, not mismatch');
    }

    // 4. Composer bar containing Send (↑), Mic, +, Tools, AND a pure icon-only model pill (keyboard_arrow_up + aria-haspopup="menu")
    const inputArea = doc.createElement('input-area-v2', { className: 'input-area-container' });
    for (const bad of disallowedSamples.slice(0, 7)) inputArea.appendChild(bad);

    const iconPill = doc.createElement('button', {
      attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }
    });
    iconPill.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'keyboard_arrow_up' } }));
    inputArea.appendChild(iconPill);
    doc.body.appendChild(inputArea);

    const found = findModelSwitcherButton(doc, win, null, '4 Neon');
    assert.ok(found && found.el === iconPill, 'Must pick icon-only upward-arrow pill and ignore Send/Mic/+/Tools');
    assert.strictEqual(found.isGeneric, true);
  });

  test('v3.1.0 dual responsive switchers, narrow bottom-sheet Gemini 4 submenu, mid-switch resize, manual Switch Now hint & strict real-error trips', () => {
    // 1. Desktop (hidden) + compact (visible & enabled) dual switchers -> picks visible compact switcher
    {
      const { doc, win } = createEnv(null, { innerWidth: 780, innerHeight: 700 });
      const desktopHidden = doc.createElement('button', {
        className: 'gds-mode-switch-button',
        style: { display: 'none' },
        attrs: { 'data-test-id': 'bard-mode-menu-button' },
        text: '4 Hydrogen'
      });
      const compactVisible = doc.createElement('button', {
        className: 'input-area-switch',
        attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'menu' },
        text: 'Neon High'
      });
      compactVisible.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'keyboard_arrow_up' } }));
      doc.body.appendChild(desktopHidden);
      doc.body.appendChild(compactVisible);

      const picked = findModelSwitcherButton(doc, win, null, '4 Neon');
      assert.ok(picked && picked.el === compactVisible, 'Must pick visible responsive switcher when desktop & compact coexist');
      assert.strictEqual(picked.label, 'Neon High');
    }

    // 2. Narrow-screen Bottom Sheet with Gemini 4 two-line items + inline thinking level option
    {
      const { doc, win } = createEnv(null, { innerWidth: 480, innerHeight: 720 });
      let activeModel = 'Hydrogen';
      let activeLevel = 'Medium';
      let sheet = null;
      const switcherWrap = doc.createElement('bard-mode-switcher');
      const triggerBtn = doc.createElement('button', {
        attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'dialog', 'aria-label': '切换模型' },
        text: ''
      });
      triggerBtn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'expand_less' } }));
      switcherWrap.appendChild(triggerBtn);
      doc.body.appendChild(switcherWrap);

      const closeSheet = () => {
        if (sheet && sheet.parentNode) sheet.remove();
        sheet = null;
        triggerBtn.setAttribute('aria-expanded', 'false');
      };
      triggerBtn.addEventListener('click', () => {
        if (sheet) { closeSheet(); return; }
        triggerBtn.setAttribute('aria-expanded', 'true');
        sheet = doc.createElement('mat-bottom-sheet-container', {
          className: 'mat-bottom-sheet-container',
          attrs: { role: 'dialog' }
        });
        for (const item of [
          { desc: 'Everyday help', name: '4 Hydrogen', key: 'Hydrogen' },
          { desc: 'Deeper analysis', name: '4 Neon', key: 'Neon' }
        ]) {
          const btn = doc.createElement('button', {
            className: 'bard-mode-list-button',
            attrs: { role: 'menuitemradio', 'aria-checked': item.key === activeModel ? 'true' : 'false' }
          });
          btn.appendChild(doc.createElement('div', { className: 'mode-title', text: item.desc }));
          btn.appendChild(doc.createElement('div', { className: 'mode-desc', text: item.name }));
          btn.addEventListener('click', () => {
            activeModel = item.key;
            btn.setAttribute('aria-checked', 'true');
          });
          sheet.appendChild(btn);
        }
        for (const lvl of ['Low', 'Medium', 'High', 'XHigh']) {
          const lvlBtn = doc.createElement('button', {
            attrs: { role: 'radio', 'aria-checked': lvl === activeLevel ? 'true' : 'false' },
            text: lvl
          });
          lvlBtn.addEventListener('click', () => {
            activeLevel = lvl;
            closeSheet();
          });
          sheet.appendChild(lvlBtn);
        }
        doc.body.appendChild(sheet);
      });

      let now = 20000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { modelLockEnabled: true, preferredModel: '4 Neon', preferredThinkingLevel: 'XHigh' }
      });
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      now += 400;
      const rSel = engine.scanOnce();
      assert.strictEqual(rSel.action, 'model_switch_select');
      assert.strictEqual(rSel.model, '4 Neon');
      now += 600;
      const rLvl = engine.scanOnce();
      assert.strictEqual(rLvl.action, 'model_switch_thinking_level');
      assert.strictEqual(activeLevel, 'XHigh');
      now += 600;
      const rDone = engine.scanOnce();
      assert.strictEqual(rDone.action, 'model_switched');
      assert.strictEqual(sheet, null, 'Bottom sheet must close cleanly after switch');
    }

    // 3. Mid-switch resize (selecting & verifying) aborts safely with zero failure; manual Switch Now on narrow hidden gives gentle hint
    {
      const { doc, win } = createEnv(null, { innerWidth: 1280, innerHeight: 800 });
      const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });
      let now = 30000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { modelLockEnabled: true, preferredModel: 'Pro', maxModelSwitchRetries: 1, stopOnModelUnavailable: true }
      });

      // Start switching while wide
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      assert.ok(engine.modelGuard && engine.modelGuard.phase === 'selecting');

      // User suddenly narrows window mid-switch, hiding button & closing menu
      win.innerWidth = 640;
      win.visualViewport.width = 640;
      ui.triggerBtn.style.display = 'none';
      ui.closeMenu();
      engine.recordViewportResize();
      assert.strictEqual(engine.modelGuard, null, 'Mid-switch resize must cleanly abort auto switch');
      assert.strictEqual(engine.modelSwitchFailures, 0, 'Mid-switch resize must never increment failure count');
      assert.strictEqual(engine.circuitBreaker.tripped, false);

      // User manually clicks "🔄 立即切回" while button is hidden by narrow viewport -> gentle hint, NO red ERR breaker!
      now += 1000;
      const rManual = engine.forceModelCheckOrSwitch({ inspectOnly: false });
      assert.strictEqual(rManual.action, 'noop');
      assert.strictEqual(rManual.reason, 'model_switcher_hidden_narrow');
      assert.strictEqual(engine.circuitBreaker.tripped, false, 'Manual Switch Now on narrow hidden screen must NOT trip ERR breaker');
      assert.strictEqual(engine.modelDeferredNarrow, true);
      assert.ok(
        engine.logs.some((l) => {
          const txt = typeof l === 'string' ? l : (l && (l.message || l.text)) || '';
          return txt.includes('窗口过窄') || txt.includes('too narrow');
        })
      );

      // Auto-Allow STILL works right after manual narrow hint!
      const allowBtn = doc.createElement('button', { text: '始终允许' });
      doc.body.appendChild(allowBtn);
      now += 1000;
      assert.strictEqual(engine.scanOnce().action, 'clicked_allow');
    }

    // 4. Genuine missing switcher on wide desktop page (no narrow viewport, no resize, no hidden switcher in DOM) STILL trips model_unavailable!
    {
      const { doc, win } = createEnv(null, { innerWidth: 1440, innerHeight: 900 });
      let now = 80000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { modelLockEnabled: true, preferredModel: 'Pro', maxModelSwitchRetries: 1, stopOnModelUnavailable: true }
      });
      const rTrip = engine.scanOnce();
      assert.strictEqual(rTrip.action, 'tripped');
      assert.strictEqual(rTrip.reason, 'model_unavailable');
      assert.strictEqual(rTrip.detail, 'breakerReasonModelNoSwitcher');
    }
  });

  // =========================================================================
  // 18. Block Non-Model MCP Items (Desktop Commander), Stop Random Menu Popups & Page Action Toasts
  // =========================================================================
  test('v3.1.0 anti-pollution & no-random-popup: blocks Desktop Commander/MCP menus, auto-cleans v12 storage, and caches verified compact trigger', () => {
    // 1. mergeSettings & migrateStoredSettings (v11 -> v12) automatically purge corrupted "Desktop Commander" / "Desktop Composer"
    {
      const cleaned = D.mergeSettings({ preferredModel: 'Desktop Commander', preferredThinkingLevel: 'High' });
      assert.strictEqual(cleaned.preferredModel, '');
      assert.strictEqual(D.mergeSettings({ preferredModel: 'Desktop Composer' }).preferredModel, '');

      const mig = D.migrateStoredSettings({
        settingsVersion: 11,
        modelLockEnabled: true,
        preferredModel: 'Desktop Commander',
        preferredThinkingLevel: 'XHigh'
      });
      assert.strictEqual(mig.migrated, true);
      assert.strictEqual(mig.settings.settingsVersion, D.SETTINGS_VERSION);
      assert.strictEqual(mig.settings.preferredModel, '');
      assert.strictEqual(mig.settings.preferredThinkingLevel, '');
    }

    // 2. Trusted click on "Desktop Commander" inside a generic MCP Tools [role="menu"] MUST NOT be extracted or recorded!
    {
      const { doc, win } = createEnv();
      const toolsMenu = doc.createElement('div', {
        className: 'cdk-overlay-pane mat-mdc-menu-panel',
        attrs: { role: 'menu' }
      });
      const dcBtn = doc.createElement('button', {
        className: 'mat-mdc-menu-item',
        attrs: { role: 'menuitem' },
        text: 'Desktop Commander'
      });
      const wsBtn = doc.createElement('button', {
        className: 'mat-mdc-menu-item',
        attrs: { role: 'menuitem' },
        text: 'Google Workspace'
      });
      toolsMenu.appendChild(dcBtn);
      toolsMenu.appendChild(wsBtn);
      doc.body.appendChild(toolsMenu);

      assert.strictEqual(
        extractUserSelectedModelFromEvent({ isTrusted: true, target: dcBtn }, doc, win),
        null,
        'Desktop Commander inside Tools menu must NEVER self-match as a model'
      );
      assert.strictEqual(
        extractUserSelectedModelFromEvent({ isTrusted: true, target: wsBtn }, doc, win),
        null,
        'Google Workspace inside Tools menu must NEVER be extracted as a model'
      );

      const engine = new GmahEngine({
        doc,
        win,
        settings: { modelLockEnabled: true, preferredModel: '4 Neon' }
      });
      assert.strictEqual(engine.recordUserSelectedModel('Desktop Commander'), false);
      assert.strictEqual(engine.recordUserSelectedModel('Desktop Composer'), false);
      assert.strictEqual(engine.recordUserSelectedModel('Random Tool Name'), false);
      assert.strictEqual(engine.settings.preferredModel, '4 Neon', 'Existing preferredModel must remain untouched');
    }

    // 3. Compact/icon-only trigger verified once in a conversation stays cached beyond 15s (e.g. +5 minutes) -> NO random menu popup!
    {
      const { doc, win } = createEnv(null, { innerWidth: 375, innerHeight: 667 });
      const ui = mountGeminiModelSwitcher(doc, { layout: 'mobile_icon', initialModel: 'Pro' });
      let now = 10000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { modelLockEnabled: true, preferredModel: 'Pro', autoContinue: false }
      });

      // Initial verification opens menu once and closes it
      assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
      now += 400;
      assert.strictEqual(engine.scanOnce().action, 'model_verified');
      assert.strictEqual(ui.isMenuOpen(), false);
      const clicksAfterVerify = ui.triggerBtn.clickCount;

      // Advance 60s and 300s -> MUST NOT randomly open model menu again!
      now += 60000;
      assert.strictEqual(engine.scanOnce().action, 'noop');
      now += 240000;
      assert.strictEqual(engine.scanOnce().action, 'noop');
      assert.strictEqual(ui.triggerBtn.clickCount, clicksAfterVerify, 'Must never randomly reopen model menu after verification');
      assert.strictEqual(ui.isMenuOpen(), false);
    }
  });

  test('v3.1.0 page action toasts: emits clear notifications on Continue, Allow, Model Switch & Breaker, and renders safely in HUD', () => {
    const { doc, win } = createEnv();
    const ui = mountGeminiModelSwitcher(doc, { layout: 'composer', initialModel: 'Fast' });
    const turn = doc.createElement('model-response', { text: 'Step 1 done. Shall I continue?' });
    doc.body.appendChild(turn);

    const toasts = [];
    let now = 50000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        enabled: true,
        autoAllow: true,
        autoContinue: true,
        humanPacingEnabled: false,
        idleSettleMs: 1000,
        modelLockEnabled: true,
        preferredModel: 'Pro'
      },
      onActionToast: (payload) => toasts.push(payload)
    });

    // 1. Model switch Fast -> Pro emits a success toast
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_select');
    now += 600;
    assert.strictEqual(engine.scanOnce().action, 'model_switched');
    assert.ok(
      toasts.some((t) => t.tone === 'success' && t.title.includes('Pro')),
      'Model switch completion must emit a success toast'
    );

    // 2. Auto-Allow emits a toast
    const allowBtn = doc.createElement('button', { text: '始终允许' });
    doc.body.appendChild(allowBtn);
    now += 2000;
    assert.strictEqual(engine.scanOnce().action, 'clicked_allow');
    assert.ok(
      toasts.some((t) => t.title.includes('允许') || t.title.includes('Allowed')),
      'Auto-Allow must emit a toast'
    );
    allowBtn.remove();

    // 3. Auto-Continue emits a toast with count
    const contBtn = doc.createElement('button', { className: 'follow-up-chip', text: '继续' });
    doc.body.appendChild(contBtn);
    now += 2000;
    assert.strictEqual(engine.scanOnce().action, 'clicked_continue');
    assert.ok(
      toasts.some((t) => t.title.includes('继续') && t.title.includes('1/10')),
      'Auto-Continue must emit a clear toast with step progress'
    );

    // 4. HUD showToast renders into #gmah-toast-stack without innerHTML and cleans up on unmount
    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;
    try {
      const hud = createHud({});
      hud.mount();
      hud.update(engine.getState());
      hud.showToast({ title: '▶️ 已自动点击继续 (1/10)', detail: '已点击「继续」', tone: 'info', durationMs: 60000 });
      const stack = doc.getElementById('gmah-toast-stack');
      assert.ok(stack, 'HUD showToast must mount #gmah-toast-stack');
      assert.strictEqual(stack.children.length, 1);
      assert.ok(stack.children[0].textContent.includes('已自动点击继续'));
      hud.unmount();
      assert.strictEqual(doc.getElementById('gmah-toast-stack'), null, 'HUD unmount must remove toast stack cleanly');
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }
    void ui;
  });

  test('v3.1.0 thinking level display & reliable enforcement: HUD pill shows model + level, and pill without level text still switches to High', () => {
    // 1. Gemini pill shows ONLY "4 Neon" (no thinking level in pill text) & menu items lack aria-checked ->
    //    setting preferredThinkingLevel='High' MUST open menu, open "Thinking level ▸" with descriptive options ("High (Recommended)"), click High, and NOT loop!
    const { doc, win } = createEnv();
    let activeLevel = 'Medium';
    let mainMenu = null;
    let subMenu = null;

    const wrap = doc.createElement('bard-mode-switcher');
    const triggerBtn = doc.createElement('button', {
      attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'menu' },
      text: '4 Neon'
    });
    wrap.appendChild(triggerBtn);
    doc.body.appendChild(wrap);

    const closeAll = () => {
      if (subMenu && subMenu.parentNode) subMenu.remove();
      if (mainMenu && mainMenu.parentNode) mainMenu.remove();
      subMenu = null;
      mainMenu = null;
      triggerBtn.setAttribute('aria-expanded', 'false');
    };

    const openSubmenu = (subTriggerBtn) => {
      if (subMenu && subMenu.parentNode) subMenu.remove();
      subMenu = doc.createElement('div', {
        id: 'desc-thinking-sub',
        className: 'mat-mdc-menu-panel',
        attrs: { role: 'menu' }
      });
      subTriggerBtn.setAttribute('aria-controls', 'desc-thinking-sub');
      const levelEntries = [
        { key: 'Low', label: 'Low (Faster)' },
        { key: 'Medium', label: 'Medium (Balanced)' },
        { key: 'High', label: 'High (Recommended)' },
        { key: 'XHigh', label: 'XHigh (Max)' }
      ];
      for (const entry of levelEntries) {
        const b = doc.createElement('button', {
          className: 'mat-mdc-menu-item',
          attrs: { role: 'menuitemradio', 'aria-checked': entry.key === activeLevel ? 'true' : 'false' },
          text: entry.label
        });
        b.addEventListener('click', () => {
          activeLevel = entry.key;
          closeAll();
        });
        subMenu.appendChild(b);
      }
      doc.body.appendChild(subMenu);
    };

    const openMain = () => {
      closeAll();
      triggerBtn.setAttribute('aria-expanded', 'true');
      mainMenu = doc.createElement('bard-mode-switcher-menu', {
        className: 'mat-mdc-menu-panel',
        attrs: { role: 'menu' }
      });
      // Intentionally omit aria-checked on model items to verify trigger-label fallback!
      const mBtn = doc.createElement('button', {
        className: 'mat-mdc-menu-item bard-mode-list-button',
        attrs: { role: 'menuitem' }
      });
      mBtn.appendChild(doc.createElement('div', { className: 'mode-title', text: 'Deeper analysis' }));
      mBtn.appendChild(doc.createElement('div', { className: 'mode-desc', text: '4 Neon' }));
      mainMenu.appendChild(mBtn);

      const subTrig = doc.createElement('button', {
        className: 'mat-mdc-menu-item mat-mdc-menu-item-submenu-trigger',
        attrs: { role: 'menuitem', 'aria-haspopup': 'menu' },
        text: `Thinking level · ${activeLevel}`
      });
      subTrig.addEventListener('click', () => openSubmenu(subTrig));
      mainMenu.appendChild(subTrig);
      doc.body.appendChild(mainMenu);
    };

    triggerBtn.addEventListener('click', () => {
      if (mainMenu) closeAll();
      else openMain();
    });

    const toasts = [];
    let now = 300000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        enabled: true,
        autoContinue: false,
        modelLockEnabled: true,
        preferredModel: '4 Neon',
        preferredThinkingLevel: 'High'
      },
      onActionToast: (t) => toasts.push(t)
    });

    // Must open menu even though trigger text "4 Neon" has no thinking level text yet!
    const rOpen = engine.scanOnce();
    assert.strictEqual(rOpen.action, 'model_switch_open', 'Must open menu to enforce High when pill omits thinking level');
    now += 400;
    const rSub = engine.scanOnce();
    assert.strictEqual(rSub.action, 'model_switch_thinking_open', 'Must recognize active model via trigger and open Thinking level submenu');
    now += 400;
    const rPick = engine.scanOnce();
    assert.strictEqual(rPick.action, 'model_switch_thinking_level', 'Must recognize descriptive thinking-level options like "High (Recommended)"');
    assert.strictEqual(activeLevel, 'High');
    now += 600;
    const rDone = engine.scanOnce();
    assert.strictEqual(rDone.action, 'model_switched');
    assert.strictEqual(engine.detectedThinkingLevel, 'High');
    assert.ok(
      toasts.some((t) => t.title.includes('High')),
      'Model switch toast must include applied thinking level'
    );

    // Subsequent scans must NOT reopen menu once High is verified!
    const clicksAfter = triggerBtn.clickCount;
    now += 60000;
    assert.strictEqual(engine.scanOnce().action, 'noop');
    assert.strictEqual(triggerBtn.clickCount, clicksAfter, 'Must not reopen menu after thinking level is verified');

    // 2. HUD btnModelPick & model panel status bar display both model AND thinking level!
    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;
    try {
      const hud = createHud({});
      hud.mount();
      hud.update(engine.getState());
      const pickBtn = doc.querySelector('.gmah-model-pick');
      assert.ok(pickBtn, 'HUD must render .gmah-model-pick pill');
      assert.strictEqual(pickBtn.textContent, '4 Neon · High', 'HUD model pill must show both model name and thinking level');

      // Open model panel -> status bar also shows "4 Neon · High"
      hud.setActivePanel('model');
      const stateBar = doc.querySelector('.gmah-model-state');
      assert.ok(stateBar && stateBar.textContent.includes('4 Neon · High'), 'HUD model panel status bar must include thinking level');

      // Long model name + XHigh compacts cleanly ("Hydrogen · XHigh") while keeping full level visible
      engine.updateSettings({ preferredModel: '4 Hydrogen', preferredThinkingLevel: 'XHigh' }, false);
      hud.update(engine.getState());
      assert.strictEqual(pickBtn.textContent, 'Hydrogen · XHigh');
      assert.ok(pickBtn.title.includes('4 Hydrogen · XHigh'));

      // Auto hides thinking level cleanly
      engine.updateSettings({ preferredModel: 'Auto', preferredThinkingLevel: 'High' }, false);
      hud.update(engine.getState());
      assert.strictEqual(pickBtn.textContent, 'Auto');

      hud.unmount();
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }
  });

  // =========================================================================
  // 19. 4 Helium + Dynamic Accurate Model Discovery & Anti-Pollution Sync
  // =========================================================================
  test('new model 4 Helium & future codename matching: presets, aliases, thinking levels, badge stripping & cross-model isolation', () => {
    // 1. 4 Helium is included in curated presets and supports full Low..XHigh thinking levels
    assert.ok(D.MODEL_PRESETS.includes('4 Helium'), 'MODEL_PRESETS must include 4 Helium');
    assert.deepStrictEqual(D.getSupportedThinkingLevels('4 Helium'), ['Low', 'Medium', 'High', 'XHigh']);
    assert.deepStrictEqual(D.getSupportedThinkingLevels('4 Neon'), ['Low', 'Medium', 'High', 'XHigh']);
    assert.deepStrictEqual(D.getSupportedThinkingLevels('4 Carbon'), ['Low', 'Medium', 'High']);
    assert.deepStrictEqual(D.getSupportedThinkingLevels('Auto'), []);

    // 2. 4 Helium alias matching & strict isolation from other Gemini 4 models
    assert.ok(D.isModelNameMatch('Gemini 4 Helium', '4 Helium'));
    assert.ok(D.isModelNameMatch('Helium High', '4 Helium'));
    assert.ok(D.isModelNameMatch('4-Helium', '4 Helium'));
    assert.strictEqual(D.canonicalizeModelName('4 Helium NEW'), '4 Helium');
    assert.strictEqual(D.canonicalizeModelName('Helium XHigh'), '4 Helium');
    assert.strictEqual(D.isModelNameMatch('4 Hydrogen', '4 Helium'), false);
    assert.strictEqual(D.isModelNameMatch('4 Neon', '4 Helium'), false);

    // 3. Generic future version+codename models work without hardcoding (e.g. 4 Krypton, 5 Nova, 5 Alpha)
    assert.strictEqual(D.isRecognizedModelName('4 Krypton'), true);
    assert.strictEqual(D.isRecognizedModelName('5 Nova'), true);
    assert.strictEqual(D.isRecognizedModelName('5 Alpha'), true, 'Badge stripping must NOT strip "Alpha" when only bare digits remain');
    assert.strictEqual(D.canonicalizeModelName('5 Alpha'), '5 Alpha');
    assert.strictEqual(D.canonicalizeModelName('Gemini 4 Krypton (New)'), '4 Krypton');
    assert.strictEqual(D.canonicalizeModelName('4 Krypton High'), '4 Krypton');
    assert.ok(D.isModelNameMatch('Krypton High', '4 Krypton'), 'Trigger pill "Krypton High" must match target "4 Krypton"');
    assert.ok(D.isModelNameMatch('4 Krypton', 'Krypton'), 'Menu item "4 Krypton" must match target "Krypton"');
    assert.strictEqual(D.isModelNameMatch('5 Krypton', '4 Krypton'), false, 'Different major versions must NOT false-match');
    assert.deepStrictEqual(D.getSupportedThinkingLevels('4 Krypton'), ['Low', 'Medium', 'High', 'XHigh']);

    // 4. Numbered non-model phrases & garbage are strictly rejected
    assert.strictEqual(D.isRecognizedModelName('4 Steps'), false);
    assert.strictEqual(D.isRecognizedModelName('3 Options'), false);
    assert.strictEqual(D.isPlausibleDiscoveredModelLabel('4 Steps'), false);
    assert.strictEqual(D.isPlausibleDiscoveredModelLabel('3 Options'), false);
    assert.strictEqual(D.isPlausibleDiscoveredModelLabel('Desktop Commander'), false);
    assert.strictEqual(D.isPlausibleDiscoveredModelLabel('\uE5CF garbled_junk'), false);
    assert.strictEqual(D.isPlausibleDiscoveredModelLabel('Upgrade to Google AI Pro'), false);
    assert.strictEqual(D.isPlausibleDiscoveredModelLabel('Thinking level'), false);
    assert.strictEqual(D.isPlausibleDiscoveredModelLabel('XHigh'), false);

    // 5. sanitizeDiscoveredModels + resolveSelectableModels deduplicate, strip noise, and fall back safely
    const cleaned = D.sanitizeDiscoveredModels([
      'Auto',
      '4 Hydrogen NEW',
      '4 Helium (Beta)',
      '4 Neon High',
      '4 Krypton',
      '\uE5CF keyboard_arrow_down',
      'Desktop Commander',
      'Deeper analysis',
      '4 neon'
    ]);
    assert.deepStrictEqual(cleaned, ['Auto', '4 Hydrogen', '4 Helium', '4 Neon', '4 Krypton']);

    const liveRes = D.resolveSelectableModels(cleaned, '4 Helium');
    assert.strictEqual(liveRes.isLive, true);
    assert.deepStrictEqual(liveRes.models, ['Auto', '4 Hydrogen', '4 Helium', '4 Neon', '4 Krypton']);

    const fallbackRes = D.resolveSelectableModels(['\uE5CF junk', 'Desktop Commander'], '4 Krypton');
    assert.strictEqual(fallbackRes.isLive, false);
    assert.ok(fallbackRes.models.includes('4 Helium'));
    assert.ok(fallbackRes.models.includes('4 Krypton'), 'Newly detected model from trigger is merged into preset fallback');
    assert.strictEqual(fallbackRes.models.some((m) => m.includes('Desktop Commander') || m.includes('junk')), false);
  });

  test('accurate auto-discovery: two-line menu + NEW badges + sibling consensus + icon isolation + HUD/Popup live sync & switching', () => {
    const { doc, win } = createEnv(`${GEMINI_ORIGIN}/app/dynamic-models`);
    let activeModel = 'Hydrogen';
    let activeLevel = 'High';
    let menuEl = null;

    const switcherWrap = doc.createElement('bard-mode-switcher');
    const triggerBtn = doc.createElement('button', {
      className: 'input-area-switch',
      attrs: { 'data-test-id': 'bard-mode-menu-button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
      text: `${activeModel} ${activeLevel}`
    });
    switcherWrap.appendChild(triggerBtn);
    doc.body.appendChild(switcherWrap);

    const closeMenu = () => {
      if (menuEl && menuEl.parentNode) menuEl.remove();
      menuEl = null;
      triggerBtn.setAttribute('aria-expanded', 'false');
    };

    const items = [
      { line1: 'Auto', line2: 'Adapts to your needs', badge: '', key: 'Auto', pill: 'Auto', locked: false },
      { line1: 'Everyday help', line2: '4 Hydrogen', badge: '', key: 'Hydrogen', pill: 'Hydrogen', locked: false },
      { line1: 'Fast & capable', line2: '4 Helium', badge: 'NEW', key: 'Helium', pill: 'Helium', locked: false },
      { line1: 'Deeper analysis', line2: '4 Neon', badge: '', key: 'Neon', pill: 'Neon', locked: false },
      { line1: 'Brand-new frontier reasoning', line2: '4 Krypton', badge: 'Beta', key: 'Krypton', pill: 'Krypton', locked: false },
      { line1: 'Experimental agentic mode', line2: 'Orion', badge: 'NEW', key: 'Orion', pill: 'Orion', locked: false },
      { line1: 'Code & complex work', line2: '4 Carbon', badge: '', key: 'Carbon', pill: 'Carbon', locked: true }
    ];

    const openMenu = () => {
      closeMenu();
      triggerBtn.setAttribute('aria-expanded', 'true');
      menuEl = doc.createElement('bard-mode-switcher-menu', {
        className: 'mat-mdc-menu-panel',
        attrs: { role: 'menu' }
      });
      for (const item of items) {
        const isSel = item.key === activeModel;
        const btn = doc.createElement('button', {
          className: 'mat-mdc-menu-item bard-mode-list-button',
          attrs: {
            role: 'menuitemradio',
            'aria-checked': isSel ? 'true' : 'false',
            'aria-disabled': item.locked ? 'true' : 'false'
          }
        });
        btn.appendChild(doc.createElement('div', { className: 'mode-title', text: item.line1 }));
        btn.appendChild(doc.createElement('div', { className: 'mode-desc', text: item.line2 }));
        if (item.badge) {
          btn.appendChild(doc.createElement('span', { className: 'new-badge', text: item.badge }));
        }
        if (isSel) {
          btn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'check' }, text: 'check' }));
        }
        if (item.locked) {
          btn.appendChild(doc.createElement('mat-icon', { attrs: { fonticon: 'lock' }, text: 'lock' }));
        }
        btn.addEventListener('click', () => {
          if (item.locked) return;
          activeModel = item.key;
          triggerBtn.textContent = item.pill === 'Auto' ? 'Auto' : `${item.pill} ${activeLevel}`;
          closeMenu();
        });
        menuEl.appendChild(btn);
      }
      const subTrig = doc.createElement('button', {
        className: 'mat-mdc-menu-item mat-mdc-menu-item-submenu-trigger',
        attrs: { role: 'menuitem', 'aria-haspopup': 'menu' },
        text: 'Thinking level'
      });
      menuEl.appendChild(subTrig);
      const upsell = doc.createElement('button', {
        className: 'mat-mdc-menu-item',
        attrs: { role: 'menuitem' },
        text: 'Upgrade to Google AI Ultra'
      });
      menuEl.appendChild(upsell);
      doc.body.appendChild(menuEl);
    };

    triggerBtn.addEventListener('click', () => {
      if (menuEl) closeMenu();
      else openMenu();
    });

    const savedCatalogs = [];
    let now = 700000;
    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: {
        enabled: true,
        autoContinue: false,
        modelLockEnabled: true,
        preferredModel: ''
      },
      onDiscoveredModelsSave: (list) => savedCatalogs.push(list)
    });

    // 1. On-demand inspectOnly detection opens menu, extracts ALL 7 models cleanly (including 4 Helium,
    //    4 Krypton, and sibling-consensus unknown codename "Orion"), strips badges/icons/Thinking level/Upsell,
    //    persists them, and closes menu cleanly.
    const rInspectOpen = engine.forceModelCheckOrSwitch({ inspectOnly: true });
    assert.strictEqual(rInspectOpen.action, 'model_switch_open');
    assert.ok(menuEl && menuEl.isConnected);
    now += 400;
    const rDetected = engine.scanOnce();
    assert.strictEqual(rDetected.action, 'model_detected');
    assert.strictEqual(menuEl, null, 'Menu must close cleanly after inspectOnly detection');
    assert.deepStrictEqual(engine.availableModels, [
      'Auto',
      '4 Hydrogen',
      '4 Helium',
      '4 Neon',
      '4 Krypton',
      'Orion',
      '4 Carbon'
    ]);
    assert.strictEqual(savedCatalogs.length, 1);
    assert.deepStrictEqual(savedCatalogs[0], engine.availableModels);

    // 2. Trusted user click on brand-new unknown codename "Orion" inside native menu captures both catalog & selection
    openMenu();
    const orionBtn = menuEl.querySelectorAll('button').find((b) => b.textContent.includes('Orion'));
    assert.ok(orionBtn);
    const verifiedOpts = extractVerifiedModelMenuOptionsFromEvent({ isTrusted: true, target: orionBtn }, doc, win);
    assert.ok(Array.isArray(verifiedOpts) && verifiedOpts.some((o) => o.title === 'Orion'));
    const pickedOrion = extractUserSelectedModelFromEvent({ isTrusted: true, target: orionBtn }, doc, win);
    assert.strictEqual(pickedOrion, 'Orion');
    assert.strictEqual(engine.recordUserSelectedModel(pickedOrion, { fromVerifiedMenu: true }), true);
    assert.strictEqual(engine.settings.preferredModel, 'Orion');
    closeMenu();

    // 3. Auto-switch cleanly switches from Hydrogen -> newly discovered future model "4 Krypton"
    engine.updateChatOverride({ preferredModel: '4 Krypton' }, false);
    now += 5000;
    assert.strictEqual(engine.scanOnce().action, 'model_switch_open');
    now += 400;
    const rSelKrypton = engine.scanOnce();
    assert.strictEqual(rSelKrypton.action, 'model_switch_select');
    assert.strictEqual(rSelKrypton.model, '4 Krypton');
    assert.strictEqual(activeModel, 'Krypton');
    now += 600;
    const rDoneKrypton = engine.scanOnce();
    assert.strictEqual(rDoneKrypton.action, 'model_switched');

    // 4. HUD model panel renders live discovered chips + Detect button & invokes onDetectModels
    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;
    try {
      let hudDetectCalls = 0;
      let hudSelectedModel = '';
      const hud = createHud({
        onDetectModels: () => { hudDetectCalls += 1; },
        onSetPreferredModel: (m) => { hudSelectedModel = m; }
      });
      const rootEl = hud.mount();
      hud.update(engine.getState());
      hud.setActivePanel('model');
      const hudChips = rootEl.querySelectorAll('.gmah-model-chip');
      assert.deepStrictEqual(hudChips.map((c) => c.textContent), engine.availableModels);
      const detectBtn = rootEl.querySelector('.gmah-model-detect');
      assert.ok(detectBtn, 'HUD model panel must render Detect refresh button');
      detectBtn.click();
      assert.strictEqual(hudDetectCalls, 1);
      hudChips.find((c) => c.textContent === '4 Helium').click();
      assert.strictEqual(hudSelectedModel, '4 Helium');
      hud.unmount();
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }

    // 5. Popup loads persisted discovered models, shows live badge, and triggers GMAH_DETECT_MODELS on click
    const pEnv = createEnv();
    for (const id of [
      'enabled', 'modelLockEnabled', 'preferredModel', 'modelPresetChips',
      'modelListSourceBadge', 'thinkingLevelChips', 'btnDetectModels', 'btnSwitchModelNow', 'toast'
    ]) {
      const tag = id.startsWith('btn') ? 'button' : (id === 'preferredModel' || id === 'enabled' || id === 'modelLockEnabled' ? 'input' : 'div');
      pEnv.doc.body.appendChild(pEnv.doc.createElement(tag, { id }));
    }

    const popupMsgs = [];
    const mockPopupChrome = {
      runtime: { lastError: null },
      storage: {
        local: {
          get: (_k, cb) => cb({
            [D.STORAGE_KEY]: D.mergeSettings({ preferredModel: '4 Helium' }),
            [D.DISCOVERED_MODELS_KEY]: ['Auto', '4 Hydrogen', '4 Helium', '4 Krypton']
          }),
          set: (_v, cb) => { if (cb) cb(); }
        }
      },
      tabs: {
        query: (_q, cb) => cb([{ id: 1, active: true, highlighted: true, windowId: 1 }]),
        sendMessage: (_id, msg, cb) => {
          popupMsgs.push(msg);
          if (msg.type === 'GMAH_DETECT_MODELS') {
            cb({
              ok: true,
              result: {
                action: 'model_detected',
                models: ['Auto', '4 Hydrogen', '4 Helium', '4 Neon', '4 Krypton', 'Orion']
              },
              state: {
                settings: D.mergeSettings({ preferredModel: '4 Helium' }),
                detectedModel: '4 Helium',
                availableModels: ['Auto', '4 Hydrogen', '4 Helium', '4 Neon', '4 Krypton', 'Orion'],
                circuitBreaker: { tripped: false }
              }
            });
            return;
          }
          cb({
            ok: true,
            state: {
              settings: D.mergeSettings({ preferredModel: '4 Helium' }),
              detectedModel: '4 Helium',
              availableModels: [],
              circuitBreaker: { tripped: false }
            }
          });
        }
      }
    };

    const popup = createPopupController(pEnv.doc, mockPopupChrome);
    popup.init();
    const initChips = pEnv.doc.getElementById('modelPresetChips').querySelectorAll('.model-chip');
    assert.deepStrictEqual(
      initChips.map((c) => c.textContent),
      ['Auto', '4 Hydrogen', '4 Helium', '4 Krypton'],
      'Popup restores persisted discovered models even when tab availableModels is empty'
    );
    assert.ok(pEnv.doc.getElementById('modelListSourceBadge').className.includes('ok'));

    pEnv.doc.getElementById('btnDetectModels').click();
    assert.ok(popupMsgs.some((m) => m.type === 'GMAH_DETECT_MODELS'));
    const refreshedChips = pEnv.doc.getElementById('modelPresetChips').querySelectorAll('.model-chip');
    assert.deepStrictEqual(
      refreshedChips.map((c) => c.textContent),
      ['Auto', '4 Hydrogen', '4 Helium', '4 Neon', '4 Krypton', 'Orion']
    );
  });

  // =========================================================================
  // 20. Per-Chat Model Pinning, Multi-Tab /app Isolation & Protected Eviction
  // =========================================================================
  test('per-chat model lock stability: explicit pinning survives global changes, /app drafts stay tab-local, Gem chats migrate & active chat is never evicted', () => {
    // 1. Explicitly pinning a model equal to current global default survives later global default changes!
    {
      const { doc, win } = createEnv(`${GEMINI_ORIGIN}/app/chat-pin-1`);
      let now = 100000;
      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          modelLockEnabled: true,
          preferredModel: '4 Hydrogen',
          preferredThinkingLevel: 'High'
        }
      });

      // User explicitly sets THIS chat to '4 Hydrogen' + 'High' (same as current global)
      engine.updateChatOverride({ preferredModel: '4 Hydrogen', preferredThinkingLevel: 'High' }, true);
      assert.strictEqual(engine.chatOverrides['chat:chat-pin-1'].preferredModel, '4 Hydrogen');
      assert.strictEqual(engine.chatOverrides['chat:chat-pin-1'].preferredThinkingLevel, 'High');

      // Later user changes Global default to '4 Neon' + 'Medium' -> Chat 1 MUST stay pinned to '4 Hydrogen' + 'High'!
      engine.updateSettings({ preferredModel: '4 Neon', preferredThinkingLevel: 'Medium' }, false);
      assert.strictEqual(engine.settings.preferredModel, '4 Hydrogen', 'Pinned chat must NOT drift to new global default model');
      assert.strictEqual(engine.settings.preferredThinkingLevel, 'High', 'Pinned chat must NOT drift to new global thinking level');

      // An untouched new chat cleanly inherits the updated Global default ('4 Neon' + 'Medium')
      win.location.href = `${GEMINI_ORIGIN}/app/chat-fresh-2`;
      engine.onConversationChange(win.location.href);
      assert.strictEqual(engine.settings.preferredModel, '4 Neon');
      assert.strictEqual(engine.settings.preferredThinkingLevel, 'Medium');
    }

    // 2. Multi-tab /app landing isolation: Tab 1's /app draft stays strictly tab-local, never leaks to Tab 2,
    //    never gets wiped by Tab 2's storage updates, and migrates to /app/<newId> on first message!
    {
      const env1 = createEnv(`${GEMINI_ORIGIN}/app`);
      const env2 = createEnv(`${GEMINI_ORIGIN}/app`);
      let sharedOverrides = {};
      let tab1Saves = [];
      let now = 200000;

      const tab1 = new GmahEngine({
        doc: env1.doc,
        win: env1.win,
        now: () => now,
        settings: { enabled: true, modelLockEnabled: true, preferredModel: '4 Neon' },
        onChatOverridesSave: (map, meta) => {
          tab1Saves.push({ map: JSON.parse(JSON.stringify(map)), meta });
          if (meta && meta.conversationKey && meta.conversationKey !== 'landing') {
            sharedOverrides = Object.assign({}, sharedOverrides, { [meta.conversationKey]: meta.override });
          }
        }
      });

      // Tab 1 on /app picks '4 Helium' -> stays tab-local, NOT written to shared storage!
      tab1.updateChatOverride({ preferredModel: '4 Helium', preferredThinkingLevel: 'XHigh' }, true);
      assert.strictEqual(tab1.settings.preferredModel, '4 Helium');
      assert.strictEqual(tab1Saves.length, 0, 'Ephemeral /app landing draft must NOT write to shared cross-tab storage');
      assert.strictEqual(sharedOverrides.landing, undefined);

      // Tab 2 opens /app from shared storage -> cleanly uses Global default '4 Neon'
      const tab2 = new GmahEngine({
        doc: env2.doc,
        win: env2.win,
        now: () => now,
        settings: { enabled: true, modelLockEnabled: true, preferredModel: '4 Neon' },
        chatOverrides: sharedOverrides
      });
      assert.strictEqual(tab2.settings.preferredModel, '4 Neon', 'New /app tab must use Global default, not Tab 1 draft');

      // Tab 2 writes an unrelated chat override & broadcasts storage.onChanged -> Tab 1's local /app draft MUST survive!
      sharedOverrides['chat:otherTabChat'] = { preferredModel: '4 Carbon', updatedAt: now + 100 };
      tab1.setChatOverridesMap(sharedOverrides);
      assert.strictEqual(tab1.settings.preferredModel, '4 Helium', 'Cross-tab storage sync must NOT wipe Tab 1 local /app draft');
      assert.strictEqual(tab1.settings.preferredThinkingLevel, 'XHigh');

      // Tab 1 sends its first message -> /app/chat-t1 -> migrates local draft to persisted 'chat:chat-t1'!
      env1.win.location.href = `${GEMINI_ORIGIN}/app/chat-t1`;
      tab1.onConversationChange(env1.win.location.href);
      assert.strictEqual(tab1.conversationKey, 'chat:chat-t1');
      assert.strictEqual(tab1.settings.preferredModel, '4 Helium');
      assert.strictEqual(tab1.settings.preferredThinkingLevel, 'XHigh');
      assert.strictEqual(tab1.chatOverrides.landing, undefined);
      assert.strictEqual(tab1Saves.length, 1);
      assert.strictEqual(tab1Saves[0].meta.conversationKey, 'chat:chat-t1');
      assert.strictEqual(tab1Saves[0].meta.override.preferredModel, '4 Helium');
    }

    // 3. Gem fresh chat migration (/gem/<gemId> -> /gem/<gemId>/<chatId>)
    {
      const { doc, win } = createEnv(`${GEMINI_ORIGIN}/gem/coding-bot`);
      let lastMeta = null;
      const engine = new GmahEngine({
        doc,
        win,
        settings: { enabled: true, modelLockEnabled: true, preferredModel: '4 Neon' },
        onChatOverridesSave: (_map, meta) => { lastMeta = meta; }
      });
      engine.updateChatOverride({ preferredModel: '4 Carbon' }, true);
      assert.strictEqual(engine.conversationKey, 'gem:coding-bot');
      win.location.href = `${GEMINI_ORIGIN}/gem/coding-bot/thread-77`;
      engine.onConversationChange(win.location.href);
      assert.strictEqual(engine.conversationKey, 'gem:coding-bot:thread-77');
      assert.strictEqual(engine.settings.preferredModel, '4 Carbon');
      assert.strictEqual(lastMeta.conversationKey, 'gem:coding-bot:thread-77');
      assert.strictEqual(lastMeta.removedKey, 'gem:coding-bot');
    }

    // 4. Protected key eviction guard (>250 overrides never evicts active conversation) + pruneFields precision + dialog menu capture
    {
      const huge = {};
      huge['chat:active-old'] = { preferredModel: '4 Helium', updatedAt: 1 };
      for (let i = 0; i < 280; i++) {
        huge[`chat:newer-${i}`] = { preferredModel: '4 Carbon', updatedAt: 1000 + i };
      }
      const sanitized = D.sanitizeChatOverridesMap(huge, undefined, 'chat:active-old');
      assert.strictEqual(Object.keys(sanitized).length, D.MAX_CHAT_OVERRIDES);
      assert.ok(sanitized['chat:active-old'], 'Active conversation override must NEVER be evicted by LRU cap');
      assert.strictEqual(sanitized['chat:active-old'].preferredModel, '4 Helium');

      // Global disable passes targeted pruneFields metadata (never blind full-map overwrite)
      const { doc, win } = createEnv(`${GEMINI_ORIGIN}/app/prune-check`);
      let pruneMeta = null;
      const engine = new GmahEngine({
        doc,
        win,
        settings: { enabled: true, silentAudioKeepalive: true, modelLockEnabled: true, preferredModel: '4 Neon' },
        chatOverrides: {
          'chat:prune-check': { silentAudioKeepalive: true, preferredModel: '4 Helium', updatedAt: 500 }
        },
        onChatOverridesSave: (_m, meta) => { pruneMeta = meta; }
      });
      engine.updateSettings({ silentAudioKeepalive: false }, true);
      assert.ok(pruneMeta && Array.isArray(pruneMeta.pruneFields) && pruneMeta.pruneFields.includes('silentAudioKeepalive'));
      assert.strictEqual(engine.settings.preferredModel, '4 Helium', 'Pruning silentAudioKeepalive must preserve per-chat preferredModel');

      // Dialog-hosted model menu (mat-dialog-container / role="dialog") is captured cleanly
      const dialog = doc.createElement('mat-dialog-container', { attrs: { role: 'dialog' } });
      const opt1 = doc.createElement('button', { attrs: { role: 'menuitemradio' }, text: '4 Hydrogen' });
      const opt2 = doc.createElement('button', { attrs: { role: 'menuitemradio' }, text: '4 Helium' });
      dialog.appendChild(opt1);
      dialog.appendChild(opt2);
      doc.body.appendChild(dialog);
      assert.strictEqual(extractUserSelectedModelFromEvent({ isTrusted: true, target: opt2 }, doc, win), '4 Helium');
    }
  });
}

module.exports = { runTests };
