import { io } from 'socket.io-client';
const URL = 'http://127.0.0.1:3000';
const CODE = process.argv[2] || 'TPWQN';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function connect() { const s = io(URL, { transports: ['websocket'] }); return new Promise((res, rej) => { s.on('connect', () => res(s)); s.on('connect_error', rej); }); }
function emit(s, e, p) { return new Promise((res) => s.emit(e, p, res)); }
(async () => {
  const sockets = [];
  for (let i = 0; i < 4; i++) {
    const s = await connect();
    const r = await emit(s, 'player:join', { code: CODE, name: 'P' + i, avatar: i });
    console.log('joined', r.ok, r.playerId);
    sockets.push(s);
  }
  await wait(120000);
  sockets.forEach((s) => s.close());
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
