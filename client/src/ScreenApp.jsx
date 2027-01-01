import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import Stage from './Stage.jsx';
import DriftStage from './drift/DriftStage.jsx';
import { pushDriftNet, clearDriftNet } from './drift/driftNet.js';
import DriftHud from './drift/DriftHud.jsx';
import { DEFAULT_EFFECTS } from './drift/effectsConfig.js';
import { GAMES_CATALOG } from './catalog.js';
import { GameArt } from './GameArt.jsx';
import { AVATARS, fmtTime, gameTheme } from './shared.js';
import './unified-lobby.css';

function AvatarDot({ avatar, size = 36 }) {
  const a = AVATARS[(avatar || 0) % AVATARS.length];
  return (
    <span className="av" style={{ width: size, height: size, background: a.color, fontSize: size * 0.52 }}>
      {a.emoji}
    </span>
  );
}

function TopBar({ state, onLobby, musicOn, onToggleMusic }) {
  return (
    <div className="topbar">
      <div className="brand">
        <span className="brand-mark">🎭</span>
        <span>TableShow</span>
        <span className="pill">ROOM {state.code}</span>
        {state.game && <span className="pill accent">{state.game.name}</span>}
      </div>
      <div className="top-actions">
        <a className="btn small ul-all-games" href="/games">
          All Games
        </a>
        <button className="btn small" onClick={onToggleMusic} title="Toggle background music">
          {musicOn ? '🔊' : '🔇'}
        </button>
        {state.game && (
          <button className="btn small" onClick={onLobby}>
            Back to lobby
          </button>
        )}
      </div>
    </div>
  );
}

function LobbyJoin({ state }) {
  const joinUrl = state.joinUrl || '';
  return (
    <div className="panel left ul-join-panel">
      <div className="ul-join-head">
        <div className="label">ROOM CODE</div>
        <div className="room-code ul-room-code">{state.code}</div>
        <p className="hint">Scan with your phone camera, or open the link and type the code.</p>
      </div>
      <div className="ul-join-qr-wrap">
        <div className="qr-card">{state.qr ? <img src={state.qr} alt="Join QR code" /> : <div className="qr-load">…</div>}</div>
        <div className="join-url">{joinUrl.replace(/^https?:\/\//, '')}</div>
      </div>
      <div className="ul-join-foot">
        <span className="ul-live-dot" aria-hidden="true" />
        Free · No install · No login
      </div>
    </div>
  );
}

function LobbyDock({ state, selected, setSelected, onStart, onStartDriftSolo }) {
  const serverGames = Array.isArray(state.games) ? state.games : [];
  const unifiedGames = GAMES_CATALOG.map((cat) => {
    const srv = serverGames.find((g) => g.id === cat.id);
    if (!srv) return cat;
    return {
      ...cat,
      ...srv,
      playersLabel: cat.playersLabel || `${srv.minPlayers}–${srv.maxPlayers} players`,
      howTo: Array.isArray(srv.howTo) && srv.howTo.length ? srv.howTo : cat.howTo,
    };
  });
  const game = unifiedGames.find((g) => g.id === selected) || unifiedGames[0];
  const isNeonKaido = game && game.id === 'neonkaido';
  const connected = state.players.filter((p) => p.connected).length;
  // Nightline Drift can start right away with AI rivals and keyboard controls
  // when nobody has joined from a phone yet.
  const soloDrift = Boolean(game && game.id === 'drift' && connected === 0);
  const canStart = !isNeonKaido && game && (soloDrift || (connected >= game.minPlayers && connected <= game.maxPlayers));
  let note = '';
  if (!isNeonKaido && game && !soloDrift) {
    if (connected < game.minPlayers) {
      const need = game.minPlayers - connected;
      note = `Needs ${need} more player${need === 1 ? '' : 's'}`;
    } else if (connected > game.maxPlayers) {
      note = `Too many players (max ${game.maxPlayers})`;
    }
  }
  const howToSteps = game && Array.isArray(game.howTo) ? game.howTo.slice(0, 2) : [];
  const nkCoopHref = `/neon-kaido/?coop=1&room=${encodeURIComponent(state.code || '')}`;

  return (
    <section className={`ul-dock tone-${game ? game.tone : 'purple'}`} aria-label="Choose a game">
      <div className="ul-dock-head">
        <div className="ul-dock-title">
          <span className="ul-dock-dot" aria-hidden="true" />
          PICK A GAME
        </div>
        <span className="ul-dock-count">{unifiedGames.length} games · one room code</span>
      </div>

      <div className="ul-game-row" role="listbox" aria-label="All games">
        {unifiedGames.map((g, i) => {
          const on = selected === g.id;
          return (
            <button
              key={g.id}
              type="button"
              role="option"
              aria-selected={on}
              className={`ul-pick tone-${g.tone || 'purple'}${on ? ' on' : ''}`}
              onClick={() => setSelected(g.id)}
            >
              <span className="ul-pick-art" aria-hidden="true">
                <GameArt id={g.id} />
                {g.id === 'neonkaido' && <span className="ul-badge ul-pick-badge">3D Co-op</span>}
              </span>
              <span className="ul-pick-meta">
                <span className="ul-pick-name">
                  <b>{g.name}</b>
                </span>
                <small>
                  {g.minPlayers}{g.maxPlayers > 1 ? `–${g.maxPlayers}` : ''} player{g.maxPlayers > 1 ? 's' : ''}
                </small>
              </span>
              <span className="ul-pick-num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
            </button>
          );
        })}
      </div>

      <div className="ul-dock-foot">
        <div className="ul-picked">
          <div className="ul-picked-title">
            <span className="ul-picked-name">{game ? game.name : 'Pick a game'}</span>
            <span className="ul-picked-tag">{game ? game.tagline : ''}</span>
          </div>
          {howToSteps.length > 0 && (
            <div className="ul-howto">
              {howToSteps.map((h, i) => (
                <div key={i}>
                  <span>{i + 1}</span>
                  {h}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="ul-dock-actions">
          {isNeonKaido ? (
            <>
              <a className="btn primary big ul-nk-coop-btn" href={nkCoopHref}>
                Launch 2P Co-op (Keep Room)
              </a>
              <a className="btn" href={game.soloHref || '/neon-kaido/'}>
                Play Solo (Desktop)
              </a>
            </>
          ) : (
            <>
              <button
                className="btn primary big"
                disabled={!canStart}
                onClick={() => (soloDrift ? onStartDriftSolo('kolkata') : onStart(selected))}
              >
                {canStart ? (soloDrift ? 'Start Nightline Drift · Solo vs AI' : `Start ${game.name}`) : note || 'Pick a game'}
              </button>
              {selected === 'drift' && !soloDrift && (
                <button className="btn" onClick={() => onStartDriftSolo('kolkata')}>
                  Solo Test vs AI (Keyboard)
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function PlayerList({ players, title = 'PLAYERS', max = 12, className = '' }) {
  const connected = players.filter((p) => p.connected).length;
  return (
    <div className={'panel right' + (className ? ' ' + className : '')}>
      <div className="p-title">
        {title} <span>{connected} / {max}</span>
      </div>
      {players.length === 0 && (
        <div className="p-empty">
          No players yet.
          <br />
          Scan the QR code to join.
        </div>
      )}
      {players.map((p) => (
        <div className={'p-row' + (p.connected ? '' : ' off')} key={p.id}>
          <AvatarDot avatar={p.avatar} size={34} />
          <span className="p-name">{p.name}</span>
          <span className={'dot' + (p.connected ? ' on' : '')} />
        </div>
      ))}
    </div>
  );
}

function Scoreboard({ players }) {
  const sorted = [...players].sort((a, b) => (b.score || 0) - (a.score || 0) || a.name.localeCompare(b.name));
  return (
    <div className="panel right">
      <div className="p-title">SCORES</div>
      {sorted.map((p) => (
        <div className={'p-row' + (p.connected ? '' : ' off')} key={p.id}>
          <AvatarDot avatar={p.avatar} size={34} />
          <span className="p-name">{p.name}</span>
          <span className="p-score">{p.score || 0}</span>
        </div>
      ))}
    </div>
  );
}

function ClueScoreboard({ game: g, players }) {
  const red = (g.redIds || []).map((id) => players.find((p) => p.id === id)).filter(Boolean);
  const blue = (g.blueIds || []).map((id) => players.find((p) => p.id === id)).filter(Boolean);
  const teamBlock = (key, label, members, score) => (
    <div className={'clue-team ' + key}>
      <div className={'sc ' + key}>
        <span>{label}</span>
        <b>{score || 0}</b>
      </div>
      {members.map((p) => (
        <div className={'p-row' + (p.connected ? '' : ' off')} key={p.id}>
          <AvatarDot avatar={p.avatar} size={30} />
          <span className="p-name">{p.name}</span>
          <span className={'dot' + (p.connected ? ' on' : '')} />
        </div>
      ))}
    </div>
  );
  return (
    <div className="panel right">
      <div className="p-title">TEAMS &amp; SCORES</div>
      <div className="clue-teams">
        {teamBlock('red', 'Team Red', red, g.scores && g.scores.red)}
        {teamBlock('blue', 'Team Blue', blue, g.scores && g.scores.blue)}
      </div>
    </div>
  );
}

function GameHud({ state, remaining }) {
  const g = state.game;
  if (!g) return null;
  const gid = state.gameId;
  const players = state.players;
  const nameOf = (id) => (players.find((p) => p.id === id) || {}).name || '?';
  let tag = '';
  let title = '';
  let info = '';
  let timer = null;
  let tone = '';
  let extra = null;
  const reasonText = (r) =>
    ({
      tie: 'Tied again on the revote — the impostor slips away.',
      'no-votes': 'No votes were cast — the impostor slips away.',
      'wrong-vote': `${nameOf(r.outId)} was innocent. The impostor walks free.`,
      caught: r.guess ? 'The impostor guessed the word wrong.' : 'The impostor failed to guess in time.',
      steal: 'The impostor guessed the word and stole the win!',
      'impostor-left': 'The impostor left the table.',
    }[r.reason] || '');
  const hintsStrip =
    gid === 'impostor' && Array.isArray(g.hints) && g.hints.length > 0 ? (
      <div className="hud-hints">
        {g.hints.map((h, i) => (
          <span className="hud-hint-chip" key={i}>
            <b>{nameOf(h.pid)}:</b> {h.text}
          </span>
        ))}
      </div>
    ) : null;

  if (gid === 'impostor') {
    if (g.phase === 'reveal' && !g.reveal) {
      tag = `ROUND ${g.round} · SECRET ROLES`;
      title = 'Look at your phone';
      info = `${g.seenCount} / ${g.totalPlayers} players have looked`;
    } else if (g.phase === 'hints') {
      tag = `ROUND ${g.round} · HINTS`;
      const last = g.hints[g.hints.length - 1];
      const cur = g.order[g.hintIdx];
      title = last ? `“${last.text}”` : 'One hint each';
      info = last ? `${nameOf(last.pid)}${cur ? ' · ' + nameOf(cur) + ' is thinking…' : ' · last hint'}` : 'Give a clue without saying the secret word.';
      extra = g.hints.length > 1 ? hintsStrip : null;
    } else if (g.phase === 'discuss') {
      tag = `ROUND ${g.round} · DISCUSS`;
      title = 'Talk it out';
      timer = remaining;
      info = 'Compare the hints. Watch who sounds too sure or too vague.';
      extra = hintsStrip;
    } else if (g.phase === 'vote') {
      tag = g.revote ? `ROUND ${g.round} · REVOTE` : `ROUND ${g.round} · VOTE`;
      title = g.revote ? 'Tie! Vote between the top suspects' : 'Who is the impostor?';
      const tiedNames = g.revote && Array.isArray(g.candidates) ? g.candidates.map(nameOf).join(' vs ') : '';
      info = `${tiedNames ? tiedNames + ' · ' : ''}${g.votedIn} / ${g.totalPlayers} votes in`;
      extra = hintsStrip;
    } else if (g.phase === 'guess') {
      tag = 'CAUGHT!';
      title = `${nameOf(g.impostorId)} is the impostor!`;
      timer = remaining;
      info = 'One guess from 6 choices to steal the win.';
      extra = Array.isArray(g.guessOptions) ? (
        <div className="hud-opts">
          {g.guessOptions.map((w) => (
            <span className="hud-opt-chip" key={w}>
              {w}
            </span>
          ))}
        </div>
      ) : null;
    } else if (g.phase === 'reveal' && g.reveal) {
      const rv = g.reveal;
      const r = rv.result || {};
      const crewWins = r.winner === 'crew';
      const why = reasonText(r);
      const votes = Object.entries(rv.votes || {});
      tag = `ROUND ${g.round} · RESULT`;
      title = crewWins ? 'Crew wins!' : 'Impostor wins!';
      tone = crewWins ? 'good' : 'bad';
      info = `${why} Impostor: ${nameOf(rv.impostorId)} · Word: ${rv.word}${rv.category ? ` (${rv.category})` : ''}`;
      extra = (
        <div className="hud-reveal-meta">
          {rv.hint && (
            <div className="hud-subline">
              Impostor hint: <b>{rv.hint}</b>
              {r.guess ? (
                <>
                  {' '}
                  · Guess: <b>{r.guess}</b> {r.guessCorrect ? '✅' : '❌'}
                </>
              ) : null}
            </div>
          )}
          {hintsStrip}
          {votes.length > 0 && (
            <div className="hud-votes">
              {votes.map(([v, t]) => (
                <span className="hud-vote-chip" key={v}>
                  {nameOf(v)} → {nameOf(t)}
                </span>
              ))}
            </div>
          )}
        </div>
      );
    }
  } else if (gid === 'clue') {
    const teamName = g.team === 'red' ? 'Team Red' : 'Team Blue';
    const scores = `Red ${g.scores.red} · Blue ${g.scores.blue}`;
    if (g.phase === 'clue') {
      tag = `${teamName} · TURN ${g.turn} OF ${g.totalTurns}`;
      title = `${nameOf(g.giverId)} has the secret word`;
      info = `One clue word on their phone. · ${scores}`;
    } else if (g.phase === 'guess') {
      tag = `${teamName} · TURN ${g.turn} OF ${g.totalTurns}`;
      title = `“${g.clue}”`;
      timer = remaining;
      info = `${teamName} is picking on their phones…`;
    } else if (g.phase === 'turnResult') {
      const r = g.lastResult || {};
      tag = `${teamName} · TURN ${g.turn} OF ${g.totalTurns}`;
      title = r.correct ? 'Correct!' : r.reason === 'skipped' ? 'Skipped!' : 'Missed!';
      tone = r.correct ? 'good' : 'bad';
      info = `The word: ${r.word} · Clue “${r.clue || '—'}” → ${r.guess || 'no guess'} · ${scores}`;
    } else {
      tag = 'GAME OVER';
      title = g.winner === 'draw' ? "It's a draw!" : g.winner === 'red' ? 'Team Red wins!' : 'Team Blue wins!';
      tone = 'good';
      info = scores;
    }
  } else if (gid === 'escape') {
    if (g.phase === 'briefing') {
      tag = 'CO-OP · 10 MINUTES';
      title = 'Escape Table';
      info = 'Every player has clues on their phone. Talk out loud.';
    } else if (g.phase === 'playing') {
      const cur = g.current || {};
      tag = cur.title ? `LOCK ${g.activeIndex + 1} · ${cur.title.toUpperCase()}` : 'ESCAPE';
      title = cur.prompt || 'Escape the room';
      timer = remaining;
      info = `Wrong tries: ${g.wrongAttempts}` + (cur.input === 'order' ? ` · Planets locked in: ${cur.picksIn} / ${cur.piecesTotal}` : '');
    } else {
      const won = g.phase === 'won';
      tag = won ? 'ESCAPED' : 'TIME IS UP';
      title = won ? 'You escaped!' : 'The room stays locked.';
      tone = won ? 'good' : 'bad';
      info = won && g.timeTakenMs != null ? `Time: ${fmtTime(g.timeTakenMs)}` : 'Try again.';
    }
  }

  if (!tag && !title) return null;
  return (
    <div className={'game-hud' + (tone ? ' ' + tone : '')}>
      {tag && <div className="hud-tag">{tag}</div>}
      {timer != null ? <div className={'hud-timer' + (timer < 15000 ? ' low' : '')}>{fmtTime(timer)}</div> : title && <div className="hud-title">{title}</div>}
      {timer != null && title && <div className="hud-title small">{title}</div>}
      {info && <div className="hud-info">{info}</div>}
      {extra}
    </div>
  );
}

function ImpostorLeft({ game: g, players, remaining }) {
  const nameOf = (id) => (players.find((p) => p.id === id) || {}).name || '?';
  const avOf = (id) => {
    const p = players.find((x) => x.id === id);
    return p ? p.avatar : 0;
  };
  const pct = remaining != null ? Math.max(0, Math.min(100, (remaining / 90000) * 100)) : 0;

  if (g.phase === 'reveal' && !g.reveal) {
    const p = g.totalPlayers ? Math.round((g.seenCount / g.totalPlayers) * 100) : 0;
    return (
      <div className="panel left">
        <div className="phase-tag">ROUND {g.round} · SECRET ROLES</div>
        <h2>Look at your phone</h2>
        <p className="lead">Tap the card to see your word or your role. Keep it secret.</p>
        <div className="meter">
          <div className="meter-fill" style={{ width: p + '%' }} />
        </div>
        <div className="meter-text">
          {g.seenCount} / {g.totalPlayers} players have looked
        </div>
        <div className="waiting-tip">One player has no word. They do not know who they are.</div>
      </div>
    );
  }

  if (g.phase === 'hints') {
    const current = g.order[g.hintIdx];
    return (
      <div className="panel left">
        <div className="phase-tag">ROUND {g.round} · HINTS</div>
        <h2>One hint each</h2>
        <div className="hint-list">
          {g.hints.map((h, i) => (
            <div className="hint-row" key={i}>
              <AvatarDot avatar={avOf(h.pid)} size={32} />
              <div>
                <b>{nameOf(h.pid)}</b>
                <p>“{h.text}”</p>
              </div>
            </div>
          ))}
          {current && (
            <div className="hint-row current">
              <AvatarDot avatar={avOf(current)} size={32} />
              <div>
                <b>{nameOf(current)}</b>
                <p className="typing">is thinking…</p>
              </div>
            </div>
          )}
        </div>
        <p className="lead small">Give a clue about the secret word. Do not make it too easy.</p>
      </div>
    );
  }

  if (g.phase === 'discuss') {
    return (
      <div className="panel left">
        <div className="phase-tag">ROUND {g.round} · DISCUSS</div>
        <h2>Talk it out</h2>
        <div className={'big-timer' + (remaining != null && remaining < 15000 ? ' low' : '')}>
          {remaining != null ? fmtTime(remaining) : '—'}
        </div>
        <div className="bar">
          <div className="bar-fill" style={{ width: pct + '%' }} />
        </div>
        <p className="lead">Ask questions. Watch who is too quiet or too sure. Then vote.</p>
      </div>
    );
  }

  if (g.phase === 'vote') {
    const pips = [];
    for (let i = 0; i < g.totalPlayers; i++) pips.push(<span key={i} className={'pip' + (i < g.votedIn ? ' on' : '')} />);
    return (
      <div className="panel left">
        <div className="phase-tag">ROUND {g.round} · VOTE</div>
        <h2>Who is the impostor?</h2>
        <p className="lead">Each player taps a suspect on their phone.</p>
        <div className="pips">{pips}</div>
        <div className="meter-text">
          {g.votedIn} / {g.totalPlayers} votes in
        </div>
      </div>
    );
  }

  if (g.phase === 'guess') {
    return (
      <div className="panel left">
        <div className="phase-tag">CAUGHT!</div>
        <h2>{nameOf(g.impostorId)} is the impostor!</h2>
        <p className="lead">One guess to steal the win. Which word did the crew get?</p>
        <div className="opt-grid">
          {(g.guessOptions || []).map((w) => (
            <div className="opt" key={w}>
              {w}
            </div>
          ))}
        </div>
        <div className="meter-text">The impostor is choosing on their phone…</div>
      </div>
    );
  }

  if (g.phase === 'reveal' && g.reveal) {
    const rv = g.reveal;
    const r = rv.result || {};
    const crewWins = r.winner === 'crew';
    const reason =
      {
        tie: 'The vote was tied, so the impostor slips away.',
        'no-votes': 'No votes were cast — the impostor slips away.',
        'wrong-vote': `${nameOf(r.outId)} was innocent. The impostor walks free.`,
        caught: 'The impostor was caught — but guessed the word wrong.',
        steal: 'The impostor was caught — then guessed the word and stole the win!',
        'impostor-left': 'The impostor left the table.',
      }[r.reason] || '';

    return (
      <div className="panel left">
        <div className="phase-tag">ROUND {g.round} · RESULT</div>
        <h2 className={crewWins ? 'good' : 'bad'}>{crewWins ? 'Crew wins! 🎉' : 'Impostor wins! 🕶️'}</h2>
        <p className="lead">{reason}</p>
        <div className="reveal-row">
          <div className="reveal-card">
            <span className="label">THE IMPOSTOR</span>
            <div className="who">
              <AvatarDot avatar={avOf(rv.impostorId)} size={38} />
              <b>{nameOf(rv.impostorId)}</b>
            </div>
          </div>
          <div className="reveal-card">
            <span className="label">THE SECRET WORD</span>
            <div className="secret-word">{rv.word}</div>
          </div>
        </div>
        {r.guess && (
          <div className="guess-line">
            Guess: <b>{r.guess}</b> {r.guessCorrect ? '✅' : '❌'}
          </div>
        )}
        <div className="two-col">
          <div>
            <div className="label">HINTS</div>
            {rv.hints.map((h, i) => (
              <div className="mini-row" key={i}>
                <b>{nameOf(h.pid)}</b> {h.text}
              </div>
            ))}
          </div>
          <div>
            <div className="label">VOTES</div>
            {Object.entries(rv.votes || {}).map(([v, t]) => (
              <div className="mini-row" key={v}>
                <b>{nameOf(v)}</b> → {nameOf(t)}
              </div>
            ))}
            {r.outId && (
              <div className="mini-row out">
                <b>Voted out:</b> {nameOf(r.outId)}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel left">
      <h2>…</h2>
    </div>
  );
}

function ClueLeft({ game: g, players, remaining }) {
  const nameOf = (id) => (players.find((p) => p.id === id) || {}).name || '?';
  const teamName = g.team === 'red' ? 'Team Red' : 'Team Blue';
  const pct = remaining != null ? Math.max(0, Math.min(100, (remaining / 45000) * 100)) : 0;

  const head = (
    <div className="clue-head">
      <span className={'team-badge ' + g.team}>{teamName}</span>
      <span className="turn-count">
        Turn {g.turn} of {g.totalTurns}
      </span>
    </div>
  );
  const scoreStrip = (
    <div className="score-strip">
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
    return (
      <div className="panel left">
        {head}
        <h2>{nameOf(g.giverId)} has the secret word</h2>
        <p className="lead">They must write ONE clue word on their phone. Everyone else: get ready to guess.</p>
        {scoreStrip}
      </div>
    );
  }

  if (g.phase === 'guess') {
    return (
      <div className="panel left">
        {head}
        <div className="label">THE CLUE</div>
        <div className="clue-word">“{g.clue}”</div>
        <div className="bar">
          <div className="bar-fill" style={{ width: pct + '%' }} />
        </div>
        <p className="lead small">{teamName} is picking the secret word from 4 choices on their phones.</p>
        <div className="opt-grid four">
          {(g.options || []).map((w) => (
            <div className="opt" key={w}>
              {w}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (g.phase === 'turnResult') {
    const r = g.lastResult || {};
    const why =
      r.reason === 'time'
        ? 'Time ran out!'
        : r.reason === 'missed'
          ? 'The clue giver left the table.'
          : r.reason === 'skipped'
            ? 'Turn skipped.'
            : '';
    return (
      <div className="panel left">
        {head}
        <h2 className={r.correct ? 'good' : 'bad'}>{r.correct ? 'Correct! 🎉' : r.reason === 'skipped' ? 'Skipped' : 'Missed! 😬'}</h2>
        {why && <p className="lead">{why}</p>}
        <div className="reveal-row">
          <div className="reveal-card">
            <span className="label">THE SECRET WORD</span>
            <div className="secret-word small">{r.word}</div>
          </div>
          <div className="reveal-card">
            <span className="label">CLUE → GUESS</span>
            <div className="clue-small">
              {r.clue ? `“${r.clue}”` : '—'} → {r.guess || 'no guess'}
            </div>
          </div>
        </div>
        {scoreStrip}
      </div>
    );
  }

  const win = g.winner;
  return (
    <div className="panel left">
      <div className="phase-tag">GAME OVER</div>
      <h2 className="good">
        {win === 'draw' ? "It's a draw! 🤝" : win === 'red' ? 'Team Red wins! 🏆' : 'Team Blue wins! 🏆'}
      </h2>
      <div className="score-strip">
        <div className="sc red big">
          <span>Red</span>
          <b>{g.scores.red}</b>
        </div>
        <div className="sc blue big">
          <span>Blue</span>
          <b>{g.scores.blue}</b>
        </div>
      </div>
    </div>
  );
}

function EscapeLeft({ game: g, remaining }) {
  const locks = (g.puzzles || []).map((p, i) => {
    const st = g.solved[i] ? 'done' : i === g.activeIndex ? 'now' : 'next';
    return (
      <div className={'lock ' + st} key={p.title}>
        <span className="lock-ico">{g.solved[i] ? '🔓' : '🔒'}</span>
        <span>{p.title}</span>
      </div>
    );
  });

  if (g.phase === 'briefing') {
    return (
      <div className="panel left">
        <div className="phase-tag">CO-OP · 10 MINUTES</div>
        <h2>Escape Table</h2>
        <p className="lead">Every player has a piece of the clues on their phone. Talk out loud. Never show your phone.</p>
        <div className="locks">{locks}</div>
        <p className="lead small">Open the room when all players are ready.</p>
      </div>
    );
  }

  if (g.phase === 'playing') {
    const cur = g.current || {};
    const low = remaining != null && remaining < 60000;
    const pct = remaining != null ? Math.max(0, Math.min(100, (remaining / g.totalMs) * 100)) : 0;
    return (
      <div className="panel left">
        <div className={'big-timer' + (low ? ' low' : '')}>{remaining != null ? fmtTime(remaining) : '—'}</div>
        <div className="bar">
          <div className="bar-fill" style={{ width: pct + '%' }} />
        </div>
        <div className="locks">{locks}</div>
        {cur.title && (
          <>
            <div className="phase-tag">
              LOCK {g.activeIndex + 1} · {cur.title.toUpperCase()}
            </div>
            <h2 className="lock-prompt">{cur.prompt}</h2>
          </>
        )}
        {cur.input === 'order' && (
          <div className="meter-text">
            Planets locked in: {cur.picksIn} / {cur.piecesTotal}
          </div>
        )}
        <div className="meter-text">Wrong tries: {g.wrongAttempts}</div>
        <p className="lead small">Read your clues out loud. Do not show your phone.</p>
      </div>
    );
  }

  const won = g.phase === 'won';
  return (
    <div className="panel left">
      <div className="phase-tag">{won ? 'ESCAPED' : 'TIME IS UP'}</div>
      <h2 className={won ? 'good' : 'bad'}>{won ? 'You escaped! 🎉' : 'The room stays locked. 🔒'}</h2>
      {won && g.timeTakenMs != null && <div className="big-timer">{fmtTime(g.timeTakenMs)}</div>}
      <div className="answers">
        {(g.answers || []).map((a) => (
          <div className="answer-row" key={a.title}>
            <span>{a.title}</span>
            <b>{a.answer}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

function BottomBar({ state, players, gameAction, startGame, backToLobby }) {
  const g = state.game;
  if (!g) return null;
  const gid = state.gameId;
  const nameOf = (id) => (players.find((p) => p.id === id) || {}).name || '?';

  if (gid === 'impostor') {
    if (g.phase === 'reveal' && !g.reveal) {
      return (
        <button className="btn" onClick={() => gameAction('skipReveal')}>
          Skip role check
        </button>
      );
    }
    if (g.phase === 'hints' || g.phase === 'discuss') {
      return (
        <button className="btn primary big" onClick={() => gameAction('startVote')}>
          Start vote now
        </button>
      );
    }
    if (g.phase === 'vote') {
      return (
        <>
          <div className="status-pill">
            {g.revote ? 'Revote… ' : 'Voting… '}
            {g.votedIn} / {g.totalPlayers} votes in
          </div>
          <button className="btn" onClick={() => gameAction('endVote')}>
            End vote now
          </button>
        </>
      );
    }
    if (g.phase === 'guess') {
      return (
        <>
          <div className="status-pill">Waiting for the impostor’s guess…</div>
          <button className="btn" onClick={() => gameAction('skipGuess')}>
            Skip guess
          </button>
        </>
      );
    }
    if (g.phase === 'reveal' && g.reveal) {
      return (
        <button className="btn primary big" onClick={() => gameAction('nextRound')}>
          Next round →
        </button>
      );
    }
    return null;
  }

  if (gid === 'clue') {
    if (g.phase === 'clue') {
      return (
        <>
          <div className="status-pill">Waiting for {nameOf(g.giverId)}’s clue…</div>
          <button className="btn" onClick={() => gameAction('skipTurn')}>
            Skip turn
          </button>
        </>
      );
    }
    if (g.phase === 'guess') {
      return (
        <>
          <div className="status-pill">Team {g.team === 'red' ? 'Red' : 'Blue'} is picking on their phones…</div>
          <button className="btn" onClick={() => gameAction('skipTurn')}>
            Skip turn
          </button>
        </>
      );
    }
    if (g.phase === 'turnResult') {
      return (
        <button className="btn primary big" onClick={() => gameAction('nextTurn')}>
          {g.turn >= g.totalTurns ? 'Final score →' : 'Next turn →'}
        </button>
      );
    }
    if (g.phase === 'over') {
      return (
        <>
          <button className="btn primary big" onClick={() => startGame('clue')}>
            Play again
          </button>
          <button className="btn" onClick={backToLobby}>
            Change game
          </button>
        </>
      );
    }
    return null;
  }

  if (gid === 'escape') {
    if (g.phase === 'briefing') {
      return (
        <button className="btn primary big" onClick={() => gameAction('begin')}>
          Open the room 🔓
        </button>
      );
    }
    if (g.phase === 'won' || g.phase === 'lost') {
      return (
        <>
          <button className="btn primary big" onClick={() => startGame('escape')}>
            Play again
          </button>
          <button className="btn" onClick={backToLobby}>
            Change game
          </button>
        </>
      );
    }
    return null;
  }

  return null;
}

export default function ScreenApp({ code: initialCode }) {
  const [state, setState] = useState(null);
  const [fatal, setFatal] = useState(null);
  const [toast, setToast] = useState(null);
  const [selected, setSelected] = useState(() => {
    try {
      const requested = new URLSearchParams(window.location.search).get('game');
      if (requested && GAMES_CATALOG.some((g) => g.id === requested)) return requested;
    } catch {}
    return 'impostor';
  });
  const [deadline, setDeadline] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [celebrate, setCelebrate] = useState([]);
  const [voteEvents, setVoteEvents] = useState([]);
  const prevVotes = useRef({});
  const prevVoteKey = useRef('');
  const socketRef = useRef(null);
  const codeRef = useRef(initialCode);
  const prevScores = useRef({});
  const prevPhase = useRef(null);
  const prevMood = useRef(null);
  const prevScareKey = useRef('');
  const [scareAt, setScareAt] = useState(0);
  const [musicOn, setMusicOn] = useState(() => {
    try {
      return localStorage.getItem('ts_music') !== 'off';
    } catch {
      return true;
    }
  });
  const [connStatus, setConnStatus] = useState('connected');
  const [driftSnap, setDriftSnap] = useState(null);
  const [driftEffects, setDriftEffects] = useState(DEFAULT_EFFECTS);
  const [driftMetrics, setDriftMetrics] = useState(null);
  const audioRef = useRef(null);
  const toastTimer = useRef(null);
  const scareTimer = useRef(null);

  useEffect(() => () => clearTimeout(scareTimer.current), []);

  useEffect(() => {
    try {
      localStorage.setItem('ts_music', musicOn ? 'on' : 'off');
    } catch {}
  }, [musicOn]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = !musicOn;
    if (musicOn) {
      const tryPlay = () => {
        if (audioRef.current) audioRef.current.play().catch(() => {});
      };
      tryPlay();
      const onGesture = () => tryPlay();
      window.addEventListener('pointerdown', onGesture);
      window.addEventListener('keydown', onGesture);
      return () => {
        window.removeEventListener('pointerdown', onGesture);
        window.removeEventListener('keydown', onGesture);
      };
    } else {
      audio.pause();
    }
  }, [musicOn]);

  useEffect(() => {
    if (musicOn && audioRef.current) {
      audioRef.current.play().catch(() => {});
    }
  }, [state, musicOn]);

  const showToast = (msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    const s = io({ reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000, reconnectionDelayMax: 5000 });
    socketRef.current = s;
    s.on('connect', () => {
      setConnStatus('connected');
      if (codeRef.current) {
        s.emit('screen:join', { code: codeRef.current }, (res) => {
          if (!res || !res.ok) setFatal((res && res.error) || 'Could not open the room.');
          else setFatal(null);
        });
      } else {
        s.emit('screen:create', {}, (res) => {
          if (res && res.ok) {
            codeRef.current = res.code;
            window.history.replaceState(null, '', '/screen/' + res.code + window.location.search);
            const params = new URLSearchParams(window.location.search);
            if (params.get('solo') === 'drift') {
              s.emit('action', { type: 'startDriftSolo', cityId: params.get('city') || 'kolkata' });
            }
          } else {
            setFatal('Could not create a room. Check that the server is running.');
          }
        });
      }
    });
    s.on('disconnect', () => setConnStatus('reconnecting'));
    s.on('connect_error', () => setConnStatus('reconnecting'));
    s.on('screen:state', (st) => {
      setState(st);
      if (st.gameId !== 'drift') { setDriftSnap(null); clearDriftNet(); }
    });
    const hudClock = { last: 0, phase: null };
    s.on('drift:snapshot', (snap) => {
      // Send each car snapshot to the 3D scene immediately (no React render).
      pushDriftNet(snap);
      // Update the HUD about 15 times per second instead of 60.
      const now = performance.now();
      const phaseChanged = snap.phase !== hudClock.phase;
      if (phaseChanged || now - hudClock.last >= 66) {
        hudClock.last = now;
        hudClock.phase = snap.phase;
        setDriftSnap(snap);
      }
    });
    const onVis = () => {
      if (document.visibilityState === 'visible' && !s.connected) s.connect();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      s.close();
    };
  }, []);

  useEffect(() => {
    const r = state && state.game ? state.game.remainingMs : null;
    if (typeof r === 'number') setDeadline(Date.now() + r);
    else setDeadline(null);
  }, [state]);

  // Weak / integrated GPUs start on the Low quality preset so driving stays smooth.
  useEffect(() => {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
      if (/intel.*(uhd|hd graphics)|swiftshader|llvmpipe|software/i.test(name)) {
        setDriftEffects((p) => (p.quality === 'high' ? { ...p, quality: 'low' } : p));
      }
    } catch (e) {
      // Keep the default quality if the GPU name cannot be read.
    }
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!state) return;
    const next = {};
    const hits = [];
    for (const p of state.players) {
      next[p.id] = p.score || 0;
      if ((p.score || 0) > (prevScores.current[p.id] || 0)) hits.push(p.id);
    }
    prevScores.current = next;
    const g = state.game;
    const ph = g ? state.gameId + ':' + g.phase : null;
    if (state.gameId === 'escape' && g && g.phase === 'won' && prevPhase.current !== 'escape:won') {
      for (const p of state.players) if (p.connected) hits.push(p.id);
    }
    prevPhase.current = ph;
    if (hits.length) {
      const t = performance.now();
      setCelebrate((c) => [...c.slice(-40), ...hits.map((id) => ({ id, t }))]);
    }

    const vKey = state.gameId + ':' + (g ? g.round : 0) + ':' + (g && g.voteSerial ? g.voteSerial : 0);
    if (vKey !== prevVoteKey.current) {
      prevVoteKey.current = vKey;
      prevVotes.current = {};
      setVoteEvents([]);
    }
    let voterIds = null;
    if (state.gameId === 'impostor' && g) {
      if (Array.isArray(g.votedIds)) voterIds = g.votedIds;
      else if (g.reveal && g.reveal.votes) voterIds = Object.keys(g.reveal.votes);
    }
    if (voterIds) {
      const added = [];
      for (const voter of voterIds) {
        if (voter && !prevVotes.current[voter]) {
          prevVotes.current[voter] = true;
          added.push({ voter });
        }
      }
      if (added.length) {
        const t = performance.now();
        setVoteEvents((ev) => [
          ...ev.slice(-11),
          ...added.map((a, i) => {
            const pl = state.players.find((p) => p.id === a.voter);
            const color = AVATARS[((pl && pl.avatar) || 0) % AVATARS.length].color;
            return { id: t + ':' + i + ':' + a.voter, ...a, color, t };
          }),
        ]);
      }
    }
  }, [state]);

  const mood = state && state.game ? state.gameId : 'lobby';
  const scareKey = state && state.game ? state.gameId + ':' + state.game.round + ':' + state.game.phase + ':' + (state.game.reveal ? 'r' : 'n') : '';
  useEffect(() => {
    if (!state) return;
    if (mood !== 'impostor') {
      clearTimeout(scareTimer.current);
      scareTimer.current = null;
    }
    let fire = false;
    if (mood === 'impostor' && prevMood.current !== 'impostor') fire = true;
    else if (mood === 'impostor' && state.game && state.game.phase === 'reveal' && !state.game.reveal && prevScareKey.current !== scareKey) fire = true;
    prevMood.current = mood;
    prevScareKey.current = scareKey;
    if (!fire) return;
    // small delay so the scary room can paint first
    clearTimeout(scareTimer.current);
    scareTimer.current = setTimeout(() => {
      scareTimer.current = null;
      setScareAt(performance.now());
    }, 900);
  }, [state, mood, scareKey]);

  const send = useCallback((type, extra = {}) => {
    return new Promise((resolve) => {
      const s = socketRef.current;
      if (!s) return resolve({ ok: false });
      s.emit('action', { type, ...extra }, (res) => {
        const r = res || { ok: false, error: 'No answer from the server.' };
        if (!r.ok && r.error) showToast(r.error);
        resolve(r);
      });
    });
  }, []);

  const gameAction = (action, extra) => send('game', { action, ...extra });
  const startGame = (gameId) => send('startGame', { gameId });
  const startDriftSolo = (cityId) => send('startDriftSolo', { cityId: cityId || 'kolkata' });

  // Keyboard driver controls during Nightline Drift solo mode.
  useEffect(() => {
    if (!state || state.gameId !== 'drift' || !state.game || !state.game.soloMode) return;
    const keys = new Set();
    const pushKeys = () => {
      const s = socketRef.current;
      if (!s) return;
      const left = keys.has('ArrowLeft') || keys.has('KeyA');
      const right = keys.has('ArrowRight') || keys.has('KeyD');
      const up = keys.has('ArrowUp') || keys.has('KeyW');
      const down = keys.has('ArrowDown') || keys.has('KeyS');
      s.emit('drift:input', {
        steer: (right ? 1 : 0) - (left ? 1 : 0),
        throttle: up ? 1 : 0,
        brake: down ? 1 : 0,
        drift: keys.has('Space'),
        boost: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      });
    };
    const onDown = (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      keys.add(e.code);
      pushKeys();
    };
    const onUp = (e) => {
      keys.delete(e.code);
      pushKeys();
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    const id = setInterval(pushKeys, 33);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      clearInterval(id);
    };
  }, [state && state.gameId, state && state.game && state.game.soloMode]);
  const backToLobby = () => {
    if (window.confirm('Close this game and go back to the lobby?')) send('backToLobby');
  };
  const createFresh = () => {
    const s = socketRef.current;
    setFatal(null);
    setState(null);
    codeRef.current = null;
    s.emit('screen:create', {}, (res) => {
      if (res && res.ok) {
        codeRef.current = res.code;
        window.history.replaceState(null, '', '/screen/' + res.code);
      }
    });
  };

  if (fatal) {
    return (
      <div className="fatal">
        <h1>TableShow</h1>
        <p>{fatal}</p>
        <button className="btn primary big" onClick={createFresh}>
          Create a new room
        </button>
      </div>
    );
  }
  if (!state) {
    return (
      <div className="fatal">
        <h1>TableShow</h1>
        <p>Connecting…</p>
        {connStatus !== 'connected' && (
          <button className="btn primary big" onClick={() => socketRef.current && socketRef.current.connect()}>
            Retry connection
          </button>
        )}
      </div>
    );
  }

  const g = state.game;
  const players = state.players;
  const remaining = deadline ? Math.max(0, deadline - now) : null;
  let activeId = null;
  let evictedId = null;
  if (g) {
    if (state.gameId === 'impostor' && g.phase === 'hints') activeId = g.order[g.hintIdx] || null;
    if (state.gameId === 'clue') activeId = g.giverId;
    if (state.gameId === 'impostor' && g.phase === 'reveal' && g.reveal && g.reveal.result) {
      evictedId = g.reveal.result.outId || null;
    }
  }
  const accent = gameTheme[state.gameId || 'lobby'];

  if (g && state.gameId === 'drift') {
    const cityId = (driftSnap && driftSnap.cityId) || g.cityId || 'kolkata';
    return (
      <div className="screen-root drift-root" style={{ '--accent': accent }}>
        <div className="stage-wrap">
          <DriftStage
            cityId={cityId}
            snapshot={driftSnap}
            initialCars={g.cars || []}
            effects={driftEffects}
            setEffects={setDriftEffects}
            onMetrics={setDriftMetrics}
            onCityChange={(nextCity) => gameAction('setCity', { cityId: nextCity })}
          />
        </div>
        <DriftHud
          g={g}
          snapshot={driftSnap}
          effects={driftEffects}
          setEffects={setDriftEffects}
          metrics={driftMetrics}
          gameAction={gameAction}
          backToLobby={() => {
            if (window.confirm('Close this race and go back to the lobby?')) send('backToLobby');
          }}
        />
        {toast && <div className="toast">{toast}</div>}
      </div>
    );
  }

  return (
    <div className={'screen-root' + (!g ? ' is-lobby' : '')} style={{ '--accent': accent }}>
      <div className={'stage-wrap' + (state.gameId === 'impostor' && g ? ' horror' : '')}>
        <Stage
          players={players}
          mood={state.gameId || 'lobby'}
          activeId={activeId}
          celebrate={celebrate}
          votes={voteEvents}
          evictedId={evictedId}
          voteRound={state.gameId + ':' + (g && g.round ? g.round : 0) + ':' + (g && g.voteSerial ? g.voteSerial : 0)}
          scareAt={scareAt}
        />
      </div>
      <audio ref={audioRef} src="/audio/mystery-loop.mp3" loop preload="auto" />
      <div className="screen-ui">
        {connStatus !== 'connected' && (
          <div className="conn-banner">
            Reconnecting to the room…
            <button className="btn small" onClick={() => socketRef.current && socketRef.current.connect()}>
              Retry
            </button>
          </div>
        )}
        <TopBar state={state} onLobby={backToLobby} musicOn={musicOn} onToggleMusic={() => setMusicOn((v) => !v)} />
        {!g && <LobbyJoin state={state} />}
        {!g && (
          <LobbyDock
            state={state}
            selected={selected}
            setSelected={setSelected}
            onStart={startGame}
            onStartDriftSolo={startDriftSolo}
          />
        )}
        {!g && <PlayerList players={players} className="ul-players-panel" />}
        {g && <GameHud state={state} remaining={remaining} />}
        {g && state.gameId === 'impostor' && <Scoreboard players={players} />}
        {g && state.gameId === 'clue' && <ClueScoreboard game={g} players={players} />}
        {g && state.gameId === 'escape' && <PlayerList players={players} title="ESCAPE CREW" max={4} />}
        <div className={'bottom' + (g ? ' noleft' : '')}>
          <BottomBar state={state} players={players} gameAction={gameAction} startGame={startGame} backToLobby={backToLobby} />
        </div>
        {toast && <div className="toast">{toast}</div>}
      </div>
    </div>
  );
}
