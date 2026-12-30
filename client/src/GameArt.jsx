import { useId } from 'react';

function NeonSkylineArt({ uid, className }) {
  const sky = `${uid}-nk-sky`;
  const hazeC = `${uid}-nk-hc`;
  const hazeY = `${uid}-nk-hy`;
  const hazeM = `${uid}-nk-hm`;
  const road = `${uid}-nk-road`;
  const refC = `${uid}-nk-rc`;
  const refY = `${uid}-nk-ry`;
  const refR = `${uid}-nk-rr`;
  const car = `${uid}-nk-car`;
  const glow = `${uid}-nk-glow`;

  return (
    <svg
      className={className || undefined}
      viewBox="0 0 560 340"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#04070f" />
          <stop offset="52%" stopColor="#0a1226" />
          <stop offset="100%" stopColor="#12213d" />
        </linearGradient>
        <radialGradient id={hazeC} cx="50%" cy="60%" r="48%">
          <stop offset="0%" stopColor="#5ef6ff" stopOpacity="0.28" />
          <stop offset="55%" stopColor="#0ea5e9" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#0a1226" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={hazeY} cx="26%" cy="56%" r="32%">
          <stop offset="0%" stopColor="#fcee0a" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#fcee0a" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={hazeM} cx="72%" cy="54%" r="34%">
          <stop offset="0%" stopColor="#ff4d6d" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#ff4d6d" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={road} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0f1b30" />
          <stop offset="30%" stopColor="#0b1324" />
          <stop offset="100%" stopColor="#050811" />
        </linearGradient>
        <linearGradient id={refC} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#5ef6ff" stopOpacity="0.46" />
          <stop offset="100%" stopColor="#5ef6ff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={refY} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fcee0a" stopOpacity="0.42" />
          <stop offset="100%" stopColor="#fcee0a" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={refR} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ff5364" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#ff5364" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={car} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1e2942" />
          <stop offset="55%" stopColor="#0d1324" />
          <stop offset="100%" stopColor="#070a14" />
        </linearGradient>
        <filter id={glow} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <rect width="560" height="340" fill={`url(#${sky})`} />
      <rect width="560" height="260" fill={`url(#${hazeC})`} />
      <rect width="560" height="260" fill={`url(#${hazeY})`} />
      <rect width="560" height="260" fill={`url(#${hazeM})`} />

      <g fill="#080f1f">
        <path d="M180 212v-64h16v-18h6v-26h2v26h6v18h14v64z" />
        <path d="M226 212v-50h14v-12h8v62z" />
        <path d="M258 212v-78h2l4-18 4 18h2v-10h12v88z" />
        <path d="M290 212v-60h18v-16h12v76z" />
        <path d="M326 212v-86h10v-18h2v18h14v-10h14v96z" />
        <path d="M372 212v-58h24v58z" />
      </g>

      <g fill="#0c1529">
        <rect x="78" y="66" width="66" height="156" />
        <rect x="98" y="42" width="32" height="24" />
        <rect x="148" y="102" width="46" height="118" />
        <rect x="196" y="132" width="32" height="86" />
        <rect x="342" y="114" width="42" height="106" />
        <rect x="388" y="72" width="62" height="150" />
        <rect x="406" y="48" width="26" height="24" />
        <rect x="454" y="96" width="48" height="126" />
      </g>

      <g stroke="#1f3154" strokeWidth="1.5">
        <line x1="114" y1="42" x2="114" y2="14" />
        <line x1="419" y1="48" x2="419" y2="18" />
      </g>
      <circle cx="114" cy="14" r="2.2" fill="#ff5364" />
      <circle cx="419" cy="18" r="2.2" fill="#5ef6ff" />
      <circle cx="337" cy="108" r="1.8" fill="#fcee0a" />

      <g fill="#5ef6ff" opacity="0.34">
        <rect x="86" y="82" width="16" height="2" />
        <rect x="108" y="82" width="22" height="2" />
        <rect x="86" y="94" width="34" height="2" />
        <rect x="94" y="112" width="18" height="2" />
        <rect x="118" y="124" width="16" height="2" />
        <rect x="156" y="118" width="14" height="2" />
        <rect x="174" y="130" width="12" height="2" />
        <rect x="396" y="86" width="26" height="2" />
        <rect x="428" y="98" width="14" height="2" />
        <rect x="396" y="112" width="18" height="2" />
        <rect x="418" y="128" width="22" height="2" />
        <rect x="350" y="128" width="16" height="2" />
        <rect x="358" y="144" width="18" height="2" />
      </g>
      <g fill="#fcee0a" opacity="0.38">
        <rect x="106" y="54" width="16" height="2" />
        <rect x="88" y="142" width="22" height="2" />
        <rect x="160" y="148" width="16" height="2" />
        <rect x="412" y="60" width="14" height="2" />
        <rect x="464" y="110" width="20" height="2" />
        <rect x="464" y="126" width="12" height="2" />
        <rect x="480" y="140" width="12" height="2" />
      </g>

      <g fill="#060913">
        <polygon points="0,0 82,0 96,216 0,276" />
        <polygon points="0,98 118,128 118,224 0,260" />
        <polygon points="560,0 482,0 462,216 560,276" />
        <polygon points="560,104 446,134 446,226 560,262" />
      </g>

      <g filter={`url(#${glow})`}>
        <rect x="64" y="66" width="18" height="72" rx="3" fill="#071d29" stroke="#5ef6ff" strokeWidth="1.8" />
        <g fill="#5ef6ff">
          <rect x="69" y="76" width="8" height="3" rx="1" />
          <rect x="69" y="84" width="8" height="10" rx="1" />
          <rect x="69" y="99" width="8" height="3" rx="1" />
          <rect x="70" y="107" width="6" height="12" rx="1" />
          <rect x="69" y="124" width="8" height="4" rx="1" />
        </g>

        <rect x="20" y="170" width="84" height="8" rx="2" fill="#ff5364" />
        <rect x="108" y="146" width="12" height="42" rx="2" fill="#230b14" stroke="#ff5364" strokeWidth="1.5" />

        <rect x="476" y="54" width="20" height="82" rx="3" fill="#1e1c07" stroke="#fcee0a" strokeWidth="1.8" />
        <g fill="#fcee0a">
          <rect x="481" y="64" width="10" height="4" rx="1" />
          <rect x="481" y="73" width="10" height="3" rx="1" />
          <rect x="482" y="82" width="8" height="13" rx="1" />
          <rect x="481" y="101" width="10" height="4" rx="1" />
          <rect x="481" y="110" width="10" height="15" rx="1" />
        </g>

        <rect x="434" y="158" width="98" height="10" rx="2" fill="#071e2b" stroke="#5ef6ff" strokeWidth="1.5" />
        <rect x="442" y="161" width="46" height="4" rx="1" fill="#5ef6ff" />
        <rect x="494" y="161" width="30" height="4" rx="1" fill="#fcee0a" />
      </g>

      <rect x="0" y="196" width="560" height="6" fill="#090f1d" />
      <rect x="128" y="201" width="304" height="2" fill="#5ef6ff" opacity="0.28" />

      <polygon points="0,248 228,205 332,205 560,248 560,340 0,340" fill={`url(#${road})`} />
      <line x1="0" y1="252" x2="228" y2="205" stroke="#5ef6ff" strokeWidth="1.6" strokeOpacity="0.45" />
      <line x1="560" y1="252" x2="332" y2="205" stroke="#fcee0a" strokeWidth="1.6" strokeOpacity="0.42" />

      <g>
        <polygon points="62,250 112,240 86,340 12,340" fill={`url(#${refC})`} />
        <polygon points="122,238 158,232 146,340 94,340" fill={`url(#${refR})`} opacity="0.48" />
        <polygon points="410,234 452,240 508,340 434,340" fill={`url(#${refY})`} />
        <polygon points="458,242 504,250 558,340 512,340" fill={`url(#${refC})`} opacity="0.52" />
        <ellipse cx="280" cy="296" rx="82" ry="12" fill="#ff5364" opacity="0.12" />
      </g>

      <g fill="#fcee0a" opacity="0.72">
        <polygon points="278.5,212 281.5,212 282.5,222 277.5,222" />
        <polygon points="276.5,232 283.5,232 285.5,250 274.5,250" />
        <polygon points="272,268 288,268 292,298 268,298" opacity="0.28" />
      </g>

      <g stroke="#9cefff" strokeOpacity="0.16" strokeWidth="1">
        <line x1="68" y1="286" x2="144" y2="286" />
        <line x1="40" y1="312" x2="136" y2="312" />
        <line x1="402" y1="282" x2="492" y2="282" />
        <line x1="386" y1="308" x2="478" y2="308" />
        <line x1="210" y1="322" x2="346" y2="322" />
      </g>

      <circle cx="256" cy="212" r="3" fill="#5ef6ff" opacity="0.7" />
      <circle cx="304" cy="212" r="2.6" fill="#fcee0a" opacity="0.65" />

      <g>
        <polygon points="208,290 352,290 374,340 186,340" fill={`url(#${refR})`} opacity="0.58" />
        <ellipse cx="280" cy="292" rx="88" ry="8" fill="#03050a" opacity="0.92" />
        <ellipse cx="280" cy="288" rx="68" ry="5" fill="#5ef6ff" opacity="0.34" />

        <rect x="206" y="269" width="22" height="22" rx="4" fill="#060810" />
        <rect x="332" y="269" width="22" height="22" rx="4" fill="#060810" />
        <rect x="210" y="286" width="14" height="3" rx="1" fill="#fcee0a" opacity="0.7" />
        <rect x="336" y="286" width="14" height="3" rx="1" fill="#fcee0a" opacity="0.7" />

        <path
          d="M200 264c0-10 8-16 18-18l16-22c4-5 10-8 17-8h58c7 0 13 3 17 8l16 22c10 2 18 8 18 18v12c0 6-5 10-11 10H211c-6 0-11-4-11-10z"
          fill={`url(#${car})`}
          stroke="#2c3f63"
          strokeWidth="1.2"
        />
        <path
          d="M236 244l13-17c2-3 5-4 9-4h44c4 0 7 1 9 4l13 17z"
          fill="#091526"
          stroke="#5ef6ff"
          strokeOpacity="0.45"
          strokeWidth="1"
        />
        <path d="M202 246h156l4 6H198z" fill="#10182b" stroke="#2c3f63" strokeWidth="1" />
        <g filter={`url(#${glow})`}>
          <rect x="208" y="258" width="44" height="6" rx="2" fill="#ff4d5f" />
          <rect x="308" y="258" width="44" height="6" rx="2" fill="#ff4d5f" />
          <rect x="255" y="260" width="50" height="2.5" rx="1" fill="#ff8fa0" opacity="0.88" />
        </g>
        <rect x="266" y="271" width="28" height="9" rx="2" fill="#fcee0a" opacity="0.92" />
        <rect x="234" y="280" width="92" height="5" rx="2" fill="#070a12" stroke="#5ef6ff" strokeOpacity="0.4" strokeWidth="0.9" />
      </g>

      <g stroke="#b8f4ff" strokeWidth="1" strokeLinecap="round" opacity="0.18">
        <line x1="36" y1="22" x2="26" y2="54" />
        <line x1="94" y1="48" x2="84" y2="78" />
        <line x1="158" y1="18" x2="146" y2="52" />
        <line x1="214" y1="38" x2="204" y2="70" />
        <line x1="278" y1="14" x2="268" y2="44" />
        <line x1="348" y1="28" x2="338" y2="62" />
        <line x1="418" y1="12" x2="408" y2="46" />
        <line x1="496" y1="34" x2="486" y2="66" />
        <line x1="538" y1="78" x2="528" y2="112" />
        <line x1="188" y1="104" x2="176" y2="138" />
        <line x1="308" y1="92" x2="296" y2="128" />
        <line x1="384" y1="120" x2="372" y2="152" />
        <line x1="132" y1="180" x2="120" y2="216" />
        <line x1="450" y1="194" x2="438" y2="228" />
        <line x1="240" y1="168" x2="228" y2="204" />
        <line x1="56" y1="234" x2="44" y2="270" />
        <line x1="518" y1="244" x2="506" y2="278" />
        <line x1="164" y1="268" x2="152" y2="304" />
        <line x1="398" y1="260" x2="386" y2="296" />
      </g>
    </svg>
  );
}

function DriftArt({ uid, className }) {
  const sky = `${uid}-dr-sky`;
  const amber = `${uid}-dr-amb`;
  const cyan = `${uid}-dr-cyn`;
  const road = `${uid}-dr-road`;
  const trailA = `${uid}-dr-ta`;
  const trailC = `${uid}-dr-tc`;
  const glow = `${uid}-dr-glow`;

  return (
    <svg
      className={className || undefined}
      viewBox="0 0 560 340"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#080b18" />
          <stop offset="56%" stopColor="#141a33" />
          <stop offset="100%" stopColor="#261f38" />
        </linearGradient>
        <radialGradient id={amber} cx="28%" cy="54%" r="44%">
          <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={cyan} cx="76%" cy="50%" r="40%">
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={road} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#151b2d" />
          <stop offset="100%" stopColor="#070a14" />
        </linearGradient>
        <linearGradient id={trailA} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.95" />
          <stop offset="45%" stopColor="#ff6b5b" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={trailC} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#5ef6ff" stopOpacity="0.52" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
        </linearGradient>
        <filter id={glow} x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="3.4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <rect width="560" height="340" fill={`url(#${sky})`} />
      <rect width="560" height="260" fill={`url(#${amber})`} />
      <rect width="560" height="260" fill={`url(#${cyan})`} />

      {/* Distant midnight city silhouette */}
      <g fill="#0c1121">
        <path d="M0 198v-42h28v-22h24v64zM60 198v-72h26v-12h16v84zM110 198v-48h34v48zM408 198v-64h28v-14h18v78zM462 198v-86h32v86zM504 198v-54h56v54z" />
      </g>

      {/* Suspension bridge towers & cables */}
      <g fill="#12182d">
        <rect x="174" y="42" width="14" height="162" rx="2" />
        <rect x="208" y="42" width="14" height="162" rx="2" />
        <rect x="172" y="76" width="52" height="8" rx="1" />
        <rect x="172" y="122" width="52" height="8" rx="1" />
        <rect x="364" y="64" width="11" height="140" rx="2" />
        <rect x="389" y="64" width="11" height="140" rx="2" />
        <rect x="362" y="94" width="40" height="6" rx="1" />
      </g>
      <g fill="none" stroke="#f59e0b" strokeWidth="2" strokeOpacity="0.45">
        <path d="M0 156 Q96 142 181 48" />
        <path d="M215 48 Q290 132 370 70" />
        <path d="M394 70 Q476 138 560 152" />
      </g>
      <g stroke="#38bdf8" strokeWidth="1" strokeOpacity="0.22">
        <line x1="88" y1="138" x2="88" y2="202" />
        <line x1="128" y1="112" x2="128" y2="202" />
        <line x1="258" y1="92" x2="258" y2="202" />
        <line x1="298" y1="108" x2="298" y2="202" />
        <line x1="336" y1="98" x2="336" y2="202" />
        <line x1="442" y1="108" x2="442" y2="202" />
        <line x1="486" y1="128" x2="486" y2="202" />
      </g>
      {/* Bridge deck amber lights */}
      <g fill="#fcee0a" opacity="0.7">
        <circle cx="48" cy="196" r="2.2" />
        <circle cx="98" cy="196" r="2.2" />
        <circle cx="148" cy="196" r="2.2" />
        <circle cx="256" cy="196" r="2.2" />
        <circle cx="308" cy="196" r="2.2" />
        <circle cx="430" cy="196" r="2.2" />
        <circle cx="482" cy="196" r="2.2" />
      </g>

      {/* Wet twin-lane highway */}
      <polygon points="0,248 240,196 348,196 560,246 560,340 0,340" fill={`url(#${road})`} />
      <line x1="0" y1="250" x2="240" y2="196" stroke="#f59e0b" strokeWidth="2.4" strokeOpacity="0.6" />
      <line x1="560" y1="248" x2="348" y2="196" stroke="#38bdf8" strokeWidth="2.4" strokeOpacity="0.6" />

      {/* Center dashed lane divider */}
      <g fill="#e2e8f0" opacity="0.34">
        <polygon points="292,204 296,204 296,214 290,214" />
        <polygon points="288,226 296,226 296,244 282,244" />
        <polygon points="274,262 288,262 284,292 260,292" />
        <polygon points="252,312 278,312 268,340 232,340" opacity="0.45" />
      </g>

      {/* Sweeping drift light trails */}
      <g filter={`url(#${glow})`} fill="none" strokeLinecap="round">
        <path d="M96 336 Q190 278 266 218" stroke={`url(#${trailA})`} strokeWidth="10" />
        <path d="M168 338 Q226 286 278 220" stroke={`url(#${trailA})`} strokeWidth="7" opacity="0.82" />
        <path d="M362 336 Q336 274 316 214" stroke={`url(#${trailC})`} strokeWidth="9" />
        <path d="M430 338 Q376 280 326 216" stroke={`url(#${trailC})`} strokeWidth="6" opacity="0.82" />
      </g>

      {/* Reflections on wet asphalt */}
      <g opacity="0.22">
        <ellipse cx="182" cy="316" rx="74" ry="11" fill="#f59e0b" />
        <ellipse cx="386" cy="312" rx="68" ry="10" fill="#38bdf8" />
      </g>

      {/* Lead drifting coupe (amber/red) */}
      <g transform="translate(178 242) rotate(-8)">
        <ellipse cx="52" cy="40" rx="54" ry="8" fill="#04060d" opacity="0.9" />
        <path
          d="M6 22c0-7 6-12 14-14l14-14c4-4 9-6 15-6h30c7 0 13 3 17 8l12 12c6 2 10 7 10 14v8c0 5-4 8-9 8H14c-5 0-8-3-8-8z"
          fill="#1b243b"
          stroke="#f59e0b"
          strokeOpacity="0.65"
          strokeWidth="1.2"
        />
        <path d="M30 8l10-11h30l10 11z" fill="#0d1629" stroke="#f59e0b" strokeOpacity="0.4" strokeWidth="1" />
        <g filter={`url(#${glow})`}>
          <rect x="12" y="18" width="26" height="5" rx="2" fill="#ff5364" />
          <rect x="74" y="18" width="26" height="5" rx="2" fill="#ff5364" />
          <rect x="40" y="25" width="32" height="3.5" rx="1.5" fill="#f59e0b" />
        </g>
      </g>

      {/* Rival coupe (cyan) */}
      <g transform="translate(324 230) rotate(5) scale(0.84)">
        <ellipse cx="52" cy="40" rx="50" ry="7" fill="#04060d" opacity="0.88" />
        <path
          d="M6 22c0-7 6-12 14-14l14-14c4-4 9-6 15-6h30c7 0 13 3 17 8l12 12c6 2 10 7 10 14v8c0 5-4 8-9 8H14c-5 0-8-3-8-8z"
          fill="#111d33"
          stroke="#38bdf8"
          strokeOpacity="0.7"
          strokeWidth="1.3"
        />
        <path d="M30 8l10-11h30l10 11z" fill="#081326" stroke="#38bdf8" strokeOpacity="0.45" strokeWidth="1" />
        <g filter={`url(#${glow})`}>
          <rect x="12" y="18" width="24" height="5" rx="2" fill="#5ef6ff" />
          <rect x="76" y="18" width="24" height="5" rx="2" fill="#5ef6ff" />
        </g>
      </g>

      {/* Motion rain streaks */}
      <g stroke="#e0f2fe" strokeWidth="1" strokeLinecap="round" opacity="0.16">
        <line x1="60" y1="30" x2="46" y2="62" />
        <line x1="142" y1="22" x2="128" y2="54" />
        <line x1="286" y1="18" x2="274" y2="48" />
        <line x1="418" y1="28" x2="404" y2="60" />
        <line x1="504" y1="56" x2="490" y2="90" />
        <line x1="82" y1="168" x2="68" y2="202" />
        <line x1="472" y1="172" x2="456" y2="206" />
      </g>
    </svg>
  );
}

function ImpostorArt({ className }) {
  return (
    <svg className={className || undefined} viewBox="0 0 170 100" aria-hidden="true" focusable="false">
      <path d="M8 50C8 27 38 15 85 15s77 12 77 35c0 19-21 29-44 29-15 0-21-10-33-10s-18 10-33 10C29 79 8 69 8 50z" fill="#1f1a4f" />
      <circle cx="58" cy="50" r="12" fill="#ffe7e2" />
      <circle cx="112" cy="50" r="12" fill="#ffe7e2" />
      <circle cx="60" cy="52" r="5.5" fill="#1f1a4f" />
      <circle cx="110" cy="52" r="5.5" fill="#1f1a4f" />
    </svg>
  );
}

function ClueArt({ className }) {
  return (
    <svg className={className || undefined} viewBox="0 0 170 100" aria-hidden="true" focusable="false">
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

function EscapeArt({ className }) {
  return (
    <svg className={className || undefined} viewBox="0 0 170 100" aria-hidden="true" focusable="false">
      <path d="M65 44V32a20 20 0 0140 0v12" fill="none" stroke="#6544e8" strokeWidth="11" strokeLinecap="round" />
      <rect x="50" y="40" width="70" height="54" rx="15" fill="#1f1a4f" />
      <circle cx="85" cy="63" r="7" fill="#ece7ff" />
      <rect x="81.5" y="65" width="7" height="15" rx="3.5" fill="#ece7ff" />
      <circle cx="30" cy="30" r="6" fill="#ffc93c" />
      <circle cx="142" cy="76" r="5" fill="#ff6b5b" />
    </svg>
  );
}

export function GameArt({ id, className = '' }) {
  const uid = useId().replace(/:/g, '');
  if (id === 'neonkaido') return <NeonSkylineArt uid={uid} className={className} />;
  if (id === 'drift') return <DriftArt uid={uid} className={className} />;
  if (id === 'impostor') return <ImpostorArt className={className} />;
  if (id === 'clue') return <ClueArt className={className} />;
  return <EscapeArt className={className} />;
}

export default GameArt;
