// Shared-screen dynamic co-op spring camera.
// Frames both players smoothly with zoom-by-separation, gentle orbit following midpoint drift,
// FOV ease with speed, and Rapier shape-cast occlusion pullback.
import * as THREE from 'three/webgpu';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

function angleDiff(target, current) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

const state = {
  initialized: false,
  yaw: 0,
  mid: new THREE.Vector3(),
  prevMid: new THREE.Vector3(),
  pivot: new THREE.Vector3(),
  camPos: new THREE.Vector3(),
  armLen: 7.5,
  dist: 6.0,
  height: 3.5,
  fov: 58,
  ball: null,
  ballRAPIER: null,
};

const _want = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _look = new THREE.Vector3();

export function resetCoopCamera(pos, yaw = 0) {
  state.initialized = true;
  state.yaw = yaw;
  state.mid.copy(pos);
  state.prevMid.copy(pos);
  state.pivot.set(pos.x, pos.y + 1.4, pos.z);
  state.dist = 6.5;
  state.height = 3.8;
  state.armLen = Math.hypot(state.dist, state.height);
  state.fov = 58;
  state.camPos.set(pos.x + Math.sin(yaw) * state.dist, pos.y + 1.4 + state.height, pos.z + Math.cos(yaw) * state.dist);
}

function castOcclusion(world, RAPIER, from, dir, maxLen, ignoreColliders) {
  if (!world || !RAPIER) return maxLen;
  if (!state.ball || state.ballRAPIER !== RAPIER) {
    state.ball = new RAPIER.Ball(0.28);
    state.ballRAPIER = RAPIER;
  }
  const ignoreHandles = new Set();
  if (ignoreColliders instanceof Set || Array.isArray(ignoreColliders)) {
    for (const c of ignoreColliders) {
      if (c != null) ignoreHandles.add(typeof c === 'number' ? c : c.handle);
    }
  }
  const filterFn = typeof ignoreColliders === 'function'
    ? ignoreColliders
    : (col) => {
        if (ignoreHandles.size && ignoreHandles.has(col.handle)) return false;
        const body = col.parent?.();
        const ud = body?.userData || col.userData;
        if (ud && ud.vehicle) return false;
        return true;
      };
  try {
    const hit = world.castShape(
      { x: from.x, y: from.y, z: from.z },
      { x: 0, y: 0, z: 0, w: 1 },
      { x: dir.x, y: dir.y, z: dir.z },
      state.ball,
      0,
      maxLen,
      true,
      RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      undefined,
      undefined,
      undefined,
      filterFn,
    );
    if (hit) {
      const toi = hit.time_of_impact ?? hit.timeOfImpact;
      if (typeof toi === 'number' && Number.isFinite(toi)) return toi;
    }
  } catch {
    // Fallback to simple raycast if shape cast hits edge case
    try {
      const ray = new RAPIER.Ray({ x: from.x, y: from.y, z: from.z }, { x: dir.x, y: dir.y, z: dir.z });
      const hit = world.castRay(ray, maxLen, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, undefined, filterFn);
      if (hit) {
        const toi = hit.time_of_impact ?? hit.timeOfImpact;
        if (typeof toi === 'number' && Number.isFinite(toi)) return toi;
      }
    } catch { /* ignore */ }
  }
  return maxLen;
}

export function updateCoopCamera(dt, camera, p1Pos, p2Pos, maxSpeed = 0, isDriving = false, world = null, RAPIER = null, ignoreColliders = null) {
  const safeDt = clamp(dt || 1 / 60, 0.001, 0.1);
  const mx = (p1Pos.x + p2Pos.x) * 0.5;
  const my = (p1Pos.y + p2Pos.y) * 0.5;
  const mz = (p1Pos.z + p2Pos.z) * 0.5;

  if (!state.initialized) {
    resetCoopCamera(new THREE.Vector3(mx, my, mz), 0);
  }

  state.mid.set(mx, my, mz);
  const jumpDist = state.mid.distanceTo(state.prevMid);

  // Orbit gently behind net midpoint movement so opposing runners don't whip the camera around.
  if (jumpDist < 12) {
    const vx = (mx - state.prevMid.x) / safeDt;
    const vz = (mz - state.prevMid.z) / safeDt;
    const vLen = Math.hypot(vx, vz);
    const minV = isDriving ? 2.2 : 1.3;
    if (vLen > minV) {
      const targetYaw = Math.atan2(-vx, -vz);
      const rate = clamp((vLen - minV) * (isDriving ? 0.24 : 0.18), 0, isDriving ? 2.2 : 1.1);
      state.yaw += angleDiff(targetYaw, state.yaw) * (1 - Math.exp(-rate * safeDt));
    }
  }
  state.prevMid.copy(state.mid);

  const sepXZ = Math.hypot(p1Pos.x - p2Pos.x, p1Pos.z - p2Pos.z);
  const sepY = Math.abs(p1Pos.y - p2Pos.y);
  const sep = sepXZ + sepY * 0.65;

  const tSep = clamp(sep / (isDriving ? 38 : 26), 0, 1);
  const targetDist = isDriving ? lerp(9.5, 34.0, tSep) : lerp(6.0, 22.0, tSep);
  const targetHeight = isDriving ? lerp(5.0, 19.0, tSep) : lerp(3.5, 14.5, tSep);

  state.dist = damp(state.dist, targetDist, 3.8, safeDt);
  state.height = damp(state.height, targetHeight, 3.8, safeDt);

  const pivotY = isDriving ? 1.65 : 1.35;
  state.pivot.x = damp(state.pivot.x, mx, 6.5, safeDt);
  state.pivot.y = damp(state.pivot.y, my + pivotY, 5.5, safeDt);
  state.pivot.z = damp(state.pivot.z, mz, 6.5, safeDt);

  // Camera sits behind yaw: forward = (-sin(yaw), -cos(yaw)), so behind = (+sin(yaw), +cos(yaw))
  const backX = Math.sin(state.yaw);
  const backZ = Math.cos(state.yaw);
  _want.set(
    state.pivot.x + backX * state.dist,
    state.pivot.y + state.height,
    state.pivot.z + backZ * state.dist,
  );

  _dir.subVectors(_want, state.pivot);
  const fullLen = _dir.length();
  if (fullLen > 0.01) {
    _dir.divideScalar(fullLen);
    const hitLen = castOcclusion(world, RAPIER, state.pivot, _dir, fullLen, ignoreColliders);
    const desiredLen = Math.max(2.6, hitLen - 0.35);
    // Pull in fast to stay unobstructed, ease back out slowly to prevent jitter.
    if (desiredLen < state.armLen) state.armLen = damp(state.armLen, desiredLen, 16, safeDt);
    else state.armLen = damp(state.armLen, desiredLen, 2.8, safeDt);
    _want.copy(state.pivot).addScaledVector(_dir, state.armLen);
  }

  state.camPos.x = damp(state.camPos.x, _want.x, 9, safeDt);
  state.camPos.y = damp(state.camPos.y, _want.y, 9, safeDt);
  state.camPos.z = damp(state.camPos.z, _want.z, 9, safeDt);
  camera.position.copy(state.camPos);

  // Slight upward/forward lead for clean readability
  _look.set(state.pivot.x, state.pivot.y + (isDriving ? 0.35 : 0.15), state.pivot.z);
  camera.lookAt(_look);

  // Gentle FOV ease 58 -> 68 with speed
  const speedT = clamp(maxSpeed / (isDriving ? 28 : 10), 0, 1);
  const targetFov = lerp(58, 68, speedT);
  state.fov = damp(state.fov, targetFov, 4.5, safeDt);
  if (Math.abs(camera.fov - state.fov) > 0.02) {
    camera.fov = state.fov;
    camera.updateProjectionMatrix();
  }
}
