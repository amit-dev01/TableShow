// Smoke test for NEON KAIDO 2P phone co-op relay (against a running TableShow server).
import { io } from 'socket.io-client';

const URL = process.env.URL || process.env.SMOKE_URL || 'http://127.0.0.1:3000';
const sockets = [];

function connect() {
  const s = io(URL, { transports: ['websocket'] });
  sockets.push(s);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('connect timeout')), 5000);
    s.on('connect', () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.on('connect_error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

function emit(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${event} ack timeout`)), 5000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const onEvent = (data) => {
      if (!predicate(data)) return;
      clearTimeout(timer);
      socket.off(event, onEvent);
      resolve(data);
    };
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`timeout waiting for ${event}`));
    }, timeoutMs);
    socket.on(event, onEvent);
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Check failed: ${msg}`);
  console.log('ok   -', msg);
}

async function main() {
  const screen = await connect();
  const created = await emit(screen, 'screen:create', {});
  assert(created && created.ok && created.code, 'screen creates a room');
  const code = created.code;

  const screenNkReady = waitForEvent(
    screen,
    'screen:state',
    (st) => st && st.gameId === 'neonkaido' && st.game?.phase === 'lobby'
  );
  const started = await emit(screen, 'action', { type: 'startNeonKaido' });
  assert(started && started.ok, 'startNeonKaido accepted');
  const screenLobby = await screenNkReady;
  assert(screenLobby.game.maxPlayers === 2, 'screen state reports maxPlayers 2');

  const p1 = await connect();
  const p1StateP = waitForEvent(p1, 'player:state', (st) => st && st.gameId === 'neonkaido');
  const p1Join = await emit(p1, 'player:join', { code, name: 'Kai', avatar: 0 });
  assert(p1Join && p1Join.ok, 'P1 joins neonkaido room');
  await p1StateP;

  const p2 = await connect();
  const p2StateP = waitForEvent(p2, 'player:state', (st) => st && st.gameId === 'neonkaido');
  const p2Join = await emit(p2, 'player:join', { code, name: 'Mina', avatar: 1 });
  assert(p2Join && p2Join.ok, 'P2 joins neonkaido room');
  await p2StateP;

  const p3 = await connect();
  const p3Join = await emit(p3, 'player:join', { code, name: 'Third', avatar: 2 });
  assert(
    p3Join && !p3Join.ok && p3Join.error === 'NEON KAIDO 2P Co-op is full (2/2).',
    'P3 rejected with full message'
  );

  // Test nk:input relay for slot 0 and slot 1 (including slot spoofing protection check).
  const gotInput0 = waitForEvent(screen, 'nk:input', (d) => d && d.slot === 0);
  const gotInput1 = waitForEvent(screen, 'nk:input', (d) => d && d.slot === 1);

  p1.emit('nk:input', {
    slot: 1,
    moveX: 0.5,
    moveY: 1,
    steer: 0,
    throttle: 0,
    brake: 0,
    drift: false,
    boost: true,
    sprint: true,
    crouch: false,
    jump: false,
    interact: false,
    reset: false,
    warp: false,
    horn: false,
  });
  p2.emit('nk:input', {
    slot: 0,
    moveX: -0.25,
    moveY: 0,
    steer: 0.75,
    throttle: 1,
    brake: 0,
    drift: true,
    boost: false,
    sprint: false,
    crouch: false,
    jump: false,
    interact: false,
    reset: false,
    warp: false,
    horn: false,
  });

  const [inp0, inp1] = await Promise.all([gotInput0, gotInput1]);
  assert(inp0.slot === 0 && inp0.moveX === 0.5 && inp0.boost === true, 'screen receives P1 input as slot 0');
  assert(inp1.slot === 1 && inp1.steer === 0.75 && inp1.drift === true, 'screen receives P2 input as slot 1');

  // Test nk:state relay from screen to both phones.
  const statePayload = {
    phase: 'playing',
    gig: { title: 'Courier Run', text: 'Reach the ramen shop', area: 'Arcade' },
    zone: 'Kaido Strip',
    partnerDist: 14.5,
    players: [
      { mode: 'foot', hp: 100, speed: 4.2, carName: null, nearCar: true, nearLift: false, carReverse: false, boostActive: false, hitAt: 0 },
      { mode: 'car', hp: 88, speed: 22.7, carName: 'GT-R', nearCar: false, nearLift: false, carReverse: false, boostActive: true, hitAt: 12 },
    ],
  };

  const p1NkP = waitForEvent(p1, 'nk:state', (d) => d && d.slot === 0);
  const p2NkP = waitForEvent(p2, 'nk:state', (d) => d && d.slot === 1);
  screen.emit('nk:state', statePayload);

  const [s0, s1] = await Promise.all([p1NkP, p2NkP]);
  assert(
    s0.slot === 0 &&
      s0.phase === 'playing' &&
      s0.zone === 'Kaido Strip' &&
      s0.partnerDist === 14.5 &&
      s0.gig?.title === 'Courier Run' &&
      s0.me?.mode === 'foot' &&
      s0.me?.nearCar === true,
    'P1 receives matching slot 0 & me state'
  );
  assert(
    s1.slot === 1 &&
      s1.phase === 'playing' &&
      s1.zone === 'Kaido Strip' &&
      s1.partnerDist === 14.5 &&
      s1.gig?.title === 'Courier Run' &&
      s1.me?.mode === 'car' &&
      s1.me?.carName === 'GT-R' &&
      s1.me?.boostActive === true,
    'P2 receives matching slot 1 & me state'
  );

  console.log('NK_COOP_SMOKE_OK');
  for (const s of sockets) s.close();
  process.exit(0);
}

main().catch((err) => {
  console.error('NK_COOP_SMOKE_FAIL:', err.message);
  for (const s of sockets) s.close();
  process.exit(1);
});
