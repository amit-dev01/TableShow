// Co-op networking bridge via TableShow Socket.IO relay + QR Join Overlay.
// Loaded and initialized only when URL contains ?coop=1 or ?room=CODE.
import '../ui/hud.css';

export function defaultInput() {
  return {
    moveX: 0,
    moveY: 0,
    steer: 0,
    throttle: 0,
    brake: 0,
    drift: false,
    boost: false,
    sprint: false,
    crouch: false,
    jump: false,
    interact: false,
    reset: false,
    warp: false,
    horn: false,
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : 0);

function normalizeInput(raw) {
  const r = raw || {};
  // Support both signed throttle (-1..1) and split throttle (0..1) + brake (0..1)
  const brake = num(r.brake, 0, 1);
  let throttle = num(r.throttle, -1, 1);
  if (brake > 0.01 && throttle >= 0) throttle = Math.max(-1, throttle - brake);
  return {
    moveX: num(r.moveX, -1, 1),
    moveY: num(r.moveY, -1, 1),
    steer: num(r.steer, -1, 1),
    throttle,
    brake,
    drift: !!r.drift,
    boost: !!r.boost,
    sprint: !!r.sprint,
    crouch: !!r.crouch,
    jump: !!r.jump,
    interact: !!r.interact,
    reset: !!r.reset,
    warp: !!r.warp,
    horn: !!r.horn,
  };
}

function hasActiveSignal(inp) {
  return (
    Math.abs(inp.moveX) > 0.03 ||
    Math.abs(inp.moveY) > 0.03 ||
    Math.abs(inp.steer) > 0.03 ||
    Math.abs(inp.throttle) > 0.03 ||
    inp.brake > 0.03 ||
    inp.drift || inp.boost || inp.sprint || inp.crouch ||
    inp.jump || inp.interact || inp.reset || inp.warp || inp.horn
  );
}

function loadSocketIO(timeoutMs = 4500) {
  if (window.io) return Promise.resolve(window.io);
  return new Promise((resolve) => {
    let done = false;
    const finish = (val) => { if (!done) { done = true; clearTimeout(timer); resolve(val); } };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const script = document.createElement('script');
    script.src = '/socket.io/socket.io.js';
    script.async = true;
    script.onload = () => finish(window.io || null);
    script.onerror = () => finish(null);
    document.head.appendChild(script);
  });
}

export class CoopNet {
  constructor(ctx) {
    this.ctx = ctx;
    this.socket = null;
    this.connected = false;
    this.offline = false;
    this.roomCode = new URLSearchParams(location.search).get('room')?.trim().toUpperCase() || '';
    this.qr = null;
    this.joinUrl = '';
    this.players = [];
    this.inputs = ctx.coopInputs || [defaultInput(), defaultInput()];
    this.phoneInputs = [defaultInput(), defaultInput()];
    this.phoneLastAt = [0, 0];
    this.phoneActiveAt = [0, 0];
    this._lastEmit = 0;
    this._startListeners = [];
    this.started = false;
    this.overlay = null;
    this.overlayVisible = true;
    this.errorText = '';
    this.worldReady = false;
    this.loadProgress = 0;
    this.loadText = 'INITIALIZING WORLD...';
    this.buildOverlay();
  }

  onStart(fn) {
    this._startListeners.push(fn);
  }

  triggerStart() {
    this.started = true;
    this.setOverlayVisible(false);
    for (const fn of this._startListeners) {
      try { fn(); } catch (e) { console.warn('[net] onStart listener error', e); }
    }
  }

  isPhoneConnected(slot) {
    const p = this.players[slot];
    return !!(p && p.connected !== false);
  }

  // True while phone has sent non-neutral input recently (keeps KB fallback from fighting live touch).
  isPhoneActive(slot, activeWindowMs = 700) {
    return performance.now() - this.phoneActiveAt[slot] < activeWindowMs;
  }

  async connect({ timeoutMs = 2500 } = {}) {
    const io = await loadSocketIO(timeoutMs);
    if (!io) {
      this.offline = true;
      this.errorText = 'Relay offline — play locally with WASD (P1) + IJKL (P2)';
      this.renderOverlay();
      return false;
    }

    return new Promise((resolve) => {
      let settled = false;
      const settle = (ok) => { if (!settled) { settled = true; clearTimeout(timer); resolve(ok); } };
      const timer = setTimeout(() => {
        if (!this.roomCode) this.errorText = 'Connecting slowly — local keyboard ready';
        this.renderOverlay();
        settle(false);
      }, timeoutMs);

      const socket = io({
        transports: ['websocket', 'polling'],
        reconnectionAttempts: 12,
        timeout: 4000,
      });
      this.socket = socket;

      const joinRoom = () => {
        const qsRoom = new URLSearchParams(location.search).get('room')?.trim().toUpperCase() || '';
        const targetCode = this.roomCode || qsRoom;
        const onAck = (res) => {
          if (res && res.ok) {
            this.roomCode = res.code || targetCode;
            this.errorText = '';
            socket.emit('action', { type: 'startNeonKaido' }, () => {});
            this.renderOverlay();
            settle(true);
          } else {
            this.errorText = res?.error || 'Could not join room';
            if (targetCode) {
              // Fall back cleanly to creating a fresh room if ?room=CODE expired
              socket.emit('screen:create', {}, (cRes) => {
                if (cRes && cRes.ok) {
                  this.roomCode = cRes.code;
                  this.errorText = '';
                  socket.emit('action', { type: 'startNeonKaido' }, () => {});
                  this.renderOverlay();
                  settle(true);
                } else {
                  this.renderOverlay();
                  settle(false);
                }
              });
            } else {
              this.renderOverlay();
              settle(false);
            }
          }
        };
        if (targetCode) socket.emit('screen:join', { code: targetCode }, onAck);
        else socket.emit('screen:create', {}, onAck);
      };

      socket.on('connect', () => {
        this.connected = true;
        this.offline = false;
        joinRoom();
      });

      socket.on('disconnect', () => {
        this.connected = false;
        this.errorText = 'Reconnecting to TableShow relay...';
        this.renderOverlay();
      });

      socket.on('connect_error', () => {
        this.connected = false;
        this.offline = true;
        this.errorText = 'Relay unavailable — play locally with WASD (P1) + IJKL (P2)';
        this.renderOverlay();
        settle(false);
      });

      socket.on('screen:state', (state) => {
        if (!state) return;
        this.roomCode = state.code || this.roomCode;
        this.qr = state.qr || this.qr;
        this.joinUrl = state.joinUrl || this.joinUrl;
        this.players = Array.isArray(state.players) ? state.players : [];
        this.errorText = '';
        this.renderOverlay();
      });

      socket.on('nk:input', (payload) => {
        if (!payload) return;
        const slot = payload.slot;
        if (slot !== 0 && slot !== 1) return;
        const norm = normalizeInput(payload);
        this.phoneInputs[slot] = norm;
        const now = performance.now();
        this.phoneLastAt[slot] = now;
        if (hasActiveSignal(norm)) this.phoneActiveAt[slot] = now;
        // Mirror immediately so vehicles/player see zero-latency phone updates
        Object.assign(this.inputs[slot], norm);
      });
    });
  }

  emitState(payload) {
    if (!this.socket || !this.connected) return;
    const now = performance.now();
    if (now - this._lastEmit < 100) return; // 10 Hz cap
    this._lastEmit = now;
    this.socket.volatile.emit('nk:state', payload);
  }

  buildOverlay() {
    // Mount directly on document.body so #hud's stacking context never traps the QR overlay behind #loading (z-index: 10).
    const host = document.body;
    const el = document.createElement('div');
    el.className = 'nk-qr-overlay';
    el.innerHTML = `
      <div class="nk-qr-card" role="dialog" aria-label="NEON KAIDO 2-Player Co-op Join">
        <div class="nk-qr-head">
          <div class="nk-qr-kicker">TABLESHOW // 2P PHONE CO-OP</div>
          <div class="nk-qr-title">NEON <span>KAIDO</span></div>
          <div class="nk-qr-sub">Scan with two phones to drive &amp; explore on this screen together.</div>
        </div>
        <div class="nk-qr-body">
          <div class="nk-qr-frame">
            <img class="nk-qr-img" alt="Scan to join room" style="display:none" />
            <div class="nk-qr-placeholder">CONNECTING...</div>
          </div>
          <div class="nk-qr-side">
            <div class="nk-qr-code-box">
              <div class="nk-qr-lbl">ROOM CODE</div>
              <div class="nk-qr-code">-----</div>
              <div class="nk-qr-url"></div>
            </div>
            <div class="nk-qr-pills">
              <div class="nk-qr-pill p1">
                <span class="tag">P1</span>
                <div class="meta">
                  <div class="st">Waiting for phone...</div>
                  <div class="kb">KB: WASD · Space · Shift · F</div>
                </div>
                <span class="dot"></span>
              </div>
              <div class="nk-qr-pill p2">
                <span class="tag">P2</span>
                <div class="meta">
                  <div class="st">Waiting for phone...</div>
                  <div class="kb">KB: IJKL · O · P · U</div>
                </div>
                <span class="dot"></span>
              </div>
            </div>
            <div class="nk-qr-err" style="display:none"></div>
          </div>
        </div>
        <div class="nk-qr-load">
          <div class="nk-qr-load-txt">INITIALIZING WORLD...</div>
          <div class="nk-qr-load-bar"><i></i></div>
        </div>
        <div class="nk-qr-actions">
          <button type="button" class="nk-qr-start">START CO-OP</button>
          <a class="nk-qr-solo" href="/neon-kaido/">SOLO MODE</a>
        </div>
      </div>
    `;
    host.appendChild(el);
    this.overlay = el;
    this._els = {
      img: el.querySelector('.nk-qr-img'),
      placeholder: el.querySelector('.nk-qr-placeholder'),
      code: el.querySelector('.nk-qr-code'),
      url: el.querySelector('.nk-qr-url'),
      err: el.querySelector('.nk-qr-err'),
      p1: el.querySelector('.nk-qr-pill.p1'),
      p2: el.querySelector('.nk-qr-pill.p2'),
      load: el.querySelector('.nk-qr-load'),
      loadTxt: el.querySelector('.nk-qr-load-txt'),
      loadBar: el.querySelector('.nk-qr-load-bar i'),
      start: el.querySelector('.nk-qr-start'),
    };
    this._els.start.addEventListener('click', (e) => {
      e.stopPropagation();
      this.triggerStart();
    });
    // Allow clicking outside card to resume once started
    el.addEventListener('click', (e) => {
      if (e.target === el && this.started) this.setOverlayVisible(false);
    });
    this.renderOverlay();
  }

  setLoadProgress(progress, label = '') {
    const p = clamp(typeof progress === 'number' && Number.isFinite(progress) ? progress : 0, 0, 1);
    this.loadProgress = p;
    if (this.worldReady) return;
    const pct = Math.round(p * 100);
    const clean = String(label || 'LOADING').toUpperCase();
    this.loadText = `LOADING ${pct}% · ${clean}`;
    if (this._els?.loadTxt) this._els.loadTxt.textContent = this.loadText;
    if (this._els?.loadBar) this._els.loadBar.style.width = `${pct}%`;
  }

  setWorldReady() {
    this.worldReady = true;
    this.loadProgress = 1;
    this.loadText = 'WORLD READY';
    if (this._els?.load) this._els.load.classList.add('ready');
    if (this._els?.loadTxt) this._els.loadTxt.textContent = 'WORLD READY';
    if (this._els?.loadBar) this._els.loadBar.style.width = '100%';
  }

  setOverlayVisible(visible) {
    this.overlayVisible = !!visible;
    if (!this.overlay) return;
    this.overlay.classList.toggle('hidden', !this.overlayVisible);
    if (this._els?.start) {
      this._els.start.textContent = this.started ? 'RESUME CO-OP' : 'START CO-OP';
    }
  }

  toggleOverlay() {
    this.setOverlayVisible(!this.overlayVisible);
  }

  renderOverlay() {
    if (!this._els) return;
    const { img, placeholder, code, url, err, p1, p2 } = this._els;
    if (this.qr) {
      img.src = this.qr;
      img.style.display = 'block';
      placeholder.style.display = 'none';
    } else {
      img.style.display = 'none';
      placeholder.style.display = 'grid';
      placeholder.textContent = this.offline ? 'OFFLINE' : 'LOADING QR...';
    }
    code.textContent = this.roomCode || (this.offline ? 'LOCAL' : '-----');
    url.textContent = this.joinUrl ? this.joinUrl.replace(/^https?:\/\//, '') : (this.offline ? 'Keyboard co-op active' : '');

    if (this.errorText) {
      err.style.display = 'block';
      err.textContent = this.errorText;
    } else {
      err.style.display = 'none';
    }

    const updatePill = (pill, slot) => {
      const p = this.players[slot];
      const on = !!(p && p.connected !== false);
      pill.classList.toggle('connected', on);
      pill.querySelector('.st').textContent = on ? (p.name || `PLAYER ${slot + 1}`) : 'Waiting for phone...';
    };
    updatePill(p1, 0);
    updatePill(p2, 1);
  }
}
