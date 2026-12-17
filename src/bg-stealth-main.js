(function (root) {
  'use strict';

  /**
   * Mode 1: Stealth Anti-Throttle Engine (MAIN-world, document_start).
   *
   * Prevents Gemini's Angular/Wiz page scripts from detecting tab switch / occlusion /
   * minimization and pausing UI mounts (MCP Allow cards, Continue chips, streaming output)
   * while `data-gmah-bg-stealth="1"` (or `data-gmah-bg-active="1"`) is enabled on <html>.
   *
   * Because this runs strictly in the page's MAIN world, the extension's ISOLATED-world
   * content script still sees the browser's true `document.hidden`, `visibilityState`,
   * and `document.hasFocus()` values and keeps full awareness of background state.
   */
  function installStealthBackgroundEngine(win, doc) {
    const w = win || (typeof window !== 'undefined' ? window : null);
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!w || !d) return null;
    if (w.__GMAH_STEALTH__ && w.__GMAH_STEALTH__.installed) {
      return w.__GMAH_STEALTH__;
    }

    const docProto =
      (typeof w.Document === 'function' && w.Document.prototype) ||
      (typeof Object.getPrototypeOf === 'function' ? Object.getPrototypeOf(d) : null);
    const winProto =
      (typeof w.Window === 'function' && w.Window.prototype) ||
      (typeof Object.getPrototypeOf === 'function' ? Object.getPrototypeOf(w) : null);

    const getPropDesc = (obj, prop) => {
      let cur = obj;
      let guard = 0;
      while (cur && guard++ < 8) {
        try {
          const desc = Object.getOwnPropertyDescriptor(cur, prop);
          if (desc) return desc;
        } catch (_) {}
        try {
          cur = Object.getPrototypeOf(cur);
        } catch (_) {
          break;
        }
      }
      return null;
    };

    const hiddenDesc = getPropDesc(d, 'hidden') || (docProto && getPropDesc(docProto, 'hidden'));
    const visDesc =
      getPropDesc(d, 'visibilityState') || (docProto && getPropDesc(docProto, 'visibilityState'));
    const webkitHiddenDesc =
      getPropDesc(d, 'webkitHidden') || (docProto && getPropDesc(docProto, 'webkitHidden'));
    const webkitVisDesc =
      getPropDesc(d, 'webkitVisibilityState') ||
      (docProto && getPropDesc(docProto, 'webkitVisibilityState'));
    const origHasFocus = typeof d.hasFocus === 'function' ? d.hasFocus.bind(d) : () => true;

    const getRealHidden = () => {
      try {
        if (hiddenDesc && typeof hiddenDesc.get === 'function') {
          return Boolean(hiddenDesc.get.call(d));
        }
        if (hiddenDesc && 'value' in hiddenDesc) {
          return Boolean(hiddenDesc.value);
        }
      } catch (_) {}
      return false;
    };

    const getRealVisibilityState = () => {
      try {
        if (visDesc && typeof visDesc.get === 'function') {
          return String(visDesc.get.call(d));
        }
        if (visDesc && 'value' in visDesc) {
          return String(visDesc.value);
        }
      } catch (_) {}
      return getRealHidden() ? 'hidden' : 'visible';
    };

    const getRealHasFocus = () => {
      try {
        return Boolean(origHasFocus());
      } catch (_) {
        return true;
      }
    };

    const isStealthActive = () => {
      try {
        const el = d.documentElement;
        if (!el) return true; // During early document_start before <html> attributes exist, stay ready
        if (typeof el.getAttribute === 'function') {
          if (el.getAttribute('data-gmah-disabled') === '1') return false;
          if (el.getAttribute('data-gmah-bg-stealth') === '0') return false;
          if (el.getAttribute('data-gmah-bg-stealth') === '1') return true;
          if (el.getAttribute('data-gmah-bg-active') === '1') return true;
        }
        if (el.dataset) {
          if (el.dataset.gmahBgStealth === '0') return false;
          if (el.dataset.gmahBgStealth === '1' || el.dataset.gmahBgActive === '1') return true;
        }
        return false;
      } catch (_) {
        return false;
      }
    };

    // 1. Override document.hidden, visibilityState, webkit* & document.hasFocus in MAIN world
    const defineSafeGetter = (target, prop, getter) => {
      try {
        Object.defineProperty(target, prop, {
          configurable: true,
          enumerable: true,
          get: getter
        });
        return true;
      } catch (_) {
        return false;
      }
    };

    defineSafeGetter(d, 'hidden', () => (isStealthActive() ? false : getRealHidden()));
    defineSafeGetter(d, 'visibilityState', () =>
      isStealthActive() ? 'visible' : getRealVisibilityState()
    );
    if (webkitHiddenDesc || 'webkitHidden' in d) {
      defineSafeGetter(d, 'webkitHidden', () => (isStealthActive() ? false : getRealHidden()));
    }
    if (webkitVisDesc || 'webkitVisibilityState' in d) {
      defineSafeGetter(d, 'webkitVisibilityState', () =>
        isStealthActive() ? 'visible' : getRealVisibilityState()
      );
    }

    try {
      Object.defineProperty(d, 'hasFocus', {
        configurable: true,
        writable: true,
        value: function gmahHasFocus() {
          if (isStealthActive()) return true;
          return getRealHasFocus();
        }
      });
    } catch (_) {
      try {
        d.hasFocus = function gmahHasFocus() {
          if (isStealthActive()) return true;
          return getRealHasFocus();
        };
      } catch (_) {}
    }

    // 2. Wrap MAIN-world addEventListener / removeEventListener on document & window so page
    //    scripts never receive hidden visibilitychange / freeze / window blur pauses while stealth
    //    is active. Extension content scripts live in the ISOLATED world and remain unaffected.
    const BLOCKED_DOC_EVENTS = new Set(['visibilitychange', 'webkitvisibilitychange', 'freeze']);
    const BLOCKED_WIN_EVENTS = new Set(['blur', 'pagehide']);
    const listenerWrappers = typeof WeakMap === 'function' ? new WeakMap() : null;

    const wrapEventTarget = (target, blockedSet) => {
      if (!target || typeof target.addEventListener !== 'function') return;
      const origAdd = target.addEventListener.bind(target);
      const origRemove =
        typeof target.removeEventListener === 'function'
          ? target.removeEventListener.bind(target)
          : null;

      const getWrapper = (type, listener) => {
        if (!listener || (typeof listener !== 'function' && typeof listener !== 'object')) {
          return listener;
        }
        if (listenerWrappers) {
          let byType = listenerWrappers.get(listener);
          if (!byType) {
            byType = new Map();
            listenerWrappers.set(listener, byType);
          }
          const existing = byType.get(type);
          if (existing) return existing;
          const wrapped = function gmahStealthListener(ev) {
            if (isStealthActive()) {
              if (type === 'blur' && ev && ev.target !== w) {
                // Allow normal element-level blur inside page UI; only suppress window-level blur
              } else {
                return;
              }
            }
            if (typeof listener === 'function') {
              return listener.call(this, ev);
            }
            if (listener && typeof listener.handleEvent === 'function') {
              return listener.handleEvent(ev);
            }
          };
          byType.set(type, wrapped);
          return wrapped;
        }
        return function gmahStealthListenerFallback(ev) {
          if (isStealthActive()) {
            if (!(type === 'blur' && ev && ev.target !== w)) return;
          }
          if (typeof listener === 'function') return listener.call(this, ev);
          if (listener && typeof listener.handleEvent === 'function') return listener.handleEvent(ev);
        };
      };

      try {
        target.addEventListener = function gmahAddEventListener(type, listener, options) {
          const normType = typeof type === 'string' ? type.toLowerCase() : '';
          if (blockedSet.has(normType)) {
            return origAdd(type, getWrapper(normType, listener), options);
          }
          return origAdd(type, listener, options);
        };
        if (origRemove) {
          target.removeEventListener = function gmahRemoveEventListener(type, listener, options) {
            const normType = typeof type === 'string' ? type.toLowerCase() : '';
            if (blockedSet.has(normType) && listenerWrappers && listener) {
              const byType = listenerWrappers.get(listener);
              const wrapped = byType && byType.get(normType);
              if (wrapped) {
                return origRemove(type, wrapped, options);
              }
            }
            return origRemove(type, listener, options);
          };
        }
      } catch (_) {}
    };

    wrapEventTarget(d, BLOCKED_DOC_EVENTS);
    wrapEventTarget(w, BLOCKED_WIN_EVENTS);

    // 3. Early MAIN-world requestAnimationFrame bridge (eliminates 0-FPS background stall from ms 0)
    let rafBridge = w.__GMAH_RAF_BRIDGE__;
    if (!rafBridge && typeof w.requestAnimationFrame === 'function') {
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
          const ts =
            w.performance && typeof w.performance.now === 'function'
              ? w.performance.now()
              : Date.now();
          entry.cb(ts);
        } catch (_) {}
        return true;
      };

      const flush = () => {
        if (!isStealthActive() || pending.size === 0) return 0;
        const batch = Array.from(pending.keys()).slice(0, 64);
        let ran = 0;
        for (let i = 0; i < batch.length; i++) {
          if (runOne(batch[i])) ran += 1;
        }
        return ran;
      };

      try {
        w.requestAnimationFrame = function gmahStealthRaf(cb) {
          if (typeof cb !== 'function') return origRaf(cb);
          if (!isStealthActive() || !getRealHidden()) {
            return origRaf(cb);
          }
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
              runOne(id);
            }, 120);
          } catch (_) {
            entry.timerId = null;
          }
          return id;
        };

        w.cancelAnimationFrame = function gmahStealthCancelRaf(id) {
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

        rafBridge = { flush, pendingCount: () => pending.size };
        w.__GMAH_RAF_BRIDGE__ = rafBridge;
      } catch (_) {}
    }

    const stealthApi = {
      installed: true,
      isStealthActive,
      getRealHidden,
      getRealVisibilityState,
      getRealHasFocus,
      flushRaf: () => (rafBridge && typeof rafBridge.flush === 'function' ? rafBridge.flush() : 0)
    };
    w.__GMAH_STEALTH__ = stealthApi;
    return stealthApi;
  }

  // Auto-install in real browser MAIN world
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    installStealthBackgroundEngine(window, document);
  }

  const exportsObj = { installStealthBackgroundEngine };
  if (root) {
    root.GMAH_BG_STEALTH = exportsObj;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
