import { io } from 'socket.io-client';
const URL = 'http://127.0.0.1:3000';
const CODE = process.argv[2] || 'TPWQN';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function connect() { const s = io(URL, { transports: ['websocket'] }); return new Promise((res, rej) => { s.on('connect', () => res(s)); s.on('connect_error', rej); }); }
function emit(s, e, p) { return new Promise((res) => s.emit(e, p, res)); }
(async () => {
  const screen = await connect();
  await emit(screen, 'screen:join', { code: CODE });
  await wait(200);
  const r = await emit(screen, 'action', { type: 'game', action: 'begin' });
  console.log('begin', r);
  await wait(200);
  screen.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
