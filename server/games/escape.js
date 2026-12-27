const TOTAL_MS = 10 * 60 * 1000;

const PUZZLES = [
  {
    id: 'number',
    title: 'The Number Lock',
    input: 'number',
    prompt: 'Find the four digits. Then open the lock.',
    pieces: [
      'First digit: the legs on a spider.',
      'Second digit: the sides on a square.',
      'Third digit: the eggs in half a dozen.',
      'Fourth digit: the colors in a rainbow, minus two.',
    ],
    answer: '8465',
    answerText: '8465',
  },
  {
    id: 'word',
    title: 'The Letter Lock',
    input: 'word',
    prompt: 'A striped wild cat. Five letters. What is the word?',
    pieces: ['Your letter: E', 'Your letter: G', 'Your letter: I', 'Your letter: R', 'Your letter: T'],
    answer: 'TIGER',
    answerText: 'TIGER',
  },
  {
    id: 'order',
    title: 'The Star Lock',
    input: 'order',
    prompt: 'Order the planets from the Sun. Nearest first.',
    pieces: ['Your planet: Mars', 'Your planet: Venus', 'Your planet: Mercury', 'Your planet: Earth'],
    answer: ['Mercury', 'Venus', 'Earth', 'Mars'],
    answerText: 'Mercury, Venus, Earth, Mars',
  },
];

const connectedPlayers = (room) => room.players.filter((p) => p.connected);

function ownerOf(room, pieceIdx) {
  const cp = connectedPlayers(room);
  if (!cp.length) return null;
  return cp[pieceIdx % cp.length].id;
}

function answers() {
  return PUZZLES.map((p) => ({ title: p.title, answer: p.answerText }));
}

function unlock(room) {
  const st = room.state;
  st.solved[st.activeIndex] = true;
  st.picks = {};
  st.wrongAttempts = 0;
  st.activeIndex += 1;
  if (st.activeIndex >= PUZZLES.length) {
    st.phase = 'won';
    st.solvedAt = Date.now();
    st.endsAt = null;
  }
}

const game = {
  id: 'escape',
  name: 'Escape Table',
  tagline: 'One team. Three locks. Ten minutes.',
  howTo: [
    'All players are one team. Solve 3 locks together before the clock hits zero.',
    'Each phone holds different clues. Read them out loud. Never show your phone.',
    'Type the answer to the number and letter locks on any phone.',
    'For the last lock, each player picks the place of their own planet.',
  ],
  minPlayers: 3,
  maxPlayers: 4,

  create() {
    return {
      phase: 'briefing',
      endsAt: null,
      totalMs: TOTAL_MS,
      activeIndex: 0,
      solved: PUZZLES.map(() => false),
      wrongAttempts: 0,
      picks: {},
      startedAt: null,
      solvedAt: null,
    };
  },

  onScreenAction(room, action) {
    const st = room.state;
    if (!st) return { ok: false, error: 'No game is running.' };
    if (action === 'begin') {
      if (st.phase !== 'briefing') return { ok: false, error: 'Already started.' };
      st.phase = 'playing';
      st.startedAt = Date.now();
      st.endsAt = st.startedAt + TOTAL_MS;
      return { ok: true };
    }
    return { ok: false, error: 'Unknown action.' };
  },

  onPlayerAction(room, pid, action, data) {
    const st = room.state;
    if (!st) return { ok: false, error: 'No game is running.' };
    if (st.phase === 'briefing') return { ok: false, error: 'Wait for the host to open the room.' };
    if (st.phase !== 'playing') return { ok: false, error: 'The room is closed.' };

    const puzzle = PUZZLES[st.activeIndex];

    if (action === 'solve') {
      if (puzzle.input === 'order') return { ok: false, error: 'Pick a place for your planet below.' };
      let ans = String((data && data.answer) || '').trim().toUpperCase();
      if (puzzle.input === 'number') ans = ans.replace(/\s+/g, '');
      if (!ans) return { ok: false, error: 'Type your answer first.' };
      if (ans.length > 12) return { ok: false, error: 'That answer is too long.' };
      if (ans === puzzle.answer) {
        unlock(room);
        return { ok: true, message: 'Unlocked!' };
      }
      st.wrongAttempts += 1;
      return { ok: true, message: 'Wrong. Talk again and try a new answer.' };
    }

    if (action === 'pick') {
      if (puzzle.input !== 'order') return { ok: false, error: 'Not now.' };
      const pieceIdx = Number(data && data.piece);
      const value = Number(data && data.value);
      if (!Number.isInteger(pieceIdx) || pieceIdx < 0 || pieceIdx >= puzzle.pieces.length) {
        return { ok: false, error: 'Unknown planet.' };
      }
      if (ownerOf(room, pieceIdx) !== pid) return { ok: false, error: 'That is not your planet.' };
      if (![1, 2, 3, 4].includes(value)) return { ok: false, error: 'Pick a place from 1 to 4.' };

      st.picks[pieceIdx] = { pid, value };

      const count = puzzle.pieces.length;
      let complete = true;
      for (let i = 0; i < count; i++) {
        const p = st.picks[i];
        if (!p || p.pid !== ownerOf(room, i)) {
          complete = false;
          break;
        }
      }
      if (!complete) return { ok: true, message: 'Locked in. Waiting for the others…' };

      let correct = true;
      for (let i = 0; i < count; i++) {
        const name = puzzle.pieces[i].split(': ')[1];
        const pos = puzzle.answer.indexOf(name) + 1;
        if (st.picks[i].value !== pos) {
          correct = false;
          break;
        }
      }
      if (correct) {
        unlock(room);
        return { ok: true, message: 'Unlocked!' };
      }
      st.picks = {};
      st.wrongAttempts += 1;
      return { ok: true, message: 'Not right. Talk again, then pick new places.' };
    }

    return { ok: false, error: 'Unknown action.' };
  },

  onTick(room) {
    const st = room.state;
    if (!st || st.phase !== 'playing') return false;
    const now = Date.now();

    if (st.endsAt && now >= st.endsAt) {
      st.phase = 'lost';
      st.endsAt = null;
      return true;
    }

    let changed = false;
    const puzzle = PUZZLES[st.activeIndex];
    if (puzzle && puzzle.input === 'order') {
      for (const key of Object.keys(st.picks)) {
        const p = st.picks[key];
        if (!p || ownerOf(room, Number(key)) !== p.pid) {
          delete st.picks[key];
          changed = true;
        }
      }
    }
    return changed;
  },

  screenView(room) {
    const st = room.state;
    const now = Date.now();
    const puzzle = PUZZLES[st.activeIndex] || null;
    const ended = st.phase === 'won' || st.phase === 'lost';
    return {
      phase: st.phase,
      remainingMs: st.phase === 'playing' ? Math.max(0, st.endsAt - now) : null,
      totalMs: st.totalMs,
      solved: st.solved,
      activeIndex: st.activeIndex,
      wrongAttempts: st.wrongAttempts,
      current: puzzle
        ? {
            title: puzzle.title,
            prompt: puzzle.prompt,
            input: puzzle.input,
            piecesTotal: puzzle.pieces.length,
            picksIn: Object.keys(st.picks).length,
          }
        : null,
      puzzles: PUZZLES.map((p) => ({ title: p.title })),
      answers: ended ? answers() : null,
      timeTakenMs: st.phase === 'won' ? st.solvedAt - st.startedAt : null,
    };
  },

  playerView(room, pid) {
    const st = room.state;
    const now = Date.now();
    const puzzle = PUZZLES[st.activeIndex] || null;
    const ended = st.phase === 'won' || st.phase === 'lost';
    const v = {
      phase: st.phase,
      remainingMs: st.phase === 'playing' ? Math.max(0, st.endsAt - now) : null,
      totalMs: st.totalMs,
      solved: st.solved,
      activeIndex: st.activeIndex,
      answers: ended ? answers() : null,
      timeTakenMs: st.phase === 'won' ? st.solvedAt - st.startedAt : null,
    };
    if (st.phase === 'playing' && puzzle) {
      v.puzzle = { title: puzzle.title, prompt: puzzle.prompt, input: puzzle.input };
      const myPieces = [];
      for (let i = 0; i < puzzle.pieces.length; i++) {
        if (ownerOf(room, i) === pid) {
          myPieces.push({
            piece: i,
            text: puzzle.pieces[i],
            pick: st.picks[i] ? st.picks[i].value : null,
          });
        }
      }
      v.myPieces = myPieces;
    }
    return v;
  },
};

export default game;
