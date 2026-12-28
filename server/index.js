import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import express from 'express';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import games from './games/index.js';
import WORDS from './words.js';
import { createDeck, prefetch } from './wordGenerator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(__dirname, '..', '.env');
if (fs.existsSync(ENV_PATH)) {
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}
const DIST = path.join(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
const MAX_PLAYERS = 12;
const AVATAR_COUNT = 8;
const ROOM_TTL_MS = 15 * 60 * 1000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

// ---------- rooms ----------
const rooms = new Map();

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 5 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function createRoom() {
  const impostorDeck = createDeck(WORDS);
  const room = {
    code: makeCode(),
    screenId: null,
    players: [],
    bench: [],
    scores: {},
    gameId: null,
    state: null,
    impostorDeck,
    qr: null,
    joinUrl: '',
    createdAt: Date.now(),
    lastActive: Date.now(),
  };
  rooms.set(room.code, room);
  prefetch(impostorDeck);
  return room;
}

const getRoom = (code) => rooms.get(code) || null;
const touch = (room) => {
  room.lastActive = Date.now();
};
const normCode = (c) => String(c || '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);

function cleanupRooms() {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const active =
      room.screenId ||
      room.players.some((p) => p.connected) ||
      (room.bench || []).some((p) => p.connected);
    if (!active && now - room.lastActive > ROOM_TTL_MS) rooms.delete(code);
  }
}

// ---------- QR ----------
function baseUrl(socket) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '');
  const h = socket.handshake.headers;
  const proto = String(h['x-forwarded-proto'] || 'http').split(',')[0].trim();
  return `${proto}://${h.host}`;
}

async function ensureQr(room, socket) {
  const joinUrl = `${baseUrl(socket)}/play/${room.code}`;
  if (room.qr && room.joinUrl === joinUrl) return;
  room.joinUrl = joinUrl;
  room.qr = await QRCode.toDataURL(joinUrl, {
    margin: 1,
    width: 480,
    errorCorrectionLevel: 'M',
    color: { dark: '#0b1020', light: '#ffffff' },
  });
}

// ---------- views ----------
function publicPlayers(room) {
  return room.players.map((p) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    connected: p.connected,
    score: room.scores[p.id] || 0,
  }));
}

function screenView(room) {
  const g = games.byId[room.gameId];
  const view = {
    code: room.code,
    joinUrl: room.joinUrl || '',
    qr: room.qr || null,
    players: publicPlayers(room),
    gameId: g ? g.id : null,
    games: games.list.map((x) => ({
      id: x.id,
      name: x.name,
      tagline: x.tagline,
      howTo: x.howTo,
      minPlayers: x.minPlayers,
      maxPlayers: x.maxPlayers,
    })),
    game: null,
  };
  if (g && room.state) {
    view.game = { ...g.screenView(room), id: g.id, name: g.name };
  }
  return view;
}

function playerView(room, player) {
  const g = games.byId[room.gameId];
  const view = {
    code: room.code,
    youId: player.id,
    name: player.name,
    avatar: player.avatar,
    players: publicPlayers(room),
    gameId: g ? g.id : null,
    game: null,
  };
  if (g && room.state) {
    view.game = { ...g.playerView(room, player.id), id: g.id, name: g.name };
  }
  return view;
}

// ---------- app ----------
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(DIST));
app.get('/healthz', (req, res) => res.json({ ok: true, rooms: rooms.size }));
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  const p = req.path;
  if (p === '/screen' || p.startsWith('/screen/') || p === '/play' || p.startsWith('/play/')) {
    return res.sendFile(path.join(DIST, 'index.html'));
  }
  return next();
});

function pushRoom(room) {
  if (room.screenId) {
    const screen = io.sockets.sockets.get(room.screenId);
    if (screen) screen.emit('screen:state', screenView(room));
  }
  for (const p of room.players) {
    if (!p.socketId) continue;
    const s = io.sockets.sockets.get(p.socketId);
    if (s) s.emit('player:state', playerView(room, p));
  }
}

// ---------- sockets ----------
io.on('connection', (socket) => {
  socket.on('screen:create', async (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      const room = createRoom();
      room.screenId = socket.id;
      socket.data.role = 'screen';
      socket.data.code = room.code;
      await ensureQr(room, socket);
      reply({ ok: true, code: room.code });
      pushRoom(room);
    } catch (e) {
      console.error('screen:create', e);
      reply({ ok: false, error: 'Could not create a room.' });
    }
  });

  socket.on('screen:join', async (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const code = normCode(payload && payload.code);
    const room = getRoom(code);
    if (!room) return reply({ ok: false, error: 'This room is gone. Create a new room.' });
    room.screenId = socket.id;
    socket.data.role = 'screen';
    socket.data.code = room.code;
    try {
      await ensureQr(room, socket);
    } catch (e) {
      console.error('qr', e);
    }
    touch(room);
    reply({ ok: true, code: room.code });
    pushRoom(room);
  });

  socket.on('player:join', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const code = normCode(payload && payload.code);
    const room = getRoom(code);
    if (!room) return reply({ ok: false, error: 'That room does not exist. Check the code.' });

    const token = typeof payload.token === 'string' ? payload.token : null;

    // Rejoin an active player.
    let player = token ? room.players.find((p) => p.token === token) : null;
    if (player) {
      player.socketId = socket.id;
      player.connected = true;
      socket.data.role = 'player';
      socket.data.code = room.code;
      socket.data.playerId = player.id;
      touch(room);
      reply({ ok: true, token: player.token, playerId: player.id, code: room.code });
      pushRoom(room);
      return;
    }

    // A benched player rejoining during a game waits for the next lobby.
    const benchedIdx = (room.bench || []).findIndex((p) => p.token === token);
    if (benchedIdx !== -1) {
      const benched = room.bench[benchedIdx];
      benched.socketId = socket.id;
      benched.connected = true;
      socket.data.role = 'player';
      socket.data.code = code;
      socket.data.playerId = benched.id;
      touch(room);
      return reply({ ok: true, waiting: true, token: benched.token, playerId: benched.id, code: room.code });
    }

    // New player.
    if (room.gameId) return reply({ ok: false, error: 'A game is running. Wait for the next lobby.' });
    if (room.players.length >= MAX_PLAYERS) return reply({ ok: false, error: 'This room is full.' });
    const raw = String((payload && payload.name) || '').replace(/\s+/g, ' ').trim().slice(0, 14);
    if (!raw) return reply({ ok: false, error: 'Type your name first.' });
    let name = raw;
    let k = 2;
    while (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      name = `${raw.slice(0, 12)} ${k}`.trim();
      k++;
    }
    let avatar = Number.isInteger(payload && payload.avatar) ? payload.avatar : -1;
    if (avatar < 0 || avatar >= AVATAR_COUNT || room.players.some((p) => p.avatar === avatar)) {
      const counts = Array(AVATAR_COUNT).fill(0);
      for (const p of room.players) {
        if (p.avatar >= 0 && p.avatar < AVATAR_COUNT) counts[p.avatar]++;
      }
      avatar = 0;
      for (let i = 1; i < AVATAR_COUNT; i++) {
        if (counts[i] < counts[avatar]) avatar = i;
      }
    }
    player = {
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      name,
      avatar,
      socketId: socket.id,
      connected: true,
      joinedAt: Date.now(),
    };
    room.players.push(player);
    room.scores[player.id] = 0;

    socket.data.role = 'player';
    socket.data.code = room.code;
    socket.data.playerId = player.id;
    touch(room);
    reply({ ok: true, token: player.token, playerId: player.id, code: room.code });
    pushRoom(room);
  });

  socket.on('action', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const data = payload || {};
    const room = getRoom(socket.data.code);
    if (!room) return reply({ ok: false, error: 'This room is gone.' });
    touch(room);

    try {
      if (socket.data.role === 'screen') {
        if (data.type === 'startGame') {
          const g = games.byId[data.gameId];
          if (!g) return reply({ ok: false, error: 'Unknown game.' });
          // Fold benched players back in before (re)starting a game.
          const merged = [...room.players];
          for (const p of room.bench || []) {
            if (!merged.some((x) => x.id === p.id)) merged.push({ ...p });
          }
          room.players = merged;
          room.bench = [];
          const disconnected = room.players.filter((p) => !p.connected);
          room.bench = disconnected;
          room.players = room.players.filter((p) => p.connected);
          const n = room.players.length;
          if (n < g.minPlayers) {
            return reply({ ok: false, error: `${g.name} needs at least ${g.minPlayers} players.` });
          }
          if (n > g.maxPlayers) {
            return reply({ ok: false, error: `${g.name} takes at most ${g.maxPlayers} players.` });
          }
          room.gameId = g.id;
          room.scores = {};
          for (const p of room.players) room.scores[p.id] = 0;
          room.state = g.create(room);
          pushRoom(room);
          return reply({ ok: true });
        }

        if (data.type === 'backToLobby') {
          const merged = [...room.players];
          for (const p of room.bench || []) {
            if (!merged.some((x) => x.id === p.id)) merged.push({ ...p });
          }
          room.players = merged;
          room.bench = [];
          room.gameId = null;
          room.state = null;
          room.scores = {};
          for (const p of room.players) room.scores[p.id] = 0;
          pushRoom(room);
          return reply({ ok: true });
        }

        if (data.type === 'game') {
          const g = games.byId[room.gameId];
          if (!g) return reply({ ok: false, error: 'No game is running.' });
          // Fold connected benched players back in when starting the next Impostor round.
          if (
            room.gameId === 'impostor' &&
            data.action === 'nextRound' &&
            room.state &&
            room.state.phase === 'reveal' &&
            room.state.result &&
            (room.bench || []).length
          ) {
            const stay = [];
            for (const b of room.bench) {
              if (b.connected && !room.players.some((p) => p.id === b.id)) {
                room.players.push({ ...b });
                room.scores[b.id] = room.scores[b.id] || 0;
              } else {
                stay.push(b);
              }
            }
            room.bench = stay;
          }
          const res = g.onScreenAction(room, data.action, data);
          if (res.ok) pushRoom(room);
          return reply(res);
        }

        return reply({ ok: false, error: 'Unknown action.' });
      }

      if (socket.data.role === 'player') {
        if (!room.players.some((p) => p.id === socket.data.playerId)) {
          return reply({ ok: false, error: 'You are waiting for the next lobby.' });
        }
        const g = games.byId[room.gameId];
        if (!g) return reply({ ok: false, error: 'No game is running.' });
        const res = g.onPlayerAction(room, socket.data.playerId, data.action, data);
        if (res.ok) pushRoom(room);
        return reply(res);
      }

      return reply({ ok: false, error: 'You are not in a room.' });
    } catch (e) {
      console.error('action error', e);
      return reply({ ok: false, error: 'Something went wrong. Try again.' });
    }
  });

  socket.on('disconnect', () => {
    const room = getRoom(socket.data.code);
    if (!room) return;
    if (socket.data.role === 'screen') {
      if (room.screenId === socket.id) {
        room.screenId = null;
        touch(room);
      }
      return;
    }
    if (socket.data.role === 'player') {
      const p = room.players.find((x) => x.id === socket.data.playerId);
      if (p && p.socketId === socket.id) {
        p.connected = false;
        p.socketId = null;
        touch(room);
        pushRoom(room);
        return;
      }
      const b = (room.bench || []).find((x) => x.id === socket.data.playerId);
      if (b && b.socketId === socket.id) {
        b.connected = false;
        b.socketId = null;
        touch(room);
      }
    }
  });
});

// ---------- game tick ----------
setInterval(() => {
  for (const room of rooms.values()) {
    const g = games.byId[room.gameId];
    if (!g || !room.state) continue;
    let changed = false;
    try {
      changed = g.onTick(room) === true;
    } catch (e) {
      console.error('tick error', e);
    }
    if (changed) pushRoom(room);
  }
  cleanupRooms();
}, 300);

server.listen(PORT, HOST, () => {
  console.log(`TableShow server running at http://${HOST}:${PORT}`);
});
