// End-to-end smoke test against a running server (node server/index.js).
// It plays one full round of each game with 4 simulated phones.
import { io } from 'socket.io-client';

const URL = process.env.SMOKE_URL || 'http://127.0.0.1:3000';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function connect() {
  const s = io(URL, { transports: ['websocket'] });
  return new Promise((resolve, reject) => {
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(e));
  });
}

function emit(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

let failed = false;
function assert(cond, msg) {
  if (cond) {
    console.log('ok   -', msg);
  } else {
    failed = true;
    console.error('FAIL -', msg);
    throw new Error('Check failed: ' + msg);
  }
}

async function main() {
  const screen = await connect();
  let sState = null;
  screen.on('screen:state', (st) => {
    sState = st;
  });

  const created = await emit(screen, 'screen:create', {});
  assert(created.ok, 'screen creates a room');
  const code = created.code;
  await wait(200);
  assert(sState && sState.qr && sState.joinUrl.includes('/play/' + code), 'QR code and join link ready');

  const players = [];
  for (let i = 0; i < 4; i++) {
    const s = await connect();
    const view = { current: null };
    s.on('player:state', (x) => {
      view.current = x;
    });
    const res = await emit(s, 'player:join', { code, name: 'P' + i, avatar: i });
    assert(res.ok, `player ${i} joins`);
    players.push({ s, view, id: res.playerId, token: res.token });
  }
  await wait(250);
  assert(sState.players.length === 4, 'screen lists 4 players');

  // ---------- IMPOSTOR ----------
  let res = await emit(screen, 'action', { type: 'startGame', gameId: 'impostor' });
  assert(res.ok, 'start Impostor');
  await wait(200);
  assert(sState.game.phase === 'reveal', 'impostor reveal phase');
  for (const p of players) {
    res = await emit(p.s, 'action', { action: 'seen' });
    assert(res.ok, 'player looks at role');
  }
  await wait(500);
  assert(sState.game.phase === 'hints', 'all seen -> hints phase');

  const order = sState.game.order;
  for (let i = 0; i < 4; i++) {
    const pid = order[i];
    const p = players.find((x) => x.id === pid);
    res = await emit(p.s, 'action', { action: 'hint', text: 'hint ' + i });
    assert(res.ok, 'hint ' + i + ' accepted');
    await wait(120);
  }
  assert(sState.game.phase === 'discuss', 'hints done -> discuss phase');

  res = await emit(screen, 'action', { type: 'game', action: 'startVote' });
  assert(res.ok, 'screen starts vote');
  await wait(150);
  assert(sState.game.phase === 'vote', 'vote phase');

  const imp = players.find((p) => p.view.current.game.role === 'impostor');
  assert(!!imp, 'impostor has the impostor role on their phone');
  for (const p of players) {
    const target = p.id === imp.id ? players.find((x) => x.id !== imp.id).id : imp.id;
    res = await emit(p.s, 'action', { action: 'vote', target });
    assert(res.ok, 'vote accepted');
    await wait(80);
  }
  await wait(300);
  assert(sState.game.phase === 'guess', 'impostor caught -> guess phase');
  assert(Array.isArray(sState.game.guessOptions) && sState.game.guessOptions.length === 6, '6 guess options');

  const crew = players.find((p) => p.id !== imp.id);
  const realWord = crew.view.current.game.word;
  const wrong = sState.game.guessOptions.find((w) => w !== realWord);
  res = await emit(imp.s, 'action', { action: 'guess', word: wrong });
  assert(res.ok, 'impostor guesses wrong');
  await wait(250);
  assert(sState.game.phase === 'reveal' && sState.game.reveal.result.winner === 'crew', 'crew wins');
  assert(sState.players.find((p) => p.id === imp.id).score === 0, 'impostor got no points');

  res = await emit(screen, 'action', { type: 'game', action: 'nextRound' });
  assert(res.ok, 'next round starts');
  await wait(150);
  assert(sState.game.phase === 'reveal' && !sState.game.reveal, 'round 2 is in reveal');

  // ---------- ONE-WORD CLUE ----------
  res = await emit(screen, 'action', { type: 'backToLobby' });
  assert(res.ok, 'back to lobby');
  await wait(150);
  res = await emit(screen, 'action', { type: 'startGame', gameId: 'clue' });
  assert(res.ok, 'start One-Word Clue');
  await wait(200);
  assert(sState.game.phase === 'clue' && sState.game.team === 'red', 'clue turn 1 is Team Red');

  const giver = players.find((p) => p.view.current.game.isGiver);
  assert(!!giver, 'a red clue giver exists');
  res = await emit(giver.s, 'action', { action: 'clue', clue: 'test' });
  assert(res.ok, 'giver sends clue');
  await wait(200);
  assert(sState.game.phase === 'guess' && sState.game.options.length === 4, 'guess phase with 4 options');

  const guesser = players.find((p) => p.view.current.game.canGuess);
  assert(!!guesser, 'a red guesser can guess');
  res = await emit(guesser.s, 'action', { action: 'guess', word: guesser.view.current.game.options[0] });
  assert(res.ok, 'guesser picks a word');
  await wait(200);
  assert(sState.game.phase === 'turnResult', 'turn result shown');

  for (let t = 0; t < 7 && sState.game.phase !== 'over'; t++) {
    res = await emit(screen, 'action', { type: 'game', action: 'nextTurn' });
    assert(res.ok, 'next turn');
    await wait(200);
    if (sState.game.phase === 'clue') {
      const gv = players.find((p) => p.view.current.game && p.view.current.game.isGiver);
      assert(!!gv, 'giver exists for turn ' + (t + 2));
      res = await emit(gv.s, 'action', { action: 'clue', clue: 'word' });
      assert(res.ok, 'giver clue accepted');
      await wait(200);
      const gs = players.find((p) => p.view.current.game && p.view.current.game.canGuess);
      assert(!!gs, 'guesser exists for turn ' + (t + 2));
      res = await emit(gs.s, 'action', { action: 'guess', word: gs.view.current.game.options[1] });
      assert(res.ok, 'guess accepted');
      await wait(200);
    }
  }
  assert(sState.game.phase === 'over', 'clue game reaches over');

  // ---------- ESCAPE TABLE ----------
  res = await emit(screen, 'action', { type: 'backToLobby' });
  assert(res.ok, 'back to lobby again');
  await wait(150);
  res = await emit(screen, 'action', { type: 'startGame', gameId: 'escape' });
  assert(res.ok, 'start Escape Table');
  await wait(200);
  assert(sState.game.phase === 'briefing', 'escape briefing phase');
  res = await emit(screen, 'action', { type: 'game', action: 'begin' });
  assert(res.ok, 'open the room');
  await wait(200);
  assert(sState.game.phase === 'playing', 'escape playing');
  assert(players.every((p) => p.view.current.game.myPieces.length >= 1), 'every player has private clues');

  res = await emit(players[0].s, 'action', { action: 'solve', answer: '8465' });
  assert(res.ok && res.message === 'Unlocked!', 'number lock opens');
  await wait(200);
  assert(sState.game.activeIndex === 1, 'moved to the letter lock');

  res = await emit(players[1].s, 'action', { action: 'solve', answer: 'tiger' });
  assert(res.ok && res.message === 'Unlocked!', 'letter lock opens (any case)');
  await wait(200);
  assert(sState.game.activeIndex === 2, 'moved to the star lock');

  // Piece order: 0 Mars -> 4th, 1 Venus -> 2nd, 2 Mercury -> 1st, 3 Earth -> 3rd
  const pos = { 0: 4, 1: 2, 2: 1, 3: 3 };
  for (let i = 0; i < 4; i++) {
    const r = await emit(players[i].s, 'action', { action: 'pick', piece: i, value: pos[i] });
    assert(r.ok && !/Not right/.test(r.message || ''), `planet pick ${i} accepted (${r.message || 'ok'})`);
    await wait(120);
  }
  await wait(300);
  assert(sState.game.phase === 'won', 'escape room won');

  console.log('\nALL SMOKE CHECKS PASSED');
  screen.close();
  for (const p of players) p.s.close();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('SMOKE TEST ERROR:', e.message);
  process.exit(1);
});
