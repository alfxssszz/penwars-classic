# Penwars Classic — Flick. Knock. Survive.

A 3D multiplayer classroom pen-flicking battle game with rigid-body pen physics, smart bots, 8 arenas, power-ups, and multi-transport multiplayer.

## Play online

Visit [Penwars Classic](https://alfxssszz.github.io/penwars-classic/) after GitHub Pages finishes publishing.

GitHub Pages hosts the static game only; it does not run `server.js`. Solo play, Pass & Play, same-browser tabs, and PeerJS/WebRTC multiplayer are available. The optional WebSocket relay requires running the included Node.js server separately.

## How to Play

### Option 1: Open directly (zero setup!)
Double-click `index.html` in any modern browser.
- **Play vs Bots** — jump straight in against AI opponents.
- **Pass & Play** — 2–8 players on the same screen.
- **Multiplayer** — works automatically via:
  - **Online P2P WebRTC** (PeerJS) across different devices and networks.
  - **Same-Browser Tabs** (`BroadcastChannel`) instantly with zero setup or even offline.

### Option 2: Self-hosted LAN / Internet Server (Node.js, zero dependencies)
```bash
node server.js
```
Open `http://localhost:3000` (or the printed LAN IP on phones/other PCs on the same Wi-Fi). When served by `server.js`, the game automatically upgrades to low-latency WebSocket rooms with a live **Open Rooms** browser!

## Controls
- **Aim & Flick:** Grab your highlighted pen and drag backward, then release. Grabbing near either tip adds whip spin!
- **Orbit Camera:** Drag anywhere on the desk.
- **Zoom:** Mouse wheel / pinch.
- **Reset Camera:** Press `R` or click `⟲`.
- **Pause:** Press `Esc` or click `Ⅱ`.
