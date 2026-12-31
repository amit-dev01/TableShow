// Fixed-timestep (1/60s) simcade drift vehicle physics, OBB/SAT collisions & AI rivals.
// Pure math so server authority and client prediction stay identical across devices.

import { findClosestOnTrack, getSpawnPose, sampleAtS } from './tracks.js';
import { CAR_COLORS } from './cities.js';

export const FIXED_DT = 1 / 60;
const GRAVITY = 9.81;
const BOOST_FORCE = 5600; // N extra thrust when nitro fires
const BOOST_SPEED_BONUS = 11; // m/s extra top speed cap when nitro fires
const WALL_RESTITUTION = 0.14;
const WALL_FRICTION = 0.28;
const CAR_RESTITUTION = 0.22;
const CAR_FRICTION = 0.25;

// Per-chassis specs: classic heavy Ambassador saloon vs. taut modern GT coupe.
export const VEHICLE_SPECS = {
  taxi: {
    label: 'taxi',
    mass: 1280,
    hx: 0.96,
    hz: 2.20,
    lf: 1.24,
    lr: 1.24,
    comHeight: 0.55,
    wheelRadius: 0.33,
    maxSpeed: 45, // m/s (~162 km/h)
    enginePeakForce: 11800,
    gearForceScale: [1.0, 0.88, 0.74, 0.58, 0.45],
    gearRedline: [11.5, 19.2, 27.8, 36.8, 45.0],
    dragCd: 0.44,
    rollingRes: 210,
    brakeForce: 15800,
    maxSteerRad: 0.54,
    muAsphalt: 1.02,
    muDriftRear: 0.56,
    suspFreqPitch: 1.35,
    suspFreqRoll: 1.35,
    suspDamp: 0.34,
    maxPitch: 0.068,
    maxRoll: 0.068,
  },
  coupe: {
    label: 'coupe',
    mass: 1120,
    hx: 0.94,
    hz: 2.19,
    lf: 1.30,
    lr: 1.31,
    comHeight: 0.50,
    wheelRadius: 0.33,
    maxSpeed: 50, // m/s (~180 km/h)
    enginePeakForce: 12600,
    gearForceScale: [1.0, 0.89, 0.76, 0.60, 0.47],
    gearRedline: [12.5, 21.0, 30.2, 40.2, 50.0],
    dragCd: 0.37,
    rollingRes: 185,
    brakeForce: 16800,
    maxSteerRad: 0.56,
    muAsphalt: 1.08,
    muDriftRear: 0.54,
    suspFreqPitch: 1.85,
    suspFreqRoll: 1.85,
    suspDamp: 0.42,
    maxPitch: 0.052,
    maxRoll: 0.052,
  },
};

export function getVehicleSpec(vehicleType) {
  return vehicleType === 'taxi' ? VEHICLE_SPECS.taxi : VEHICLE_SPECS.coupe;
}

function getInertiaZ(spec) {
  const w = spec.hx * 2;
  const l = spec.hz * 2;
  return (1 / 12) * spec.mass * (w * w + l * l);
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

// Smooth Pacejka-inspired Magic Formula lateral grip factor in [-1..1].
function pacejkaLat(alpha, B, C, E) {
  const ba = B * alpha;
  return Math.sin(C * Math.atan(ba - E * (ba - Math.atan(ba))));
}

// Deterministic damp puddle zones along each circuit for realistic wet-surface feel.
function surfaceAt(track, s, lateral) {
  const hw = track.halfWidth;
  if (Math.abs(lateral) > hw - 1.4) return 2; // raised kerb
  const wave = Math.sin(s * 0.073 + lateral * 0.31) * Math.cos(s * 0.041 - lateral * 0.19);
  if (wave > 0.56) return 1; // damp puddle
  return 0; // asphalt
}

// Torque curve peaking ~0.55–0.85 RPM, gentle falloff toward redline and off-idle.
function engineTorqueCurve(rpm) {
  const x = clamp(rpm, 0, 1.08);
  if (x < 0.25) return 0.72 + (x / 0.25) * 0.18;
  if (x < 0.78) return 0.90 + Math.sin(((x - 0.25) / 0.53) * Math.PI) * 0.14;
  return Math.max(0.56, 0.90 - ((x - 0.78) / 0.30) * 0.34);
}

function springStep(value, vel, target, freqHz, damping, dt) {
  const omega = Math.PI * 2 * freqHz;
  const f = omega * omega * (target - value) - 2 * damping * omega * vel;
  const nextVel = vel + f * dt;
  const nextVal = value + nextVel * dt;
  return [nextVal, nextVel];
}

export function createCar(id, name, avatar, colorIdx, isAi, track, slot, vehicleType = 'coupe') {
  const pose = getSpawnPose(track, slot);
  const spec = getVehicleSpec(vehicleType);
  return {
    id,
    name,
    avatar,
    color: CAR_COLORS[colorIdx % CAR_COLORS.length],
    isAi,
    slot,
    vehicleType: spec.label,
    hx: spec.hx,
    hz: spec.hz,
    x: pose.x,
    z: pose.z,
    yaw: pose.yaw,
    vx: 0,
    vz: 0,
    omega: 0,
    speed: 0,
    forwardSpeed: 0,
    lateralSpeed: 0,
    steer: 0,
    steerAngle: 0,
    throttle: 0,
    brake: 0,
    gear: 1,
    rpm: 0.16,
    reverseHold: 0,
    reversing: false,
    drifting: false,
    driftDir: 0,
    driftCharge: 0, // 0..100
    driftTier: 0, // 0, 1, 2, 3
    driftScore: 0,
    comboPoints: 0,
    comboTimer: 0,
    bestCombo: 0,
    boostFuel: 0, // 0..100
    boostTimer: 0,
    slipAngle: 0,
    slipRatio: 0,
    surface: 0, // 0 asphalt, 1 puddle, 2 kerb
    wheelSpin: 0,
    bodyPitch: 0,
    bodyRoll: 0,
    bodyPitchVel: 0,
    bodyRollVel: 0,
    chassisHeave: 0,
    chassisHeaveVel: 0,
    trackIndex: pose.index,
    s: pose.s,
    lateral: 0,
    checkpoint: 0,
    lap: 1,
    totalProgress: (pose.s - track.length) / track.length,
    wrongWay: false,
    finished: false,
    finishTime: null,
    rank: slot + 1,
    hitAt: 0,
    hitStrength: 0,
    hitPointX: pose.x,
    hitPointZ: pose.z,
    aiLane: (slot % 2 === 0 ? -1 : 1) * (1.8 + (slot % 3) * 0.9),
    aiSkill: 0.90 + (slot % 4) * 0.032,
  };
}

export function computeAiInput(car, track, cars, raceTime) {
  const lookAhead = 15 + Math.min(24, car.speed * 0.65);
  const farAhead = lookAhead + 20;
  const targetSample = sampleAtS(track, car.s + lookAhead);
  const farSample = sampleAtS(track, car.s + farAhead);

  let lane = car.aiLane + Math.sin(raceTime * 0.45 + car.slot * 1.7) * 1.2;
  for (const other of cars) {
    if (other.id === car.id) continue;
    const ds = ((other.s - car.s) % track.length + track.length) % track.length;
    if (ds > 2 && ds < 17) {
      if (Math.abs(other.lateral - lane) < 3.0) {
        lane = other.lateral > 0 ? -track.halfWidth * 0.42 : track.halfWidth * 0.42;
      }
    }
  }
  const safeHalf = Math.max(2, track.halfWidth - 2.6);
  lane = clamp(lane, -safeHalf, safeHalf);

  const tx = targetSample.x + targetSample.rx * lane;
  const tz = targetSample.z + targetSample.rz * lane;
  const desiredYaw = Math.atan2(tx - car.x, tz - car.z);
  const yawErr = wrapAngle(desiredYaw - car.yaw);

  // Positive steer turns RIGHT (-yaw in right-handed Y-up frame facing +Z).
  const steer = clamp(-yawErr * 2.15, -1, 1);
  const sharpTurn = Math.abs(targetSample.curvature) > 0.017 || Math.abs(farSample.curvature) > 0.022;
  const drift = sharpTurn && car.speed > 18 && Math.abs(yawErr) > 0.16;
  const straightEnough = Math.abs(targetSample.curvature) < 0.010 && Math.abs(yawErr) < 0.18;
  const boost = straightEnough && !drift && car.boostFuel > 45;

  let humanProgress = -Infinity;
  let hasHuman = false;
  for (const other of cars) {
    if (!other.isAi && !other.finished) {
      hasHuman = true;
      if (other.totalProgress > humanProgress) humanProgress = other.totalProgress;
    }
  }
  let throttle = car.aiSkill;
  if (hasHuman) {
    const gap = car.totalProgress - humanProgress;
    if (gap > 0.12) throttle *= 0.84;
    else if (gap < -0.10) throttle = Math.min(1.0, throttle * 1.12);
  }
  if (Math.abs(yawErr) > 0.72 && car.speed > 26) throttle *= 0.42;

  return {
    steer,
    throttle: clamp(throttle, 0.35, 1),
    brake: Math.abs(yawErr) > 0.92 && car.speed > 22 ? 0.65 : 0,
    drift,
    boost,
  };
}

// Bank the active drift combo into the score and clear it.
function bankCombo(car) {
  if (car.comboPoints > car.bestCombo) car.bestCombo = Math.round(car.comboPoints);
  car.driftScore += Math.round(car.comboPoints);
  car.comboPoints = 0;
}

// Compute automatic 5-gear selection with hysteresis so shifts stay smooth and never chatter.
function updateGearAndRpm(car, spec, vFwd, throttleIn) {
  if (car.reversing || vFwd < -0.45) {
    car.gear = -1;
    const revNorm = clamp(Math.abs(vFwd) / 12, 0, 1);
    car.rpm = clamp(0.2 + revNorm * 0.72, 0.16, 1.0);
    return;
  }
  if (Math.abs(vFwd) < 0.25 && throttleIn < 0.05) {
    car.gear = 0;
    car.rpm = 0.16;
    return;
  }

  let g = car.gear >= 1 && car.gear <= 5 ? car.gear : 1;
  const red = spec.gearRedline;
  // Shift up near redline, shift down with 1.8 m/s hysteresis below previous gear top.
  while (g < 5 && vFwd > red[g - 1] * 0.94) g += 1;
  while (g > 1 && vFwd < red[g - 2] * 0.74) g -= 1;
  car.gear = g;

  const low = g === 1 ? 0 : red[g - 2] * 0.56;
  const high = red[g - 1];
  const rawRpm = (Math.max(0, vFwd) - low) / Math.max(1, high - low);
  car.rpm = clamp(0.18 + rawRpm * 0.80, 0.16, 1.0);
}

// 4-corner OBB barrier collision solver against the track spline walls.
// Keeps every bumper tip inside track.halfWidth and applies lever-arm yaw deflection.
function resolveWallOBB(car, spec, track, nowSec) {
  const iz = getInertiaZ(spec);
  const mass = spec.mass;
  const maxLat = track.halfWidth;
  let maxImpact = 0;
  let hitPX = car.x;
  let hitPZ = car.z;

  for (let pass = 0; pass < 2; pass++) {
    const fx = Math.sin(car.yaw);
    const fz = Math.cos(car.yaw);
    const rx = -fz;
    const rz = fx;

    let deepestOver = 0;
    let dInfo = null;
    let dOx = 0;
    let dOz = 0;
    let dSign = 1;

    for (let sx = -1; sx <= 1; sx += 2) {
      for (let sz = -1; sz <= 1; sz += 2) {
        const ox = fx * (sz * spec.hz) + rx * (sx * spec.hx);
        const oz = fz * (sz * spec.hz) + rz * (sx * spec.hx);
        const info = findClosestOnTrack(track, car.x + ox, car.z + oz, car.trackIndex);
        const over = Math.abs(info.lateral) - maxLat;
        if (over > deepestOver) {
          deepestOver = over;
          dInfo = info;
          dOx = ox;
          dOz = oz;
          dSign = info.lateral >= 0 ? 1 : -1;
        }
      }
    }

    if (deepestOver <= 0 || !dInfo) break;

    // Outward normal pointing into the barrier; inward normal points back onto the road.
    const nx = dInfo.rx * dSign;
    const nz = dInfo.rz * dSign;
    car.x -= nx * deepestOver;
    car.z -= nz * deepestOver;

    // Rigid-body corner point velocity (consistent with +yaw turning LEFT toward -r).
    const vpx = car.vx + car.omega * dOz;
    const vpz = car.vz - car.omega * dOx;
    const vInto = vpx * nx + vpz * nz;

    if (vInto > 0) {
      const rCrossN = dOz * nx - dOx * nz;
      const invMn = 1 / mass + (rCrossN * rCrossN) / iz;
      const jn = ((1 + WALL_RESTITUTION) * vInto) / invMn;

      // Tangent runs along the barrier direction.
      const tx = -nz;
      const tz = nx;
      const vTang = vpx * tx + vpz * tz;
      const rCrossT = dOz * tx - dOx * tz;
      const invMt = 1 / mass + (rCrossT * rCrossT) / iz;
      const jt = clamp(-vTang / invMt, -WALL_FRICTION * jn, WALL_FRICTION * jn);

      const jxN = -nx * jn;
      const jzN = -nz * jn;
      const jxT = tx * jt;
      const jzT = tz * jt;

      car.vx += (jxN + jxT) / mass;
      car.vz += (jzN + jzT) / mass;
      // Gently dampen friction torque so angled scrapes deflect the nose smoothly down the road.
      const tau = (dOz * jxN - dOx * jzN) + (dOz * jxT - dOx * jzT) * 0.45;
      car.omega = clamp(car.omega + tau / iz, -4.5, 4.5);

      const impact = clamp(vInto / 18, 0.14, 0.95);
      if (vInto > 2.2 && impact > maxImpact) {
        maxImpact = impact;
        hitPX = car.x + dOx;
        hitPZ = car.z + dOz;
      }
    }
  }

  if (maxImpact > 0 && nowSec - car.hitAt > 0.18) {
    car.hitAt = nowSec;
    car.hitStrength = maxImpact;
    car.hitPointX = hitPX;
    car.hitPointZ = hitPZ;
    car.chassisHeaveVel += maxImpact * 0.42;
  }
}

export function stepCar(car, input, track, dt, nowSec, racingActive) {
  const spec = getVehicleSpec(car.vehicleType);
  const mass = spec.mass;
  const iz = getInertiaZ(spec);
  const wheelBase = spec.lf + spec.lr;

  const steerIn = clamp(Number(input.steer) || 0, -1, 1);
  const throttleIn = racingActive ? clamp(Number(input.throttle) || 0, 0, 1) : 0;
  const brakeIn = racingActive ? clamp(Number(input.brake) || 0, 0, 1) : 0;
  const wantDrift = racingActive && !!input.drift;
  const wantBoost = racingActive && !!input.boost;

  car.steer += (steerIn - car.steer) * Math.min(1, dt * 11);
  const targetSteerAngle = -car.steer * spec.maxSteerRad;
  car.steerAngle += (targetSteerAngle - car.steerAngle) * Math.min(1, dt * 14);
  car.throttle = throttleIn;
  car.brake = brakeIn;

  // Heading basis: yaw = 0 faces +Z; +r points RIGHT (-X when yaw = 0).
  const fx = Math.sin(car.yaw);
  const fz = Math.cos(car.yaw);
  const rx = -fz;
  const rz = fx;

  let vFwd = car.vx * fx + car.vz * fz;
  let vLat = car.vx * rx + car.vz * rz;
  const prevFwd = vFwd;

  // Surface detection (asphalt / damp puddle / raised kerb).
  const preInfo = findClosestOnTrack(track, car.x, car.z, car.trackIndex);
  const surf = surfaceAt(track, preInfo.s, preInfo.lateral);
  car.surface = surf;
  const muSurface = spec.muAsphalt * (surf === 1 ? 0.86 : surf === 2 ? 0.94 : 1.0);

  // Boost trigger (consumes nitro fuel or drift release burst).
  if (wantBoost && car.boostFuel >= 25 && car.boostTimer <= 0.15) {
    car.boostTimer = 1.05 + (car.boostFuel / 100) * 0.85;
    car.boostFuel = Math.max(0, car.boostFuel - 50);
  }
  const boosting = car.boostTimer > 0;
  if (boosting) car.boostTimer = Math.max(0, car.boostTimer - dt);

  // Drift state machine.
  const wasDrifting = car.drifting;
  if (wantDrift && vFwd > 9.5 && (Math.abs(car.steer) > 0.12 || car.driftDir !== 0)) {
    if (!wasDrifting) {
      car.driftDir = car.steer >= 0 ? 1 : -1;
    }
    car.drifting = true;
  } else {
    if (wasDrifting) {
      if (car.driftTier >= 1) {
        const dur = car.driftTier === 3 ? 1.85 : car.driftTier === 2 ? 1.15 : 0.65;
        car.boostTimer = Math.max(car.boostTimer, dur);
        car.boostFuel = Math.min(100, car.boostFuel + car.driftTier * 14);
      }
      bankCombo(car);
      car.comboTimer = 0;
    }
    car.drifting = false;
    car.driftDir = 0;
    car.driftCharge = Math.max(0, car.driftCharge - dt * 68);
    car.driftTier = 0;
  }

  // Brake-to-reverse hold deadzone (prevents instant backward snap when braking to a stop).
  if (brakeIn > 0.15) {
    if (vFwd < 0.6 && vFwd > -0.3) {
      car.reverseHold += dt;
      if (car.reverseHold >= 0.18) car.reversing = true;
    } else if (vFwd <= -0.3) {
      car.reversing = true;
    } else {
      car.reverseHold = 0;
      car.reversing = false;
    }
  } else {
    car.reverseHold = 0;
    if (throttleIn > 0.08 || vFwd >= -0.25) car.reversing = false;
  }

  updateGearAndRpm(car, spec, vFwd, throttleIn);

  // Longitudinal forces: 5-gear torque curve + launch traction limit + aero drag + engine brake.
  const topSpeed = spec.maxSpeed + (boosting ? BOOST_SPEED_BONUS : 0);
  const gIdx = clamp((car.gear >= 1 ? car.gear : 1) - 1, 0, 4);
  const gearScale = spec.gearForceScale[gIdx];
  const torque = engineTorqueCurve(car.rpm);
  const tractionCap = muSurface * mass * GRAVITY * 0.90;

  let longForce = 0;
  let wheelSlipRatio = 0;
  if (car.reversing && brakeIn > 0) {
    if (vFwd > -10) longForce -= Math.min(tractionCap * 0.55, 5800 * brakeIn);
  } else if (throttleIn > 0) {
    const rawDrive = spec.enginePeakForce * gearScale * torque * throttleIn;
    const drive = Math.min(rawDrive, tractionCap);
    // Smooth speed limiter taper so top speed feels natural instead of hitting a brick wall.
    const topFade = vFwd > topSpeed - 4 ? clamp((topSpeed - vFwd) / 4, 0, 1) : 1;
    longForce += drive * topFade;
    if (rawDrive > tractionCap * 0.92) wheelSlipRatio = clamp((rawDrive - tractionCap * 0.92) / 5000, 0, 0.65);
  } else if (vFwd > 0.5) {
    // Subtle engine braking on lift-off.
    longForce -= 920 + 260 * gIdx;
  }

  if (boosting) {
    const boostTopFade = vFwd > topSpeed - 3 ? clamp((topSpeed - vFwd) / 3, 0, 1) : 1;
    longForce += BOOST_FORCE * boostTopFade;
    wheelSlipRatio = Math.max(wheelSlipRatio, 0.45);
  }

  if (!car.reversing && brakeIn > 0 && vFwd > 0.05) {
    const brk = Math.min(spec.brakeForce * brakeIn, tractionCap * 1.15);
    longForce -= brk;
  }

  // Quadratic aerodynamic drag + rolling resistance + damp puddle hydro-drag.
  const puddleDrag = surf === 1 ? 0.16 * vFwd * Math.abs(vFwd) : 0;
  const aeroDrag = spec.dragCd * vFwd * Math.abs(vFwd);
  const rollDrag = Math.abs(vFwd) > 0.05 ? Math.sign(vFwd) * spec.rollingRes : 0;
  longForce -= aeroDrag + puddleDrag + rollDrag;

  let accelLong = longForce / mass;
  vFwd += accelLong * dt;
  if (car.drifting) vFwd *= 1 - dt * 0.08;
  vFwd = clamp(vFwd, -10.5, topSpeed);

  // If braking to zero without holding reverse long enough, stop cleanly at 0.
  if (!car.reversing && brakeIn > 0.15 && prevFwd > 0 && vFwd < 0) vFwd = 0;

  // Dynamic front/rear axle normal load transfer for turn-in and drift balance.
  const totalW = mass * GRAVITY;
  const transfer = clamp((accelLong * mass * spec.comHeight) / wheelBase, -totalW * 0.22, totalW * 0.22);
  const fzFront = clamp(totalW * (spec.lr / wheelBase) - transfer, totalW * 0.28, totalW * 0.72);
  const fzRear = clamp(totalW * (spec.lf / wheelBase) + transfer, totalW * 0.28, totalW * 0.72);

  // Pacejka-style slip-angle lateral tire forces & angular velocity omega.
  const absFwd = Math.abs(vFwd);
  const speedScale = clamp(absFwd / 5.5, 0, 1);
  const vDen = Math.max(absFwd, 3.0);
  const steerSpeedScale = 1.0 - clamp(absFwd / spec.maxSpeed, 0, 1) * 0.44;
  // Positive steer turns RIGHT (toward +r, decreasing yaw).
  const steerRightRad = car.steer * spec.maxSteerRad * steerSpeedScale * (vFwd >= -0.1 ? 1 : -1);

  const vLatFront = vLat - car.omega * spec.lf;
  const vLatRear = vLat + car.omega * spec.lr;
  const alphaF = Math.atan2(vLatFront, vDen) - steerRightRad;
  const alphaR = Math.atan2(vLatRear, vDen);

  // Counter-steering into the slide grants slightly more front authority and gentle stability.
  const counterSteering = car.drifting && Math.abs(vLat) > 1.2 && Math.sign(car.steer) === -Math.sign(vLat);
  const muFront = muSurface * (car.drifting ? (counterSteering ? 1.12 : 1.02) : 1.0);
  const muRear = muSurface * (car.drifting ? (spec.muDriftRear / spec.muAsphalt) : 1.0);

  const latForceF = -fzFront * muFront * pacejkaLat(alphaF, car.drifting ? 5.2 : 6.4, 1.48, 0.24) * 1.18;
  const latForceR = -fzRear * muRear * pacejkaLat(alphaR, car.drifting ? 4.4 : 6.6, 1.45, 0.28) * 1.18;

  // Simcade yaw torque: front/rear lateral forces + subtle handbrake kick + stabilizing angular damping.
  let yawTorque = spec.lr * latForceR - spec.lf * latForceF;
  if (car.drifting) {
    // Light kick on handbrake initiation so the tail steps out cleanly without spinning uncontrollably.
    const driftAssist = counterSteering ? 0.28 : 0.62;
    yawTorque += -car.driftDir * fzRear * 0.16 * driftAssist * speedScale;
    yawTorque += -car.omega * iz * (counterSteering ? 4.4 : 3.5);
  } else {
    yawTorque += -car.omega * iz * 4.8;
  }

  // Blend lateral forces and angular impulse smoothly at low speed so parked cars sit dead-still.
  const forceScale = 0.22 + 0.78 * speedScale;
  const latAccel = ((latForceF + latForceR) * forceScale) / mass;
  vLat += (latAccel + vFwd * car.omega) * dt; // Coriolis term keeps momentum straight in the world frame.
  car.omega += ((yawTorque * forceScale) / iz) * dt;
  car.omega = clamp(car.omega, -3.6, 3.6);

  // Low-speed static tire settle so idle cars never drift or wobble.
  if (absFwd < 0.18 && Math.abs(vLat) < 0.22 && throttleIn < 0.05 && brakeIn < 0.05 && !boosting) {
    vFwd *= Math.max(0, 1 - dt * 10);
    vLat *= Math.max(0, 1 - dt * 12);
    car.omega *= Math.max(0, 1 - dt * 14);
  }
  vLat = clamp(vLat, -24, 24);

  // Integrate heading and rebuild world velocity vector.
  car.yaw = wrapAngle(car.yaw + car.omega * dt);
  const nfx = Math.sin(car.yaw);
  const nfz = Math.cos(car.yaw);
  const nrx = -nfz;
  const nrz = nfx;
  car.vx = nfx * vFwd + nrx * vLat;
  car.vz = nfz * vFwd + nrz * vLat;

  // Integrate position.
  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // Exact 4-corner OBB barrier collision (zero bumper clipping, lever-arm wall-glide).
  resolveWallOBB(car, spec, track, nowSec);

  // Recompute body-frame metrics after wall resolution.
  const pfx = Math.sin(car.yaw);
  const pfz = Math.cos(car.yaw);
  const prx = -pfz;
  const prz = pfx;
  car.forwardSpeed = car.vx * pfx + car.vz * pfz;
  car.lateralSpeed = car.vx * prx + car.vz * prz;
  car.speed = Math.hypot(car.vx, car.vz);
  car.slipAngle = Math.atan2(car.lateralSpeed, Math.max(2, Math.abs(car.forwardSpeed)));
  car.slipRatio = clamp(wheelSlipRatio + (car.drifting ? 0.35 : 0), 0, 1);

  // Wheel spin matches exact 0.33 m radius + visual rear wheelspin on launch/drift.
  car.wheelSpin += (car.forwardSpeed / spec.wheelRadius) * (1 + car.slipRatio * 0.45) * dt;

  // Drift charge & combo score driven by real slip angle.
  if ((car.drifting || Math.abs(car.slipAngle) > 0.24) && Math.abs(car.slipAngle) > 0.14 && car.speed > 10) {
    const rate = 24 + Math.min(28, Math.abs(car.slipAngle) * 34 + (car.speed / spec.maxSpeed) * 18);
    car.driftCharge = Math.min(100, car.driftCharge + rate * dt);
    car.boostFuel = Math.min(100, car.boostFuel + rate * 0.32 * dt);
    car.driftTier = car.driftCharge >= 85 ? 3 : car.driftCharge >= 50 ? 2 : car.driftCharge >= 22 ? 1 : 0;
    const mult = 1 + car.driftTier * 0.75;
    car.comboPoints += Math.abs(car.slipAngle) * car.speed * 4.5 * mult * dt;
    car.comboTimer = 1.6;
  } else if (car.comboTimer > 0) {
    car.comboTimer -= dt;
    if (car.comboTimer <= 0 && !car.drifting) bankCombo(car);
  }

  // Update progress, checkpoints, lap count, and wrong-way flag.
  const info = findClosestOnTrack(track, car.x, car.z, car.trackIndex);
  const prevS = car.s;
  car.trackIndex = info.index;
  car.s = info.s;
  car.lateral = info.lateral;
  const headingDot = pfx * info.tx + pfz * info.tz;
  car.wrongWay = car.speed > 5 && headingDot < -0.35;

  const q = Math.floor((car.s / track.length) * 4);
  if (q === car.checkpoint + 1 || (car.checkpoint === 0 && q === 1)) {
    car.checkpoint = q;
  }
  if (prevS > track.length * 0.78 && car.s < track.length * 0.22 && car.checkpoint >= 2) {
    car.checkpoint = 0;
    if (!car.finished) {
      car.lap += 1;
      if (car.lap > track.laps) {
        car.lap = track.laps;
        car.finished = true;
        car.finishTime = nowSec;
        bankCombo(car);
      }
    }
  }

  const sNorm = car.checkpoint === 0 && car.s > track.length * 0.75
    ? (car.s - track.length) / track.length
    : car.s / track.length;
  car.totalProgress = car.finished ? track.laps + 1 - car.finishTime * 0.0001 : (car.lap - 1) + sNorm;

  // Per-chassis suspension pitch, roll & kerb vertical heave springs.
  const realAccelLong = (car.forwardSpeed - prevFwd) / Math.max(0.001, dt);
  const targetPitch = clamp(-realAccelLong * 0.0032 + (boosting ? -0.025 : 0), -spec.maxPitch, spec.maxPitch);
  const targetRoll = clamp(
    car.lateralSpeed * 0.0072 + (-car.omega) * Math.min(1, car.speed / 26) * 0.024,
    -spec.maxRoll,
    spec.maxRoll
  );
  const kerbBump = surf === 2 && car.speed > 4
    ? Math.sin(car.s * 3.8) * 0.022 * Math.min(1, car.speed / 24)
    : 0;
  [car.bodyPitch, car.bodyPitchVel] = springStep(car.bodyPitch, car.bodyPitchVel, targetPitch, spec.suspFreqPitch, spec.suspDamp, dt);
  [car.bodyRoll, car.bodyRollVel] = springStep(car.bodyRoll, car.bodyRollVel, targetRoll, spec.suspFreqRoll, spec.suspDamp, dt);
  [car.chassisHeave, car.chassisHeaveVel] = springStep(car.chassisHeave, car.chassisHeaveVel, kerbBump, 4.2, 0.45, dt);
  car.chassisHeave = clamp(car.chassisHeave, -0.045, 0.065);
}

// 4-axis Separating Axis Theorem (SAT) oriented-box car-to-car collision with mass-weighted
// MTV separation and rigid-body lever-arm angular impulse.
function testObbPair(a, b) {
  const afx = Math.sin(a.yaw), afz = Math.cos(a.yaw);
  const arx = -afz, arz = afx;
  const bfx = Math.sin(b.yaw), bfz = Math.cos(b.yaw);
  const brx = -bfz, brz = bfx;
  const dx = b.x - a.x;
  const dz = b.z - a.z;

  // Quick broadphase reject before testing 4 SAT axes.
  const broad = Math.hypot(a.hx, a.hz) + Math.hypot(b.hx, b.hz);
  if (dx * dx + dz * dz > broad * broad) return null;

  const axes = [
    [afx, afz],
    [arx, arz],
    [bfx, bfz],
    [brx, brz],
  ];

  let minOverlap = Infinity;
  let bestNx = 1;
  let bestNz = 0;

  for (let i = 0; i < 4; i++) {
    const ax = axes[i][0];
    const az = axes[i][1];
    const radA = Math.abs(afx * ax + afz * az) * a.hz + Math.abs(arx * ax + arz * az) * a.hx;
    const radB = Math.abs(bfx * ax + bfz * az) * b.hz + Math.abs(brx * ax + brz * az) * b.hx;
    const dist = dx * ax + dz * az;
    const overlap = radA + radB - Math.abs(dist);
    if (overlap <= 0) return null;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      const s = dist >= 0 ? 1 : -1;
      bestNx = ax * s;
      bestNz = az * s;
    }
  }

  // Approximate contact point as midpoint of support corners along collision normal.
  const saF = afx * bestNx + afz * bestNz >= 0 ? 1 : -1;
  const saR = arx * bestNx + arz * bestNz >= 0 ? 1 : -1;
  const sbF = bfx * bestNx + bfz * bestNz >= 0 ? -1 : 1;
  const sbR = brx * bestNx + brz * bestNz >= 0 ? -1 : 1;
  const cpx = 0.5 * (
    (a.x + afx * saF * a.hz + arx * saR * a.hx) +
    (b.x + bfx * sbF * b.hz + brx * sbR * b.hx)
  );
  const cpz = 0.5 * (
    (a.z + afz * saF * a.hz + arz * saR * a.hx) +
    (b.z + bfz * sbF * b.hz + brz * sbR * b.hx)
  );

  return { overlap: minOverlap, nx: bestNx, nz: bestNz, cpx, cpz };
}

export function resolveCarCollisions(cars, nowSec) {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const hit = testObbPair(a, b);
      if (!hit) continue;

      const specA = getVehicleSpec(a.vehicleType);
      const specB = getVehicleSpec(b.vehicleType);
      const invMa = 1 / specA.mass;
      const invMb = 1 / specB.mass;
      const invIa = 1 / getInertiaZ(specA);
      const invIb = 1 / getInertiaZ(specB);
      const invMSum = invMa + invMb;

      const { nx, nz, overlap, cpx, cpz } = hit;
      a.x -= nx * overlap * (invMa / invMSum);
      a.z -= nz * overlap * (invMa / invMSum);
      b.x += nx * overlap * (invMb / invMSum);
      b.z += nz * overlap * (invMb / invMSum);

      const rAx = cpx - a.x;
      const rAz = cpz - a.z;
      const rBx = cpx - b.x;
      const rBz = cpz - b.z;

      const vAx = a.vx + a.omega * rAz;
      const vAz = a.vz - a.omega * rAx;
      const vBx = b.vx + b.omega * rBz;
      const vBz = b.vz - b.omega * rBx;
      const rvx = vBx - vAx;
      const rvz = vBz - vAz;
      const relN = rvx * nx + rvz * nz;

      if (relN < 0) {
        const raCN = rAz * nx - rAx * nz;
        const rbCN = rBz * nx - rBx * nz;
        const denomN = invMSum + raCN * raCN * invIa + rbCN * rbCN * invIb;
        const jn = (-(1 + CAR_RESTITUTION) * relN) / denomN;

        const tx = -nz;
        const tz = nx;
        const relT = rvx * tx + rvz * tz;
        const raCT = rAz * tx - rAx * tz;
        const rbCT = rBz * tx - rBx * tz;
        const denomT = invMSum + raCT * raCT * invIa + rbCT * rbCT * invIb;
        const jt = clamp(-relT / denomT, -CAR_FRICTION * jn, CAR_FRICTION * jn);

        const jx = nx * jn + tx * jt;
        const jz = nz * jn + tz * jt;

        a.vx -= jx * invMa;
        a.vz -= jz * invMa;
        b.vx += jx * invMb;
        b.vz += jz * invMb;

        const tauA = rAz * -jx - rAx * -jz;
        const tauB = rBz * jx - rBx * jz;
        a.omega = clamp(a.omega + tauA * invIa, -4.5, 4.5);
        b.omega = clamp(b.omega + tauB * invIb, -4.5, 4.5);

        const strength = clamp(Math.abs(relN) / 14, 0.18, 0.95);
        if (strength > 0.2) {
          if (nowSec - a.hitAt > 0.2) {
            a.hitAt = nowSec;
            a.hitStrength = strength;
            a.hitPointX = cpx;
            a.hitPointZ = cpz;
            a.chassisHeaveVel += strength * 0.3;
          }
          if (nowSec - b.hitAt > 0.2) {
            b.hitAt = nowSec;
            b.hitStrength = strength;
            b.hitPointX = cpx;
            b.hitPointZ = cpz;
            b.chassisHeaveVel += strength * 0.3;
          }
        }
      }
    }
  }
}

export function updateRankings(cars) {
  const sorted = [...cars].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.totalProgress - a.totalProgress;
  });
  for (let i = 0; i < sorted.length; i++) {
    sorted[i].rank = i + 1;
  }
  return sorted;
}

export function serializeCar(c) {
  // Compact high-precision snapshot payload for 30 Hz broadcast + client dead-reckoning.
  return {
    id: c.id,
    n: c.name,
    av: c.avatar,
    c: c.color,
    ai: c.isAi ? 1 : 0,
    vt: c.vehicleType === 'taxi' ? 1 : 0,
    x: Math.round(c.x * 1000) / 1000,
    z: Math.round(c.z * 1000) / 1000,
    y: Math.round(c.yaw * 2000) / 2000,
    vx: Math.round(c.vx * 100) / 100,
    vz: Math.round(c.vz * 100) / 100,
    om: Math.round((c.omega || 0) * 1000) / 1000,
    sp: Math.round(c.speed * 10) / 10,
    sa: Math.round(c.steerAngle * 100) / 100,
    ws: Math.round(c.wheelSpin * 100) / 100,
    bp: Math.round(c.bodyPitch * 1000) / 1000,
    br: Math.round(c.bodyRoll * 1000) / 1000,
    ch: Math.round((c.chassisHeave || 0) * 1000) / 1000,
    gr: c.gear ?? 1,
    rpm: Math.round((c.rpm ?? 0.16) * 100) / 100,
    sl: Math.round((c.slipAngle || 0) * 1000) / 1000,
    sf: c.surface || 0,
    dr: c.drifting ? 1 : 0,
    dc: Math.round(c.driftCharge),
    dt: c.driftTier,
    ds: c.driftScore,
    cp: Math.round(c.comboPoints),
    bc: c.bestCombo,
    bf: Math.round(c.boostFuel),
    bt: Math.round(c.boostTimer * 100) / 100,
    lp: c.lap,
    rk: c.rank,
    tp: Math.round(c.totalProgress * 1000) / 1000,
    ww: c.wrongWay ? 1 : 0,
    fn: c.finished ? 1 : 0,
    ft: c.finishTime != null ? Math.round(c.finishTime * 100) / 100 : null,
    ha: Math.round(c.hitAt * 100) / 100,
    hs: Math.round(c.hitStrength * 100) / 100,
    hpx: Math.round((c.hitPointX ?? c.x) * 100) / 100,
    hpz: Math.round((c.hitPointZ ?? c.z) * 100) / 100,
  };
}
