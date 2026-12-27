import { useState } from 'react';

const GAME_PREVIEW = [
  { icon: '🕵️', name: 'Impostor', text: 'One player has no word. Blend in, or catch them.', tone: 'violet' },
  { icon: '🧩', name: 'One-Word Clue', text: '2 vs 2 teams. One clue word. One guess.', tone: 'sky' },
  { icon: '🔐', name: 'Escape Table', text: 'One team. Three locks. Ten minutes.', tone: 'amber' },
];

const STEPS = [
  { n: '1', icon: '📺', title: 'Open the big screen', text: 'Put it on a TV, laptop or tablet.' },
  { n: '2', icon: '📱', title: 'Join from phones', text: 'Scan the QR or type the room code.' },
  { n: '3', icon: '🎮', title: 'Pick and play', text: 'No app. No login. Just start.' },
];

export default function Landing() {
  const [code, setCode] = useState('');
  const clean = code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5);
  const join = () => {
    if (clean.length === 5) window.location.href = '/play/' + clean;
  };

  return (
    <div className="landing">
      <div className="blob b1" />
      <div className="blob b2" />
      <div className="blob b3" />
      <div className="landing-inner">
        <div className="eyebrow">BIG SCREEN + YOUR PHONE</div>
        <h1 className="title">TableShow</h1>
        <p className="sub">
          Your TV is the stage. Your phone is the controller. No app. No login. Just scan and play.
        </p>

        <div className="landing-chips">
          <span className="lchip">✨ Free to play</span>
          <span className="lchip">📱 No app install</span>
          <span className="lchip">🔓 No login</span>
          <span className="lchip">👥 2–12 players</span>
        </div>

        <div className="landing-cards">
          <div className="card host-card">
            <div className="card-emoji">📺</div>
            <h2>Host a game</h2>
            <p>Open this on a TV, laptop or tablet. We make a room code and a QR code for your friends.</p>
            <a className="btn primary big" href="/screen">
              Open the big screen →
            </a>
          </div>

          <div className="card join-card">
            <div className="card-emoji">📱</div>
            <h2>Join a game</h2>
            <p>Type the 5-letter room code from the big screen.</p>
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
            <button className="btn primary big" disabled={clean.length !== 5} onClick={join}>
              Join room
            </button>
          </div>
        </div>

        <div className="steps">
          {STEPS.map((s) => (
            <div className="step" key={s.n}>
              <span className="step-n">{s.n}</span>
              <div>
                <b>
                  {s.icon} {s.title}
                </b>
                <small>{s.text}</small>
              </div>
            </div>
          ))}
        </div>

        <div className="games-head">
          <span className="games-line" />
          <span>THREE GAMES. ONE SCREEN.</span>
          <span className="games-line" />
        </div>
        <div className="game-strip">
          {GAME_PREVIEW.map((g) => (
            <div className="gs" key={g.name}>
              <span className={'gs-ico ' + g.tone}>{g.icon}</span>
              <div>
                <b>{g.name}</b>
                <small>{g.text}</small>
              </div>
            </div>
          ))}
        </div>

        <p className="landing-foot">Scan the QR on the big screen to join. No install. No account.</p>
      </div>
    </div>
  );
}
