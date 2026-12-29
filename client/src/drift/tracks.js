// Shared closed-loop street circuit geometry for Nightline Drift.
// Pure math (no DOM / Three.js / React) so server physics and client rendering stay 100% in sync.
// 1 unit = 1 metre. Track runs on the XZ plane (y = 0).

export const CAR_RADIUS = 1.15;
export const CAR_LENGTH = 4.3;
export const CAR_WIDTH = 1.92;

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    2 * p1 +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

const CITY_CONTROL_POINTS = {
  // Kolkata: Wide historic boulevard straight, sweeping Maidan bend, Park St S-curves, tight Esplanade hairpin.
  kolkata: {
    id: 'kolkata',
    name: 'Kolkata',
    subtitle: 'Rainy Tram Boulevard',
    halfWidth: 8.5,
    laps: 3,
    points: [
      [0, 0],
      [0, -70],
      [2, -135],
      [34, -182],
      [96, -190],
      [148, -160],
      [162, -104],
      [130, -56],
      [152, -4],
      [182, 48],
      [156, 102],
      [96, 114],
      [40, 88],
      [10, 50],
    ],
  },
  // Tokyo: Fast bayfront expressway straight into sweeping touge S-curves and tight double-apex hairpin.
  tokyo: {
    id: 'tokyo',
    name: 'Tokyo',
    subtitle: 'Neon Bayfront Loop',
    halfWidth: 8.2,
    laps: 3,
    points: [
      [0, 0],
      [0, -82],
      [-20, -148],
      [-86, -172],
      [-150, -146],
      [-172, -88],
      [-128, -42],
      [-154, 16],
      [-128, 76],
      [-68, 108],
      [-18, 86],
      [4, 46],
    ],
  },
  // London: Wet embankment straight, sweeping Thames bend, Victorian crescent hairpin, bridge chicane.
  london: {
    id: 'london',
    name: 'London',
    subtitle: 'Thames Rain Circuit',
    halfWidth: 8.0,
    laps: 3,
    points: [
      [0, 0],
      [0, -68],
      [16, -126],
      [68, -160],
      [132, -152],
      [168, -104],
      [134, -64],
      [92, -32],
      [126, 20],
      [142, 76],
      [94, 112],
      [34, 96],
      [6, 52],
    ],
  },
};

export const CITY_ORDER = ['kolkata', 'tokyo', 'london'];

function buildTrack(def, samples = 360) {
  const pts = def.points;
  const n = pts.length;
  const raw = [];
  for (let i = 0; i < samples; i++) {
    const u = (i / samples) * n;
    const idx = Math.floor(u) % n;
    const t = u - Math.floor(u);
    const p0 = pts[(idx - 1 + n) % n];
    const p1 = pts[idx];
    const p2 = pts[(idx + 1) % n];
    const p3 = pts[(idx + 2) % n];
    raw.push({
      x: catmullRom(p0[0], p1[0], p2[0], p3[0], t),
      z: catmullRom(p0[1], p1[1], p2[1], p3[1], t),
    });
  }

  let length = 0;
  const seg = [];
  for (let i = 0; i < samples; i++) {
    const a = raw[i];
    const b = raw[(i + 1) % samples];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const d = Math.hypot(dx, dz) || 1;
    seg.push({
      x: a.x,
      z: a.z,
      s: length,
      segLen: d,
      tx: dx / d,
      tz: dz / d,
      // Right-hand normal on XZ plane (when facing forward -Z, right is +X).
      rx: -dz / d,
      rz: dx / d,
      curvature: 0,
    });
    length += d;
  }

  // Smooth tangent & compute signed curvature for AI drifting & curbs.
  for (let i = 0; i < samples; i++) {
    const prev = seg[(i - 2 + samples) % samples];
    const curr = seg[i];
    const next = seg[(i + 2) % samples];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    curr.tx = tx / len;
    curr.tz = tz / len;
    curr.rx = -curr.tz;
    curr.rz = curr.tx;
  }
  for (let i = 0; i < samples; i++) {
    const prev = seg[(i - 3 + samples) % samples];
    const next = seg[(i + 3) % samples];
    const cross = prev.tx * next.tz - prev.tz * next.tx;
    const dot = Math.max(-1, Math.min(1, prev.tx * next.tx + prev.tz * next.tz));
    const ds = (next.s - prev.s + length) % length || 1;
    seg[i].curvature = Math.atan2(cross, dot) / ds;
  }

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of seg) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  return {
    id: def.id,
    name: def.name,
    subtitle: def.subtitle,
    halfWidth: def.halfWidth,
    laps: def.laps,
    length,
    samples: seg,
    bounds: { minX, maxX, minZ, maxZ },
  };
}

const TRACK_CACHE = {};
for (const id of CITY_ORDER) {
  TRACK_CACHE[id] = buildTrack(CITY_CONTROL_POINTS[id]);
}

export function getTrack(cityId = 'kolkata') {
  return TRACK_CACHE[cityId] || TRACK_CACHE.kolkata;
}

export function getCityList() {
  return CITY_ORDER.map((id) => ({
    id,
    name: TRACK_CACHE[id].name,
    subtitle: TRACK_CACHE[id].subtitle,
    length: Math.round(TRACK_CACHE[id].length),
    laps: TRACK_CACHE[id].laps,
  }));
}

export function sampleAtS(track, s) {
  const len = track.length;
  const wrapped = ((s % len) + len) % len;
  const segs = track.samples;
  const n = segs.length;
  // Binary search on s (monotonic).
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segs[mid].s <= wrapped) lo = mid;
    else hi = mid - 1;
  }
  const a = segs[lo];
  const b = segs[(lo + 1) % n];
  const t = a.segLen > 0 ? Math.max(0, Math.min(1, (wrapped - a.s) / a.segLen)) : 0;
  const tx = a.tx + (b.tx - a.tx) * t;
  const tz = a.tz + (b.tz - a.tz) * t;
  const tLen = Math.hypot(tx, tz) || 1;
  const ntx = tx / tLen;
  const ntz = tz / tLen;
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    tx: ntx,
    tz: ntz,
    rx: -ntz,
    rz: ntx,
    s: wrapped,
    curvature: a.curvature + (b.curvature - a.curvature) * t,
    index: lo,
  };
}

export function findClosestOnTrack(track, x, z, hintIdx = -1) {
  const segs = track.samples;
  const n = segs.length;
  let bestIdx = 0;
  let bestD2 = Infinity;

  if (hintIdx >= 0 && hintIdx < n) {
    const window = 26;
    for (let k = -window; k <= window; k++) {
      const i = (hintIdx + k + n) % n;
      const p = segs[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    // Fallback full scan if the car jumped far from hint.
    if (bestD2 > (track.halfWidth + 24) * (track.halfWidth + 24)) {
      bestD2 = Infinity;
      for (let i = 0; i < n; i++) {
        const p = segs[i];
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      const p = segs[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
  }

  const p = segs[bestIdx];
  const dx = x - p.x;
  const dz = z - p.z;
  const along = dx * p.tx + dz * p.tz;
  const lateral = dx * p.rx + dz * p.rz;
  const s = ((p.s + along) % track.length + track.length) % track.length;
  return {
    index: bestIdx,
    s,
    lateral,
    along,
    dist: Math.abs(lateral),
    px: p.x + p.tx * along,
    pz: p.z + p.tz * along,
    tx: p.tx,
    tz: p.tz,
    rx: p.rx,
    rz: p.rz,
    curvature: p.curvature,
  };
}

export function getSpawnPose(track, gridSlot) {
  const row = Math.floor(gridSlot / 2);
  const col = gridSlot % 2 === 0 ? -1 : 1;
  const s = track.length - 10 - row * 7.2;
  const sample = sampleAtS(track, s);
  const lateral = col * 2.85;
  return {
    x: sample.x + sample.rx * lateral,
    z: sample.z + sample.rz * lateral,
    yaw: Math.atan2(sample.tx, sample.tz),
    s: sample.s,
    index: sample.index,
  };
}
