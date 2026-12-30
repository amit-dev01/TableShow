import { useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORIES, GAMES_CATALOG } from './catalog.js';
import { GameArt } from './GameArt.jsx';
import './games-hub.css';

const PLAYER_FILTERS = [
  { id: 'any', label: 'Any' },
  { id: '1-2', label: '1–2' },
  { id: '3-4', label: '3–4' },
  { id: '4+', label: '4+' },
];

const TONE_LABELS = {
  neon: '3D Open World',
  amber: '3D Racing',
  coral: 'Social Deduction',
  yellow: 'Teams & Word Play',
  purple: 'Co-op Escape',
};

function matchesPlayerFilter(game, filterId) {
  if (filterId === 'any') return true;
  const min = Number(game.minPlayers ?? 1);
  const max = Number(game.maxPlayers ?? 12);
  if (filterId === '1-2') return min <= 2 && max >= 1;
  if (filterId === '3-4') return min <= 4 && max >= 3;
  if (filterId === '4+') return max >= 4;
  return true;
}

function normalizeHowTo(howTo) {
  if (Array.isArray(howTo) && howTo.length > 0) {
    return howTo.map((step) =>
      typeof step === 'string' ? step : step?.text || step?.title || String(step)
    );
  }
  return [
    'Open the big screen or launch directly on your TV or laptop.',
    'Friends join from their phones using the room code or QR.',
    'Follow the prompts on screen and start playing together.',
  ];
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true" focusable="false">
      <circle cx="9" cy="9" r="5.8" stroke="currentColor" strokeWidth="1.8" />
      <path d="M13.5 13.5L17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" aria-hidden="true" focusable="false">
      <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true" focusable="false">
      <path d="M3.2 8h9.6M9 4.2L12.8 8 9 11.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function BookIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6.3" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 7.2v3.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="8" cy="5.1" r="0.85" fill="currentColor" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true" focusable="false">
      <circle cx="6" cy="5.5" r="2.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M2.2 12.6c.4-2 1.9-3.1 3.8-3.1s3.4 1.1 3.8 3.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="11.2" cy="6.2" r="1.7" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10.5 9.9c1.5.2 2.7 1.1 3.2 2.7" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6.1" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 4.7v3.5l2.3 1.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PlayMark() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path d="M8 5.4v13.2L19 12z" fill="#fff" />
    </svg>
  );
}

export default function GamesHub() {
  const [category, setCategory] = useState('all');
  const [playerFilter, setPlayerFilter] = useState('any');
  const [query, setQuery] = useState('');
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [guideGame, setGuideGame] = useState(null);

  const joinInputRef = useRef(null);
  const lastTriggerRef = useRef(null);

  const featuredGame = useMemo(
    () => GAMES_CATALOG.find((g) => g.featured) || GAMES_CATALOG[0],
    []
  );

  const filteredGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GAMES_CATALOG.filter((game) => {
      if (category !== 'all' && game.category !== category) return false;
      if (!matchesPlayerFilter(game, playerFilter)) return false;
      if (!q) return true;
      const haystack = [
        game.name,
        game.tagline,
        game.description,
        game.playersLabel,
        game.duration,
        game.category,
        ...(Array.isArray(game.tags) ? game.tags : []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [category, playerFilter, query]);

  const isFiltered = category !== 'all' || playerFilter !== 'any' || query.trim() !== '';

  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Games — TableShow Arcade';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  useEffect(() => {
    if (!joinOpen && !guideGame) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        setJoinOpen(false);
        setGuideGame(null);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    if (joinOpen) {
      requestAnimationFrame(() => {
        if (joinInputRef.current) joinInputRef.current.focus();
      });
    }
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      if (lastTriggerRef.current && typeof lastTriggerRef.current.focus === 'function') {
        lastTriggerRef.current.focus();
        lastTriggerRef.current = null;
      }
    };
  }, [joinOpen, guideGame]);

  function openJoin(e) {
    lastTriggerRef.current = e?.currentTarget || null;
    setJoinError('');
    setJoinOpen(true);
  }

  function openGuide(game, e) {
    lastTriggerRef.current = e?.currentTarget || null;
    setGuideGame(game);
  }

  function handleJoinChange(e) {
    const raw = e.target.value.toUpperCase();
    const cleaned = raw.replace(/[^A-Z]/g, '').slice(0, 5);
    setJoinCode(cleaned);
    if (/[^A-Z\s]/.test(raw)) {
      setJoinError('Letters only — room codes use 5 characters from A to Z.');
    } else {
      setJoinError('');
    }
  }

  function handleJoinSubmit(e) {
    e.preventDefault();
    if (joinCode.length !== 5) {
      setJoinError(
        joinCode.length === 0
          ? 'Enter the 5-letter room code shown on the big screen.'
          : `Add ${5 - joinCode.length} more letter${5 - joinCode.length === 1 ? '' : 's'} to join.`
      );
      if (joinInputRef.current) joinInputRef.current.focus();
      return;
    }
    setJoinError('');
    window.location.href = `/play/${joinCode}`;
  }

  function resetFilters() {
    setCategory('all');
    setPlayerFilter('any');
    setQuery('');
  }

  const countLabel = `${filteredGames.length} game${filteredGames.length === 1 ? '' : 's'}`;

  return (
    <div className="games-hub">
      <div className="gh-ambient" aria-hidden="true">
        <span className="gh-orb gh-orb-cyan" />
        <span className="gh-orb gh-orb-violet" />
        <span className="gh-orb gh-orb-coral" />
        <span className="gh-grid-mesh" />
      </div>

      <header className="gh-nav">
        <div className="gh-nav-inner">
          <a className="gh-brand" href="/">
            <span className="gh-brand-mark" aria-hidden="true">
              <PlayMark />
            </span>
            <span className="gh-brand-name">TableShow</span>
          </a>

          <nav className="gh-nav-links" aria-label="Primary">
            <a className="gh-nav-pill is-active" href="/games" aria-current="page">
              <span className="gh-live-dot" aria-hidden="true" />
              Games
            </a>
            <a className="gh-nav-link" href="/screen">
              Host Room
            </a>
            <button type="button" className="gh-nav-join" onClick={openJoin}>
              Join
            </button>
          </nav>
        </div>
      </header>

      <main className="gh-main">
        {featuredGame && (
          <section className="gh-hero" aria-labelledby="gh-hero-title">
            <div className="gh-hero-glow" aria-hidden="true" />
            <div className="gh-hero-art" aria-hidden="true">
              <GameArt id={featuredGame.id} className="gh-hero-svg" />
            </div>

            <div className="gh-hero-copy">
              <div className="gh-hero-eyebrow">
                <span className="gh-eyebrow-dot" aria-hidden="true" />
                <span>FEATURED</span>
                <span className="gh-sep" aria-hidden="true">·</span>
                <span>3D OPEN WORLD</span>
                <span className="gh-sep" aria-hidden="true">·</span>
                <span>{String(featuredGame.playersLabel || '1–2 PLAYERS').toUpperCase()}</span>
              </div>

              <h1 id="gh-hero-title" className="gh-hero-title">
                {featuredGame.name}
              </h1>

              <p className="gh-hero-pitch">
                {featuredGame.description || featuredGame.tagline}
              </p>

              <div className="gh-hero-actions">
                <a className="gh-btn gh-btn-neon" href={featuredGame.launchHref}>
                  <span>Play 2P Co-op (Phones + QR)</span>
                  <ArrowRightIcon />
                </a>
                {featuredGame.soloHref && (
                  <a className="gh-btn gh-btn-glass" href={featuredGame.soloHref}>
                    <span>Play Solo (Desktop)</span>
                  </a>
                )}
                <button
                  type="button"
                  className="gh-btn gh-btn-ghost"
                  onClick={(e) => openGuide(featuredGame, e)}
                >
                  <BookIcon />
                  <span>How to play</span>
                </button>
              </div>

              {Array.isArray(featuredGame.tags) && featuredGame.tags.length > 0 && (
                <ul className="gh-hero-tags" aria-label="Featured highlights">
                  {featuredGame.tags.map((tag) => (
                    <li key={tag}>{tag}</li>
                  ))}
                  <li>Zero install</li>
                </ul>
              )}
            </div>
          </section>
        )}

        <section className="gh-catalog" aria-labelledby="gh-catalog-heading">
          <div className="gh-section-head">
            <div>
              <span className="gh-kicker">UNIFIED ARCADE</span>
              <h2 id="gh-catalog-heading" className="gh-section-title">
                All games, one room
              </h2>
            </div>
            <p className="gh-section-note">
              Every 3D drive and living-room party classic — launch instantly in your browser.
            </p>
          </div>

          <div className="gh-discover" role="region" aria-label="Filter games">
            <div className="gh-cats" role="group" aria-label="Category filter">
              {CATEGORIES.map((cat) => {
                const active = category === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`gh-cat-pill${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setCategory(cat.id)}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            <div className="gh-controls">
              <div className="gh-players" role="group" aria-label="Player count filter">
                <span className="gh-control-label">Players</span>
                <div className="gh-segmented">
                  {PLAYER_FILTERS.map((pf) => {
                    const active = playerFilter === pf.id;
                    return (
                      <button
                        key={pf.id}
                        type="button"
                        className={`gh-seg-btn${active ? ' is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => setPlayerFilter(pf.id)}
                      >
                        {pf.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="gh-search">
                <span className="gh-sr-only">Search games</span>
                <SearchIcon />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search games or tags…"
                  autoComplete="off"
                  spellCheck={false}
                />
                {query && (
                  <button
                    type="button"
                    className="gh-search-clear"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                  >
                    <CloseIcon />
                  </button>
                )}
              </label>

              <span className="gh-count" aria-live="polite">
                {countLabel}
              </span>
            </div>
          </div>

          {filteredGames.length === 0 ? (
            <div className="gh-empty">
              <div className="gh-empty-orb" aria-hidden="true" />
              <h3>No games match those filters</h3>
              <p>Try broadening your player count, switching categories, or clearing the search term.</p>
              <button type="button" className="gh-btn gh-btn-light" onClick={resetFilters}>
                Reset filters
              </button>
            </div>
          ) : (
            <div className={`gh-grid${!isFiltered && filteredGames.length === 5 ? ' is-bento' : ''}`}>
              {filteredGames.map((game, index) => {
                const isWide = !isFiltered && filteredGames.length === 5 && Boolean(game.featured);
                const indexCode = String(index + 1).padStart(2, '0');
                const toneLabel = TONE_LABELS[game.tone] || 'Arcade';
                return (
                  <article
                    key={game.id}
                    className={`gh-card gh-tone-${game.tone || 'purple'}${isWide ? ' is-wide' : ''}`}
                  >
                    <div className="gh-card-art">
                      <GameArt id={game.id} className="gh-card-svg" />
                      <div className="gh-card-art-scrim" aria-hidden="true" />
                      <div className="gh-card-badges">
                        <span className="gh-glass-badge">
                          <UsersIcon />
                          <span>{game.playersLabel}</span>
                        </span>
                        <span className="gh-glass-badge">
                          <ClockIcon />
                          <span>{game.duration}</span>
                        </span>
                      </div>
                      <span className="gh-card-genre">{toneLabel}</span>
                    </div>

                    <div className="gh-card-body">
                      <div className="gh-card-title-row">
                        <h3>{game.name}</h3>
                        <span className="gh-card-idx" aria-hidden="true">{indexCode}</span>
                      </div>

                      <p className="gh-card-tagline">{game.tagline}</p>

                      {Array.isArray(game.tags) && game.tags.length > 0 && (
                        <ul className="gh-card-tags" aria-label={`${game.name} tags`}>
                          {game.tags.slice(0, 3).map((tag) => (
                            <li key={tag}>{tag}</li>
                          ))}
                        </ul>
                      )}

                      <div className="gh-card-actions">
                        <a className="gh-btn gh-btn-card-primary" href={game.launchHref}>
                          <span>Host / Play</span>
                          <ArrowRightIcon />
                        </a>
                        {game.soloHref && (
                          <a className="gh-btn gh-btn-card-secondary" href={game.soloHref}>
                            Solo
                          </a>
                        )}
                        <button
                          type="button"
                          className="gh-btn gh-btn-card-ghost"
                          onClick={(e) => openGuide(game, e)}
                          aria-label={`How to play ${game.name}`}
                        >
                          <BookIcon />
                          <span>How to play</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="gh-how" aria-labelledby="gh-how-title">
          <div className="gh-section-head">
            <div>
              <span className="gh-kicker">HOW A ROOM WORKS</span>
              <h2 id="gh-how-title" className="gh-section-title">
                One code. All five games.
              </h2>
            </div>
            <p className="gh-section-note">
              No new room and no new QR code. Pick a game on the big screen, then swap whenever the table wants something new.
            </p>
          </div>
          <ol className="gh-flow">
            <li className="gh-flow-step">
              <span className="gh-flow-num">01</span>
              <h3>Open the big screen</h3>
              <p>Use a TV, laptop or tablet. TableShow makes a 5-letter room code and a QR code.</p>
            </li>
            <li className="gh-flow-step">
              <span className="gh-flow-num">02</span>
              <h3>Phones join the room</h3>
              <p>Everyone scans the QR or types the code. Each phone becomes a player pad for every game.</p>
            </li>
            <li className="gh-flow-step">
              <span className="gh-flow-num">03</span>
              <h3>Pick any game, swap anytime</h3>
              <p>All five games stay listed in the lobby and on your phone, even after you join the room.</p>
            </li>
          </ol>
        </section>

        <section className="gh-cta-strip" aria-labelledby="gh-cta-title">
          <div className="gh-cta-content">
            <span className="gh-kicker">ONE ROOM · EVERY GAME</span>
            <h2 id="gh-cta-title">Already have friends in the room?</h2>
            <p>
              Keep your crew connected on a single 5-letter code and swap between 3D rides and party classics anytime.
            </p>
          </div>
          <div className="gh-cta-actions">
            <a className="gh-btn gh-btn-light" href="/screen">
              <span>Open big screen</span>
              <ArrowRightIcon />
            </a>
            <a className="gh-btn gh-btn-glass" href="/">
              Back to home
            </a>
          </div>
        </section>
      </main>

      <footer className="gh-footer">
        <div className="gh-footer-inner">
          <div className="gh-footer-brand">
            <strong>TableShow</strong>
            <span>Free browser party games &amp; 3D co-op — no install, no login.</span>
          </div>
          <div className="gh-footer-links">
            <a href="/">Home</a>
            <a href="/games">Games</a>
            <a href="/screen">Host Room</a>
          </div>
        </div>
      </footer>

      {joinOpen && (
        <div
          className="gh-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setJoinOpen(false);
          }}
        >
          <div
            className="gh-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="gh-join-title"
          >
            <div className="gh-modal-head">
              <div>
                <span className="gh-kicker">PHONE CONTROLLER</span>
                <h2 id="gh-join-title">Join a room</h2>
              </div>
              <button
                type="button"
                className="gh-icon-close"
                onClick={() => setJoinOpen(false)}
                aria-label="Close join dialog"
              >
                <CloseIcon />
              </button>
            </div>

            <p className="gh-modal-sub">
              Type the 5-letter room code shown on the big screen to hop right in.
            </p>

            <form className="gh-join-form" onSubmit={handleJoinSubmit} noValidate>
              <label className="gh-sr-only" htmlFor="gh-room-code">
                5-letter room code
              </label>
              <input
                ref={joinInputRef}
                id="gh-room-code"
                className={`gh-code-input${joinError ? ' has-error' : ''}`}
                value={joinCode}
                onChange={handleJoinChange}
                placeholder="ABCDE"
                maxLength={8}
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                inputMode="text"
                aria-invalid={joinError ? 'true' : undefined}
                aria-describedby="gh-room-error"
              />
              <div id="gh-room-error" className="gh-join-help" aria-live="polite">
                {joinError ? (
                  <span className="gh-join-error">{joinError}</span>
                ) : (
                  <span>5 letters (A–Z). No numbers or spaces needed.</span>
                )}
              </div>
              <button type="submit" className="gh-btn gh-btn-light gh-btn-full">
                <span>Join room</span>
                <ArrowRightIcon />
              </button>
            </form>
          </div>
        </div>
      )}

      {guideGame && (
        <div
          className="gh-modal-backdrop gh-sheet-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setGuideGame(null);
          }}
        >
          <div
            className={`gh-sheet gh-tone-${guideGame.tone || 'purple'}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="gh-sheet-title"
          >
            <div className="gh-sheet-art">
              <GameArt id={guideGame.id} className="gh-sheet-svg" />
              <div className="gh-sheet-scrim" aria-hidden="true" />
              <button
                type="button"
                className="gh-icon-close gh-sheet-close"
                onClick={() => setGuideGame(null)}
                aria-label="Close how to play"
              >
                <CloseIcon />
              </button>
              <div className="gh-sheet-badges">
                <span className="gh-glass-badge">
                  <UsersIcon />
                  <span>{guideGame.playersLabel}</span>
                </span>
                <span className="gh-glass-badge">
                  <ClockIcon />
                  <span>{guideGame.duration}</span>
                </span>
              </div>
            </div>

            <div className="gh-sheet-body">
              <span className="gh-kicker">HOW TO PLAY · {TONE_LABELS[guideGame.tone] || 'ARCADE'}</span>
              <h2 id="gh-sheet-title">{guideGame.name}</h2>
              <p className="gh-sheet-desc">{guideGame.description || guideGame.tagline}</p>

              <ol className="gh-steps">
                {normalizeHowTo(guideGame.howTo).map((step, i) => (
                  <li key={`${guideGame.id}-step-${i}`}>
                    <span className="gh-step-idx" aria-hidden="true">{i + 1}</span>
                    <span className="gh-step-text">{step}</span>
                  </li>
                ))}
              </ol>

              <div className="gh-sheet-actions">
                <a className="gh-btn gh-btn-light" href={guideGame.launchHref}>
                  <span>{guideGame.featured ? 'Play 2P Co-op (Phones + QR)' : `Host / Play ${guideGame.name}`}</span>
                  <ArrowRightIcon />
                </a>
                {guideGame.soloHref && (
                  <a className="gh-btn gh-btn-glass" href={guideGame.soloHref}>
                    Play Solo
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
