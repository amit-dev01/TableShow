import { lazy, Suspense, useRef, useState } from 'react';

const PartyShapes = lazy(() => import('./PartyShapes.jsx'));

const GAMES = [
  {
    name: 'Impostor',
    tone: 'coral',
    players: '3–12 players',
    text: 'One player has no word. Talk it out, blend in, and catch the trickster.',
  },
  {
    name: 'One-Word Clue',
    tone: 'yellow',
    players: '4–8 players · 2 teams',
    text: 'Give one clue word. Your team gets one guess. Keep it clever and quick.',
  },
  {
    name: 'Escape Table',
    tone: 'purple',
    players: '3–4 players · 10 min',
    text: 'Work as a team. Solve three locks together before the time runs out.',
  },
  {
    name: 'NEON KAIDO',
    tone: 'coral',
    players: '1 player · 3D WebGPU / Desktop',
    text: 'Open-world cyberpunk street driving and racing right in your browser.',
    href: '/neon-kaido/',
  },
];

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="8" fill="#ece7ff" />
      <path d="M4.6 8.3l2.2 2.2 4.6-4.8" fill="none" stroke="#6544e8" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="7.2" fill="currentColor" />
      <path d="M8 4.4v4.4" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="8" cy="11.4" r="1" fill="#fff" />
    </svg>
  );
}

function TvArt() {
  return (
    <svg viewBox="0 0 260 172" aria-hidden="true" focusable="false">
      <rect x="18" y="8" width="224" height="140" rx="22" fill="rgba(255,255,255,.18)" />
      <rect x="32" y="22" width="196" height="112" rx="14" fill="#ffffff" />
      <circle cx="130" cy="78" r="27" fill="#6544e8" />
      <path d="M121 65l23 13-23 13z" fill="#ffffff" />
      <rect x="102" y="144" width="56" height="9" rx="4.5" fill="rgba(255,255,255,.55)" />
      <rect x="78" y="155" width="104" height="12" rx="6" fill="rgba(255,255,255,.38)" />
      <circle cx="26" cy="140" r="6" fill="#ffc93c" />
      <circle cx="238" cy="30" r="7" fill="#ff6b5b" />
      <path d="M226 148l10 6-10 6z" fill="#ffc93c" opacity=".9" />
    </svg>
  );
}

function ImpostorArt() {
  return (
    <svg viewBox="0 0 170 100" aria-hidden="true" focusable="false">
      <path d="M8 50C8 27 38 15 85 15s77 12 77 35c0 19-21 29-44 29-15 0-21-10-33-10s-18 10-33 10C29 79 8 69 8 50z" fill="#1f1a4f" />
      <circle cx="58" cy="50" r="12" fill="#ffe7e2" />
      <circle cx="112" cy="50" r="12" fill="#ffe7e2" />
      <circle cx="60" cy="52" r="5.5" fill="#1f1a4f" />
      <circle cx="110" cy="52" r="5.5" fill="#1f1a4f" />
    </svg>
  );
}

function ClueArt() {
  return (
    <svg viewBox="0 0 170 100" aria-hidden="true" focusable="false">
      <rect x="10" y="14" width="92" height="56" rx="18" fill="#ffc93c" />
      <path d="M30 68l-8 20 26-16z" fill="#ffc93c" />
      <circle cx="38" cy="42" r="5" fill="#1f1a4f" />
      <circle cx="56" cy="42" r="5" fill="#1f1a4f" />
      <circle cx="74" cy="42" r="5" fill="#1f1a4f" />
      <rect x="74" y="34" width="86" height="50" rx="16" fill="#1f1a4f" />
      <path d="M136 82l8 14-22-12z" fill="#1f1a4f" />
      <rect x="90" y="50" width="54" height="6" rx="3" fill="#fff3cd" />
      <rect x="90" y="62" width="34" height="6" rx="3" fill="#fff3cd" opacity=".75" />
    </svg>
  );
}

function EscapeArt() {
  return (
    <svg viewBox="0 0 170 100" aria-hidden="true" focusable="false">
      <path d="M65 44V32a20 20 0 0140 0v12" fill="none" stroke="#6544e8" strokeWidth="11" strokeLinecap="round" />
      <rect x="50" y="40" width="70" height="54" rx="15" fill="#1f1a4f" />
      <circle cx="85" cy="63" r="7" fill="#ece7ff" />
      <rect x="81.5" y="65" width="7" height="15" rx="3.5" fill="#ece7ff" />
      <circle cx="30" cy="30" r="6" fill="#ffc93c" />
      <circle cx="142" cy="76" r="5" fill="#ff6b5b" />
    </svg>
  );
}

function StepTvIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="5" y="8" width="38" height="26" rx="6" />
      <path d="M17 41h14M24 34v7" />
      <path d="M20 16.5l10 4.5-10 4.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}

function StepPhoneIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="14" y="4" width="20" height="40" rx="6" />
      <path d="M21 37h6" />
      <rect x="19" y="12" width="4" height="4" fill="currentColor" stroke="none" />
      <rect x="25" y="12" width="4" height="4" fill="currentColor" stroke="none" />
      <rect x="19" y="18" width="4" height="4" fill="currentColor" stroke="none" />
      <rect x="25" y="18" width="4" height="4" fill="currentColor" stroke="none" />
    </svg>
  );
}

function StepPadIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="4" y="15" width="40" height="21" rx="10.5" />
      <path d="M14 21v8M10 25h8" />
      <circle cx="31" cy="23" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="36" cy="28" r="2.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

function NeonArt() {
  return (
    <svg viewBox="0 0 170 100" aria-hidden="true" focusable="false">
      <rect x="18" y="54" width="134" height="24" rx="10" fill="#1f1a4f" />
      <path d="M40 56l16-20h58l18 20z" fill="#1f1a4f" />
      <path d="M48 54l12-14h48l14 14z" fill="#5ef6ff" opacity=".8" />
      <circle cx="48" cy="78" r="11" fill="#0f1224" stroke="#fcee0a" strokeWidth="4" />
      <circle cx="122" cy="78" r="11" fill="#0f1224" stroke="#fcee0a" strokeWidth="4" />
      <rect x="136" y="61" width="16" height="6" rx="3" fill="#ff6158" />
      <rect x="18" y="61" width="14" height="6" rx="3" fill="#5ef6ff" />
    </svg>
  );
}

function GameArt({ name }) {
  if (name === 'Impostor') return <ImpostorArt />;
  if (name === 'One-Word Clue') return <ClueArt />;
  if (name === 'NEON KAIDO') return <NeonArt />;
  return <EscapeArt />;
}

export default function Landing() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  function handleChange(e) {
    const raw = e.target.value.toUpperCase();
    const letters = raw.replace(/[^A-Z]/g, '').slice(0, 5);
    setCode(letters);
    if (/[^A-Z\s]/.test(raw)) {
      setError('Letters only. Numbers and symbols are not part of the code.');
    } else {
      setError('');
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (code.length !== 5) {
      setError(
        code.length === 0
          ? 'Type the 5-letter room code from the big screen.'
          : `The room code has 5 letters. Add ${5 - code.length} more.`
      );
      if (inputRef.current) inputRef.current.focus();
      return;
    }
    setError('');
    window.location.href = '/play/' + code;
  }

  return (
    <div className="landing v4">
      <div className="v4-bg" aria-hidden="true">
        <span className="v4-blob b1" />
        <span className="v4-blob b2" />
        <span className="v4-blob b3" />
        <span className="v4-dots" />
        <span className="v4-shape s1" />
        <span className="v4-shape s2" />
        <span className="v4-shape s3" />
        <span className="v4-shape s4" />
      </div>

      <div className="v4-side3d" aria-hidden="true">
        <Suspense fallback={null}>
          <PartyShapes />
        </Suspense>
      </div>

      <header className="v4-top">
        <a className="v4-logo" href="/">
          <span className="v4-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" focusable="false">
              <path d="M8 5.5v13l11-6.5z" fill="#fff" />
            </svg>
          </span>
          TableShow
        </a>
        <ul className="v4-chips" aria-label="Good to know">
          <li><CheckIcon /> Free to play</li>
          <li><CheckIcon /> No install</li>
          <li><CheckIcon /> No login</li>
        </ul>
      </header>

      <main className="v4-main">
        <section className="v4-hero">
          <span className="v4-badge">
            <span className="v4-badge-dots" aria-hidden="true"><i /><i /><i /></span>
            Big screen + your phone
          </span>
          <h1 className="v4-title">
            Game night starts on <span className="v4-hl">the big screen</span><span className="v4-dot">.</span>
          </h1>
          <p className="v4-sub">
            TableShow turns your TV and your friends&#39; phones into a party game.
            Free to play, with no install and no login.
          </p>
        </section>

        <section className="v4-actions" aria-label="Start a game">
          <article className="v4-card v4-host">
            <div className="v4-host-art"><TvArt /></div>
            <span className="v4-kicker">FOR THE BIG SCREEN</span>
            <h2>Host a game</h2>
            <p>Open this page on a TV, laptop or tablet. We make a room code and a QR code for your friends.</p>
            <a className="v4-btn v4-btn-white" href="/screen">
              Open the big screen <span aria-hidden="true">→</span>
            </a>
          </article>

          <article className="v4-card v4-join">
            <span className="v4-kicker">ON YOUR PHONE</span>
            <h2>Join a game</h2>
            <p>Type the room code from the big screen.</p>
            <form className="v4-form" onSubmit={handleSubmit} noValidate>
              <label className="v4-label" htmlFor="room-code">Room code</label>
              <div className={`v4-input-wrap${error ? ' has-error' : ''}`}>
                <input
                  ref={inputRef}
                  id="room-code"
                  className="v4-input"
                  value={code}
                  onChange={handleChange}
                  placeholder="ABCDE"
                  maxLength={8}
                  autoCapitalize="characters"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  inputMode="text"
                  aria-required="true"
                  aria-invalid={error ? 'true' : undefined}
                  aria-describedby="room-code-help"
                />
              </div>
              <div id="room-code-help" className="v4-help" aria-live="polite">
                {error ? (
                  <span className="v4-error"><AlertIcon /> {error}</span>
                ) : (
                  <span>5 letters, no numbers. You can also scan the QR code on the screen.</span>
                )}
              </div>
              <button type="submit" className="v4-btn v4-btn-coral">
                Join game <span aria-hidden="true">→</span>
              </button>
            </form>
          </article>
        </section>

        <section className="v4-games" aria-labelledby="v4-games-title">
          <div className="v4-sec-head">
            <span className="v4-kicker">PICK A GAME</span>
            <h2 id="v4-games-title">Four ways to play</h2>
          </div>
          <div className="v4-game-grid">
            {GAMES.map((g) => (
              <article className={`v4-game tone-${g.tone}`} key={g.name}>
                <div className="v4-game-art"><GameArt name={g.name} /></div>
                <div className="v4-game-body">
                  <span className="v4-players">{g.players}</span>
                  <h3>{g.name}</h3>
                  <p>{g.text}</p>
                  {g.href && (
                    <a className="v4-btn v4-btn-coral" href={g.href} style={{ marginTop: 12, display: 'inline-flex' }}>
                      Play NEON KAIDO <span aria-hidden="true">→</span>
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="v4-how" aria-labelledby="v4-how-title">
          <div className="v4-sec-head">
            <span className="v4-kicker">HOW IT WORKS</span>
            <h2 id="v4-how-title">Three steps to play</h2>
          </div>
          <ol className="v4-steps">
            <li>
              <span className="v4-step-num" aria-hidden="true">1</span>
              <div className="v4-step-art step-purple"><StepTvIcon /></div>
              <h3>Open the big screen</h3>
              <p>On a TV, laptop or tablet. A room code and QR code appear.</p>
            </li>
            <li>
              <span className="v4-step-num" aria-hidden="true">2</span>
              <div className="v4-step-art step-coral"><StepPhoneIcon /></div>
              <h3>Join from your phone</h3>
              <p>Scan the QR code or type the 5-letter room code.</p>
            </li>
            <li>
              <span className="v4-step-num" aria-hidden="true">3</span>
              <div className="v4-step-art step-yellow"><StepPadIcon /></div>
              <h3>Pick a game and play</h3>
              <p>Impostor, One-Word Clue or Escape Table. No app, no login.</p>
            </li>
          </ol>
        </section>
      </main>

      <footer className="v4-foot">
        <b>TableShow</b>
        <span>Free party games for the big screen and your phone.</span>
      </footer>
    </div>
  );
}
