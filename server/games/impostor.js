import WORDS from '../words.js';

const DISCUSS_MS = 90000;

const rand = (arr) => arr[Math.floor(Math.random() * arr.length)];

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const cleanText = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
const connectedIds = (room) => room.players.filter((p) => p.connected).map((p) => p.id);
const isConnected = (room, id) => {
  const p = room.players.find((x) => x.id === id);
  return !!(p && p.connected);
};

function makeOptions(word) {
  const opts = [word];
  const used = new Set([word.toLowerCase()]);
  while (opts.length < 6) {
    const w = rand(WORDS).word;
    const key = w.toLowerCase();
    if (!used.has(key)) {
      used.add(key);
      opts.push(w);
    }
  }
  return shuffle(opts);
}

function makeRound(room, round, lastWord) {
  let entry;
  do {
    entry = rand(WORDS);
  } while (entry.word === lastWord);
  const word = entry.word;
  const ids = room.players.map((p) => p.id);
  return {
    phase: 'reveal',
    round,
    word,
    hint: entry.hint,
    impostorId: rand(ids),
    order: shuffle(ids),
    hintIdx: 0,
    hints: [],
    seen: [],
    endsAt: null,
    votes: {},
    tally: null,
    guess: null,
    result: null,
    earned: {},
    lastWord: word,
  };
}

function advanceHints(room) {
  const st = room.state;
  if (st.phase !== 'hints') return false;
  let changed = false;
  while (st.hintIdx < st.order.length && !isConnected(room, st.order[st.hintIdx])) {
    st.hintIdx++;
    changed = true;
  }
  if (st.hintIdx >= st.order.length) {
    st.phase = 'discuss';
    st.endsAt = Date.now() + DISCUSS_MS;
    changed = true;
  }
  return changed;
}

function award(room, st, winner) {
  const earned = {};
  if (winner === 'impostor') {
    room.scores[st.impostorId] = (room.scores[st.impostorId] || 0) + 6;
    earned[st.impostorId] = 6;
  } else {
    for (const p of room.players) {
      if (p.id === st.impostorId) continue;
      room.scores[p.id] = (room.scores[p.id] || 0) + 2;
      earned[p.id] = 2;
    }
  }
  st.earned = earned;
}

function finishReveal(room, result) {
  const st = room.state;
  st.phase = 'reveal';
  st.result = result;
  st.endsAt = null;
  if (result.winner === 'crew' || result.winner === 'impostor') award(room, st, result.winner);
}

function maybeFinishVote(room) {
  const st = room.state;
  if (st.phase !== 'vote') return false;
  const conn = connectedIds(room);
  if (conn.length === 0) return false;
  if (!conn.every((id) => st.votes[id])) return false;
  const counts = {};
  for (const id of conn) {
    const t = st.votes[id];
    if (t) counts[t] = (counts[t] || 0) + 1;
  }
  st.tally = counts;
  const values = Object.values(counts);
  if (!values.length) {
    finishReveal(room, { outId: null, wasImpostor: false, winner: 'impostor', reason: 'tie' });
    return true;
  }
  const max = Math.max(...values);
  const top = Object.keys(counts).filter((k) => counts[k] === max);
  if (top.length !== 1) {
    finishReveal(room, { outId: null, wasImpostor: false, winner: 'impostor', reason: 'tie' });
    return true;
  }
  const outId = top[0];
  if (outId !== st.impostorId) {
    finishReveal(room, { outId, wasImpostor: false, winner: 'impostor', reason: 'wrong-vote' });
    return true;
  }
  st.phase = 'guess';
  st.guess = { options: makeOptions(st.word), chosen: null };
  return true;
}

const game = {
  id: 'impostor',
  name: 'Impostor',
  tagline: 'One player has no word. Blend in. Find them.',
  howTo: [
    'Everyone sees a secret word, except one player.',
    'Each player gives one short hint about the word.',
    'Talk. Then vote for the player who looks fake.',
    'If the impostor is caught, they get one guess to steal the win.',
  ],
  minPlayers: 3,
  maxPlayers: 12,

  create(room) {
    return makeRound(room, 1, null);
  },

  onPlayerAction(room, pid, action, data) {
    const st = room.state;
    if (!st) return { ok: false, error: 'No game is running.' };

    if (action === 'seen') {
      if (st.phase !== 'reveal' || st.result) return { ok: false, error: 'Not now.' };
      if (!st.seen.includes(pid)) st.seen.push(pid);
      return { ok: true };
    }

    if (action === 'hint') {
      if (st.phase !== 'hints') return { ok: false, error: 'Not now.' };
      if (st.order[st.hintIdx] !== pid) return { ok: false, error: 'Wait for your turn.' };
      const text = cleanText(data && data.text);
      if (!text) return { ok: false, error: 'Type a hint first.' };
      if (text.length > 40) return { ok: false, error: 'Keep the hint under 40 characters.' };
      st.hints.push({ pid, text });
      st.hintIdx++;
      advanceHints(room);
      return { ok: true };
    }

    if (action === 'vote') {
      if (st.phase !== 'vote') return { ok: false, error: 'Not now.' };
      if (st.votes[pid]) return { ok: false, error: 'Your vote is locked.' };
      const target = data && data.target;
      if (!target || target === pid || !room.players.some((p) => p.id === target)) {
        return { ok: false, error: 'Pick another player.' };
      }
      st.votes[pid] = target;
      maybeFinishVote(room);
      return { ok: true };
    }

    if (action === 'guess') {
      if (st.phase !== 'guess') return { ok: false, error: 'Not now.' };
      if (pid !== st.impostorId) return { ok: false, error: 'Only the impostor can guess.' };
      if (st.guess.chosen) return { ok: false, error: 'You already guessed.' };
      const word = data && data.word;
      if (!st.guess.options.includes(word)) return { ok: false, error: 'Pick one of the words.' };
      st.guess.chosen = word;
      const correct = word === st.word;
      finishReveal(room, {
        outId: st.impostorId,
        wasImpostor: true,
        guess: word,
        guessCorrect: correct,
        winner: correct ? 'impostor' : 'crew',
        reason: correct ? 'steal' : 'caught',
      });
      return { ok: true };
    }

    return { ok: false, error: 'Unknown action.' };
  },

  onScreenAction(room, action) {
    const st = room.state;
    if (!st) return { ok: false, error: 'No game is running.' };

    if (action === 'startVote') {
      if (st.phase !== 'hints' && st.phase !== 'discuss') return { ok: false, error: 'Not now.' };
      st.hintIdx = st.order.length;
      st.phase = 'vote';
      st.endsAt = null;
      return { ok: true };
    }

    if (action === 'nextRound') {
      if (st.phase !== 'reveal' || !st.result) return { ok: false, error: 'Not now.' };
      room.state = makeRound(room, st.round + 1, st.lastWord);
      return { ok: true };
    }

    return { ok: false, error: 'Unknown action.' };
  },

  onTick(room) {
    const st = room.state;
    if (!st) return false;
    const now = Date.now();

    if (st.phase === 'reveal' && !st.result) {
      const conn = connectedIds(room);
      if (conn.length > 0 && conn.every((id) => st.seen.includes(id))) {
        st.phase = 'hints';
        advanceHints(room);
        return true;
      }
      return false;
    }

    if (st.phase === 'hints') return advanceHints(room);

    if (st.phase === 'discuss' && st.endsAt && now >= st.endsAt) {
      st.phase = 'vote';
      st.endsAt = null;
      return true;
    }

    if (st.phase === 'vote') return maybeFinishVote(room);

    if (st.phase === 'guess' && !isConnected(room, st.impostorId)) {
      finishReveal(room, {
        outId: st.impostorId,
        wasImpostor: true,
        guess: null,
        guessCorrect: false,
        winner: 'crew',
        reason: 'impostor-left',
      });
      return true;
    }

    return false;
  },

  screenView(room) {
    const st = room.state;
    const conn = connectedIds(room);
    const v = {
      phase: st.phase,
      round: st.round,
      remainingMs: st.endsAt ? Math.max(0, st.endsAt - Date.now()) : null,
      hints: st.hints,
      order: st.order,
      hintIdx: st.hintIdx,
      seenCount: conn.filter((id) => st.seen.includes(id)).length,
      votedIn: conn.filter((id) => st.votes[id]).length,
      votedIds: st.phase === 'vote' || st.phase === 'guess' ? conn.filter((id) => st.votes[id]) : null,
      totalPlayers: conn.length,
      tally: st.tally,
      impostorId: st.phase === 'guess' ? st.impostorId : null,
      guessOptions: st.phase === 'guess' ? st.guess.options : null,
      reveal: null,
    };
    if (st.phase === 'reveal' && st.result) {
      v.reveal = {
        word: st.word,
        impostorId: st.impostorId,
        result: st.result,
        guess: st.guess,
        votes: st.votes,
        tally: st.tally,
        hints: st.hints,
        earned: st.earned,
      };
    }
    return v;
  },

  playerView(room, pid) {
    const st = room.state;
    const conn = connectedIds(room);
    const showRole = st.phase !== 'reveal' || !!st.result || st.seen.includes(pid);
    const v = {
      phase: st.phase,
      round: st.round,
      remainingMs: st.endsAt ? Math.max(0, st.endsAt - Date.now()) : null,
      hints: st.hints,
      order: st.order,
      hintIdx: st.hintIdx,
    };
    if (showRole) {
      v.role = pid === st.impostorId ? 'impostor' : 'crew';
      v.word = pid === st.impostorId ? null : st.word;
      v.hint = pid === st.impostorId ? st.hint : null;
    }
    if (st.phase === 'reveal' && !st.result) {
      v.seen = st.seen.includes(pid);
    }
    if (st.phase === 'hints') {
      v.isMyTurn = st.order[st.hintIdx] === pid;
      v.myHint = (st.hints.find((h) => h.pid === pid) || {}).text || null;
    }
    if (st.phase === 'vote') {
      v.myVote = st.votes[pid] || null;
      v.votedIn = conn.filter((id) => st.votes[id]).length;
      v.totalPlayers = conn.length;
    }
    if (st.phase === 'guess') {
      v.isImpostor = pid === st.impostorId;
      if (v.isImpostor) v.options = st.guess.options;
    }
    if (st.phase === 'reveal' && st.result) {
      v.reveal = {
        word: st.word,
        impostorId: st.impostorId,
        result: st.result,
        guess: st.guess,
        votes: st.votes,
        tally: st.tally,
        earned: st.earned,
      };
    }
    return v;
  },
};

export default game;
