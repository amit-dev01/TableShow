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
const CYBERCITY_DIST = path.join(__dirname, '..', 'cybercity', 'dist');
const CYBERCITY_ASSETS = path.join(__dirname, '..', 'cybercity', 'assets');
const CYBERCITY_SW = path.join(__dirname, '..', 'cybercity', 'nk-sw.js');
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

// Combined active + benched roster without mutating room arrays.
function combinedRoster(room) {
  const merged = [...room.players];
  for (const p of room.bench || []) {
    if (!merged.some((x) => x.id === p.id)) merged.push({ ...p });
  }
  return merged;
}

// Fold benched (disconnected) players back into the active roster.
function mergeBench(room) {
  room.players = combinedRoster(room);
  room.bench = [];
}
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
  const isNk = room.gameId === 'neonkaido';
  const view = {
    code: room.code,
    joinUrl: room.joinUrl || '',
    qr: room.qr || null,
    players: publicPlayers(room),
    gameId: g ? g.id : isNk ? 'neonkaido' : null,
    games: games.list.map((x) => ({
      id: x.id,
      name: x.name,
      tagline: x.tagline,
      howTo: x.howTo,
      minPlayers: x.minPlayers,
      maxPlayers: x.maxPlayers,
    })),
    game: isNk
      ? { id: 'neonkaido', name: 'NEON KAIDO', ...(room.state || { phase: 'lobby', maxPlayers: 2 }) }
      : null,
  };
  if (g && room.state) {
    view.game = { ...g.screenView(room), id: g.id, name: g.name };
  }
  return view;
}

function playerView(room, player) {
  const g = games.byId[room.gameId];
  const isNk = room.gameId === 'neonkaido';
  const view = {
    code: room.code,
    youId: player.id,
    name: player.name,
    avatar: player.avatar,
    players: publicPlayers(room),
    gameId: g ? g.id : isNk ? 'neonkaido' : null,
    game: isNk
      ? { id: 'neonkaido', name: 'NEON KAIDO', ...(room.state || { phase: 'lobby', maxPlayers: 2 }) }
      : null,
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

app.use(
  express.static(DIST, {
    setHeaders: (res, filePath) => {
      const norm = filePath.replace(/\\/g, '/');
      if (norm.includes('/models/drift/') || norm.includes('/textures/drift/')) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  })
);
// Serve NEON KAIDO (local cybercity/ copy) with long-term caching on hashed assets and media.
app.get('/neon-kaido/nk-sw.js', (req, res) => {
  if (!fs.existsSync(CYBERCITY_SW)) return res.status(404).end();
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Content-Type', 'application/javascript');
  return res.sendFile(CYBERCITY_SW);
});
if (fs.existsSync(CYBERCITY_ASSETS)) {
  const nkModels = express.static(path.join(CYBERCITY_ASSETS, 'models'), { maxAge: '30d' });
  const nkTextures = express.static(path.join(CYBERCITY_ASSETS, 'textures'), { maxAge: '30d' });
  app.use('/neon-kaido/models', nkModels);
  app.use('/neon-kaido/textures', nkTextures);
  app.use('/models', nkModels);
  app.use('/textures', nkTextures);
}
if (fs.existsSync(CYBERCITY_DIST)) {
  app.use(
    '/neon-kaido/assets',
    express.static(path.join(CYBERCITY_DIST, 'assets'), {
      maxAge: '1y',
      immutable: true,
    })
  );
  app.use(
    '/neon-kaido',
    express.static(CYBERCITY_DIST, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );
}
app.get('/healthz', (req, res) => res.json({ ok: true, rooms: rooms.size }));
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  const p = req.path;
  if (
    p === '/screen' ||
    p.startsWith('/screen/') ||
    p === '/play' ||
    p.startsWith('/play/') ||
    p === '/games' ||
    p.startsWith('/games/')
  ) {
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

    const token = payload && typeof payload.token === 'string' ? payload.token : null;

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
    const benchedIdx = token ? (room.bench || []).findIndex((p) => p.token === token) : -1;
    if (benchedIdx !== -1) {
      const benched = room.bench[benchedIdx];
      benched.socketId = socket.id;
      benched.connected = true;
      socket.data.role = 'player';
      socket.data.code = room.code;
      socket.data.playerId = benched.id;
      touch(room);
      if (!room.gameId) {
        room.bench.splice(benchedIdx, 1);
        if (!room.players.some((p) => p.id === benched.id)) room.players.push(benched);
        reply({ ok: true, token: benched.token, playerId: benched.id, code: room.code });
        pushRoom(room);
        return;
      }
      return reply({ ok: true, waiting: true, token: benched.token, playerId: benched.id, code: room.code });
    }

    // Ignore duplicate join calls from a socket already bound to a player in this room.
    if (socket.data.role === 'player' && socket.data.code === room.code && socket.data.playerId) {
      const existing =
        room.players.find((p) => p.id === socket.data.playerId) ||
        (room.bench || []).find((p) => p.id === socket.data.playerId);
      if (existing) {
        existing.socketId = socket.id;
        existing.connected = true;
        touch(room);
        const onBench = (room.bench || []).some((p) => p.id === existing.id);
        if (onBench && room.gameId) {
          return reply({ ok: true, waiting: true, token: existing.token, playerId: existing.id, code: room.code });
        }
        reply({ ok: true, token: existing.token, playerId: existing.id, code: room.code });
        pushRoom(room);
        return;
      }
    }

    // New player.
    if (room.gameId === 'neonkaido') {
      if (room.players.length >= 2) {
        return reply({ ok: false, error: 'NEON KAIDO 2P Co-op is full (2/2).' });
      }
    } else if (room.gameId) {
      return reply({ ok: false, error: 'A game is running. Wait for the next lobby.' });
    }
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
          // Validate against connected players before mutating room.players / room.bench.
          const roster = combinedRoster(room);
          const active = roster.filter((p) => p.connected);
          if (active.length < g.minPlayers) {
            return reply({ ok: false, error: `${g.name} needs at least ${g.minPlayers} players.` });
          }
          if (active.length > g.maxPlayers) {
            return reply({ ok: false, error: `${g.name} takes at most ${g.maxPlayers} players.` });
          }
          room.players = active;
          room.bench = roster.filter((p) => !p.connected);
          room.gameId = g.id;
          room.scores = {};
          for (const p of room.players) room.scores[p.id] = 0;
          room.state = g.create(room);
          pushRoom(room);
          return reply({ ok: true });
        }

        if (data.type === 'backToLobby') {
          mergeBench(room);
          room.gameId = null;
          room.state = null;
          room.scores = {};
          for (const p of room.players) room.scores[p.id] = 0;
          pushRoom(room);
          return reply({ ok: true });
        }

        if (data.type === 'startNeonKaido') {
          room.gameId = 'neonkaido';
          room.state = { phase: 'lobby', maxPlayers: 2 };
          pushRoom(room);
          return reply({ ok: true });
        }

        if (data.type === 'startDriftSolo') {
          const g = games.byId.drift;
          if (!g) return reply({ ok: false, error: 'Drift game unavailable.' });
          room.gameId = 'drift';
          room.scores = {};
          room.state = g.create(room, { soloMode: true, cityId: data.cityId || 'kolkata' });
          pushRoom(room);
          return reply({ ok: true });
        }

        if (data.type === 'game') {
          const g = games.byId[room.gameId];
          if (!g) return reply({ ok: false, error: 'No game is running.' });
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

  // High-frequency volatile inputs for Nightline Drift (never blocks or broadcasts full room state).
  socket.on('drift:input', (payload) => {
    const room = getRoom(socket.data.code);
    if (!room || room.gameId !== 'drift' || !room.state) return;
    const g = games.byId.drift;
    if (!g) return;
    if (socket.data.role === 'player' && room.players.some((p) => p.id === socket.data.playerId)) {
      g.setInput(room, socket.data.playerId, payload);
      touch(room);
    } else if (socket.data.role === 'screen' && room.state.soloMode) {
      g.setInput(room, 'host', payload);
      touch(room);
    }
  });

  // Lightweight volatile relay for NEON KAIDO 2P phone co-op (zero physics on server).
  socket.on('nk:input', (payload) => {
    const room = getRoom(socket.data.code);
    if (!room || room.gameId !== 'neonkaido' || socket.data.role !== 'player') return;
    const slot = room.players.findIndex((p) => p.id === socket.data.playerId);
    if (slot < 0 || slot > 1) return;
    touch(room);
    if (!room.screenId) return;
    const screen = io.sockets.sockets.get(room.screenId);
    if (!screen) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    screen.volatile.emit('nk:input', { ...data, slot });
  });

  socket.on('nk:state', (payload) => {
    const room = getRoom(socket.data.code);
    if (!room || room.gameId !== 'neonkaido' || socket.data.role !== 'screen') return;
    if (room.screenId !== socket.id) return;
    const data = payload && typeof payload === 'object' ? payload : {};
    touch(room);
    const playersArr = Array.isArray(data.players) ? data.players : [];
    for (let i = 0; i < 2; i++) {
      const p = room.players[i];
      if (!p || !p.socketId) continue;
      const s = io.sockets.sockets.get(p.socketId);
      if (!s) continue;
      s.volatile.emit('nk:state', {
        slot: i,
        phase: data.phase,
        gig: data.gig || null,
        zone: data.zone || null,
        partnerDist: data.partnerDist || 0,
        me: playersArr[i] || null,
      });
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

// ---------- high-rate drift physics loop (runs only for active drift rooms) ----------
setInterval(() => {
  const g = games.byId.drift;
  if (!g) return;
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.gameId !== 'drift' || !room.state) continue;
    try {
      const { emitSnapshot, pushState } = g.stepSimulation(room, now);
      if (emitSnapshot) {
        const snap = g.snapshot(room);
        if (room.screenId) {
          const screen = io.sockets.sockets.get(room.screenId);
          if (screen) screen.volatile.emit('drift:snapshot', snap);
        }
        for (const p of room.players) {
          if (!p.socketId) continue;
          const s = io.sockets.sockets.get(p.socketId);
          if (s) s.volatile.emit('drift:snapshot', snap);
        }
      }
      if (pushState) pushRoom(room);
    } catch (e) {
      console.error('drift tick error', e);
    }
  }
}, 1000 / 60);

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
