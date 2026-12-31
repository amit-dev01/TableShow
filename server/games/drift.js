import { CITY_ORDER, getCityList, getTrack } from '../../client/src/drift/tracks.js';
import {
  FIXED_DT,
  computeAiInput,
  createCar,
  resolveCarCollisions,
  serializeCar,
  stepCar,
  updateRankings,
} from '../../client/src/drift/physics.js';

const AI_NAMES = ['Rohan', 'Yuki', 'Arthur', 'Meera', 'Kenji', 'Clara', 'Vikram', 'Hana'];
const COUNTDOWN_MS = 3200;
const MIN_GRID_CARS = 4;
const MAX_FINISH_GRACE_MS = 14000;
const EMPTY_INPUT = { steer: 0, throttle: 0, brake: 0, drift: false, boost: false };

function buildCars(room, cityId, soloMode = false) {
  const track = getTrack(cityId);
  const cars = [];
  if (soloMode) {
    cars.push(createCar('host', 'Driver', 0, 0, false, track, 0, cityId === 'kolkata' ? 'taxi' : 'coupe'));
  } else {
    room.players.forEach((p, idx) => {
      const vType = cityId === 'kolkata' && idx === 0 ? 'taxi' : 'coupe';
      cars.push(createCar(p.id, p.name, p.avatar, idx, false, track, idx, vType));
    });
  }
  let aiIdx = 0;
  while (cars.length < MIN_GRID_CARS) {
    const slot = cars.length;
    const name = AI_NAMES[aiIdx % AI_NAMES.length] + ' (AI)';
    const colorIdx = (slot + 1) % 8;
    cars.push(createCar(`ai-${aiIdx}`, name, (slot + 2) % 8, colorIdx, true, track, slot, 'coupe'));
    aiIdx++;
  }
  return cars;
}

function makeResults(st) {
  const sorted = updateRankings(st.cars);
  const bestDriftCar = [...sorted].sort((a, b) => (b.driftScore + b.bestCombo * 0.25) - (a.driftScore + a.bestCombo * 0.25))[0];
  return sorted.map((c, idx) => ({
    id: c.id,
    name: c.name,
    avatar: c.avatar,
    color: c.color,
    isAi: c.isAi,
    rank: idx + 1,
    finishTime: c.finishTime != null ? Math.round(c.finishTime * 100) / 100 : null,
    finished: c.finished,
    driftScore: c.driftScore,
    bestCombo: c.bestCombo,
    driftCrown: bestDriftCar && bestDriftCar.id === c.id && c.driftScore > 0,
  }));
}

function startCountdown(room, cityId, soloMode) {
  const track = getTrack(cityId);
  const st = room.state;
  st.cityId = track.id;
  st.soloMode = !!soloMode;
  st.phase = 'countdown';
  st.countdownEndsAt = Date.now() + COUNTDOWN_MS;
  st.raceStartedAt = null;
  st.raceTime = 0;
  st.acc = 0;
  st.lastStepAt = Date.now();
  st.lastPerfMs = performance.now();
  st.cars = buildCars(room, track.id, st.soloMode);
  st.inputs = {};
  st.results = null;
  st.finishGraceAt = null;
  st.humanCount = st.soloMode ? 1 : room.players.length;
  st.snapTick = 0;
}

const game = {
  id: 'drift',
  name: 'Nightline Drift',
  tagline: 'Rainy-night competitive drift racing across 3 cities.',
  howTo: [
    'Pick Kolkata, Tokyo, or London and launch onto the wet night circuit.',
    'Steer on your phone (or WASD / Arrows on desktop). Hold Drift to slide and charge nitro.',
    'Release Drift or tap Boost to burst out of corners and chain combo multipliers.',
    'First across 3 laps wins — plus a Drift Crown trophy for highest drift score.',
  ],
  minPlayers: 1,
  maxPlayers: 8,

  create(room, options = {}) {
    const cityId = CITY_ORDER.includes(options.cityId) ? options.cityId : 'kolkata';
    const st = {
      cityId,
      soloMode: !!options.soloMode,
      phase: 'countdown',
      countdownEndsAt: Date.now() + COUNTDOWN_MS,
      raceStartedAt: null,
      raceTime: 0,
      acc: 0,
      lastStepAt: Date.now(),
      lastPerfMs: performance.now(),
      cars: [],
      inputs: {},
      results: null,
      finishGraceAt: null,
      humanCount: options.soloMode ? 1 : room.players.length,
      snapTick: 0,
      laps: getTrack(cityId).laps,
    };
    st.cars = buildCars(room, cityId, st.soloMode);
    return st;
  },

  setInput(room, pid, payload) {
    const st = room.state;
    if (!st || !payload) return;
    st.inputs[pid] = {
      steer: Math.max(-1, Math.min(1, Number(payload.steer) || 0)),
      throttle: Math.max(0, Math.min(1, Number(payload.throttle) || 0)),
      brake: Math.max(0, Math.min(1, Number(payload.brake) || 0)),
      drift: !!payload.drift,
      boost: !!payload.boost,
    };
  },

  onScreenAction(room, action, data) {
    const st = room.state;
    if (!st) return { ok: false, error: 'No race is running.' };

    if (action === 'setCity') {
      const next = data && data.cityId;
      if (!CITY_ORDER.includes(next)) return { ok: false, error: 'Unknown city.' };
      startCountdown(room, next, st.soloMode);
      return { ok: true };
    }
    if (action === 'restart') {
      startCountdown(room, st.cityId, st.soloMode);
      return { ok: true };
    }
    if (action === 'nextCity') {
      const idx = CITY_ORDER.indexOf(st.cityId);
      const next = CITY_ORDER[(idx + 1) % CITY_ORDER.length];
      startCountdown(room, next, st.soloMode);
      return { ok: true };
    }
    if (action === 'skipCountdown') {
      if (st.phase === 'countdown') {
        st.phase = 'racing';
        st.countdownEndsAt = null;
        st.raceStartedAt = Date.now();
        st.lastStepAt = Date.now();
        st.lastPerfMs = performance.now();
        return { ok: true };
      }
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action.' };
  },

  onPlayerAction(room, pid, action, data) {
    if (action === 'input') {
      this.setInput(room, pid, data);
      return { ok: true, silent: true };
    }
    return { ok: false, error: 'Unknown action.' };
  },

  // High-frequency simulation called by server/index.js drift loop (~60 Hz).
  stepSimulation(room, nowMs) {
    const st = room.state;
    if (!st) return { emitSnapshot: false, pushState: false };
    const track = getTrack(st.cityId);
    let pushState = false;

    if (st.phase === 'countdown') {
      if (nowMs >= st.countdownEndsAt) {
        st.phase = 'racing';
        st.countdownEndsAt = null;
        st.raceStartedAt = nowMs;
        st.lastStepAt = nowMs;
        st.lastPerfMs = performance.now();
        pushState = true;
      }
      st.snapTick += 1;
      return { emitSnapshot: st.snapTick % 2 === 0, pushState };
    }

    if (st.phase === 'finished') {
      st.snapTick += 1;
      return { emitSnapshot: st.snapTick % 10 === 0, pushState: false };
    }

    // Monotonic high-resolution accumulator clamped <= 0.05s to prevent jitter/tunneling.
    const perfNow = performance.now();
    const prevPerf = typeof st.lastPerfMs === 'number' ? st.lastPerfMs : perfNow;
    const rawDt = Math.min(0.05, Math.max(0, (perfNow - prevPerf) / 1000));
    st.lastPerfMs = perfNow;
    st.lastStepAt = nowMs;
    st.acc += rawDt;

    while (st.acc >= FIXED_DT) {
      st.raceTime += FIXED_DT;
      for (const car of st.cars) {
        const input = car.isAi
          ? computeAiInput(car, track, st.cars, st.raceTime)
          : (st.inputs[car.id] || EMPTY_INPUT);
        stepCar(car, input, track, FIXED_DT, st.raceTime, true);
      }
      resolveCarCollisions(st.cars, st.raceTime);
      updateRankings(st.cars);
      st.acc -= FIXED_DT;
    }

    // Check finish conditions (all humans done, or grace timeout after first human finishes).
    const humans = st.cars.filter((c) => !c.isAi);
    const finishedHumans = humans.filter((c) => c.finished);
    const allHumansFinished = humans.length > 0 && finishedHumans.length === humans.length;
    if (finishedHumans.length > 0 && !st.finishGraceAt) {
      st.finishGraceAt = nowMs + MAX_FINISH_GRACE_MS;
    }
    if (allHumansFinished || (st.finishGraceAt && nowMs >= st.finishGraceAt)) {
      st.phase = 'finished';
      st.results = makeResults(st);
      // Award podium TableShow room points to human players.
      for (const r of st.results) {
        if (!r.isAi && room.scores[r.id] !== undefined) {
          const pts = r.rank === 1 ? 5 : r.rank === 2 ? 3 : r.rank === 3 ? 2 : 1;
          room.scores[r.id] = (room.scores[r.id] || 0) + pts + (r.driftCrown ? 1 : 0);
        }
      }
      pushState = true;
    }

    st.snapTick += 1;
    // Emit snapshots at ~30 Hz (every 2nd 60 Hz step) for silky road integration.
    return { emitSnapshot: st.snapTick % 2 === 0 || pushState, pushState };
  },

  snapshot(room) {
    const st = room.state;
    if (!st) return null;
    return {
      cityId: st.cityId,
      phase: st.phase,
      t: Math.round(st.raceTime * 100) / 100,
      cd: st.countdownEndsAt ? Math.max(0, st.countdownEndsAt - Date.now()) : 0,
      fg: st.finishGraceAt ? Math.max(0, st.finishGraceAt - Date.now()) : 0,
      cars: st.cars.map(serializeCar),
    };
  },

  onTick(room) {
    // Main 300ms TableShow tick doesn't run physics (drift uses stepSimulation),
    // just acts as a safety check if countdown elapsed while idle.
    const st = room.state;
    if (!st) return false;
    if (st.phase === 'countdown' && Date.now() >= st.countdownEndsAt) {
      st.phase = 'racing';
      st.countdownEndsAt = null;
      st.raceStartedAt = Date.now();
      st.lastStepAt = Date.now();
      st.lastPerfMs = performance.now();
      return true;
    }
    return false;
  },

  screenView(room) {
    const st = room.state;
    return {
      phase: st.phase,
      cityId: st.cityId,
      cities: getCityList(),
      laps: st.laps,
      soloMode: st.soloMode,
      humanCount: st.humanCount,
      remainingMs: st.countdownEndsAt ? Math.max(0, st.countdownEndsAt - Date.now()) : null,
      results: st.results,
      cars: st.cars.map(serializeCar),
    };
  },

  playerView(room, pid) {
    const st = room.state;
    const me = st.cars.find((c) => c.id === pid) || null;
    return {
      phase: st.phase,
      cityId: st.cityId,
      laps: st.laps,
      remainingMs: st.countdownEndsAt ? Math.max(0, st.countdownEndsAt - Date.now()) : null,
      me: me ? serializeCar(me) : null,
      results: st.results,
    };
  },
};

export default game;
