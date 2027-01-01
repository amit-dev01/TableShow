// Lightweight snapshot bus: 60 Hz car snapshots go straight to the scene refs,
// while React HUD state updates at a lower rate so the canvas tree does not re-render every frame.
const listeners = new Set();

export const DRIFT_NET = { snap: null, at: 0 };

export function pushDriftNet(snap) {
  DRIFT_NET.snap = snap;
  DRIFT_NET.at = performance.now();
  for (const fn of listeners) fn(snap);
}

export function clearDriftNet() {
  DRIFT_NET.snap = null;
}

export function subscribeDriftNet(fn) {
  listeners.add(fn);
  if (DRIFT_NET.snap) fn(DRIFT_NET.snap);
  return () => { listeners.delete(fn); };
}
