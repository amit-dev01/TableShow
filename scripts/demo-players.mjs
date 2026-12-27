// Joins fake players to a room so you can see avatars on the big screen while developing.
// Usage: node scripts/demo-players.mjs ROOMCODE 3 [http://127.0.0.1:3000]
import { io } from 'socket.io-client';

const code = String(process.argv[2] || '').toUpperCase();
const count = Number(process.argv[3] || 3);
const url = process.argv[4] || 'http://127.0.0.1:3000';
const NAMES = ['Mia', 'Leo', 'Zoe', 'Sam', 'Ava', 'Max', 'Ivy', 'Ben'];

if (!code) {
  console.error('Usage: node scripts/demo-players.mjs ROOMCODE [count] [url]');
  process.exit(1);
}

let ready = 0;
for (let i = 0; i < count; i++) {
  const s = io(url, { transports: ['websocket'] });
  const name = NAMES[i % NAMES.length];
  s.on('connect', () => {
    s.emit('player:join', { code, name, avatar: 4 + i }, (res) => {
      if (res && res.ok) {
        ready++;
        console.log(`joined ${name} to ${code}`);
        if (ready === count) console.log('All demo players are in. Press Ctrl+C to remove them.');
      } else {
        console.error(`${name} failed:`, res && res.error);
      }
    });
  });
  s.on('player:state', (st) => {
    if (res_safe(st)) return;
  });
}

function res_safe() {
  return false;
}
