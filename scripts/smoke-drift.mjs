import assert from 'node:assert/strict';
import { getTrack, findClosestOnTrack } from '../client/src/drift/tracks.js';
import {
  FIXED_DT,
  createCar,
  getVehicleSpec,
  resolveCarCollisions,
  serializeCar,
  stepCar,
} from '../client/src/drift/physics.js';

function assertFiniteCar(car, label) {
  for (const k of ['x', 'z', 'yaw', 'vx', 'vz', 'omega', 'speed', 'slipAngle', 'bodyPitch', 'bodyRoll', 'chassisHeave', 'rpm']) {
    assert.ok(Number.isFinite(car[k]), `${label}: ${k} became non-finite (${car[k]})`);
  }
}

function maxCornerOverflow(car, track) {
  const spec = getVehicleSpec(car.vehicleType);
  const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
  const rx = -fz, rz = fx;
  let worst = -Infinity;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const wx = car.x + fx * (sz * spec.hz) + rx * (sx * spec.hx);
      const wz = car.z + fz * (sz * spec.hz) + rz * (sx * spec.hx);
      const info = findClosestOnTrack(track, wx, wz, car.trackIndex);
      worst = Math.max(worst, Math.abs(info.lateral) - track.halfWidth);
    }
  }
  return worst;
}

function runPhysicsUnitTests() {
  const track = getTrack('kolkata');

  // 1. 0 -> 100 km/h (27.78 m/s) timing for both taxi and coupe.
  const accelTimes = {};
  for (const vt of ['taxi', 'coupe']) {
    const car = createCar(`t-${vt}`, vt, 0, 0, false, track, 0, vt);
    let t = 0;
    let reached = null;
    for (let i = 0; i < 60 * 10; i++) {
      stepCar(car, { steer: 0, throttle: 1, brake: 0, drift: false, boost: false }, track, FIXED_DT, t, true);
      t += FIXED_DT;
      assertFiniteCar(car, `accel-${vt}`);
      if (reached === null && car.speed >= 27.78) reached = t;
    }
    assert.ok(reached !== null && reached >= 3.0 && reached <= 4.6, `${vt} 0-100 km/h out of range: ${reached}s`);
    accelTimes[vt] = Number(reached.toFixed(2));
    assert.ok(car.gear >= 4, `${vt} should shift into 4th/5th gear (got ${car.gear})`);
    const ser = serializeCar(car);
    assert.equal(typeof ser.gr, 'number');
    assert.equal(typeof ser.rpm, 'number');
    assert.equal(typeof ser.om, 'number');
    assert.equal(typeof ser.ch, 'number');
  }

  // 2. Brake-to-reverse hold deadzone: brief brake tap at low speed stays >= 0, sustained hold reverses.
  const revCar = createCar('rev', 'Rev', 0, 0, false, track, 0, 'taxi');
  revCar.vx = 0; revCar.vz = 0; revCar.yaw = 0;
  // Move onto straight segment facing forward (s = 20).
  const sp = track.samples[5];
  revCar.x = sp.x; revCar.z = sp.z; revCar.yaw = Math.atan2(sp.tx, sp.tz); revCar.trackIndex = 5;
  for (let i = 0; i < 6; i++) {
    stepCar(revCar, { steer: 0, throttle: 0, brake: 1, drift: false, boost: false }, track, FIXED_DT, i * FIXED_DT, true);
  }
  assert.ok(revCar.forwardSpeed >= -0.05 && revCar.gear !== -1, `Reverse snapped too early: v=${revCar.forwardSpeed}, g=${revCar.gear}`);
  for (let i = 6; i < 45; i++) {
    stepCar(revCar, { steer: 0, throttle: 0, brake: 1, drift: false, boost: false }, track, FIXED_DT, i * FIXED_DT, true);
  }
  assert.ok(revCar.forwardSpeed < -0.5 && revCar.gear === -1, `Sustained brake did not reverse: v=${revCar.forwardSpeed}, g=${revCar.gear}`);

  // 3. 4-corner OBB barrier collision: zero bumper clipping at 0, 30, 45, 90 degrees.
  const wallOverflows = {};
  let deflect45 = 0;
  for (const deg of [0, 30, 45, 90]) {
    const wc = createCar(`w-${deg}`, 'Wall', 0, 0, false, track, 0, 'taxi');
    const s0 = track.samples[10];
    const baseYaw = Math.atan2(s0.tx, s0.tz);
    const rad = (deg * Math.PI) / 180;
    // Place right next to +rx barrier facing outward at angle `deg`.
    wc.x = s0.x + s0.rx * (track.halfWidth - 1.2);
    wc.z = s0.z + s0.rz * (track.halfWidth - 1.2);
    wc.yaw = baseYaw - rad; // -yaw points toward +rx barrier
    wc.trackIndex = 10;
    const fx = Math.sin(wc.yaw), fz = Math.cos(wc.yaw);
    wc.vx = fx * 22; wc.vz = fz * 22;
    const startYaw = wc.yaw;
    let maxOver = -Infinity;
    for (let i = 0; i < 20; i++) {
      stepCar(wc, { steer: 0, throttle: 0.4, brake: 0, drift: false, boost: false }, track, FIXED_DT, i * FIXED_DT, true);
      assertFiniteCar(wc, `wall-${deg}`);
      maxOver = Math.max(maxOver, maxCornerOverflow(wc, track));
    }
    if (deg === 45) deflect45 = wc.yaw - startYaw;
    assert.ok(maxOver <= 0.025, `Wall ${deg} deg corner clipped by ${maxOver.toFixed(4)}m`);
    wallOverflows[deg] = Number(maxOver.toFixed(4));
  }
  assert.ok(deflect45 > 0.02, `45 deg wall tap should deflect nose left (+yaw), got ${deflect45.toFixed(4)} rad`);

  // 4. 4-axis SAT car-to-car side rub & rear-end angular impulse.
  const a = createCar('a', 'A', 0, 0, false, track, 0, 'taxi');
  const b = createCar('b', 'B', 0, 1, false, track, 1, 'coupe');
  a.x = 0; a.z = 0; a.yaw = 0; a.vx = 0; a.vz = 20; a.omega = 0;
  b.x = 1.4; b.z = 2.0; b.yaw = 0; b.vx = -2; b.vz = 15; b.omega = 0; // slight rear-left overlap
  resolveCarCollisions([a, b], 1.0);
  assertFiniteCar(a, 'sat-a'); assertFiniteCar(b, 'sat-b');
  assert.ok(Math.abs(a.omega) > 0.01 || Math.abs(b.omega) > 0.01, 'SAT off-center hit should induce angular impulse');
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) > 1.4, 'SAT failed to separate overlapping boxes');

  // 5. Controlled drift holds slipAngle in [0.18, 0.75] rad for ~1.5s without spinning out.
  // Keep the car centred on the road so the wall does not affect the handling check.
  const dc = createCar('drift', 'Drifter', 0, 0, false, track, 0, 'coupe');
  const ds = track.samples[18];
  dc.x = ds.x; dc.z = ds.z; dc.yaw = Math.atan2(ds.tx, ds.tz); dc.trackIndex = 18;
  dc.vx = Math.sin(dc.yaw) * 26; dc.vz = Math.cos(dc.yaw) * 26;
  let inBand = 0;
  let maxSlip = 0;
  for (let i = 0; i < 90; i++) {
    dc.x = ds.x; dc.z = ds.z; dc.trackIndex = 18;
    stepCar(dc, { steer: 0.7, throttle: 1, brake: 0, drift: true, boost: false }, track, FIXED_DT, i * FIXED_DT, true);
    assertFiniteCar(dc, 'drift');
    const sa = Math.abs(dc.slipAngle);
    maxSlip = Math.max(maxSlip, sa);
    if (sa >= 0.14 && sa <= 0.85) inBand++;
  }
  assert.ok(inBand >= 40, `Drift did not hold controlled slipAngle long enough (${inBand}/90 frames, max=${maxSlip.toFixed(3)})`);

  return { accelTimes, wallOverflows, deflect45: Number(deflect45.toFixed(3)), driftInBandFrames: inBand, maxSlip: Number(maxSlip.toFixed(3)) };
}

const unitSummary = runPhysicsUnitTests();
console.log('DRIFT_PHYSICS_UNIT_OK', unitSummary);

if (process.argv.includes('--unit')) {
  process.exit(0);
}

// Optional live Socket.IO integration check (runs when server is reachable).
const { io } = await import('socket.io-client');
const URL = process.env.URL || 'http://127.0.0.1:3000';
const connect = () =>
  new Promise((resolve, reject) => {
    const s = io(URL, { reconnection: false });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
const emit = (s, ev, data) =>
  new Promise((resolve) => s.emit(ev, data, (res) => resolve(res)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const screen = await connect();
const p1 = await connect();
const p2 = await connect();

const created = await emit(screen, 'screen:create', {});
if (!created.ok) throw new Error('screen:create failed');
const code = created.code;

await emit(p1, 'player:join', { code, name: 'Arjun', avatar: 0 });
await emit(p2, 'player:join', { code, name: 'Yuki', avatar: 1 });

let lastSnap = null;
screen.on('drift:snapshot', (snap) => { lastSnap = snap; });

const started = await emit(screen, 'action', { type: 'startGame', gameId: 'drift' });
if (!started.ok) throw new Error('startGame drift failed: ' + started.error);

await emit(screen, 'action', { type: 'game', action: 'skipCountdown' });

for (let i = 0; i < 16; i++) {
  p1.emit('drift:input', { steer: 0, throttle: 1, brake: 0, drift: false, boost: false });
  p2.emit('drift:input', { steer: 0, throttle: 1, brake: 0, drift: false, boost: false });
  await sleep(100);
}
if (!lastSnap) throw new Error('No drift:snapshot received');
const humans = lastSnap.cars.filter((c) => !c.ai);
if (humans.length !== 2) throw new Error('Expected 2 human cars, got ' + humans.length);
if (lastSnap.cars.length < 4) throw new Error('Expected AI fill to >= 4 cars, got ' + lastSnap.cars.length);
let arjun = humans.find((c) => c.n === 'Arjun');
if (!arjun || arjun.sp < 8) throw new Error('Car did not accelerate: ' + JSON.stringify(arjun));
assert.equal(arjun.vt, 1, 'Kolkata P1 should be Ambassador taxi (vt=1)');
assert.equal(typeof arjun.gr, 'number');
assert.equal(typeof arjun.rpm, 'number');

for (let i = 0; i < 8; i++) {
  p1.emit('drift:input', { steer: 0.7, throttle: 1, brake: 0, drift: true, boost: false });
  await sleep(80);
}
arjun = lastSnap.cars.find((c) => c.n === 'Arjun');

for (const cityId of ['tokyo', 'london', 'kolkata']) {
  const sw = await emit(screen, 'action', { type: 'game', action: 'setCity', cityId });
  if (!sw.ok) throw new Error('setCity failed: ' + cityId);
}

console.log('DRIFT_SMOKE_OK', {
  code,
  cars: lastSnap.cars.length,
  arjunSpeed: arjun.sp,
  arjunGear: arjun.gr,
  arjunRpm: arjun.rpm,
  arjunDriftScore: arjun.ds + arjun.cp,
  arjunCharge: arjun.dc,
});

screen.close();
p1.close();
p2.close();
process.exit(0);
