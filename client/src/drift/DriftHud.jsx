import { useState } from 'react';
import { EFFECT_LABELS, DEFAULT_EFFECTS, QUALITY_PRESETS } from './effectsConfig.js';
import { getCityList } from './tracks.js';

// Prompt 45 clean corner HUD: one type family, 3 sizes, 8px grid,
// unobstructed center viewport, 4.5:1 contrast with soft gradients, no bloom on HUD.
export default function DriftHud({
  g,
  snapshot,
  effects,
  setEffects,
  metrics,
  gameAction,
  backToLobby,
}) {
  const [debugOpen, setDebugOpen] = useState(false);
  const cities = (g && g.cities) || getCityList();
  const cityId = (snapshot && snapshot.cityId) || (g && g.cityId) || 'kolkata';
  const phase = (snapshot && snapshot.phase) || (g && g.phase) || 'countdown';
  const cars = (snapshot && snapshot.cars) || (g && g.cars) || [];
  const cdMs = (snapshot && typeof snapshot.cd === 'number') ? snapshot.cd : ((g && g.remainingMs) || 0);
  const fgMs = (snapshot && typeof snapshot.fg === 'number') ? snapshot.fg : 0;
  const sorted = [...cars].sort((a, b) => (a.rk || 9) - (b.rk || 9));
  const humans = cars.filter((c) => !c.ai);
  const isSplit = humans.length === 2;
  const hero = humans[0] || sorted[0] || null;
  const totalLaps = (g && g.laps) || 3;

  const toggleEffect = (key) => {
    setEffects((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="drift-hud">
      {/* Split-screen crisp center divider when exactly 2 human players race */}
      {isSplit && <div className="drift-split-divider" />}

      {/* Top-Left: Standings / Race Position */}
      <div className="drift-corner top-left">
        <div className="drift-kicker">
          {cityId.toUpperCase()} · LAP {hero ? hero.lp : 1}/{totalLaps}
        </div>
        <div className="drift-board">
          {sorted.slice(0, 6).map((c) => (
            <div className={'drift-row' + (!c.ai ? ' human' : '')} key={c.id}>
              <span className="drift-pos">{c.rk}</span>
              <span className="drift-swatch" style={{ background: c.c }} />
              <span className="drift-rname">{c.n}</span>
              <span className="drift-rval">{c.ds + c.cp}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Top-Right: City Switcher + Graphics Toggle + Lobby */}
      <div className="drift-corner top-right">
        <div className="drift-top-bar">
          <div className="drift-city-tabs">
            {cities.map((c) => (
              <button
                key={c.id}
                className={'drift-tab' + (cityId === c.id ? ' on' : '')}
                onClick={() => gameAction('setCity', { cityId: c.id })}
              >
                {c.name}
              </button>
            ))}
          </div>
          <button
            className={'drift-tab' + (debugOpen ? ' on' : '')}
            onClick={() => setDebugOpen((v) => !v)}
            aria-expanded={debugOpen}
            aria-controls="drift-gfx-panel"
            title="Toggle PDF Graphics Passes & Metrics"
          >
            GFX {metrics ? `${metrics.fps}fps` : ''}
          </button>
          <button className="drift-tab" onClick={backToLobby}>
            Lobby
          </button>
        </div>

        {debugOpen && (
          <div className="drift-gfx-panel" id="drift-gfx-panel">
            <div className="drift-gfx-metrics">
              <span><b>{metrics ? metrics.ms.toFixed(1) : '--'}</b> ms</span>
              <span><b>{metrics ? metrics.fps : '--'}</b> fps</span>
              <span><b>{metrics ? metrics.calls : '--'}</b> calls</span>
              <span><b>{metrics ? Math.round(metrics.tris / 1000) : '--'}k</b> tris</span>
            </div>

            <div className="drift-gfx-row">
              <label>Tone Map</label>
              <div className="drift-seg">
                <button
                  className={effects.toneMapping === 'aces' ? 'on' : ''}
                  onClick={() => setEffects((p) => ({ ...p, toneMapping: 'aces' }))}
                >
                  ACES
                </button>
                <button
                  className={effects.toneMapping === 'agx' ? 'on' : ''}
                  onClick={() => setEffects((p) => ({ ...p, toneMapping: 'agx' }))}
                >
                  AgX
                </button>
              </div>
            </div>

            <div className="drift-gfx-row">
              <label>Time</label>
              <div className="drift-seg">
                {['night', 'dusk', 'golden', 'overcast'].map((t) => (
                  <button
                    key={t}
                    className={effects.timePreset === t ? 'on' : ''}
                    onClick={() => setEffects((p) => ({ ...p, timePreset: t }))}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="drift-gfx-row">
              <label>Quality</label>
              <div className="drift-seg">
                {Object.entries(QUALITY_PRESETS).map(([k, v]) => (
                  <button
                    key={k}
                    className={effects.quality === k ? 'on' : ''}
                    onClick={() => setEffects((p) => ({ ...p, quality: k }))}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>

            {effects.storm && (
              <div className="drift-gfx-row">
                <label>Storm {Math.round((effects.stormIntensity ?? 0.65) * 100)}%</label>
                <input
                  type="range"
                  aria-label="Storm intensity"
                  min="0"
                  max="1"
                  step="0.05"
                  value={effects.stormIntensity ?? 0.65}
                  onChange={(e) => setEffects((p) => ({ ...p, stormIntensity: Number(e.target.value) }))}
                />
              </div>
            )}

            <div className="drift-gfx-row">
              <label>Fog {effects.fogDensity.toFixed(3)}</label>
              <input
                type="range"
                aria-label="Fog density"
                min="0"
                max="0.06"
                step="0.002"
                value={effects.fogDensity}
                onChange={(e) => setEffects((p) => ({ ...p, fogDensity: Number(e.target.value) }))}
              />
            </div>

            <div className="drift-gfx-list">
              {EFFECT_LABELS.map((item) => (
                <button
                  key={item.key}
                  className={'drift-toggle' + (effects[item.key] ? ' on' : '')}
                  onClick={() => toggleEffect(item.key)}
                >
                  <span>{item.label}</span>
                  <b>{effects[item.key] ? 'ON' : 'OFF'}</b>
                </button>
              ))}
            </div>
            <button
              className="drift-tab drift-gfx-reset"
              onClick={() => setEffects({ ...DEFAULT_EFFECTS })}
            >
              Reset all passes
            </button>
          </div>
        )}
      </div>

      {/* Center only during countdown or finish (stays clear during racing per Prompt 45) */}
      {phase === 'countdown' && (
        <div className="drift-center-banner">
          <div className="drift-cd-num">{cdMs > 450 ? Math.ceil(cdMs / 1000) : 'GO!'}</div>
          <div className="drift-cd-sub">{g && g.soloMode ? 'WASD / Arrows · Space Drift · Shift Boost' : 'Steer & drift on your phones'}</div>
        </div>
      )}

      {phase === 'racing' && fgMs > 0 && (
        <div className="drift-finish-clock">Finish in {Math.ceil(fgMs / 1000)}s</div>
      )}

      {phase === 'finished' && Array.isArray(g && g.results) && (
        <div className="drift-podium-overlay">
          <div className="drift-podium-card">
            <div className="drift-kicker">{cityId.toUpperCase()} · RACE COMPLETE</div>
            <h2 className="drift-podium-title">{g.results[0] ? `${g.results[0].name} wins` : 'Finished'}</h2>
            <div className="drift-podium-list">
              {g.results.map((r) => (
                <div className={'drift-podium-row' + (r.rank === 1 ? ' first' : '')} key={r.id}>
                  <b>P{r.rank}</b>
                  <span className="drift-swatch" style={{ background: r.color }} />
                  <span className="drift-pname">{r.name}</span>
                  <span className="drift-ptime">{r.finishTime != null ? `${r.finishTime.toFixed(1)}s` : 'DNF'}</span>
                  <span className="drift-pdrift">
                    {r.driftScore} pts {r.driftCrown ? '· CROWN' : ''}
                  </span>
                </div>
              ))}
            </div>
            <div className="drift-podium-actions">
              <button className="btn primary" onClick={() => gameAction('restart')}>Race Again</button>
              <button className="btn" onClick={() => gameAction('nextCity')}>Next City</button>
              <button className="btn" onClick={backToLobby}>Lobby</button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Corner Telemetry (1P left/right, 2P mirrored per split viewport) */}
      {isSplit ? (
        <>
          <CarTelemetry car={humans[0]} pos="bottom-left" label="P1" />
          <CarTelemetry car={humans[1]} pos="bottom-right" label="P2" />
        </>
      ) : (
        hero && (
          <>
            <CarTelemetry car={hero} pos="bottom-right" label={g && g.soloMode ? 'WASD / SPACE / SHIFT' : hero.n} />
            {hero.cp > 20 && (
              <div className="drift-corner bottom-left">
                <div className="drift-combo">
                  <span>DRIFT T{hero.dt}</span>
                  <b>+{hero.cp}</b>
                </div>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}

function CarTelemetry({ car, pos, label }) {
  if (!car) return null;
  const kmh = Math.round((car.sp || 0) * 3.6);
  const gearLabel = car.gr === -1 ? 'R' : car.gr === 0 ? 'N' : String(car.gr ?? 1);
  const rpmPct = Math.round(Math.max(0, Math.min(1, car.rpm ?? (car.sp || 0) / 45)) * 100);
  const rpmColor = rpmPct > 88 ? '#ef4444' : rpmPct > 70 ? '#f59e0b' : '#e2e8f0';
  return (
    <div className={`drift-corner ${pos}`}>
      <div className="drift-tele">
        <div className="drift-kicker">{label} · P{car.rk}</div>
        <div className="drift-speed">
          <b>{kmh}</b>
          <span className="drift-speed-meta">
            <em className={'drift-gear' + (gearLabel === 'R' ? ' rev' : '')}>{gearLabel}</em>
            <i>KM/H</i>
          </span>
        </div>
        <div className="drift-tele-bars">
          <div className="drift-tele-bar thin" title="Engine RPM">
            <i style={{ width: `${rpmPct}%`, background: rpmColor }} />
          </div>
          <div className="drift-tele-bar" title="Boost Nitro">
            <i style={{ width: `${car.bf || 0}%`, background: car.bt > 0 ? '#ff4d8d' : '#38bdf8' }} />
          </div>
          <div className="drift-tele-bar thin" title="Drift Charge">
            <i style={{ width: `${car.dc || 0}%`, background: car.dt >= 3 ? '#ff4d8d' : car.dt >= 2 ? '#f59e0b' : '#34d399' }} />
          </div>
        </div>
      </div>
    </div>
  );
}
