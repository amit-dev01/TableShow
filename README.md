# TableShow

Big-screen party games. The TV or laptop shows a 3D table with avatars. Phones join by QR code and become controllers. No app, no login.

Games in this version:
- **Impostor** (3–12 players): everyone sees a secret word except one player. Hints, discussion, vote, and a last guess from the impostor to steal the win.
- **One-Word Clue** (4–8 players): 2 vs 2 teams. One player gives a single-word clue, teammates pick the secret word from 4 choices. 6 turns.
- **Escape Table** (3–4 players, co-op): each phone holds a different clue. Solve 3 locks (number, word, planet order) in 10 minutes.

## Tech stack

| Layer | Choice |
| --- | --- |
| Server | Node.js, Express, Socket.IO (all game state lives on the server, in memory) |
| Client | React 18 + Vite |
| 3D big screen | Three.js with React Three Fiber and drei |
| Phones | Same React app, plain buttons and text, no 3D |
| QR code | `qrcode` npm package |
| Storage | None. Rooms live in server memory and are cleaned up when empty. |

## Run locally

```bash
npm install
npm run build
npm start
```

Open http://127.0.0.1:3000 on the computer, click **Open the big screen**. The QR code will point to `http://127.0.0.1:3000/play/CODE`, so other devices cannot join yet. For a real party, deploy it (below) or set `PUBLIC_URL` to a public address.

Dev mode with hot reload (two terminals):

```bash
npm run dev:server     # server on :3000
npm run dev:client     # Vite on :5173, proxies /socket.io to the server
```

Then open http://127.0.0.1:5173.

## Check it works

With the server running:

```bash
npm run smoke
```

This opens a room with 4 simulated phones and plays a full round of every game.

To check the Nightline Drift lobby with no phones joined (Start button enabled, solo race vs AI launches):

```bash
npm run smoke:lobby
```

This uses Python Playwright (`pip install playwright`). It also accepts a URL: `python scripts/smoke-drift-lobby.py https://tableshow.onrender.com`.

To see avatars on the big screen while you develop, join fake players to a room:

```bash
node scripts/demo-players.mjs ROOMCODE 3
```

## Deploy free (Render)

1. Push this folder to a GitHub repository.
2. On Render: **New → Web Service**, pick the repo.
3. Build command: `npm install && npm run build`
4. Start command: `npm start`
5. Environment: Render sets `PORT` and `RENDER_EXTERNAL_URL` itself. The QR code uses `RENDER_EXTERNAL_URL` automatically. `HOST` is set to `0.0.0.0` automatically on Render.
6. Optional: set `PUBLIC_URL=https://your-service.onrender.com` if you use a custom domain.

Notes about free hosting:
- The free service sleeps after about 15 minutes with no users. Open the site a minute before the party.
- Rooms are in memory. A restart clears open rooms.

## Project layout

```
server/
  index.js            Express + Socket.IO, rooms, QR, views, game tick
  words.js            Word list for Impostor and One-Word Clue
  games/
    impostor.js       Game 1 state machine
    clue.js           Game 2 state machine
    escape.js         Game 3 state machine (co-op)
client/
  index.html
  src/
    main.jsx          Routes: /, /screen/:code, /play/:code
    Landing.jsx       Home page
    ScreenApp.jsx     Big screen UI panels
    PlayApp.jsx       Phone controller UI
    Stage.jsx         Three.js 3D scene (table, avatars, mood lights)
    shared.js         Avatars and colors
    styles.css        All styles
scripts/smoke.mjs     End-to-end socket test with 4 fake phones
```
