'use strict';

const assert = require('assert');
const D = require('../defaults.js');
const {
  GmahEngine,
  computeResponseFingerprint,
  computeContentFingerprint,
  isLatestTurnEmpty,
  countUnproductiveTrailingContinues,
  hasConsecutiveDuplicateUserQuery,
  isFollowUpRecommendationCard,
  detectHighRiskAction
} = require('../content.js');
const { mainWorldClickByToken, mainWorldFillPromptByToken } = require('../background.js');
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
    const segs = part.trim().split(/\s+(?![^\[]*\])/).filter(Boolean);
    if (segs.length === 0) return false;
    if (!matchSingle(el, segs[segs.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = segs.length - 2; i >= 0; i--) {
      let ok = false;
      while (cur && cur.nodeType === 1) {
        if (matchSingle(cur, segs[i])) {
          ok = true;
          cur = cur.parentNode;
          break;
        }
        cur = cur.parentNode;
      }
      if (!ok) return false;
    }
    return true;
  });
}

class GuardNode {
  constructor(tagName, ownerDocument, opts) {
    const o = opts || {};
    this.nodeType = o.nodeType || 1;
    this.tagName = (tagName || 'DIV').toUpperCase();
    this.ownerDocument = ownerDocument;
    this.attrs = new Map();
    this.children = [];
    this.parentNode = null;
    this.shadowRoot = null;
    this.style = Object.assign(
      { display: '', visibility: '', opacity: '', pointerEvents: '', width: '', height: '', transform: '' },
      o.style || {}
    );
    this.disabled = Boolean(o.disabled);
    this.hidden = Boolean(o.hidden);
    this.inert = Boolean(o.inert);
    this.value = o.value !== undefined ? String(o.value) : '';
    this.rect = o.rect || { left: 20, top: 20, width: 120, height: 32 };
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
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.body || cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  get textContent() {
    if (this.children.length === 0) return this._ownText;
    return (this._ownText ? this._ownText + ' ' : '') + this.children.map((c) => c.textContent).join(' ');
  }
  set textContent(v) {
    this._ownText = String(v == null ? '' : v);
    this.children = [];
  }
  get innerText() { return this.textContent; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) { this.attrs.delete(k); }
  appendChild(c) {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  removeChild(c) {
    const idx = this.children.indexOf(c);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      c.parentNode = null;
    }
    return c;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  getBoundingClientRect() { return this.rect; }
  focus() {}
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    const list = this._listeners.get(ev && ev.type) || [];
    for (const fn of list.slice()) fn(ev);
    return true;
  }
  click() {
    this.clickCount += 1;
    this.dispatchEvent({ type: 'click', target: this });
  }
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
}

function createGuardEnv(url, opts) {
  const o = opts || {};
  const doc = {
    hidden: Boolean(o.hidden),
    visibilityState: o.hidden ? 'hidden' : 'visible',
    _focused: o.focused !== undefined ? Boolean(o.focused) : !o.hidden,
    hasFocus() { return this._focused; },
    createElement(tag, elOpts) { return new GuardNode(tag, doc, elOpts); },
    getElementById(id) { return doc.body.querySelector(`#${id}`); },
    querySelectorAll(sel) { return doc.body.querySelectorAll(sel); },
    querySelector(sel) { return doc.body.querySelector(sel); },
    addEventListener() {},
    removeEventListener() {}
  };
  doc.documentElement = new GuardNode('HTML', doc);
  doc.body = new GuardNode('BODY', doc);
  doc.documentElement.appendChild(doc.body);
  const win = {
    location: { href: url || `${ORIGIN}/app/guard-test` },
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: (el) => el.style || {},
    addEventListener() {},
    removeEventListener() {},
    Event: function Event(type, init) { Object.assign(this, { type }, init || {}); },
    InputEvent: function InputEvent(type, init) { Object.assign(this, { type }, init || {}); },
    MouseEvent: function MouseEvent(type, init) { Object.assign(this, { type }, init || {}); },
    KeyboardEvent: function KeyboardEvent(type, init) { Object.assign(this, { type }, init || {}); }
  };
  doc.defaultView = win;
  return { doc, win };
}

function addComposer(doc) {
  const editor = doc.createElement('div', {
    className: 'ql-editor ql-blank',
    attrs: { contenteditable: 'true', role: 'textbox' }
  });
  const sendBtn = doc.createElement('button', {
    className: 'send-button',
    attrs: { 'aria-label': '发送消息' },
    disabled: true
  });
  editor.addEventListener('input', () => {
    if (editor.textContent.trim()) sendBtn.disabled = false;
  });
  doc.body.appendChild(editor);
  doc.body.appendChild(sendBtn);
  return { editor, sendBtn };
}

function runTests(test) {
  test('guard #1: MCP approval mutex pauses error recovery & auto-continue while approval card is active or settling, and prevents BG allow double-click', () => {
    // 1A. Visible MCP approval card or post-click settle window pauses error retry & continue
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/mcp-mutex`);
      let now = 100000;

      const turn = doc.createElement('model-response', { text: '准备写入文件，是否继续？' });
      const contBtn = doc.createElement('button', { text: '继续' });
      turn.appendChild(contBtn);
      doc.body.appendChild(turn);

      const errBanner = doc.createElement('div', { attrs: { role: 'alert' }, text: 'connection lost' });
      const retryBtn = doc.createElement('button', { text: '重试' });
      errBanner.appendChild(retryBtn);
      doc.body.appendChild(errBanner);

      const allowCard = doc.createElement('div', { className: 'mcp-approval-card' });
      const denyBtn = doc.createElement('button', { text: '拒绝' });
      const allowBtn = doc.createElement('button', { text: '始终允许' });
      allowCard.appendChild(denyBtn);
      allowCard.appendChild(allowBtn);
      doc.body.appendChild(allowCard);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          autoAllow: true,
          autoContinue: true,
          autoErrorRecoverEnabled: true,
          humanPacingEnabled: false
        }
      });

      // Tick 1: clicks Allow ONLY
      const r1 = engine.scanOnce();
      assert.strictEqual(r1.action, 'clicked_allow');
      assert.strictEqual(allowBtn.clickCount, 1);
      assert.strictEqual(retryBtn.clickCount, 0);
      assert.strictEqual(contBtn.clickCount, 0);

      // Tick 2 (+500ms, approval card still fading out in DOM): MUST wait (mcp_approval_pending), NOT fire retry or continue!
      now += 500;
      const r2 = engine.scanOnce();
      assert.strictEqual(r2.action, 'wait');
      assert.strictEqual(r2.reason, 'mcp_approval_pending');
      assert.strictEqual(retryBtn.clickCount, 0);
      assert.strictEqual(contBtn.clickCount, 0);

      // Tick 3 (+700ms = 1200ms < 2000ms settle, card removed but turn still unchanged): still yields to MCP callback
      allowCard.remove();
      now += 700;
      const r3 = engine.scanOnce();
      assert.strictEqual(r3.action, 'wait');
      assert.strictEqual(r3.reason, 'mcp_approval_pending');
      assert.strictEqual(retryBtn.clickCount, 0);
      assert.strictEqual(contBtn.clickCount, 0);

      // Tick 4 (+1000ms = 2200ms > 2000ms settle, error cleared): auto-continue resumes normally
      errBanner.remove();
      now += 1000;
      const r4 = engine.scanOnce();
      assert.strictEqual(r4.action, 'clicked_continue');
      assert.strictEqual(contBtn.clickCount, 1);
    }

    // 1B. Background allow click skips MAIN-world escalation when isolated click already removed/disabled the button
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/bg-allow-once`, { hidden: true, focused: false });
      const allowBtn = doc.createElement('button', { text: '始终允许' });
      allowBtn.addEventListener('click', () => {
        allowBtn.remove();
      });
      doc.body.appendChild(allowBtn);

      const mwCalls = [];
      const engine = new GmahEngine({
        doc,
        win,
        now: () => 200000,
        settings: { enabled: true, autoAllow: true, backgroundMode: true, humanPacingEnabled: false },
        onMainWorldClick: (p) => mwCalls.push(p)
      });

      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'clicked_allow');
      assert.strictEqual(allowBtn.clickCount, 1);
      assert.strictEqual(mwCalls.length, 0, 'Must NOT escalate to MAIN world when isolated allow click already dismissed the button');
      assert.strictEqual(r.pendingRetryInMs, 0);
    }

    // 1C. mainWorldClickByToken(kind="allow") guards already-approved, dismissed/inert ancestors, and advanced <user-query>
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/mw-allow-guard`);
      const prevDoc = global.document;
      const prevWin = global.window;
      global.document = doc;
      global.window = win;
      try {
        const card = doc.createElement('div', { className: 'mcp-card' });
        const btn = doc.createElement('button', {
          text: '始终允许',
          attrs: { 'data-gmah-click-target': 'tok_allow_1', 'aria-pressed': 'true' }
        });
        card.appendChild(btn);
        doc.body.appendChild(card);

        const rPressed = mainWorldClickByToken('tok_allow_1', 1, 'allow');
        assert.strictEqual(rPressed.clicked, false);
        assert.strictEqual(rPressed.reason, 'already_approved');

        btn.removeAttribute('aria-pressed');
        btn.setAttribute('data-gmah-click-target', 'tok_allow_2');
        card.inert = true;
        const rInert = mainWorldClickByToken('tok_allow_2', 1, 'allow');
        assert.strictEqual(rInert.clicked, false);
        assert.strictEqual(rInert.reason, 'approval_dismissed');

        card.inert = false;
        btn.setAttribute('data-gmah-click-target', 'tok_allow_3');
        const uq = doc.createElement('user-query', { text: '始终允许' });
        doc.body.appendChild(uq);
        btn.compareDocumentPosition = (other) => (other === uq ? 4 : 0);
        const rAdv = mainWorldClickByToken('tok_allow_3', 1, 'allow');
        assert.strictEqual(rAdv.clicked, false);
        assert.strictEqual(rAdv.reason, 'already_advanced');
        assert.strictEqual(btn.clickCount, 0);
      } finally {
        global.document = prevDoc;
        global.window = prevWin;
      }
    }
  });

  test('guard #2: empty-turn fingerprint never returns null and blocks duplicate resend on aborted empty turns', () => {
    const { doc, win } = createGuardEnv(`${ORIGIN}/app/empty-turn-guard`);
    let now = 300000;

    // 2A. Empty turn produces deterministic non-null fingerprint
    const emptyTurn = doc.createElement('model-response', { text: '' });
    doc.body.appendChild(emptyTurn);
    assert.strictEqual(computeResponseFingerprint([emptyTurn]), '1|0|__empty__');
    assert.strictEqual(computeContentFingerprint([emptyTurn]), '0|__empty__');
    assert.strictEqual(isLatestTurnEmpty([emptyTurn]), true);

    // 2B. Consecutive duplicate user query + empty turn blocks error retry (never resends prompt a 3rd time)
    const uq1 = doc.createElement('user-query', { text: '请按上面规划的 4 个阶段，直接从阶段一和阶段二开始' });
    const uq2 = doc.createElement('user-query', { text: '请按上面规划的 4 个阶段，直接从阶段一和阶段二开始' });
    doc.body.removeChild(emptyTurn);
    doc.body.appendChild(uq1);
    doc.body.appendChild(doc.createElement('model-response', { text: '' }));
    doc.body.appendChild(uq2);
    const emptyTurn2 = doc.createElement('model-response', { text: '' });
    doc.body.appendChild(emptyTurn2);

    assert.strictEqual(hasConsecutiveDuplicateUserQuery([uq1, uq2]), true);

    const errBanner = doc.createElement('div', { attrs: { role: 'alert' }, text: 'stream interrupted' });
    const retryBtn = doc.createElement('button', { text: '重试' });
    errBanner.appendChild(retryBtn);
    doc.body.appendChild(errBanner);

    const engine = new GmahEngine({
      doc,
      win,
      now: () => now,
      settings: { enabled: true, autoContinue: true, autoErrorRecoverEnabled: true, humanPacingEnabled: false }
    });

    const rDup = engine.scanOnce();
    assert.strictEqual(rDup.action, 'skipped');
    assert.strictEqual(rDup.reason, 'duplicate_empty_turn_guard');
    assert.strictEqual(retryBtn.clickCount, 0, 'Must NOT resend duplicate prompt after empty interrupted turn');

    // 2C. Even with a single user query, empty turn + continue chip must NOT trigger auto-continue
    errBanner.remove();
    uq1.remove();
    const strayCont = doc.createElement('button', { text: '继续' });
    emptyTurn2.appendChild(strayCont);
    now += 3000;
    const rEmptyCont = engine.scanOnce();
    assert.strictEqual(rEmptyCont.action, 'skipped');
    assert.strictEqual(rEmptyCont.reason, 'empty_turn_guard');
    assert.strictEqual(strayCont.clickCount, 0);
  });

  test('guard #3: <FollowUp> suggestion cards are isolated by default and completion cues are not bypassed by bare question marks', () => {
    // 3A. <FollowUp> card ("好的" / "Yes" next to suggestion prompt) is isolated by default
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/followup-isolation`);
      let now = 400000;
      const turn = doc.createElement('model-response', { text: '阶段二修改已完成，验证 45/45 通过。' });
      const card = doc.createElement('div', { className: 'follow-up-card' });
      card.appendChild(doc.createElement('span', { text: '要我顺便把阶段三和阶段四一起改完吗？' }));
      const okBtn = doc.createElement('button', { text: '好的，继续' });
      card.appendChild(okBtn);
      turn.appendChild(card);
      doc.body.appendChild(turn);

      assert.ok(isFollowUpRecommendationCard(okBtn, '好的，继续', turn), 'Must recognize FollowUp recommendation card');

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, autoContinue: true, humanPacingEnabled: false }
      });
      assert.strictEqual(engine.settings.autoClickFollowUpCards, false);

      const r1 = engine.scanOnce();
      assert.strictEqual(r1.action, 'skipped');
      assert.strictEqual(r1.reason, 'followup_card_isolated');
      assert.strictEqual(okBtn.clickCount, 0, 'Must NOT auto-chain-click <FollowUp> card by default');

      // Opt-in autoClickFollowUpCards=true allows clicking safe FollowUp cards
      const engineOptIn = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, autoContinue: true, autoClickFollowUpCards: true, humanPacingEnabled: false }
      });
      const r2 = engineOptIn.scanOnce();
      assert.strictEqual(r2.action, 'clicked_continue');
      assert.strictEqual(okBtn.clickCount, 1);
    }

    // 3B. Completion cue with a casual question ("全部完成。还需要我解释哪部分吗？") is NOT bypassed by bare "?"
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/completion-question`);
      const turn = doc.createElement('model-response', { text: '所有步骤已完成，全部测试通过！还需要我解释哪部分吗？' });
      const chip = doc.createElement('button', { className: 'follow-up-chip', text: '↪ Continue' });
      turn.appendChild(chip);
      doc.body.appendChild(turn);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => 450000,
        settings: { enabled: true, autoContinue: true, stopOnCompletionCues: true, humanPacingEnabled: false }
      });
      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'skipped');
      assert.strictEqual(r.reason, 'completion_cue');
      assert.strictEqual(chip.clickCount, 0);
    }
  });

  test('guard #4: high-risk action gate pauses git commit/push/delete/publish/new-repo on FollowUp, Continue & missing-chip while allowing safe steps', () => {
    // 4A. High-risk keywords in FollowUp data-query or prompt tail pause even when autoClickFollowUpCards=true
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/high-risk-git`);
      const turn = doc.createElement('model-response', { text: '本地修改已全部验证完毕。' });
      const card = doc.createElement('follow-up-card', {
        attrs: { 'data-query': '请帮我执行 git commit 并新建 GitHub 仓库并 push' }
      });
      card.appendChild(doc.createElement('span', { text: '要我帮你提交 git commit 并推送到 GitHub 吗？' }));
      const yesBtn = doc.createElement('button', { text: '好的，继续' });
      card.appendChild(yesBtn);
      turn.appendChild(card);
      doc.body.appendChild(turn);

      const toasts = [];
      const engine = new GmahEngine({
        doc,
        win,
        now: () => 500000,
        settings: {
          enabled: true,
          autoContinue: true,
          autoClickFollowUpCards: true,
          stopOnHighRiskActions: true,
          humanPacingEnabled: false
        },
        onActionToast: (t) => toasts.push(t)
      });

      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'skipped');
      assert.strictEqual(r.reason, 'high_risk_action');
      assert.strictEqual(yesBtn.clickCount, 0, 'High-risk git commit/push card must NEVER be auto-clicked');
      assert.ok(toasts.some((t) => t.tone === 'warn' && t.title.includes('高风险')), 'Must emit warn toast for high-risk pause');
    }

    // 4B. Missing-chip auto-continue also pauses on high-risk proposals (e.g. 删除 / 发布 / 正式打包)
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/high-risk-missing-chip`);
      const turn = doc.createElement('model-response', {
        text: '测试已经准备好了。下一步将删除旧构建目录并正式打包发布，请回复「继续」。'
      });
      doc.body.appendChild(turn);
      const { editor, sendBtn } = addComposer(doc);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => 550000,
        settings: {
          enabled: true,
          autoContinue: true,
          autoTypeContinueWhenNoChip: true,
          stopOnHighRiskActions: true,
          humanPacingEnabled: false
        }
      });

      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'skipped');
      assert.strictEqual(r.reason, 'high_risk_action');
      assert.strictEqual(editor.textContent, '');
      assert.strictEqual(sendBtn.clickCount, 0);
    }

    // 4C. Past-tense mention of completed action does NOT falsely trip high-risk gate when next step is safe
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/safe-next-step`);
      const turn = doc.createElement('model-response', {
        text: '刚才已删除多余的临时日志。接下来仅运行单元测试检查结果，是否继续？'
      });
      const contBtn = doc.createElement('button', { text: '继续' });
      turn.appendChild(contBtn);
      doc.body.appendChild(turn);

      assert.strictEqual(detectHighRiskAction(contBtn, '继续', [turn], D.DEFAULT_SETTINGS), null);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => 600000,
        settings: { enabled: true, autoContinue: true, stopOnHighRiskActions: true, humanPacingEnabled: false }
      });
      const r = engine.scanOnce();
      assert.strictEqual(r.action, 'clicked_continue');
      assert.strictEqual(contBtn.clickCount, 1);
    }
  });

  test('guard #5: Popup renders, live-syncs, restores defaults & localizes autoClickFollowUpCards and stopOnHighRiskActions toggles across all 4 locales', () => {
    const { doc } = createGuardEnv('chrome-extension://test/popup.html');
    const toggleIds = [
      'enabled',
      'autoAllow',
      'autoContinue',
      'autoTypeContinueWhenNoChip',
      'autoClickFollowUpCards',
      'stopOnCompletionCues',
      'stopOnStagnantOutput',
      'stopOnQuotaOrError',
      'stopOnHighRiskActions',
      'humanPacingEnabled'
    ];
    for (const id of toggleIds) {
      doc.body.appendChild(doc.createElement('input', { id, attrs: { type: 'checkbox' } }));
    }
    doc.body.appendChild(doc.createElement('select', { id: 'language' }));
    doc.body.appendChild(doc.createElement('button', { id: 'btnDefaults' }));
    doc.body.appendChild(doc.createElement('button', { id: 'btnSave' }));
    doc.body.appendChild(doc.createElement('div', { id: 'toast' }));

    const lblFollowUp = doc.createElement('span', { attrs: { 'data-i18n': 'lblAutoClickFollowUpCards' } });
    const lblHighRisk = doc.createElement('span', { attrs: { 'data-i18n': 'lblStopOnHighRiskActions' } });
    doc.body.appendChild(lblFollowUp);
    doc.body.appendChild(lblHighRisk);

    const store = {
      [D.STORAGE_KEY]: D.mergeSettings({}),
      [D.STATS_KEY]: D.createEmptyStats()
    };
    const pushedSettings = [];

    const mockChrome = {
      runtime: { lastError: null },
      storage: {
        local: {
          get: (_keys, cb) => cb(Object.assign({}, store)),
          set: (patch, cb) => {
            Object.assign(store, patch);
            if (cb) cb();
          }
        }
      },
      tabs: {
        query: (_q, cb) => cb([{ id: 77, active: true, highlighted: true, url: `${ORIGIN}/app/p1` }]),
        sendMessage: (_tabId, msg, cb) => {
          if (msg && msg.type === 'GMAH_APPLY_SETTINGS') {
            pushedSettings.push(msg.settings);
          }
          if (cb) cb({ ok: true, state: { settings: store[D.STORAGE_KEY], circuitBreaker: { tripped: false } } });
        }
      }
    };

    const popup = createPopupController(doc, mockChrome);
    popup.init();

    const followUpEl = doc.getElementById('autoClickFollowUpCards');
    const highRiskEl = doc.getElementById('stopOnHighRiskActions');

    // Defaults: FollowUp auto-click OFF, High-Risk gate ON
    assert.strictEqual(followUpEl.checked, false);
    assert.strictEqual(highRiskEl.checked, true);
    assert.strictEqual(lblFollowUp.textContent, D.t('zh-CN', 'lblAutoClickFollowUpCards'));
    assert.strictEqual(lblHighRisk.textContent, D.t('zh-CN', 'lblStopOnHighRiskActions'));

    // Toggle autoClickFollowUpCards -> true: persists & pushes GMAH_APPLY_SETTINGS live
    followUpEl.checked = true;
    followUpEl.dispatchEvent({ type: 'change', target: followUpEl });
    assert.strictEqual(store[D.STORAGE_KEY].autoClickFollowUpCards, true);
    assert.strictEqual(pushedSettings[pushedSettings.length - 1].autoClickFollowUpCards, true);

    // Toggle stopOnHighRiskActions -> false: persists & pushes GMAH_APPLY_SETTINGS live
    highRiskEl.checked = false;
    highRiskEl.dispatchEvent({ type: 'change', target: highRiskEl });
    assert.strictEqual(store[D.STORAGE_KEY].stopOnHighRiskActions, false);
    assert.strictEqual(pushedSettings[pushedSettings.length - 1].stopOnHighRiskActions, false);

    // Language switch updates labels cleanly across all 4 locales
    for (const lang of D.SUPPORTED_LANGUAGES) {
      popup.renderSettings(Object.assign({}, store[D.STORAGE_KEY], { language: lang }));
      assert.strictEqual(lblFollowUp.textContent, D.t(lang, 'lblAutoClickFollowUpCards'));
      assert.strictEqual(lblHighRisk.textContent, D.t(lang, 'lblStopOnHighRiskActions'));
    }

    // Restore Defaults resets both switches back to safe defaults (false / true)
    doc.getElementById('btnDefaults').click();
    assert.strictEqual(store[D.STORAGE_KEY].autoClickFollowUpCards, false);
    assert.strictEqual(store[D.STORAGE_KEY].stopOnHighRiskActions, true);
    assert.strictEqual(followUpEl.checked, false);
    assert.strictEqual(highRiskEl.checked, true);
  });

  test('guard #6: error recovery never spams 10+ "继续" prompts on persistent errors, waiting/pending states, or completed long replies', () => {
    // 6A. Persistent error turn without Retry button sends at most 1 "继续" for that turn/container and trips stagnant_output
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/err-no-spam-same`);
      let now = 700000;
      const errTurn = doc.createElement('model-response', { text: '出了点问题，请稍后重试' });
      doc.body.appendChild(errTurn);
      const { editor, sendBtn } = addComposer(doc);
      sendBtn.addEventListener('click', () => {
        editor.textContent = '';
      });

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          autoContinue: true,
          autoErrorRecoverEnabled: true,
          autoBranchOnRepeatedError: true,
          errorBranchThreshold: 10,
          errorRecoverCooldownMs: 2000,
          humanPacingEnabled: false
        }
      });

      const rFill = engine.scanOnce();
      assert.strictEqual(rFill.action, 'error_recover_fill');
      now += 300;
      const rSent = engine.scanOnce();
      assert.strictEqual(rSent.action, 'error_recover_sent');
      assert.strictEqual(sendBtn.clickCount, 1);

      // Next scan after cooldown with same error still visible MUST trip stagnant_output (NOT send 10+ "继续"!)
      now += 3000;
      const rTrip = engine.scanOnce();
      assert.strictEqual(rTrip.action, 'tripped');
      assert.strictEqual(rTrip.reason, 'stagnant_output');
      assert.strictEqual(sendBtn.clickCount, 1, 'Must never spam multiple "继续" for same error container/turn');
    }

    // 6B. Even if Gemini renders brand-new error toasts/turns each time, composer "继续" caps strictly at 2 then trips
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/err-no-spam-fresh`);
      let now = 750000;
      const { editor, sendBtn } = addComposer(doc);
      sendBtn.addEventListener('click', () => {
        editor.textContent = '';
      });

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          autoContinue: true,
          autoErrorRecoverEnabled: true,
          errorBranchThreshold: 10,
          errorRecoverCooldownMs: 1500,
          humanPacingEnabled: false
        }
      });

      for (let round = 1; round <= 2; round++) {
        const snack = doc.createElement('mat-snack-bar-container', { text: `出了点问题 #${round}` });
        doc.body.appendChild(snack);
        assert.strictEqual(engine.scanOnce().action, 'error_recover_fill');
        now += 300;
        assert.strictEqual(engine.scanOnce().action, 'error_recover_sent');
        snack.remove();
        now += 2000;
      }
      assert.strictEqual(sendBtn.clickCount, 2);

      // 3rd fresh error toast without genuine substantive recovery -> immediately trips stagnant_output
      doc.body.appendChild(doc.createElement('mat-snack-bar-container', { text: '出了点问题 #3' }));
      const r3 = engine.scanOnce();
      assert.strictEqual(r3.action, 'tripped');
      assert.strictEqual(r3.reason, 'stagnant_output');
      assert.strictEqual(sendBtn.clickCount, 2, 'Error recovery composer "继续" must cap at 2 without real progress');
    }

    // 6C. While connecting/loading or behind a pending <user-query>, or when a >360-char reply has an old tool-error card,
    //     stepErrorRecovery must NOT fire "继续"
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/err-wait-and-long-reply`);
      let now = 800000;
      const turn1 = doc.createElement('model-response', { text: 'MCP error' });
      doc.body.appendChild(turn1);
      const pendingUq = doc.createElement('user-query', { text: '继续' });
      doc.body.appendChild(pendingUq);
      const { sendBtn } = addComposer(doc);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, autoContinue: true, autoErrorRecoverEnabled: true, humanPacingEnabled: false }
      });

      const rPending = engine.scanOnce();
      assert.strictEqual(rPending.action, 'wait');
      assert.strictEqual(rPending.reason, 'pending_user_query');
      assert.strictEqual(sendBtn.clickCount, 0);

      // Long completed substantive reply (>360 chars) containing a historical non-retryable tool-error card
      const longReply = doc.createElement('model-response', {
        text: '已经自动绕过了刚才失败的工具调用并完成了全部代码分析与修改方案说明。' + '详细内容说明。'.repeat(60)
      });
      longReply.appendChild(doc.createElement('div', { className: 'mcp-error', text: 'tool execution failed' }));
      doc.body.appendChild(longReply);
      now += 3000;
      const rLong = engine.scanOnce();
      assert.strictEqual(rLong.action, 'noop');
      assert.strictEqual(sendBtn.clickCount, 0);
    }
  });

  test('guard #7: same-turn DOM lock, long-accordion empty detection & global unproductive trailing continues hard breaker', () => {
    // 7A. Minor DOM text mutation inside the SAME <model-response> never causes missing-chip "继续" to fire twice
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/same-turn-dom-lock`);
      let now = 850000;
      const turn = doc.createElement('model-response', { text: '第一步完成，请直接回复「继续」进入下一步。' });
      const badge = doc.createElement('span', { text: 'Thought for 2s' });
      turn.appendChild(badge);
      doc.body.appendChild(turn);
      const { editor, sendBtn } = addComposer(doc);
      sendBtn.addEventListener('click', () => {
        editor.textContent = '';
      });

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: {
          enabled: true,
          autoContinue: true,
          autoTypeContinueWhenNoChip: true,
          missingChipContinueDelayMs: 2000,
          continueCooldownMs: 2000,
          humanPacingEnabled: false
        }
      });

      assert.strictEqual(engine.scanOnce().reason, 'missing_chip_grace');
      now += 2100;
      assert.strictEqual(engine.scanOnce().action, 'missing_chip_fill');
      now += 350;
      assert.strictEqual(engine.scanOnce().action, 'missing_chip_sent');
      assert.strictEqual(sendBtn.clickCount, 1);

      // Mutate badge text inside the SAME turn (changes text fingerprint!) -> WeakSet turn lock MUST block resend!
      badge.textContent = 'Thought for 3s · Copied';
      now += 6000;
      const rMutated = engine.scanOnce();
      assert.strictEqual(rMutated.action, 'noop');
      assert.strictEqual(sendBtn.clickCount, 1, 'Mutating text inside same turn must NEVER re-send "继续"');
    }

    // 7B. Empty-turn detection catches >180-char collapsed tool metadata with empty .markdown AND chrome-only turns
    {
      const { doc } = createGuardEnv(`${ORIGIN}/app/empty-turn-chrome`);
      const longAccordionTurn = doc.createElement('model-response');
      longAccordionTurn.appendChild(
        doc.createElement('div', { className: 'tool-call', text: 'Desktop Commander metadata '.repeat(12) })
      );
      longAccordionTurn.appendChild(doc.createElement('div', { className: 'markdown', text: '' }));
      doc.body.appendChild(longAccordionTurn);
      assert.strictEqual(isLatestTurnEmpty([longAccordionTurn]), true);

      const chromeTurn = doc.createElement('model-response', { text: 'Show thinking' });
      doc.body.appendChild(chromeTurn);
      assert.strictEqual(isLatestTurnEmpty([chromeTurn]), true);
    }

    // 7C. countUnproductiveTrailingContinues trips stagnant_output at >=2 unproductive "继续",
    //     while allowing normal multi-step tasks where each "继续" receives a new substantive reply
    {
      const { doc, win } = createGuardEnv(`${ORIGIN}/app/unproductive-continues`);
      let now = 900000;
      const uq1 = doc.createElement('user-query', { text: '继续' });
      const t1 = doc.createElement('model-response', { text: '第一阶段已完成，修改了 A 模块。' });
      const uq2 = doc.createElement('user-query', { text: '继续' });
      const t2 = doc.createElement('model-response', { text: '第二阶段已完成，修改了 B 模块，是否继续？' });
      doc.body.appendChild(uq1);
      doc.body.appendChild(t1);
      doc.body.appendChild(uq2);
      doc.body.appendChild(t2);

      // Normal productive multi-step conversation -> 0 unproductive continues!
      assert.strictEqual(countUnproductiveTrailingContinues([t1, t2], [uq1, uq2], D.DEFAULT_SETTINGS), 0);

      // Now append 2 consecutive "继续" with only empty / error responses -> count >= 2 trips stagnant_output
      const uq3 = doc.createElement('user-query', { text: '继续' });
      const t3 = doc.createElement('model-response', { text: '' });
      const uq4 = doc.createElement('user-query', { text: '继续' });
      const t4 = doc.createElement('model-response', { text: '出了点问题' });
      doc.body.appendChild(uq3);
      doc.body.appendChild(t3);
      doc.body.appendChild(uq4);
      doc.body.appendChild(t4);
      addComposer(doc);

      assert.strictEqual(countUnproductiveTrailingContinues([t1, t2, t3, t4], [uq1, uq2, uq3, uq4], D.DEFAULT_SETTINGS), 2);

      const engine = new GmahEngine({
        doc,
        win,
        now: () => now,
        settings: { enabled: true, autoContinue: true, autoErrorRecoverEnabled: true, humanPacingEnabled: false }
      });
      const rTrip = engine.scanOnce();
      assert.strictEqual(rTrip.action, 'tripped');
      assert.strictEqual(rTrip.reason, 'stagnant_output');
    }
  });

  test('guard #8: MAIN-world fill & click helpers refuse double-send when composer cleared asynchronously or <user-query> count increased', () => {
    const { doc, win } = createGuardEnv(`${ORIGIN}/app/mw-no-double-send`);
    const prevDoc = global.document;
    const prevWin = global.window;
    global.document = doc;
    global.window = win;
    try {
      const { editor, sendBtn } = addComposer(doc);
      sendBtn.disabled = false;

      // 1) onlyIfStillPresent=true aborts when isolated-world send already cleared composer asynchronously
      editor.textContent = '';
      editor.setAttribute('data-gmah-fill-target', 'tok_cleared');
      const rCleared = mainWorldFillPromptByToken('tok_cleared', '继续', true, {
        onlyIfStillPresent: true,
        prevQueryCount: 0
      });
      assert.strictEqual(rCleared.filled, false);
      assert.strictEqual(rCleared.sent, false);
      assert.strictEqual(rCleared.reason, 'already_sent');
      assert.strictEqual(editor.textContent, '');
      assert.strictEqual(sendBtn.clickCount, 0);

      // 2) prevQueryCount guard aborts both fill and click once a new <user-query> appeared
      doc.body.appendChild(doc.createElement('user-query', { text: '继续' }));
      editor.textContent = '继续';
      editor.setAttribute('data-gmah-fill-target', 'tok_submitted');
      const rSubmittedFill = mainWorldFillPromptByToken('tok_submitted', '继续', true, {
        onlyIfStillPresent: true,
        prevQueryCount: 0
      });
      assert.strictEqual(rSubmittedFill.sent, false);
      assert.strictEqual(rSubmittedFill.reason, 'already_submitted');

      sendBtn.setAttribute('data-gmah-click-target', 'tok_send_submitted');
      const rSubmittedClick = mainWorldClickByToken('tok_send_submitted', 2, 'send', { prevQueryCount: 0 });
      assert.strictEqual(rSubmittedClick.clicked, false);
      assert.strictEqual(rSubmittedClick.reason, 'already_submitted');
      assert.strictEqual(sendBtn.clickCount, 0);

      // 3) Clicking Send in MAIN world does NOT also fire a duplicate Enter key when composer clears async
      let enterKeyCount = 0;
      editor.addEventListener('keydown', (ev) => {
        if (ev && ev.key === 'Enter') enterKeyCount += 1;
      });
      editor.setAttribute('data-gmah-fill-target', 'tok_single_send');
      const rSingle = mainWorldFillPromptByToken('tok_single_send', '继续', true, {
        onlyIfStillPresent: true,
        prevQueryCount: 1
      });
      assert.strictEqual(rSingle.sent, true);
      assert.strictEqual(sendBtn.clickCount, 1);
      assert.strictEqual(enterKeyCount, 0, 'Must NOT fire redundant Enter after sendBtn.click()');
    } finally {
      global.document = prevDoc;
      global.window = prevWin;
    }
  });
}

module.exports = { runTests };
