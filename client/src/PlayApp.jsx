import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import DriftPhone from './drift/DriftPhone.jsx';
import NeonKaidoPhone from './neonkaido/NeonKaidoPhone.jsx';
import { GAMES_CATALOG } from './catalog.js';
import { GameArt } from './GameArt.jsx';
import { AVATARS, fmtTime } from './shared.js';
import './unified-lobby.css';

function AvatarDot({ avatar, size = 36 }) {
  const a = AVATARS[(avatar || 0) % AVATARS.length];
  return (
    <span className="av" style={{ width: size, height: size, background: a.color, fontSize: size * 0.52 }}>
      {a.emoji}
    </span>
  );
}

function RoleChip({ g }) {
  if (g.role === 'impostor')
    return (
      <div className="role-chip imp">
        🕶️ You are the IMPOSTOR
        {(g.category || g.hint) && (
          <div className="imp-hint">
            {g.category && <span>{g.category}</span>}
            {g.category && g.hint && ' · '}
            {g.hint && (
              <>
                Hint: <b>{g.hint}</b>
              </>
            )}
          </div>
        )}
      </div>
    );
  return (
    <div className="role-chip crew">
      Your word: <b>{g.word}</b>
    </div>
  );
}

function HintsCard({ hints, nameOf, avOf }) {
  if (!Array.isArray(hints) || !hints.length) return null;
  return (
    <div className="card">
      <div className="label">HINTS SO FAR</div>
      {hints.map((h, i) => (
        <div className="hint-row" key={i}>
          <AvatarDot avatar={avOf(h.pid)} size={26} />
          <div>
            <b>{nameOf(h.pid)}</b>
            <p>{h.text}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function ImpostorPhone({ g, players, act, remain, youId }) {
  const [hint, setHint] = useState('');
  const nameOf = (id) => (players.find((p) => p.id === id) || {}).name || '?';
  const avOf = (id) => {
    const p = players.find((x) => x.id === id);
    return p ? p.avatar : 0;
  };

  useEffect(() => {
    if (!g.isMyTurn) setHint('');
  }, [g.isMyTurn, g.round, g.phase]);

  const sendHint = () => {
    const text = hint.trim();
    if (!text) return;
    act('hint', { text }).then((r) => {
      if (r.ok) setHint('');
    });
  };

  if (g.phase === 'reveal' && !g.reveal) {
    if (!g.seen) {
      return (
        <div className="phone-body center">
          <h2 className="ph-title">Round {g.round}</h2>
          <p className="muted">Everyone gets a secret word — except one player.</p>
          <button className="tap-card" onClick={() => act('seen')}>
            <span className="tap-eye">👁️</span>
            <b>Tap to see your role</b>
            <small>Keep your phone close. Do not show anyone.</small>
          </button>
        </div>
      );
    }
    return (
      <div className="phone-body">
        {g.role === 'impostor' ? (
          <div className="role-card imp">
            <span className="label">YOUR ROLE</span>
            <div className="big-word">IMPOSTOR</div>
            {g.category && (
              <>
                <span className="label">CATEGORY</span>
                <div className="cat-chip">{g.category}</div>
              </>
            )}
            {g.hint && (
              <>
                <span className="label">SUBTLE HINT</span>
                <p className="imp-hint-big">{g.hint}</p>
              </>
            )}
            <p>You have no word. Listen to the hints. Bluff. Do not get caught.</p>
          </div>
        ) : (
          <div className="role-card crew">
            <span className="label">YOUR SECRET WORD</span>
            <div className="big-word">{g.word}</div>
            <p>Do not show this to anyone. Give a hint that is not too easy.</p>
          </div>
        )}
        <p className="muted center-text">Waiting for the others to look…</p>
      </div>
    );
  }

  if (g.phase === 'hints') {
    return (
      <div className="phone-body">
        <RoleChip g={g} />
        {g.isMyTurn ? (
          <div className="card">
            <h2 className="ph-title">Your turn!</h2>
            <p className="muted">Give one short hint about the word.</p>
            <input
              className="input"
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              maxLength={40}
              placeholder="Type your hint…"
              onKeyDown={(e) => e.key === 'Enter' && sendHint()}
            />
            <button className="btn primary big" disabled={!hint.trim()} onClick={sendHint}>
              Send hint
            </button>
          </div>
        ) : g.myHint ? (
          <div className="card center-text">
            <h2 className="ph-title">Hint sent</h2>
            <div className="hint-bubble">“{g.myHint}”</div>
            <p className="muted">Wait for the others…</p>
          </div>
        ) : (
          <div className="card center-text">
            <h2 className="ph-title">Wait for your turn</h2>
            <p className="muted">Listen to the hints and think.</p>
          </div>
        )}
        <HintsCard hints={g.hints} nameOf={nameOf} avOf={avOf} />
      </div>
    );
  }

  if (g.phase === 'discuss') {
    return (
      <div className="phone-body">
        <RoleChip g={g} />
        <div className="card center-text">
          <div className="label">DISCUSS</div>
          <div className="timer">{remain != null ? fmtTime(remain) : '—'}</div>
          <p className="muted">Talk! Ask questions. Defend yourself.</p>
        </div>
        <HintsCard hints={g.hints} nameOf={nameOf} avOf={avOf} />
      </div>
    );
  }

  if (g.phase === 'vote') {
    const revoteIds = g.revote && Array.isArray(g.candidates) ? new Set(g.candidates) : null;
    const targets = players.filter((p) => p.id !== youId && (!revoteIds || revoteIds.has(p.id)));
    return (
      <div className="phone-body">
        <RoleChip g={g} />
        {g.revote && (
          <div className="revote-banner">
            <b>REVOTE!</b> Tied: {(g.candidates || []).map(nameOf).join(' vs ')}
          </div>
        )}
        {g.myVote ? (
          <div className="card center-text">
            <h2 className="ph-title">Vote locked</h2>
            <p>
              You voted for <b>{nameOf(g.myVote)}</b>.
            </p>
            <p className="muted">
              {g.votedIn} / {g.totalPlayers} votes in
            </p>
          </div>
        ) : (
          <div>
            <h2 className="ph-title">{g.revote ? 'Break the tie!' : 'Who is the impostor?'}</h2>
            <p className="muted">Tap a player. Your vote is final.</p>
            <div className="vote-grid">
              {targets.map((p) => (
                <button
                  className={'vote-btn' + (p.connected ? '' : ' off')}
                  key={p.id}
                  onClick={() => act('vote', { target: p.id })}
                >
                  <AvatarDot avatar={p.avatar} size={44} />
                  <span>{p.name}</span>
                  {!p.connected && <small className="vote-off">offline</small>}
                </button>
              ))}
            </div>
          </div>
        )}
        <HintsCard hints={g.hints} nameOf={nameOf} avOf={avOf} />
      </div>
    );
  }

  if (g.phase === 'guess') {
    if (g.isImpostor) {
      return (
        <div className="phone-body">
          <div className="role-card imp">
            <div className="big-word">CAUGHT!</div>
            <div className="timer small">{remain != null ? fmtTime(remain) : '—'}</div>
            <p>Guess the secret word to steal the win.</p>
          </div>
          <div className="option-grid">
            {(g.options || []).map((w) => (
              <button className="option-btn" key={w} onClick={() => act('guess', { word: w })}>
                {w}
              </button>
            ))}
          </div>
        </div>
      );
    }
    return (
      <div className="phone-body center">
        <h2 className="ph-title">You caught the impostor!</h2>
        <div className="timer">{remain != null ? fmtTime(remain) : '—'}</div>
        <p className="muted">But they get one guess. Wait and hope they get it wrong…</p>
      </div>
    );
  }

  if (g.phase === 'reveal' && g.reveal) {
    const rv = g.reveal;
    const r = rv.result || {};
    const crewWins = r.winner === 'crew';
    const iAmImpostor = g.role === 'impostor';
    const win = iAmImpostor ? !crewWins : crewWins;
    const pts = (rv.earned && rv.earned[youId]) || 0;
    const why =
      {
        tie: 'Tied again on the revote — impostor escaped.',
        'no-votes': 'No votes were cast — impostor escaped.',
        'wrong-vote': `${nameOf(r.outId)} was innocent.`,
        caught: r.guess ? `Guessed “${r.guess}” — wrong!` : 'Did not guess in time.',
        steal: `Guessed “${r.guess}” and stole the win!`,
        'impostor-left': 'The impostor left the table.',
      }[r.reason] || '';
    return (
      <div className="phone-body">
        <div className={'role-card ' + (win ? 'crew' : 'imp')}>
          <div className="big-word">{win ? 'YOU WIN! 🎉' : 'YOU LOSE'}</div>
          {why && <p>{why}</p>}
          <p>{pts ? `+${pts} points` : 'No points this round.'}</p>
        </div>
        <div className="card center-text">
          <div className="label">THE IMPOSTOR WAS</div>
          <p>
            <b>{nameOf(rv.impostorId)}</b>
          </p>
          <div className="label">THE WORD WAS</div>
          <div className="big-word small">{rv.word}</div>
          {(rv.category || rv.hint) && (
            <p className="muted">
              {rv.category}
              {rv.category && rv.hint ? ' · ' : ''}
              {rv.hint ? `Impostor hint: “${rv.hint}”` : ''}
            </p>
          )}
        </div>
        <p className="muted center-text">Look at the big screen for the full result.</p>
      </div>
    );
  }

  return null;
}

function CluePhone({ g, players, act, remain, youId }) {
  const [clue, setClue] = useState('');
  const nameOf = (id) => (players.find((p) => p.id === id) || {}).name || '?';
  const teamName = g.team === 'red' ? 'Team Red' : 'Team Blue';
  const myTeamName = g.myTeam === 'red' ? 'Team Red' : 'Team Blue';

  useEffect(() => {
    if (!g.isGiver) setClue('');
  }, [g.isGiver, g.giverId, g.turn]);

  const badge = (
    <div className="clue-top">
      <span className={'team-badge ' + g.myTeam}>{myTeamName} (you)</span>
      <span className="turn-count">
        Turn {g.turn}/{g.totalTurns}
      </span>
    </div>
  );
  const scoreLine = (
    <div className="score-strip small">
      <div className="sc red">
        <span>Red</span>
        <b>{g.scores.red}</b>
      </div>
      <div className="sc blue">
        <span>Blue</span>
        <b>{g.scores.blue}</b>
      </div>
    </div>
  );

  if (g.phase === 'clue') {
    if (g.isGiver) {
      const send = () => {
        const c = clue.trim();
        if (!c) return;
        act('clue', { clue: c }).then((r) => {
          if (r.ok) setClue('');
        });
      };
      return (
        <div className="phone-body">
          {badge}
          <div className="role-card crew">
            <span className="label">YOUR SECRET WORD</span>
            <div className="big-word">{g.word}</div>
          </div>
          <div className="card">
            <h2 className="ph-title">Give ONE word clue</h2>
            <p className="muted">Letters only. Do not use the word itself.</p>
            <input
              className="input"
              value={clue}
              onChange={(e) => setClue(e.target.value)}
              maxLength={20}
              placeholder="One word…"
              autoCapitalize="none"
              autoComplete="off"
              onKeyDown={(e) => e.key === 'Enter' && send()}
            />
            <button className="btn primary big" disabled={!clue.trim()} onClick={send}>
              Send clue
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="phone-body center">
        {badge}
        <h2 className="ph-title">{nameOf(g.giverId)} has the word</h2>
        <p className="muted">
          {g.team === g.myTeam ? 'Get ready to pick the secret word.' : 'Watch the big screen for the clue.'}
        </p>
      </div>
    );
  }

  if (g.phase === 'guess') {
    if (g.canGuess) {
      return (
        <div className="phone-body">
          {badge}
          <div className="card center-text">
            <div className="label">THE CLUE</div>
            <div className="clue-big">“{g.clue}”</div>
            <p className="muted">Pick the secret word. One try for your team.</p>
          </div>
          <div className="option-grid">
            {(g.options || []).map((w) => (
              <button className="option-btn" key={w} onClick={() => act('guess', { word: w })}>
                {w}
              </button>
            ))}
          </div>
        </div>
      );
    }
    return (
      <div className="phone-body center">
        {badge}
        <div className="card center-text">
          <div className="label">THE CLUE</div>
          <div className="clue-big">“{g.clue}”</div>
          {g.myGuess ? (
            <p>
              You picked <b>{g.myGuess}</b>. Waiting…
            </p>
          ) : (
            <p className="muted">{g.team === g.myTeam ? 'Your team is picking…' : `${teamName} is picking…`}</p>
          )}
        </div>
      </div>
    );
  }

  if (g.phase === 'turnResult') {
    const r = g.lastResult || {};
    const mineWon = r.correct && g.team === g.myTeam;
    const activeTeamName = g.team === 'red' ? 'Red' : 'Blue';
    const headline = r.correct
      ? g.team === g.myTeam
        ? 'CORRECT! +1'
        : `${activeTeamName} +1`
      : r.reason === 'skipped'
        ? 'SKIPPED'
        : 'MISSED';
    return (
      <div className="phone-body center">
        {badge}
        <div className={'role-card ' + (mineWon ? 'crew' : 'imp')}>
          <div className="big-word">{headline}</div>
          <p>{r.word}</p>
        </div>
        <div className="card center-text">
          <p>
            Clue: <b>{r.clue ? `“${r.clue}”` : '—'}</b> · Guess: <b>{r.guess || 'none'}</b>
          </p>
        </div>
        {scoreLine}
        <p className="muted center-text">Look at the big screen.</p>
      </div>
    );
  }

  const win = g.winner;
  const iWin = win === g.myTeam;
  return (
    <div className="phone-body center">
      <div className={'role-card ' + (iWin ? 'crew' : 'imp')}>
        <div className="big-word">{win === 'draw' ? 'DRAW 🤝' : iWin ? 'YOU WIN! 🎉' : 'YOU LOSE'}</div>
        <p>
          {myTeamName}: {g.scores[g.myTeam]} points
        </p>
      </div>
      {scoreLine}
      <p className="muted center-text">Look at the big screen.</p>
    </div>
  );
}

function EscapePhone({ g, act, remain }) {
  const [ans, setAns] = useState('');
  const [solving, setSolving] = useState(false);

  useEffect(() => {
    setAns('');
    setSolving(false);
  }, [g.activeIndex, g.phase]);

  if (g.phase === 'briefing') {
    return (
      <div className="phone-body">
        <div className="role-card crew">
          <div className="big-word">ESCAPE TABLE</div>
          <p>One team. Three locks. Ten minutes.</p>
        </div>
        <div className="card">
          <div className="label">HOW TO PLAY</div>
          <ul className="rules">
            <li>Each player sees different clues on their phone.</li>
            <li>Read your clues out loud.</li>
            <li>Never show your phone to anyone.</li>
            <li>Type answers on any phone. The big screen shows the room.</li>
          </ul>
        </div>
        <p className="muted center-text">Waiting for the host to open the room…</p>
      </div>
    );
  }

  if (g.phase === 'playing' && g.puzzle) {
    const p = g.puzzle;
    const low = remain != null && remain < 60000;
    const submit = () => {
      const a = ans.trim();
      if (!a || solving) return;
      setSolving(true);
      act('solve', { answer: a }).then((r) => {
        setSolving(false);
        if (r.ok && r.message === 'Unlocked!') setAns('');
      });
    };
    return (
      <div className="phone-body">
        <div className="esc-top">
          <span className={'esc-timer' + (low ? ' low' : '')}>{remain != null ? fmtTime(remain) : '—'}</span>
          <span className="esc-title">{p.title}</span>
        </div>
        <div className="card center-text">
          <p className="prompt">{p.prompt}</p>
        </div>

        <div className="my-clues">
          {(g.myPieces || []).map((piece) => (
            <div className="clue-piece" key={piece.piece}>
              <span className="piece-ico">{p.input === 'order' ? '🪐' : p.input === 'number' ? '🔢' : '🔤'}</span>
              <div className="piece-main">
                <b>{piece.text}</b>
                {p.input === 'order' && (
                  <>
                    <div className="place-row">
                      {[1, 2, 3, 4].map((n) => (
                        <button
                          key={n}
                          className={'place-btn' + (piece.pick === n ? ' on' : '')}
                          onClick={() => act('pick', { piece: piece.piece, value: n })}
                        >
                          {n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : '4th'}
                        </button>
                      ))}
                    </div>
                    {piece.pick && <small className="muted">Locked in. If everyone agrees, it checks automatically.</small>}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>

        {p.input !== 'order' && (
          <div className="card">
            <div className="label">OPEN {p.title.toUpperCase()}</div>
            <input
              className="input big-input"
              value={ans}
              onChange={(e) =>
                setAns(
                  p.input === 'number'
                    ? e.target.value.replace(/[^0-9]/g, '').slice(0, 4)
                    : e.target.value.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 10)
                )
              }
              inputMode={p.input === 'number' ? 'numeric' : 'text'}
              placeholder={p.input === 'number' ? '4 digits' : 'Word'}
              autoComplete="off"
              onKeyDown={(e) => e.key === 'Enter' && submit()}
            />
            <button className="btn primary big" disabled={!ans.trim() || solving} onClick={submit}>
              Unlock 🔓
            </button>
          </div>
        )}
        <p className="muted center-text">Your phone is yours alone. Say your clues out loud.</p>
      </div>
    );
  }

  const won = g.phase === 'won';
  return (
    <div className="phone-body center">
      <div className={'role-card ' + (won ? 'crew' : 'imp')}>
        <div className="big-word">{won ? 'YOU ESCAPED! 🎉' : 'TIME IS UP'}</div>
        <p>{won && g.timeTakenMs != null ? `Time: ${fmtTime(g.timeTakenMs)}` : 'The room stays locked.'}</p>
      </div>
      <div className="card">
        <div className="label">THE ANSWERS</div>
        {(g.answers || []).map((a) => (
          <div className="answer-row" key={a.title}>
            <span>{a.title}</span>
            <b>{a.answer}</b>
          </div>
        ))}
      </div>
      <p className="muted center-text">Look at the big screen.</p>
    </div>
  );
}

export default function PlayApp({ code }) {
  const [state, setState] = useState(null);
  const [deadline, setDeadline] = useState(null);
  const [needJoin, setNeedJoin] = useState(true);
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState(0);
  const [err, setErr] = useState(null);
  const [fatal, setFatal] = useState(code ? null : 'No room code. Scan the QR code again.');
  const [flashMsg, setFlashMsg] = useState(null);
  const [connStatus, setConnStatus] = useState('connected');
  const [driftSnap, setDriftSnap] = useState(null);
  const [nkState, setNkState] = useState(null);
  const [waiting, setWaiting] = useState(false);
  const [joining, setJoining] = useState(false);
  const [now, setNow] = useState(Date.now());
  const socketRef = useRef(null);
  const flashTimer = useRef(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);

  useEffect(() => () => clearTimeout(flashTimer.current), []);

  const flash = (msg) => {
    setFlashMsg(msg);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashMsg(null), 3200);
  };

  const setStoredToken = (val) => {
    try {
      if (val) localStorage.setItem('ts_token_' + code, val);
      else localStorage.removeItem('ts_token_' + code);
    } catch {}
  };

  const getStoredToken = () => {
    try {
      return localStorage.getItem('ts_token_' + code);
    } catch {
      return null;
    }
  };

  const tryJoin = (payload) => {
    const s = socketRef.current;
    if (!s) return;
    setJoining(true);
    s.emit('player:join', { code, ...payload }, (res) => {
      setJoining(false);
      if (res && res.ok) {
        if (typeof res.token === 'string' && res.token) {
          setStoredToken(res.token);
        }
        setNeedJoin(false);
        if (res.waiting) setState(null);
        setWaiting(!!res.waiting);
        setErr(null);
        setFatal(null);
      } else {
        const msg = (res && res.error) || 'Could not join.';
        if (payload.token) {
          setStoredToken(null);
          if (/does not exist|gone/i.test(msg)) setFatal(msg);
          else {
            setNeedJoin(true);
            setErr(msg);
          }
        } else {
          setNeedJoin(true);
          setErr(msg);
        }
      }
    });
  };

  useEffect(() => {
    if (!code) return;
    const s = io({ reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000, reconnectionDelayMax: 5000 });
    socketRef.current = s;
    s.on('connect', () => {
      setConnStatus('connected');
      setJoining(false);
      const token = getStoredToken();
      if (token && token !== 'undefined' && token !== 'null') tryJoin({ token });
      else if (token) setStoredToken(null);
    });
    s.on('disconnect', () => {
      setConnStatus('reconnecting');
      setJoining(false);
    });
    s.on('connect_error', () => {
      setConnStatus('reconnecting');
      setJoining(false);
    });
    s.on('player:state', (st) => {
      setState(st);
      if (st.gameId !== 'drift') setDriftSnap(null);
      if (st.gameId !== 'neonkaido') setNkState(null);
      setWaiting(false);
      setNeedJoin(false);
      if (st.game && typeof st.game.remainingMs === 'number') setDeadline(Date.now() + st.game.remainingMs);
      else setDeadline(null);
    });
    s.on('drift:snapshot', (snap) => setDriftSnap(snap));
    s.on('nk:state', (nk) => setNkState(nk));
    const onVis = () => {
      if (document.visibilityState === 'visible' && !s.connected) s.connect();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      s.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const sendDriftInput = useCallback((payload) => {
    const s = socketRef.current;
    if (s && s.connected) s.emit('drift:input', payload);
  }, []);

  const sendNkInput = useCallback((payload) => {
    const s = socketRef.current;
    if (s && s.connected) s.volatile.emit('nk:input', payload);
  }, []);

  const act = (action, extra = {}) =>
    new Promise((resolve) => {
      const s = socketRef.current;
      if (!s) return resolve({ ok: false });
      s.emit('action', { action, ...extra }, (res) => {
        const r = res || { ok: false, error: 'No answer from the server.' };
        if (r.ok && r.message) {
          flash(r.message);
          if (navigator.vibrate) navigator.vibrate(80);
        }
        if (!r.ok && r.error) flash(r.error);
        resolve(r);
      });
    });

  if (fatal) {
    return (
      <div className="play">
        <div className="card center-card">
          <div className="logo-mini">🎭 TableShow</div>
          <h1 className="ph-big">Room not found</h1>
          <p className="muted">{fatal}</p>
          <a className="btn primary big" href="/">
            Go to home
          </a>
        </div>
      </div>
    );
  }

  if (waiting) {
    return (
      <div className="play">
        {connStatus !== 'connected' && (
          <div className="conn-banner">
            Reconnecting to the room…
            <button className="btn small" onClick={() => socketRef.current && socketRef.current.connect()}>
              Retry
            </button>
          </div>
        )}
        <div className="phone-body center">
          <div className="role-card crew">
            <span className="label">GAME IN PROGRESS</span>
            <div className="big-word">Please wait</div>
            <p>You will play in the next lobby.</p>
          </div>
        </div>
      </div>
    );
  }

  if (needJoin || !state) {
    const clean = name.trim();
    const submit = () => {
      if (clean && !joining) tryJoin({ name: clean, avatar });
    };
    return (
      <div className="play">
        {connStatus !== 'connected' && (
          <div className="conn-banner">
            Reconnecting to the room…
            <button className="btn small" onClick={() => socketRef.current && socketRef.current.connect()}>
              Retry
            </button>
          </div>
        )}
        <div className="join-head">
          <div className="logo-mini">🎭 TableShow</div>
          <div className="pill">ROOM {code}</div>
        </div>
        <div className="card">
          <h1 className="ph-big">Join the party</h1>
          <p className="muted">Pick a name and an animal. You will be on the big screen.</p>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 14))}
            placeholder="Your name"
            maxLength={14}
            autoComplete="off"
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          <div className="label">PICK YOUR AVATAR</div>
          <div className="avatar-grid">
            {AVATARS.map((a, i) => (
              <button
                key={a.name}
                className={'avatar-pick' + (avatar === i ? ' on' : '')}
                style={{ background: a.color }}
                onClick={() => setAvatar(i)}
                aria-label={a.name}
              >
                <span>{a.emoji}</span>
              </button>
            ))}
          </div>
          {err && <div className="err">{err}</div>}
          <button className="btn primary big" disabled={!clean || joining} onClick={submit}>
            {joining ? 'Joining…' : `Join room ${code}`}
          </button>
        </div>
      </div>
    );
  }

  const g = state.game;
  const remain = deadline ? Math.max(0, deadline - now) : null;

  return (
    <div className={'play game-' + (state.gameId || 'lobby')}>
      {connStatus !== 'connected' && (
        <div className="conn-banner">
          Reconnecting to the room…
          <button className="btn small" onClick={() => socketRef.current && socketRef.current.connect()}>
            Retry
          </button>
        </div>
      )}
      <div className="play-top">
        <span className="play-code">{code}</span>
        <span className="play-me">
          <AvatarDot avatar={state.avatar} size={26} /> {state.name}
        </span>
      </div>

      {!g && state.gameId !== 'neonkaido' && (
        <div className="phone-body phx-lobby">
          <div className="phx-hero">
            <div className="phx-me">
              <AvatarDot avatar={state.avatar} size={44} />
              <div className="phx-me-text">
                <span className="label">YOU ARE IN</span>
                <div className="phx-name">{state.name}</div>
              </div>
              <span className="phx-status">
                <i className="ul-live-dot" aria-hidden="true" />
                Ready
              </span>
            </div>
            <p className="phx-hint">Watch the big screen. The host picks the next game for the room.</p>
          </div>

          <div className="phx-card phx-players">
            <div className="phx-sec-head">
              <span>IN THE ROOM</span>
              <b>{state.players.length}</b>
            </div>
            <div className="phx-player-row">
              {state.players.map((p) => (
                <span key={p.id} className={'phx-player-chip' + (p.id === state.youId ? ' you' : '')}>
                  {AVATARS[p.avatar % AVATARS.length].emoji} {p.name}
                  {p.id === state.youId ? ' (you)' : ''}
                </span>
              ))}
            </div>
          </div>

          <div className="phx-card phx-games" aria-label="All games in this room">
            <div className="phx-sec-head">
              <span>ALL {GAMES_CATALOG.length} GAMES</span>
              <small>HOST PICKS ON TV</small>
            </div>
            <ul className="phx-game-list">
              {GAMES_CATALOG.map((item, i) => (
                <li key={item.id} className={`phx-game tone-${item.tone || 'purple'}`}>
                  <span className="phx-idx" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                  <span className="phx-art" aria-hidden="true">
                    <GameArt id={item.id} />
                  </span>
                  <span className="phx-info">
                    <b>{item.name}</b>
                    <small>{item.playersLabel} · {item.duration}</small>
                  </span>
                  <i className="phx-tone" aria-hidden="true" />
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {g && state.gameId === 'impostor' && (
        <ImpostorPhone g={g} players={state.players} act={act} remain={remain} youId={state.youId} />
      )}
      {g && state.gameId === 'clue' && (
        <CluePhone g={g} players={state.players} act={act} remain={remain} youId={state.youId} />
      )}
      {g && state.gameId === 'escape' && <EscapePhone g={g} act={act} remain={remain} />}
      {g && state.gameId === 'drift' && (
        <DriftPhone g={g} snapshot={driftSnap} sendInput={sendDriftInput} avatar={state.avatar} />
      )}
      {state.gameId === 'neonkaido' && (
        <NeonKaidoPhone state={state} nkState={nkState} sendInput={sendNkInput} />
      )}

      {flashMsg && <div className="phone-flash">{flashMsg}</div>}
    </div>
  );
}
