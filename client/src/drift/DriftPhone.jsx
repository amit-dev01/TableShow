import { useEffect, useRef, useState } from 'react';
import { AVATARS } from '../shared.js';

// Touch-friendly controller for Nightline Drift phones.
// Supports landscape or portrait, auto-accelerate toggle, drift, boost, and haptics.
export default function DriftPhone({ g, snapshot, sendInput, avatar }) {
  const [autoGas, setAutoGas] = useState(true);
  const [steerLeft, setSteerLeft] = useState(false);
  const [steerRight, setSteerRight] = useState(false);
  const [brake, setBrake] = useState(false);
  const [drift, setDrift] = useState(false);
  const [boost, setBoost] = useState(false);
  const stateRef = useRef({ steer: 0, throttle: 1, brake: 0, drift: false, boost: false });
  const prevBoostRef = useRef(0);
  const prevHitRef = useRef(0);

  const me = (snapshot && snapshot.cars && snapshot.cars.find((c) => c.id === (g.me && g.me.id))) || g.me;
  const phase = (snapshot && snapshot.phase) || g.phase;
  const cdMs = (snapshot && typeof snapshot.cd === 'number') ? snapshot.cd : (g.remainingMs || 0);

  useEffect(() => {
    const steer = (steerRight ? 1 : 0) - (steerLeft ? 1 : 0);
    const throttle = brake ? 0 : (autoGas ? 1 : 0.85);
    stateRef.current = { steer, throttle, brake: brake ? 1 : 0, drift, boost };
    sendInput(stateRef.current);
  }, [steerLeft, steerRight, brake, drift, boost, autoGas, sendInput]);

  useEffect(() => {
    const id = setInterval(() => {
      if (phase === 'racing' || phase === 'countdown') sendInput(stateRef.current);
    }, 65);
    return () => clearInterval(id);
  }, [phase, sendInput]);

  // Tactile vibration feedback on boost fire and wall/car hits (Prompt 43).
  useEffect(() => {
    if (!me || typeof navigator === 'undefined' || !navigator.vibrate) return;
    if (me.bt > 0.1 && prevBoostRef.current <= 0.1) {
      navigator.vibrate([35, 25, 45]);
    }
    prevBoostRef.current = me.bt || 0;
    if (me.ha && me.ha !== prevHitRef.current) {
      navigator.vibrate(Math.round(30 + (me.hs || 0.3) * 80));
      prevHitRef.current = me.ha;
    }
  }, [me]);

  const bindHold = (setter) => ({
    onPointerDown: (e) => {
      e.preventDefault();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      setter(true);
    },
    onPointerUp: (e) => {
      e.preventDefault();
      setter(false);
    },
    onPointerCancel: () => setter(false),
    onLostPointerCapture: () => setter(false),
  });

  if (phase === 'finished' && Array.isArray(g.results)) {
    const mine = g.results.find((r) => g.me && r.id === g.me.id) || g.results[0];
    return (
      <div className="phone-body center">
        <div className="role-card drift-finish">
          <span className="label">{(g.cityId || 'KOLKATA').toUpperCase()} · FINISH</span>
          <div className="big-word">P{mine ? mine.rank : '-'}</div>
          <p>
            Drift Score: <b>{mine ? mine.driftScore : 0}</b>
            {mine && mine.driftCrown ? ' · DRIFT CROWN' : ''}
          </p>
        </div>
        <div className="card drift-mini-board">
          {g.results.slice(0, 5).map((r) => (
            <div className="drift-res-row" key={r.id}>
              <b>P{r.rank}</b>
              <span className="drift-dot" style={{ background: r.color }} />
              <span>{r.name}</span>
              <small>{r.driftScore} pts</small>
            </div>
          ))}
        </div>
        <p className="muted center-text">Host can restart or pick the next city.</p>
      </div>
    );
  }

  const speedKmh = me ? Math.round((me.sp || 0) * 3.6) : 0;
  const rank = me ? me.rk : '-';
  const lap = me ? me.lp : 1;
  const totalLaps = g.laps || 3;
  const boostFuel = me ? me.bf : 0;
  const driftTier = me ? me.dt : 0;
  const av = AVATARS[(avatar || 0) % AVATARS.length];

  return (
    <div className="drift-pad">
      <div className="drift-pad-top">
        <div className="drift-stat">
          <span>POS</span>
          <b>P{rank}</b>
        </div>
        <div className="drift-stat">
          <span>LAP</span>
          <b>{lap}/{totalLaps}</b>
        </div>
        <div className="drift-stat">
          <span>KM/H</span>
          <b>{speedKmh}</b>
        </div>
        <button
          className={'drift-chip' + (autoGas ? ' on' : '')}
          onClick={() => setAutoGas((v) => !v)}
        >
          {autoGas ? 'AUTO GAS' : 'TAP GAS'}
        </button>
      </div>

      <div className="drift-meters">
        <div className="drift-bar-wrap">
          <span>NITRO</span>
          <div className="drift-bar"><i style={{ width: `${boostFuel}%`, background: boostFuel >= 25 ? '#38bdf8' : '#475569' }} /></div>
        </div>
        <div className="drift-bar-wrap">
          <span>DRIFT T{driftTier}</span>
          <div className="drift-bar"><i style={{ width: `${me ? me.dc : 0}%`, background: driftTier >= 3 ? '#ff4d8d' : driftTier >= 2 ? '#f59e0b' : '#34d399' }} /></div>
        </div>
      </div>

      {phase === 'countdown' && (
        <div className="drift-cd-banner">
          GET READY · {Math.max(1, Math.ceil(cdMs / 1000))}
        </div>
      )}

      {me && me.ww === 1 && (
        <div className="drift-wrong">WRONG WAY</div>
      )}

      <div className="drift-controls">
        <div className="drift-steer-col">
          <button
            className={'drift-btn steer' + (steerLeft ? ' active' : '')}
            {...bindHold(setSteerLeft)}
            aria-label="Steer Left"
          >
            ◀
          </button>
          <button
            className={'drift-btn steer' + (steerRight ? ' active' : '')}
            {...bindHold(setSteerRight)}
            aria-label="Steer Right"
          >
            ▶
          </button>
        </div>

        <div className="drift-mid-avatar">
          <span className="av" style={{ width: 42, height: 42, background: av.color, fontSize: 22 }}>{av.emoji}</span>
          <small>{me ? `${me.ds} DRIFT` : ''}</small>
        </div>

        <div className="drift-act-col">
          <button
            className={'drift-btn boost' + (boost ? ' active' : '') + (boostFuel >= 25 ? ' ready' : '')}
            {...bindHold(setBoost)}
            aria-label="Boost"
          >
            BOOST
          </button>
          <div className="drift-sub-acts">
            <button
              className={'drift-btn drift' + (drift ? ' active' : '')}
              {...bindHold(setDrift)}
              aria-label="Drift"
            >
              DRIFT
            </button>
            <button
              className={'drift-btn brake' + (brake ? ' active' : '')}
              {...bindHold(setBrake)}
              aria-label="Brake"
            >
              BRK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
