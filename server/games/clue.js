import WORDS from '../words.js';
import { textContainsSecretWord } from '../wordGenerator.js';

const GUESS_MS = 45000;
const TOTAL_TURNS = 6;

const rand = (arr) => arr[Math.floor(Math.random() * arr.length)];

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const isConnected = (room, id) => {
  const p = room.players.find((x) => x.id === id);
  return !!(p && p.connected);
};

function teamMembers(room, team) {
  return room.players
    .filter((p, i) => (i % 2 === 0 ? 'red' : 'blue') === team)
    .map((p) => p.id);
}

function teamOf(room, pid) {
  const i = room.players.findIndex((p) => p.id === pid);
  return i < 0 ? null : i % 2 === 0 ? 'red' : 'blue';
}

function makeOptions(word) {
  const opts = [word];
  const used = new Set([word.toLowerCase()]);
  while (opts.length < 4) {
    const w = rand(WORDS).word;
    const key = w.toLowerCase();
    if (!used.has(key)) {
      used.add(key);
      opts.push(w);
    }
  }
  return shuffle(opts);
}

function startTurn(room, st) {
  st.phase = 'clue';
  st.clue = null;
  st.options = null;
  st.guess = null;
  st.endsAt = null;
  st.lastResult = null;
  st.graceUntil = null;
  const used = new Set(st.usedWords || []);
  const pool = WORDS.filter((w) => !used.has(w.word) && w.word !== st.lastWord);
  const src = pool.length ? pool : WORDS.filter((w) => w.word !== st.lastWord);
  const word = rand(src.length ? src : WORDS).word;
  st.word = word;
  st.lastWord = word;
  if (!Array.isArray(st.usedWords)) st.usedWords = [];
  st.usedWords.push(word);
  const members = teamMembers(room, st.team);
  const start = st.givers[st.team] % members.length;
  let giver = members[start];
  let chosen = start;
  for (let k = 0; k < members.length; k++) {
    const idx = (start + k) % members.length;
    if (isConnected(room, members[idx])) {
      giver = members[idx];
      chosen = idx;
      break;
    }
  }
  st.giverId = giver;
  st.givers[st.team] = (chosen + 1) % members.length;
}

function finishTurn(room, correct, extra) {
  const st = room.state;
  st.phase = 'turnResult';
  st.endsAt = null;
  st.graceUntil = null;
  if (correct) st.scores[st.team] = (st.scores[st.team] || 0) + 1;
  st.lastResult = {
    correct,
    reason: (extra && extra.reason) || (correct ? 'correct' : 'wrong'),
    giverId: st.giverId,
    word: st.word,
    clue: st.clue,
    guess: (extra && extra.guess) || null,
    guesserId: (extra && extra.guesserId) || null,
  };
}

const game = {
  id: 'clue',
  name: 'One-Word Clue',
  tagline: '2 vs 2 teams. One clue. One guess.',
  howTo: [
    'Players are split into Team Red and Team Blue.',
    'The clue giver sees a secret word and types ONE clue word.',
    'Teammates pick the secret word from 4 choices on their phone.',
    'Correct gives +1 point. There are 6 turns. Highest score wins.',
  ],
  minPlayers: 4,
  maxPlayers: 8,

  create(room) {
    const st = {
      phase: 'clue',
      turn: 1,
      totalTurns: TOTAL_TURNS,
      team: 'red',
      clue: null,
      word: null,
      options: null,
      guess: null,
      giverId: null,
      givers: { red: 0, blue: 0 },
      scores: { red: 0, blue: 0 },
      endsAt: null,
      graceUntil: null,
      lastResult: null,
      winner: null,
      lastWord: null,
      usedWords: [],
    };
    startTurn(room, st);
    return st;
  },

  onPlayerAction(room, pid, action, data) {
    const st = room.state;
    if (!st) return { ok: false, error: 'No game is running.' };

    if (action === 'clue') {
      if (st.phase !== 'clue') return { ok: false, error: 'Not now.' };
      if (pid !== st.giverId) return { ok: false, error: 'Only the clue giver can send a clue.' };
      const text = String((data && data.clue) || '').trim();
      if (!/^[A-Za-z]+$/.test(text)) return { ok: false, error: 'Use one word only. Letters only.' };
      if (text.length > 20) return { ok: false, error: 'Keep the clue short.' };
      if (textContainsSecretWord(text, st.word)) {
        return { ok: false, error: 'You cannot use the secret word itself.' };
      }
      st.clue = text;
      st.options = makeOptions(st.word);
      st.phase = 'guess';
      st.endsAt = Date.now() + GUESS_MS;
      return { ok: true };
    }

    if (action === 'guess') {
      if (st.phase !== 'guess') return { ok: false, error: 'Not now.' };
      if (teamOf(room, pid) !== st.team) return { ok: false, error: 'It is not your team turn.' };
      if (pid === st.giverId) return { ok: false, error: 'The clue giver cannot guess.' };
      if (st.guess) return { ok: false, error: 'Your team already guessed.' };
      const word = data && data.word;
      if (!st.options.includes(word)) return { ok: false, error: 'Pick one of the four words.' };
      st.guess = { pid, word };
      finishTurn(room, word === st.word, { guess: word, guesserId: pid });
      return { ok: true };
    }

    return { ok: false, error: 'Unknown action.' };
  },

  onScreenAction(room, action) {
    const st = room.state;
    if (!st) return { ok: false, error: 'No game is running.' };

    if (action === 'nextTurn') {
      if (st.phase !== 'turnResult') return { ok: false, error: 'Not now.' };
      st.turn++;
      if (st.turn > st.totalTurns) {
        st.phase = 'over';
        const r = st.scores.red;
        const b = st.scores.blue;
        st.winner = r === b ? 'draw' : r > b ? 'red' : 'blue';
        return { ok: true };
      }
      st.team = st.team === 'red' ? 'blue' : 'red';
      startTurn(room, st);
      return { ok: true };
    }

    if (action === 'skipTurn') {
      if (st.phase !== 'clue' && st.phase !== 'guess') return { ok: false, error: 'Not now.' };
      finishTurn(room, false, { reason: 'skipped' });
      return { ok: true };
    }

    return { ok: false, error: 'Unknown action.' };
  },

  onTick(room) {
    const st = room.state;
    if (!st) return false;
    const now = Date.now();

    if (st.phase === 'guess' && st.endsAt && now >= st.endsAt) {
      finishTurn(room, false, { reason: 'time' });
      return true;
    }

    if (st.phase === 'clue' && !isConnected(room, st.giverId)) {
      if (!st.graceUntil) {
        st.graceUntil = now + 20000;
        return false;
      }
      if (now >= st.graceUntil) {
        finishTurn(room, false, { reason: 'missed' });
        return true;
      }
    } else if (st.phase === 'clue' && st.graceUntil) {
      st.graceUntil = null;
    }

    return false;
  },

  screenView(room) {
    const st = room.state;
    return {
      phase: st.phase,
      turn: st.turn,
      totalTurns: st.totalTurns,
      team: st.team,
      giverId: st.giverId,
      clue: st.clue,
      options: st.phase === 'guess' ? st.options : null,
      remainingMs: st.endsAt ? Math.max(0, st.endsAt - Date.now()) : null,
      scores: st.scores,
      lastResult: st.lastResult,
      winner: st.winner,
      redIds: teamMembers(room, 'red'),
      blueIds: teamMembers(room, 'blue'),
    };
  },

  playerView(room, pid) {
    const st = room.state;
    const myTeam = teamOf(room, pid);
    const v = {
      phase: st.phase,
      turn: st.turn,
      totalTurns: st.totalTurns,
      team: st.team,
      myTeam,
      giverId: st.giverId,
      isGiver: pid === st.giverId,
      clue: st.clue,
      remainingMs: st.endsAt ? Math.max(0, st.endsAt - Date.now()) : null,
      scores: st.scores,
      lastResult: st.lastResult,
      winner: st.winner,
    };
    if (st.phase === 'clue' && pid === st.giverId) v.word = st.word;
    if (st.phase === 'guess') {
      const mine = myTeam === st.team && pid !== st.giverId;
      v.options = mine ? st.options : null;
      v.canGuess = mine && !st.guess;
      v.myGuess = st.guess && st.guess.pid === pid ? st.guess.word : null;
    }
    return v;
  },
};

export default game;
