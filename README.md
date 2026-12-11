# PIXEL FLAP — Retro Arcade

A polished, retro arcade Flappy Bird-style browser game built with **HTML5 Canvas**, **CSS**, **vanilla JavaScript**, **Firebase Anonymous Authentication**, **Cloud Firestore**, and **Firebase Hosting** (compatible with the free **Firebase Spark** plan).

**Live Website:** https://luciferflappy.web.app

---

## Features

- **Retro Arcade Cabinet UI**: CRT bezel, subtle scanline overlay, responsive layout, and pixel-style canvas rendering (parallax sky, clouds, skyline, bushes, scrolling ground, shaded pipes, particles, and screen flash/shake).
- **Firebase Anonymous Auth**: Automatically assigns each browser player a persistent anonymous `uid` without requiring sign-up.
- **Shared Global Leaderboard (Top 10)**: Real-time Firestore `onSnapshot` listener displays the top 10 global scores in the `leaderboard` collection (stored by `uid` with `playerName`, `bestScore`, and `updatedAt`).
- **Transactional High-Score Updates**: Uses `runTransaction` so a player's Firestore document is only created or updated when they beat their existing personal best—preventing accidental lower-score overwrites.
- **`CLOUD` / `OFFLINE` Resilience**: Displays live connection status (`CLOUD` vs `OFFLINE`). If Firebase is unreachable or offline, local gameplay, controls, and local fallback best tracking continue uninterrupted.
- **Nickname Entry & Pilot Profile**: Prompts for a 2–12 character pilot nickname stored locally in `localStorage` and supports switching pilots anytime.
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

---

## Controls

| Action | Input |
| :--- | :--- |
| **Flap / Start Flight** | `Space`, `↑` (Arrow Up), `W`, Mouse Click, or Touch Tap |
| **Confirm / Quick Start / Restart** | `Enter` (on Start or Game Over screen) or `Space` |
| **Toggle Mute** | `M` key or `SFX ON / MUTED` header button |

---

## Cloud & Project Architecture

```text
.
├── .firebaserc              # Default Firebase project alias (luciferflappy)
├── .gitignore               # Ignores .firebase/ cache, debug logs, secrets, and OS files
├── firebase.json            # Firestore rules/indexes and Firebase Hosting config (public/)
├── firestore.rules          # Security rules enforcing Auth, schema, monotonic scores & serverTimestamp
├── firestore.indexes.json   # Firestore index configuration
├── README.md
└── public/
    ├── index.html           # Arcade cabinet markup, HUD, modal screens, Cloud leaderboard panel
    ├── style.css            # Retro arcade styling, CRT bezel, responsive drawer, status badges
    └── game.js              # ES module game engine, Web Audio SFX, Firebase Auth & Firestore sync
```

### Firestore Data Model (`leaderboard/{uid}`)

Each player's global best is stored in the `leaderboard` collection with their Firebase Anonymous Auth `uid` as the document ID:

| Field | Type | Description |
| :--- | :--- | :--- |
| `playerName` | `string` | Sanitized uppercase pilot nickname (2–12 chars, `A-Z`, `0-9`, space, `_`, `-`) |
| `bestScore` | `integer` | Player's highest score (`1` – `100000`) |
| `updatedAt` | `timestamp` | Firestore `serverTimestamp()` validated against `request.time` |

### Firestore Security Rules (`firestore.rules`)

- **Read**: Allowed for authenticated users (`request.auth != null`, including Anonymous Auth).
- **Create**: Allowed only when `request.auth.uid == userId`, with exact keys (`playerName`, `bestScore`, `updatedAt`), valid types/ranges, positive integer `bestScore`, and `updatedAt == request.time`.
- **Update**: Allowed only by the document owner with valid fields and strictly increasing score (`request.resource.data.bestScore > resource.data.bestScore`).
- **Delete & Other Paths**: Explicitly denied (`allow delete: if false` and catch-all deny).

### Local Storage Preferences

Browser `localStorage` is retained only for local preferences and offline fallback (old local scores are not auto-migrated to Firestore):

| Key | Purpose |
| :--- | :--- |
| `pixelflap_nickname_v1` | Pilot nickname |
| `pixelflap_personal_best_v1` | Offline fallback personal best |
| `pixelflap_muted_v1` | Saved audio mute preference (`"true"` / `"false"`) |

---

## Local Development & Deployment

### Run Locally

Serve `public/` via any static HTTP server (ES module imports require HTTP rather than `file://`):

```bash
npx serve public
```

Or with Python:

```bash
python -m http.server 4173 --directory public
```

### Deploy to Firebase (Spark Plan)

1. Authenticate the Firebase CLI:
   ```bash
   firebase login
   ```
2. Deploy Firestore rules only:
   ```bash
   firebase deploy --only firestore:rules --project luciferflappy
   ```
3. Deploy both Firestore rules and Firebase Hosting:
   ```bash
   firebase deploy --only firestore:rules,hosting --project luciferflappy
   ```
