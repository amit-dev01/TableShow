// Fixed-timestep (1/60s) arcade drift vehicle physics & AI rivals (Prompt 41).
// Pure math so server authority and client prediction stay identical.

import { CAR_RADIUS, findClosestOnTrack, getSpawnPose, sampleAtS } from './tracks.js';
import { CAR_COLORS } from './cities.js';

export const FIXED_DT = 1 / 60;
const MAX_SPEED = 42; // m/s (~151 km/h arcade street speed)
const BOOST_BONUS = 12; // m/s extra when nitro fires
const ACCEL = 22;
const BRAKE_DECEL = 28;
const DRAG = 0.42;
const ROLLING_DRAG = 1.9;
const STEER_LOW = 2.65;
const STEER_HIGH = 1.55;
const CAR_MASS_RADIUS = CAR_RADIUS;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function createCar(id, name, avatar, colorIdx, isAi, track, slot) {
  const pose = getSpawnPose(track, slot);
  return {
    id,
    name,
    avatar,
    color: CAR_COLORS[colorIdx % CAR_COLORS.length],
    isAi,
    slot,
    x: pose.x,
    z: pose.z,
    yaw: pose.yaw,
    vx: 0,
    vz: 0,
    speed: 0,
    forwardSpeed: 0,
    lateralSpeed: 0,
    steer: 0,
    steerAngle: 0,
    throttle: 0,
    brake: 0,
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
    wheelSpin: 0,
    bodyPitch: 0,
    bodyRoll: 0,
    bodyPitchVel: 0,
    bodyRollVel: 0,
    trackIndex: pose.index,
    s: pose.s,
    lateral: 0,
    checkpoint: 0, // 0..3 quarter-lap checkpoints prevent reverse lap cheese
    lap: 1,
    totalProgress: (pose.s - track.length) / track.length, // starts slightly negative behind start line
    wrongWay: false,
    finished: false,
    finishTime: null,
    rank: slot + 1,
    hitAt: 0,
    hitStrength: 0,
    hitDirX: 0,
    hitDirZ: 0,
    aiLane: (slot % 2 === 0 ? -1 : 1) * (1.8 + (slot % 3) * 0.9),
    aiSkill: 0.90 + (slot % 4) * 0.032,
  };
}

export function computeAiInput(car, track, cars, raceTime) {
  const lookAhead = 15 + Math.min(22, car.speed * 0.62);
  const farAhead = lookAhead + 18;
  const targetSample = sampleAtS(track, car.s + lookAhead);
  const farSample = sampleAtS(track, car.s + farAhead);

  // Dynamic lane weave to overtake slower car ahead.
  let lane = car.aiLane + Math.sin(raceTime * 0.45 + car.slot * 1.7) * 1.2;
  for (const other of cars) {
    if (other.id === car.id) continue;
    const ds = ((other.s - car.s) % track.length + track.length) % track.length;
    if (ds > 2 && ds < 16) {
      if (Math.abs(other.lateral - lane) < 2.8) {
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
  const steer = clamp(-yawErr * 2.1, -1, 1);
  const sharpTurn = Math.abs(targetSample.curvature) > 0.017 || Math.abs(farSample.curvature) > 0.022;
  const drift = sharpTurn && car.speed > 18 && Math.abs(yawErr) > 0.16;
  const straightEnough = Math.abs(targetSample.curvature) < 0.010 && Math.abs(yawErr) < 0.18;
  const boost = straightEnough && !drift && car.boostFuel > 45;

  // Mild rubber-banding around human cars so races remain competitive.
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
  if (Math.abs(yawErr) > 0.72 && car.speed > 26) throttle *= 0.45;

  return {
    steer,
    throttle: clamp(throttle, 0.35, 1),
    brake: Math.abs(yawErr) > 0.95 && car.speed > 22 ? 0.55 : 0,
    drift,
    boost,
  };
}

function springStep(value, vel, target, freqHz, damping, dt) {
  const omega = Math.PI * 2 * freqHz;
  const f = omega * omega * (target - value) - 2 * damping * omega * vel;
  const nextVel = vel + f * dt;
  const nextVal = value + nextVel * dt;
  return [nextVal, nextVel];
}

export function stepCar(car, input, track, dt, nowSec, racingActive) {
  const steerIn = clamp(Number(input.steer) || 0, -1, 1);
  const throttleIn = racingActive ? clamp(Number(input.throttle) || 0, 0, 1) : 0;
  const brakeIn = racingActive ? clamp(Number(input.brake) || 0, 0, 1) : 0;
  const wantDrift = racingActive && !!input.drift;
  const wantBoost = racingActive && !!input.boost;

  // Smooth front wheel steering response (+steer = RIGHT = -rotation.y).
  const targetSteerAngle = -steerIn * 0.54;
  car.steer += (steerIn - car.steer) * Math.min(1, dt * 11);
  car.steerAngle += (targetSteerAngle - car.steerAngle) * Math.min(1, dt * 14);
  car.throttle = throttleIn;
  car.brake = brakeIn;

  // Heading unit vectors (yaw = 0 faces +Z).
  const fx = Math.sin(car.yaw);
  const fz = Math.cos(car.yaw);
  const rx = -fz;
  const rz = fx;

  let vFwd = car.vx * fx + car.vz * fz;
  let vLat = car.vx * rx + car.vz * rz;

  // Boost trigger (consumes nitro fuel or drift release burst).
  if (wantBoost && car.boostFuel >= 25 && car.boostTimer <= 0.15) {
    car.boostTimer = 1.05 + (car.boostFuel / 100) * 0.85;
    car.boostFuel = Math.max(0, car.boostFuel - 50);
  }
  const boosting = car.boostTimer > 0;
  if (boosting) car.boostTimer = Math.max(0, car.boostTimer - dt);

  // Drift state machine.
  const wasDrifting = car.drifting;
  if (wantDrift && vFwd > 11 && (Math.abs(car.steer) > 0.14 || car.driftDir !== 0)) {
    if (!wasDrifting) {
      car.driftDir = car.steer >= 0 ? 1 : -1;
    }
    car.drifting = true;
  } else {
    if (wasDrifting) {
      // Release boost burst earned from drifting!
      if (car.driftTier >= 1) {
        const dur = car.driftTier === 3 ? 1.85 : car.driftTier === 2 ? 1.15 : 0.65;
        car.boostTimer = Math.max(car.boostTimer, dur);
        car.boostFuel = Math.min(100, car.boostFuel + car.driftTier * 14);
      }
      if (car.comboPoints > car.bestCombo) car.bestCombo = Math.round(car.comboPoints);
      car.driftScore += Math.round(car.comboPoints);
      car.comboPoints = 0;
      car.comboTimer = 0;
    }
    car.drifting = false;
    car.driftDir = 0;
    car.driftCharge = Math.max(0, car.driftCharge - dt * 68);
    car.driftTier = 0;
  }

  // Acceleration, braking, top speed.
  const topSpeed = MAX_SPEED + (boosting ? BOOST_BONUS : 0);
  const prevFwd = vFwd;
  if (throttleIn > 0) {
    const boostAccel = boosting ? 19 : 0;
    const speedFactor = 1 - Math.pow(clamp(vFwd / topSpeed, 0, 1.25), 2.1) * 0.62;
    vFwd += (ACCEL * throttleIn + boostAccel) * Math.max(0.18, speedFactor) * dt;
  }
  if (brakeIn > 0) {
    if (vFwd > 1.5) vFwd -= BRAKE_DECEL * brakeIn * dt;
    else vFwd -= 11 * brakeIn * dt;
  }
  // Natural rolling resistance + quadratic aero drag.
  vFwd -= (vFwd * DRAG + Math.sign(vFwd) * Math.min(Math.abs(vFwd), ROLLING_DRAG)) * dt * 0.55;
  if (car.drifting) vFwd *= 1 - dt * 0.14;
  vFwd = clamp(vFwd, -10, topSpeed);

  // Speed-sensitive yaw rate (+steer turns RIGHT = negative yaw delta in Y-up coords).
  const speedNorm = clamp(Math.abs(vFwd) / MAX_SPEED, 0, 1);
  const turnSpeedScale = clamp(Math.abs(vFwd) / 7, 0, 1) * (vFwd >= 0 ? 1 : -1);
  let yawRate = -(STEER_LOW + (STEER_HIGH - STEER_LOW) * speedNorm) * car.steer * turnSpeedScale;
  if (car.drifting) {
    // Allow steering into or slightly counter-steering out of the slide.
    const driftSteer = car.driftDir * 0.58 + car.steer * 0.85;
    yawRate = -(STEER_LOW * 0.88) * clamp(driftSteer, -1.25, 1.25) * turnSpeedScale;
  }
  car.yaw = wrapAngle(car.yaw + yawRate * dt);

  // Lateral grip curve: high grip normally; smooth controlled slide when drifting.
  const grip = car.drifting ? 2.55 : 7.8;
  vLat += -vLat * Math.min(1, grip * dt);
  if (car.drifting) {
    // Gently feed slip momentum outward from the turn apex.
    vLat += -car.driftDir * Math.min(14, Math.abs(vFwd) * 0.34) * dt * 2.2;
  }
  vLat = clamp(vLat, -22, 22);

  // Rebuild world velocity from updated heading frame.
  const nfx = Math.sin(car.yaw);
  const nfz = Math.cos(car.yaw);
  const nrx = -nfz;
  const nrz = nfx;
  car.vx = nfx * vFwd + nrx * vLat;
  car.vz = nfz * vFwd + nrz * vLat;
  car.speed = Math.hypot(car.vx, car.vz);
  car.forwardSpeed = vFwd;
  car.lateralSpeed = vLat;
  car.slipAngle = Math.atan2(vLat, Math.max(2, Math.abs(vFwd)));

  // Integrate position.
  car.x += car.vx * dt;
  car.z += car.vz * dt;
  car.wheelSpin += (vFwd / 0.36) * dt;

  // Drift charge & combo score.
  if (car.drifting && Math.abs(car.slipAngle) > 0.14 && car.speed > 12) {
    const rate = 24 + Math.min(28, Math.abs(car.slipAngle) * 34 + (car.speed / MAX_SPEED) * 18);
    car.driftCharge = Math.min(100, car.driftCharge + rate * dt);
    car.boostFuel = Math.min(100, car.boostFuel + rate * 0.32 * dt);
    car.driftTier = car.driftCharge >= 85 ? 3 : car.driftCharge >= 50 ? 2 : car.driftCharge >= 22 ? 1 : 0;
    const mult = 1 + car.driftTier * 0.75;
    car.comboPoints += (Math.abs(car.slipAngle) * car.speed * 4.5) * mult * dt;
    car.comboTimer = 1.6;
  } else if (car.comboTimer > 0) {
    car.comboTimer -= dt;
    if (car.comboTimer <= 0 && !car.drifting) {
      if (car.comboPoints > car.bestCombo) car.bestCombo = Math.round(car.comboPoints);
      car.driftScore += Math.round(car.comboPoints);
      car.comboPoints = 0;
    }
  }

  // Track barrier collision (invisible wall proxy strictly aligned to track spline, Prompt 1).
  const info = findClosestOnTrack(track, car.x, car.z, car.trackIndex);
  const maxLat = track.halfWidth - CAR_MASS_RADIUS;
  if (Math.abs(info.lateral) > maxLat) {
    const sign = info.lateral >= 0 ? 1 : -1;
    const over = Math.abs(info.lateral) - maxLat;
    car.x -= info.rx * sign * over;
    car.z -= info.rz * sign * over;
    const vn = car.vx * (info.rx * sign) + car.vz * (info.rz * sign);
    if (vn > 0) {
      const impact = clamp(vn / 18, 0.15, 0.9);
      car.vx -= info.rx * sign * vn * 1.28;
      car.vz -= info.rz * sign * vn * 1.28;
      // Mild scrape slowdown along concrete barrier so wall riding still glides.
      if (vn > 2.0) {
        car.vx *= 0.94;
        car.vz *= 0.94;
      }
      if (vn > 3.2 && nowSec - car.hitAt > 0.2) {
        car.hitAt = nowSec;
        car.hitStrength = impact;
        car.hitDirX = -info.rx * sign;
        car.hitDirZ = -info.rz * sign;
      }
    }
  }

  // Update progress, checkpoints, lap count, and wrong-way flag.
  const prevS = car.s;
  car.trackIndex = info.index;
  car.s = info.s;
  car.lateral = info.lateral;
  const headingDot = Math.sin(car.yaw) * info.tx + Math.cos(car.yaw) * info.tz;
  car.wrongWay = car.speed > 5 && headingDot < -0.35;

  const q = Math.floor((car.s / track.length) * 4);
  if (q === car.checkpoint + 1 || (car.checkpoint === 0 && q === 1)) {
    car.checkpoint = q;
  }
  // Cross start/finish line forward with all checkpoints visited.
  if (prevS > track.length * 0.78 && car.s < track.length * 0.22 && car.checkpoint >= 2) {
    car.checkpoint = 0;
    if (!car.finished) {
      car.lap += 1;
      if (car.lap > track.laps) {
        car.lap = track.laps;
        car.finished = true;
        car.finishTime = nowSec;
        // Bank active drift combo on finish.
        if (car.comboPoints > car.bestCombo) car.bestCombo = Math.round(car.comboPoints);
        car.driftScore += Math.round(car.comboPoints);
        car.comboPoints = 0;
      }
    }
  }

  const sNorm = car.checkpoint === 0 && car.s > track.length * 0.75 ? (car.s - track.length) / track.length : car.s / track.length;
  car.totalProgress = car.finished ? track.laps + 1 - car.finishTime * 0.0001 : (car.lap - 1) + sNorm;

  // Suspension body motion (Prompt 41: ~1.5 Hz spring, 0.35 damping -> nose dip, squat, 2–4 deg roll).
  const accelLong = (vFwd - prevFwd) / Math.max(0.001, dt);
  const targetPitch = clamp(-accelLong * 0.0028 + (boosting ? -0.042 : 0), -0.065, 0.075);
  const targetRoll = clamp((vLat * 0.0085) + (yawRate * Math.min(1, car.speed / 28) * 0.028), -0.072, 0.072);
  [car.bodyPitch, car.bodyPitchVel] = springStep(car.bodyPitch, car.bodyPitchVel, targetPitch, 1.55, 0.38, dt);
  [car.bodyRoll, car.bodyRollVel] = springStep(car.bodyRoll, car.bodyRollVel, targetRoll, 1.65, 0.36, dt);
}

export function resolveCarCollisions(cars, nowSec) {
  const minDist = CAR_MASS_RADIUS * 2.05;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i];
      const b = cars[j];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.0001 && dist < minDist) {
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = (minDist - dist) * 0.52;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;

        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const velAlongNormal = rvx * nx + rvz * nz;
        if (velAlongNormal < 0) {
          const impulse = -velAlongNormal * 0.78;
          a.vx -= nx * impulse;
          a.vz -= nz * impulse;
          b.vx += nx * impulse;
          b.vz += nz * impulse;
          const strength = clamp(Math.abs(velAlongNormal) / 14, 0.2, 0.95);
          if (strength > 0.22) {
            if (nowSec - a.hitAt > 0.22) {
              a.hitAt = nowSec;
              a.hitStrength = strength;
              a.hitDirX = -nx;
              a.hitDirZ = -nz;
            }
            if (nowSec - b.hitAt > 0.22) {
              b.hitAt = nowSec;
              b.hitStrength = strength;
              b.hitDirX = nx;
              b.hitDirZ = nz;
            }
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
  // Compact snapshot payload for 20 Hz socket broadcast.
  return {
    id: c.id,
    n: c.name,
    av: c.avatar,
    c: c.color,
    ai: c.isAi ? 1 : 0,
    x: Math.round(c.x * 100) / 100,
    z: Math.round(c.z * 100) / 100,
    y: Math.round(c.yaw * 1000) / 1000,
    vx: Math.round(c.vx * 10) / 10,
    vz: Math.round(c.vz * 10) / 10,
    sp: Math.round(c.speed * 10) / 10,
    sa: Math.round(c.steerAngle * 100) / 100,
    ws: Math.round(c.wheelSpin * 100) / 100,
    bp: Math.round(c.bodyPitch * 1000) / 1000,
    br: Math.round(c.bodyRoll * 1000) / 1000,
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
  };
}
