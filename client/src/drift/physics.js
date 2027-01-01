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

// Shared tire model (Pacejka-style Magic Formula): peak lateral grip near ~14° slip.
const TIRE_B = 9.4; // cornering stiffness
const TIRE_C = 1.36; // curve shape
const TIRE_E = 0.18; // peak sharpness
const BRAKE_BIAS_FRONT = 0.68; // front axle share of braking force
const DRIVE_TRACTION_USE = 0.9; // max share of rear grip used for drive force
const YAW_DAMP = 1.1; // gentle arcade yaw damping while gripping (1/s)
const YAW_DAMP_DRIFT = 0.6; // looser yaw damping while drifting (1/s)
const DRIFT_SPRING = 12; // drift assist: pull slide angle toward target (1/s² per rad)
const DRIFT_DAMP = 5; // drift assist: damp slide-angle swings (1/s)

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
    brakeForce: 16500,
    maxSteerRad: 0.54,
    steerFalloff: 0.024, // steering lock reduction with speed: 1 / (1 + k * v)
    muAsphalt: 1.32,
    driftGripRear: 0.80, // fraction of rear grip kept while Drift is held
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
    brakeForce: 17400,
    maxSteerRad: 0.56,
    steerFalloff: 0.022,
    muAsphalt: 1.42,
    driftGripRear: 0.76,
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
    accelLong: 0,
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
    aiLaneCur: null,
    aiWanted: 0,
    aiStuck: 0,
    aiReverseUntil: 0,
  };
}

// Returns a plain input object; small recovery state lives on the car.
export function computeAiInput(car, track, cars, raceTime) {
  const spec = getVehicleSpec(car.vehicleType);
  const wheelBase = spec.lf + spec.lr;
  const v = Math.abs(car.forwardSpeed);

  // Recovery: back away from the wall with opposite lock, then carry on.
  if (car.aiReverseUntil && raceTime < car.aiReverseUntil) {
    const tgt = sampleAtS(track, car.s + 12);
    const err = wrapAngle(Math.atan2(tgt.x - car.x, tgt.z - car.z) - car.yaw);
    // In reverse the nose turns opposite to the steering input.
    return { steer: clamp(err * 1.5, -1, 1), throttle: 0, brake: 1, drift: false, boost: false };
  }
  if (v < 1.2 && car.throttle > 0.3) car.aiStuck += FIXED_DT;
  else car.aiStuck = 0;
  if (car.aiStuck > 0.45) {
    car.aiStuck = 0;
    car.aiReverseUntil = raceTime + 0.9;
  }

  // Speed plan: scan the road ahead every 4 m and slow enough to make every bend after
  // braking for it.
  const latGrip = spec.muAsphalt * GRAVITY * 0.5;
  const brakeDecel = spec.muAsphalt * GRAVITY * 0.42;
  let targetSpeed = spec.maxSpeed;
  let peakCurvAhead = 0.0015;
  for (let d = 4; d <= 160; d += 4) {
    const curv = Math.abs(sampleAtS(track, car.s + d).curvature);
    if (curv > peakCurvAhead) peakCurvAhead = curv;
    if (curv < 0.002) continue;
    const cornerV = Math.sqrt(latGrip / curv);
    const allowedNow = Math.sqrt(cornerV * cornerV + 2 * brakeDecel * d);
    if (allowedNow < targetSpeed) targetSpeed = allowedNow;
  }
  targetSpeed = clamp(targetSpeed, 9, spec.maxSpeed);

  // Gentle rubber band against the human racer.
  let pace = 0.92 + (car.aiSkill - 0.9) * 1.2;
  let humanProgress = -Infinity;
  let hasHuman = false;
  for (const other of cars) {
    if (!other.isAi && !other.finished) {
      hasHuman = true;
      if (other.totalProgress > humanProgress) humanProgress = other.totalProgress;
    }
  }
  if (hasHuman) {
    const gap = car.totalProgress - humanProgress;
    if (gap > 0.12) pace *= 0.9;
    else if (gap < -0.10) pace = Math.min(1, pace * 1.05);
  }
  const wanted = clamp(targetSpeed * pace, 8, spec.maxSpeed);
  // Ease the speed target so throttle and brake never chatter.
  car.aiWanted = car.aiWanted > 0 ? car.aiWanted + (wanted - car.aiWanted) * Math.min(1, FIXED_DT * 5) : wanted;
  const goal = car.aiWanted;

  let throttle = 0;
  let brake = 0;
  if (v < goal - 0.4) throttle = clamp(0.45 + (goal - v) * 0.35, 0.45, 1);
  else if (v > goal + 0.6) brake = clamp((v - goal) / 1.2, 0.3, 1);
  else throttle = clamp(0.2 + (goal - v) * 0.2, 0.2, 0.45);

  // Steering: pure-pursuit curvature toward a point ahead on the chosen line, damped by
  // the current yaw rate so the car settles onto the line without weaving.
  // Positive curvature = right-hand bend; positive steer input turns right.
  const lookAhead = 7 + Math.min(24, v * 0.55);
  const targetSample = sampleAtS(track, car.s + lookAhead);
  let laneWanted = car.aiLane * 0.5 + Math.sin(raceTime * 0.45 + car.slot * 1.7) * 0.7;
  let follow = 1;
  const cornering = Math.abs(targetSample.curvature) > 0.018;
  for (const other of cars) {
    if (other.id === car.id) continue;
    const ds = ((other.s - car.s) % track.length + track.length) % track.length;
    if (ds > 1 && ds < 18 && Math.abs(other.lateral - laneWanted) < 2.6) {
      if (cornering || ds < 9) {
        // Do not swerve mid-corner: lift off and wait instead.
        follow = Math.min(follow, 0.7);
      } else {
        laneWanted = other.lateral > 0 ? -track.halfWidth * 0.38 : track.halfWidth * 0.38;
      }
    }
  }
  const safeHalf = Math.max(2, track.halfWidth - 3.4);
  laneWanted = clamp(laneWanted, -safeHalf, safeHalf);
  car.aiLaneCur = car.aiLaneCur === null
    ? laneWanted
    : car.aiLaneCur + (laneWanted - car.aiLaneCur) * Math.min(1, FIXED_DT * 1.8);
  const lane = car.aiLaneCur;
  const aimX = targetSample.x + targetSample.rx * lane;
  const aimZ = targetSample.z + targetSample.rz * lane;
  const yawErr = wrapAngle(Math.atan2(aimX - car.x, aimZ - car.z) - car.yaw);
  const aimDist = Math.max(4, Math.hypot(aimX - car.x, aimZ - car.z));
  let kappa = -(2 * Math.sin(yawErr)) / aimDist;
  kappa += (0.7 * (car.omega + kappa * v)) / Math.max(6, v);
  // Never ask the front tires for more lateral grip than they have left.
  const kappaCap = ((0.95 - 0.45 * brake) * spec.muAsphalt * GRAVITY) / Math.max(v * v, 30);
  kappa = clamp(kappa, -kappaCap, kappaCap);
  const lockNow = spec.maxSteerRad / (1 + v * spec.steerFalloff);
  const steer = clamp((wheelBase * kappa) / lockNow, -1, 1);
  if (Math.abs(yawErr) > 0.5 && v > 16) throttle *= 0.4;
  throttle *= follow;

  const boost = peakCurvAhead < 0.006 && Math.abs(yawErr) < 0.08 && car.boostFuel > 45 && v > 14;

  return { steer, throttle, brake, drift: false, boost };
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

  car.steer += (steerIn - car.steer) * Math.min(1, dt * 14);
  car.throttle = throttleIn;
  car.brake = brakeIn;

  // Heading basis: yaw = 0 faces +Z; +r points RIGHT (-X when yaw = 0).
  const fx = Math.sin(car.yaw);
  const fz = Math.cos(car.yaw);
  const rx = -fz;
  const rz = fx;

  let vF = car.vx * fx + car.vz * fz;
  let vL = car.vx * rx + car.vz * rz;
  let omega = car.omega;
  const prevFwd = vF;

  // Surface detection (asphalt / damp puddle / raised kerb).
  const preInfo = findClosestOnTrack(track, car.x, car.z, car.trackIndex);
  const surf = surfaceAt(track, preInfo.s, preInfo.lateral);
  car.surface = surf;
  const gripSurface = spec.muAsphalt * (surf === 1 ? 0.88 : surf === 2 ? 0.95 : 1.0);

  // Boost trigger (consumes nitro fuel or drift release burst).
  if (wantBoost && car.boostFuel >= 25 && car.boostTimer <= 0.15) {
    car.boostTimer = 1.05 + (car.boostFuel / 100) * 0.85;
    car.boostFuel = Math.max(0, car.boostFuel - 50);
  }
  const boosting = car.boostTimer > 0;
  if (boosting) car.boostTimer = Math.max(0, car.boostTimer - dt);

  // Drift state machine.
  const wasDrifting = car.drifting;
  if (wantDrift && vF > 9.5 && (Math.abs(car.steer) > 0.12 || car.driftDir !== 0)) {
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
  const drifting = car.drifting;

  // Brake-to-reverse hold deadzone (prevents instant backward snap when braking to a stop).
  if (brakeIn > 0.15) {
    if (vF < 0.6 && vF > -0.3) {
      car.reverseHold += dt;
      if (car.reverseHold >= 0.18) car.reversing = true;
    } else if (vF <= -0.3) {
      car.reversing = true;
    } else {
      car.reverseHold = 0;
      car.reversing = false;
    }
  } else {
    car.reverseHold = 0;
    if (throttleIn > 0.08 || vF >= -0.25) car.reversing = false;
  }

  updateGearAndRpm(car, spec, vF, throttleIn);

  const topSpeed = spec.maxSpeed + (boosting ? BOOST_SPEED_BONUS : 0);
  const gIdx = clamp((car.gear >= 1 ? car.gear : 1) - 1, 0, 4);
  const gearScale = spec.gearForceScale[gIdx];
  const torque = engineTorqueCurve(car.rpm);
  const totalW = mass * GRAVITY;

  // Axle normal loads with longitudinal weight transfer (from last step's acceleration).
  const prevAccel = car.accelLong || 0;
  const transfer = clamp((prevAccel * mass * spec.comHeight) / wheelBase, -totalW * 0.21, totalW * 0.21);
  const fzFront = clamp(totalW * (spec.lr / wheelBase) - transfer, totalW * 0.29, totalW * 0.71);
  const fzRear = clamp(totalW * (spec.lf / wheelBase) + transfer, totalW * 0.29, totalW * 0.71);

  const gripFront = gripSurface;
  const gripRear = gripSurface * (drifting ? spec.driftGripRear : 1);
  // Throttle keeps working while drifting even though lateral rear grip is reduced.
  const driveGripRear = gripSurface * (drifting ? 0.80 : 1);

  // ---- Longitudinal forces ----
  let driveForce = 0;
  let wheelSlipRatio = 0;

  if (car.reversing && brakeIn > 0) {
    if (vF > -10) driveForce = -Math.min(gripRear * fzRear * 0.55, 6500 * brakeIn);
  } else if (throttleIn > 0) {
    const rawDrive = spec.enginePeakForce * gearScale * torque * throttleIn;
    const driveCap = driveGripRear * fzRear * DRIVE_TRACTION_USE;
    driveForce = Math.min(rawDrive, driveCap);
    if (rawDrive > driveCap) wheelSlipRatio = clamp((rawDrive - driveCap) / (driveCap * 0.8 + 1), 0, 0.55);
    if (vF > topSpeed - 4) driveForce *= clamp((topSpeed - vF) / 4, 0, 1);
  } else if (vF > 0.5) {
    driveForce = -(920 + 260 * gIdx); // engine braking on lift-off
  }

  if (boosting) {
    let boost = BOOST_FORCE;
    if (vF > topSpeed - 3) boost *= clamp((topSpeed - vF) / 3, 0, 1);
    driveForce += boost;
    wheelSlipRatio = Math.max(wheelSlipRatio, 0.45);
  }

  let brakeFront = 0;
  let brakeRear = 0;
  if (!car.reversing && brakeIn > 0 && vF > 0.05) {
    const brk = Math.min(spec.brakeForce * brakeIn, gripSurface * totalW * 1.08);
    brakeFront = brk * BRAKE_BIAS_FRONT;
    brakeRear = brk * (1 - BRAKE_BIAS_FRONT);
  }

  // Quadratic aerodynamic drag + rolling resistance + damp puddle hydro-drag.
  const puddleDrag = surf === 1 ? 0.16 * vF * Math.abs(vF) : 0;
  const aeroDrag = spec.dragCd * vF * Math.abs(vF);
  const rollDrag = Math.abs(vF) > 0.05 ? Math.sign(vF) * spec.rollingRes : 0;
  const longForce = driveForce - brakeFront - brakeRear - aeroDrag - puddleDrag - rollDrag;
  const accelLong = longForce / mass;

  // Friction circle: lateral grip left on each axle after longitudinal use.
  const useF = clamp(brakeFront / (gripFront * fzFront + 1), 0, 0.98);
  const useR = clamp((Math.abs(driveForce) + brakeRear) / (gripSurface * fzRear + 1), 0, 0.98);
  const latAvailF = Math.sqrt(1 - useF * useF);
  const latAvailR = Math.sqrt(1 - useR * useR);

  // ---- Lateral tire forces (slip-angle bicycle model) ----
  const absF = Math.abs(vF);
  const vDen = Math.max(absF, 2.0);
  // Steering lock shrinks smoothly with speed; turns are then limited by real grip.
  const steerSpeedScale = 1 / (1 + absF * spec.steerFalloff);
  // Positive steer turns RIGHT (toward +r, decreasing yaw).
  const steerRightRad = car.steer * spec.maxSteerRad * steerSpeedScale * (vF >= -0.1 ? 1 : -1);
  car.steerAngle = -steerRightRad;

  const vLatFront = vL - omega * spec.lf;
  const vLatRear = vL + omega * spec.lr;
  const alphaF = Math.atan2(vLatFront, vDen) - steerRightRad;
  const alphaR = Math.atan2(vLatRear, vDen);

  // Kinematic blend keeps parked cars still even with full steering lock.
  const lowSpeedGrip = clamp(absF / 0.7, 0, 1);
  const latForceF = -gripFront * fzFront * pacejkaLat(alphaF, TIRE_B, TIRE_C, TIRE_E) * latAvailF * lowSpeedGrip;
  const latForceR = -gripRear * fzRear * pacejkaLat(alphaR, TIRE_B, TIRE_C, TIRE_E) * latAvailR * lowSpeedGrip;

  // Yaw torque: front/rear lateral forces with a light arcade stabilizer.
  const latAccel = (latForceF + latForceR) / mass;
  let yawTorque = spec.lr * latForceR - spec.lf * latForceF;
  if (drifting) {
    // Drift assist: steer the slide angle toward a holdable target (into-steer deepens it,
    // counter-steer reduces it) with damping so Drift is a controlled slide, not a spin.
    const beta = Math.atan2(vL, Math.max(1, Math.abs(vF)));
    const steerAlong = clamp(car.steer * car.driftDir, -1, 1);
    const speedFac = clamp(absF / 14, 0.25, 1);
    const targetSlip = -car.driftDir * (0.32 + 0.22 * steerAlong) * speedFac;
    const betaRate = (vF * latAccel - vL * accelLong) / (vF * vF + vL * vL + 4) + omega;
    yawTorque += ((targetSlip - beta) * DRIFT_SPRING - betaRate * DRIFT_DAMP) * iz;
  }
  yawTorque += -omega * iz * (drifting ? YAW_DAMP_DRIFT : YAW_DAMP);

  // ---- Body-frame integration (rotating frame, left-positive yaw) ----
  const vFPrevFrame = vF;
  vF += (accelLong - vL * omega) * dt;
  vL += (latAccel + vFPrevFrame * omega) * dt;
  omega += ((yawTorque / iz)) * dt;
  omega = clamp(omega, -3.4, 3.4);
  car.accelLong = accelLong;

  if (drifting) wheelSlipRatio = Math.max(wheelSlipRatio, 0.35);

  vF = clamp(vF, -10.5, topSpeed);
  // If braking to zero without holding reverse long enough, stop cleanly at 0.
  if (!car.reversing && brakeIn > 0.15 && prevFwd > 0 && vF < 0) vF = 0;

  // Low-speed static tire settle so idle cars never drift or wobble.
  if (Math.abs(vF) < 0.2 && Math.abs(vL) < 0.25 && throttleIn < 0.05 && brakeIn < 0.05 && !boosting) {
    vF *= Math.max(0, 1 - dt * 10);
    vL *= Math.max(0, 1 - dt * 12);
    omega *= Math.max(0, 1 - dt * 14);
  }
  vL = clamp(vL, -24, 24);

  // Integrate heading and rebuild world velocity vector.
  car.yaw = wrapAngle(car.yaw + omega * dt);
  const nfx = Math.sin(car.yaw);
  const nfz = Math.cos(car.yaw);
  const nrx = -nfz;
  const nrz = nfx;
  car.vx = nfx * vF + nrx * vL;
  car.vz = nfz * vF + nrz * vL;
  car.omega = omega;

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
  car.slipRatio = clamp(wheelSlipRatio + (drifting ? 0.35 : 0), 0, 1);

  // Wheel spin matches exact 0.33 m radius + visual rear wheelspin on launch/drift.
  car.wheelSpin += (car.forwardSpeed / spec.wheelRadius) * (1 + car.slipRatio * 0.45) * dt;

  // Drift charge & combo score driven by real slip angle.
  if ((drifting || Math.abs(car.slipAngle) > 0.24) && Math.abs(car.slipAngle) > 0.14 && car.speed > 10) {
    const rate = 24 + Math.min(28, Math.abs(car.slipAngle) * 34 + (car.speed / spec.maxSpeed) * 18);
    car.driftCharge = Math.min(100, car.driftCharge + rate * dt);
    car.boostFuel = Math.min(100, car.boostFuel + rate * 0.32 * dt);
    car.driftTier = car.driftCharge >= 85 ? 3 : car.driftCharge >= 50 ? 2 : car.driftCharge >= 22 ? 1 : 0;
    const mult = 1 + car.driftTier * 0.75;
    car.comboPoints += Math.abs(car.slipAngle) * car.speed * 4.5 * mult * dt;
    car.comboTimer = 1.6;
  } else if (car.comboTimer > 0) {
    car.comboTimer -= dt;
    if (car.comboTimer <= 0 && !drifting) bankCombo(car);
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
    car.lateralSpeed * 0.0072 + (-omega) * Math.min(1, car.speed / 26) * 0.024,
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
