import { spawn, execSync } from 'node:child_process';
import { io } from 'socket.io-client';

const PORT = 3100;
const URL = `http://127.0.0.1:${PORT}`;
const ROOMS = Number(process.env.ROOMS || 100);
const PER = Number(process.env.PER || 4);

const server = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
server.on('error', (e) => (serverLog += String(e)));

async function waitHealth() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(URL + '/healthz');
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start: ' + serverLog.slice(-500));
}

function connect() {
  return new Promise((res, rej) => {
    const s = io(URL, { transports: ['websocket'], reconnection: false });
    s.on('connect', () => res(s));
    s.on('connect_error', rej);
  });
}
const ask = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));

try {
  await waitHealth();
  const t0 = Date.now();
  const sockets = [];
  const rooms = await Promise.all(
    Array.from({ length: ROOMS }, async () => {
      const screen = await connect();
      sockets.push(screen);
      const r = await ask(screen, 'screen:create', {});
      if (!r.ok) throw new Error('create failed: ' + r.error);
      return { code: r.code, screen };
    })
  );
  const createMs = Date.now() - t0;

  const t1 = Date.now();
  let joined = 0;
  let failed = 0;
  await Promise.all(
    rooms.flatMap((room) =>
      Array.from({ length: PER }, async (_, pi) => {
        const s = await connect();
        sockets.push(s);
        const r = await ask(s, 'player:join', { code: room.code, name: 'P' + (pi + 1), avatar: pi });
        if (r.ok) joined++;
        else failed++;
      })
    )
  );
  const joinMs = Date.now() - t1;

  const t2 = Date.now();
  let started = 0;
  let startFail = 0;
  for (const room of rooms) {
    const r = await ask(room.screen, 'action', { type: 'startGame', gameId: 'impostor' });
    if (r.ok) started++;
    else startFail++;
  }
  const startMs = Date.now() - t2;

  await new Promise((r) => setTimeout(r, 3000));

  const health = await (await fetch(URL + '/healthz')).json();
  let rss = 'n/a';
  try {
    if (process.platform === 'win32') {
      const out = execSync(
        `powershell.exe -NoProfile -Command "(Get-Process -Id ${server.pid}).WorkingSet64"`,
        { encoding: 'utf8' }
      ).trim();
      rss = (Number(out) / (1024 * 1024)).toFixed(1) + ' MB';
    }
  } catch {}

  console.log(
    JSON.stringify(
      {
        rooms: ROOMS,
        playersPerRoom: PER,
        sockets: sockets.length,
        createMs,
        joinMs,
        joined,
        failed,
        started,
        startFail,
        startMs,
        health,
        serverRss: rss,
      },
      null,
      2
    )
  );

  for (const s of sockets) {
    try {
      s.disconnect();
    } catch {}
  }
} catch (e) {
  console.error('LOAD TEST ERROR', e);
  process.exitCode = 1;
} finally {
  server.kill();
}
