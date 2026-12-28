import WORDS from '../words.js';
import { createDeck, drawCard, escapeRegExp, prefetch } from '../wordGenerator.js';

const DISCUSS_MS = 90000;
const GUESS_MS = 45000;
const HINT_GRACE_MS = 15000;
const VOTE_GRACE_MS = 15000;
const IMPOSTOR_LEAVE_MS = 30000;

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

function getDeck(room) {
  if (!room.impostorDeck) room.impostorDeck = createDeck(WORDS);
  return room.impostorDeck;
}

function makeOptions(st) {
  const opts = [st.word];
  const used = new Set([st.word.toLowerCase()]);
  for (const d of st.distractors || []) {
    const k = String(d).toLowerCase();
    if (!used.has(k)) {
      used.add(k);
      opts.push(d);
    }
    if (opts.length >= 6) break;
  }
  if (opts.length < 6) {
    const sameCat = WORDS.filter((w) => w.category === st.category);
    const pool = sameCat.length >= 6 ? sameCat : WORDS;
    let tries = 0;
    while (opts.length < 6 && tries < 200) {
      tries++;
      const w = rand(pool).word;
      const key = w.toLowerCase();
      if (!used.has(key)) {
        used.add(key);
        opts.push(w);
      }
    }
  }
  return shuffle(opts);
}

function hintContainsSecret(text, word) {
  const tl = cleanText(text).toLowerCase();
  const wl = cleanText(word).toLowerCase();
  if (!wl) return false;
  if (wl.length >= 3 && tl.includes(wl)) return true;
  if (wl.length < 3 && new RegExp(`\\b${escapeRegExp(wl)}\\b`, 'i').test(tl)) return true;
  const tokens = wl.split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
  for (const t of tokens) {
    if (new RegExp(`\\b${escapeRegExp(t)}\\b`, 'i').test(tl)) return true;
  }
  return false;
}

function makeRound(room, round, lastWord, prevImpostorId = null) {
  const deck = getDeck(room);
  const card = drawCard(deck, lastWord);
  prefetch(deck);

  const conn = connectedIds(room);
  const pool = conn.length >= 3 ? conn : room.players.map((p) => p.id);
  const impCandidates =
    prevImpostorId && pool.length > 1 ? pool.filter((id) => id !== prevImpostorId) : pool;
  const impostorId = rand(impCandidates);

  return {
    phase: 'reveal',
    round,
    word: card.word,
    category: card.category,
    hint: card.hint,
    distractors: card.distractors,
    source: card.source,
    impostorId,
    order: shuffle(pool),
    hintIdx: 0,
    hints: [],
    seen: [],
    votersEver: [],
    endsAt: null,
    votes: {},
    tally: null,
    revote: false,
    candidates: null,
    voteSerial: 0,
    guess: null,
    result: null,
    earned: {},
    lastWord: card.word,
    hintGraceUntil: null,
    voteGraceUntil: null,
    impostorLeftAt: null,
  };
}

function advanceHints(room, now = Date.now()) {
  const st = room.state;
  if (st.phase !== 'hints') return false;
  let changed = false;
  while (st.hintIdx < st.order.length) {
    const cur = st.order[st.hintIdx];
    if (isConnected(room, cur)) {
      st.hintGraceUntil = null;
      break;
    }
    if (!st.hintGraceUntil) {
      st.hintGraceUntil = now + HINT_GRACE_MS;
      return changed;
    }
    if (now < st.hintGraceUntil) {
      return changed;
    }
    st.hintIdx++;
    st.hintGraceUntil = null;
    changed = true;
  }
  if (st.hintIdx >= st.order.length) {
    st.phase = 'discuss';
    st.endsAt = now + DISCUSS_MS;
    st.hintGraceUntil = null;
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
    const everVoted = new Set(st.votersEver || []);
    for (const p of room.players) {
      if (p.id === st.impostorId) continue;
      const participated =
        st.seen.includes(p.id) ||
        st.hints.some((h) => h.pid === p.id) ||
        Boolean(st.votes[p.id]) ||
        everVoted.has(p.id);
      if (!participated) continue;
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
  st.hintGraceUntil = null;
  st.voteGraceUntil = null;
  st.impostorLeftAt = null;
  if (result.winner === 'crew' || result.winner === 'impostor') award(room, st, result.winner);
}

function activeVoteIds(room, st) {
  const ids = new Set(room.players.map((p) => p.id));
  return Object.keys(st.votes).filter((id) => ids.has(id));
}

function resolveVote(room, now = Date.now()) {
  const st = room.state;
  if (st.phase !== 'vote') return false;
  st.voteGraceUntil = null;

  const playerIds = new Set(room.players.map((p) => p.id));
  const counts = {};
  for (const [voter, target] of Object.entries(st.votes)) {
    if (!playerIds.has(voter) || !target || !playerIds.has(target)) continue;
    counts[target] = (counts[target] || 0) + 1;
  }
  st.tally = counts;

  const values = Object.values(counts);
  if (!values.length) {
    finishReveal(room, { outId: null, wasImpostor: false, winner: 'impostor', reason: 'no-votes' });
    return true;
  }

  const max = Math.max(...values);
  const top = Object.keys(counts).filter((k) => counts[k] === max);
  if (top.length > 1) {
    if (!st.revote) {
      st.revote = true;
      st.candidates = top;
      st.votes = {};
      st.tally = null;
      st.voteGraceUntil = null;
      st.voteSerial = (st.voteSerial || 0) + 1;
      return true;
    }
    finishReveal(room, { outId: null, wasImpostor: false, winner: 'impostor', reason: 'tie' });
    return true;
  }

  const outId = top[0];
  if (outId !== st.impostorId) {
    finishReveal(room, { outId, wasImpostor: false, winner: 'impostor', reason: 'wrong-vote' });
    return true;
  }

  st.phase = 'guess';
  st.endsAt = now + GUESS_MS;
  st.guess = { options: makeOptions(st), chosen: null };
  return true;
}

function maybeFinishVote(room, now = Date.now()) {
  const st = room.state;
  if (st.phase !== 'vote') return false;
  const conn = connectedIds(room);
  if (conn.length === 0) return false;

  const missing = room.players.map((p) => p.id).filter((id) => !st.votes[id]);
  if (missing.length === 0) {
    st.voteGraceUntil = null;
    return resolveVote(room, now);
  }
  if (missing.some((id) => isConnected(room, id))) {
    st.voteGraceUntil = null;
    return false;
  }
  // All missing voters are currently disconnected — give a brief grace window.
  if (!st.voteGraceUntil) {
    st.voteGraceUntil = now + VOTE_GRACE_MS;
    return false;
  }
  if (now < st.voteGraceUntil) return false;
  return resolveVote(room, now);
}

const game = {
  id: 'impostor',
  name: 'Impostor',
  tagline: 'One player has no word. Blend in. Find them.',
  howTo: [
    'Everyone sees a secret word, except one player who gets only a category and subtle hint.',
    'Each player gives one short hint without saying the secret word.',
    'Talk, then vote. A first tie triggers a revote between tied players.',
    'If the impostor is caught, they get one guess from 6 same-category words to steal the win.',
  ],
  minPlayers: 3,
  maxPlayers: 12,

  create(room) {
    return makeRound(room, 1, null, null);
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
      if (!text || !/[A-Za-z0-9]/.test(text)) return { ok: false, error: 'Type a real hint first.' };
      if (text.length > 40) return { ok: false, error: 'Keep the hint under 40 characters.' };
      if (hintContainsSecret(text, st.word)) {
        return { ok: false, error: 'You cannot say the secret word in your hint.' };
      }
      st.hints.push({ pid, text });
      st.hintIdx++;
      st.hintGraceUntil = null;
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
      if (st.revote && Array.isArray(st.candidates) && !st.candidates.includes(target)) {
        return { ok: false, error: 'Vote for one of the tied players.' };
      }
      st.votes[pid] = target;
      if (!st.votersEver.includes(pid)) st.votersEver.push(pid);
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

    if (action === 'skipReveal') {
      if (st.phase !== 'reveal' || st.result) return { ok: false, error: 'Not now.' };
      st.phase = 'hints';
      advanceHints(room);
      return { ok: true };
    }

    if (action === 'startVote') {
      if (st.phase !== 'hints' && st.phase !== 'discuss') return { ok: false, error: 'Not now.' };
      st.hintIdx = st.order.length;
      st.hintGraceUntil = null;
      st.phase = 'vote';
      st.endsAt = null;
      st.revote = false;
      st.candidates = null;
      st.votes = {};
      st.tally = null;
      st.voteGraceUntil = null;
      st.voteSerial = (st.voteSerial || 0) + 1;
      return { ok: true };
    }

    if (action === 'endVote') {
      if (st.phase !== 'vote') return { ok: false, error: 'Not now.' };
      resolveVote(room);
      return { ok: true };
    }

    if (action === 'skipGuess') {
      if (st.phase !== 'guess') return { ok: false, error: 'Not now.' };
      finishReveal(room, {
        outId: st.impostorId,
        wasImpostor: true,
        guess: null,
        guessCorrect: false,
        winner: 'crew',
        reason: 'caught',
      });
      return { ok: true };
    }

    if (action === 'nextRound') {
      if (st.phase !== 'reveal' || !st.result) return { ok: false, error: 'Not now.' };
      if (connectedIds(room).length < game.minPlayers) {
        return { ok: false, error: `Impostor needs at least ${game.minPlayers} connected players for the next round.` };
      }
      room.state = makeRound(room, st.round + 1, st.lastWord, st.impostorId);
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
        advanceHints(room, now);
        return true;
      }
      return false;
    }

    if (st.phase === 'hints' || st.phase === 'discuss' || st.phase === 'vote' || st.phase === 'guess') {
      if (!isConnected(room, st.impostorId)) {
        if (!st.impostorLeftAt) st.impostorLeftAt = now;
        else if (now - st.impostorLeftAt >= IMPOSTOR_LEAVE_MS) {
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
      } else if (st.impostorLeftAt) {
        st.impostorLeftAt = null;
      }
    }

    if (st.phase === 'hints') return advanceHints(room, now);

    if (st.phase === 'discuss' && st.endsAt && now >= st.endsAt) {
      st.phase = 'vote';
      st.endsAt = null;
      st.revote = false;
      st.candidates = null;
      st.votes = {};
      st.tally = null;
      st.voteGraceUntil = null;
      st.voteSerial = (st.voteSerial || 0) + 1;
      return true;
    }

    if (st.phase === 'vote') return maybeFinishVote(room, now);

    if (st.phase === 'guess' && st.endsAt && now >= st.endsAt) {
      finishReveal(room, {
        outId: st.impostorId,
        wasImpostor: true,
        guess: null,
        guessCorrect: false,
        winner: 'crew',
        reason: 'caught',
      });
      return true;
    }

    return false;
  },

  screenView(room) {
    const st = room.state;
    const conn = connectedIds(room);
    const votedIds =
      st.phase === 'vote' || st.phase === 'guess' ? activeVoteIds(room, st) : null;
    const v = {
      phase: st.phase,
      round: st.round,
      remainingMs: st.endsAt ? Math.max(0, st.endsAt - Date.now()) : null,
      hints: st.hints,
      order: st.order,
      hintIdx: st.hintIdx,
      seenCount: conn.filter((id) => st.seen.includes(id)).length,
      votedIn: votedIds ? votedIds.length : 0,
      votedIds,
      revote: !!st.revote,
      candidates: st.revote ? st.candidates : null,
      voteSerial: st.voteSerial || 0,
      totalPlayers: st.phase === 'vote' && votedIds ? Math.max(conn.length, votedIds.length) : conn.length,
      tally: st.tally,
      impostorId: st.phase === 'guess' ? st.impostorId : null,
      guessOptions: st.phase === 'guess' ? st.guess.options : null,
      source: st.source || 'deck',
      reveal: null,
    };
    if (st.phase === 'reveal' && st.result) {
      v.reveal = {
        word: st.word,
        category: st.category,
        hint: st.hint,
        source: st.source || 'deck',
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
      v.category = pid === st.impostorId ? st.category : null;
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
      const votedIds = activeVoteIds(room, st);
      v.myVote = st.votes[pid] || null;
      v.votedIn = votedIds.length;
      v.totalPlayers = Math.max(conn.length, votedIds.length);
      v.revote = !!st.revote;
      v.candidates = st.revote ? st.candidates : null;
      v.voteSerial = st.voteSerial || 0;
    }
    if (st.phase === 'guess') {
      v.isImpostor = pid === st.impostorId;
      if (v.isImpostor) v.options = st.guess.options;
    }
    if (st.phase === 'reveal' && st.result) {
      v.reveal = {
        word: st.word,
        category: st.category,
        hint: st.hint,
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
