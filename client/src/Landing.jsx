import { useState } from 'react';

const GAMES = [
  { n: '01', name: 'Impostor', meta: '3–10 players', text: 'One player has no word. Blend in, or catch them.' },
  { n: '02', name: 'One-Word Clue', meta: '4 players', text: 'One clue word. One guess. Two teams.' },
  { n: '03', name: 'Escape Table', meta: '2–4 players', text: 'One team. Three locks. Ten minutes.' },
];

const STEPS = [
  { n: '01', title: 'Open the big screen', text: 'On a TV, laptop or tablet.' },
  { n: '02', title: 'Join from your phone', text: 'Scan the QR or type the room code.' },
  { n: '03', title: 'Pick a game and play', text: 'No app. No login.' },
];

function ScreenIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="4" width="19" height="12.5" rx="2" />
      <path d="M8 20h8M12 16.5V20" />
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M11 18.5h2" />
    </svg>
  );
}

export default function Landing() {
  const [code, setCode] = useState('');
  const clean = code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
  const join = () => {
    if (clean.length === 5) window.location.href = '/play/' + clean;
  };

  return (
    <div className="landing">
      <div className="landing-glow" />
      <div className="landing-noise" />

      <header className="l-top">
        <a className="l-logo" href="/">
          <span className="l-mark" />
          TableShow
        </a>
        <div className="l-topmeta">Free party games · No install · No login</div>
      </header>

      <main className="l-main">
        <section className="l-hero">
          <div className="eyebrow">BIG SCREEN + YOUR PHONE</div>
          <h1 className="title">
            <span>Table</span>
            <em>Show</em>
          </h1>
          <p className="sub">
            Your TV is the stage. Your phone is the controller. Scan, join, and play together in seconds.
          </p>

          <ol className="l-steps">
            {STEPS.map((s) => (
              <li key={s.n}>
                <span className="l-step-n">{s.n}</span>
                <div>
                  <b>{s.title}</b>
                  <small>{s.text}</small>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <aside className="l-panel">
          <div className="l-panel-head">
            <span>START A GAME</span>
            <span className="l-panel-dot" />
          </div>

          <div className="l-block">
            <div className="l-block-top">
              <span className="l-ico">
                <ScreenIcon />
              </span>
              <div>
                <h2>Host a game</h2>
                <p>Open on a TV, laptop or tablet. You get a room code and a QR code.</p>
              </div>
            </div>
            <a className="l-btn l-btn-solid" href="/screen">
              Open the big screen <span aria-hidden="true">→</span>
            </a>
          </div>

          <div className="l-divider">
            <span>or join with a code</span>
          </div>

          <div className="l-block">
            <div className="l-block-top">
              <span className="l-ico">
                <PhoneIcon />
              </span>
              <div>
                <h2>Join a game</h2>
                <p>Type the 5-letter room code from the big screen.</p>
              </div>
            </div>
            <div className="l-join-row">
              <input
                className="input code-input"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="ABCDE"
                maxLength={5}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                aria-label="Room code"
                onKeyDown={(e) => e.key === 'Enter' && join()}
              />
              <button className="l-btn l-btn-outline" disabled={clean.length !== 5} onClick={join}>
                Join
              </button>
            </div>
          </div>

          <div className="l-lineup">
            <div className="l-lineup-head">
              <span>TONIGHT&#39;S LINE-UP</span>
              <span>3 GAMES</span>
            </div>
            {GAMES.map((g) => (
              <div className="l-game" key={g.name}>
                <span className="l-game-n">{g.n}</span>
                <div className="l-game-body">
                  <div className="l-game-top">
                    <b>{g.name}</b>
                    <span>{g.meta}</span>
                  </div>
                  <p>{g.text}</p>
                </div>
              </div>
            ))}
          </div>
        </aside>
      </main>
    </div>
  );
}
