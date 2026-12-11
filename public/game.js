import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js";
import {
  getAuth,
  signInAnonymously,
  onAuthStateChanged,
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  query,
  orderBy,
  limit,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js";

(() => {
  "use strict";

  /**
   * ---------------------------------------------------------------------------
   * 1. Firebase Initialization (Spark-Plan Compatible)
   * ---------------------------------------------------------------------------
   */
  const firebaseConfig = {
    apiKey: "AIzaSyAA7EM92N0Um8EASMAkpBcxIUCK2VgNRck",
    authDomain: "luciferflappy.firebaseapp.com",
    projectId: "luciferflappy",
    storageBucket: "luciferflappy.firebasestorage.app",
    messagingSenderId: "939173127362",
    appId: "1:939173127362:web:70c462513a20ca4203475b",
    measurementId: "G-QET1H7F8EM",
  };

  let firebaseApp = null;
  let auth = null;
  let db = null;

  try {
    firebaseApp = initializeApp(firebaseConfig);
    auth = getAuth(firebaseApp);
    db = getFirestore(firebaseApp);
  } catch (err) {
    console.warn("Firebase initialization failed; running in offline mode.", err);
  }

  /**
   * ---------------------------------------------------------------------------
   * 2. Local Preferences & Offline Fallback Service
   *    (Old local scores are never auto-migrated to Firestore.)
   * ---------------------------------------------------------------------------
   */
  const STORAGE_KEYS = {
    NICKNAME: "pixelflap_nickname_v1",
    PERSONAL_BEST: "pixelflap_personal_best_v1",
    MUTED: "pixelflap_muted_v1",
  };

  const MAX_LEADERBOARD_ENTRIES = 10;

  const LocalPrefsService = {
    getNickname() {
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.NICKNAME);
        return raw ? raw.trim() : "";
      } catch {
        return "";
      }
    },

    setNickname(nickname) {
      const cleaned = sanitizeNickname(nickname);
      try {
        localStorage.setItem(STORAGE_KEYS.NICKNAME, cleaned);
      } catch {
        // Ignore storage quota / private mode failures gracefully
      }
      return cleaned;
    },

    getOfflineBest() {
      try {
        const raw = Number(localStorage.getItem(STORAGE_KEYS.PERSONAL_BEST));
        return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
      } catch {
        return 0;
      }
    },

    setOfflineBest(score) {
      const safeScore = Math.max(0, Math.floor(score));
      try {
        localStorage.setItem(STORAGE_KEYS.PERSONAL_BEST, String(safeScore));
      } catch {
        // Ignore storage errors
      }
      return safeScore;
    },

    getMuted() {
      try {
        return localStorage.getItem(STORAGE_KEYS.MUTED) === "true";
      } catch {
        return false;
      }
    },

    setMuted(muted) {
      try {
        localStorage.setItem(STORAGE_KEYS.MUTED, muted ? "true" : "false");
      } catch {
        // Ignore storage errors
      }
      return Boolean(muted);
    },
  };

  /**
   * ---------------------------------------------------------------------------
   * 3. Cloud Firestore & Anonymous Auth Service
   * ---------------------------------------------------------------------------
   */
  const cloud = {
    uid: null,
    connected: false,
    personalBest: 0,
    hasLoadedPersonalDoc: false,
    entries: [],
    unsubTop: null,
    unsubSelf: null,
    authInFlight: false,
  };

  function setConnectionStatus(isCloud, statusNote) {
    cloud.connected = Boolean(isCloud) && navigator.onLine;
    els.connectionBadge.textContent = cloud.connected ? "CLOUD" : "OFFLINE";
    els.connectionBadge.classList.toggle("cloud", cloud.connected);
    els.connectionBadge.classList.toggle("offline", !cloud.connected);

    if (statusNote) {
      els.panelNote.textContent = statusNote;
    } else if (cloud.connected) {
      els.panelNote.textContent = "Shared global top 10 synced in real time via Cloud Firestore.";
    } else {
      els.panelNote.textContent = "Offline mode — local gameplay active. Scores sync when connected.";
    }

    els.retryCloudBtn.classList.toggle("hidden", cloud.connected);
    els.cloudUidHint.textContent = cloud.uid
      ? `PILOT UID: ${cloud.uid.slice(0, 8)}...`
      : "PILOT UID: OFFLINE";
  }

  function detachFirestoreListeners() {
    if (cloud.unsubTop) {
      cloud.unsubTop();
      cloud.unsubTop = null;
    }
    if (cloud.unsubSelf) {
      cloud.unsubSelf();
      cloud.unsubSelf = null;
    }
  }

  function attachFirestoreListeners(uid) {
    if (!db || !uid) return;
    detachFirestoreListeners();

    const topQuery = query(
      collection(db, "leaderboard"),
      orderBy("bestScore", "desc"),
      limit(MAX_LEADERBOARD_ENTRIES)
    );

    cloud.unsubTop = onSnapshot(
      topQuery,
      (snapshot) => {
        const list = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data() || {};
          const scoreVal = Number(data.bestScore);
          if (typeof data.playerName === "string" && Number.isFinite(scoreVal)) {
            list.push({
              uid: docSnap.id,
              playerName: data.playerName,
              bestScore: Math.floor(scoreVal),
              updatedAt: data.updatedAt || null,
            });
          }
        });

        cloud.entries = list;
        if (!snapshot.metadata.fromCache && navigator.onLine) {
          setConnectionStatus(true);
        } else if (!navigator.onLine) {
          setConnectionStatus(false);
        } else {
          setConnectionStatus(false, "Syncing with Cloud Firestore...");
        }
        renderLeaderboard();
      },
      (error) => {
        console.warn("Firestore leaderboard listener error:", error);
        setConnectionStatus(false, "Cloud unreachable — offline gameplay active.");
        renderLeaderboard();
      }
    );

    const selfRef = doc(db, "leaderboard", uid);
    cloud.unsubSelf = onSnapshot(
      selfRef,
      (docSnap) => {
        cloud.hasLoadedPersonalDoc = true;
        if (docSnap.exists()) {
          const scoreVal = Number(docSnap.data()?.bestScore);
          cloud.personalBest = Number.isFinite(scoreVal) && scoreVal >= 0 ? Math.floor(scoreVal) : 0;
        } else {
          cloud.personalBest = 0;
        }
        state.personalBest = cloud.personalBest;
        syncProfileUI();
      },
      (error) => {
        console.warn("Firestore player doc listener error:", error);
        setConnectionStatus(false);
      }
    );
  }

  async function ensureAnonymousAuth() {
    if (!auth || !db) {
      setConnectionStatus(false, "Firebase unavailable — offline gameplay active.");
      return;
    }
    if (!navigator.onLine) {
      setConnectionStatus(false, "Browser offline — local gameplay active.");
      return;
    }
    if (cloud.uid) {
      attachFirestoreListeners(cloud.uid);
      return;
    }
    if (cloud.authInFlight) return;

    cloud.authInFlight = true;
    try {
      await signInAnonymously(auth);
    } catch (err) {
      console.warn("Anonymous auth failed; retaining local gameplay.", err);
      setConnectionStatus(false, "Cloud auth unavailable — offline gameplay active.");
    } finally {
      cloud.authInFlight = false;
    }
  }

  function initFirebaseSync() {
    if (!auth || !db) {
      setConnectionStatus(false, "Firebase unavailable — offline gameplay active.");
      return;
    }

    onAuthStateChanged(auth, (user) => {
      if (user) {
        cloud.uid = user.uid;
        els.cloudUidHint.textContent = `PILOT UID: ${user.uid.slice(0, 8)}...`;
        attachFirestoreListeners(user.uid);
      } else {
        cloud.uid = null;
        cloud.hasLoadedPersonalDoc = false;
        detachFirestoreListeners();
        ensureAnonymousAuth();
      }
    });

    window.addEventListener("online", () => {
      ensureAnonymousAuth();
    });

    window.addEventListener("offline", () => {
      setConnectionStatus(false, "Offline mode — local gameplay active.");
      renderLeaderboard();
    });
  }

  async function recordRunScore({ playerName, score }) {
    const cleanScore = Math.max(0, Math.floor(score));
    const cleanName = sanitizeNickname(playerName) || "PILOT";

    // Always track offline fallback locally
    const previousOfflineBest = LocalPrefsService.getOfflineBest();
    const isOfflineBest = cleanScore > previousOfflineBest;
    if (isOfflineBest) {
      LocalPrefsService.setOfflineBest(cleanScore);
    }

    // Do not write zero-score runs or write while offline
    if (cleanScore <= 0) {
      return {
        personalBest: cloud.connected && cloud.hasLoadedPersonalDoc ? cloud.personalBest : Math.max(previousOfflineBest, state.personalBest),
        isNewBest: false,
      };
    }

    if (!db || !cloud.uid || !navigator.onLine) {
      setConnectionStatus(false);
      const nextFallbackBest = Math.max(state.personalBest, cleanScore);
      return {
        personalBest: nextFallbackBest,
        isNewBest: cleanScore > state.personalBest,
      };
    }

    const knownBest = cloud.hasLoadedPersonalDoc ? cloud.personalBest : state.personalBest;
    if (cleanScore <= knownBest) {
      return {
        personalBest: knownBest,
        isNewBest: false,
      };
    }

    try {
      const playerRef = doc(db, "leaderboard", cloud.uid);
      const txResult = await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(playerRef);
        const existingBest = snap.exists() ? Number(snap.data().bestScore) || 0 : 0;

        if (cleanScore <= existingBest) {
          return { updated: false, bestScore: existingBest };
        }

        const payload = {
          playerName: cleanName,
          bestScore: cleanScore,
          updatedAt: serverTimestamp(),
        };

        if (snap.exists()) {
          transaction.update(playerRef, payload);
        } else {
          transaction.set(playerRef, payload);
        }

        return { updated: true, bestScore: cleanScore };
      });

      cloud.hasLoadedPersonalDoc = true;
      cloud.personalBest = txResult.bestScore;
      setConnectionStatus(true);

      return {
        personalBest: txResult.bestScore,
        isNewBest: txResult.updated,
      };
    } catch (err) {
      console.warn("Firestore score transaction failed; retaining local gameplay.", err);
      setConnectionStatus(false, "Cloud write failed — offline gameplay active.");
      return {
        personalBest: Math.max(state.personalBest, cleanScore),
        isNewBest: cleanScore > state.personalBest,
      };
    }
  }

  /**
   * ---------------------------------------------------------------------------
   * 4. Retro 8-Bit Web Audio Synthesizer
   * ---------------------------------------------------------------------------
   */
  class RetroSoundEngine {
    constructor(initialMuted = false) {
      this.muted = initialMuted;
      this.ctx = null;
    }

    ensureContext() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
    }

    playTone({ freqStart, freqEnd, duration, type = "square", volume = 0.12, delay = 0 }) {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const startTime = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, startTime);
      if (freqEnd && freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);
      }

      gain.gain.setValueAtTime(volume, startTime);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startTime);
      osc.stop(startTime + duration);
    }

    playFlap() {
      this.playTone({ freqStart: 320, freqEnd: 590, duration: 0.085, type: "square", volume: 0.08 });
    }

    playScore() {
      this.playTone({ freqStart: 660, freqEnd: 660, duration: 0.07, type: "square", volume: 0.09, delay: 0 });
      this.playTone({ freqStart: 990, freqEnd: 990, duration: 0.11, type: "square", volume: 0.09, delay: 0.06 });
    }

    playMilestone() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        this.playTone({
          freqStart: freq,
          freqEnd: freq,
          duration: 0.09,
          type: "triangle",
          volume: 0.13,
          delay: idx * 0.065,
        });
      });
    }

    playCrash() {
      this.playTone({ freqStart: 210, freqEnd: 55, duration: 0.24, type: "sawtooth", volume: 0.14 });
      this.playTone({ freqStart: 120, freqEnd: 40, duration: 0.28, type: "square", volume: 0.1, delay: 0.04 });
    }

    playUiClick() {
      this.playTone({ freqStart: 480, freqEnd: 640, duration: 0.045, type: "triangle", volume: 0.07 });
    }
  }

  /**
   * ---------------------------------------------------------------------------
   * 5. Game Constants, Medals & Difficulty Curve
   * ---------------------------------------------------------------------------
   */
  const CANVAS_WIDTH = 420;
  const CANVAS_HEIGHT = 620;
  const GROUND_HEIGHT = 88;
  const PLAYFIELD_HEIGHT = CANVAS_HEIGHT - GROUND_HEIGHT;

  const BIRD_X = 112;
  const BIRD_RADIUS = 15;
  const GRAVITY = 1480; // px/s^2
  const FLAP_VELOCITY = -435; // px/s
  const MAX_FALL_SPEED = 640; // px/s

  const PIPE_WIDTH = 66;
  const PIPE_CAP_HEIGHT = 24;
  const PIPE_CAP_OVERHANG = 5;
  const MIN_PIPE_TOP = 64;
  const MIN_PIPE_BOTTOM_MARGIN = 64;

  const MEDALS = [
    { id: "platinum", name: "PLATINUM", minScore: 50, icon: "◆" },
    { id: "gold", name: "GOLD", minScore: 35, icon: "★" },
    { id: "silver", name: "SILVER", minScore: 20, icon: "◈" },
    { id: "bronze", name: "BRONZE", minScore: 10, icon: "●" },
  ];

  function getMedalForScore(score) {
    for (const medal of MEDALS) {
      if (score >= medal.minScore) return medal;
    }
    return { id: "none", name: "NO MEDAL", minScore: 0, icon: "—" };
  }

  function getNextMedalInfo(score) {
    const ascending = [...MEDALS].reverse();
    for (const medal of ascending) {
      if (score < medal.minScore) {
        const diff = medal.minScore - score;
        return `Score ${diff} more point${diff === 1 ? "" : "s"} for ${medal.name} (${medal.minScore}+)`;
      }
    }
    return "Top tier achieved: PLATINUM ACE!";
  }

  function getDifficultyParams(score) {
    // Smooth progression capped at fair arcade limits
    const tier = Math.min(8, Math.floor(score / 8) + 1);
    const speed = Math.min(315, 178 + score * 2.4);
    const gap = Math.max(122, 166 - score * 0.85);
    const spawnDistance = Math.max(206, 248 - score * 0.7);
    const oscillationChance = score >= 18 ? Math.min(0.45, (score - 18) * 0.015) : 0;
    return { tier, speed, gap, spawnDistance, oscillationChance };
  }

  function sanitizeNickname(value) {
    return String(value || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9 _-]/g, "")
      .slice(0, 12);
  }

  /**
   * ---------------------------------------------------------------------------
   * 6. DOM References
   * ---------------------------------------------------------------------------
   */
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const els = {
    headerNickname: document.getElementById("header-nickname"),
    pilotBadgeBtn: document.getElementById("pilot-badge-btn"),
    muteBtn: document.getElementById("mute-btn"),
    muteIcon: document.getElementById("mute-icon"),
    muteLabel: document.getElementById("mute-label"),

    hudOverlay: document.getElementById("hud-overlay"),
    hudBest: document.getElementById("hud-best"),
    hudScore: document.getElementById("hud-score"),
    hudTier: document.getElementById("hud-tier"),
    milestoneBanner: document.getElementById("milestone-banner"),

    readyOverlay: document.getElementById("ready-overlay"),

    nicknameScreen: document.getElementById("nickname-screen"),
    nicknameForm: document.getElementById("nickname-form"),
    nicknameInput: document.getElementById("nickname-input"),
    nicknameError: document.getElementById("nickname-error"),
    nicknameCancelBtn: document.getElementById("nickname-cancel-btn"),

    startScreen: document.getElementById("start-screen"),
    startNickname: document.getElementById("start-nickname"),
    startBest: document.getElementById("start-best"),
    startGameBtn: document.getElementById("start-game-btn"),
    changeNicknameBtn: document.getElementById("change-nickname-btn"),

    gameoverScreen: document.getElementById("gameover-screen"),
    newBestBanner: document.getElementById("new-best-banner"),
    gameoverMedal: document.getElementById("gameover-medal"),
    gameoverMedalName: document.getElementById("gameover-medal-name"),
    gameoverScore: document.getElementById("gameover-score"),
    gameoverBest: document.getElementById("gameover-best"),
    gameoverTier: document.getElementById("gameover-tier"),
    nextMedalHint: document.getElementById("next-medal-hint"),
    restartGameBtn: document.getElementById("restart-game-btn"),
    gameoverHomeBtn: document.getElementById("gameover-home-btn"),
    gameoverPilotBtn: document.getElementById("gameover-pilot-btn"),

    leaderboardPanel: document.getElementById("leaderboard-panel"),
    leaderboardToggleBtn: document.getElementById("leaderboard-toggle-btn"),
    leaderboardCloseBtn: document.getElementById("leaderboard-close-btn"),
    connectionBadge: document.getElementById("connection-badge"),
    panelNote: document.getElementById("panel-note"),
    panelNickname: document.getElementById("panel-nickname"),
    panelBest: document.getElementById("panel-best"),
    leaderboardList: document.getElementById("leaderboard-list"),
    cloudUidHint: document.getElementById("cloud-uid-hint"),
    retryCloudBtn: document.getElementById("retry-cloud-btn"),
  };

  /**
   * ---------------------------------------------------------------------------
   * 7. Game State
   * ---------------------------------------------------------------------------
   */
  const sound = new RetroSoundEngine(LocalPrefsService.getMuted());

  const state = {
    mode: "NICKNAME", // NICKNAME | START | READY | PLAYING | DYING | GAMEOVER
    nickname: LocalPrefsService.getNickname(),
    personalBest: LocalPrefsService.getOfflineBest(),

    score: 0,
    maxTier: 1,
    lastMedalId: "none",
    gameOverTimestamp: 0,
    pendingGameOver: null,

    bird: {
      x: BIRD_X,
      y: PLAYFIELD_HEIGHT * 0.45,
      vy: 0,
      rotation: 0,
      wingPhase: 0,
    },

    pipes: [],
    distanceSinceSpawn: 0,
    particles: [],
    floatingTexts: [],

    groundOffset: 0,
    cloudOffset: 0,
    cityOffset: 0,

    flashAlpha: 0,
    shakeTime: 0,
    milestoneTimer: null,
  };

  /**
   * ---------------------------------------------------------------------------
   * 8. UI Synchronization
   * ---------------------------------------------------------------------------
   */
  function syncMuteUI() {
    const muted = sound.muted;
    els.muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
    els.muteIcon.textContent = muted ? "🔇" : "🔊";
    els.muteLabel.textContent = muted ? "MUTED" : "SFX ON";
  }

  function syncProfileUI() {
    const label = state.nickname || "---";
    els.headerNickname.textContent = label;
    els.startNickname.textContent = label;
    els.panelNickname.textContent = label;

    els.startBest.textContent = String(state.personalBest);
    els.panelBest.textContent = String(state.personalBest);
    els.hudBest.textContent = String(state.personalBest);
    els.gameoverBest.textContent = String(state.personalBest);
  }

  function renderLeaderboard() {
    els.leaderboardList.innerHTML = "";

    if (!cloud.connected && cloud.entries.length === 0) {
      const empty = document.createElement("li");
      empty.className = "lb-empty";
      empty.textContent = "Cloud leaderboard offline. Keep flying — your gameplay and controls remain active!";
      els.leaderboardList.appendChild(empty);
      return;
    }

    if (cloud.entries.length === 0) {
      const empty = document.createElement("li");
      empty.className = "lb-empty";
      empty.textContent = "No global scores recorded yet. Launch a flight to claim #1!";
      els.leaderboardList.appendChild(empty);
      return;
    }

    cloud.entries.forEach((entry, index) => {
      const li = document.createElement("li");
      li.className = "lb-row";
      if (cloud.uid && entry.uid === cloud.uid) {
        li.classList.add("is-current");
      }

      const rankSpan = document.createElement("span");
      rankSpan.className = "lb-rank";
      if (index === 0) rankSpan.classList.add("top-1");
      else if (index === 1) rankSpan.classList.add("top-2");
      else if (index === 2) rankSpan.classList.add("top-3");
      rankSpan.textContent = `#${index + 1}`;

      const nameSpan = document.createElement("span");
      nameSpan.className = "lb-name";
      nameSpan.textContent = entry.playerName;

      const medal = getMedalForScore(entry.bestScore);
      const medalSpan = document.createElement("span");
      medalSpan.className = `lb-medal ${medal.id}`;
      medalSpan.textContent = medal.id === "none" ? "—" : medal.id.slice(0, 4).toUpperCase();

      const scoreSpan = document.createElement("span");
      scoreSpan.className = "lb-score";
      scoreSpan.textContent = String(entry.bestScore);

      li.append(rankSpan, nameSpan, medalSpan, scoreSpan);
      els.leaderboardList.appendChild(li);
    });
  }

  function hideAllScreens() {
    els.nicknameScreen.classList.add("hidden");
    els.startScreen.classList.add("hidden");
    els.gameoverScreen.classList.add("hidden");
    els.readyOverlay.classList.add("hidden");
    els.hudOverlay.classList.add("hidden");
  }

  function showNicknameScreen(allowCancel = false) {
    state.mode = "NICKNAME";
    hideAllScreens();
    els.nicknameError.textContent = "";
    els.nicknameInput.value = state.nickname || "";
    els.nicknameCancelBtn.classList.toggle("hidden", !allowCancel || !state.nickname);
    els.nicknameScreen.classList.remove("hidden");
    setTimeout(() => els.nicknameInput.focus(), 20);
  }

  function showStartScreen() {
    state.mode = "START";
    resetFlightEntities();
    syncProfileUI();
    hideAllScreens();
    els.startScreen.classList.remove("hidden");
  }

  function enterReadyState() {
    resetFlightEntities();
    state.mode = "READY";
    hideAllScreens();
    els.hudScore.textContent = "0";
    els.hudTier.textContent = "LVL 1";
    els.hudBest.textContent = String(state.personalBest);
    els.hudOverlay.classList.remove("hidden");
    els.readyOverlay.classList.remove("hidden");
  }

  function showGameOverScreen({ isNewBest }) {
    state.mode = "GAMEOVER";
    state.gameOverTimestamp = performance.now();
    hideAllScreens();

    const medal = getMedalForScore(state.score);
    els.gameoverMedal.className = `medal-emblem ${medal.id}`;
    els.gameoverMedal.innerHTML = `<span class="medal-icon">${medal.icon}</span>`;
    els.gameoverMedalName.textContent = medal.name;

    els.gameoverScore.textContent = String(state.score);
    els.gameoverBest.textContent = String(state.personalBest);
    els.gameoverTier.textContent = `LVL ${state.maxTier}`;
    els.newBestBanner.classList.toggle("hidden", !isNewBest);
    els.nextMedalHint.textContent = getNextMedalInfo(state.score);

    els.gameoverScreen.classList.remove("hidden");
  }

  function showMilestoneToast(text) {
    if (state.milestoneTimer) {
      clearTimeout(state.milestoneTimer);
    }
    els.milestoneBanner.textContent = text;
    els.milestoneBanner.classList.remove("hidden");
    state.milestoneTimer = setTimeout(() => {
      els.milestoneBanner.classList.add("hidden");
    }, 1700);
  }

  /**
   * ---------------------------------------------------------------------------
   * 9. Flight Physics, Pipes & Particles
   * ---------------------------------------------------------------------------
   */
  function resetFlightEntities() {
    state.score = 0;
    state.maxTier = 1;
    state.lastMedalId = "none";
    state.pipes = [];
    state.particles = [];
    state.floatingTexts = [];
    state.distanceSinceSpawn = 0;
    state.flashAlpha = 0;
    state.shakeTime = 0;
    state.pendingGameOver = null;
    state.bird.x = BIRD_X;
    state.bird.y = PLAYFIELD_HEIGHT * 0.44;
    state.bird.vy = 0;
    state.bird.rotation = 0;
    state.bird.wingPhase = 0;
  }

  function spawnPipe() {
    const diff = getDifficultyParams(state.score);
    const gap = diff.gap;
    const minCenter = MIN_PIPE_TOP + gap / 2;
    const maxCenter = PLAYFIELD_HEIGHT - MIN_PIPE_BOTTOM_MARGIN - gap / 2;
    const baseCenterY = minCenter + Math.random() * Math.max(20, maxCenter - minCenter);

    const isOscillating = Math.random() < diff.oscillationChance;
    state.pipes.push({
      x: CANVAS_WIDTH + 20,
      width: PIPE_WIDTH,
      baseCenterY,
      centerY: baseCenterY,
      gap,
      oscAmp: isOscillating ? 22 + Math.random() * 14 : 0,
      oscSpeed: isOscillating ? 1.8 + Math.random() * 1.1 : 0,
      oscPhase: Math.random() * Math.PI * 2,
      passed: false,
    });
  }

  function spawnFlapParticles() {
    for (let i = 0; i < 4; i++) {
      state.particles.push({
        x: state.bird.x - 10,
        y: state.bird.y + 4 + (Math.random() * 8 - 4),
        vx: -60 - Math.random() * 60,
        vy: 30 + Math.random() * 70,
        size: 4 + Math.random() * 3,
        life: 0.32,
        maxLife: 0.32,
        color: "#ffffff",
      });
    }
  }

  function spawnScoreParticles() {
    for (let i = 0; i < 10; i++) {
      const angle = (Math.PI * 2 * i) / 10;
      state.particles.push({
        x: state.bird.x,
        y: state.bird.y - 12,
        vx: Math.cos(angle) * (70 + Math.random() * 50),
        vy: Math.sin(angle) * (70 + Math.random() * 50),
        size: 4,
        life: 0.45,
        maxLife: 0.45,
        color: i % 2 === 0 ? "#ffd447" : "#4ade80",
      });
    }
  }

  function triggerFlap() {
    if (state.mode === "READY") {
      state.mode = "PLAYING";
      els.readyOverlay.classList.add("hidden");
      spawnPipe();
    }

    if (state.mode !== "PLAYING") return;

    state.bird.vy = FLAP_VELOCITY;
    state.bird.wingPhase = Math.PI;
    spawnFlapParticles();
    sound.playFlap();
  }

  function triggerCrash() {
    if (state.mode !== "PLAYING") return;

    state.mode = "DYING";
    state.flashAlpha = 0.85;
    state.shakeTime = 0.28;
    state.bird.vy = Math.max(state.bird.vy, 120);
    sound.playCrash();

    const runScore = state.score;
    const optimisticNewBest = runScore > state.personalBest;
    state.pendingGameOver = { isNewBest: optimisticNewBest };

    recordRunScore({
      playerName: state.nickname,
      score: runScore,
    }).then((result) => {
      state.personalBest = result.personalBest;
      state.pendingGameOver = { isNewBest: result.isNewBest };
      syncProfileUI();

      // If Game Over modal is already visible, refresh best/banner cleanly
      if (state.mode === "GAMEOVER") {
        els.gameoverBest.textContent = String(state.personalBest);
        els.newBestBanner.classList.toggle("hidden", !result.isNewBest);
      }
    });
  }

  function circleIntersectsRect(cx, cy, radius, rx, ry, rw, rh) {
    const closestX = Math.max(rx, Math.min(cx, rx + rw));
    const closestY = Math.max(ry, Math.min(cy, ry + rh));
    const dx = cx - closestX;
    const dy = cy - closestY;
    return dx * dx + dy * dy < radius * radius;
  }

  function updateGame(dt) {
    const diff = getDifficultyParams(state.score);

    // Ambient scrolling on Start/Ready/Playing
    if (state.mode === "START" || state.mode === "READY" || state.mode === "PLAYING") {
      const groundSpeed = state.mode === "PLAYING" ? diff.speed : 95;
      state.groundOffset = (state.groundOffset + groundSpeed * dt) % 24;
      state.cloudOffset = (state.cloudOffset + 22 * dt) % CANVAS_WIDTH;
      state.cityOffset = (state.cityOffset + 42 * dt) % 210;
    }

    if (state.flashAlpha > 0) {
      state.flashAlpha = Math.max(0, state.flashAlpha - dt * 2.8);
    }
    if (state.shakeTime > 0) {
      state.shakeTime = Math.max(0, state.shakeTime - dt);
    }

    // Update particles & floating texts
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }

    for (let i = state.floatingTexts.length - 1; i >= 0; i--) {
      const ft = state.floatingTexts[i];
      ft.y -= 42 * dt;
      ft.life -= dt;
      if (ft.life <= 0) state.floatingTexts.splice(i, 1);
    }

    if (state.mode === "START" || state.mode === "READY") {
      const t = performance.now() * 0.005;
      state.bird.y = PLAYFIELD_HEIGHT * 0.44 + Math.sin(t) * 7;
      state.bird.rotation = 0;
      state.bird.wingPhase += dt * 11;
      return;
    }

    if (state.mode === "DYING") {
      state.bird.vy = Math.min(MAX_FALL_SPEED, state.bird.vy + GRAVITY * dt);
      state.bird.y += state.bird.vy * dt;
      state.bird.rotation = Math.min(Math.PI * 0.48, state.bird.rotation + dt * 5.2);

      if (state.bird.y + BIRD_RADIUS >= PLAYFIELD_HEIGHT) {
        state.bird.y = PLAYFIELD_HEIGHT - BIRD_RADIUS;
        showGameOverScreen(state.pendingGameOver || { isNewBest: false });
      }
      return;
    }

    if (state.mode !== "PLAYING") return;

    // Bird physics
    state.bird.vy = Math.min(MAX_FALL_SPEED, state.bird.vy + GRAVITY * dt);
    state.bird.y += state.bird.vy * dt;
    state.bird.wingPhase += dt * (state.bird.vy < 0 ? 18 : 8);

    const targetRot =
      state.bird.vy < 0
        ? -0.42
        : Math.min(Math.PI * 0.44, ((state.bird.vy - 40) / MAX_FALL_SPEED) * 1.35);
    state.bird.rotation += (targetRot - state.bird.rotation) * Math.min(1, dt * 12);

    // Ceiling clamp
    if (state.bird.y - BIRD_RADIUS < 0) {
      state.bird.y = BIRD_RADIUS;
      state.bird.vy = 0;
    }

    // Ground collision
    if (state.bird.y + BIRD_RADIUS >= PLAYFIELD_HEIGHT) {
      state.bird.y = PLAYFIELD_HEIGHT - BIRD_RADIUS;
      triggerCrash();
      return;
    }

    // Pipe spawning & movement
    state.distanceSinceSpawn += diff.speed * dt;
    if (state.distanceSinceSpawn >= diff.spawnDistance) {
      state.distanceSinceSpawn = 0;
      spawnPipe();
    }

    const hitRadius = BIRD_RADIUS - 2; // Slight forgiveness for crisp arcade feel

    for (let i = state.pipes.length - 1; i >= 0; i--) {
      const pipe = state.pipes[i];
      pipe.x -= diff.speed * dt;

      if (pipe.oscAmp > 0) {
        pipe.oscPhase += pipe.oscSpeed * dt;
        pipe.centerY = pipe.baseCenterY + Math.sin(pipe.oscPhase) * pipe.oscAmp;
      }

      const topHeight = pipe.centerY - pipe.gap / 2;
      const bottomY = pipe.centerY + pipe.gap / 2;

      // Score check
      if (!pipe.passed && pipe.x + pipe.width < state.bird.x) {
        pipe.passed = true;
        state.score += 1;
        const newDiff = getDifficultyParams(state.score);
        if (newDiff.tier > state.maxTier) {
          state.maxTier = newDiff.tier;
          showMilestoneToast(`SPEED UP! LVL ${state.maxTier}`);
        }

        els.hudScore.textContent = String(state.score);
        els.hudTier.textContent = `LVL ${newDiff.tier}`;

        const earnedMedal = getMedalForScore(state.score);
        if (earnedMedal.id !== "none" && earnedMedal.id !== state.lastMedalId) {
          state.lastMedalId = earnedMedal.id;
          sound.playMilestone();
          spawnScoreParticles();
          showMilestoneToast(`${earnedMedal.icon} ${earnedMedal.name} MEDAL UNLOCKED!`);
        } else {
          sound.playScore();
        }

        state.floatingTexts.push({
          x: state.bird.x,
          y: state.bird.y - 24,
          text: "+1",
          life: 0.65,
          maxLife: 0.65,
        });
      }

      // Collision check against top & bottom pipes
      const hitTop = circleIntersectsRect(
        state.bird.x,
        state.bird.y,
        hitRadius,
        pipe.x,
        0,
        pipe.width,
        topHeight
      );
      const hitBottom = circleIntersectsRect(
        state.bird.x,
        state.bird.y,
        hitRadius,
        pipe.x,
        bottomY,
        pipe.width,
        PLAYFIELD_HEIGHT - bottomY
      );

      if (hitTop || hitBottom) {
        triggerCrash();
        return;
      }

      if (pipe.x + pipe.width < -20) {
        state.pipes.splice(i, 1);
      }
    }
  }

  /**
   * ---------------------------------------------------------------------------
   * 10. Retro Pixel-Style Canvas Renderer
   * ---------------------------------------------------------------------------
   */
  function drawSkyAndParallax() {
    const skyGrad = ctx.createLinearGradient(0, 0, 0, PLAYFIELD_HEIGHT);
    skyGrad.addColorStop(0, "#3898d4");
    skyGrad.addColorStop(0.65, "#68cde2");
    skyGrad.addColorStop(1, "#b4f0ec");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, CANVAS_WIDTH, PLAYFIELD_HEIGHT);

    // Pixel clouds
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    const cloudCoords = [
      { x: 40, y: 88, w: 68 },
      { x: 185, y: 58, w: 84 },
      { x: 330, y: 112, w: 64 },
    ];
    for (const c of cloudCoords) {
      const cx = (c.x - state.cloudOffset + CANVAS_WIDTH + 100) % (CANVAS_WIDTH + 100) - 90;
      ctx.fillRect(cx, c.y, c.w, 16);
      ctx.fillRect(cx + 10, c.y - 10, c.w - 22, 12);
      ctx.fillRect(cx + 20, c.y - 18, c.w - 42, 10);
    }

    // Distant retro skyline
    const buildings = [
      { w: 34, h: 90 },
      { w: 26, h: 64 },
      { w: 42, h: 112 },
      { w: 28, h: 76 },
      { w: 38, h: 98 },
      { w: 42, h: 72 },
    ];
    for (let repeat = -1; repeat <= 2; repeat++) {
      let bx = repeat * 210 - state.cityOffset;
      for (const b of buildings) {
        const by = PLAYFIELD_HEIGHT - b.h - 18;
        ctx.fillStyle = "#5aa4be";
        ctx.fillRect(bx, by, b.w - 2, b.h + 18);
        ctx.fillStyle = "#87d3e3";
        for (let wy = by + 8; wy < PLAYFIELD_HEIGHT - 28; wy += 14) {
          ctx.fillRect(bx + 6, wy, 5, 7);
          if (b.w > 30) ctx.fillRect(bx + 17, wy, 5, 7);
        }
        bx += b.w;
      }
    }

    // Foreground bushes
    ctx.fillStyle = "#53b86b";
    for (let x = -((state.cityOffset * 1.4) % 64); x < CANVAS_WIDTH + 64; x += 64) {
      ctx.fillRect(x, PLAYFIELD_HEIGHT - 22, 48, 22);
      ctx.fillRect(x + 8, PLAYFIELD_HEIGHT - 30, 32, 10);
    }
  }

  function drawPipeSegment(x, y, width, height, isTop) {
    if (height <= 0) return;

    // Main shaft
    ctx.fillStyle = "#3ba832";
    ctx.fillRect(x, y, width, height);

    // Highlight & shadow strips for retro 3D shading
    ctx.fillStyle = "#7be04b";
    ctx.fillRect(x + 6, y, 10, height);
    ctx.fillStyle = "#a6f572";
    ctx.fillRect(x + 9, y, 4, height);
    ctx.fillStyle = "#24731f";
    ctx.fillRect(x + width - 12, y, 12, height);

    // Outline
    ctx.strokeStyle = "#163b14";
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, width, height);

    // Pipe rim / cap
    const capX = x - PIPE_CAP_OVERHANG;
    const capW = width + PIPE_CAP_OVERHANG * 2;
    const capY = isTop ? y + height - PIPE_CAP_HEIGHT : y;

    ctx.fillStyle = "#3ba832";
    ctx.fillRect(capX, capY, capW, PIPE_CAP_HEIGHT);
    ctx.fillStyle = "#7be04b";
    ctx.fillRect(capX + 6, capY + 2, 12, PIPE_CAP_HEIGHT - 4);
    ctx.fillStyle = "#24731f";
    ctx.fillRect(capX + capW - 14, capY + 2, 12, PIPE_CAP_HEIGHT - 4);
    ctx.strokeRect(capX, capY, capW, PIPE_CAP_HEIGHT);
  }

  function drawPipes() {
    for (const pipe of state.pipes) {
      const topHeight = Math.max(0, pipe.centerY - pipe.gap / 2);
      const bottomY = pipe.centerY + pipe.gap / 2;
      const bottomHeight = Math.max(0, PLAYFIELD_HEIGHT - bottomY);

      drawPipeSegment(pipe.x, 0, pipe.width, topHeight, true);
      drawPipeSegment(pipe.x, bottomY, pipe.width, bottomHeight, false);
    }
  }

  function drawGround() {
    // Top grass lip
    ctx.fillStyle = "#73cf42";
    ctx.fillRect(0, PLAYFIELD_HEIGHT, CANVAS_WIDTH, 18);

    // Diagonal retro stripes along grass edge
    ctx.fillStyle = "#4fa828";
    for (let x = -state.groundOffset; x < CANVAS_WIDTH + 24; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, PLAYFIELD_HEIGHT + 18);
      ctx.lineTo(x + 12, PLAYFIELD_HEIGHT + 18);
      ctx.lineTo(x + 20, PLAYFIELD_HEIGHT);
      ctx.lineTo(x + 8, PLAYFIELD_HEIGHT);
      ctx.closePath();
      ctx.fill();
    }

    // Soil base
    ctx.fillStyle = "#ded895";
    ctx.fillRect(0, PLAYFIELD_HEIGHT + 18, CANVAS_WIDTH, GROUND_HEIGHT - 18);

    ctx.fillStyle = "#cbb968";
    ctx.fillRect(0, PLAYFIELD_HEIGHT + 24, CANVAS_WIDTH, 8);

    // Ground border line
    ctx.fillStyle = "#2e2412";
    ctx.fillRect(0, PLAYFIELD_HEIGHT, CANVAS_WIDTH, 3);
  }

  function drawBird() {
    const { x, y, rotation, wingPhase } = state.bird;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);

    // Body
    ctx.fillStyle = "#ffd447";
    ctx.strokeStyle = "#2b1d07";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, BIRD_RADIUS + 3, BIRD_RADIUS - 1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Belly highlight
    ctx.fillStyle = "#fff3a8";
    ctx.beginPath();
    ctx.ellipse(-2, 4, 9, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eye
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(8, -5, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#0b1021";
    ctx.beginPath();
    ctx.arc(10, -5, 2.5, 0, Math.PI * 2);
    ctx.fill();

    // Beak
    ctx.fillStyle = "#ff7828";
    ctx.beginPath();
    ctx.moveTo(13, -1);
    ctx.lineTo(24, 3);
    ctx.lineTo(13, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Animated Wing
    const wingY = Math.sin(wingPhase) * 3.5;
    ctx.fillStyle = "#fff7cc";
    ctx.beginPath();
    ctx.ellipse(-5, 2 + wingY, 8, 5.5, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  function drawParticlesAndPopups() {
    for (const p of state.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    for (const ft of state.floatingTexts) {
      const alpha = Math.max(0, ft.life / ft.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = "900 18px 'Courier New', monospace";
      ctx.textAlign = "center";
      ctx.strokeStyle = "#070b17";
      ctx.lineWidth = 4;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = "#ffd447";
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  }

  function renderGame() {
    ctx.save();
    if (state.shakeTime > 0) {
      const intensity = (state.shakeTime / 0.28) * 7;
      ctx.translate((Math.random() - 0.5) * intensity, (Math.random() - 0.5) * intensity);
    }

    drawSkyAndParallax();
    drawPipes();
    drawGround();
    drawBird();
    drawParticlesAndPopups();

    if (state.flashAlpha > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${state.flashAlpha})`;
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    }

    ctx.restore();
  }

  /**
   * ---------------------------------------------------------------------------
   * 11. Input Handling & UI Events
   * ---------------------------------------------------------------------------
   */
  function handlePrimaryAction() {
    if (state.mode === "READY" || state.mode === "PLAYING") {
      triggerFlap();
      return;
    }

    if (state.mode === "GAMEOVER") {
      // Short cooldown prevents accidental instant restart from rapid tapping
      if (performance.now() - state.gameOverTimestamp > 350) {
        sound.playUiClick();
        enterReadyState();
      }
    }
  }

  // Canvas pointer input handles mouse & touch cleanly without double triggers
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    handlePrimaryAction();
  });

  window.addEventListener("keydown", (event) => {
    const activeTag = document.activeElement ? document.activeElement.tagName : "";
    if (activeTag === "INPUT" || activeTag === "TEXTAREA") {
      return;
    }

    if (event.code === "KeyM") {
      event.preventDefault();
      toggleMute();
      return;
    }

    if (event.code === "Space" || event.code === "ArrowUp" || event.code === "KeyW") {
      event.preventDefault();
      if (event.repeat) return;

      if (state.mode === "START") {
        sound.playUiClick();
        enterReadyState();
      } else {
        handlePrimaryAction();
      }
      return;
    }

    if (event.code === "Enter") {
      if (state.mode === "START") {
        event.preventDefault();
        sound.playUiClick();
        enterReadyState();
      } else if (state.mode === "GAMEOVER" && performance.now() - state.gameOverTimestamp > 350) {
        event.preventDefault();
        sound.playUiClick();
        enterReadyState();
      }
    }
  });

  function toggleMute() {
    const nextMuted = !sound.muted;
    sound.setMuted(nextMuted);
    LocalPrefsService.setMuted(nextMuted);
    syncMuteUI();
    if (!nextMuted) {
      sound.playUiClick();
    }
  }

  els.muteBtn.addEventListener("click", toggleMute);

  els.pilotBadgeBtn.addEventListener("click", () => {
    sound.playUiClick();
    showNicknameScreen(true);
  });

  els.changeNicknameBtn.addEventListener("click", () => {
    sound.playUiClick();
    showNicknameScreen(true);
  });

  els.gameoverPilotBtn.addEventListener("click", () => {
    sound.playUiClick();
    showNicknameScreen(true);
  });

  els.nicknameCancelBtn.addEventListener("click", () => {
    sound.playUiClick();
    showStartScreen();
  });

  els.nicknameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const cleaned = sanitizeNickname(els.nicknameInput.value);
    if (cleaned.length < 2) {
      els.nicknameError.textContent = "Use 2-12 letters or numbers.";
      els.nicknameInput.focus();
      return;
    }

    state.nickname = LocalPrefsService.setNickname(cleaned);
    sound.playUiClick();
    syncProfileUI();
    showStartScreen();
  });

  els.startGameBtn.addEventListener("click", () => {
    sound.playUiClick();
    enterReadyState();
  });

  els.restartGameBtn.addEventListener("click", () => {
    sound.playUiClick();
    enterReadyState();
  });

  els.gameoverHomeBtn.addEventListener("click", () => {
    sound.playUiClick();
    showStartScreen();
  });

  els.leaderboardToggleBtn.addEventListener("click", () => {
    sound.playUiClick();
    const isOpen = els.leaderboardPanel.classList.toggle("open");
    els.leaderboardToggleBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
  });

  els.leaderboardCloseBtn.addEventListener("click", () => {
    sound.playUiClick();
    els.leaderboardPanel.classList.remove("open");
    els.leaderboardToggleBtn.setAttribute("aria-expanded", "false");
  });

  els.retryCloudBtn.addEventListener("click", () => {
    sound.playUiClick();
    ensureAnonymousAuth();
  });

  /**
   * ---------------------------------------------------------------------------
   * 12. Main Animation Loop & Boot
   * ---------------------------------------------------------------------------
   */
  let lastFrameTime = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - lastFrameTime) / 1000));
    lastFrameTime = now;

    updateGame(dt);
    renderGame();
    requestAnimationFrame(frame);
  }

  function init() {
    syncMuteUI();
    syncProfileUI();
    renderLeaderboard();
    initFirebaseSync();

    if (!state.nickname) {
      showNicknameScreen(false);
    } else {
      showStartScreen();
    }

    requestAnimationFrame(frame);
  }

  init();
})();
