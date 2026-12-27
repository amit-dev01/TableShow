// Demo room with 5 fake players that play the Impostor game by themselves.
// Run: node scripts/demo.mjs [http://127.0.0.1:3000]
// Open the printed URL on the big screen and press "Start Impostor".
import { io } from 'socket.io-client';

const url = process.argv[2] || 'http://127.0.0.1:3000';
const NAMES = ['Mia', 'Leo', 'Zoe', 'Sam', 'Ava'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const screen = io(url, { transports: ['websocket'] });
let code = '';
let latest = null;
const players = [];
const byId = {};
const done = new Set();
const lastHint = { key: '' };

screen.on('screen:state', (st) => {
  latest = st;
});
// Read the room from any player phone. This keeps working when the big screen joins.
function watch(p) {
  p.on('player:state', (st) => {
    latest = st;
    if (st.game && st.game.role) p.role = st.game.role;
  });
}

screen.on('connect', () => {
  screen.emit('screen:create', {}, async (res) => {
    if (!res || !res.ok) {
      console.error('Could not create a room.', res);
      process.exit(1);
    }
    code = res.code;
    console.log('DEMO ROOM', code);
    console.log('OPEN', url + '/screen/' + code);
    for (let i = 0; i < NAMES.length; i++) {
      const p = io(url, { transports: ['websocket'] });
      p.name = NAMES[i];
      players.push(p);
      watch(p);
      await new Promise((resolve) => {
        p.on('connect', () => {
          p.emit('player:join', { code, name: NAMES[i], avatar: i }, (r) => {
            if (r && r.ok) {
              p.playerId = r.playerId;
              byId[r.playerId] = p;
              console.log('joined', NAMES[i]);
            } else console.error('join failed', NAMES[i], r);
            resolve();
          });
        });
      });
    }
    console.log('DEMO READY. Press "Start Impostor" on the big screen.');
    autoplay();
  });
});

let lastLog = '';
let nextStartAt = 0;
async function autoplay() {
  for (;;) {
    await sleep(400);
    const st = latest;
    const g = st && st.game;
    if (!g || st.gameId !== 'impostor') {
      // In the lobby: start the Impostor game by itself.
      if (st && !st.game) {
        if (!nextStartAt) nextStartAt = Date.now() + 5000;
        if (Date.now() >= nextStartAt) {
          nextStartAt = Date.now() + 15000;
          console.log('auto start Impostor');
          screen.emit('action', { type: 'startGame', gameId: 'impostor' }, (r) => console.log('start', JSON.stringify(r)));
        }
      }
      continue;
    }
    nextStartAt = 0;
    const round = g.round;
    const lk = round + ':' + g.phase + ':' + (g.reveal ? 'r' : '') + ':' + g.hintIdx;
    if (lk !== lastLog) {
      lastLog = lk;
      console.log('game', lk);
    }

    if (g.phase === 'reveal' && !g.reveal) {
      const k = 'seen:' + round;
      if (!done.has(k)) {
        done.add(k);
        setTimeout(() => {
          for (const p of players) p.emit('action', { action: 'seen' }, () => {});
        }, 3500);
      }
    } else if (g.phase === 'hints') {
      const cur = g.order[g.hintIdx];
      const key = round + ':' + g.hintIdx;
      if (cur && byId[cur] && lastHint.key !== key) {
        lastHint.key = key;
        setTimeout(() => {
          const lines = ['it is a thing', 'you can find it', 'not a person', 'kind of common', 'think simple'];
          byId[cur].emit('action', { action: 'hint', text: lines[g.hintIdx % lines.length] }, () => {});
        }, 2200);
      }
    } else if (g.phase === 'discuss') {
      const k = 'vote:' + round;
      if (!done.has(k)) {
        done.add(k);
        setTimeout(() => {
          screen.emit('action', { type: 'game', action: 'startVote' }, () => {});
        }, 5000);
      }
    } else if (g.phase === 'vote') {
      const k = 'ballot:' + round;
      if (!done.has(k) && g.votedIn === 0) {
        done.add(k);
        setTimeout(() => {
          const crew = players.find((p) => p.role === 'crew');
          const other = players.find((p) => p.playerId !== (crew && crew.playerId));
          for (const p of players) {
            const target = p.playerId === (crew && crew.playerId) ? other.playerId : crew && crew.playerId;
            p.emit('action', { action: 'vote', target }, () => {});
          }
        }, 2500);
      }
    } else if (g.phase === 'reveal' && g.reveal) {
      const k = 'next:' + round;
      if (!done.has(k)) {
        done.add(k);
        setTimeout(() => {
          console.log('auto next round');
          screen.emit('action', { type: 'game', action: 'nextRound' }, (r) => console.log('next', JSON.stringify(r)));
        }, 8000);
      }
    }
  }
}
