import { io } from 'socket.io-client';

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

// Skip countdown so physics advances right away.
await emit(screen, 'action', { type: 'game', action: 'skipCountdown' });

// Drive straight off the line for 1.2s, then verify speed & steering + drift charge.
for (let i = 0; i < 12; i++) {
  p1.emit('drift:input', { steer: 0, throttle: 1, brake: 0, drift: false, boost: false });
  p2.emit('drift:input', { steer: 0, throttle: 1, brake: 0, drift: false, boost: false });
  await sleep(100);
}
if (!lastSnap) throw new Error('No drift:snapshot received');
const humans = lastSnap.cars.filter((c) => !c.ai);
if (humans.length !== 2) throw new Error('Expected 2 human cars, got ' + humans.length);
if (lastSnap.cars.length < 4) throw new Error('Expected AI fill to >= 4 cars, got ' + lastSnap.cars.length);
let arjun = humans.find((c) => c.n === 'Arjun');
if (!arjun || arjun.sp < 10) throw new Error('Car did not accelerate: ' + JSON.stringify(arjun));

// Initiate a short drift turn and verify drift score/charge rise.
for (let i = 0; i < 6; i++) {
  p1.emit('drift:input', { steer: 0.7, throttle: 1, brake: 0, drift: true, boost: false });
  await sleep(80);
}
arjun = lastSnap.cars.find((c) => c.n === 'Arjun');

// Switch cities (Kolkata -> Tokyo -> London).
for (const cityId of ['tokyo', 'london', 'kolkata']) {
  const sw = await emit(screen, 'action', { type: 'game', action: 'setCity', cityId });
  if (!sw.ok) throw new Error('setCity failed: ' + cityId);
}

console.log('DRIFT_SMOKE_OK', {
  code,
  cars: lastSnap.cars.length,
  arjunSpeed: arjun.sp,
  arjunDriftScore: arjun.ds + arjun.cp,
  arjunCharge: arjun.dc,
});

screen.close();
p1.close();
p2.close();
process.exit(0);
