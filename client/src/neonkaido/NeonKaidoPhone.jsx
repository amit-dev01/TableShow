import { useCallback, useEffect, useRef, useState } from 'react';
import './nk-phone.css';

const NEUTRAL_INPUT = {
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

const STICK_DEADZONE = 0.08;
const INPUT_INTERVAL_MS = 33; // ~30 Hz

function vibrate(pattern) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore haptic failures on unsupported browsers.
  }
}

function fmtDist(meters) {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return '—';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)}KM`;
  return `${Math.max(0, Math.round(meters))}M`;
}

function formatLocation(nkState) {
  if (nkState && nkState.gig && nkState.gig.title) return nkState.gig.title;
  const z = nkState && nkState.zone;
  if (typeof z === 'string' && z.trim()) return z;
  if (z && typeof z === 'object') return z.area || z.district || 'NIGHT CITY';
  return 'NIGHT CITY';
}

function clampStick(dx, dy, maxRadius) {
  const dist = Math.hypot(dx, dy);
  if (maxRadius <= 0 || dist === 0) return { x: 0, y: 0, kx: 0, ky: 0 };
  const clamped = Math.min(dist, maxRadius);
  const nx = dx / dist;
  const ny = dy / dist;
  const rawMag = clamped / maxRadius;
  const scaled = rawMag < STICK_DEADZONE ? 0 : (rawMag - STICK_DEADZONE) / (1 - STICK_DEADZONE);
  return {
    // Shared contract: moveX right = +1, moveY up/forward = +1.
    x: Number((nx * scaled).toFixed(3)),
    y: Number((-ny * scaled).toFixed(3)),
    kx: nx * clamped,
    ky: ny * clamped,
  };
}

export default function NeonKaidoPhone({ state, nkState, sendInput }) {
  const fallbackSlot = Math.max(
    0,
    (state && Array.isArray(state.players) ? state.players : []).findIndex((p) => p.id === state.youId)
  );
  const slot = nkState && typeof nkState.slot === 'number' ? nkState.slot : fallbackSlot;
  const isP2 = slot === 1;
  const me = (nkState && nkState.me) || null;
  const mode = me && (me.mode === 'car' || me.mode === 'passenger') ? me.mode : 'foot';
  const phase = (nkState && nkState.phase) || (state && state.game && state.game.phase) || 'lobby';
  const partnerDist = nkState && typeof nkState.partnerDist === 'number' ? nkState.partnerDist : 0;
  const warpUrgent = partnerDist > 26;
  const hp = me && typeof me.hp === 'number' ? Math.max(0, Math.min(100, Math.round(me.hp))) : 100;
  const kmh = me && typeof me.speed === 'number' ? Math.round(Math.abs(me.speed) * 3.6) : 0;
  const gear = me && me.carReverse ? 'R' : kmh < 2 ? 'N' : String(Math.min(6, 1 + Math.floor(kmh / 38)));
  const boostActive = Boolean(me && me.boostActive);
  const nearCar = Boolean(me && me.nearCar);
  const nearLift = Boolean(me && me.nearLift);
  const locationLabel = formatLocation(nkState);

  // Control state
  const [stickPos, setStickPos] = useState({ x: 0, y: 0 });
  const [stickActive, setStickActive] = useState(false);
  const [moveVec, setMoveVec] = useState({ x: 0, y: 0 });
  const [sprint, setSprint] = useState(false);
  const [crouch, setCrouch] = useState(false);
  const [jump, setJump] = useState(false);
  const [interact, setInteract] = useState(false);
  const [warp, setWarp] = useState(false);
  const [autoGas, setAutoGas] = useState(true);
  const [gasHold, setGasHold] = useState(false);
  const [steerLeft, setSteerLeft] = useState(false);
  const [steerRight, setSteerRight] = useState(false);
  const [brake, setBrake] = useState(false);
  const [drift, setDrift] = useState(false);
  const [boost, setBoost] = useState(false);
  const [reset, setReset] = useState(false);
  const [horn, setHorn] = useState(false);
  const [hitFlash, setHitFlash] = useState(false);

  const inputRef = useRef({ ...NEUTRAL_INPUT });
  const stickBaseRef = useRef(null);
  const stickPtrRef = useRef(null);
  const stickCenterRef = useRef({ cx: 0, cy: 0, maxR: 52 });
  const prevModeRef = useRef(mode);
  const prevBoostRef = useRef(false);
  const prevHitRef = useRef(null);
  const hitTimerRef = useRef(null);
  const sendRef = useRef(sendInput);
  sendRef.current = sendInput;

  const buildPayload = useCallback(() => {
    const isFoot = mode === 'foot';
    const isCar = mode === 'car';
    const isPass = mode === 'passenger';
    const steer = isCar ? (steerRight ? 1 : 0) - (steerLeft ? 1 : 0) : 0;
    const throttle = isCar && !brake ? (autoGas ? 1 : gasHold ? 1 : 0) : 0;
    return {
      moveX: isFoot ? moveVec.x : 0,
      moveY: isFoot ? moveVec.y : 0,
      steer,
      throttle,
      brake: isCar && brake ? 1 : 0,
      drift: isCar && drift,
      boost: (isCar || isPass) && boost,
      sprint: isFoot && sprint,
      crouch: isFoot && crouch,
      jump: isFoot && jump,
      interact,
      reset: isCar && reset,
      warp,
      horn: isPass && horn,
    };
  }, [
    mode,
    moveVec,
    steerLeft,
    steerRight,
    autoGas,
    gasHold,
    brake,
    drift,
    boost,
    sprint,
    crouch,
    jump,
    interact,
    reset,
    warp,
    horn,
  ]);

  // Keep ref fresh and emit immediately on any control/mode change.
  useEffect(() => {
    const payload = buildPayload();
    inputRef.current = payload;
    sendRef.current(payload);
  }, [buildPayload]);

  // Emit continuously at ~30 Hz while mounted.
  useEffect(() => {
    const id = setInterval(() => {
      sendRef.current(inputRef.current);
    }, INPUT_INTERVAL_MS);
    return () => {
      clearInterval(id);
      sendRef.current({ ...NEUTRAL_INPUT });
    };
  }, []);

  const clearTransientInputs = useCallback(() => {
    stickPtrRef.current = null;
    setStickActive(false);
    setStickPos({ x: 0, y: 0 });
    setMoveVec({ x: 0, y: 0 });
    setJump(false);
    setInteract(false);
    setWarp(false);
    setGasHold(false);
    setSteerLeft(false);
    setSteerRight(false);
    setBrake(false);
    setDrift(false);
    setBoost(false);
    setReset(false);
    setHorn(false);
  }, []);

  // Reset held buttons when app loses focus or tab is backgrounded.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== 'visible') clearTransientInputs();
    };
    const onBlur = () => clearTransientInputs();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('blur', onBlur);
    };
  }, [clearTransientInputs]);

  // Mode transition cleanup + haptic cue.
  useEffect(() => {
    if (prevModeRef.current !== mode) {
      prevModeRef.current = mode;
      clearTransientInputs();
      if (mode !== 'foot') {
        setSprint(false);
        setCrouch(false);
      }
      vibrate([22, 18, 28]);
    }
  }, [mode, clearTransientInputs]);

  // Boost activation haptic.
  useEffect(() => {
    if (boostActive && !prevBoostRef.current) {
      vibrate([30, 20, 40]);
    }
    prevBoostRef.current = boostActive;
  }, [boostActive]);

  // Hit feedback haptic + subtle frame flash.
  useEffect(() => {
    if (!me) return;
    const hitAt = me.hitAt || 0;
    if (prevHitRef.current === null) {
      prevHitRef.current = hitAt;
      return;
    }
    if (hitAt && hitAt !== prevHitRef.current) {
      vibrate(55);
      setHitFlash(true);
      clearTimeout(hitTimerRef.current);
      hitTimerRef.current = setTimeout(() => setHitFlash(false), 240);
    }
    prevHitRef.current = hitAt;
  }, [me]);

  useEffect(() => () => clearTimeout(hitTimerRef.current), []);

  // Virtual thumbstick handlers (pointer-captured, single-finger tracked).
  const updateStickFromPointer = (clientX, clientY) => {
    const { cx, cy, maxR } = stickCenterRef.current;
    const res = clampStick(clientX - cx, clientY - cy, maxR);
    setStickPos({ x: res.kx, y: res.ky });
    setMoveVec({ x: res.x, y: res.y });
  };

  const onStickDown = (e) => {
    e.preventDefault();
    if (stickPtrRef.current !== null) return;
    const base = stickBaseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = Math.max(36, Math.min(rect.width, rect.height) * 0.36);
    stickCenterRef.current = { cx, cy, maxR };
    stickPtrRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    setStickActive(true);
    updateStickFromPointer(e.clientX, e.clientY);
  };

  const onStickMove = (e) => {
    if (stickPtrRef.current !== e.pointerId) return;
    e.preventDefault();
    updateStickFromPointer(e.clientX, e.clientY);
  };

  const onStickUp = (e) => {
    if (stickPtrRef.current !== e.pointerId) return;
    e.preventDefault();
    stickPtrRef.current = null;
    setStickActive(false);
    setStickPos({ x: 0, y: 0 });
    setMoveVec({ x: 0, y: 0 });
  };

  const bindHold = (setter, hapticPattern) => ({
    onPointerDown: (e) => {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
      if (hapticPattern) vibrate(hapticPattern);
      setter(true);
    },
    onPointerUp: (e) => {
      e.preventDefault();
      setter(false);
    },
    onPointerCancel: () => setter(false),
    onLostPointerCapture: () => setter(false),
    onContextMenu: (e) => e.preventDefault(),
  });

  const toggleSprint = (e) => {
    e.preventDefault();
    vibrate(12);
    setSprint((v) => {
      const next = !v;
      if (next) setCrouch(false);
      return next;
    });
  };

  const toggleCrouch = (e) => {
    e.preventDefault();
    vibrate(12);
    setCrouch((v) => {
      const next = !v;
      if (next) setSprint(false);
      return next;
    });
  };

  const modeLabel = mode === 'car' ? 'DRIVING' : mode === 'passenger' ? 'PASSENGER' : 'ON FOOT';
  const interactHighlight = nearCar || nearLift;
  const interactLabel = nearLift ? 'LIFT' : nearCar ? 'CAR' : 'USE';

  return (
    <div
      className={`nk-phone ${isP2 ? 'p2' : 'p1'} mode-${mode}${hitFlash ? ' is-hit' : ''}${boostActive ? ' is-boost' : ''}`}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="nk-grid-bg" aria-hidden="true" />

      <header className="nk-header">
        <div className="nk-id-group">
          <span className="nk-slot-pill">{isP2 ? 'P2' : 'P1'}</span>
          <span className="nk-mode-pill">{modeLabel}</span>
        </div>

        <div className="nk-loc-strip">
          <span className="nk-loc-text">{locationLabel}</span>
          <div className="nk-sub-stats">
            <span className="nk-hp-chip" aria-label={`Health ${hp}`}>
              <i style={{ width: `${hp}%` }} />
              <span>HP {hp}</span>
            </span>
            <span className={`nk-dist-chip${warpUrgent ? ' far' : ''}`} aria-label="Partner distance">
              <small>{isP2 ? 'P1' : 'P2'}</small> {fmtDist(partnerDist)}
            </span>
          </div>
        </div>

        <button
          type="button"
          className={`nk-warp-btn${warpUrgent ? ' urgent' : ''}${warp ? ' active' : ''}`}
          {...bindHold(setWarp, [20, 20, 35])}
          aria-label="Warp to partner"
        >
          WARP
        </button>
      </header>

      {phase === 'lobby' && !me && (
        <div className="nk-lobby-banner">
          READY · WAITING FOR HOST TO START
        </div>
      )}

      {mode === 'foot' && (
        <main className="nk-stage nk-foot-stage">
          <section className="nk-stick-col">
            <div
              className={`nk-stick-zone${stickActive ? ' active' : ''}`}
              ref={stickBaseRef}
              onPointerDown={onStickDown}
              onPointerMove={onStickMove}
              onPointerUp={onStickUp}
              onPointerCancel={onStickUp}
              onLostPointerCapture={onStickUp}
              role="application"
              aria-label="Movement thumbstick"
            >
              <div className="nk-stick-ring" aria-hidden="true">
                <i className={`nk-dir up${moveVec.y > 0.25 ? ' on' : ''}`} />
                <i className={`nk-dir right${moveVec.x > 0.25 ? ' on' : ''}`} />
                <i className={`nk-dir down${moveVec.y < -0.25 ? ' on' : ''}`} />
                <i className={`nk-dir left${moveVec.x < -0.25 ? ' on' : ''}`} />
                <div
                  className="nk-stick-knob"
                  style={{ transform: `translate3d(${stickPos.x}px, ${stickPos.y}px, 0)` }}
                />
              </div>
              <span className="nk-stick-caption">MOVE</span>
            </div>
          </section>

          <section className="nk-foot-actions">
            <button
              type="button"
              className={`nk-btn nk-interact-btn${interactHighlight ? ' hot' : ''}${interact ? ' active' : ''}`}
              {...bindHold(setInteract, 24)}
              aria-label={nearLift ? 'Use lift' : nearCar ? 'Enter vehicle' : 'Interact'}
            >
              <span className="nk-btn-k">F</span>
              <b>{interactLabel}</b>
            </button>

            <button
              type="button"
              className={`nk-btn nk-jump-btn${jump ? ' active' : ''}`}
              {...bindHold(setJump, 15)}
              aria-label="Jump"
            >
              <b>JUMP</b>
            </button>

            <div className="nk-stance-row">
              <button
                type="button"
                className={`nk-btn nk-toggle-btn${sprint ? ' on' : ''}`}
                onPointerDown={toggleSprint}
                onContextMenu={(e) => e.preventDefault()}
                aria-pressed={sprint}
              >
                <span>SPRINT</span>
                <small>{sprint ? 'ON' : 'OFF'}</small>
              </button>

              <button
                type="button"
                className={`nk-btn nk-toggle-btn${crouch ? ' on' : ''}`}
                onPointerDown={toggleCrouch}
                onContextMenu={(e) => e.preventDefault()}
                aria-pressed={crouch}
              >
                <span>CROUCH</span>
                <small>{crouch ? 'ON' : 'OFF'}</small>
              </button>
            </div>
          </section>
        </main>
      )}

      {mode === 'car' && (
        <main className="nk-stage nk-car-stage">
          <section className="nk-steer-col">
            <button
              type="button"
              className={`nk-btn nk-steer-btn${steerLeft ? ' active' : ''}`}
              {...bindHold(setSteerLeft)}
              aria-label="Steer Left"
            >
              <span>◀</span>
            </button>
            <button
              type="button"
              className={`nk-btn nk-steer-btn${steerRight ? ' active' : ''}`}
              {...bindHold(setSteerRight)}
              aria-label="Steer Right"
            >
              <span>▶</span>
            </button>
          </section>

          <section className="nk-telemetry">
            <div className="nk-car-name">{(me && me.carName) || 'VEHICLE'}</div>
            <div className={`nk-speedo${boostActive ? ' boost' : ''}`}>
              <span className="nk-kmh">{kmh}</span>
              <div className="nk-speed-meta">
                <span className="nk-unit">KM/H</span>
                <span className={`nk-gear${gear === 'R' ? ' rev' : ''}`}>{gear}</span>
              </div>
            </div>
            <div className="nk-speed-bar" aria-hidden="true">
              <i style={{ width: `${Math.min(100, (kmh / 220) * 100)}%` }} />
            </div>
            <div className="nk-car-util-row">
              <button
                type="button"
                className={`nk-btn nk-mini-btn${autoGas ? ' on' : ''}`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  vibrate(10);
                  setAutoGas((v) => {
                    if (v) setGasHold(false);
                    return !v;
                  });
                }}
                onContextMenu={(e) => e.preventDefault()}
                aria-pressed={autoGas}
              >
                AUTO GAS {autoGas ? 'ON' : 'OFF'}
              </button>
            </div>
          </section>

          <section className="nk-drive-actions">
            <div className="nk-drive-top">
              <button
                type="button"
                className={`nk-btn nk-mini-btn nk-exit-btn${interact ? ' active' : ''}`}
                {...bindHold(setInteract, 24)}
                aria-label="Exit vehicle"
              >
                EXIT
              </button>
              <button
                type="button"
                className={`nk-btn nk-mini-btn nk-reset-btn${reset ? ' active' : ''}`}
                {...bindHold(setReset, 18)}
                aria-label="Reset vehicle"
              >
                RESET
              </button>
            </div>

            <button
              type="button"
              className={`nk-btn nk-boost-btn${boost ? ' active' : ''}${boostActive ? ' firing' : ''}`}
              {...bindHold(setBoost, 16)}
              aria-label="Boost"
            >
              <b>BOOST</b>
            </button>

            <div className="nk-drive-bottom">
              <button
                type="button"
                className={`nk-btn nk-drift-btn${drift ? ' active' : ''}`}
                {...bindHold(setDrift)}
                aria-label="Drift handbrake"
              >
                DRIFT
              </button>
              <button
                type="button"
                className={`nk-btn nk-brake-btn${brake ? ' active' : ''}`}
                {...bindHold(setBrake)}
                aria-label="Brake or reverse"
              >
                BRK
              </button>
            </div>

            {!autoGas && (
              <button
                type="button"
                className={`nk-btn nk-gas-btn${gasHold ? ' active' : ''}`}
                {...bindHold(setGasHold)}
                aria-label="Hold gas"
              >
                GAS
              </button>
            )}
          </section>
        </main>
      )}

      {mode === 'passenger' && (
        <main className="nk-stage nk-pass-stage">
          <section className="nk-pass-hud">
            <div className="nk-car-name">{(me && me.carName) || 'RIDE-ALONG'}</div>
            <div className={`nk-speedo pass${boostActive ? ' boost' : ''}`}>
              <span className="nk-kmh">{kmh}</span>
              <div className="nk-speed-meta">
                <span className="nk-unit">KM/H</span>
                <span className="nk-gear">{gear}</span>
              </div>
            </div>
            <div className="nk-pass-sub">
              {isP2 ? 'P1' : 'P2'} DRIVING · HELP WITH NITRO
            </div>
          </section>

          <section className="nk-pass-actions">
            <button
              type="button"
              className={`nk-btn nk-pass-boost${boost ? ' active' : ''}${boostActive ? ' firing' : ''}`}
              {...bindHold(setBoost, 20)}
              aria-label="Boost driver"
            >
              <b>BOOST</b>
              <small>OVERDRIVE</small>
            </button>

            <div className="nk-pass-row">
              <button
                type="button"
                className={`nk-btn nk-horn-btn${horn ? ' active' : ''}`}
                {...bindHold(setHorn, 18)}
                aria-label="Horn"
              >
                <b>HORN</b>
              </button>
              <button
                type="button"
                className={`nk-btn nk-pass-exit${interact ? ' active' : ''}`}
                {...bindHold(setInteract, 24)}
                aria-label="Exit vehicle"
              >
                <b>EXIT</b>
              </button>
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
