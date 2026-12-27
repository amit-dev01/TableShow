import { io } from 'socket.io-client';
const URL = 'http://127.0.0.1:3000';
const GAME = process.argv[2] || 'impostor';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function connect() { const s = io(URL, { transports: ['websocket'] }); return new Promise((res, rej) => { s.on('connect', () => res(s)); s.on('connect_error', rej); }); }
function emit(s, e, p) { return new Promise((res) => s.emit(e, p, res)); }
(async () => {
  const screen = await connect();
  const jr = await emit(screen, 'screen:create', {});
  const code = jr && jr.code;
  console.log('ROOM_CODE=' + code);
  // join 4 bots
  const bots = [];
  for (let i = 0; i < 4; i++) {
    const s = await connect();
    await emit(s, 'player:join', { code, name: 'P' + i, avatar: i });
    bots.push(s);
  }
  await wait(300);
  const r = await emit(screen, 'action', { type: 'startGame', gameId: GAME });
  console.log('start', JSON.stringify(r));
  if (GAME === 'escape') {
    await wait(300);
    const b = await emit(screen, 'action', { type: 'game', action: 'begin' });
    console.log('begin', JSON.stringify(b));
  }
  // keep sockets open
  await wait(180000);
  bots.forEach((s) => s.close());
  screen.close();
  process.exit(0);
})().catch((e) => { console.error('ERR', e); process.exit(1); });
