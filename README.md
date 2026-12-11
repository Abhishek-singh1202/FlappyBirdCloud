# PIXEL FLAP — Retro Arcade

A polished, retro arcade Flappy Bird-style browser game built with **HTML5 Canvas**, **CSS**, and **vanilla JavaScript** (no React, external game engines, or paid APIs).

> **Current Storage Mode:** **LOCAL ONLY** (`localStorage`). Cloud leaderboard and Firebase integration are intentionally not connected yet, and the storage layer is isolated for straightforward future cloud integration.

---

## Features

- **Retro Arcade Cabinet UI**: CRT bezel, subtle scanline overlay, responsive layout, and pixel-style canvas rendering (parallax sky, clouds, skyline, bushes, scrolling ground, shaded pipes, particles, and screen flash/shake).
- **Nickname Entry & Pilot Profile**: Prompts for a 2–12 character pilot nickname on first launch and supports switching pilots anytime.
- **Start, Ready, and Game Over Flow**: Start screen with medal guide and personal best, `GET READY!` hover state before the first flap, and a Game Over scoreboard showing Score, Personal Best, Max Tier reached, Medal earned, and next milestone hint.
- **Scaling Difficulty**:
  - **Tier (`LVL 1` – `LVL 8`)**: Advances every 8 points.
  - **Horizontal Speed**: Scales smoothly from `178` px/s up to `315` px/s.
  - **Pipe Gap**: Narrows from `166` px down to `122` px.
  - **Pipe Spacing**: Tightens from `248` px down to `206` px.
  - **Moving Pipes**: Vertical pipe oscillation begins at score `18+` (up to `45%` spawn chance).
- **Medal Milestones**:
  - `10+` — **Bronze**
  - `20+` — **Silver**
  - `35+` — **Gold**
  - `50+` — **Platinum**
- **Web Audio 8-Bit Sound Engine**: Synthesized retro SFX (flap, point, milestone arpeggio, crash, UI click) with a persistent mute toggle.
- **Local Leaderboard Panel**: Displays the top 10 local runs in this browser, clearly labeled `LOCAL ONLY`, with a reset option.

---

## Controls

| Action | Input |
| :--- | :--- |
| **Flap / Start Flight** | `Space`, `↑` (Arrow Up), `W`, Mouse Click, or Touch Tap |
| **Confirm / Quick Start / Restart** | `Enter` (on Start or Game Over screen) or `Space` |
| **Toggle Mute** | `M` key or `SFX ON / MUTED` header button |

---

## Project Architecture

```text
.
├── .gitignore
├── README.md
└── public/
    ├── index.html   # Arcade cabinet markup, HUD, modal screens, local leaderboard panel
    ├── style.css    # Retro arcade styling, CRT bezel, responsive drawer, medal styles
    └── game.js      # Modular game engine, renderer, Web Audio SFX, and LocalScoreService
```

### Key Modules in `public/game.js`

1. **`LocalScoreService` (Storage & Leaderboard Adapter)**:
   Encapsulates persistence so a future cloud backend (e.g., Firebase/Firestore) can replace or wrap these methods without modifying game physics or UI state transitions.
2. **`RetroSoundEngine`**:
   Zero-dependency Web Audio API oscillator synthesizer initialized lazily on user interaction.
3. **Physics, Difficulty & Collision Loop**:
   Delta-time (`dt`) `requestAnimationFrame` loop with circle-vs-rectangle collision checks, particle bursts, and floating `+1` popups.
4. **Canvas Renderer & UI State Sync**:
   Draws the `420×620` HTML5 Canvas playfield and synchronizes DOM overlays (`NICKNAME`, `START`, `READY`, `PLAYING`, `DYING`, `GAMEOVER`).

---

## Local Storage Implementation

All player data is stored strictly in the browser via `localStorage` under the following keys:

| Key | Purpose |
| :--- | :--- |
| `pixelflap_nickname_v1` | Current pilot nickname (sanitized uppercase, 2–12 chars) |
| `pixelflap_personal_best_v1` | Highest local score achieved |
| `pixelflap_local_leaderboard_v1` | JSON array of up to 10 top runs (`{ id, nickname, score, medalId, tier, createdAt }`) |
| `pixelflap_muted_v1` | Saved audio mute preference (`"true"` / `"false"`) |

---

## Running Locally

Serve the `public/` folder with any static HTTP server (do not open directly as `file://` if you plan to expand into modules/cloud later).

Using Node.js:

```bash
npx serve public
```

Or using Python:

```bash
python -m http.server 4173 --directory public
```

Then open `http://localhost:4173` (or the port printed by your server) in a browser.
