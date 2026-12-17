(function (root) {
  'use strict';

  /**
   * Silent Audio Keepalive (Web Audio sub-audible anti-freeze stream).
   * Leverages Chromium's active-audio exemption so background/occluded/minimized Gemini tabs
   * are never frozen or pushed into 5-minute deep timer throttling.
   * Uses an inaudible 18Hz sine wave at ultra-low gain (~0.0008, ~-62 dBFS) with smooth 50ms
   * fade-in/fade-out ramps so there is zero audible sound, zero clicks/pops, and zero interference
   * with user music or videos. Automatically stops immediately when disabled, tripped, or closed.
   */
  class SilentAudioKeepalive {
    constructor(win, onStateChange) {
      this.win = win || (typeof window !== 'undefined' ? window : null);
      this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;
      this.ctx = null;
      this.osc = null;
      this.gainNode = null;
      this.wanted = false;
      this.opGen = 0;
      this.state = 'off'; // 'off' | 'active' | 'waiting_gesture' | 'unsupported'
    }

    getAudioContextCtor() {
      const w = this.win;
      if (!w) return null;
      return w.AudioContext || w.webkitAudioContext || null;
    }

    setState(next) {
      if (this.state === next) return;
      this.state = next;
      if (this.onStateChange) {
        try {
          this.onStateChange(next);
        } catch (_) {}
      }
    }

    sync(shouldRun) {
      this.wanted = Boolean(shouldRun);
      if (this.wanted) {
        return this.activate();
      }
      return this.deactivate();
    }

    activate() {
      this.wanted = true;
      this.opGen += 1;
      const myGen = this.opGen;
      const AudioCtx = this.getAudioContextCtor();
      if (typeof AudioCtx !== 'function') {
        this.setState('unsupported');
        return this.state;
      }

      try {
        if (!this.ctx || this.ctx.state === 'closed') {
          this.ctx = new AudioCtx();
          this.osc = null;
          this.gainNode = null;
          const boundCtx = this.ctx;
          try {
            boundCtx.onstatechange = () => {
              if (this.ctx !== boundCtx || !this.wanted) return;
              if (boundCtx.state === 'running') {
                this.setState('active');
              } else if (boundCtx.state === 'suspended' || boundCtx.state === 'interrupted') {
                this.setState('waiting_gesture');
              } else if (boundCtx.state === 'closed') {
                this.osc = null;
                this.gainNode = null;
                this.ctx = null;
                if (this.wanted) {
                  this.setState('waiting_gesture');
                }
              }
            };
          } catch (_) {}
        }
        if (!this.osc || !this.gainNode) {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.type = 'sine';
          if (osc.frequency && typeof osc.frequency.setValueAtTime === 'function') {
            osc.frequency.setValueAtTime(18, this.ctx.currentTime || 0);
          } else if (osc.frequency) {
            osc.frequency.value = 18;
          }
          const t0 = Number(this.ctx.currentTime) || 0;
          if (gain.gain && typeof gain.gain.setValueAtTime === 'function') {
            gain.gain.setValueAtTime(0.00001, t0);
            if (typeof gain.gain.linearRampToValueAtTime === 'function') {
              gain.gain.linearRampToValueAtTime(0.0008, t0 + 0.05);
            } else {
              gain.gain.setValueAtTime(0.0008, t0 + 0.05);
            }
          } else if (gain.gain) {
            gain.gain.value = 0.0008;
          }
          osc.connect(gain);
          gain.connect(this.ctx.destination);
          osc.start();
          this.osc = osc;
          this.gainNode = gain;
        }

        if (this.ctx.state === 'running') {
          this.setState('active');
          return this.state;
        }

        if (typeof this.ctx.resume === 'function') {
          const ctxRef = this.ctx;
          const resumeRes = ctxRef.resume();
          if (ctxRef.state === 'running') {
            this.setState('active');
            return this.state;
          }
          this.setState('waiting_gesture');
          if (resumeRes && typeof resumeRes.then === 'function') {
            resumeRes.then(
              () => {
                if (myGen !== this.opGen || !this.wanted || this.ctx !== ctxRef) return;
                if (ctxRef.state === 'running') {
                  this.setState('active');
                }
              },
              () => {
                if (myGen !== this.opGen || !this.wanted || this.ctx !== ctxRef) return;
                this.setState('waiting_gesture');
              }
            );
          }
          return this.state;
        }

        this.setState('active');
        return this.state;
      } catch (_) {
        this.cleanupNodes();
        this.setState('unsupported');
        return this.state;
      }
    }

    onUserGesture() {
      if (!this.wanted) return this.state;
      if (this.state === 'active' && this.ctx && this.ctx.state === 'running') {
        return this.state;
      }
      return this.activate();
    }

    cleanupNodes() {
      if (this.gainNode && this.ctx) {
        try {
          const t0 = Number(this.ctx.currentTime) || 0;
          if (this.gainNode.gain && typeof this.gainNode.gain.setValueAtTime === 'function') {
            this.gainNode.gain.setValueAtTime(0, t0);
          } else if (this.gainNode.gain) {
            this.gainNode.gain.value = 0;
          }
        } catch (_) {}
      }
      if (this.osc) {
        try { this.osc.stop(); } catch (_) {}
        try { this.osc.disconnect(); } catch (_) {}
        this.osc = null;
      }
      if (this.gainNode) {
        try { this.gainNode.disconnect(); } catch (_) {}
        this.gainNode = null;
      }
      if (this.ctx) {
        const ctxRef = this.ctx;
        this.ctx = null;
        try {
          ctxRef.onstatechange = null;
        } catch (_) {}
        try {
          if (typeof ctxRef.close === 'function') {
            const p = ctxRef.close();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } else if (typeof ctxRef.suspend === 'function') {
            const p = ctxRef.suspend();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          }
        } catch (_) {}
      }
    }

    deactivate() {
      this.wanted = false;
      this.opGen += 1;
      this.cleanupNodes();
      this.setState('off');
      return this.state;
    }

    destroy() {
      return this.deactivate();
    }
  }

  /**
   * Mode 1a: Local WebRTC Loopback Keepalive (zero user-gesture, zero network traffic, zero audio icon).
   * Chromium's PageScheduler / TabLifecycleUnit exempts tabs holding an open RTCPeerConnection
   * DataChannel from 5-minute intensive background timer throttling and background tab freezing.
   * Uses strictly local loopback (`iceServers: []`) with a tiny periodic ping over DataChannel.
   */
  class WebRtcLoopbackKeepalive {
    constructor(win, onStateChange) {
      this.win = win || (typeof window !== 'undefined' ? window : null);
      this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;
      this.pc1 = null;
      this.pc2 = null;
      this.dc1 = null;
      this.dc2 = null;
      this.pingTimer = null;
      this.wanted = false;
      this.opGen = 0;
      this.state = 'off'; // 'off' | 'connecting' | 'active' | 'unsupported'
    }

    getPeerConnectionCtor() {
      const w = this.win;
      if (!w) return null;
      return w.RTCPeerConnection || w.webkitRTCPeerConnection || null;
    }

    setState(next) {
      if (this.state === next) return;
      this.state = next;
      if (this.onStateChange) {
        try {
          this.onStateChange(next);
        } catch (_) {}
      }
    }

    sync(shouldRun) {
      this.wanted = Boolean(shouldRun);
      if (this.wanted) return this.activate();
      return this.deactivate();
    }

    activate() {
      this.wanted = true;
      if ((this.state === 'active' || this.state === 'connecting') && this.pc1 && this.pc2) {
        return this.state;
      }
      this.opGen += 1;
      const myGen = this.opGen;
      const PC = this.getPeerConnectionCtor();
      if (typeof PC !== 'function') {
        this.setState('unsupported');
        return this.state;
      }

      this.cleanup();
      this.setState('connecting');

      try {
        const pc1 = new PC({ iceServers: [] });
        const pc2 = new PC({ iceServers: [] });
        this.pc1 = pc1;
        this.pc2 = pc2;

        pc1.onicecandidate = (ev) => {
          if (myGen !== this.opGen || !this.wanted || !ev || !ev.candidate) return;
          try {
            const p = pc2.addIceCandidate(ev.candidate);
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch (_) {}
        };
        pc2.onicecandidate = (ev) => {
          if (myGen !== this.opGen || !this.wanted || !ev || !ev.candidate) return;
          try {
            const p = pc1.addIceCandidate(ev.candidate);
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch (_) {}
        };

        pc2.ondatachannel = (ev) => {
          if (myGen !== this.opGen || !this.wanted || !ev || !ev.channel) return;
          this.dc2 = ev.channel;
        };

        const dc1 = pc1.createDataChannel('gmah-keepalive');
        this.dc1 = dc1;
        dc1.onopen = () => {
          if (myGen !== this.opGen || !this.wanted) return;
          this.setState('active');
          this.startPing();
        };
        dc1.onclose = () => {
          if (myGen !== this.opGen) return;
          this.stopPing();
        };

        const startHandshake = async () => {
          const offer = await pc1.createOffer();
          if (myGen !== this.opGen || !this.wanted) return;
          await pc1.setLocalDescription(offer);
          if (myGen !== this.opGen || !this.wanted) return;
          await pc2.setRemoteDescription(offer);
          if (myGen !== this.opGen || !this.wanted) return;
          const answer = await pc2.createAnswer();
          if (myGen !== this.opGen || !this.wanted) return;
          await pc2.setLocalDescription(answer);
          if (myGen !== this.opGen || !this.wanted) return;
          await pc1.setRemoteDescription(answer);
          if (myGen === this.opGen && this.wanted && dc1.readyState === 'open') {
            this.setState('active');
            this.startPing();
          }
        };

        startHandshake().catch(() => {
          if (myGen !== this.opGen) return;
          this.cleanup();
          this.setState('unsupported');
        });

        return this.state;
      } catch (_) {
        this.cleanup();
        this.setState('unsupported');
        return this.state;
      }
    }

    pulse() {
      try {
        if (this.dc1 && this.dc1.readyState === 'open' && typeof this.dc1.send === 'function') {
          this.dc1.send('1');
          return true;
        }
      } catch (_) {}
      return false;
    }

    startPing() {
      this.stopPing();
      const setInt = (this.win && this.win.setInterval) || setInterval;
      try {
        this.pingTimer = setInt(() => {
          if (!this.wanted) {
            this.stopPing();
            return;
          }
          this.pulse();
        }, 15000);
      } catch (_) {}
    }

    stopPing() {
      if (this.pingTimer !== null) {
        const clrInt = (this.win && this.win.clearInterval) || clearInterval;
        try { clrInt(this.pingTimer); } catch (_) {}
        this.pingTimer = null;
      }
    }

    cleanup() {
      this.stopPing();
      for (const ch of [this.dc1, this.dc2]) {
        if (ch) {
          try { ch.onopen = null; ch.onclose = null; ch.onmessage = null; } catch (_) {}
          try { if (typeof ch.close === 'function') ch.close(); } catch (_) {}
        }
      }
      this.dc1 = null;
      this.dc2 = null;
      for (const pc of [this.pc1, this.pc2]) {
        if (pc) {
          try { pc.onicecandidate = null; pc.ondatachannel = null; } catch (_) {}
          try { if (typeof pc.close === 'function') pc.close(); } catch (_) {}
        }
      }
      this.pc1 = null;
      this.pc2 = null;
    }

    deactivate() {
      this.wanted = false;
      this.opGen += 1;
      this.cleanup();
      this.setState('off');
      return this.state;
    }

    destroy() {
      return this.deactivate();
    }
  }

  /**
   * Mode 1b: Dedicated Blob Web Worker Heartbeat (bypasses main-thread background timer throttling).
   * Emits a lightweight tick every `intervalMs` (default 500ms) while backgrounded so scans and
   * multi-step flows stay responsive even when window.setTimeout is clamped by Chrome.
   */
  class WorkerHeartbeatKeepalive {
    constructor(win, onTick, opts) {
      this.win = win || (typeof window !== 'undefined' ? window : null);
      this.onTick = typeof onTick === 'function' ? onTick : null;
      const o = opts || {};
      this.intervalMs =
        typeof o.intervalMs === 'number' && o.intervalMs >= 100 && o.intervalMs <= 10000
          ? Math.round(o.intervalMs)
          : 500;
      this.worker = null;
      this.blobUrl = null;
      this.wanted = false;
      this.state = 'off'; // 'off' | 'active' | 'unsupported'
    }

    sync(shouldRun) {
      this.wanted = Boolean(shouldRun);
      if (this.wanted) return this.start();
      return this.stop();
    }

    start() {
      this.wanted = true;
      if (this.worker && this.state === 'active') return this.state;
      const w = this.win;
      if (
        !w ||
        typeof w.Worker !== 'function' ||
        typeof w.Blob !== 'function' ||
        !w.URL ||
        typeof w.URL.createObjectURL !== 'function'
      ) {
        this.state = 'unsupported';
        return this.state;
      }

      this.cleanup();
      try {
        const code =
          'var t=null;self.onmessage=function(e){var d=e.data||{};if(d.cmd==="start"){if(t)clearInterval(t);var ms=Math.max(150,Math.min(5000,Number(d.ms)||500));t=setInterval(function(){self.postMessage(Date.now());},ms);}else if(d.cmd==="stop"){if(t){clearInterval(t);t=null;}}};';
        const blob = new w.Blob([code], { type: 'application/javascript' });
        const url = w.URL.createObjectURL(blob);
        const worker = new w.Worker(url);
        this.blobUrl = url;
        this.worker = worker;
        worker.onmessage = (ev) => {
          if (!this.wanted) return;
          if (this.onTick) {
            try {
              this.onTick(ev && ev.data ? ev.data : Date.now());
            } catch (_) {}
          }
        };
        worker.onerror = () => {
          this.cleanup();
          this.state = 'unsupported';
        };
        worker.postMessage({ cmd: 'start', ms: this.intervalMs });
        this.state = 'active';
        return this.state;
      } catch (_) {
        this.cleanup();
        this.state = 'unsupported';
        return this.state;
      }
    }

    cleanup() {
      if (this.worker) {
        try { this.worker.postMessage({ cmd: 'stop' }); } catch (_) {}
        try { this.worker.terminate(); } catch (_) {}
        this.worker = null;
      }
      if (this.blobUrl && this.win && this.win.URL && typeof this.win.URL.revokeObjectURL === 'function') {
        try { this.win.URL.revokeObjectURL(this.blobUrl); } catch (_) {}
        this.blobUrl = null;
      }
    }

    stop() {
      this.wanted = false;
      this.cleanup();
      this.state = 'off';
      return this.state;
    }

    destroy() {
      return this.stop();
    }
  }

  const exportsObj = {
    SilentAudioKeepalive,
    WebRtcLoopbackKeepalive,
    WorkerHeartbeatKeepalive
  };
  root.GMAH_KEEPALIVE = exportsObj;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
