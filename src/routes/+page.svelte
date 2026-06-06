<script>
  import { onMount, onDestroy, tick } from "svelte";
  import { flip } from "svelte/animate";
  import { fade, fly } from "svelte/transition";
  import { io } from "socket.io-client";
  import {
    collection,
    doc,
    getDoc,
    limit,
    onSnapshot,
    orderBy,
    query,
    serverTimestamp,
    setDoc,
  } from "firebase/firestore";
  import { getIdToken } from "firebase/auth";
  import {
    applyMove,
    cloneState,
    createState,
    deserializeState,
    getLegalBoards,
    serializeState,
    replayStateFromMoves,
    validateMove,
  } from "$lib/game.js";
  import { chooseBotMove, getBotThinkingCells } from "$lib/ai.js";
  import {
    AlertTriangle,
    Bot,
    Check,
    ChevronRight,
    Clock,
    Clock4,
    Copy,
    Crown,
    DoorOpen,
    Download,
    Eye,
    FastForward,
    Flag,
    Handshake,
    Hash,
    History,
    Info,
    Infinity,
    Lightbulb,
    Loader2,
    LogIn,
    LogOut,
    Menu,
    MessageSquare,
    Monitor,
    Moon,
    Palette,
    Pause,
    Play,
    Puzzle,
    RefreshCw,
    Repeat,
    Rewind,
    RotateCcw,
    RotateCw,
    SlidersHorizontal,
    Settings,
    Share2,
    SkipBack,
    SkipForward,
    Sparkles,
    Star,
    Sun,
    Swords,
    Timer,
    TrendingUp,
    Trophy,
    Upload,
    User,
    UserPlus,
    Users,
    Volume2,
    VolumeX,
    Wifi,
    WifiOff,
    X,
    Zap,
  } from "lucide-svelte";
  import { db } from "$lib/firebase.js";
  import {
    signInEmail,
    signInGoogle,
    signOutUser,
    signUpEmail,
    subscribeAuth,
  } from "$lib/auth.js";
  import { getRankFromRating, RANK_TIERS } from "$lib/ranking.js";

  const BOT_NAME = "Atlas";
  const STORAGE_KEY = "uttt-settings-v1";
  const HISTORY_KEY = "uttt-history-v1";
  const SCORE_KEY = "uttt-scoreboard-v1";
  const TOKEN_KEY = "uttt-token-v1";
  const SAVED_GAME_KEY = "uttt-saved-game-v1";
  const MODE_KEY = "uttt-mode-v1";
  const LAST_LOCAL_MODE_KEY = "uttt-last-local-mode-v1";
  const ADAPTIVE_KEY = "uttt-adaptive-v1";
  const PUZZLE_KEY = "uttt-puzzles-v1";
  const ACHIEVEMENTS_KEY = "uttt-achievements-v1";
  const SEASON_KEY = "uttt-season-v1";
  const COMMENTARY_KEY = "uttt-commentary";
  const QUICK_REACTIONS = ["👍", "🔥", "😅", "🤔", "😤", "🎯", "👀", "gg"];
  const SPECTATOR_REACTION_EMOJIS = [
    "👍",
    "🔥",
    "😅",
    "🤔",
    "😤",
    "🎯",
    "👀",
    "😮",
    "🎉",
    "💀",
  ];
  const rateLimiters = new Map();

  let mode = $state("local");
  let screen = $state("game");
  let menuOpen = $state(false);
  let menuPanel = $state("main");
  let theme = $state("dark");
  let themeChoice = $state("dark");
  let soundEnabled = $state(true);
  let soundVolume = $state(70);
  let voiceEnabled = $state(false);
  let voiceRate = $state(1.1);
  let voiceReady = $state(false);
  let botDifficulty = $state("medium");
  let turnTimeMs = $state(25000);
  let timerMode = $state("shared");
  let chessClockMs = $state(300000);
  let timerPosition = $state("bottom");
  let chessIncrementSec = $state(0);
  let timerStyle = $state("arc");
  let fontScale = $state("medium");
  let symbolStyle = $state("classic");
  let playerNames = $state({ X: "Player 1", O: "Player 2" });
  let myName = $state("Player");
  // svelte-ignore state_referenced_locally
  let localState = $state(
    createState({ players: playerNames, turnTimeMs: getEffectiveTurnTimeMs() }),
  );
  let multiplayerPlaceholder = $state(
    // svelte-ignore state_referenced_locally
    createState({ players: playerNames, turnTimeMs: getEffectiveTurnTimeMs() }),
  );
  let onlineRoom = $state(null);
  let mySymbol = $state("X");
  let spectator = $state(false);
  let queueStatus = $state({ queued: false, position: 0, tier: "" });
  let pendingDrawFrom = $state(null);
  let rematchVotes = $state([]);
  let connectionStatus = $state("offline");
  let reconnectToken = $state("");
  let toastList = $state([]);
  let achievementQueue = $state([]);
  let currentAchievement = $state(null);
  let achievementVisible = $state(false);
  let matchHistory = $state([]);
  let matchCommentary = $state([]);
  let commentaryInput = $state("");
  let showCommentary = $state(false);
  let scoreboard = $state({ X: 0, O: 0, draws: 0 });
  let now = $state(Date.now());
  let playerBanks = $state({ X: 300, O: 300 });
  let bankFlash = $state(null);
  let past = $state([]);
  let future = $state([]);
  let replay = $state({ open: false, match: null, index: 0, playing: false });
  let exportText = $state("");
  let socialCode = $state("");
  let hoverCell = $state(null);
  let kbdIndex = $state(40);
  let sidebarOpen = $state(false);
  let panelSections = $state({ chat: true });
  let panelTab = $state("game");
  let onboardingOpen = $state(false);
  let onboardingChoice = $state("local");
  let rulesOpen = $state(false);
  let authModal = $state({ open: false, mode: "signin" });
  let authForm = $state({ email: "", password: "", displayName: "" });
  let authUser = $state(null);
  let profile = $state(null);
  let leaderboard = $state([]);
  let pendingCompetitiveStart = $state(false);
  let lastMode = $state(null);
  let lastLocalMode = $state("local");
  let hydrated = $state(false);
  let botThinking = $state(false);
  let botCandidates = $state([]);
  let socket = null;
  let replayTimer = null;
  let analysisTimer = null;
  let lastWinner = $state(null);
  let winModal = $state({ open: false, winner: null, reason: null });
  let atlasAutopsy = $state(null);
  let boardEl = $state(null);
  let pressedCell = $state(null);
  let ripples = $state(new Map());
  let menuModePreview = $state("local");
  let settingsDirty = $state(false);
  let settingsSaved = $state(false);
  let lastSettingsSnapshot = $state(null);
  let adaptiveHistory = $state([]);
  let adaptiveRate = $state(0.5);
  let adaptivePulse = $state(false);
  let lastAdaptiveDifficulty = $state("medium");
  let puzzleIndex = $state(0);
  let solvedPuzzles = $state([]);
  let earnedAchievements = $state([]);
  let annotationMode = $state(false);
  let analysisMode = $state(false);
  let annotationColor = $state("red");
  let annotationTick = $state(0);
  let annotationOpacity = $state(0.8);
  let showHeatmap = $state(false);
  let heatmap = $state(null);
  let analysisScores = $state({});
  let analysisLoading = $state(false);
  let chatMessages = $state([]);
  let chatInput = $state("");
  let chatUnread = $state(0);
  let friends = $state([]);
  let friendInput = $state("");
  let friendActivity = $state([]);
  let friendActivityOpen = $state(false);
  let spectatorReactions = $state([]);
  let reactionCooldown = $state(false);
  let shareCopied = $state(false);
  let shareQrOpen = $state(false);
  let shareUrl = $state("");
  let sharedViewOnly = $state(false);
  let puzzleConfetti = $state([]);
  let spotlightBoard = $state(null);
  let boardTheme = $state("obsidian");
  let themeFlash = $state(false);
  let highContrast = $state(false);
  let seasonData = $state({
    season: 1,
    endsAt: 0,
    trophies: [],
    startRating: 1000,
  });
  let showInstallPrompt = $state(false);
  let isInstalled = $state(false);
  let isOffline = $state(false);
  let lastSyncAt = $state(0);
  let syncingStats = $state(false);
  let tournament = $state({
    active: false,
    status: "lobby",
    players: ["Player 1", "Player 2", "Player 3", "Player 4"],
    bracket: [],
    currentMatch: 0,
    champion: null,
  });
  let swissRounds = $state([]);
  let swissStandings = $state([]);
  let swissActive = $state(false);
  let savedGamePrompt = $state(null);
  let statsUpdatedAt = $state(0);
  let lastFocusElement = null;
  let leaderboardUnsub = null;
  let saveTimer = null;
  let statsSyncTimer = null;
  let nowRaf = null;
  let audioCtx = null;
  let deferredPrompt = null;
  let hintCell = $state(null);
  let errorTooltip = $state(null);
  let errorCell = $state(null);
  let importError = $state(null);
  let isDragOver = $state(false);
  let kbdHelpOpen = $state(false);
  let spotlightTimer = null;
  let hintTimer = null;
  let puzzleStartAt = 0;
  let boardZoneEl = $state(null);
  let arcTimerEl = $state(null);
  let arcFillEl = $state(null);
  let timerTextEl = $state(null);
  let bankFillXEl = $state(null);
  let bankFillOEl = $state(null);
  let bankTimeXEl = $state(null);
  let bankTimeOEl = $state(null);
  let winPrimaryBtn = $state(null);
  let confettiCanvasEl = $state(null);
  let nowInterval = null;
  let botThinkTimer = null;
  let achievementTimer = null;
  let errorTooltipTimer = null;
  let errorFlashTimer = null;
  let importErrorTimer = null;
  let confettiRaf = null;
  let timerLastSecond = null;
  let lastVoiceMoveKey = null;
  let lastVoiceUrgentTurnKey = null;
  let globalKeydownHandler = null;
  let onlineListener = null;
  let offlineListener = null;
  let beforeInstallHandler = null;
  let appInstalledHandler = null;
  const annotationMap = new Map();

  const WIN_LINE_MAP = {
    "0,1,2": "row-0",
    "3,4,5": "row-1",
    "6,7,8": "row-2",
    "0,3,6": "col-0",
    "1,4,7": "col-1",
    "2,5,8": "col-2",
    "0,4,8": "diag-1",
    "2,4,6": "diag-2",
  };

  const BOARD_THEME_ALIASES = {
    default: "obsidian",
    pastel: "parchment",
  };

  const BOARD_THEMES = {
    obsidian: {
      "--cx": "#f5a623",
      "--co": "#29b6f6",
      "--brand": "#3daeff",
      "--board-bg": "#07101f",
      "--cell-bg": "#0c1829",
    },
    neon: {
      "--cx": "#f145ff",
      "--co": "#27f2cf",
      "--brand": "#69e3ff",
      "--board-bg": "#090c1e",
      "--cell-bg": "#131836",
    },
    parchment: {
      "--cx": "#d4820a",
      "--co": "#0288c7",
      "--brand": "#0070cc",
      "--board-bg": "#dde5f2",
      "--cell-bg": "#f0f4fb",
    },
    forest: {
      "--cx": "#65d86a",
      "--co": "#ffd166",
      "--brand": "#3ac991",
      "--board-bg": "#0c1714",
      "--cell-bg": "#132520",
    },
    mono: {
      "--cx": "#d6d6d6",
      "--co": "#9a9a9a",
      "--brand": "#e2e2e2",
      "--board-bg": "#0d0f12",
      "--cell-bg": "#171b22",
    },
  };

  const MODE_DEFS = [
    {
      id: "local",
      label: "Local",
      desc: "Two players, one screen",
      icon: Play,
      accent: "var(--brand)",
      glow: "var(--brand-glow)",
    },
    {
      id: "bot",
      label: "vs Atlas",
      desc: "Challenge the AI bot",
      icon: Bot,
      accent: "hsl(38, 90%, 60%)",
      glow: "hsla(38, 90%, 60%, 0.35)",
    },
    {
      id: "social",
      label: "Social",
      desc: "Play with friends online",
      icon: Users,
      accent: "hsl(172, 70%, 50%)",
      glow: "hsla(172, 70%, 50%, 0.35)",
    },
    {
      id: "competitive",
      label: "Ranked",
      desc: "Compete for rating",
      icon: Crown,
      accent: "hsl(45, 90%, 55%)",
      glow: "hsla(45, 90%, 55%, 0.35)",
    },
    {
      id: "puzzle",
      label: "Puzzles",
      desc: "Solve curated challenges",
      icon: Puzzle,
      accent: "hsl(268, 80%, 65%)",
      glow: "hsla(268, 80%, 65%, 0.35)",
    },
    {
      id: "tournament",
      label: "Tournament",
      desc: "4-player bracket",
      icon: Swords,
      accent: "hsl(14, 85%, 60%)",
      glow: "hsla(14, 85%, 60%, 0.35)",
    },
  ];

  const ACHIEVEMENT_ICONS = {
    crown: Crown,
    star: Star,
    trophy: Trophy,
    zap: Zap,
    flag: Flag,
    sparkles: Sparkles,
  };

  let effectiveNames = $derived.by(() =>
    mode === "bot" ? { ...playerNames, O: BOT_NAME } : { ...playerNames },
  );
  let displayNames = $derived.by(() => currentState?.players ?? effectiveNames);
  let currentState = $derived.by(() => {
    if (mode === "social" || mode === "competitive") {
      return onlineRoom?.state ?? multiplayerPlaceholder;
    }
    return localState;
  });
  let isOnline = $derived.by(() => mode === "social" || mode === "competitive");
  let legalBoards = $derived.by(() => getLegalBoards(currentState));
  let timeLeft = $derived.by(() => {
    if (timerMode === "off") return 0;
    if (timerMode === "chess" && !isOnline) {
      return Math.max(
        0,
        Math.ceil(getChessBankRemaining(currentState.currentPlayer, now)),
      );
    }
    return Math.max(0, Math.ceil(getSharedTimerRemainingMs(now) / 1000));
  });
  let kbdFocus = $derived.by(() => {
    const row = Math.floor(kbdIndex / 9);
    const col = kbdIndex % 9;
    const board = Math.floor(row / 3) * 3 + Math.floor(col / 3);
    const cell = (row % 3) * 3 + (col % 3);
    return { board, cell };
  });
  let statusLine = $derived.by(() => {
    if (currentState.winner === "D") return "Draw";
    if (currentState.winner) {
      return `${currentState.players?.[currentState.winner] ?? "Player"} wins`;
    }
    return `${currentState.players?.[currentState.currentPlayer] ?? "Player"}'s turn`;
  });
  let forcedLabel = $derived.by(() => {
    if (currentState.forcedBoard === null) return "Any board";
    return `Board ${currentState.forcedBoard + 1}`;
  });
  let replayState = $derived.by(() => {
    if (!replay.open || !replay.match) return null;
    const base = createState({
      players: replay.match.players ?? { X: "X", O: "O" },
      turnTimeMs: replay.match.turnTimeMs ?? getEffectiveTurnTimeMs(),
    });
    return replayStateFromMoves(
      replay.match.moves.slice(0, replay.index),
      base,
    );
  });
  let timerPct = $derived.by(() => {
    if (timerMode === "off") return 0;
    if (timerMode === "chess" && !isOnline) {
      const total = chessClockMs / 1000;
      const remaining = getChessBankRemaining(currentState.currentPlayer, now);
      return total > 0 ? (remaining / total) * 100 : 0;
    }
    const total = currentState.turnTimeMs / 1000;
    return total > 0 ? (timeLeft / total) * 100 : 0;
  });
  let arcOffset = $derived(138.23 * (1 - timerPct / 100));
  let timerArcColor = $derived.by(() =>
    timerPct > 50
      ? "var(--success)"
      : timerPct > 25
        ? "var(--warning)"
        : "var(--danger)",
  );
  let timerGradient = $derived.by(() => {
    if (timerPct > 60)
      return `linear-gradient(90deg, var(--win-col), var(--brand))`;
    if (timerPct > 30)
      return `linear-gradient(90deg, var(--warning), var(--brand))`;
    return `linear-gradient(90deg, var(--danger), var(--warning))`;
  });
  let timerLabelText = $derived.by(() =>
    timerMode === "off"
      ? "Off"
      : timerMode === "chess" && !isOnline
        ? formatTime(timeLeft)
        : `${timeLeft}s`,
  );
  let timerRingColor = $derived.by(() => {
    if (timerPct > 60) return "var(--win-col)";
    if (timerPct > 30) return "var(--warning)";
    return "var(--err-col)";
  });
  let timerEnabled = $derived.by(() => timerMode !== "off");
  let hasUnfinishedMatch = $derived.by(() => {
    const localUnfinished = localState?.moves?.length > 0 && !localState.winner;
    const onlineUnfinished =
      onlineRoom?.state?.moves?.length > 0 && !onlineRoom.state.winner;
    return !!(localUnfinished || onlineUnfinished);
  });
  let effectiveBotDifficulty = $derived.by(() => {
    if (adaptiveRate < 0.3) return "easy";
    if (adaptiveRate <= 0.5) return "medium";
    if (adaptiveRate <= 0.75) return "hard";
    return "master";
  });
  let undoGhostMove = $derived.by(() => (mode === "local" ? future[0] : null));
  let multiplayerBanner = $derived.by(() => {
    if (mode !== "social" && mode !== "competitive") return null;
    if (spectator) return "SPECTATING";
    return currentState.currentPlayer === mySymbol ? "YOUR TURN" : "WAITING…";
  });
  let annotationAllowed = $derived.by(
    () => analysisMode || Boolean(currentState.winner),
  );
  let currentRank = $derived.by(() =>
    profile
      ? getRankFromRating(profile.rating ?? 1000)
      : getRankFromRating(1000),
  );
  let adaptivePct = $derived.by(() => Math.round(adaptiveRate * 100));
  let adaptiveAIEnabled = $derived.by(() => adaptiveRate > 0.5);
  let seasonDaysLeft = $derived.by(() => {
    if (!seasonData?.endsAt) return 0;
    const diff = seasonData.endsAt - now;
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  });
  let syncState = $derived.by(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return "offline";
    if (!lastSyncAt) return "stale";
    const diff = now - lastSyncAt;
    if (diff < 30000) return "fresh";
    if (diff < 120000) return "mid";
    return "stale";
  });

  let actualTheme = $derived.by(() => {
    if (themeChoice === "system") {
      if (
        typeof window !== "undefined" &&
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches
      ) {
        return "dark";
      }
      return "light";
    }
    return themeChoice;
  });

  let legalCellSet = $derived.by(() => {
    if (currentState.winner) return new Set();
    if (sharedViewOnly) return new Set();
    if (
      (mode === "social" || mode === "competitive") &&
      currentState.currentPlayer !== mySymbol
    ) {
      return new Set();
    }
    const set = new Set();
    for (let b = 0; b < 9; b += 1) {
      for (let c = 0; c < 9; c += 1) {
        if (
          !validateMove(
            currentState,
            { board: b, cell: c },
            currentState.currentPlayer,
          )
        ) {
          set.add(`${b}-${c}`);
        }
      }
    }
    return set;
  });

  const BOT_TONE = {
    easy: "Makes intentional mistakes. Perfect for beginners.",
    medium: "Plays reasonably but misses complex tactics.",
    hard: "Strong tactical play. Will punish your mistakes.",
    master: "Optimal play. Will win unless you play perfectly.",
  };

  function rateLimit(key, maxCalls, windowMs) {
    const nowTime = Date.now();
    const entry = rateLimiters.get(key) ?? { calls: [], blocked: false };
    entry.calls = entry.calls.filter((time) => nowTime - time < windowMs);
    if (entry.calls.length >= maxCalls) return false;
    entry.calls.push(nowTime);
    rateLimiters.set(key, entry);
    return true;
  }

  function sanitizeInput(str, maxLen = 200) {
    if (typeof str !== "string") return "";
    return str
      .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  }

  function sanitizeRoomCode(value) {
    return sanitizeInput(value ?? "", 8)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 8);
  }

  function generateToken() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return Array.from({ length: 32 }, () =>
      Math.floor(Math.random() * 16).toString(16),
    ).join("");
  }

  function initVoice() {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.getVoices();
    voiceReady = true;
  }

  function speak(text) {
    if (
      !voiceEnabled ||
      typeof window === "undefined" ||
      !window.speechSynthesis ||
      !text
    )
      return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = voiceRate;
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find(
        (voice) => voice.lang.startsWith("en") && voice.name.includes("Google"),
      ) ??
      voices.find((voice) => voice.lang.startsWith("en")) ??
      voices[0];
    if (preferred) utter.voice = preferred;
    window.speechSynthesis.speak(utter);
  }

  function showNextAchievement() {
    if (currentAchievement || achievementQueue.length === 0) return;
    currentAchievement = achievementQueue.shift();
    achievementVisible = true;
    if (achievementTimer) clearTimeout(achievementTimer);
    achievementTimer = setTimeout(() => {
      achievementVisible = false;
      setTimeout(() => {
        currentAchievement = null;
        achievementQueue = [...achievementQueue];
        showNextAchievement();
      }, 350);
    }, 4200);
  }

  function queueAchievement(achievement) {
    achievementQueue = [...achievementQueue, achievement];
    showNextAchievement();
  }

  function formatRelativeTime(ts) {
    const diff = Date.now() - ts;
    if (diff < 60000) return "just now";
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    return `${Math.floor(diff / 3600000)}h ago`;
  }

  function normalizeBoardTheme(themeName) {
    if (!themeName) return "obsidian";
    const lowered = String(themeName).toLowerCase();
    const mapped = BOARD_THEME_ALIASES[lowered] ?? lowered;
    return BOARD_THEMES[mapped] ? mapped : "obsidian";
  }

  function getFontScaleValue(scaleName) {
    if (scaleName === "small") return "0.9";
    if (scaleName === "large") return "1.1";
    return "1";
  }

  function getEffectiveTurnTimeMs() {
    if (timerMode === "blitz") return 5000;
    if (timerMode === "off") return turnTimeMs;
    return turnTimeMs;
  }

  function commitNames() {
    playerNames = {
      X: sanitizeInput(playerNames.X, 24) || "Player 1",
      O: sanitizeInput(playerNames.O, 24) || "Player 2",
    };
    myName = sanitizeInput(myName, 24) || "Player";
    updatePlayerNames();
    saveSettings();
  }

  function notify(message, tone = "info", options = {}) {
    const id = `${Date.now()}-${Math.random()}`;
    const {
      persistent = false,
      actions = [],
      duration = 3200,
      title = null,
      subtitle = null,
    } = options;
    toastList = [
      ...toastList,
      { id, message, tone, actions, persistent, duration, title, subtitle },
    ];
    if (!persistent) {
      setTimeout(() => {
        toastList = toastList.filter((toast) => toast.id !== id);
      }, duration);
    }
  }

  function dismissToast(id) {
    toastList = toastList.filter((toast) => toast.id !== id);
  }

  function ensureAudioContext() {
    if (audioCtx || typeof window === "undefined") return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = new Ctx();
  }

  function playSound(type) {
    if (!soundEnabled || typeof window === "undefined") return;
    ensureAudioContext();
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") audioCtx.resume();
    const t = audioCtx.currentTime;
    const volume = Math.max(0, Math.min(100, soundVolume)) / 100;

    const voice = (typeName, frequency, gainValue, startAt, stopAt) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = typeName;
      osc.frequency.setValueAtTime(frequency, startAt);
      gain.gain.setValueAtTime(gainValue * volume, startAt);
      gain.gain.exponentialRampToValueAtTime(0.001, stopAt);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(startAt);
      osc.stop(stopAt);
    };

    const sounds = {
      move: () => {
        voice("sine", 320, 0.06, t, t + 0.08);
      },
      board: () => {
        [
          [280, t, t + 0.25],
          [420, t + 0.05, t + 0.3],
        ].forEach(([frequency, startAt, stopAt]) => {
          voice("sine", frequency, 0.07, startAt, stopAt);
        });
      },
      win: () => {
        [440, 554, 660].forEach((frequency, index) => {
          const startAt = t + index * 0.08;
          voice("sine", frequency, 0.08, startAt, startAt + 0.37);
        });
      },
      error: () => {
        voice("square", 100, 0.04, t, t + 0.12);
      },
      tick: () => {
        voice("triangle", 800, 0.03, t, t + 0.04);
      },
    };

    sounds[type]?.();
  }

  function saveSettings() {
    if (typeof localStorage === "undefined") return;
    const data = {
      themeChoice,
      boardTheme,
      highContrast,
      soundEnabled,
      soundVolume,
      voiceEnabled,
      voiceRate,
      botDifficulty,
      turnTimeMs,
      timerMode,
      chessClockMs,
      chessIncrementSec,
      timerStyle,
      fontScale,
      symbolStyle,
      timerPosition,
      playerNames,
      myName,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  function loadSettings() {
    if (typeof localStorage === "undefined") return;
    const data = localStorage.getItem(STORAGE_KEY);
    if (!data) return;
    try {
      const parsed = JSON.parse(data);
      const savedTheme = parsed.themeChoice ?? parsed.theme ?? themeChoice;
      themeChoice = ["dark", "light", "system"].includes(savedTheme)
        ? savedTheme
        : "dark";
      theme = themeChoice;
      boardTheme = normalizeBoardTheme(parsed.boardTheme ?? boardTheme);
      highContrast = parsed.highContrast ?? highContrast;
      soundEnabled = parsed.soundEnabled ?? soundEnabled;
      soundVolume = parsed.soundVolume ?? soundVolume;
      voiceEnabled = parsed.voiceEnabled ?? voiceEnabled;
      voiceRate = parsed.voiceRate ?? voiceRate;
      botDifficulty = parsed.botDifficulty ?? botDifficulty;
      turnTimeMs = parsed.turnTimeMs ?? turnTimeMs;
      timerMode = ["off", "shared", "chess", "blitz"].includes(parsed.timerMode)
        ? parsed.timerMode
        : timerMode;
      chessClockMs = parsed.chessClockMs ?? chessClockMs;
      chessIncrementSec = parsed.chessIncrementSec ?? chessIncrementSec;
      timerStyle = parsed.timerStyle ?? timerStyle;
      fontScale = parsed.fontScale ?? fontScale;
      symbolStyle = parsed.symbolStyle ?? symbolStyle;
      timerPosition = parsed.timerPosition ?? timerPosition;
      playerNames = parsed.playerNames ?? playerNames;
      myName = parsed.myName ?? myName;
    } catch {
      /* ignore */
    }
  }

  function persistHistory() {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(HISTORY_KEY, JSON.stringify(matchHistory));
  }

  function loadHistory() {
    if (typeof localStorage === "undefined") return;
    const data = localStorage.getItem(HISTORY_KEY);
    if (!data) return;
    try {
      matchHistory = JSON.parse(data);
    } catch {
      matchHistory = [];
    }
  }

  function persistScoreboard() {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SCORE_KEY, JSON.stringify(scoreboard));
  }

  function loadScoreboard() {
    if (typeof localStorage === "undefined") return;
    const data = localStorage.getItem(SCORE_KEY);
    if (!data) return;
    try {
      scoreboard = JSON.parse(data);
    } catch {
      /* ignore */
    }
  }

  function loadSeason() {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(SEASON_KEY);
    const nowTime = Date.now();
    if (!raw) {
      seasonData = {
        season: 1,
        endsAt: nowTime + 1000 * 60 * 60 * 24 * 30,
        trophies: [],
        startRating: profile?.rating ?? 1000,
      };
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      seasonData = {
        season: parsed.season ?? 1,
        endsAt: parsed.endsAt ?? nowTime + 1000 * 60 * 60 * 24 * 30,
        trophies: Array.isArray(parsed.trophies) ? parsed.trophies : [],
        startRating: parsed.startRating ?? profile?.rating ?? 1000,
      };
    } catch {
      seasonData = {
        season: 1,
        endsAt: nowTime + 1000 * 60 * 60 * 24 * 30,
        trophies: [],
        startRating: profile?.rating ?? 1000,
      };
    }
  }

  function persistSeason() {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SEASON_KEY, JSON.stringify(seasonData));
  }

  function maybeAdvanceSeason() {
    if (mode !== "competitive") return;
    const nowTime = Date.now();
    if (!seasonData.endsAt) return;
    if (nowTime < seasonData.endsAt) return;
    const trophies = [...(seasonData.trophies ?? []), currentRank.name];
    seasonData = {
      season: (seasonData.season ?? 1) + 1,
      endsAt: nowTime + 1000 * 60 * 60 * 24 * 30,
      trophies,
      startRating: profile?.rating ?? 1000,
    };
    persistSeason();
    notify("New Season!", "trophy");
  }

  function saveLocalGameNow() {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(
      SAVED_GAME_KEY,
      serializeState(cloneState(localState)),
    );
  }

  function saveLocalGameDebounced() {
    if (typeof localStorage === "undefined") return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveLocalGameNow();
    }, 400);
  }

  function loadLocalGame() {
    if (typeof localStorage === "undefined") return;
    const data = localStorage.getItem(SAVED_GAME_KEY);
    if (!data) return;
    try {
      const parsed = deserializeState(data);
      localState = parsed;
      sharedViewOnly = false;
    } catch {
      /* ignore */
    }
  }

  function resetLocalGame({ keepHistory = false } = {}) {
    const effectiveTurnTimeMs = getEffectiveTurnTimeMs();
    if (botThinkTimer) clearTimeout(botThinkTimer);
    botThinkTimer = null;
    botThinking = false;
    botCandidates = [];
    clearCellError();
    localState = createState({
      players: effectiveNames,
      turnTimeMs: effectiveTurnTimeMs,
    });
    localState.turnEndsAt = Date.now() + effectiveTurnTimeMs;
    sharedViewOnly = false;
    if (timerMode === "chess") {
      playerBanks = {
        X: Math.floor(chessClockMs / 1000),
        O: Math.floor(chessClockMs / 1000),
      };
    }
    if (!keepHistory) {
      past = [];
      future = [];
    }
    replay.playing = false;
    replay.index = 0;
    saveLocalGameNow();
  }

  function updatePlayerNames() {
    if (mode !== "tournament") {
      localState.players = { ...effectiveNames };
      localState.turnTimeMs = getEffectiveTurnTimeMs();
      localState.updatedAt = Date.now();
    }
    multiplayerPlaceholder.players = { ...playerNames };
    multiplayerPlaceholder.turnTimeMs = getEffectiveTurnTimeMs();
    multiplayerPlaceholder.updatedAt = Date.now();
  }

  function applySettings() {
    updatePlayerNames();
    saveSettings();
    lastSettingsSnapshot = JSON.stringify({
      playerNames,
      myName,
      botDifficulty,
      turnTimeMs,
      timerMode,
      chessClockMs,
      chessIncrementSec,
      timerPosition,
      boardTheme,
      highContrast,
      voiceEnabled,
      voiceRate,
      fontScale,
      symbolStyle,
      soundVolume,
      themeChoice,
      timerStyle,
    });
    settingsDirty = false;
    settingsSaved = true;
    if (timerMode === "chess") {
      playerBanks = {
        X: Math.floor(chessClockMs / 1000),
        O: Math.floor(chessClockMs / 1000),
      };
    }
    saveLocalGameDebounced();
  }

  function getWinLineClass(winLine) {
    if (!winLine) return "";
    return WIN_LINE_MAP[winLine.join(",")] ?? "";
  }

  function formatTime(seconds) {
    const safe = Math.max(0, Math.floor(seconds));
    const mm = Math.floor(safe / 60)
      .toString()
      .padStart(2, "0");
    const ss = Math.floor(safe % 60)
      .toString()
      .padStart(2, "0");
    return `${mm}:${ss}`;
  }

  function getTurnStartAt(state = currentState) {
    return state?.lastMove?.at ?? state?.createdAt ?? Date.now();
  }

  function getSharedTimerRemainingMs(stamp = Date.now(), state = currentState) {
    return Math.max(0, (state?.turnEndsAt ?? stamp) - stamp);
  }

  function getChessBankRemaining(
    player,
    stamp = Date.now(),
    state = currentState,
  ) {
    const base = playerBanks[player] ?? 0;
    if (timerMode !== "chess" || isOnline) return base;
    if (state?.winner) return base;
    if (state?.currentPlayer !== player) return base;
    const elapsed = (stamp - getTurnStartAt(state)) / 1000;
    return Math.max(0, base - elapsed);
  }

  function getCellErrorMessage(error) {
    if (error === "Forced board" && currentState.forcedBoard !== null) {
      return `Play on Board ${currentState.forcedBoard + 1}`;
    }
    if (error === "Cell occupied") return "Cell taken";
    if (error === "Board unavailable") return "Board locked";
    return error;
  }

  function clearCellError() {
    errorTooltip = null;
    errorCell = null;
    if (errorTooltipTimer) clearTimeout(errorTooltipTimer);
    if (errorFlashTimer) clearTimeout(errorFlashTimer);
    errorTooltipTimer = null;
    errorFlashTimer = null;
  }

  function showCellError(board, cell, error) {
    clearCellError();
    errorCell = { board, cell };
    errorTooltip = { board, cell, message: getCellErrorMessage(error) };
    playSound("error");
    errorFlashTimer = setTimeout(() => {
      if (errorCell?.board === board && errorCell?.cell === cell) {
        errorCell = null;
      }
      errorFlashTimer = null;
    }, 400);
    errorTooltipTimer = setTimeout(() => {
      if (errorTooltip?.board === board && errorTooltip?.cell === cell) {
        errorTooltip = null;
      }
      errorTooltipTimer = null;
    }, 1500);
  }

  function syncUrgencyClasses(secondsLeft) {
    const urgent = secondsLeft <= 10 && secondsLeft > 0 && !currentState.winner;
    const critical = secondsLeft <= 5 && secondsLeft > 0 && !currentState.winner;
    boardZoneEl?.classList.toggle("timer-urgent", urgent);
    boardZoneEl?.classList.toggle("timer-critical", critical);
  }

  function updateSharedTimerDom(stamp = Date.now()) {
    if (!arcFillEl || !timerTextEl) return;
    const totalMs = currentState.turnTimeMs ?? getEffectiveTurnTimeMs();
    const remainingMs = getSharedTimerRemainingMs(stamp);
    const pct = totalMs > 0 ? remainingMs / totalMs : 0;
    const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
    const offset = 138.23 * (1 - pct);
    const color =
      pct > 0.5 ? "var(--success)" : pct > 0.25 ? "var(--warning)" : "var(--danger)";

    arcFillEl.style.strokeDashoffset = `${offset}`;
    arcFillEl.style.stroke = color;
    timerTextEl.textContent = `${seconds}`;
    timerTextEl.setAttribute("font-size", seconds <= 5 ? "14" : "11");
    arcTimerEl?.setAttribute(
      "aria-label",
      `Turn timer: ${seconds} seconds remaining`,
    );

    if (
      timerLastSecond !== seconds &&
      seconds <= 5 &&
      seconds > 0 &&
      !currentState.winner
    ) {
      playSound("tick");
    }
    timerLastSecond = seconds;
    syncUrgencyClasses(seconds);
  }

  function updateChessBankDom(stamp = Date.now()) {
    const total = chessClockMs / 1000;
    for (const symbol of ["X", "O"]) {
      const remaining = getChessBankRemaining(symbol, stamp);
      const pct = total > 0 ? (remaining / total) * 100 : 0;
      const fillEl = symbol === "X" ? bankFillXEl : bankFillOEl;
      const timeEl = symbol === "X" ? bankTimeXEl : bankTimeOEl;
      if (fillEl) {
        fillEl.style.height = `${pct}%`;
        fillEl.style.width = `${pct}%`;
      }
      if (timeEl) {
        timeEl.textContent = formatTime(remaining);
      }
    }
    const activeSeconds = Math.ceil(
      getChessBankRemaining(currentState.currentPlayer, stamp),
    );
    syncUrgencyClasses(activeSeconds);
  }

  function refreshTimerVisuals(stamp = Date.now()) {
    if (timerMode === "off" || currentState.winner) {
      timerLastSecond = null;
      boardZoneEl?.classList.remove("timer-urgent", "timer-critical");
      return;
    }
    if (timerMode === "chess" && !isOnline) {
      updateChessBankDom(stamp);
      return;
    }
    updateSharedTimerDom(stamp);
  }

  function formatMs(ms) {
    if (typeof ms !== "number") return "";
    const sec = ms / 1000;
    return `${sec.toFixed(1)}s`;
  }

  function closeWinModal() {
    if (confettiRaf) cancelAnimationFrame(confettiRaf);
    confettiRaf = null;
    const ctx = confettiCanvasEl?.getContext?.("2d");
    if (ctx && confettiCanvasEl) {
      ctx.clearRect(0, 0, confettiCanvasEl.width, confettiCanvasEl.height);
    }
    winModal = { ...winModal, open: false };
  }

  function spawnConfetti(winner) {
    const canvas = confettiCanvasEl;
    if (!canvas || typeof window === "undefined") return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (confettiRaf) cancelAnimationFrame(confettiRaf);
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors =
      winner === "X"
        ? ["#f5a623", "#ffd166", "#ffffff"]
        : winner === "O"
          ? ["#29b6f6", "#81d4fa", "#ffffff"]
          : ["#3daeff", "#34d87a", "#ffffff"];

    const particles = Array.from({ length: 80 }, () => ({
      x: Math.random() * canvas.width,
      y: -10,
      dx: (Math.random() - 0.5) * 6,
      dy: -(8 + Math.random() * 8),
      r: 4 + Math.random() * 5,
      color: colors[Math.floor(Math.random() * colors.length)],
      shape: Math.random() > 0.5 ? "circle" : "rect",
      rot: Math.random() * Math.PI * 2,
      drot: (Math.random() - 0.5) * 0.2,
      alpha: 1,
    }));
    const startedAt = Date.now();

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const elapsed = Date.now() - startedAt;
      if (elapsed > 2500) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        confettiRaf = null;
        return;
      }

      for (const particle of particles) {
        particle.dy += 0.35;
        particle.x += particle.dx;
        particle.y += particle.dy;
        particle.rot += particle.drot;
        if (elapsed > 2000) particle.alpha = Math.max(0, particle.alpha - 0.02);

        ctx.save();
        ctx.globalAlpha = particle.alpha;
        ctx.fillStyle = particle.color;
        ctx.translate(particle.x, particle.y);
        ctx.rotate(particle.rot);
        if (particle.shape === "circle") {
          ctx.beginPath();
          ctx.arc(0, 0, particle.r, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-particle.r / 2, -particle.r / 2, particle.r, particle.r);
        }
        ctx.restore();
      }

      confettiRaf = requestAnimationFrame(draw);
    };

    confettiRaf = requestAnimationFrame(draw);
  }

  function setMode(nextMode) {
    mode = nextMode;
    if (typeof localStorage !== "undefined") {
      const persisted =
        nextMode === "social" || nextMode === "competitive"
          ? "local"
          : nextMode;
      localStorage.setItem(MODE_KEY, persisted);
    }
    if (nextMode === "social" || nextMode === "competitive") {
      multiplayerPlaceholder.mode = nextMode;
    }
    if (nextMode === "local" || nextMode === "bot") {
      lastLocalMode = nextMode;
      if (typeof localStorage !== "undefined")
        localStorage.setItem(LAST_LOCAL_MODE_KEY, nextMode);
    }
  }

  function openMenu() {
    sidebarOpen = !sidebarOpen;
    panelTab = "settings";
  }

  function promptInstall() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    showInstallPrompt = false;
    deferredPrompt = null;
  }

  function togglePanel(section) {
    const next = !panelSections[section];
    panelSections = { ...panelSections, [section]: next };
    if (section === "chat" && next) chatUnread = 0;
  }

  function openPanelTab(nextTab) {
    panelTab = nextTab;
    if (nextTab === "game") panelSections = { ...panelSections, chat: true };
    sidebarOpen = true;
    if (nextTab === "game") chatUnread = 0;
  }

  function dismissOnboarding() {
    onboardingOpen = false;
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("uttt-onboarded", "1");
    }
  }

  function startFromOnboarding() {
    const nextMode = onboardingChoice === "online" ? "social" : onboardingChoice;
    dismissOnboarding();
    startMode(nextMode);
  }

  function captureFocus() {
    if (typeof document !== "undefined") {
      lastFocusElement = document.activeElement;
    }
  }

  function resumeGame() {
    if (onlineRoom?.state?.mode) {
      setMode(onlineRoom.state.mode);
    } else if (localState?.moves?.length > 0) {
      setMode(lastLocalMode);
    }
    menuOpen = false;
    screen = "game";
  }

  function previewMode(nextMode) {
    menuModePreview = nextMode;
  }

  function commitMode(nextMode) {
    startMode(nextMode);
  }

  function startMode(nextMode) {
    if (mode === "competitive") leaveCompetitiveQueue();
    if (mode === "social" || mode === "competitive") onlineRoom = null;
    if (nextMode !== "competitive")
      queueStatus = { queued: false, position: 0, tier: "" };
    sharedViewOnly = false;
    if (nextMode === "competitive") {
      if (!authUser) {
        openAuthModal("signin");
        pendingCompetitiveStart = true;
        return;
      }
      joinCompetitiveQueue();
      sidebarOpen = true;
      return;
    }
    setMode(nextMode);
    menuOpen = false;
    screen = "game";
    pendingDrawFrom = null;
    rematchVotes = [];
    spectator = false;
    if (nextMode === "puzzle") {
      loadPuzzle(puzzleIndex);
      sidebarOpen = true;
      return;
    }
    if (nextMode === "tournament") {
      startTournament();
      sidebarOpen = true;
      return;
    }
    if (nextMode === "local" || nextMode === "bot") {
      onlineRoom = null;
      resetLocalGame();
      return;
    }
    if (nextMode === "social") {
      onlineRoom = null;
      socialCode = "";
      sidebarOpen = true;
      return;
    }
  }

  function openRules() {
    captureFocus();
    rulesOpen = true;
    screen = "rules";
  }

  function closeRules() {
    rulesOpen = false;
    screen = "game";
  }

  function openAuthModal(nextMode = authModal.mode) {
    captureFocus();
    authModal = { ...authModal, open: true, mode: nextMode };
  }

  async function handleEmailSignIn() {
    try {
      await signInEmail(authForm.email, authForm.password);
      closeAuthModal();
      authForm = { ...authForm, password: "" };
    } catch {
      notify("Sign-in failed", "error");
    }
  }

  async function handleEmailSignUp() {
    try {
      await signUpEmail(
        authForm.email,
        authForm.password,
        authForm.displayName,
      );
      closeAuthModal();
      authForm = { ...authForm, password: "" };
    } catch {
      notify("Sign-up failed", "error");
    }
  }

  async function handleGoogleSignIn() {
    try {
      await signInGoogle();
      closeAuthModal();
    } catch {
      notify("Google sign-in failed", "error");
    }
  }

  function closeAuthModal() {
    authModal = { ...authModal, open: false };
    pendingCompetitiveStart = false;
  }

  async function handleSignOut() {
    await signOutUser();
    profile = null;
    authUser = null;
  }

  function recordMatch(state, reason = "ended") {
    const entry = {
      id: state.id,
      mode,
      winner: state.winner ?? "D",
      reason,
      players: { ...state.players },
      moves: state.moves,
      botDifficulty: mode === "bot" ? effectiveBotDifficulty : null,
      createdAt: state.createdAt,
      endedAt: Date.now(),
      turnTimeMs: state.turnTimeMs,
    };
    matchHistory = [entry, ...matchHistory].slice(0, 30);
    persistHistory();
    awardAchievements(state, entry);
    maybeAdvanceSeason();
    syncStatsDebounced();
    syncSavedGame(state);
  }

  function updateLocalScore(winner) {
    if (mode === "puzzle") return;
    if (winner === "D" || !winner) {
      scoreboard = { ...scoreboard, draws: scoreboard.draws + 1 };
    } else if (winner === "X") {
      scoreboard = { ...scoreboard, X: scoreboard.X + 1 };
    } else {
      scoreboard = { ...scoreboard, O: scoreboard.O + 1 };
    }
    persistScoreboard();
    syncStatsDebounced();
  }

  function loadAdaptive() {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(ADAPTIVE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      adaptiveHistory = Array.isArray(parsed.history) ? parsed.history : [];
      adaptiveRate =
        typeof parsed.rate === "number" ? parsed.rate : adaptiveRate;
    } catch {
      /* ignore */
    }
  }

  function persistAdaptive() {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(
      ADAPTIVE_KEY,
      JSON.stringify({ history: adaptiveHistory, rate: adaptiveRate }),
    );
  }

  function updateAdaptiveOutcome(winner) {
    if (mode !== "bot") return;
    const outcome =
      winner === "X" ? 1 : winner === "O" ? 0 : winner === "D" ? 0.5 : 0.5;
    adaptiveHistory = [...adaptiveHistory, outcome].slice(-10);
    adaptiveRate = adaptiveRate * 0.7 + outcome * 0.3;
    persistAdaptive();
  }

  const PUZZLE_STATES = [
    '{"id":"9b0aadda-3110-45e1-a843-cf53693e528e","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":["X","X","X",null,null,null,null,null,null],"winner":"X","winLine":[0,1,2],"lastMove":2},{"cells":["X","X","X",null,null,null,null,null,null],"winner":"X","winLine":[0,1,2],"lastMove":2},{"cells":["X","X",null,null,"O",null,null,null,null],"winner":null,"winLine":null,"lastMove":4},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":2,"cell":4,"player":"O","at":1773843636457},"moves":[{"board":0,"cell":0,"player":"X","at":1773843636449},{"board":0,"cell":1,"player":"X","at":1773843636450},{"board":0,"cell":2,"player":"X","at":1773843636451},{"board":1,"cell":0,"player":"X","at":1773843636452},{"board":1,"cell":1,"player":"X","at":1773843636453},{"board":1,"cell":2,"player":"X","at":1773843636454},{"board":2,"cell":0,"player":"X","at":1773843636455},{"board":2,"cell":1,"player":"X","at":1773843636456},{"board":2,"cell":4,"player":"O","at":1773843636457}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661449,"createdAt":1773843636449,"updatedAt":1773843636457}',
    '{"id":"752aa2c1-eb17-4759-9307-e36d64457a52","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":["X","X","X",null,null,null,null,null,null],"winner":"X","winLine":[0,1,2],"lastMove":2},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":["X","X","X",null,null,null,null,null,null],"winner":"X","winLine":[0,1,2],"lastMove":2},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":["X",null,null,"X","O",null,null,null,null],"winner":null,"winLine":null,"lastMove":4},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":6,"cell":4,"player":"O","at":1773843636458},"moves":[{"board":0,"cell":0,"player":"X","at":1773843636450},{"board":0,"cell":1,"player":"X","at":1773843636451},{"board":0,"cell":2,"player":"X","at":1773843636452},{"board":3,"cell":0,"player":"X","at":1773843636453},{"board":3,"cell":1,"player":"X","at":1773843636454},{"board":3,"cell":2,"player":"X","at":1773843636455},{"board":6,"cell":0,"player":"X","at":1773843636456},{"board":6,"cell":3,"player":"X","at":1773843636457},{"board":6,"cell":4,"player":"O","at":1773843636458}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661450,"createdAt":1773843636450,"updatedAt":1773843636458}',
    '{"id":"f4446d2c-e876-404d-be9c-57bdcb3d401b","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":["X",null,null,null,"X",null,null,null,"X"],"winner":"X","winLine":[0,4,8],"lastMove":8},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":["X",null,null,null,"X",null,null,null,"X"],"winner":"X","winLine":[0,4,8],"lastMove":8},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":["X","O",null,null,"X",null,null,null,null],"winner":null,"winLine":null,"lastMove":1}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":8,"cell":1,"player":"O","at":1773843636458},"moves":[{"board":0,"cell":0,"player":"X","at":1773843636450},{"board":0,"cell":4,"player":"X","at":1773843636451},{"board":0,"cell":8,"player":"X","at":1773843636452},{"board":4,"cell":0,"player":"X","at":1773843636453},{"board":4,"cell":4,"player":"X","at":1773843636454},{"board":4,"cell":8,"player":"X","at":1773843636455},{"board":8,"cell":0,"player":"X","at":1773843636456},{"board":8,"cell":4,"player":"X","at":1773843636457},{"board":8,"cell":1,"player":"O","at":1773843636458}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661450,"createdAt":1773843636450,"updatedAt":1773843636458}',
    '{"id":"c47bba9a-995f-45a4-8132-594a61126e46","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,"X",null,null,"X",null,null,"X"],"winner":"X","winLine":[2,5,8],"lastMove":8},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,"X",null,null,"X",null,null,"X"],"winner":"X","winLine":[2,5,8],"lastMove":8},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,"X",null,"O","X",null,null,null],"winner":null,"winLine":null,"lastMove":4}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":8,"cell":4,"player":"O","at":1773843636458},"moves":[{"board":2,"cell":2,"player":"X","at":1773843636450},{"board":2,"cell":5,"player":"X","at":1773843636451},{"board":2,"cell":8,"player":"X","at":1773843636452},{"board":5,"cell":2,"player":"X","at":1773843636453},{"board":5,"cell":5,"player":"X","at":1773843636454},{"board":5,"cell":8,"player":"X","at":1773843636455},{"board":8,"cell":2,"player":"X","at":1773843636456},{"board":8,"cell":5,"player":"X","at":1773843636457},{"board":8,"cell":4,"player":"O","at":1773843636458}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661450,"createdAt":1773843636450,"updatedAt":1773843636458}',
    '{"id":"627cb0f4-115d-44c0-862b-c84290b8b9af","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,"X","X","X"],"winner":"X","winLine":[6,7,8],"lastMove":8},{"cells":[null,null,null,null,null,null,"X","X","X"],"winner":"X","winLine":[6,7,8],"lastMove":8},{"cells":[null,null,null,null,"O",null,"X","X",null],"winner":null,"winLine":null,"lastMove":4}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":8,"cell":4,"player":"O","at":1773843636458},"moves":[{"board":6,"cell":6,"player":"X","at":1773843636450},{"board":6,"cell":7,"player":"X","at":1773843636451},{"board":6,"cell":8,"player":"X","at":1773843636452},{"board":7,"cell":6,"player":"X","at":1773843636453},{"board":7,"cell":7,"player":"X","at":1773843636454},{"board":7,"cell":8,"player":"X","at":1773843636455},{"board":8,"cell":6,"player":"X","at":1773843636456},{"board":8,"cell":7,"player":"X","at":1773843636457},{"board":8,"cell":4,"player":"O","at":1773843636458}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661450,"createdAt":1773843636450,"updatedAt":1773843636458}',
    '{"id":"3eaaad09-7e6b-41a2-9347-8d4c1518878f","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":["X",null,null,null,"X",null,null,null,"X"],"winner":"X","winLine":[0,4,8],"lastMove":8},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,"X",null,"X",null,"X",null,null],"winner":"X","winLine":[2,4,6],"lastMove":6},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,"X","O",null,"X",null,null,null,null],"winner":null,"winLine":null,"lastMove":2},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":7,"cell":2,"player":"O","at":1773843636458},"moves":[{"board":1,"cell":0,"player":"X","at":1773843636450},{"board":1,"cell":4,"player":"X","at":1773843636451},{"board":1,"cell":8,"player":"X","at":1773843636452},{"board":4,"cell":2,"player":"X","at":1773843636453},{"board":4,"cell":4,"player":"X","at":1773843636454},{"board":4,"cell":6,"player":"X","at":1773843636455},{"board":7,"cell":1,"player":"X","at":1773843636456},{"board":7,"cell":4,"player":"X","at":1773843636457},{"board":7,"cell":2,"player":"O","at":1773843636458}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661450,"createdAt":1773843636450,"updatedAt":1773843636458}',
    '{"id":"0f5ebcec-5bd5-4ac9-ac9f-e9b937c10490","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":["X",null,null,"X",null,null,"X",null,null],"winner":"X","winLine":[0,3,6],"lastMove":6},{"cells":["X","X","X",null,null,null,null,null,null],"winner":"X","winLine":[0,1,2],"lastMove":2},{"cells":["X",null,null,"X","O",null,null,null,null],"winner":null,"winLine":null,"lastMove":4},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":5,"cell":4,"player":"O","at":1773843636458},"moves":[{"board":3,"cell":0,"player":"X","at":1773843636450},{"board":3,"cell":3,"player":"X","at":1773843636451},{"board":3,"cell":6,"player":"X","at":1773843636452},{"board":4,"cell":0,"player":"X","at":1773843636453},{"board":4,"cell":1,"player":"X","at":1773843636454},{"board":4,"cell":2,"player":"X","at":1773843636455},{"board":5,"cell":0,"player":"X","at":1773843636456},{"board":5,"cell":3,"player":"X","at":1773843636457},{"board":5,"cell":4,"player":"O","at":1773843636458}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661450,"createdAt":1773843636450,"updatedAt":1773843636458}',
    '{"id":"2e2e9dcf-5d81-45b7-a7f4-9bad2ee9f977","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":["X",null,null,null,"X",null,null,null,"X"],"winner":"X","winLine":[0,4,8],"lastMove":8},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,"X",null,"X",null,"X",null,null],"winner":"X","winLine":[2,4,6],"lastMove":6},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,"O","X",null,"X",null,null,null,null],"winner":null,"winLine":null,"lastMove":1},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":6,"cell":1,"player":"O","at":1773843636458},"moves":[{"board":2,"cell":0,"player":"X","at":1773843636450},{"board":2,"cell":4,"player":"X","at":1773843636451},{"board":2,"cell":8,"player":"X","at":1773843636452},{"board":4,"cell":2,"player":"X","at":1773843636453},{"board":4,"cell":4,"player":"X","at":1773843636454},{"board":4,"cell":6,"player":"X","at":1773843636455},{"board":6,"cell":2,"player":"X","at":1773843636456},{"board":6,"cell":4,"player":"X","at":1773843636457},{"board":6,"cell":1,"player":"O","at":1773843636458}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661450,"createdAt":1773843636450,"updatedAt":1773843636458}',
    '{"id":"ce2e5e51-6ec4-4c13-9663-0ed703e47250","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":["X",null,null,null,"X",null,null,null,"X"],"winner":"X","winLine":[0,4,8],"lastMove":8},{"cells":[null,null,"X",null,"X",null,"X",null,null],"winner":"X","winLine":[2,4,6],"lastMove":6},{"cells":["X","O",null,null,null,null,null,null,"X"],"winner":null,"winLine":null,"lastMove":1},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":2,"cell":1,"player":"O","at":1773843636458},"moves":[{"board":0,"cell":0,"player":"X","at":1773843636450},{"board":0,"cell":4,"player":"X","at":1773843636451},{"board":0,"cell":8,"player":"X","at":1773843636452},{"board":1,"cell":2,"player":"X","at":1773843636453},{"board":1,"cell":4,"player":"X","at":1773843636454},{"board":1,"cell":6,"player":"X","at":1773843636455},{"board":2,"cell":0,"player":"X","at":1773843636456},{"board":2,"cell":8,"player":"X","at":1773843636457},{"board":2,"cell":1,"player":"O","at":1773843636458}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661450,"createdAt":1773843636450,"updatedAt":1773843636458}',
    '{"id":"e939a3fd-2cbe-49b8-ba85-c5c3a45907e0","mode":"puzzle","players":{"X":"Player 1","O":"Player 2"},"boards":[{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":[null,null,null,null,null,null,null,null,null],"winner":null,"winLine":null,"lastMove":null},{"cells":["X",null,null,null,"X",null,null,null,"X"],"winner":"X","winLine":[0,4,8],"lastMove":8},{"cells":["X",null,null,null,"X",null,null,null,"X"],"winner":"X","winLine":[0,4,8],"lastMove":8},{"cells":["X","O",null,null,"X",null,null,null,null],"winner":null,"winLine":null,"lastMove":1}],"currentPlayer":"X","forcedBoard":null,"winner":null,"winLine":null,"status":"playing","lastMove":{"board":8,"cell":1,"player":"O","at":1773843636458},"moves":[{"board":6,"cell":0,"player":"X","at":1773843636450},{"board":6,"cell":4,"player":"X","at":1773843636451},{"board":6,"cell":8,"player":"X","at":1773843636452},{"board":7,"cell":0,"player":"X","at":1773843636453},{"board":7,"cell":4,"player":"X","at":1773843636454},{"board":7,"cell":8,"player":"X","at":1773843636455},{"board":8,"cell":0,"player":"X","at":1773843636456},{"board":8,"cell":4,"player":"X","at":1773843636457},{"board":8,"cell":1,"player":"O","at":1773843636458}],"moveCount":9,"turnTimeMs":25000,"turnEndsAt":1773843661450,"createdAt":1773843636450,"updatedAt":1773843636458}',
  ];

  const puzzles = [
    {
      id: "p1",
      title: "Line It Up",
      difficulty: "Beginner",
      state: PUZZLE_STATES[0],
    },
    {
      id: "p2",
      title: "Left Column",
      difficulty: "Beginner",
      state: PUZZLE_STATES[1],
    },
    {
      id: "p3",
      title: "Diagonal Finish",
      difficulty: "Beginner",
      state: PUZZLE_STATES[2],
    },
    {
      id: "p4",
      title: "Right Column",
      difficulty: "Beginner",
      state: PUZZLE_STATES[3],
    },
    {
      id: "p5",
      title: "Bottom Sweep",
      difficulty: "Intermediate",
      state: PUZZLE_STATES[4],
    },
    {
      id: "p6",
      title: "Center Column",
      difficulty: "Intermediate",
      state: PUZZLE_STATES[5],
    },
    {
      id: "p7",
      title: "Middle Row",
      difficulty: "Intermediate",
      state: PUZZLE_STATES[6],
    },
    {
      id: "p8",
      title: "Counter Diagonal",
      difficulty: "Expert",
      state: PUZZLE_STATES[7],
    },
    {
      id: "p9",
      title: "Fork Threat",
      difficulty: "Expert",
      state: PUZZLE_STATES[8],
    },
    {
      id: "p10",
      title: "Final Edge",
      difficulty: "Expert",
      state: PUZZLE_STATES[9],
    },
  ];

  const PUZZLE_HINTS = {
    p1: { board: 2, cell: 2 },
    p2: { board: 6, cell: 6 },
    p3: { board: 8, cell: 8 },
    p4: { board: 8, cell: 8 },
    p5: { board: 8, cell: 8 },
    p6: { board: 7, cell: 7 },
    p7: { board: 5, cell: 6 },
    p8: { board: 6, cell: 6 },
    p9: { board: 2, cell: 4 },
    p10: { board: 8, cell: 8 },
  };

  const ACHIEVEMENTS = [
    {
      id: "first-blood",
      name: "First Blood",
      description: "Record your first win.",
      icon: "trophy",
      condition: (state, _scoreboard, history) =>
        isUserWinner(state) &&
        history.filter((m) => m.winner === getUserSymbol()).length === 1,
    },
    {
      id: "speedster",
      name: "Speedster",
      description: "Win in 15 moves or fewer.",
      icon: "zap",
      condition: (state) => isUserWinner(state) && state.moveCount <= 15,
    },
    {
      id: "shutout",
      name: "Shutout",
      description: "Win without losing a sub-board.",
      icon: "flag",
      condition: (state) =>
        isUserWinner(state) && countBoardWins(state, getOppSymbol()) === 0,
    },
    {
      id: "atlas-slayer",
      name: "Atlas Slayer",
      description: "Beat Atlas on hard difficulty.",
      icon: "crown",
      condition: (state, _score, _history, entry) =>
        mode === "bot" &&
        isUserWinner(state) &&
        ["hard", "master"].includes(entry?.botDifficulty),
    },
    {
      id: "centurion",
      name: "Centurion",
      description: "Play 100 total moves.",
      icon: "sparkles",
      condition: (_state, _scoreboard, history) =>
        history.reduce((sum, match) => sum + (match.moves?.length ?? 0), 0) >=
        100,
    },
    {
      id: "comeback",
      name: "Comeback",
      description: "Win after your opponent claims 2 boards.",
      icon: "trophy",
      condition: (state) =>
        isUserWinner(state) && countBoardWins(state, getOppSymbol()) >= 2,
    },
    {
      id: "marathoner",
      name: "Marathoner",
      description: "Win in 35 moves or more.",
      icon: "flag",
      condition: (state) => isUserWinner(state) && state.moveCount >= 35,
    },
    {
      id: "hat-trick",
      name: "Hat Trick",
      description: "Win three matches in a row.",
      icon: "crown",
      condition: (_state, _scoreboard, history) =>
        history.slice(0, 3).every((m) => m.winner === getUserSymbol()),
    },
    {
      id: "socialite",
      name: "Socialite",
      description: "Complete 5 social matches.",
      icon: "trophy",
      condition: (_state, _scoreboard, history) =>
        history.filter((m) => m.mode === "social").length >= 5,
    },
    {
      id: "ranked-rookie",
      name: "Ranked Rookie",
      description: "Complete a ranked match.",
      icon: "trophy",
      condition: (_state, _scoreboard, history) =>
        history.some((m) => m.mode === "competitive"),
    },
    {
      id: "puzzle-solver",
      name: "Puzzle Solver",
      description: "Solve 3 puzzles.",
      icon: "sparkles",
      condition: () => solvedPuzzles.length >= 3,
    },
    {
      id: "tournament-champ",
      name: "Tournament Champ",
      description: "Win a tournament.",
      icon: "crown",
      condition: () => Boolean(tournament.champion),
    },
  ];

  function getUserSymbol() {
    return mode === "social" || mode === "competitive" ? mySymbol : "X";
  }

  function getOppSymbol() {
    return getUserSymbol() === "X" ? "O" : "X";
  }

  function isUserWinner(state) {
    return state?.winner && state.winner === getUserSymbol();
  }

  function countBoardWins(state, player) {
    if (!state?.boards) return 0;
    return state.boards.filter((board) => board.winner === player).length;
  }

  function getRankColor(name) {
    const tier = RANK_TIERS.find((t) => t.name === name);
    return tier?.color ?? "var(--text-2)";
  }

  function loadSolvedPuzzles() {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(PUZZLE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        solvedPuzzles = [];
        return;
      }
      if (parsed.length > 0 && typeof parsed[0] === "string") {
        solvedPuzzles = parsed.map((id) => ({
          id,
          bestMs: null,
          lastMs: null,
        }));
      } else {
        solvedPuzzles = parsed;
      }
    } catch {
      /* ignore */
    }
  }

  function persistSolvedPuzzles() {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(PUZZLE_KEY, JSON.stringify(solvedPuzzles));
  }

  function getPuzzleRecord(id) {
    return solvedPuzzles.find((entry) => entry.id === id);
  }

  function loadPuzzle(index) {
    const puzzle = puzzles[index % puzzles.length];
    if (!puzzle) return;
    if (botThinkTimer) clearTimeout(botThinkTimer);
    botThinkTimer = null;
    botThinking = false;
    botCandidates = [];
    clearCellError();
    puzzleIndex = index % puzzles.length;
    localState = deserializeState(puzzle.state);
    sharedViewOnly = false;
    puzzleStartAt = Date.now();
    localState.turnTimeMs = getEffectiveTurnTimeMs();
    localState.turnEndsAt = Date.now() + localState.turnTimeMs;
    if (timerMode === "chess") {
      playerBanks = {
        X: Math.floor(chessClockMs / 1000),
        O: Math.floor(chessClockMs / 1000),
      };
    }
    past = [];
    future = [];
    saveLocalGameNow();
  }

  function showPuzzleHint() {
    const puzzle = puzzles[puzzleIndex];
    if (!puzzle) return;
    const hint = PUZZLE_HINTS[puzzle.id];
    if (!hint) return;
    hintCell = hint;
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      hintCell = null;
    }, 2000);
  }

  function resetPuzzle() {
    loadPuzzle(puzzleIndex);
  }

  function spawnPuzzleConfetti(board, cell) {
    if (!boardEl || typeof document === "undefined") return;
    const cellEl = boardEl.querySelector(
      `[data-board="${board}"] .cell:nth-child(${cell + 1})`,
    );
    if (!cellEl) return;
    const cellRect = cellEl.getBoundingClientRect();
    const boardRect = boardEl.getBoundingClientRect();
    const x = cellRect.left - boardRect.left + cellRect.width / 2;
    const y = cellRect.top - boardRect.top + cellRect.height / 2;
    puzzleConfetti = Array.from({ length: 24 }, (_, i) => ({
      id: `${Date.now()}-${i}`,
      x,
      y,
      size: [4, 6, 8][i % 3],
      deg: i * 15,
    }));
    setTimeout(() => {
      puzzleConfetti = [];
    }, 1200);
  }

  function markPuzzleSolved(id) {
    const elapsed = Math.max(0, Date.now() - (puzzleStartAt || Date.now()));
    const existing = getPuzzleRecord(id);
    if (existing) {
      const bestMs =
        typeof existing.bestMs === "number"
          ? Math.min(existing.bestMs, elapsed)
          : elapsed;
      solvedPuzzles = solvedPuzzles.map((entry) =>
        entry.id === id ? { ...entry, bestMs, lastMs: elapsed } : entry,
      );
    } else {
      solvedPuzzles = [
        ...solvedPuzzles,
        { id, bestMs: elapsed, lastMs: elapsed },
      ];
    }
    persistSolvedPuzzles();
  }

  function nextPuzzle() {
    const currentIndex = puzzleIndex;
    const unsolved = puzzles.findIndex(
      (p, i) => i !== currentIndex && !getPuzzleRecord(p.id),
    );
    loadPuzzle(unsolved >= 0 ? unsolved : (currentIndex + 1) % puzzles.length);
  }

  function loadAchievements() {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(ACHIEVEMENTS_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      earnedAchievements = Array.isArray(parsed) ? parsed : [];
    } catch {
      /* ignore */
    }
  }

  function persistAchievements() {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(ACHIEVEMENTS_KEY, JSON.stringify(earnedAchievements));
  }

  function persistCommentary() {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(COMMENTARY_KEY, JSON.stringify(matchCommentary));
  }

  function loadCommentary() {
    if (typeof sessionStorage === "undefined") return;
    const raw = sessionStorage.getItem(COMMENTARY_KEY);
    if (!raw) return;
    try {
      matchCommentary = JSON.parse(raw);
    } catch {
      /* ignore */
    }
  }

  function awardAchievements(state, entry = null) {
    const earned = new Set(earnedAchievements);
    const newly = [];
    for (const achievement of ACHIEVEMENTS) {
      if (earned.has(achievement.id)) continue;
      if (achievement.condition(state, scoreboard, matchHistory, entry)) {
        earned.add(achievement.id);
        newly.push(achievement);
      }
    }
    if (newly.length === 0) return;
    earnedAchievements = Array.from(earned);
    persistAchievements();
    newly.forEach((achievement) => {
      queueAchievement(achievement);
    });
  }

  function addCommentaryNote() {
    const text = sanitizeInput(commentaryInput, 240);
    if (!text) return;
    matchCommentary = [
      ...matchCommentary,
      {
        moveIndex: currentState.moves.length,
        note: text,
        at: Date.now(),
      },
    ];
    commentaryInput = "";
    persistCommentary();
  }

  function exportMatchReport() {
    const lines = [
      "# Match Commentary Report",
      `Mode: ${mode}`,
      `Date: ${new Date().toLocaleString()}`,
      "",
    ];
    for (const entry of matchCommentary) {
      lines.push(`**Move ${entry.moveIndex}**: ${entry.note}`);
    }
    const text = lines.join("\n");
    if (navigator?.clipboard) navigator.clipboard.writeText(text);
    notify("Match report copied", "success");
  }

  function computeAtlasAutopsy(state) {
    if (!state?.moves || state.moves.length < 3) return null;
    const startMs = Date.now();
    let fatalMove = null;
    let positionsEvaluated = 0;
    for (let i = Math.max(0, state.moves.length - 6); i < state.moves.length - 1; i += 1) {
      const move = state.moves[i];
      if (move.player !== "O") continue;
      positionsEvaluated += 9;
      fatalMove = move;
      break;
    }
    const elapsed = Date.now() - startMs;
    const boardsClaimed = state.boards.filter((board) => board.winner === "O").length;
    return {
      fatalMoveNumber: fatalMove ? state.moves.indexOf(fatalMove) + 1 : state.moves.length,
      positionsEvaluated,
      boardsClaimed,
      totalMoves: state.moves.length,
      elapsed,
    };
  }

  function syncStatsDebounced() {
    if (!authUser || !db) return;
    if (statsSyncTimer) clearTimeout(statsSyncTimer);
    statsSyncTimer = setTimeout(async () => {
      try {
        await setDoc(
          doc(collection(db, "users"), authUser.uid),
          {
            stats: {
              scoreboard,
              matchHistory: matchHistory.slice(0, 30),
              updatedAt: serverTimestamp(),
            },
          },
          { merge: true },
        );
        lastSyncAt = Date.now();
      } catch {
        /* ignore */
      }
    }, 600);
  }

  async function syncSavedGame(state) {
    if (!authUser || !db) return;
    if (!(mode === "local" || mode === "bot")) return;
    try {
      await setDoc(
        doc(collection(db, "users"), authUser.uid),
        {
          savedGame: {
            state: serializeState(cloneState(state)),
            updatedAt: serverTimestamp(),
          },
        },
        { merge: true },
      );
      lastSyncAt = Date.now();
    } catch {
      /* ignore */
    }
  }

  async function loadRemoteStatsAndSavedGame() {
    if (!authUser || !db) return;
    try {
      const userSnap = await getDoc(doc(collection(db, "users"), authUser.uid));
      if (userSnap.exists()) {
        const data = userSnap.data();
        const stats = data?.stats;
        const updated =
          typeof stats?.updatedAt?.toMillis === "function"
            ? stats.updatedAt.toMillis()
            : 0;
        if (updated > statsUpdatedAt) {
          statsUpdatedAt = updated;
          if (stats?.scoreboard) scoreboard = stats.scoreboard;
          if (stats?.matchHistory) matchHistory = stats.matchHistory;
        }
        const saved = data?.savedGame;
        if (saved?.state) {
          const parsed = deserializeState(saved.state);
          if (!parsed.winner) {
            savedGamePrompt = parsed;
            notify("Continue saved game?", "info", {
              persistent: true,
              actions: [
                {
                  label: "Accept",
                  action: () => {
                    localState = parsed;
                    mode = "local";
                    menuOpen = false;
                    screen = "game";
                    saveLocalGameNow();
                  },
                },
                {
                  label: "Dismiss",
                  action: () => {
                    savedGamePrompt = null;
                  },
                },
              ],
            });
          }
        }
      }
    } catch {
      /* ignore */
    }
    lastSyncAt = Date.now();
  }

  async function syncNow() {
    syncingStats = true;
    await loadRemoteStatsAndSavedGame();
    syncingStats = false;
  }

  function shareGame() {
    if (mode === "social" || mode === "competitive") {
      notify("Sharing is only available for local games.", "error");
      return;
    }
    const raw = serializeState(cloneState(currentState));
    const encoded = btoa(unescape(encodeURIComponent(raw)));
    const url = new URL(window.location.href);
    url.searchParams.set("g", encoded);
    history.replaceState(null, "", url.toString());
    shareUrl = url.toString();
    if (navigator?.clipboard) navigator.clipboard.writeText(shareUrl);
    shareCopied = true;
    shareQrOpen = true;
    setTimeout(() => {
      shareCopied = false;
    }, 1500);
    notify("Share link copied", "success");
  }

  function loadSharedGameFromUrl() {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const param = url.searchParams.get("g");
    if (!param) return;
    try {
      const decoded = decodeURIComponent(escape(atob(param)));
      const parsed = deserializeState(decoded);
      localState = parsed;
      mode = "local";
      menuOpen = false;
      screen = "game";
      sharedViewOnly = true;
      saveLocalGameNow();
      notify("Loaded shared game", "success");
    } catch {
      notify("Invalid shared game link", "error");
    }
  }

  function handleTimeout(loser) {
    if (mode === "social" || mode === "competitive") return;
    if (localState.winner) return;
    botThinking = false;
    botCandidates = [];
    const winner = loser === "X" ? "O" : "X";
    localState.winner = winner;
    localState.status = "ended";
    localState.winLine = null;
    localState.updatedAt = Date.now();
    captureFocus();
    winModal = { open: true, winner, reason: "timeout" };
    playSound("win");
    recordMatch(localState, "timeout");
    updateLocalScore(winner);
    updateAdaptiveOutcome(winner);
    saveLocalGameNow();
  }

  function addBankIncrement(player) {
    if (timerMode !== "chess" || isOnline) return;
    const next = (playerBanks[player] ?? 0) + 15;
    playerBanks = { ...playerBanks, [player]: next };
    bankFlash = player;
    playSound("move");
    setTimeout(() => {
      if (bankFlash === player) bankFlash = null;
    }, 500);
  }

  function handleAnnotationClick(board, cell) {
    if (!annotationMode) return false;
    if (!analysisMode && !currentState.winner) return false;
    const key = `${board}-${cell}`;
    const current = annotationMap.get(key);
    let next = null;
    if (!current) {
      next = { type: "dot", color: annotationColor };
    } else if (current.type === "dot") {
      next = { type: "arrow-right", color: annotationColor };
    } else if (current.type === "arrow-right") {
      next = { type: "arrow-down", color: annotationColor };
    } else if (current.type === "arrow-down") {
      next = { type: "cross", color: annotationColor };
    }
    if (next) annotationMap.set(key, next);
    else annotationMap.delete(key);
    annotationTick += 1;
    return true;
  }

  function getAnnotation(board, cell) {
    annotationTick;
    return annotationMap.get(`${board}-${cell}`);
  }

  function computeAnalysisScores() {
    if (analysisTimer) clearTimeout(analysisTimer);
    analysisLoading = true;
    const scores = {};
    let i = 0;
    const processNext = () => {
      if (i >= 9) {
        analysisScores = scores;
        analysisLoading = false;
        analysisTimer = null;
        return;
      }
      const board = currentState.boards[i];
      if (!board || board.winner) {
        i += 1;
        analysisTimer = setTimeout(processNext, 0);
        return;
      }
      const clone = cloneState(currentState);
      clone.forcedBoard = i;
      chooseBotMove(clone, "master");
      const open = board.cells.filter((cell) => !cell).length;
      scores[i] = open / 9;
      i += 1;
      analysisTimer = setTimeout(processNext, 16);
    };
    analysisTimer = setTimeout(processNext, 0);
  }

  function clearAnnotations() {
    annotationMap.clear();
    annotationTick += 1;
  }

  function exportAnnotations() {
    const payload = JSON.stringify(Array.from(annotationMap.entries()));
    if (navigator?.clipboard) navigator.clipboard.writeText(payload);
    notify("Annotations copied");
  }

  function startTournament() {
    const players = tournament.players.map((p, i) => p || `Player ${i + 1}`);
    if (swissActive) {
      swissRounds = [];
      swissStandings = players.map((player) => ({
        player,
        wins: 0,
        losses: 0,
        draws: 0,
        points: 0,
      }));
    }
    const bracket = [
      {
        id: "semi-1",
        round: 1,
        playerA: players[0],
        playerB: players[1],
        winner: null,
      },
      {
        id: "semi-2",
        round: 1,
        playerA: players[2],
        playerB: players[3],
        winner: null,
      },
      { id: "final", round: 2, playerA: null, playerB: null, winner: null },
    ];
    tournament = {
      ...tournament,
      active: true,
      status: "active",
      players,
      bracket,
      currentMatch: 0,
      champion: null,
    };
    startTournamentMatch(0);
  }

  function updateSwissStandings(playerA, playerB, winner) {
    const update = (name, result) => {
      const idx = swissStandings.findIndex((row) => row.player === name);
      const entry =
        idx >= 0
          ? { ...swissStandings[idx] }
          : { player: name, wins: 0, losses: 0, draws: 0, points: 0 };
      if (result === "win") {
        entry.wins += 1;
        entry.points += 3;
      } else if (result === "draw") {
        entry.draws += 1;
        entry.points += 1;
      } else {
        entry.losses += 1;
      }
      if (idx >= 0) swissStandings[idx] = entry;
      else swissStandings = [...swissStandings, entry];
    };
    if (winner === "D") {
      update(playerA, "draw");
      update(playerB, "draw");
    } else {
      update(winner === "X" ? playerA : playerB, "win");
      update(winner === "X" ? playerB : playerA, "loss");
    }
    swissStandings = [...swissStandings].sort((a, b) => b.points - a.points);
  }

  function startTournamentMatch(index) {
    const match = tournament.bracket[index];
    if (!match?.playerA || !match?.playerB) return;
    localState = createState({
      players: { X: match.playerA, O: match.playerB },
      turnTimeMs: getEffectiveTurnTimeMs(),
    });
    localState.mode = "tournament";
    past = [];
    future = [];
    if (timerMode === "chess") {
      playerBanks = {
        X: Math.floor(chessClockMs / 1000),
        O: Math.floor(chessClockMs / 1000),
      };
    }
  }

  function advanceTournament(state) {
    if (state.winner === "D") {
      notify("Draw - replay this match", "info");
      startTournamentMatch(tournament.currentMatch);
      return;
    }
    const finishedMatch = tournament.bracket[tournament.currentMatch];
    const winnerName = state.players?.[state.winner] ?? "Winner";
    if (swissActive && finishedMatch?.playerA && finishedMatch?.playerB) {
      updateSwissStandings(
        finishedMatch.playerA,
        finishedMatch.playerB,
        state.winner,
      );
      swissRounds = [
        ...swissRounds,
        {
          round: swissRounds.length + 1,
          matches: [
            {
              playerA: finishedMatch.playerA,
              playerB: finishedMatch.playerB,
              winner: state.winner,
            },
          ],
        },
      ];
    }
    const bracket = [...tournament.bracket];
    bracket[tournament.currentMatch] = {
      ...bracket[tournament.currentMatch],
      winner: winnerName,
    };
    let nextMatch = tournament.currentMatch + 1;
    if (tournament.currentMatch === 0) {
      bracket[2].playerA = winnerName;
      nextMatch = 1;
    } else if (tournament.currentMatch === 1) {
      bracket[2].playerB = winnerName;
      nextMatch = 2;
    }
    if (nextMatch >= bracket.length) {
      tournament = {
        ...tournament,
        bracket,
        champion: winnerName,
        status: "complete",
        currentMatch: nextMatch,
      };
      awardAchievements(state);
      return;
    }
    tournament = { ...tournament, bracket, currentMatch: nextMatch };
    if (nextMatch === 2 && (!bracket[2]?.playerA || !bracket[2]?.playerB)) {
      return;
    }
    startTournamentMatch(nextMatch);
  }

  function resetTournament() {
    tournament = {
      active: false,
      status: "lobby",
      players: ["Player 1", "Player 2", "Player 3", "Player 4"],
      bracket: [],
      currentMatch: 0,
      champion: null,
    };
  }

  function updateTournamentPlayer(index, value) {
    const players = [...tournament.players];
    players[index] = value;
    tournament = { ...tournament, players };
  }

  function focusTrap(node) {
    const previous = lastFocusElement || document.activeElement;
    const selector =
      "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";
    const getFocusable = () =>
      Array.from(node.querySelectorAll(selector)).filter(
        (el) => !el.hasAttribute("disabled"),
      );
    const onKeydown = (event) => {
      if (event.key !== "Tab") return;
      const focusable = getFocusable();
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    tick().then(() => {
      const focusable = getFocusable();
      if (focusable.length > 0) focusable[0].focus();
    });
    node.addEventListener("keydown", onKeydown);
    return {
      destroy() {
        node.removeEventListener("keydown", onKeydown);
        if (previous && typeof previous.focus === "function") previous.focus();
      },
    };
  }

  function spawnRipple(x, y, board, cell) {
    const id = Date.now() + Math.random();
    const key = `${board}-${cell}`;
    const existing = ripples.get(key) ?? [];
    const next = new Map(ripples);
    next.set(key, [...existing, { id, x, y }]);
    ripples = next;
    setTimeout(() => {
      const current = new Map(ripples);
      const filtered = (current.get(key) ?? []).filter((ripple) => ripple.id !== id);
      if (filtered.length === 0) current.delete(key);
      else current.set(key, filtered);
      ripples = current;
    }, 600);
  }

  function getRipples(board, cell) {
    return ripples.get(`${board}-${cell}`) ?? [];
  }

  function applyLocalMove(board, cell) {
    localState.turnTimeMs = getEffectiveTurnTimeMs();
    botCandidates = [];
    const actingPlayer = localState.currentPlayer;
    const error = validateMove(
      localState,
      { board, cell },
      actingPlayer,
    );
    if (error) {
      showCellError(board, cell, error);
      return;
    }
    clearCellError();
    if (timerMode === "chess" && !isOnline) {
      playerBanks = {
        ...playerBanks,
        [actingPlayer]: getChessBankRemaining(actingPlayer, Date.now(), localState),
      };
    }
    const result = applyMove(
      localState,
      { board, cell },
      { player: actingPlayer },
    );
    if (result.ok) {
      if (timerMode === "chess" && !isOnline && chessIncrementSec > 0) {
        playerBanks = {
          ...playerBanks,
          [actingPlayer]: (playerBanks[actingPlayer] ?? 0) + chessIncrementSec,
        };
      }
      if (mode === "local") {
        past = [...past, { ...result.state.lastMove }];
        future = [];
      }
      playSound("move");
      if (result.state.winner) {
        playSound("win");
        recordMatch(result.state, result.state.status);
        updateLocalScore(result.state.winner);
        updateAdaptiveOutcome(result.state.winner);
      } else {
        if (
          result.state.boards[board]?.winner &&
          result.state.boards[board]?.winner !== "D"
        ) {
          playSound("board");
        }
        if (mode === "bot" && result.state.currentPlayer === "O") {
          queueBotMove();
        }
      }
      saveLocalGameNow();
    }
  }

  function queueBotMove() {
    if (botThinking) return;
    if (botThinkTimer) clearTimeout(botThinkTimer);
    botThinking = true;
    botCandidates = getBotThinkingCells(
      cloneState(localState),
      effectiveBotDifficulty,
    );
    const delay = 400;
    botThinkTimer = setTimeout(() => {
      const move = chooseBotMove(
        cloneState(localState),
        effectiveBotDifficulty,
      );
      botThinkTimer = null;
      botCandidates = [];
      if (move) applyLocalMove(move.board, move.cell);
      botThinking = false;
    }, delay);
  }

  function handleCellClick(board, cell, event) {
    if (event) {
      const rect = event.currentTarget.getBoundingClientRect();
      spawnRipple(
        event.clientX - rect.left,
        event.clientY - rect.top,
        board,
        cell,
      );
    }
    if (handleAnnotationClick(board, cell)) return;
    if (sharedViewOnly) return;
    if (mode === "social" || mode === "competitive") {
      if (!onlineRoom) return;
      if (spectator) {
        showCellError(board, cell, "Spectating");
        return;
      }
      if (!socket) return;
      const error = validateMove(currentState, { board, cell }, mySymbol);
      if (error) {
        showCellError(board, cell, error);
        return;
      }
      if (
        !Number.isInteger(board) ||
        !Number.isInteger(cell) ||
        board < 0 ||
        board > 8 ||
        cell < 0 ||
        cell > 8
      ) {
        console.warn("Invalid move coordinates", { board, cell });
        return;
      }
      clearCellError();
      if (!rateLimit("makeMove", 2, 1000)) {
        notify("Too fast!", "error");
        return;
      }
      socket.emit("makeMove", { roomId: onlineRoom.id, board, cell });
      return;
    }
    applyLocalMove(board, cell);
  }

  async function joinCompetitiveQueue() {
    if (!authUser) {
      openAuthModal("signin");
      pendingCompetitiveStart = true;
      return;
    }
    ensureSocket();
    setMode("competitive");
    menuOpen = false;
    screen = "game";
    if (!rateLimit("joinQueue", 1, 5000)) return;
    const idToken = await getIdToken(authUser);
    socket?.emit("joinCompetitiveQueue", { idToken });
  }

  function leaveCompetitiveQueue() {
    socket?.emit("leaveCompetitiveQueue");
  }

  function createSocialRoom() {
    ensureSocket();
    setMode("social");
    menuOpen = false;
    screen = "game";
    if (!rateLimit("createSocialRoom", 3, 60000)) {
      notify("Please wait before creating another room", "error");
      return;
    }
    socket?.emit("createSocialRoom");
  }

  function joinSocialRoom() {
    socialCode = sanitizeRoomCode(socialCode);
    if (!socialCode.trim()) return;
    ensureSocket();
    setMode("social");
    menuOpen = false;
    screen = "game";
    socket?.emit("joinSocialRoom", { code: socialCode });
  }

  function spectateSocialRoom() {
    socialCode = sanitizeRoomCode(socialCode);
    if (!socialCode.trim()) return;
    spectator = true;
    ensureSocket();
    setMode("social");
    menuOpen = false;
    screen = "game";
    socket?.emit("spectateSocialRoom", { code: socialCode });
  }

  function offerDraw() {
    if (!onlineRoom) return;
    socket?.emit("offerDraw", { roomId: onlineRoom.id });
  }

  function respondDraw(accept) {
    if (!onlineRoom) return;
    socket?.emit("respondDraw", { roomId: onlineRoom.id, accept });
    pendingDrawFrom = null;
  }

  function requestRematch() {
    if (!onlineRoom) return;
    socket?.emit("requestRematch", { roomId: onlineRoom.id });
  }

  function copyRoomCode(code) {
    if (!code) return;
    if (navigator?.clipboard) navigator.clipboard.writeText(code);
    notify("Room code copied");
  }

  function sendChat(message = chatInput) {
    if (!socket || !onlineRoom) return;
    if (!rateLimit("sendChat", 5, 1000)) return;
    const text = sanitizeInput(message || chatInput, 200);
    if (!text) return;
    socket.emit("sendChat", { roomId: onlineRoom.id, text });
    chatInput = "";
  }

  function addFriend() {
    const name = sanitizeInput(friendInput, 24);
    if (!name) return;
    if (!friends.find((f) => f.name.toLowerCase() === name.toLowerCase())) {
      friends = [...friends, { name, online: false, challenged: false }];
    }
    socket?.emit("addFriend", { name });
    friendInput = "";
  }

  function challengeFriend(name) {
    if (!onlineRoom) {
      notify("Create a room before challenging friends", "error");
      return;
    }
    socket?.emit("challengeFriend", {
      name,
      code: onlineRoom.code ?? onlineRoom.id,
    });
    friends = friends.map((friend) =>
      friend.name === name ? { ...friend, challenged: true } : friend,
    );
  }

  function exportGameState() {
    exportText = serializeState(cloneState(currentState));
    if (navigator?.clipboard) navigator.clipboard.writeText(exportText);
    notify("Game state copied");
  }

  function doImportGameState() {
    if (mode === "social" || mode === "competitive") {
      notify("Cannot import into multiplayer match", "error");
      return;
    }
    try {
      const parsed = deserializeState(exportText);
      localState = parsed;
      sharedViewOnly = false;
      past = [];
      future = [];
      importError = null;
      saveLocalGameNow();
      notify("Game state loaded", "success");
    } catch {
      importError = "Invalid game state — check your JSON and try again.";
      if (importErrorTimer) clearTimeout(importErrorTimer);
      importErrorTimer = setTimeout(() => {
        importError = null;
      }, 5000);
    }
  }

  function sendSpectatorReaction(emoji) {
    if (!socket || !onlineRoom || !spectator || reactionCooldown) return;
    if (!SPECTATOR_REACTION_EMOJIS.includes(emoji)) return;
    if (!rateLimit("reaction", 2, 10000)) return;
    socket.emit("spectatorReaction", {
      roomId: onlineRoom.id,
      emoji,
      x: Math.random() * 80 + 10,
      y: Math.random() * 80 + 10,
    });
    reactionCooldown = true;
    setTimeout(() => {
      reactionCooldown = false;
    }, 500);
  }

  function undoMove() {
    if (mode !== "local" || past.length === 0) return;
    const last = past[past.length - 1];
    past = past.slice(0, -1);
    future = [last, ...future];
    const rebuilt = replayStateFromMoves(
      past,
      createState({
        id: localState.id,
        players: effectiveNames,
        turnTimeMs: getEffectiveTurnTimeMs(),
      }),
    );
    localState = rebuilt;
    playSound("move");
    saveLocalGameNow();
  }

  function redoMove() {
    if (mode !== "local" || future.length === 0) return;
    const next = future[0];
    future = future.slice(1);
    past = [...past, next];
    const rebuilt = replayStateFromMoves(
      past,
      createState({
        id: localState.id,
        players: effectiveNames,
        turnTimeMs: getEffectiveTurnTimeMs(),
      }),
    );
    localState = rebuilt;
    playSound("move");
    saveLocalGameNow();
  }

  function openReplay(match) {
    if (!match?.moves?.length) {
      notify("Replay unavailable", "error");
      return;
    }
    captureFocus();
    replay = { open: true, match, index: 0, playing: false };
  }

  function closeReplay() {
    if (replayTimer) clearInterval(replayTimer);
    replayTimer = null;
    replay = { open: false, match: null, index: 0, playing: false };
  }

  function toggleReplayPlay() {
    if (!replay.match) return;
    replay.playing = !replay.playing;
    if (replay.playing) {
      replayTimer = setInterval(() => {
        replay.index = Math.min(replay.match.moves.length, replay.index + 1);
        if (replay.index >= replay.match.moves.length) {
          replay.playing = false;
          clearInterval(replayTimer);
          replayTimer = null;
        }
      }, 650);
    } else {
      clearInterval(replayTimer);
      replayTimer = null;
    }
  }

  function handleKeydown(event) {
    if (
      ![
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "Enter",
        " ",
      ].includes(event.key)
    )
      return;
    event.preventDefault();
    let row = Math.floor(kbdIndex / 9);
    let col = kbdIndex % 9;
    if (event.key === "ArrowUp") row = (row + 8) % 9;
    if (event.key === "ArrowDown") row = (row + 1) % 9;
    if (event.key === "ArrowLeft") col = (col + 8) % 9;
    if (event.key === "ArrowRight") col = (col + 1) % 9;
    if (event.key === "Enter" || event.key === " ") {
      const { board, cell } = kbdFocus;
      handleCellClick(board, cell, null);
      return;
    }
    kbdIndex = row * 9 + col;
  }

  function isLegalCell(boardIndex, cellIndex) {
    return legalCellSet.has(`${boardIndex}-${cellIndex}`);
  }

  function ensureSocket() {
    if (socket) return;
    socket = io({ path: "/socket.io" });
    connectionStatus = "connecting";
    socket.on("connect", () => {
      connectionStatus = "online";
      socket.emit("hello", { name: myName, token: reconnectToken });
    });
    socket.on("disconnect", () => {
      connectionStatus = "offline";
      queueStatus = { queued: false, position: 0, tier: "" };
    });
    socket.on("helloAck", ({ token }) => {
      if (typeof token === "string" && token.trim()) {
        reconnectToken = token.trim();
        if (typeof localStorage !== "undefined") {
          localStorage.setItem(TOKEN_KEY, reconnectToken);
        }
      }
    });
    socket.on("queueStatus", (payload) => {
      queueStatus = payload;
    });
    socket.on("socialRoomCreated", ({ room, symbol, code }) => {
      onlineRoom = room;
      mySymbol = symbol;
      spectator = false;
      setMode("social");
      socialCode = code ?? room?.code ?? "";
      pendingDrawFrom = null;
      notify("Room created");
      menuOpen = false;
      screen = "game";
    });
    socket.on("socialRoomJoined", ({ room, symbol }) => {
      onlineRoom = room;
      mySymbol = symbol;
      spectator = false;
      setMode("social");
      pendingDrawFrom = null;
      notify("Joined room");
      menuOpen = false;
      screen = "game";
    });
    socket.on("competitiveMatchFound", ({ room, symbol }) => {
      onlineRoom = room;
      mySymbol = symbol;
      spectator = false;
      setMode("competitive");
      pendingDrawFrom = null;
      notify("Match found");
      menuOpen = false;
      screen = "game";
    });
    socket.on("spectatorJoined", ({ room }) => {
      onlineRoom = room;
      spectator = true;
      notify("Spectating");
      menuOpen = false;
      screen = "game";
    });
    socket.on("reconnected", ({ room, symbol }) => {
      onlineRoom = room;
      mySymbol = symbol;
      if (room?.state?.mode) setMode(room.state.mode);
      notify("Reconnected");
    });
    socket.on("stateUpdate", ({ room, reason }) => {
      const previousWinner = onlineRoom?.state?.winner;
      onlineRoom = room;
      if (room.state.winner && room.state.winner !== previousWinner) {
        recordMatch(room.state, reason);
      }
    });
    socket.on("moveError", ({ message }) => {
      notify(message, "error");
      playSound("error");
    });
    socket.on("errorMessage", ({ message }) => {
      notify(message, "error");
    });
    socket.on("drawOffered", ({ from }) => {
      pendingDrawFrom = from;
      notify("Draw offered");
    });
    socket.on("drawDeclined", () => {
      pendingDrawFrom = null;
      notify("Draw declined");
    });
    socket.on("rematchVote", ({ from }) => {
      rematchVotes = [...new Set([...rematchVotes, from])];
    });
    socket.on("rematchStart", ({ room }) => {
      onlineRoom = room;
      rematchVotes = [];
      pendingDrawFrom = null;
      notify("Rematch started");
    });
    socket.on("chatMessage", (payload) => {
      const message = payload?.message ?? payload;
      if (!message) return;
      chatMessages = [...chatMessages, message].slice(-200);
      if (panelTab !== "game" || !sidebarOpen) chatUnread += 1;
    });
    socket.on("friendStatus", ({ name, online }) => {
      const safeName = sanitizeInput(name, 24);
      if (!safeName) return;
      const exists = friends.find(
        (friend) => friend.name.toLowerCase() === safeName.toLowerCase(),
      );
      if (!exists) {
        friends = [
          ...friends,
          { name: safeName, online: !!online, challenged: false },
        ];
      } else {
        friends = friends.map((friend) =>
          friend.name.toLowerCase() === safeName.toLowerCase()
            ? { ...friend, online: !!online }
            : friend,
        );
      }
      const event = online ? "came online" : "went offline";
      friendActivity = [
        { name: safeName, event, at: Date.now() },
        ...friendActivity,
      ].slice(0, 10);
    });
    socket.on("spectatorReaction", ({ emoji, x, y }) => {
      if (!SPECTATOR_REACTION_EMOJIS.includes(emoji)) return;
      const id = `${Date.now()}-${Math.random()}`;
      spectatorReactions = [
        ...spectatorReactions,
        { id, emoji, x: x ?? 50, y: y ?? 50 },
      ];
      setTimeout(() => {
        spectatorReactions = spectatorReactions.filter(
          (reaction) => reaction.id !== id,
        );
      }, 2200);
    });
    socket.on("friendChallenge", ({ from, code }) => {
      if (!from || !code) return;
      notify(`${from} challenged you!`, "info", {
        persistent: true,
        actions: [
          {
            label: "Accept",
            action: () => {
              socialCode = code;
              joinSocialRoom();
            },
          },
          {
            label: "Decline",
            action: () => {},
          },
        ],
      });
    });
    socket.on("ratingUpdate", (payload) => {
      const entry = payload?.[mySymbol];
      if (entry) {
        profile = profile
          ? { ...profile, rating: entry.rating, rank: entry.rank }
          : profile;
        notify(
          `Rating ${entry.delta >= 0 ? "+" : ""}${entry.delta} (${entry.rank})`,
          "success",
        );
      }
    });
  }

  $effect(() => {
    if (mode !== "social" && mode !== "competitive") return;
    ensureSocket();
  });
  $effect(() => {
    if (!lastSettingsSnapshot) {
      lastSettingsSnapshot = JSON.stringify({
        playerNames,
        myName,
        botDifficulty,
        turnTimeMs,
        timerMode,
        chessClockMs,
        chessIncrementSec,
        timerPosition,
        boardTheme,
        highContrast,
        voiceEnabled,
        voiceRate,
        fontScale,
        symbolStyle,
        soundVolume,
        timerStyle,
        themeChoice,
      });
      settingsDirty = false;
      return;
    }
    const snapshot = JSON.stringify({
      playerNames,
      myName,
      botDifficulty,
      turnTimeMs,
      timerMode,
      chessClockMs,
      chessIncrementSec,
      timerPosition,
      boardTheme,
      highContrast,
      voiceEnabled,
      voiceRate,
      fontScale,
      symbolStyle,
      soundVolume,
      timerStyle,
      themeChoice,
    });
    settingsDirty = snapshot !== lastSettingsSnapshot;
    if (settingsDirty) settingsSaved = false;
  });
  $effect(() => {
    if (typeof document !== "undefined") {
      document.body.dataset.theme = actualTheme;
      document.documentElement.dataset.theme = actualTheme;
      if (highContrast) {
        document.body.dataset.hc = "true";
        document.documentElement.dataset.hc = "true";
      } else {
        document.body.removeAttribute("data-hc");
        document.documentElement.removeAttribute("data-hc");
      }
      document.documentElement.style.setProperty(
        "--font-scale",
        getFontScaleValue(fontScale),
      );
    }
  });
  $effect(() => {
    if (typeof document === "undefined") return;
    const tokens =
      BOARD_THEMES[normalizeBoardTheme(boardTheme)] ?? BOARD_THEMES.obsidian;
    Object.entries(tokens).forEach(([key, value]) => {
      document.documentElement.style.setProperty(key, value);
    });
    themeFlash = true;
    setTimeout(() => {
      themeFlash = false;
    }, 400);
  });
  $effect(() => {
    if (typeof localStorage !== "undefined")
      localStorage.setItem(TOKEN_KEY, reconnectToken);
  });
  $effect(() => {
    if (mode !== "social" && mode !== "competitive") saveLocalGameDebounced();
  });
  $effect(() => {
    if (!hydrated) return;
    const prevMode = lastMode ?? "local";
    if (mode === prevMode) {
      lastMode = mode;
      return;
    }
    lastMode = mode;
    if (
      mode !== "social" &&
      mode !== "competitive" &&
      mode !== "puzzle" &&
      mode !== "tournament"
    )
      resetLocalGame();
  });
  $effect(() => {
    if (mode !== "competitive") {
      leaderboard = [];
      leaderboardUnsub?.();
      leaderboardUnsub = null;
      return;
    }
    if (!db || leaderboardUnsub) return;
    const usersQuery = query(
      collection(db, "users"),
      orderBy("rating", "desc"),
      limit(20),
    );
    leaderboardUnsub = onSnapshot(usersQuery, (snapshot) => {
      leaderboard = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      }));
    });
  });
  $effect(() => {
    if (effectiveBotDifficulty === lastAdaptiveDifficulty) return;
    lastAdaptiveDifficulty = effectiveBotDifficulty;
    adaptivePulse = true;
    setTimeout(() => {
      adaptivePulse = false;
    }, 400);
  });

  $effect(() => {
    const forced = currentState.forcedBoard;
    if (forced === null || forced === undefined) {
      spotlightBoard = null;
      return;
    }
    if (spotlightBoard === forced) return;
    spotlightBoard = forced;
    if (spotlightTimer) clearTimeout(spotlightTimer);
    spotlightTimer = setTimeout(() => {
      spotlightBoard = null;
    }, 700);
  });

  $effect(() => {
    if (!analysisMode) {
      analysisScores = {};
      analysisLoading = false;
      return;
    }
    if (currentState.winner) {
      analysisScores = {};
      analysisLoading = false;
      return;
    }
    if (
      (mode === "social" || mode === "competitive") &&
      currentState.currentPlayer !== mySymbol
    ) {
      analysisScores = {};
      analysisLoading = false;
      return;
    }
    computeAnalysisScores();
  });

  $effect(() => {
    if (replay.open) return;
    const winner = currentState.winner;
    if (!winner) {
      lastWinner = null;
      atlasAutopsy = null;
      return;
    }
    if (winner === lastWinner) return;
    lastWinner = winner;
    atlasAutopsy =
      mode === "bot" && winner === "O" ? computeAtlasAutopsy(currentState) : null;
    if (winModal.open) return;
    captureFocus();
    winModal = { open: true, winner, reason: null };
    if (mode === "puzzle" && winner === "X") {
      const puzzle = puzzles[puzzleIndex];
      if (puzzle) {
        markPuzzleSolved(puzzle.id);
        awardAchievements(currentState);
        if (currentState.lastMove) {
          spawnPuzzleConfetti(
            currentState.lastMove.board,
            currentState.lastMove.cell,
          );
        }
      }
    }
    if (mode === "tournament" && tournament.status === "active") {
      advanceTournament(currentState);
    }
  });

  $effect(() => {
    if (replay.open) return;
    const lastMove = currentState.lastMove;
    if (!lastMove) return;
    const voiceKey = [
      currentState.id,
      currentState.moveCount,
      lastMove.board,
      lastMove.cell,
      lastMove.player,
    ].join(":");
    if (voiceKey === lastVoiceMoveKey) return;
    lastVoiceMoveKey = voiceKey;
    const actingName =
      displayNames[lastMove.player] ??
      currentState.players?.[lastMove.player] ??
      lastMove.player;
    const parts = [
      `${actingName} played board ${lastMove.board + 1} cell ${lastMove.cell + 1}`,
    ];
    const boardWinner = currentState.boards[lastMove.board]?.winner;
    if (boardWinner && boardWinner !== "D") {
      parts.push(
        `${displayNames[boardWinner] ?? boardWinner} claimed board ${lastMove.board + 1}`,
      );
    }
    if (currentState.winner && currentState.winner !== "D") {
      parts.push(`${displayNames[currentState.winner] ?? currentState.winner} wins!`);
    }
    speak(parts.join(". "));
  });

  $effect(() => {
    if (!voiceEnabled || timerMode === "off" || currentState.winner || replay.open) {
      lastVoiceUrgentTurnKey = null;
      return;
    }
    if (timeLeft > 5) {
      lastVoiceUrgentTurnKey = null;
      return;
    }
    const key = `${mode}:${currentState.moveCount}:${currentState.currentPlayer}`;
    if (key === lastVoiceUrgentTurnKey) return;
    lastVoiceUrgentTurnKey = key;
    speak(`${displayNames[currentState.currentPlayer]}'s turn`);
  });

  $effect(() => {
    timerMode;
    currentState.currentPlayer;
    currentState.turnEndsAt;
    currentState.turnTimeMs;
    currentState.winner;
    playerBanks.X;
    playerBanks.O;
    refreshTimerVisuals(Date.now());
  });

  $effect(() => {
    if (!winModal.open) return;
    tick().then(() => {
      winPrimaryBtn?.focus();
    });
    spawnConfetti(winModal.winner);
  });

  $effect(() => {
    if (!showHeatmap) {
      heatmap = null;
      return;
    }
    if (!analysisMode && !currentState.winner) {
      heatmap = null;
      return;
    }
    const counts = Array.from({ length: 9 }, () => Array(9).fill(0));
    for (const move of currentState.moves || []) {
      if (!counts[move.board]) continue;
      counts[move.board][move.cell] += 1;
    }
    const flat = counts.flat();
    const max = Math.max(0, ...flat);
    heatmap = counts.map((row) =>
      row.map((value) => (max > 0 ? value / max : 0)),
    );
  });

  function handleMouseMove(e) {
    if (typeof document === "undefined") return;
    document.documentElement.style.setProperty("--cx", `${e.clientX}px`);
    document.documentElement.style.setProperty("--cy", `${e.clientY}px`);
  }

  onMount(() => {
    loadSettings();
    loadSeason();
    loadHistory();
    loadScoreboard();
    loadLocalGame();
    loadCommentary();
    initVoice();
    if (!localState.winner) {
      localState.turnEndsAt = Date.now() + (localState.turnTimeMs ?? 25000);
    }
    // Prevent a persisted finished game from reopening the win modal on load.
    lastWinner = localState.winner ?? null;
    if (localState.lastMove) {
      lastVoiceMoveKey = [
        localState.id,
        localState.moveCount,
        localState.lastMove.board,
        localState.lastMove.cell,
        localState.lastMove.player,
      ].join(":");
    }
    loadAdaptive();
    loadSolvedPuzzles();
    loadAchievements();
    if (typeof localStorage !== "undefined") {
      reconnectToken = localStorage.getItem(TOKEN_KEY) ?? reconnectToken;
      if (!reconnectToken) reconnectToken = generateToken();
      const savedMode = localStorage.getItem(MODE_KEY);
      const savedLocalMode = localStorage.getItem(LAST_LOCAL_MODE_KEY);
      if (savedMode) mode = savedMode === "online" ? "social" : savedMode;
      if (savedLocalMode) lastLocalMode = savedLocalMode;
      onboardingOpen = !localStorage.getItem("uttt-onboarded");
    }
    menuModePreview = mode;
    hydrated = true;
    screen = "game";
    menuOpen = false;
    panelTab = "game";
    if (timerMode === "chess") {
      playerBanks = {
        X: Math.floor(chessClockMs / 1000),
        O: Math.floor(chessClockMs / 1000),
      };
    }
    if (typeof document !== "undefined") {
      document.documentElement.style.setProperty("--cx", "50vw");
      document.documentElement.style.setProperty("--cy", "50vh");
    }
    nowInterval = setInterval(() => {
      const nowTime = Date.now();
      now = nowTime;
      if (document.visibilityState !== "visible") return;
      if (
        timerMode === "chess" &&
        !currentState.winner &&
        mode !== "social" &&
        mode !== "competitive"
      ) {
        if (
          getChessBankRemaining(currentState.currentPlayer, nowTime) <= 0
        ) {
          handleTimeout(currentState.currentPlayer);
        }
      }
      if (
        (timerMode === "shared" || timerMode === "blitz") &&
        !currentState.winner &&
        mode !== "social" &&
        mode !== "competitive"
      ) {
        if (getSharedTimerRemainingMs(nowTime) <= 0) {
          handleTimeout(currentState.currentPlayer);
        }
      }
    }, 1000);
    const tickTimer = () => {
      if (document.visibilityState === "visible") {
        refreshTimerVisuals(Date.now());
      }
      nowRaf = requestAnimationFrame(tickTimer);
    };
    nowRaf = requestAnimationFrame(tickTimer);
    const unlockAudio = () => ensureAudioContext();
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    beforeInstallHandler = (event) => {
      event.preventDefault();
      deferredPrompt = event;
      showInstallPrompt = true;
    };
    appInstalledHandler = () => {
      isInstalled = true;
      showInstallPrompt = false;
    };
    globalKeydownHandler = (event) => {
      if (event.key === "?" && !event.ctrlKey && !event.altKey) {
        kbdHelpOpen = !kbdHelpOpen;
      }
      if (event.key === "Escape" && kbdHelpOpen) {
        kbdHelpOpen = false;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey) {
        event.preventDefault();
        undoMove();
      }
      if (
        ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") ||
        ((event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "z" &&
          event.shiftKey)
      ) {
        event.preventDefault();
        redoMove();
      }
      if (event.key.toLowerCase() === "n" && event.altKey) {
        event.preventDefault();
        resetLocalGame();
      }
    };
    onlineListener = () => {
      isOffline = false;
      notify("Back online", "success");
    };
    offlineListener = () => {
      isOffline = true;
      notify("You're offline — game continues locally", "info");
    };
    if (typeof window !== "undefined") {
      isInstalled = window.matchMedia("(display-mode: standalone)").matches;
      isOffline = !navigator.onLine;
      window.addEventListener("beforeinstallprompt", beforeInstallHandler);
      window.addEventListener("appinstalled", appInstalledHandler);
      window.addEventListener("online", onlineListener);
      window.addEventListener("offline", offlineListener);
      window.addEventListener("keydown", globalKeydownHandler);
    }
    const unsubAuth = subscribeAuth((user, userProfile) => {
      authUser = user;
      profile = userProfile;
      if (pendingCompetitiveStart && authUser) {
        pendingCompetitiveStart = false;
        joinCompetitiveQueue();
      }
      if (authUser) loadRemoteStatsAndSavedGame();
    });
    loadSharedGameFromUrl();
    return () => {
      if (nowRaf) cancelAnimationFrame(nowRaf);
      unsubAuth?.();
      leaderboardUnsub?.();
      leaderboardUnsub = null;
      window.removeEventListener("pointerdown", unlockAudio);
      if (typeof window !== "undefined") {
        if (beforeInstallHandler)
          window.removeEventListener("beforeinstallprompt", beforeInstallHandler);
        if (appInstalledHandler)
          window.removeEventListener("appinstalled", appInstalledHandler);
        if (onlineListener) window.removeEventListener("online", onlineListener);
        if (offlineListener) window.removeEventListener("offline", offlineListener);
        if (globalKeydownHandler)
          window.removeEventListener("keydown", globalKeydownHandler);
      }
    };
  });

  onDestroy(() => {
    if (replayTimer) clearInterval(replayTimer);
    if (nowInterval) clearInterval(nowInterval);
    if (nowRaf) cancelAnimationFrame(nowRaf);
    if (saveTimer) clearTimeout(saveTimer);
    if (statsSyncTimer) clearTimeout(statsSyncTimer);
    if (spotlightTimer) clearTimeout(spotlightTimer);
    if (hintTimer) clearTimeout(hintTimer);
    if (analysisTimer) clearTimeout(analysisTimer);
    if (botThinkTimer) clearTimeout(botThinkTimer);
    if (achievementTimer) clearTimeout(achievementTimer);
    if (errorTooltipTimer) clearTimeout(errorTooltipTimer);
    if (errorFlashTimer) clearTimeout(errorFlashTimer);
    if (importErrorTimer) clearTimeout(importErrorTimer);
    if (confettiRaf) cancelAnimationFrame(confettiRaf);
  });
</script>

<svelte:head>
  <title>Ultimate Tic-Tac-Toe - Made by Jack</title>
  <meta
    name="description"
    content="Play Ultimate Tic-Tac-Toe locally, against a bot, or online with friends and ranked matchmaking. Control the grid, win the meta."
  />
  <meta name="robots" content="index,follow" />
  <meta property="og:title" content="Ultimate Tic-Tac-Toe" />
  <meta
    property="og:description"
    content="Play Ultimate Tic-Tac-Toe locally, against a bot, or online with friends and ranked matchmaking."
  />
  <meta property="og:type" content="website" />
  <meta name="twitter:card" content="summary" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="color-scheme" content="dark light" />
  <meta
    name="theme-color"
    media="(prefers-color-scheme: dark)"
    content="#060a10"
  />
  <meta
    name="theme-color"
    media="(prefers-color-scheme: light)"
    content="#f4f6fb"
  />
  <link rel="icon" href="/uttt_logo.svg" type="image/svg+xml" />
  <link rel="manifest" href="/manifest.json" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
  <link
    href="https://fonts.googleapis.com/css2?family=Space+Mono:ital,wght@0,400;0,700;1,400&family=DM+Sans:ital,opsz,wght@0,9..40,300;0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,300&display=swap"
    rel="stylesheet"
  />
</svelte:head>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="app"
  data-theme={actualTheme}
  data-screen={screen}
  onmousemove={handleMouseMove}
>
  <a class="skip-link" href="#main-content">Skip to main content</a>
  <div class="sr-only" role="status" aria-live="polite" aria-atomic="true">
    {statusLine}
  </div>

  <!-- Cursor light effect -->
  <div class="cursor-light" aria-hidden="true"></div>

  <!-- Ambient background -->
  <div class="ambient" aria-hidden="true">
    <div class="orb orb-a"></div>
    <div class="orb orb-b"></div>
    <div class="orb orb-c"></div>
    <div class="noise"></div>
    <div class="grid-lines"></div>
  </div>

  <header class="topbar-shell">
    <div class="brand-block">
      <div class="brand-mark" aria-hidden="true">
        <span class="brand-x">✕</span>
        <span class="brand-o">○</span>
      </div>
      <div class="brand-copy">
        <strong>Ultimate Tic-Tac-Toe</strong>
        <span>The strategy game inside a strategy game</span>
      </div>
    </div>
    <div class="topbar-center" role="status" aria-live="polite">
      <span
        class={`status-symbol ${currentState.currentPlayer === "X" ? "sym-x" : "sym-o"}`}
        >{currentState.currentPlayer === "X" ? "✕" : "○"}</span
      >
      <span>{statusLine}</span>
    </div>
    <div class="topbar-actions">
      {#if isOffline}
        <div class="offline-badge" role="status" aria-live="polite">
          <WifiOff size={12} />
          <span>Offline</span>
        </div>
      {/if}
      <button
        class="btn-ghost icon-only"
        aria-label="Toggle color scheme"
        onclick={() => {
          themeChoice = actualTheme === "light" ? "dark" : "light";
          theme = themeChoice;
          saveSettings();
        }}
      >
        {#if actualTheme === "light"}
          <Sun size={16} />
        {:else}
          <Moon size={16} />
        {/if}
      </button>
      <button
        class="btn-ghost icon-only"
        aria-label="Toggle sound"
        onclick={() => {
          soundEnabled = !soundEnabled;
          saveSettings();
        }}
      >
        {#if soundEnabled}
          <Volume2 size={16} />
        {:else}
          <VolumeX size={16} />
        {/if}
      </button>
      <button
        class="btn-ghost icon-only panel-toggle"
        aria-label="Open game panel"
        onclick={openMenu}
      >
        <Settings size={16} />
      </button>
    </div>
  </header>

  <main id="main-content" class="app-shell">
    <aside class="left-sidebar" aria-label="Mode navigation">
      {#if showInstallPrompt && !isInstalled}
        <button class="install-sidebar-btn" onclick={promptInstall}>
          <Download size={16} />
          <span>Install App</span>
        </button>
      {/if}
      <nav class="mode-nav">
        {#each MODE_DEFS as modeDef}
          <button
            class="mode-nav-btn"
            class:is-active={mode === modeDef.id}
            onclick={() => commitMode(modeDef.id)}
            aria-current={mode === modeDef.id ? "page" : undefined}
          >
            <modeDef.icon size={18} />
            <span>{modeDef.id === "competitive" ? "Ranked" : modeDef.label}</span>
          </button>
        {/each}
      </nav>
      <div class="left-divider" aria-hidden="true"></div>
      <section class="left-card quick-status-card" aria-label="Quick status">
        <div class="quick-status-header">
          <Users size={14} />
          <span>Quick Status</span>
        </div>
        <div class="quick-status-divider" aria-hidden="true"></div>
        <div class="quick-status-row">
          <span>Turn</span>
          <strong class="quick-status-turn">
            <span
              class={`hud-sym-inline ${currentState.currentPlayer === "X" ? "sym-x" : "sym-o"}`}
              aria-hidden="true"
            >
              {currentState.currentPlayer === "X" ? "✕" : "○"}
            </span>
            <span>{displayNames[currentState.currentPlayer]}</span>
          </strong>
        </div>
        <div class="quick-status-row">
          <span>X Wins</span>
          <strong class="quick-status-x">{scoreboard.X}</strong>
        </div>
        <div class="quick-status-row">
          <span>O Wins</span>
          <strong class="quick-status-o">{scoreboard.O}</strong>
        </div>
        <div class="quick-status-row">
          <span>Draws</span>
          <strong class="quick-status-draw">{scoreboard.draws}</strong>
        </div>
      </section>
    </aside>

    <section
      class="board-zone"
      data-player={currentState.currentPlayer}
      bind:this={boardZoneEl}
    >
      {#if multiplayerBanner}
        <div
          class="turn-banner"
          class:turn-active={currentState.currentPlayer === mySymbol}
        >
          {multiplayerBanner}
        </div>
      {/if}
      {#if sharedViewOnly}
        <div class="shared-banner">
          <span>Shared game loaded — playing as viewer</span>
          <button
            class="btn-ghost"
            onclick={() => (sharedViewOnly = false)}
          >
            <Play size={16} />
            <span>Take Over</span>
          </button>
        </div>
      {/if}

      <div
        class="player-hud"
        class:has-timer={timerMode !== "off" && !(timerMode === "chess" && !isOnline)}
        role="group"
        aria-label="Player and target"
      >
        <div class="hud-half hud-current">
          <span class="hud-label">CURRENT</span>
          {#key currentState.currentPlayer}
            <div
              class="hud-main"
              in:fly={{ y: -4, duration: 160 }}
              out:fade={{ duration: 80 }}
            >
              <span
                class={`hud-sym ${currentState.currentPlayer === "X" ? "sym-x" : "sym-o"}`}
                >{currentState.currentPlayer === "X" ? "✕" : "○"}</span
              >
              <strong class="player-name">{displayNames[currentState.currentPlayer]}</strong>
            </div>
          {/key}
        </div>
        {#if timerMode !== "off" && (timerMode !== "chess" || isOnline)}
          <div class="hud-timer" aria-hidden="false">
            <svg
              class="arc-timer"
              bind:this={arcTimerEl}
              viewBox="0 0 52 52"
              aria-label={`Turn timer: ${timeLeft} seconds remaining`}
              role="timer"
            >
              <circle
                cx="26"
                cy="26"
                r="22"
                fill="none"
                stroke="var(--border-subtle)"
                stroke-width="3"
              />
              <circle
                class="arc-fill"
                bind:this={arcFillEl}
                cx="26"
                cy="26"
                r="22"
                fill="none"
                stroke={timerArcColor}
                stroke-width="3"
                stroke-linecap="round"
                stroke-dasharray="138.23"
                stroke-dashoffset={arcOffset}
                transform="rotate(-90 26 26)"
              />
              <text
                bind:this={timerTextEl}
                x="26"
                y="30"
                text-anchor="middle"
                font-family="var(--font-mono)"
                font-size="11"
                font-weight="700"
                fill="var(--text-1)"
              >
                {timeLeft}
              </text>
            </svg>
          </div>
        {/if}
        <div class="hud-half hud-target">
          <span class="hud-label">TARGET</span>
          <div class="hud-target-main">
            <div class="hud-main">
              <Hash size={16} />
              <span>{forcedLabel}</span>
            </div>
          </div>
        </div>
      </div>

      <div
        class="board-stage"
        class:board-stage-chess={timerMode === "chess" && !isOnline}
      >
        {#if timerMode === "chess" && !isOnline}
          <aside
            class="chess-bank-v2 chess-bank-x"
            class:is-active={currentState.currentPlayer === "X"}
            class:is-low={getChessBankRemaining("X", now) <= 10}
          >
            <span class="chess-bank-player sym-x" aria-hidden="true">✕</span>
            <div class="chess-bank-track-v2">
              <div class="chess-bank-fill-v2" bind:this={bankFillXEl}></div>
            </div>
            <span class="chess-bank-time-v2" bind:this={bankTimeXEl}
              >{formatTime(getChessBankRemaining("X", now))}</span
            >
          </aside>
        {/if}
        <div class="board-wrap">
          <div
            class="ultimate-board"
            class:theme-flash={themeFlash}
            bind:this={boardEl}
            role="grid"
            tabindex="0"
            onkeydown={handleKeydown}
            aria-label="Ultimate tic-tac-toe board"
            data-symbol-style={symbolStyle}
          >
            {#each currentState.boards as board, boardIndex}
              {@const boardActive = legalBoards.includes(boardIndex)}
              <div
                class="mini-board"
                class:mini-active={boardActive}
                class:mini-inactive={!boardActive && !board.winner}
                class:mini-won={board.winner && board.winner !== "D"}
                class:mini-drawn={board.winner === "D"}
                class:mini-spotlight={spotlightBoard === boardIndex}
                data-board={boardIndex}
                aria-label={`Sub-board ${boardIndex + 1}${board.winner ? `, won by ${board.winner === "D" ? "draw" : board.winner}` : boardActive ? ", active" : ""}`}
              >
                {#if board.winner && board.winner !== "D"}
                  <div
                    class="board-overlay"
                    class:ov-x={board.winner === "X"}
                    class:ov-o={board.winner === "O"}
                    aria-hidden="true"
                  >
                    <div class="board-overlay-copy">
                      <span class="board-overlay-sym"
                        >{board.winner === "X" ? "✕" : "○"}</span
                      >
                      <span class="board-overlay-note"
                        >{displayNames[board.winner] ?? board.winner} claimed it</span
                      >
                    </div>
                  </div>
                {/if}
                {#if board.winner === "D"}
                  <div class="board-overlay ov-draw" aria-hidden="true">
                    <div class="board-overlay-copy">
                      <span class="board-overlay-sym">=</span>
                      <span class="board-overlay-note">Mini-board drawn</span>
                    </div>
                  </div>
                {/if}
                {#if board.winLine && board.winner && board.winner !== "D"}
                  <div
                    class={`win-strike ${getWinLineClass(board.winLine)} ${board.winner === "X" ? "strike-x" : "strike-o"}`}
                    aria-hidden="true"
                  ></div>
                {/if}
                {#if currentState.forcedBoard === boardIndex && !board.winner}
                  <div class="mini-board-status">Play Here</div>
                {/if}

                {#each board.cells as cell, cellIndex}
                  {@const isLast =
                    currentState.lastMove?.board === boardIndex &&
                    currentState.lastMove?.cell === cellIndex}
                  {@const isKbd =
                    kbdFocus.board === boardIndex &&
                    kbdFocus.cell === cellIndex}
                  {@const legal = isLegalCell(boardIndex, cellIndex)}
                  {@const isHov =
                    hoverCell?.board === boardIndex &&
                    hoverCell?.cell === cellIndex}
                  {@const isPressed =
                    pressedCell?.board === boardIndex &&
                    pressedCell?.cell === cellIndex}
                  {@const isUndo =
                    undoGhostMove?.board === boardIndex &&
                    undoGhostMove?.cell === cellIndex}
                  {@const annotation = getAnnotation(boardIndex, cellIndex)}
                  {@const botRank = botCandidates.findIndex(
                    (candidate) =>
                      candidate.board === boardIndex && candidate.cell === cellIndex,
                  )}
                  <button
                    class="cell"
                    class:cell-last={isLast}
                    class:cell-kbd={isKbd}
                    class:cell-legal={legal}
                    class:cell-occupied={!!cell}
                    class:cell-x={cell === "X"}
                    class:cell-o={cell === "O"}
                    class:cell-hover={isHov && legal}
                    class:cell-pressed={isPressed}
                    class:cell-undo={isUndo}
                    class:cell-undo-x={isUndo &&
                      undoGhostMove?.player === "X"}
                    class:cell-undo-o={isUndo &&
                      undoGhostMove?.player === "O"}
                    class:cell-hint={hintCell?.board === boardIndex &&
                      hintCell?.cell === cellIndex}
                    class:cell-heat={showHeatmap &&
                      heatmap &&
                      (currentState.winner || analysisMode)}
                    class:cell-error={errorCell?.board === boardIndex &&
                      errorCell?.cell === cellIndex}
                    aria-label={`Sub-board ${boardIndex + 1}, cell ${cellIndex + 1}${cell ? `, ${cell}` : legal ? ", playable" : ""}`}
                    onmouseenter={() =>
                      (hoverCell = { board: boardIndex, cell: cellIndex })}
                    onmouseleave={() => (hoverCell = null)}
                    onmousedown={() =>
                      (pressedCell = { board: boardIndex, cell: cellIndex })}
                    onmouseup={() => (pressedCell = null)}
                    onmousemove={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const hx = ((e.clientX - rect.left) / rect.width) * 100;
                      const hy = ((e.clientY - rect.top) / rect.height) * 100;
                      e.currentTarget.style.setProperty("--hx", `${hx}%`);
                      e.currentTarget.style.setProperty("--hy", `${hy}%`);
                    }}
                    onclick={(e) => handleCellClick(boardIndex, cellIndex, e)}
                    style={`--heat:${showHeatmap && heatmap ? (heatmap[boardIndex]?.[cellIndex] ?? 0) : 0};`}
                    disabled={sharedViewOnly && !annotationMode}
                  >
                    {#if botRank !== -1}
                      <span
                        class="thinking-dot"
                        aria-hidden="true"
                        style={`--rank:${botRank}`}
                      ></span>
                    {/if}
                    {#each getRipples(boardIndex, cellIndex) as rip (rip.id)}
                      <span
                        class="ripple"
                        style="--rx:{rip.x}px;--ry:{rip.y}px"
                        aria-hidden="true"
                      ></span>
                    {/each}
                    {#if annotation}
                      <span
                        class="cell-annotation"
                        style={`--annotation-color:${annotation.color};--annotation-opacity:${annotationOpacity}`}
                      >
                        {#if annotation.type === "dot"}
                          <span class="annotation-dot"></span>
                        {:else if annotation.type === "arrow-right"}
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <defs>
                              <marker
                                id={`arrow-${boardIndex}-${cellIndex}-r`}
                                markerWidth="6"
                                markerHeight="6"
                                refX="5"
                                refY="3"
                                orient="auto"
                              >
                                <path
                                  d="M0,0 L6,3 L0,6 Z"
                                  fill="currentColor"
                                />
                              </marker>
                            </defs>
                            <path
                              d="M4 12h12"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              marker-end={`url(#arrow-${boardIndex}-${cellIndex}-r)`}
                            />
                          </svg>
                        {:else if annotation.type === "arrow-down"}
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <defs>
                              <marker
                                id={`arrow-${boardIndex}-${cellIndex}-d`}
                                markerWidth="6"
                                markerHeight="6"
                                refX="3"
                                refY="5"
                                orient="auto"
                              >
                                <path
                                  d="M0,0 L6,3 L0,6 Z"
                                  fill="currentColor"
                                />
                              </marker>
                            </defs>
                            <path
                              d="M12 4v12"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              marker-end={`url(#arrow-${boardIndex}-${cellIndex}-d)`}
                            />
                          </svg>
                        {:else if annotation.type === "cross"}
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              d="M6 6l12 12M18 6l-12 12"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                            />
                          </svg>
                        {/if}
                      </span>
                    {/if}
                    {#if isUndo}
                      <span class="cell-undo-border" aria-hidden="true"
                      ></span>
                    {/if}
                    {#if cell === "X"}
                      <span class="cell-sym sym-x" aria-hidden="true">✕</span>
                    {:else if cell === "O"}
                      <span class="cell-sym sym-o" aria-hidden="true">○</span>
                    {:else if isHov && legal}
                      <span
                        class={`cell-ghost ${currentState.currentPlayer === "X" ? "sym-x" : "sym-o"}`}
                        aria-hidden="true"
                      >
                        {currentState.currentPlayer === "X" ? "✕" : "○"}
                      </span>
                    {:else if isUndo}
                      <span class="cell-undo-ghost" aria-hidden="true">
                        {undoGhostMove?.player === "X" ? "✕" : "○"}
                      </span>
                    {/if}
                    {#if errorTooltip?.board === boardIndex &&
                      errorTooltip?.cell === cellIndex}
                      <span class="cell-tooltip-bubble" role="alert" aria-live="assertive">
                        {errorTooltip.message}
                      </span>
                    {/if}
                  </button>
                {/each}
                {#if analysisMode && !board.winner}
                  <div
                    class="analysis-bar"
                    style={`--eval:${analysisScores[boardIndex] ?? 0}`}
                  ></div>
                {/if}
              </div>
            {/each}
          </div>
          {#if spectatorReactions.length}
            <div class="reaction-layer" aria-hidden="true">
              {#each spectatorReactions as reaction (reaction.id)}
                <span
                  class="reaction-float"
                  style={`--rx:${reaction.x}%;--ry:${reaction.y}%`}
                  >{reaction.emoji}</span
                >
              {/each}
            </div>
          {/if}
          {#if puzzleConfetti.length}
            <div class="puzzle-confetti-layer" aria-hidden="true">
              {#each puzzleConfetti as p (p.id)}
                <span
                  class="puzzle-confetti"
                  style={`--x:${p.x}px;--y:${p.y}px;--size:${p.size}px;--deg:${p.deg}deg`}
                ></span>
              {/each}
            </div>
          {/if}
        </div>
        {#if showHeatmap && heatmap}
          <div class="heatmap-legend" aria-hidden="true">
            <span>Cold</span>
            <div class="heatmap-gradient-bar"></div>
            <span>Hot</span>
          </div>
        {/if}
        {#if timerMode === "chess" && !isOnline}
          <aside
            class="chess-bank-v2 chess-bank-o"
            class:is-active={currentState.currentPlayer === "O"}
            class:is-low={getChessBankRemaining("O", now) <= 10}
          >
            <span class="chess-bank-player sym-o" aria-hidden="true">○</span>
            <div class="chess-bank-track-v2">
              <div class="chess-bank-fill-v2" bind:this={bankFillOEl}></div>
            </div>
            <span class="chess-bank-time-v2" bind:this={bankTimeOEl}
              >{formatTime(getChessBankRemaining("O", now))}</span
            >
          </aside>
        {/if}
      </div>
      {#if spectator && (mode === "social" || mode === "competitive")}
        <div class="reaction-bar">
          {#each SPECTATOR_REACTION_EMOJIS as emoji}
            <button
              class="reaction-btn"
              class:reaction-cooldown={reactionCooldown}
              onclick={() => sendSpectatorReaction(emoji)}
              aria-label={`React with ${emoji}`}
              disabled={reactionCooldown}
            >
              {emoji}
            </button>
          {/each}
        </div>
      {/if}
    </section>

    <aside
      class="right-panel-v2"
      class:panel-open={sidebarOpen}
      aria-label="Game panel"
    >
      <div class="panel-close-row">
        <button
          class="btn-ghost icon-only"
          aria-label="Close panel"
          onclick={() => (sidebarOpen = false)}
        >
          <X size={16} />
        </button>
      </div>
      <nav class="panel-tabs">
        <button
          class="panel-tab"
          class:is-active={panelTab === "game"}
          onclick={() => openPanelTab("game")}
        >
          <Play size={16} />
        </button>
        <button
          class="panel-tab"
          class:is-active={panelTab === "settings"}
          onclick={() => openPanelTab("settings")}
        >
          <SlidersHorizontal size={16} />
        </button>
        <button
          class="panel-tab"
          class:is-active={panelTab === "history"}
          onclick={() => openPanelTab("history")}
        >
          <History size={16} />
        </button>
        <button
          class="panel-tab"
          class:is-active={panelTab === "profile"}
          onclick={() => openPanelTab("profile")}
        >
          <User size={16} />
        </button>
      </nav>
      <div class="panel-content">
        {#key panelTab}
          <section
            class="panel-screen"
            in:fly={{ x: 16, duration: 200 }}
            out:fly={{ x: -16, duration: 150 }}
          >
            {#if panelTab === "game"}
              <div class="panel-group">
                <div class="panel-group-header"><RotateCcw size={16} /> Quick Actions</div>
                <button class="btn-primary btn-full" onclick={() => resetLocalGame()}>
                  <RotateCcw size={16} />
                  <span>New Game</span>
                </button>
                <div class="inline-actions">
                  <button
                    class="btn-ghost"
                    onclick={undoMove}
                    disabled={past.length === 0 || mode !== "local"}
                  >
                    <Rewind size={16} />
                    <span>Undo</span>
                  </button>
                  <button
                    class="btn-ghost"
                    onclick={redoMove}
                    disabled={future.length === 0 || mode !== "local"}
                  >
                    <FastForward size={16} />
                    <span>Redo</span>
                  </button>
                </div>
                <div class="inline-actions">
                  <button
                    class="btn-ghost"
                    onclick={() => {
                      analysisMode = !analysisMode;
                      if (!analysisMode) showHeatmap = false;
                    }}
                  >
                    <Sparkles size={16} />
                    <span>{analysisMode ? "Hide Analysis" : "Analysis"}</span>
                  </button>
                  <button
                    class="btn-ghost"
                    onclick={() => {
                      showHeatmap = !showHeatmap;
                      if (showHeatmap) analysisMode = true;
                    }}
                  >
                    <Palette size={16} />
                    <span>{showHeatmap ? "Hide Heatmap" : "Heatmap"}</span>
                  </button>
                </div>
              </div>
              <div class="panel-group">
                <div class="panel-group-header"><Clock size={16} /> Recent Moves</div>
                <div class="timeline-list">
                  {#each currentState.moves.slice(-10) as move, i}
                    <div class="timeline-item">
                      <span class="timeline-index"
                        >#{currentState.moves.length -
                          Math.min(10, currentState.moves.length) +
                          i +
                          1}</span
                      >
                      <span
                        class={`timeline-symbol ${move.player === "X" ? "sym-x" : "sym-o"}`}
                        >{move.player === "X" ? "✕" : "○"}</span
                      >
                      <span class="timeline-coord">B{move.board + 1}·C{move.cell + 1}</span>
                    </div>
                  {/each}
                  {#if currentState.moves.length === 0}
                    <p class="empty-copy">No moves yet</p>
                  {/if}
                </div>
              </div>
              {#if mode === "social" || mode === "competitive"}
                <div class="panel-group">
                  <div class="panel-group-header"><Users size={16} /> Match</div>
                  <div class="row-item">
                    <span>Room</span>
                    <strong>{onlineRoom?.code ?? onlineRoom?.id ?? "-"}</strong>
                  </div>
                  <div class="row-item">
                    <span>Opponent</span>
                    <strong
                      >{onlineRoom?.players?.[mySymbol === "X" ? "O" : "X"] ??
                        "Waiting…"}</strong
                    >
                  </div>
                  <div class="inline-actions">
                    <button class="btn-ghost" onclick={offerDraw}>
                      <Handshake size={16} />
                      <span>Offer Draw</span>
                    </button>
                    <button class="btn-primary" onclick={requestRematch}>
                      <Repeat size={16} />
                      <span>Rematch</span>
                    </button>
                  </div>
                  <button
                    class="btn-ghost"
                    onclick={() => (panelSections = {
                      ...panelSections,
                      chat: !panelSections.chat,
                    })}
                  >
                    <MessageSquare size={16} />
                    <span>{panelSections.chat ? "Hide Chat" : "Show Chat"}</span>
                  </button>
                  {#if panelSections.chat}
                    <div class="chat-list">
                      {#each chatMessages.slice(-15) as msg (msg.id)}
                        <div class="chat-item">
                          <strong>{msg.name ?? "Player"}</strong>
                          <span>{msg.text}</span>
                        </div>
                      {/each}
                    </div>
                    <div class="chat-compose">
                      <input
                        placeholder="Type a message…"
                        bind:value={chatInput}
                        onkeydown={(e) => {
                          if (e.key === "Enter") sendChat();
                        }}
                      />
                      <button class="btn-primary" onclick={() => sendChat()}>
                        <MessageSquare size={16} />
                        <span>Send</span>
                      </button>
                    </div>
                  {/if}
                </div>
              {/if}
              {#if mode === "puzzle"}
                <div class="panel-group">
                  <div class="panel-group-header"><Puzzle size={16} /> Puzzle</div>
                  <p class="empty-copy">
                    {puzzles[puzzleIndex]?.title} · {puzzles[puzzleIndex]?.difficulty}
                  </p>
                  <div class="inline-actions">
                    <button class="btn-ghost" onclick={showPuzzleHint}>
                      <Lightbulb size={16} />
                      <span>Hint</span>
                    </button>
                    <button class="btn-ghost" onclick={resetPuzzle}>
                      <RotateCcw size={16} />
                      <span>Reset</span>
                    </button>
                  </div>
                </div>
              {/if}
              <div class="panel-group">
                <div class="panel-group-header"><Download size={16} /> State</div>
                <div
                  class="drop-zone"
                  class:drag-active={isDragOver}
                  ondragover={(e) => {
                    e.preventDefault();
                    isDragOver = true;
                  }}
                  ondragleave={() => {
                    isDragOver = false;
                  }}
                  ondrop={(e) => {
                    e.preventDefault();
                    isDragOver = false;
                    const text = e.dataTransfer?.getData("text/plain");
                    if (text) exportText = text;
                    const file = e.dataTransfer?.files?.[0];
                    if (file) {
                      const reader = new FileReader();
                      reader.onload = (ev) => {
                        exportText = String(ev.target?.result ?? "");
                      };
                      reader.readAsText(file);
                    }
                  }}
                >
                  <textarea
                    bind:value={exportText}
                    placeholder="Paste or drop game state JSON here…"
                    rows="3"
                  ></textarea>
                  {#if importError}
                    <p class="import-error" role="alert">{importError}</p>
                  {/if}
                </div>
                <div class="inline-actions">
                  <button class="btn-ghost" onclick={exportGameState}>
                    <Download size={16} />
                    <span>Export</span>
                  </button>
                  <button
                    class="btn-ghost"
                    onclick={doImportGameState}
                    disabled={!exportText.trim()}
                  >
                    <Upload size={16} />
                    <span>Import</span>
                  </button>
                </div>
              </div>
              {#if mode === "tournament"}
                <div class="panel-group">
                  <div class="panel-group-header"><Swords size={16} /> Tournament</div>
                  <button
                    class="btn-toggle-row"
                    onclick={() => {
                      swissActive = !swissActive;
                    }}
                  >
                    <Sparkles size={16} />
                    <span>Swiss Pairings</span>
                    <span class="toggle-pill" class:toggle-on={swissActive}></span>
                  </button>
                  {#if tournament.status === "lobby"}
                    {#each tournament.players as player, idx}
                      <div class="input-wrap">
                        <User size={16} />
                        <input
                          value={player}
                          oninput={(e) =>
                            updateTournamentPlayer(
                              idx,
                              sanitizeInput(e.currentTarget.value, 24),
                            )}
                        />
                      </div>
                    {/each}
                    <button class="btn-primary btn-full" onclick={startTournament}>
                      <Play size={16} />
                      <span>Start Tournament</span>
                    </button>
                  {:else}
                    <div class="tournament-lobby">
                      {#each tournament.bracket as match}
                        <div class="history-item">
                          <div>
                            <strong>{match.playerA ?? "TBD"} vs {match.playerB ?? "TBD"}</strong>
                            <p>Round {match.round}</p>
                          </div>
                          <strong>{match.winner ?? "Pending"}</strong>
                        </div>
                      {/each}
                    </div>
                    {#if swissActive && swissStandings.length > 0}
                      <div class="swiss-table">
                        <div class="swiss-header">
                          <span>Player</span><span>W</span><span>L</span><span>D</span><span>Pts</span>
                        </div>
                        {#each swissStandings as row, i}
                          <div class="swiss-row" class:swiss-leader={i === 0}>
                            <span>{row.player}</span>
                            <span>{row.wins}</span>
                            <span>{row.losses}</span>
                            <span>{row.draws}</span>
                            <strong>{row.points}</strong>
                          </div>
                        {/each}
                      </div>
                    {/if}
                    {#if tournament.champion}
                      <p class="empty-copy">Champion: {tournament.champion}</p>
                    {/if}
                    <button class="btn-ghost" onclick={resetTournament}>
                      <RotateCcw size={16} />
                      <span>Reset Tournament</span>
                    </button>
                  {/if}
                </div>
              {/if}
              <div class="panel-group">
                <div class="panel-group-header"><Trophy size={16} /> Score</div>
                <div class="row-item"><span>X</span><strong class="sym-x">{scoreboard.X}</strong></div>
                <div class="row-item"><span>O</span><strong class="sym-o">{scoreboard.O}</strong></div>
                <div class="row-item"><span>Draw</span><strong>{scoreboard.draws}</strong></div>
              </div>
              {#if friends.length > 0}
                <div class="panel-group">
                  <div class="panel-group-header">
                    <Users size={16} /> Friend Activity
                    <button
                      class="btn-ghost btn-mini-inline"
                      onclick={() => (friendActivityOpen = !friendActivityOpen)}
                    >
                      {friendActivityOpen ? "Hide" : "Show"}
                    </button>
                  </div>
                  {#if friendActivityOpen}
                    {#if friendActivity.length === 0}
                      <p class="empty-copy">No recent activity</p>
                    {:else}
                      <div class="activity-list">
                        {#each friendActivity as item}
                          <div class="activity-item">
                            <span
                              class="activity-dot"
                              class:dot-online={item.event === "came online"}
                            ></span>
                            <span class="activity-name">{item.name}</span>
                            <span class="activity-event">{item.event}</span>
                            <span class="activity-time">{formatRelativeTime(item.at)}</span>
                          </div>
                        {/each}
                      </div>
                    {/if}
                  {/if}
                </div>
              {/if}
              {#if mode === "local" || mode === "bot" || analysisMode}
                <div class="panel-group">
                  <div class="panel-group-header">
                    <MessageSquare size={16} /> Commentary
                    <button
                      class="btn-ghost btn-mini-inline"
                      onclick={() => (showCommentary = !showCommentary)}
                    >
                      {showCommentary ? "Hide" : "Show"}
                    </button>
                  </div>
                  {#if showCommentary}
                    <div class="commentary-list">
                      {#each matchCommentary as entry}
                        <div class="commentary-item">
                          <span class="commentary-move">Move {entry.moveIndex}</span>
                          <span class="commentary-note">{entry.note}</span>
                        </div>
                      {/each}
                      {#if matchCommentary.length === 0}
                        <p class="empty-copy">No notes yet</p>
                      {/if}
                    </div>
                    <div class="inline-actions">
                      <input
                        placeholder="Add a note…"
                        bind:value={commentaryInput}
                        onkeydown={(e) => {
                          if (e.key === "Enter") addCommentaryNote();
                        }}
                      />
                      <button
                        class="btn-ghost commentary-add-btn"
                        onclick={addCommentaryNote}
                      >
                        Add
                      </button>
                    </div>
                    {#if matchCommentary.length > 0}
                      <button class="btn-ghost" onclick={exportMatchReport}>
                        <Download size={16} />
                        <span>Export Report</span>
                      </button>
                    {/if}
                  {/if}
                </div>
              {/if}
            {:else if panelTab === "settings"}
              <div class="settings-stack">
                <section class="settings-section">
                  <h4 class="section-header"><Users size={16} /> PLAYERS</h4>
                  <label for="name-x">X Player</label>
                  <div class="input-wrap input-x">
                    <User size={16} />
                    <input
                      id="name-x"
                      bind:value={playerNames.X}
                      maxlength="24"
                      onblur={commitNames}
                      onkeydown={(e) => {
                        if (e.key === "Enter") {
                          e.currentTarget.blur();
                        }
                      }}
                    />
                    <span class="meta-count">{playerNames.X.length}/24</span>
                  </div>
                  <label for="name-o">O Player</label>
                  <div class="input-wrap input-o">
                    <User size={16} />
                    <input
                      id="name-o"
                      bind:value={playerNames.O}
                      maxlength="24"
                      onblur={commitNames}
                      onkeydown={(e) => {
                        if (e.key === "Enter") {
                          e.currentTarget.blur();
                        }
                      }}
                    />
                  </div>
                  <label for="name-online">Online Name</label>
                  <div class="input-wrap">
                    <Hash size={16} />
                    <input
                      id="name-online"
                      bind:value={myName}
                      maxlength="24"
                      onblur={commitNames}
                      onkeydown={(e) => {
                        if (e.key === "Enter") {
                          e.currentTarget.blur();
                        }
                      }}
                    />
                  </div>
                  <p class="meta-copy">Used in online modes</p>
                </section>

                <section class="settings-section">
                  <h4 class="section-header">
                    <SlidersHorizontal size={16} />
                    GAME MODE DEFAULTS
                  </h4>
                  <div class="pill-group">
                    {#each ["easy", "medium", "hard", "master"] as level}
                      <button
                        class="pill-option"
                        style="text-transform: capitalize;"
                        class:active={botDifficulty === level}
                        onclick={() => {
                          botDifficulty = level;
                          applySettings();
                        }}
                      >
                        <span>{level}</span>
                      </button>
                    {/each}
                  </div>
                  <p class="meta-copy">{BOT_TONE[botDifficulty]}</p>
                  <button
                    class="btn-toggle-row"
                    onclick={() => {
                      adaptiveRate = adaptiveAIEnabled ? 0.5 : 0.7;
                      persistAdaptive();
                    }}
                  >
                    <TrendingUp size={16} />
                    <span>Adaptive AI</span>
                    <span class="toggle-pill" class:toggle-on={adaptiveAIEnabled}></span>
                  </button>
                </section>

                <section class="settings-section">
                  <h4 class="section-header"><Timer size={16} /> TIMER</h4>
                  <div class="timer-grid">
                    <button
                      class="mode-card"
                      class:mode-active={timerMode === "off"}
                      onclick={() => {
                        timerMode = "off";
                        applySettings();
                      }}
                    >
                      <div class="timer-mode-preview timer-preview-off" aria-hidden="true">
                        <span>∞</span>
                      </div>
                      <span>Off</span>
                    </button>
                    <button
                      class="mode-card"
                      class:mode-active={timerMode === "shared"}
                      onclick={() => {
                        timerMode = "shared";
                        applySettings();
                      }}
                    >
                      <div class="timer-mode-preview timer-preview-shared" aria-hidden="true">
                        <span class="timer-preview-ring"></span>
                        <span class="timer-preview-arc"></span>
                      </div>
                      <span>Shared</span>
                    </button>
                    <button
                      class="mode-card"
                      class:mode-active={timerMode === "chess"}
                      onclick={() => {
                        timerMode = "chess";
                        applySettings();
                      }}
                    >
                      <div class="timer-mode-preview timer-preview-chess" aria-hidden="true">
                        <span class="timer-preview-bank timer-preview-bank-a"></span>
                        <span class="timer-preview-bank timer-preview-bank-b"></span>
                      </div>
                      <span>Chess</span>
                    </button>
                    <button
                      class="mode-card"
                      class:mode-active={timerMode === "blitz"}
                      onclick={() => {
                        timerMode = "blitz";
                        turnTimeMs = 5000;
                        applySettings();
                      }}
                    >
                      <div class="timer-mode-preview timer-preview-blitz" aria-hidden="true">
                        <span class="timer-preview-bolt">⚡</span>
                        <span class="timer-preview-count">5</span>
                      </div>
                      <span>Blitz</span>
                    </button>
                  </div>
                  {#if timerMode === "shared"}
                    <div class="pill-group">
                      {#each [15000, 25000, 35000, 60000] as ms}
                        <button
                          class="pill-option"
                          class:active={turnTimeMs === ms}
                          onclick={() => {
                            turnTimeMs = ms;
                            applySettings();
                          }}
                        >
                          <span>{Math.floor(ms / 1000)}s</span>
                        </button>
                      {/each}
                    </div>
                  {/if}
                  {#if timerMode === "chess"}
                    <div class="pill-group">
                      {#each [180000, 300000, 480000, 900000] as ms}
                        <button
                          class="pill-option"
                          class:active={chessClockMs === ms}
                          onclick={() => {
                            chessClockMs = ms;
                            applySettings();
                          }}
                        >
                          <span>{Math.floor(ms / 60000)}m</span>
                        </button>
                      {/each}
                    </div>
                    <div class="pill-group">
                      {#each [0, 5, 10, 15] as inc}
                        <button
                          class="pill-option"
                          class:active={chessIncrementSec === inc}
                          onclick={() => {
                            chessIncrementSec = inc;
                            applySettings();
                          }}
                        >
                          <span>+{inc}s</span>
                        </button>
                      {/each}
                    </div>
                  {/if}
                  {#if timerMode !== "off"}
                    <p class="meta-copy">In-game timer previews update live from the new arc and bank layouts.</p>
                  {/if}
                </section>

                <section class="settings-section">
                  <h4 class="section-header"><Palette size={16} /> BOARD APPEARANCE</h4>
                  <div class="theme-row theme-swatch-row">
                    {#each ["obsidian", "neon", "parchment", "forest", "mono"] as t}
                      <button
                        class="theme-preview theme-swatch-card"
                        class:is-active={boardTheme === t}
                        onclick={() => {
                          boardTheme = t;
                          saveSettings();
                        }}
                      >
                        <div
                          class="theme-preview-board"
                          aria-hidden="true"
                          style={`--theme-cx:${BOARD_THEMES[t]["--cx"]};--theme-co:${BOARD_THEMES[t]["--co"]};--theme-board:${BOARD_THEMES[t]["--board-bg"]};--theme-cell:${BOARD_THEMES[t]["--cell-bg"]};`}
                        >
                          {#each [0, 1, 2, 3, 4, 5, 6, 7, 8] as previewIndex}
                            <span
                              class="theme-preview-cell"
                              class:is-preview-x={previewIndex === 0 || previewIndex === 8}
                              class:is-preview-o={previewIndex === 4}
                            ></span>
                          {/each}
                        </div>
                        <span class="theme-preview-label">{t}</span>
                      </button>
                    {/each}
                  </div>
                  <div class="pill-group">
                    {#each ["classic", "bold", "minimal"] as style}
                      <button
                        class="pill-option"
                        style="text-transform: capitalize;"
                        class:active={symbolStyle === style}
                        onclick={() => {
                          symbolStyle = style;
                          saveSettings();
                        }}
                      >
                        <span>{style}</span>
                      </button>
                    {/each}
                  </div>
                  <button
                    class="btn-toggle-row"
                    onclick={() => {
                      highContrast = !highContrast;
                      saveSettings();
                    }}
                  >
                    <Eye size={16} />
                    <span>High Contrast</span>
                    <span class="toggle-pill" class:toggle-on={highContrast}></span>
                  </button>
                </section>

                <section class="settings-section">
                  <h4 class="section-header"><Monitor size={16} /> APPEARANCE</h4>
                  <div class="pill-group">
                    {#each ["dark", "light", "system"] as t}
                      <button
                        class="pill-option"
                        style="text-transform: capitalize;"
                        class:active={themeChoice === t}
                        onclick={() => {
                          themeChoice = t;
                          theme = t;
                          saveSettings();
                        }}
                      >
                        <span>{t}</span>
                      </button>
                    {/each}
                  </div>
                  <div class="pill-group">
                    {#each ["small", "medium", "large"] as fs}
                      <button
                        class="pill-option"
                        style="text-transform: capitalize;"
                        class:active={fontScale === fs}
                        onclick={() => {
                          fontScale = fs;
                          saveSettings();
                        }}
                      >
                        <span>{fs}</span>
                      </button>
                    {/each}
                  </div>
                </section>

                <section class="settings-section">
                  <h4 class="section-header"><Volume2 size={16} /> AUDIO</h4>
                  <button
                    class="btn-toggle-row"
                    onclick={() => {
                      soundEnabled = !soundEnabled;
                      saveSettings();
                    }}
                  >
                    {#if soundEnabled}
                      <Volume2 size={16} />
                    {:else}
                      <VolumeX size={16} />
                    {/if}
                    <span>Sound Effects</span>
                    <span class="toggle-pill" class:toggle-on={soundEnabled}></span>
                  </button>
                  {#if soundEnabled}
                    <input
                      type="range"
                      min="0"
                      max="100"
                      bind:value={soundVolume}
                      oninput={saveSettings}
                    />
                    <div class="inline-actions">
                      <button class="btn-ghost" onclick={() => playSound("move")}>
                        <Play size={16} />
                        <span>Test Move</span>
                      </button>
                      <button class="btn-ghost" onclick={() => playSound("win")}>
                        <Trophy size={16} />
                        <span>Test Win</span>
                      </button>
                    </div>
                  {/if}
                  <button
                    class="btn-toggle-row"
                    onclick={() => {
                      voiceEnabled = !voiceEnabled;
                      saveSettings();
                    }}
                  >
                    <Volume2 size={16} />
                    <span>Voice Announcements</span>
                    <span class="toggle-pill" class:toggle-on={voiceEnabled}></span>
                  </button>
                  {#if voiceEnabled}
                    <p class="meta-copy">Speaks move and turn announcements aloud.</p>
                    <button
                      class="btn-ghost"
                      onclick={() => speak("Voice announcements are working.")}
                    >
                      Test Voice
                    </button>
                  {/if}
                </section>
              </div>
            {:else if panelTab === "history"}
              <div class="panel-group">
                <div class="panel-group-header"><History size={16} /> Match History</div>
                {#if matchHistory.length === 0}
                  <div class="empty-state">
                    <History size={32} />
                    <p>No matches played yet</p>
                    <span>Complete a game to see it here</span>
                  </div>
                {:else}
                  <div class="history-list">
                    {#each matchHistory as match}
                      <div class="history-item">
                        <div>
                          <span class="hist-mode-chip">{match.mode}</span>
                          <p>
                            {match.winner === "D"
                              ? "Draw"
                              : match.winner === getUserSymbol()
                                ? "Win"
                                : "Loss"}
                          </p>
                          <small
                            >{new Date(match.endedAt).toLocaleDateString()} ·
                            {match.moves?.length ?? 0} moves</small
                          >
                        </div>
                        <button
                          class="btn-ghost"
                          onclick={() => openReplay(match)}
                        >
                          <Play size={16} />
                          <span>Replay</span>
                        </button>
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>
            {:else}
              <div class="panel-group">
                <div class="panel-group-header"><User size={16} /> Profile</div>
                {#if authUser && profile}
                  <div class="row-item">
                    <span>Rank</span>
                    <strong>{currentRank.name}</strong>
                  </div>
                  <div class="row-item">
                    <span>Rating</span>
                    <strong>{profile.rating}</strong>
                  </div>
                  <div class="row-item">
                    <span>Record</span>
                    <strong>{profile.wins}/{profile.losses}/{profile.draws}</strong>
                  </div>
                  <button class="btn-ghost" onclick={handleSignOut}>
                    <LogOut size={16} />
                    <span>Sign Out</span>
                  </button>
                {:else}
                  <button
                    class="btn-primary"
                    onclick={() => openAuthModal("signin")}
                  >
                    <LogIn size={16} />
                    <span>Sign In</span>
                  </button>
                {/if}
                <div class="achievement-grid">
                  {#each ACHIEVEMENTS as achievement}
                    <div
                      class="achievement-item"
                      class:achievement-unlocked={earnedAchievements.includes(
                        achievement.id,
                      )}
                    >
                      <Trophy size={16} />
                      <div>
                        <strong>{achievement.name}</strong>
                        <span>{achievement.description}</span>
                      </div>
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          </section>
        {/key}
      </div>
    </aside>
  </main>

  <div
    class="panel-scrim"
    class:is-open={sidebarOpen}
    role="presentation"
    aria-hidden="true"
    onclick={() => (sidebarOpen = false)}
    onkeydown={() => {}}
  ></div>

  {#if onboardingOpen}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="onboarding-overlay"
      tabindex="0"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboard-title"
      onclick={dismissOnboarding}
      onkeydown={(e) => {
        if (e.key === "Escape") dismissOnboarding();
      }}
    >
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="onboarding-card"
        onclick={(e) => e.stopPropagation()}
        onkeydown={() => {}}
      >
        <div class="onboard-logo" aria-hidden="true">✕ ○</div>
        <h2 id="onboard-title">Ultimate Tic-Tac-Toe</h2>
        <p>The strategy game inside a strategy game</p>
        <div class="onboard-modes">
          <button
            class="btn-ghost"
            class:is-active={onboardingChoice === "local"}
            onclick={() => (onboardingChoice = "local")}
          >
            <Play size={16} />
            <span>Local</span>
          </button>
          <button
            class="btn-ghost"
            class:is-active={onboardingChoice === "bot"}
            onclick={() => (onboardingChoice = "bot")}
          >
            <Bot size={16} />
            <span>vs Atlas</span>
          </button>
          <button
            class="btn-ghost"
            class:is-active={onboardingChoice === "online"}
            onclick={() => (onboardingChoice = "online")}
          >
            <Users size={16} />
            <span>Online</span>
          </button>
        </div>
        <button class="btn-primary" onclick={startFromOnboarding}>
          <Play size={16} />
          <span>Start Playing</span>
        </button>
      </div>
    </div>
  {/if}


  <!-- ═══════════════════════════════════════
       MODALS
       ═══════════════════════════════════════ -->

  <!-- Rules -->
  {#if rulesOpen}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="modal-backdrop"
      role="button"
      tabindex="0"
      onclick={closeRules}
      aria-label="Close rules"
      onkeydown={(e) => {
        if (e.key === "Escape") closeRules();
      }}
    >
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="modal-sheet"
        role="dialog"
        tabindex="0"
        aria-modal="true"
        aria-labelledby="rules-title"
        use:focusTrap
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <h3 id="rules-title">Rules</h3>
          <button class="icon-btn-sm" onclick={closeRules} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        <ol class="rules-ol">
          <li><strong>Win a small board</strong> by placing three in a row.</li>
          <li>
            <strong>Your move sends</strong> your opponent to the matching board.
          </li>
          <li>
            <strong>If that board is full</strong> or already won, they play anywhere.
          </li>
          <li>
            <strong>Win the meta-board</strong> by claiming three small boards in
            a row.
          </li>
        </ol>
      </div>
    </div>
  {/if}

  {#if kbdHelpOpen}
    <div
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kbd-title"
      onclick={() => (kbdHelpOpen = false)}
      onkeydown={(e) => {
        if (e.key === "Escape") kbdHelpOpen = false;
      }}
      tabindex="0"
    >
      <div
        class="modal-sheet"
        onclick={(e) => e.stopPropagation()}
        onkeydown={() => {}}
        use:focusTrap
      >
        <div class="modal-head">
          <h3 id="kbd-title">Keyboard Shortcuts</h3>
          <button
            class="icon-btn-sm"
            onclick={() => (kbdHelpOpen = false)}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>
        <div class="kbd-grid">
          {#each [
            ["↑↓←→", "Navigate cells"],
            ["Enter / Space", "Place piece"],
            ["Ctrl+Z", "Undo move"],
            ["Ctrl+Y", "Redo move"],
            ["Alt+N", "New game"],
            ["?", "Toggle this help"],
            ["Escape", "Close panel/modal"],
          ] as [key, desc]}
            <kbd class="kbd-key">{key}</kbd>
            <span class="kbd-desc">{desc}</span>
          {/each}
        </div>
      </div>
    </div>
  {/if}

  <!-- Auth -->
  {#if authModal.open}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="modal-backdrop"
      role="button"
      tabindex="0"
      onclick={closeAuthModal}
      aria-label="Close sign in"
      onkeydown={(e) => {
        if (e.key === "Escape") closeAuthModal();
      }}
    >
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="modal-sheet"
        role="dialog"
        tabindex="0"
        aria-modal="true"
        aria-labelledby="auth-title"
        use:focusTrap
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <h3 id="auth-title">
            {authModal.mode === "signup" ? "Create Account" : "Sign In"}
          </h3>
          <button
            class="icon-btn-sm"
            onclick={closeAuthModal}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>
        <div class="sf">
          <label for="auth-email">Email</label>
          <input
            id="auth-email"
            name="email"
            type="email"
            bind:value={authForm.email}
            placeholder="you@example.com"
            autocomplete="email"
            required
          />
        </div>
        <div class="sf">
          <label for="auth-password">Password</label>
          <input
            id="auth-password"
            name="password"
            type="password"
            bind:value={authForm.password}
            placeholder="••••••••"
            autocomplete={authModal.mode === "signup"
              ? "new-password"
              : "current-password"}
            required
          />
        </div>
        {#if authModal.mode === "signup"}
          <div class="sf">
            <label for="auth-display">Display Name</label>
            <input
              id="auth-display"
              name="displayName"
              type="text"
              bind:value={authForm.displayName}
              placeholder="Your name"
              autocomplete="nickname"
            />
          </div>
        {/if}
        <div class="btn-row">
          {#if authModal.mode === "signup"}
            <button class="btn-primary" onclick={handleEmailSignUp}>
              Create Account
            </button>
          {:else}
            <button class="btn-primary" onclick={handleEmailSignIn}>
              Sign In
            </button>
          {/if}
          <button class="btn-ghost" onclick={handleGoogleSignIn}>
            Google
          </button>
        </div>
        <button
          class="btn-ghost btn-xs"
          onclick={() =>
            (authModal = {
              ...authModal,
              mode: authModal.mode === "signup" ? "signin" : "signup",
            })}
        >
          {authModal.mode === "signup"
            ? "Already have an account?"
            : "Need an account?"}
        </button>
      </div>
    </div>
  {/if}

  <!-- Replay -->
  {#if replay.open && replay.match}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="modal-backdrop"
      role="button"
      tabindex="0"
      onclick={closeReplay}
      aria-label="Close replay"
      onkeydown={(e) => {
        if (e.key === "Escape") closeReplay();
      }}
    >
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="modal-sheet modal-wide"
        role="dialog"
        tabindex="0"
        aria-modal="true"
        aria-labelledby="replay-title"
        use:focusTrap
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <h3 id="replay-title">Replay - {replay.match.mode}</h3>
          <button class="icon-btn-sm" onclick={closeReplay} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        {#if replayState}
          {@const replayLast = replay.match.moves[replay.index - 1]}
          <div class="replay-board-wrap" aria-hidden="true">
            {#key replay.index}
              <div class="replay-badge">Move {replay.index}</div>
            {/key}
            <div class="ultimate-board replay-mode">
              {#each replayState.boards as board, bi}
                <div
                  class="mini-board"
                  class:mini-won={board.winner && board.winner !== "D"}
                  class:mini-drawn={board.winner === "D"}
                >
                  {#if board.winner && board.winner !== "D"}
                    <div
                      class="board-overlay"
                      class:ov-x={board.winner === "X"}
                      class:ov-o={board.winner === "O"}
                      aria-hidden="true"
                    >
                      <span class="board-overlay-sym"
                        >{board.winner === "X" ? "✕" : "○"}</span
                      >
                    </div>
                  {/if}
                  {#if board.winLine && board.winner && board.winner !== "D"}
                    <div
                      class={`win-strike ${getWinLineClass(board.winLine)} ${board.winner === "X" ? "strike-x" : "strike-o"}`}
                      aria-hidden="true"
                    ></div>
                  {/if}
                  {#each board.cells as cell, cellIndex}
                    {@const isReplayLast =
                      replayLast &&
                      replayLast.board === bi &&
                      replayLast.cell === cellIndex}
                    <div
                      class="cell replay-cell"
                      class:cell-replay-last={isReplayLast}
                    >
                      {#if cell === "X"}<span
                          class="cell-sym sym-x"
                          aria-hidden="true">✕</span
                        >{:else if cell === "O"}<span
                          class="cell-sym sym-o"
                          aria-hidden="true">○</span
                        >{/if}
                    </div>
                  {/each}
                </div>
              {/each}
            </div>
          </div>
        {/if}
        <div class="replay-controls">
          <button
            class="btn-ghost"
            onclick={() => (replay.index = 0)}
            aria-label="Go to start"
          >
            Start
          </button>
          <button
            class="btn-ghost"
            onclick={() => (replay.index = Math.max(0, replay.index - 1))}
            aria-label="Previous move"
          >
            Prev
          </button>
          <button class="btn-primary" onclick={toggleReplayPlay}>
            {#if replay.playing}Pause{:else}Play{/if}
          </button>
          <button
            class="btn-ghost"
            onclick={() =>
              (replay.index = Math.min(
                replay.match.moves.length,
                replay.index + 1,
              ))}
            aria-label="Next move"
          >
            Next
          </button>
          <button
            class="btn-ghost"
            onclick={() => (replay.index = replay.match.moves.length)}
            aria-label="Go to end"
          >
            End
          </button>
        </div>
        <div class="replay-progress">
          <div class="rp-track">
            <div
              class="rp-fill"
              style="width:{replay.match.moves.length > 0
                ? (replay.index / replay.match.moves.length) * 100
                : 0}%"
            ></div>
          </div>
          <span class="rp-label"
            >Move {replay.index} / {replay.match.moves.length}</span
          >
        </div>
      </div>
    </div>
  {/if}

  <canvas class="confetti-canvas" bind:this={confettiCanvasEl} aria-hidden="true"
  ></canvas>

  <!-- Win Modal -->
  {#if winModal.open}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="win-backdrop"
      role="button"
      tabindex="0"
      onclick={closeWinModal}
      aria-label="Close result"
      onkeydown={(e) => {
        if (e.key === "Escape") closeWinModal();
      }}
    >
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="win-modal"
        role="dialog"
        tabindex="0"
        aria-modal="true"
        aria-labelledby="win-title"
        use:focusTrap
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => e.stopPropagation()}
      >
        <div
          class="win-sym-wrap"
          class:ws-x={winModal.winner === "X"}
          class:ws-o={winModal.winner === "O"}
          class:ws-draw={winModal.winner === "D"}
        >
          {#if winModal.winner === "D"}
            <span class="win-sym">⊜</span>
          {:else}
            <span class="win-sym">{winModal.winner === "X" ? "✕" : "○"}</span>
          {/if}
        </div>
        <h2 id="win-title" class="win-title">
          {#if winModal.winner === "D"}
            It's a Draw
          {:else}
            {currentState.players?.[winModal.winner] ?? "Player"} Wins!
          {/if}
        </h2>
        <p class="win-sub" class:win-timeout={winModal.reason === "timeout"}>
          {#if winModal.reason === "timeout"}
            <Clock size={14} />
            <span>Win by timeout</span>
          {:else if winModal.winner === "D"}
            <span>Every route was contested. Analyze the final board?</span>
          {:else}
            {statusLine}
          {/if}
        </p>
        <div class="win-actions">
          {#if mode === "social" || mode === "competitive"}
            {#if !spectator}
              <button
                class="btn-primary"
                bind:this={winPrimaryBtn}
                onclick={() => {
                  requestRematch();
                  closeWinModal();
                }}
                disabled={!onlineRoom}
              >
                Rematch
              </button>
            {/if}
            <button
              class="btn-ghost"
              onclick={() => {
                analysisMode = true;
                showHeatmap = true;
                closeWinModal();
              }}
            >
              Analyze
            </button>
            <button
              class="btn-ghost"
              onclick={() => {
                openMenu();
                closeWinModal();
              }}
            >
              Back to Lobby
            </button>
          {:else}
            <button
              class="btn-primary"
              bind:this={winPrimaryBtn}
              onclick={() => {
                resetLocalGame();
                closeWinModal();
              }}
            >
              New Game
            </button>
            <button
              class="btn-ghost"
              onclick={() => {
                analysisMode = true;
                showHeatmap = true;
                closeWinModal();
              }}
            >
              Analyze
            </button>
            <button class="btn-ghost" onclick={closeWinModal}>Close</button>
          {/if}
        </div>
        {#if mode === "bot" && winModal.winner === "O" && atlasAutopsy}
          <details class="atlas-autopsy">
            <summary>Atlas Match Report</summary>
            <div class="autopsy-body">
              <div class="autopsy-row">
                <span>Decisive move</span>
                <strong>#{atlasAutopsy.fatalMoveNumber}</strong>
              </div>
              <div class="autopsy-row">
                <span>Boards claimed</span>
                <strong>{atlasAutopsy.boardsClaimed} / 9</strong>
              </div>
              <div class="autopsy-row">
                <span>Total moves</span>
                <strong>{atlasAutopsy.totalMoves}</strong>
              </div>
              <p class="autopsy-summary">
                Atlas played with precision, capitalizing on a tactical opportunity at move
                #{atlasAutopsy.fatalMoveNumber} to seal the win.
                {atlasAutopsy.boardsClaimed >= 5
                  ? "Dominant board control throughout."
                  : atlasAutopsy.boardsClaimed >= 3
                    ? "Consistent positional pressure."
                    : "A close contest until the end."}
              </p>
            </div>
          </details>
        {/if}
      </div>
    </div>
  {/if}

  {#if currentAchievement}
    <div
      class="achievement-toast"
      class:achievement-toast-visible={achievementVisible}
      role="status"
      aria-live="polite"
    >
      <div class="achievement-toast-shimmer" aria-hidden="true"></div>
      <div class="achievement-toast-icon">
        {#if ACHIEVEMENT_ICONS[currentAchievement.icon]}
          {@const Icon = ACHIEVEMENT_ICONS[currentAchievement.icon]}
          <Icon size={28} />
        {:else}
          <Trophy size={28} />
        {/if}
      </div>
      <div class="achievement-toast-body">
        <span class="achievement-toast-label">Achievement Unlocked</span>
        <strong class="achievement-toast-name">{currentAchievement.name}</strong>
        <span class="achievement-toast-desc">{currentAchievement.description}</span>
      </div>
      <button
        class="achievement-toast-share"
        aria-label="Share achievement"
        onclick={() => {
          if (navigator?.share) {
            navigator
              .share({
                title: currentAchievement.name,
                text: `I unlocked "${currentAchievement.name}" in Ultimate Tic-Tac-Toe!`,
              })
              .catch(() => {});
          } else if (navigator?.clipboard) {
            navigator.clipboard.writeText(
              `I unlocked "${currentAchievement.name}" in Ultimate Tic-Tac-Toe!`,
            );
            notify("Copied!", "success");
          }
        }}
      >
        <Share2 size={16} />
      </button>
    </div>
  {/if}

  <!-- Toast Notifications -->
  <div class="toast-zone" role="status" aria-live="polite" aria-atomic="true">
    {#each toastList as t (t.id)}
      <div
        class="toast"
        class:toast-err={t.tone === "error"}
        class:toast-ok={t.tone === "success"}
        class:toast-trophy={t.tone === "trophy"}
        class:toast-persistent={t.persistent}
        style={`--toast-duration:${t.duration ?? 3200}ms;`}
      >
        <div class="toast-icon" aria-hidden="true">
          {#if t.tone === "trophy"}
            <Trophy size={28} />
          {:else}
            <span class="toast-dot"></span>
          {/if}
        </div>
        <div class="toast-body">
          {#if t.title}
            <strong class="toast-title">{t.title}</strong>
            {#if t.subtitle}
              <span class="toast-sub">{t.subtitle}</span>
            {/if}
          {:else}
            <span>{t.message}</span>
          {/if}
          {#if t.actions && t.actions.length > 0}
            <div class="toast-actions">
              {#each t.actions as action}
                <button
                  class="toast-action"
                  onclick={() => {
                    action.action?.();
                    dismissToast(t.id);
                  }}
                >
                  {action.label}
                </button>
              {/each}
            </div>
          {/if}
        </div>
        {#if t.persistent}
          <button
            class="toast-close"
            aria-label="Dismiss"
            onclick={() => dismissToast(t.id)}
          >
            Dismiss
          </button>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  /* ═══════════════════════════════════════════════════════
     DESIGN TOKENS
     ═══════════════════════════════════════════════════════ */
  :global(:root) {
    --font-sans: "DM Sans", system-ui, sans-serif;
    --font-mono: "Space Mono", "Courier New", monospace;
    --font-scale: 1;

    --s1: 4px;
    --s2: 8px;
    --s3: 12px;
    --s4: 16px;
    --s5: 20px;
    --s6: 24px;
    --s7: 28px;
    --s8: 32px;
    --s10: 40px;
    --s12: 48px;
    --sp-1: 4px;
    --sp-2: 8px;
    --sp-3: 12px;
    --sp-4: 16px;
    --sp-5: 20px;
    --sp-6: 24px;
    --sp-8: 32px;
    --sp-10: 40px;
    --sp-12: 48px;
    --sp-16: 64px;
    --size-1: 1px;
    --size-2: 2px;
    --size-3: 3px;
    --size-4: 4px;
    --size-5: 5px;
    --size-6: 6px;
    --size-8: 8px;
    --size-10: 10px;
    --size-12: 12px;
    --size-14: 14px;
    --size-15: 15px;
    --size-16: 16px;
    --size-18: 18px;
    --size-20: 20px;
    --size-24: 24px;
    --size-28: 28px;
    --size-32: 32px;
    --size-36: 36px;
    --size-40: 40px;
    --size-44: 44px;
    --size-48: 48px;
    --size-52: 52px;
    --size-56: 56px;
    --size-60: 60px;
    --size-72: 72px;

    --text-xs: calc(0.64rem * var(--font-scale));
    --leading-xs: 1.4;
    --text-sm: calc(0.75rem * var(--font-scale));
    --leading-sm: 1.5;
    --text-base: calc(0.875rem * var(--font-scale));
    --leading-base: 1.6;
    --text-md: calc(1rem * var(--font-scale));
    --leading-md: 1.5;
    --text-lg: calc(1.25rem * var(--font-scale));
    --leading-lg: 1.3;
    --text-xl: calc(1.5rem * var(--font-scale));
    --leading-xl: 1.2;
    --text-2xl: calc(2rem * var(--font-scale));
    --leading-2xl: 1.1;
    --text-3xl: calc(2.5rem * var(--font-scale));
    --leading-3xl: 1;

    --r-xs: 4px;
    --r-sm: 8px;
    --r-md: 12px;
    --r-lg: 16px;
    --r-xl: 24px;
    --r-2xl: 32px;
    --r-pill: 9999px;

    --dur-fast: 100ms;
    --dur-base: 180ms;
    --dur-slow: 320ms;
    --dur-enter: 400ms;
    --dur-exit: 200ms;
    --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
    --ease-in: cubic-bezier(0.4, 0, 1, 1);
    --ease-inout: cubic-bezier(0.65, 0, 0.35, 1);
    --ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);
    --ease-bounce: cubic-bezier(0.175, 0.885, 0.32, 1.275);

    --elev-1: 0 1px 3px rgba(0, 0, 0, 0.18), 0 1px 2px rgba(0, 0, 0, 0.12);
    --elev-2: 0 4px 14px rgba(0, 0, 0, 0.24), 0 2px 6px rgba(0, 0, 0, 0.14);
    --elev-3: 0 12px 40px rgba(0, 0, 0, 0.32), 0 4px 12px rgba(0, 0, 0, 0.16);
    --elev-4: 0 24px 64px rgba(0, 0, 0, 0.42), 0 8px 20px rgba(0, 0, 0, 0.22);

    --topbar-h: 56px;
    --left-sidebar-w: 220px;
    --right-panel-w: 300px;
    --sidebar-w: 340px;
    --mobile-nav-h: 60px;
    --panel-tab-h: 40px;
    --btn-h: 36px;
    --btn-h-mobile: 44px;
    --hud-stack-h: 160px;
    --mobile-hud-stack-h: 140px;
    --shell-pad-x: 48px;
    --mobile-board-pad: 32px;
    --board-gap: 10px;
    --board-pad: 10px;
    --sym-min: 22px;
    --sym-max: 48px;
    --sym-win-min: 32px;
    --sym-win-max: 72px;

    --bg-0: #020509;
    --bg-1: #060c16;
    --bg-2: #0a1424;
    --bg-3: #0f1d33;
    --bg-4: #162440;
    --bg-deep: #020509;
    --bg-base: #020509;
    --bg-raised: #0a1424;
    --bg-float: #0f1d33;
    --glass: rgba(10, 20, 36, 0.84);
    --glass-hover: rgba(15, 29, 51, 0.94);
    --glass-bg: rgba(10, 20, 36, 0.84);
    --glass-bg-hover: rgba(15, 29, 51, 0.94);
    --glass-border: rgba(255, 255, 255, 0.055);
    --glass-border-hi: rgba(255, 255, 255, 0.1);
    --glass-blur: 20px;
    --border-subtle: rgba(255, 255, 255, 0.055);
    --border-default: rgba(255, 255, 255, 0.1);
    --border-strong: rgba(255, 255, 255, 0.18);
    --text-1: #eaf2ff;
    --text-2: #8aaec8;
    --text-3: #4a6a87;
    --brand: #3daeff;
    --brand-dim: rgba(61, 174, 255, 0.12);
    --brand-glow: rgba(61, 174, 255, 0.28);
    --on-brand: #020e1a;
    --cx: #f5a623;
    --cx-dim: rgba(245, 166, 35, 0.12);
    --cx-glow: rgba(245, 166, 35, 0.32);
    --co: #29b6f6;
    --co-dim: rgba(41, 182, 246, 0.12);
    --co-glow: rgba(41, 182, 246, 0.32);
    --x-hue: 34;
    --x-col: var(--cx);
    --x-dim: var(--cx-dim);
    --x-glow: var(--cx-glow);
    --o-hue: 204;
    --o-col: var(--co);
    --o-dim: var(--co-dim);
    --o-glow: var(--co-glow);
    --success: #34d87a;
    --warning: #f5a623;
    --danger: #ff4d5e;
    --win-col: #34d87a;
    --win-glow: rgba(52, 216, 122, 0.3);
    --err-col: #ff4d5e;
    --board-bg: #07101f;
    --cell-bg: #0c1829;
    --board-border: rgba(255, 255, 255, 0.06);
    --cell-border: rgba(255, 255, 255, 0.08);
    --cell-hover-bg: rgba(61, 174, 255, 0.09);
    --glow-x: 0 0 0 1.5px var(--cx), 0 0 28px var(--cx-glow);
    --glow-o: 0 0 0 1.5px var(--co), 0 0 28px var(--co-glow);
    --glow-brand: 0 0 0 1.5px var(--brand), 0 0 24px var(--brand-glow);

    color-scheme: dark;
  }

  :global(body),
  :global(body[data-theme="dark"]) {
    color-scheme: dark;
  }

  :global(body[data-theme="light"]) {
    --bg-0: #dce4f0;
    --bg-1: #e8eef8;
    --bg-2: #f2f6fc;
    --bg-3: #ffffff;
    --bg-4: #ffffff;
    --bg-deep: #dce4f0;
    --bg-base: #dce4f0;
    --bg-raised: #f2f6fc;
    --bg-float: #ffffff;
    --glass: rgba(242, 246, 252, 0.88);
    --glass-hover: rgba(255, 255, 255, 0.96);
    --glass-bg: rgba(242, 246, 252, 0.88);
    --glass-bg-hover: rgba(255, 255, 255, 0.96);
    --glass-border: rgba(0, 0, 0, 0.06);
    --glass-border-hi: rgba(0, 0, 0, 0.11);
    --glass-blur: 18px;
    --border-subtle: rgba(0, 0, 0, 0.06);
    --border-default: rgba(0, 0, 0, 0.11);
    --border-strong: rgba(0, 0, 0, 0.2);
    --text-1: #0c1a2e;
    --text-2: #385070;
    --text-3: #7a96b0;
    --brand: #0070cc;
    --brand-dim: rgba(0, 112, 204, 0.1);
    --brand-glow: rgba(0, 112, 204, 0.22);
    --on-brand: #ffffff;
    --cx: #d4820a;
    --cx-dim: rgba(212, 130, 10, 0.1);
    --cx-glow: rgba(212, 130, 10, 0.25);
    --co: #0288c7;
    --co-dim: rgba(2, 136, 199, 0.1);
    --co-glow: rgba(2, 136, 199, 0.25);
    --x-col: var(--cx);
    --x-dim: var(--cx-dim);
    --x-glow: var(--cx-glow);
    --o-col: var(--co);
    --o-dim: var(--co-dim);
    --o-glow: var(--co-glow);
    --success: #16a34a;
    --warning: #d97706;
    --danger: #dc2626;
    --win-col: #16a34a;
    --win-glow: rgba(22, 163, 74, 0.22);
    --err-col: #dc2626;
    --board-bg: #dde5f2;
    --cell-bg: #f0f4fb;
    --board-border: rgba(0, 0, 0, 0.06);
    --cell-border: rgba(0, 0, 0, 0.05);
    --cell-hover-bg: rgba(0, 112, 204, 0.07);
    color-scheme: light;
  }

  :global(body[data-hc="true"]) {
    --cx: #ff6600;
    --co: #00ddff;
    --brand: #ffff00;
    --x-col: var(--cx);
    --x-dim: rgba(255, 102, 0, 0.18);
    --x-glow: rgba(255, 102, 0, 0.45);
    --o-col: var(--co);
    --o-dim: rgba(0, 221, 255, 0.18);
    --o-glow: rgba(0, 221, 255, 0.45);
    --text-1: #ffffff;
    --text-2: #e0e0e0;
    --bg-0: #000000;
    --bg-1: #000000;
    --bg-2: #0a0a0a;
    --bg-3: #111111;
    --bg-4: #111111;
    --bg-deep: #000000;
    --bg-base: #000000;
    --bg-raised: #0a0a0a;
    --bg-float: #111111;
    --glass: rgba(0, 0, 0, 0.95);
    --glass-hover: rgba(17, 17, 17, 0.98);
    --glass-bg: rgba(0, 0, 0, 0.95);
    --glass-bg-hover: rgba(17, 17, 17, 0.98);
    --glass-border: rgba(255, 255, 255, 0.5);
    --glass-border-hi: rgba(255, 255, 255, 0.8);
    --border-default: rgba(255, 255, 255, 0.5);
    --border-strong: rgba(255, 255, 255, 0.8);
    --board-bg: #000000;
    --cell-bg: #0d0d0d;
    --board-border: rgba(255, 255, 255, 0.35);
    --cell-border: rgba(255, 255, 255, 0.28);
    color-scheme: dark;
  }

  /* ═══════════════════════════════════════════════════════
     GLOBAL RESET & BASE
     ═══════════════════════════════════════════════════════ */
  :global(*) {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  :global(html) {
    height: 100%;
    overflow: hidden;
    scroll-behavior: smooth;
  }
  :global(body) {
    font-family: var(--font-sans);
    font-size: 14px;
    background: var(--bg-base);
    color: var(--text-1);
    height: 100%;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
  }
  :global(button) {
    transition: all 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  :global(button:active) {
    transform: scale(0.96);
    transition-duration: 80ms;
  }
  :global(input),
  :global(select),
  :global(textarea) {
    transition: all 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  :global(input:hover),
  :global(select:hover),
  :global(textarea:hover) {
    transform: translateY(-1px);
  }
  :global(input:focus),
  :global(select:focus),
  :global(textarea:focus) {
    outline: none;
    box-shadow:
      0 0 0 2px var(--brand-dim),
      0 0 0 3px var(--brand);
  }
  :global(::selection) {
    background: var(--brand);
    color: var(--on-brand);
  }
  :global(::-webkit-scrollbar) {
    width: 3px;
  }
  :global(::-webkit-scrollbar-track) {
    background: transparent;
  }
  :global(::-webkit-scrollbar-thumb) {
    background: var(--glass-border-hi);
    border-radius: 3px;
  }
  .spin {
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  /* Skip link */
  .skip-link {
    position: absolute;
    top: var(--s3);
    left: var(--s3);
    padding: var(--s2) var(--s4);
    border-radius: var(--r-pill);
    background: var(--brand);
    color: var(--on-brand);
    font-weight: 700;
    font-size: 0.8rem;
    text-decoration: none;
    transform: translateY(-200%);
    transition: transform var(--dur-base) var(--ease-out);
    z-index: 9999;
  }
  .skip-link:focus {
    transform: translateY(0);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  /* ═══════════════════════════════════════════════════════
     APP SHELL
     ═══════════════════════════════════════════════════════ */
  .app {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100vh;
    overflow: hidden;
    background: var(--bg-base);
  }

  /* Cursor light - follows mouse */
  .cursor-light {
    position: fixed;
    left: 0;
    top: 0;
    width: 600px;
    height: 600px;
    border-radius: 50%;
    background: radial-gradient(
      circle at center,
      var(--brand-glow) 0%,
      transparent 70%
    );
    transform: translate(calc(var(--cx) - 300px), calc(var(--cy) - 300px));
    pointer-events: none;
    z-index: 0;
    opacity: 0.35;
    transition: transform 0.08s linear;
    will-change: transform;
  }
  :global(body[data-theme="light"]) .cursor-light {
    opacity: 0.18;
  }

  /* Ambient background */
  .ambient {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 0;
    overflow: hidden;
  }
  .orb {
    position: absolute;
    border-radius: 50%;
    filter: blur(90px);
    animation: orb-drift 24s ease-in-out infinite alternate;
    will-change: transform;
  }
  .orb-a {
    width: 580px;
    height: 580px;
    background: radial-gradient(
      circle,
      hsla(204, 92%, 55%, 0.22),
      transparent 68%
    );
    top: -200px;
    left: -120px;
    animation-duration: 26s;
  }
  .orb-b {
    width: 440px;
    height: 440px;
    background: radial-gradient(
      circle,
      hsla(34, 96%, 55%, 0.16),
      transparent 68%
    );
    bottom: -140px;
    right: -100px;
    animation-duration: 32s;
    animation-delay: -10s;
  }
  .orb-c {
    width: 340px;
    height: 340px;
    background: radial-gradient(
      circle,
      hsla(150, 70%, 50%, 0.1),
      transparent 68%
    );
    top: 45%;
    right: 22%;
    animation-duration: 20s;
    animation-delay: -16s;
  }
  :global(body[data-theme="light"]) .orb {
    opacity: 0.6;
    filter: blur(110px);
  }
  @keyframes orb-drift {
    0% {
      transform: translate(0, 0) scale(1);
    }
    50% {
      transform: translate(22px, 14px) scale(1.05);
    }
    100% {
      transform: translate(-12px, 26px) scale(0.97);
    }
  }
  .noise {
    position: absolute;
    inset: 0;
    background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.04'/%3E%3C/svg%3E");
    background-size: 200px 200px;
    opacity: 0.4;
    mix-blend-mode: overlay;
  }
  .grid-lines {
    position: absolute;
    inset: 0;
    background-image: linear-gradient(
        rgba(255, 255, 255, 0.025) 1px,
        transparent 1px
      ),
      linear-gradient(90deg, rgba(255, 255, 255, 0.025) 1px, transparent 1px);
    background-size: 52px 52px;
  }
  :global(body[data-theme="light"]) .grid-lines {
    background-image: linear-gradient(rgba(0, 0, 0, 0.025) 1px, transparent 1px),
      linear-gradient(90deg, rgba(0, 0, 0, 0.025) 1px, transparent 1px);
  }

  /* ═══════════════════════════════════════════════════════
     TOP BAR
     ═══════════════════════════════════════════════════════ */
  .topbar {
    position: relative;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s4);
    height: var(--topbar-h);
    padding: 0 var(--s5);
    background: var(--glass-bg);
    border-bottom: 1px solid var(--glass-border);
    backdrop-filter: blur(var(--glass-blur));
    -webkit-backdrop-filter: blur(var(--glass-blur));
    flex-shrink: 0;
  }

  .topbar-brand {
    display: flex;
    align-items: center;
    gap: var(--s3);
  }
  .brand-icon {
    display: flex;
    align-items: center;
    gap: 2px;
    background: var(--brand-dim);
    border: 1px solid var(--brand-glow);
    border-radius: var(--r-sm);
    padding: 5px 8px;
    font-family: var(--font-mono);
    font-size: 0.78rem;
    font-weight: 700;
    box-shadow: 0 0 16px var(--brand-glow);
  }
  .bi-x {
    color: var(--x-col);
  }
  .bi-o {
    color: var(--o-col);
    margin-left: 3px;
  }
  .brand-wordmark h1 {
    font-family: var(--font-mono);
    font-size: 0.92rem;
    font-weight: 700;
    color: var(--text-1);
    letter-spacing: -0.02em;
    white-space: nowrap;
  }
  .brand-wordmark h1 em {
    font-style: normal;
    color: var(--brand);
  }

  .topbar-status {
    flex: 1;
    display: flex;
    justify-content: center;
  }
  .status-capsule {
    display: inline-flex;
    align-items: center;
    gap: var(--s2);
    padding: 5px 14px;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-pill);
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--text-1);
    transition: all var(--dur-slow) var(--ease-out);
    box-shadow: var(--elev-1);
  }
  .status-capsule.is-winner {
    background: rgba(80, 224, 122, 0.1);
    border-color: var(--win-col);
    color: var(--win-col);
    box-shadow:
      0 0 0 1px var(--win-col),
      0 0 24px var(--win-glow);
    animation: capsule-pulse 1.2s ease-in-out infinite alternate;
  }
  .status-capsule.is-draw {
    border-color: var(--text-3);
    color: var(--text-2);
  }
  @keyframes capsule-pulse {
    from {
      box-shadow:
        0 0 0 1px var(--win-col),
        0 0 16px var(--win-glow);
    }
    to {
      box-shadow:
        0 0 0 1px var(--win-col),
        0 0 36px var(--win-glow);
    }
  }
  .player-pip {
    font-family: var(--font-mono);
    font-weight: 700;
  }
  .pip-x {
    color: var(--x-col);
  }
  .pip-o {
    color: var(--o-col);
  }

  .topbar-controls {
    display: flex;
    align-items: center;
    gap: var(--s2);
  }
  .topbar-btn {
    min-width: 34px;
    height: 34px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 0 10px;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-md);
    color: var(--text-2);
    cursor: pointer;
    font-size: 0.85rem;
    transition: all var(--dur-base) var(--ease-out);
    will-change: transform;
  }
  .topbar-btn:hover {
    background: var(--glass-bg-hover);
    border-color: var(--glass-border-hi);
    color: var(--text-1);
    transform: translateY(-1px) scale(1.04);
    box-shadow: var(--elev-2);
  }
  .topbar-btn:active {
    transform: translateY(0) scale(0.97);
    transition-duration: var(--dur-fast);
  }
  .topbar-btn-active {
    background: var(--brand-dim);
    border-color: var(--brand);
    color: var(--brand);
    box-shadow: 0 0 12px var(--brand-glow);
  }
  .topbar-label {
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: inherit;
  }
  .spectator-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: var(--r-pill);
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid var(--glass-border-hi);
    font-size: 0.65rem;
    font-weight: 700;
    color: var(--text-1);
  }
  .eye-pulse {
    animation: eye-pulse 2s ease-in-out infinite;
  }
  @keyframes eye-pulse {
    0%,
    100% {
      transform: scaleY(1);
    }
    50% {
      transform: scaleY(0.7);
    }
  }

  /* ═══════════════════════════════════════════════════════
     MENU OVERLAY
     ═══════════════════════════════════════════════════════ */
  .menu-overlay {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--s6);
    background: rgba(4, 8, 16, 0.7);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    animation: fade-in var(--dur-enter) var(--ease-out);
  }
  :global(body[data-theme="light"]) .menu-overlay {
    background: rgba(200, 214, 230, 0.65);
  }

  .menu-shell {
    width: min(900px, 100%);
    max-height: 90vh;
    overflow-y: auto;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border-hi);
    border-radius: var(--r-2xl);
    padding: var(--s7);
    box-shadow: var(--elev-4);
    display: flex;
    flex-direction: column;
    gap: var(--s6);
    backdrop-filter: blur(24px);
    animation: slide-up var(--dur-enter) var(--ease-spring);
  }
  .menu-hero,
  .mode-grid,
  .menu-actions,
  .menu-lobby {
    animation: slide-up var(--dur-enter) var(--ease-spring) both;
  }
  .menu-hero {
    animation-delay: 0ms;
  }
  .mode-grid {
    animation-delay: 60ms;
  }
  .menu-actions {
    animation-delay: 120ms;
  }
  .menu-lobby {
    animation-delay: 180ms;
  }
  .menu-resume {
    width: 100%;
    justify-content: center;
    gap: var(--s3);
    font-size: 1rem;
    height: 52px;
    padding: 0 var(--s5);
    animation: resume-glow 2s ease-in-out infinite;
  }
  @keyframes resume-glow {
    0% {
      box-shadow: 0 0 12px var(--brand-glow);
    }
    50% {
      box-shadow: 0 0 32px var(--brand-glow);
    }
    100% {
      box-shadow: 0 0 12px var(--brand-glow);
    }
  }

  .install-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s3);
    padding: var(--s3);
    border-radius: var(--r-lg);
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    animation: install-in 0.4s var(--ease-out) both;
  }
  .install-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 0.78rem;
  }
  @keyframes install-in {
    from {
      opacity: 0;
      transform: translateY(20px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .menu-hero {
    display: flex;
    align-items: center;
    gap: var(--s6);
  }
  .menu-logo {
    display: flex;
    align-items: center;
    gap: var(--s2);
    font-family: var(--font-mono);
    font-size: 2.2rem;
    font-weight: 700;
    flex-shrink: 0;
  }
  .logo-x {
    color: var(--x-col);
    text-shadow: 0 0 24px var(--x-glow);
  }
  .logo-o {
    color: var(--o-col);
    text-shadow: 0 0 24px var(--o-glow);
  }
  .logo-divider {
    width: 2px;
    height: 40px;
    background: var(--glass-border-hi);
    border-radius: 2px;
  }
  .menu-titles {
    flex: 1;
  }
  .menu-eyebrow {
    font-family: var(--font-mono);
    font-size: 0.65rem;
    letter-spacing: 0.25em;
    text-transform: uppercase;
    color: var(--text-3);
  }
  .menu-heading {
    font-family: var(--font-mono);
    font-size: clamp(1.8rem, 4vw, 3rem);
    font-weight: 700;
    color: var(--text-1);
    line-height: 1.1;
    margin: var(--s1) 0 var(--s2);
  }
  .menu-heading em {
    font-style: normal;
    color: var(--brand);
  }
  .menu-sub {
    color: var(--text-2);
    font-size: 0.9rem;
  }

  /* Mode grid */
  .mode-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--s3);
  }
  .mode-card {
    display: flex;
    align-items: center;
    gap: var(--s3);
    padding: var(--s4) var(--s4);
    background: var(--bg-raised);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-lg);
    cursor: pointer;
    text-align: left;
    transition: all var(--dur-base) var(--ease-out);
    position: relative;
    overflow: hidden;
    will-change: transform;
  }
  .mode-card-head {
    display: flex;
    align-items: center;
    gap: var(--s3);
    width: 100%;
  }
  .mode-card::before {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(135deg, var(--brand-dim), transparent);
    opacity: 0;
    transition: opacity var(--dur-base) var(--ease-out);
  }
  .mode-card:hover {
    transform: translateY(-4px);
    border-color: var(--glass-border-hi);
    box-shadow: var(--elev-3);
  }
  .mode-card:hover::before {
    opacity: 1;
  }
  .mode-card:hover .mode-card-icon {
    transform: scale(1.12);
    filter: brightness(1.15);
  }
  .mode-card:active {
    transform: translateY(-1px) scale(0.99);
  }
  .mode-card-ranked {
    border-color: hsla(40, 100%, 50%, 0.15);
  }
  .mode-card-ranked::before {
    background: linear-gradient(135deg, hsla(40, 100%, 50%, 0.08), transparent);
  }
  .mode-active {
    border-color: var(--brand) !important;
    box-shadow:
      0 0 0 1px var(--brand),
      0 0 20px var(--brand-glow) !important;
    flex-direction: column;
    align-items: stretch;
    gap: var(--s3);
  }
  .mode-active::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(
      105deg,
      transparent 20%,
      rgba(255, 255, 255, 0.06) 50%,
      transparent 80%
    );
    background-size: 200% 200%;
    animation: shimmer 3s linear infinite;
    pointer-events: none;
  }
  @keyframes shimmer {
    0% {
      background-position: -200% 0%;
    }
    100% {
      background-position: 200% 0%;
    }
  }
  .mode-card-icon {
    width: 40px;
    height: 40px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--mode-accent) 18%, transparent);
    border: 1px solid color-mix(in srgb, var(--mode-accent) 45%, transparent);
    border-radius: var(--r-sm);
    color: var(--mode-accent);
    font-size: 1rem;
    position: relative;
    z-index: 1;
    transition:
      transform var(--dur-base) var(--ease-out),
      filter var(--dur-base) var(--ease-out);
    box-shadow: 0 0 16px var(--mode-glow);
  }
  .mode-card-body {
    flex: 1;
    min-width: 0;
    position: relative;
    z-index: 1;
  }
  .mode-card-body strong {
    display: block;
    font-size: 0.88rem;
    font-weight: 700;
    color: var(--text-1);
  }
  .mode-card-body span {
    font-size: 0.74rem;
    color: var(--text-2);
  }
  .mode-card-cta {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--s1);
    width: 100%;
    margin-top: auto;
    padding-top: var(--s2);
  }
  .mode-warning {
    font-size: 0.65rem;
    color: var(--warning);
    max-width: 100%;
    text-align: left;
  }
  .mode-card-arrow {
    color: var(--text-3);
    font-size: 0.75rem;
    transition: transform var(--dur-base) var(--ease-out);
  }
  /* .mode-card:hover .mode-card-arrow {
    transform: translateX(3px);
    color: var(--brand);
  } */

  /* Menu action buttons */
  .menu-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s2);
  }
  .menu-action-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--s2);
    padding: var(--s2) var(--s4);
    background: var(--bg-raised);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-pill);
    font-family: var(--font-sans);
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--text-2);
    cursor: pointer;
    transition: all var(--dur-base) var(--ease-out);
    will-change: transform;
  }
  .menu-action-btn:hover {
    background: var(--glass-bg-hover);
    color: var(--text-1);
    border-color: var(--glass-border-hi);
    transform: translateY(-1px);
  }
  .menu-action-btn:active {
    transform: translateY(0) scale(0.98);
  }
  .menu-action-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
    transform: none;
  }
  .menu-action-primary {
    background: var(--brand-dim);
    border-color: var(--brand);
    color: var(--brand);
  }
  .menu-action-primary:hover {
    background: var(--brand);
    color: var(--on-brand);
    box-shadow: 0 0 20px var(--brand-glow);
  }
  .menu-action-primary.has-game {
    animation: action-pulse 2s ease-in-out infinite alternate;
  }
  @keyframes action-pulse {
    from {
      box-shadow: 0 0 8px var(--brand-glow);
    }
    to {
      box-shadow: 0 0 24px var(--brand-glow);
    }
  }

  /* Glass card sub-panel */
  .glass-card {
    background: var(--bg-raised);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-xl);
    padding: var(--s5);
    display: flex;
    flex-direction: column;
    gap: var(--s4);
  }
  .lobby-header h3 {
    font-size: 0.95rem;
    font-weight: 700;
    color: var(--text-1);
  }
  .lobby-tagline {
    font-size: 0.78rem;
    color: var(--text-3);
  }
  .active-room {
    display: flex;
    flex-direction: column;
    gap: var(--s3);
  }
  .room-code-display {
    display: flex;
    align-items: center;
    gap: var(--s3);
    background: var(--bg-float);
    border: 1px solid var(--glass-border-hi);
    border-radius: var(--r-md);
    padding: var(--s3) var(--s4);
  }
  .room-code-label {
    font-size: 0.65rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: var(--text-3);
  }
  .room-code-value {
    font-family: var(--font-mono);
    font-size: 1.2rem;
    font-weight: 700;
    color: var(--brand);
    letter-spacing: 0.12em;
    flex: 1;
  }
  .room-meta {
    display: flex;
    gap: var(--s4);
    font-size: 0.78rem;
    color: var(--text-2);
  }
  /* .room-meta i {
    color: var(--text-3);
    margin-right: 4px;
  } */
  .lobby-controls {
    display: flex;
    flex-direction: column;
    gap: var(--s3);
  }
  .lobby-join {
    display: flex;
    gap: var(--s2);
    align-items: center;
  }
  .lobby-join input {
    flex: 1;
  }

  /* Menu panel card (settings, profile) */
  .menu-panel-card {
    background: var(--bg-raised);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-xl);
    padding: var(--s5);
    display: flex;
    flex-direction: column;
    gap: var(--s4);
  }
  .panel-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .panel-card-header h3 {
    font-size: 0.95rem;
    font-weight: 700;
    color: var(--text-1);
  }
  .settings-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: var(--s3);
  }
  .setting-field {
    display: flex;
    flex-direction: column;
    gap: var(--s1);
  }
  .setting-field p {
    font-size: 0.7rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-3);
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .toggle-row {
    display: flex;
    gap: var(--s2);
    flex-wrap: wrap;
  }
  .toggle-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--s2);
    padding: var(--s2) var(--s3);
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-md);
    font-family: var(--font-sans);
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text-2);
    cursor: pointer;
    transition: all var(--dur-base) var(--ease-out);
  }
  .toggle-btn:hover {
    background: var(--glass-bg-hover);
    color: var(--text-1);
    border-color: var(--glass-border-hi);
  }

  /* Profile */
  .profile-hero {
    display: flex;
    align-items: center;
    gap: var(--s4);
  }
  .profile-rank-badge {
    width: 44px;
    height: 44px;
    border-radius: var(--r-md);
    background: var(--bg-float);
    border: 1px solid var(--glass-border-hi);
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 16px rgba(0, 0, 0, 0.2);
  }
  /* .profile-rank-badge i {
    color: var(--rc, var(--brand));
    font-size: 1.1rem;
  } */
  .profile-name-block {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .profile-name-block strong {
    font-size: 0.95rem;
    color: var(--text-1);
  }
  .profile-rank-label {
    font-size: 0.75rem;
    color: var(--text-3);
  }
  .profile-stats-row {
    display: flex;
    gap: var(--s4);
  }
  .pstat {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
  }
  .pstat-num {
    font-family: var(--font-mono);
    font-size: 1.4rem;
    font-weight: 700;
    line-height: 1;
  }
  .pstat-label {
    font-size: 0.65rem;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--text-3);
  }
  .pstat-win .pstat-num {
    color: var(--win-col);
  }
  .pstat-loss .pstat-num {
    color: var(--err-col);
  }
  .pstat-draw .pstat-num {
    color: var(--text-2);
  }

  .mini-leaderboard {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
  }
  .mini-lb-title {
    font-size: 0.75rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--text-3);
    padding-bottom: var(--s2);
    border-bottom: 1px solid var(--glass-border);
  }
  .mini-lb-row {
    display: flex;
    align-items: center;
    gap: var(--s3);
    font-size: 0.8rem;
    padding: var(--s1) 0;
  }
  .mini-lb-row.lb-self {
    color: var(--brand);
  }
  .lb-pos {
    font-family: var(--font-mono);
    font-size: 0.72rem;
    color: var(--text-3);
    min-width: 20px;
  }
  .lb-name {
    flex: 1;
    color: var(--text-1);
  }
  .lb-elo {
    font-family: var(--font-mono);
    font-weight: 700;
    color: var(--text-2);
  }

  /* ═══════════════════════════════════════════════════════
     LAYOUT
     ═══════════════════════════════════════════════════════ */
  .layout {
    position: relative;
    z-index: 1;
    flex: 1;
    display: block;
    overflow: hidden;
    min-height: 0;
    transition: padding-right var(--dur-slow) var(--ease-out);
  }
  .layout.has-sidebar {
    padding-right: var(--sidebar-w);
  }

  .scrim {
    position: absolute;
    inset: 0;
    background: rgba(4, 8, 16, 0.55);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--dur-slow) var(--ease-out);
    z-index: 2;
  }
  .scrim-show {
    opacity: 1;
    pointer-events: auto;
  }
  @media (min-width: 1100px) {
    .scrim {
      display: none;
    }
  }

  /* ═══════════════════════════════════════════════════════
     BOARD ZONE
     ═══════════════════════════════════════════════════════ */
  .board-stage {
    --timer-left-w: clamp(210px, 22vw, 260px);
    width: 100%;
    display: grid;
    grid-template-columns: 1fr;
    justify-items: center;
    gap: var(--s4);
  }
  .board-stage.has-side {
    grid-template-columns: var(--timer-left-w) minmax(0, 1fr);
    align-items: start;
    justify-content: center;
  }
  .side-timers {
    width: var(--timer-left-w);
    display: flex;
    flex-direction: column;
    gap: var(--s3);
  }
  .side-timers .turn-timer-bar,
  .side-timers .chess-banks {
    width: 100%;
  }
  .board-stack {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--s3);
    width: 100%;
    position: relative;
  }
  .board-wrap {
    position: relative;
    width: max-content;
    max-width: 100%;
    display: flex;
    justify-content: center;
  }

  /* HUD bar */
  .hud-bar {
    display: flex;
    align-items: stretch;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-xl);
    overflow: hidden;
    width: min(var(--board-max, 700px), 100%);
    box-shadow: var(--elev-1);
    flex-shrink: 0;
    backdrop-filter: blur(var(--glass-blur));
  }
  .hud-segment {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--s3) var(--s4);
    flex: 1;
  }
  .hud-divider {
    width: 1px;
    background: var(--glass-border);
    flex-shrink: 0;
  }
  .hud-label {
    font-size: 0.58rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: var(--text-3);
  }
  .hud-value {
    font-size: 0.82rem;
    font-weight: 700;
    color: var(--text-1);
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .hud-player .player-sym {
    font-family: var(--font-mono);
    font-size: 1rem;
  }
  .hud-room {
    gap: var(--s2);
  }
  .conn-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--text-3);
    flex-shrink: 0;
    transition: background var(--dur-slow) ease;
  }
  .conn-on {
    background: var(--win-col);
    box-shadow: 0 0 8px var(--win-glow);
    animation: dot-blink 2s ease-in-out infinite;
  }
  .conn-mid {
    background: var(--x-col);
    animation: dot-blink 0.6s ease-in-out infinite;
  }
  @keyframes dot-blink {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.3;
    }
  }
  .ml-auto {
    margin-left: auto;
  }

  /* Turn banner */
  .turn-banner {
    width: min(var(--board-max, 700px), 100%);
    padding: var(--s3) var(--s4);
    border-radius: var(--r-pill);
    text-align: center;
    font-size: 0.85rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.18em;
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    color: var(--text-1);
    box-shadow: var(--elev-1);
  }
  .turn-banner.turn-active {
    box-shadow:
      0 0 20px var(--brand-glow),
      inset 0 0 18px var(--brand-dim);
    animation: turn-glow 1.4s ease-in-out infinite alternate;
  }
  .board-zone[data-player="X"] .turn-banner {
    color: var(--x-col);
    --turn-glow: var(--x-col);
    text-shadow: 0 0 8px var(--x-glow);
  }
  .board-zone[data-player="O"] .turn-banner {
    color: var(--o-col);
    --turn-glow: var(--o-col);
    text-shadow: 0 0 8px var(--o-glow);
  }
  @keyframes turn-glow {
    from {
      text-shadow: 0 0 8px var(--turn-glow);
    }
    to {
      text-shadow: 0 0 22px var(--turn-glow);
    }
  }

  .shared-banner {
    width: min(var(--board-max, 700px), 100%);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s2);
    padding: var(--s2) var(--s3);
    border-radius: var(--r-md);
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    font-size: 0.72rem;
    color: var(--text-2);
  }
  .heatmap-legend {
    width: min(var(--board-max, 700px), 100%);
    display: flex;
    align-items: center;
    gap: var(--s2);
    font-size: 0.68rem;
    color: var(--text-3);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .heatmap-bar {
    flex: 1;
    height: 6px;
    border-radius: var(--r-pill);
    background: linear-gradient(
      90deg,
      rgba(255, 92, 114, 0.1),
      rgba(255, 92, 114, 0.55)
    );
    border: 1px solid var(--glass-border);
  }
  .puzzle-confetti-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .puzzle-confetti {
    position: absolute;
    width: var(--size);
    height: var(--size);
    background: var(--brand);
    border-radius: 2px;
    transform: translate(-50%, -50%) rotate(var(--deg)) translateY(0);
    animation: puzzle-burst 1.2s var(--ease-out) forwards;
  }
  .puzzle-confetti:nth-child(3n) {
    background: var(--x-col);
  }
  .puzzle-confetti:nth-child(3n + 1) {
    background: var(--o-col);
  }
  @keyframes puzzle-burst {
    0% {
      opacity: 1;
      transform: translate(-50%, -50%) rotate(var(--deg)) translateY(0);
    }
    100% {
      opacity: 0;
      transform: translate(-50%, -50%) rotate(var(--deg)) translateY(-90px);
    }
  }

  /* Timer bar */
  .turn-timer-bar {
    width: min(var(--board-max, 700px), 100%);
    position: relative;
    padding: var(--s2);
    border-radius: var(--r-pill);
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    box-shadow: var(--elev-1);
    overflow: hidden;
  }
  .turn-timer-bar.timer-left {
    padding: var(--s3);
  }
  .turn-timer-track {
    height: 10px;
    border-radius: var(--r-pill);
    background: var(--glass-border);
    overflow: hidden;
  }
  .turn-timer-fill {
    position: relative;
    height: 100%;
    transition: width 0.28s linear;
    box-shadow: 0 0 12px var(--brand-glow);
    overflow: hidden;
  }
  .turn-timer-fill::after {
    content: "";
    position: absolute;
    top: -50%;
    width: 20px;
    height: 200%;
    background: rgba(255, 255, 255, 0.35);
    filter: blur(2px);
    animation: glint 2s linear infinite;
    left: -5%;
  }
  .turn-timer-label {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-mono);
    font-size: 0.95rem;
    font-weight: 700;
    color: var(--text-1);
    pointer-events: none;
  }
  .turn-timer-caption {
    position: absolute;
    left: var(--s3);
    top: 50%;
    transform: translateY(-50%);
    font-size: 0.6rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: var(--text-3);
    pointer-events: none;
  }
  .turn-timer-bar.timer-left .turn-timer-caption {
    left: var(--s4);
  }
  .timer-urgent .turn-timer-fill {
    background: linear-gradient(90deg, var(--danger), var(--x-col));
    box-shadow: 0 0 14px rgba(255, 92, 114, 0.4);
  }
  .timer-urgent {
    animation: timer-pulse 0.9s ease-in-out infinite;
  }
  @keyframes timer-pulse {
    0%,
    100% {
      box-shadow: var(--elev-1);
    }
    50% {
      box-shadow: 0 0 18px rgba(255, 92, 114, 0.45);
    }
  }
  .corner-timer {
    position: absolute;
    left: var(--s3);
    bottom: var(--s3);
    width: 62px;
    height: 62px;
    border-radius: 50%;
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    box-shadow: var(--elev-2);
    display: grid;
    place-items: center;
    font-family: var(--font-mono);
    font-weight: 700;
    color: var(--text-1);
    pointer-events: none;
  }
  .corner-ring {
    position: absolute;
    inset: 6px;
    border-radius: 50%;
    background: conic-gradient(
      var(--ring) var(--pct),
      rgba(255, 255, 255, 0.12) 0
    );
    -webkit-mask: radial-gradient(circle, transparent 62%, #000 63%);
    mask: radial-gradient(circle, transparent 62%, #000 63%);
  }
  .corner-time {
    font-size: 0.74rem;
    letter-spacing: 0.02em;
  }
  @keyframes glint {
    0% {
      left: -5%;
    }
    100% {
      left: 105%;
    }
  }

  /* Chess clock banks */
  .chess-banks {
    width: min(var(--board-max, 700px), 100%);
    display: flex;
    flex-direction: column;
    gap: var(--s2);
  }
  .bank {
    position: relative;
    padding: var(--s3);
    border-radius: var(--r-lg);
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    font-family: var(--font-mono);
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--text-1);
  }
  .bank-head {
    display: flex;
    align-items: center;
    gap: var(--s2);
  }
  .bank-sym {
    font-family: var(--font-mono);
    font-size: 0.9rem;
  }
  .bank-name {
    flex: 1;
    font-weight: 600;
    color: var(--text-2);
  }
  .bank-time {
    font-family: var(--font-mono);
    font-size: 0.98rem;
    font-weight: 700;
  }
  .bank-inc {
    border: 1px solid var(--glass-border);
    background: rgba(255, 255, 255, 0.06);
    color: var(--text-1);
    border-radius: var(--r-pill);
    padding: 2px 8px;
    font-size: 0.6rem;
    cursor: pointer;
    transition: all var(--dur-base) var(--ease-out);
  }
  .bank-inc:hover {
    background: var(--glass-bg-hover);
    border-color: var(--glass-border-hi);
  }
  .bank-track {
    height: 8px;
    border-radius: var(--r-pill);
    background: var(--glass-border);
    overflow: hidden;
  }
  .bank-fill {
    height: 100%;
    transition:
      width 0.28s linear,
      background 0.3s ease;
  }
  .bank-x .bank-fill {
    background: linear-gradient(
      90deg,
      var(--x-col),
      color-mix(in srgb, var(--x-col) 60%, white)
    );
  }
  .bank-o .bank-fill {
    background: linear-gradient(
      90deg,
      var(--o-col),
      color-mix(in srgb, var(--o-col) 60%, white)
    );
  }
  .bank-active {
    animation: bank-active-pulse 1.2s ease-in-out infinite;
  }
  .bank-active.bank-x {
    border-left: 4px solid var(--x-col);
    box-shadow: 0 0 18px var(--x-glow);
    --bank-glow: var(--x-glow);
  }
  .bank-active.bank-o {
    border-left: 4px solid var(--o-col);
    box-shadow: 0 0 18px var(--o-glow);
    --bank-glow: var(--o-glow);
  }
  .bank-low {
    border-color: var(--err-col);
    animation:
      bank-danger-pulse 0.7s ease-in-out infinite alternate,
      bank-shake 5s ease-in-out infinite;
  }
  .bank-low .bank-fill {
    background: linear-gradient(90deg, var(--err-col), hsl(0, 90%, 45%));
  }
  .bank-flash {
    animation: bank-flash 0.4s ease;
  }
  @keyframes bank-flash {
    0% {
      box-shadow: 0 0 0 rgba(80, 224, 122, 0);
    }
    50% {
      box-shadow:
        0 0 0 2px var(--win-col),
        0 0 18px var(--win-glow);
    }
    100% {
      box-shadow: none;
    }
  }
  @keyframes bank-active-pulse {
    0%,
    100% {
      box-shadow: 0 0 12px var(--bank-glow);
    }
    50% {
      box-shadow: 0 0 26px var(--bank-glow);
    }
  }
  @keyframes bank-danger-pulse {
    0% {
      border-color: transparent;
    }
    100% {
      border-color: var(--err-col);
    }
  }
  @keyframes bank-shake {
    0%,
    90% {
      transform: translateX(0);
    }
    92% {
      transform: translateX(-3px);
    }
    94% {
      transform: translateX(3px);
    }
    96% {
      transform: translateX(-2px);
    }
    98% {
      transform: translateX(2px);
    }
    100% {
      transform: translateX(0);
    }
  }

  .analysis-status {
    display: inline-flex;
    align-items: center;
    gap: var(--s2);
    padding: var(--s2) var(--s3);
    border-radius: var(--r-pill);
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    font-size: 0.72rem;
    color: var(--text-2);
  }

  /* ═══════════════════════════════════════════════════════
     THE BOARD
     ═══════════════════════════════════════════════════════ */
  .ultimate-board {
    --board-gap: 10px;
    --board-max: min(
      calc(100vh - var(--topbar-h) - 120px),
      calc(100vw - var(--s10))
    );
    width: var(--board-max);
    aspect-ratio: 1;
    flex-shrink: 0;
    background: var(--board-bg);
    border: 1px solid var(--board-border);
    border-radius: var(--r-2xl);
    padding: var(--board-pad);
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--board-gap);
    outline: none;
    box-shadow: var(--elev-2);
    transition: box-shadow var(--dur-slow) ease;
  }
  .ultimate-board.theme-flash {
    animation: theme-flash 0.4s ease;
  }
  .board-stage.has-side .ultimate-board {
    --board-max: min(
      calc(100vh - var(--topbar-h) - 120px),
      calc(100vw - var(--s10) - var(--timer-left-w))
    );
  }
  @keyframes theme-flash {
    from {
      filter: saturate(0);
    }
    to {
      filter: saturate(1);
    }
  }
  .ultimate-board:focus-visible {
    box-shadow:
      0 0 0 3px var(--brand),
      var(--elev-2);
  }
  .replay-mode {
    width: min(320px, 90vw);
    aspect-ratio: 1;
    margin: 0 auto;
  }

  /* Player-turn accent on board edge */
  .board-zone[data-player="X"] .ultimate-board {
    box-shadow:
      var(--elev-2),
      0 0 0 var(--board-glow-border, 1px) var(--x-col),
      0 0 var(--board-glow-intensity, 32px) var(--x-glow);
  }
  .board-zone[data-player="O"] .ultimate-board {
    box-shadow:
      var(--elev-2),
      0 0 0 var(--board-glow-border, 1px) var(--o-col),
      0 0 var(--board-glow-intensity, 32px) var(--o-glow);
  }

  /* Mini board */
  .mini-board {
    container-type: inline-size;
    background: var(--bg-raised);
    border: 1.5px solid var(--board-border);
    border-radius: var(--r-lg);
    padding: 5px;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    position: relative;
    transition:
      transform var(--dur-slow) var(--ease-spring),
      box-shadow var(--dur-slow) ease,
      border-color var(--dur-base) ease,
      opacity var(--dur-slow) ease,
      filter var(--dur-slow) ease;
    will-change: transform;
  }
  .mini-active {
    border-color: var(--brand);
    box-shadow:
      0 0 0 1px var(--brand),
      0 0 18px var(--brand-glow);
    transform: translateY(-2px) scale(1.01);
    z-index: 2;
    --pulse-color: var(--brand-glow);
    animation: board-pulse 1.6s ease-in-out infinite alternate;
  }
  /* Turn-tinted active board */
  .board-zone[data-player="X"] .mini-active {
    border-color: var(--x-col);
    box-shadow:
      0 0 0 1px var(--x-col),
      0 0 18px var(--x-glow);
    --pulse-color: var(--x-glow);
  }
  .board-zone[data-player="O"] .mini-active {
    border-color: var(--o-col);
    box-shadow:
      0 0 0 1px var(--o-col),
      0 0 18px var(--o-glow);
    --pulse-color: var(--o-glow);
  }
  .mini-spotlight {
    animation:
      board-spotlight 0.6s ease-in-out 1,
      board-pulse 1.6s ease-in-out infinite alternate;
  }
  .board-zone[data-player="X"] .mini-spotlight {
    --spot-color: var(--x-col);
  }
  .board-zone[data-player="O"] .mini-spotlight {
    --spot-color: var(--o-col);
  }
  @keyframes board-pulse {
    from {
      box-shadow: 0 0 12px var(--pulse-color);
    }
    to {
      box-shadow: 0 0 24px var(--pulse-color);
    }
  }
  @keyframes board-spotlight {
    0% {
      box-shadow: 0 0 0 2px var(--spot-color);
    }
    20% {
      box-shadow: 0 0 0 2px #ffffff;
    }
    40% {
      box-shadow: 0 0 0 2px var(--spot-color);
    }
    60% {
      box-shadow: 0 0 0 2px #ffffff;
    }
    80% {
      box-shadow: 0 0 0 2px var(--spot-color);
    }
    100% {
      box-shadow: 0 0 0 1px var(--spot-color);
    }
  }
  .mini-inactive {
    opacity: 0.35;
    filter: grayscale(0.7);
  }
  .analysis-bar {
    position: absolute;
    left: 6px;
    right: 6px;
    bottom: 6px;
    height: 4px;
    border-radius: var(--r-pill);
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }
  .analysis-bar::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, #ef4444, #22c55e);
    transform: scaleX(var(--eval));
    transform-origin: left center;
    transition: transform 0.3s ease;
  }
  .mini-won,
  .mini-drawn {
    transform: none !important;
    box-shadow: none !important;
  }

  /* Board overlay (won/drawn claim) */
  .board-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: calc(var(--r-lg) - 1px);
    pointer-events: none;
    z-index: 5;
    backdrop-filter: blur(3px);
    animation: overlay-in var(--dur-enter) var(--ease-spring) both;
  }
  .ov-x {
    background: hsla(34, 96%, 50%, 0.13);
    border: 2px solid var(--x-col);
  }
  .ov-o {
    background: hsla(204, 92%, 50%, 0.13);
    border: 2px solid var(--o-col);
  }
  .ov-draw {
    background: rgba(255, 255, 255, 0.05);
    border: 2px solid var(--text-3);
  }
  :global(body[data-theme="light"]) .ov-draw {
    background: rgba(0, 0, 0, 0.04);
    border-color: var(--text-3);
  }
  .board-overlay-sym {
    font-family: var(--font-mono);
    font-size: clamp(1.5rem, 4vw, 2.6rem);
    font-weight: 700;
    line-height: 1;
  }
  .ov-x .board-overlay-sym {
    color: var(--x-col);
    text-shadow: 0 0 20px var(--x-glow);
  }
  .ov-o .board-overlay-sym {
    color: var(--o-col);
    text-shadow: 0 0 20px var(--o-glow);
  }
  /* .ov-draw i {
    font-size: 1.4rem;
    color: var(--text-3);
  } */
  @keyframes overlay-in {
    0% {
      opacity: 0;
      transform: scale(0.3);
    }
    65% {
      opacity: 1;
      transform: scale(1.08);
    }
    100% {
      opacity: 1;
      transform: scale(1);
    }
  }

  /* Win strike line */
  .win-strike {
    position: absolute;
    border-radius: var(--r-pill);
    z-index: 6;
    pointer-events: none;
    animation: strike-draw 0.55s var(--ease-out) forwards;
  }
  .strike-x {
    background: var(--x-col);
    box-shadow: 0 0 14px var(--x-glow);
  }
  .strike-o {
    background: var(--o-col);
    box-shadow: 0 0 14px var(--o-glow);
  }
  /* Rows */
  .row-0,
  .row-1,
  .row-2 {
    left: 8%;
    right: 8%;
    height: 3px;
    transform-origin: left center;
  }
  .row-0 {
    top: 17%;
  }
  .row-1 {
    top: 50%;
  }
  .row-2 {
    top: 83%;
  }
  /* Cols */
  .col-0,
  .col-1,
  .col-2 {
    top: 8%;
    bottom: 8%;
    width: 3px;
    transform-origin: center top;
  }
  .col-0 {
    left: 17%;
  }
  .col-1 {
    left: 50%;
  }
  .col-2 {
    left: 83%;
  }
  /* Diags */
  .diag-1,
  .diag-2 {
    width: 135%;
    left: -17.5%;
    top: 50%;
    height: 3px;
    transform-origin: center;
  }
  .diag-1 {
    transform: rotate(45deg) scaleX(0);
  }
  .diag-2 {
    transform: rotate(-45deg) scaleX(0);
  }
  @keyframes strike-draw {
    from {
      transform: scaleX(0);
    }
    to {
      transform: scaleX(1);
    }
  }
  .col-0,
  .col-1,
  .col-2 {
    animation-name: strike-draw-y;
  }
  @keyframes strike-draw-y {
    from {
      transform: scaleY(0);
    }
    to {
      transform: scaleY(1);
    }
  }
  .diag-1 {
    animation-name: strike-diag-1;
  }
  .diag-2 {
    animation-name: strike-diag-2;
  }
  @keyframes strike-diag-1 {
    from {
      transform: rotate(45deg) scaleX(0);
    }
    to {
      transform: rotate(45deg) scaleX(1);
    }
  }
  @keyframes strike-diag-2 {
    from {
      transform: rotate(-45deg) scaleX(0);
    }
    to {
      transform: rotate(-45deg) scaleX(1);
    }
  }

  /* Cells */
  .cell {
    aspect-ratio: 1;
    background: var(--cell-bg);
    border: 1px solid var(--cell-border);
    border-radius: var(--r-sm);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    overflow: hidden;
    transition:
      background var(--dur-base) ease,
      border-color var(--dur-base) ease,
      transform var(--dur-base) var(--ease-spring),
      box-shadow var(--dur-base) ease;
    will-change: transform;
    -webkit-tap-highlight-color: transparent;
    --hx: 50%;
    --hy: 50%;
  }
  .cell::before {
    content: "";
    position: absolute;
    inset: 0;
    background: radial-gradient(
      circle at var(--hx) var(--hy),
      var(--brand-dim) 0%,
      transparent 70%
    );
    opacity: 0;
    transition: opacity 120ms ease;
    pointer-events: none;
    z-index: 0;
  }
  .cell::after {
    content: "";
    position: absolute;
    inset: 0;
    background: rgba(255, 92, 114, 1);
    opacity: 0;
    transition: opacity 160ms ease;
    pointer-events: none;
    mix-blend-mode: screen;
    z-index: 0;
  }
  .cell > * {
    position: relative;
    z-index: 1;
  }
  .cell:disabled {
    cursor: default;
  }
  .cell-legal:hover::before,
  .cell-hover::before {
    opacity: 1;
  }
  .cell-legal:hover {
    background: var(--cell-hover-bg);
    border-color: var(--brand);
    transform: scale(1.06) translateZ(0);
    box-shadow:
      0 0 12px var(--brand-glow),
      0 2px 8px rgba(0, 0, 0, 0.2);
    z-index: 1;
  }
  .board-zone[data-player="X"] .cell-legal:hover {
    border-color: var(--x-col);
    background: var(--x-dim);
    box-shadow: 0 0 12px var(--x-glow);
  }
  .board-zone[data-player="O"] .cell-legal:hover {
    border-color: var(--o-col);
    background: var(--o-dim);
    box-shadow: 0 0 12px var(--o-glow);
  }
  .board-zone[data-player="X"] .cell::before {
    background: radial-gradient(
      circle at var(--hx) var(--hy),
      var(--x-dim) 0%,
      transparent 70%
    );
  }
  .board-zone[data-player="O"] .cell::before {
    background: radial-gradient(
      circle at var(--hx) var(--hy),
      var(--o-dim) 0%,
      transparent 70%
    );
  }
  .cell-pressed {
    transform: scale(0.92) translateZ(0) !important;
    transition-duration: var(--dur-fast) !important;
  }
  .cell-last {
    border-color: var(--brand);
    box-shadow: 0 0 10px var(--brand-glow);
  }
  .cell-heat::after {
    opacity: calc(var(--heat) * 0.55);
  }
  .cell-hint {
    animation: hint-pulse 2s ease-in-out;
    box-shadow:
      0 0 0 2px rgba(255, 215, 0, 0.6),
      0 0 18px rgba(255, 215, 0, 0.45);
  }
  @keyframes hint-pulse {
    0%,
    100% {
      box-shadow:
        0 0 0 2px rgba(255, 215, 0, 0.35),
        0 0 10px rgba(255, 215, 0, 0.35);
    }
    50% {
      box-shadow:
        0 0 0 3px rgba(255, 215, 0, 0.75),
        0 0 22px rgba(255, 215, 0, 0.6);
    }
  }
  .cell-kbd {
    outline: 2px solid var(--brand);
    outline-offset: 2px;
  }
  .cell-x,
  .cell-o {
    animation: cell-pop var(--dur-slow) var(--ease-bounce) both;
  }
  @keyframes cell-pop {
    0% {
      transform: scale(0) rotate(-15deg);
      opacity: 0;
    }
    50% {
      transform: scale(1.28) rotate(4deg);
    }
    75% {
      transform: scale(0.94) rotate(-2deg);
    }
    100% {
      transform: scale(1) rotate(0);
      opacity: 1;
    }
  }

  /* Cell symbols */
  .cell-sym {
    font-family: var(--font-mono);
    font-weight: 700;
    font-size: 1.6rem;
    line-height: 1;
    pointer-events: none;
    user-select: none;
  }
  .sym-x {
    color: var(--x-col);
    text-shadow: 0 0 12px var(--x-glow);
  }
  .sym-o {
    color: var(--o-col);
    text-shadow: 0 0 12px var(--o-glow);
  }
  .cell-ghost {
    font-family: var(--font-mono);
    font-weight: 700;
    font-size: clamp(0.7rem, 2.5vw, 1.3rem);
    opacity: 0.28;
    pointer-events: none;
    user-select: none;
    color: var(--text-2);
  }
  .cell-undo-border {
    position: absolute;
    inset: 5px;
    border: 2px dashed rgba(255, 255, 255, 0.4);
    border-radius: var(--r-xs);
    pointer-events: none;
  }
  .cell-undo-x .cell-undo-border {
    border-color: color-mix(in srgb, var(--x-col) 50%, transparent);
  }
  .cell-undo-o .cell-undo-border {
    border-color: color-mix(in srgb, var(--o-col) 50%, transparent);
  }
  .cell-undo-ghost {
    font-family: var(--font-mono);
    font-weight: 700;
    font-size: clamp(0.7rem, 2.5vw, 1.3rem);
    opacity: 0.35;
    pointer-events: none;
    user-select: none;
    animation: undo-breathe 2s ease-in-out infinite;
  }
  .cell-undo-x .cell-undo-ghost {
    color: var(--x-col);
  }
  .cell-undo-o .cell-undo-ghost {
    color: var(--o-col);
  }
  @keyframes undo-breathe {
    0%,
    100% {
      opacity: 0.25;
    }
    50% {
      opacity: 0.45;
    }
  }
  .cell-annotation {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--annotation-color);
    pointer-events: none;
    opacity: var(--annotation-opacity, 0.85);
  }
  .cell-annotation svg {
    width: 20px;
    height: 20px;
  }
  .annotation-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
    box-shadow: 0 0 8px currentColor;
  }

  /* Ripple effect */
  .ripple {
    position: absolute;
    width: 100%;
    height: 100%;
    left: calc(var(--rx) - 50%);
    top: calc(var(--ry) - 50%);
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.18);
    transform: scale(0);
    animation: ripple-out 0.55s var(--ease-out) forwards;
    pointer-events: none;
  }
  @keyframes ripple-out {
    to {
      transform: scale(2.8);
      opacity: 0;
    }
  }

  /* ═══════════════════════════════════════════════════════
     SIDE PANEL
     ═══════════════════════════════════════════════════════ */
  .side-panel {
    position: absolute;
    top: 0;
    right: 0;
    width: var(--sidebar-w);
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--glass-bg);
    border-left: 1px solid var(--glass-border);
    backdrop-filter: blur(var(--glass-blur));
    -webkit-backdrop-filter: blur(var(--glass-blur));
    transform: translateX(100%);
    transition: transform var(--dur-slow) var(--ease-out);
    z-index: 3;
    box-shadow: var(--elev-3);
    will-change: transform;
  }
  .panel-open {
    transform: translateX(0);
  }
  .fab {
    position: fixed;
    right: var(--s4);
    bottom: var(--s4);
    width: 46px;
    height: 46px;
    border-radius: 50%;
    background: var(--brand);
    color: var(--on-brand);
    border: none;
    font-size: 1.2rem;
    cursor: pointer;
    box-shadow:
      0 12px 30px rgba(0, 0, 0, 0.35),
      0 0 18px var(--brand-glow);
    display: grid;
    place-items: center;
    z-index: 10;
    animation: fab-bounce 0.5s var(--ease-out) both;
    transition:
      transform var(--dur-base) var(--ease-out),
      box-shadow var(--dur-base) var(--ease-out);
  }
  .fab-icon {
    transition: transform var(--dur-base) var(--ease-out);
  }
  .fab:hover {
    transform: translateY(-2px) scale(1.03);
  }
  /* .fab:hover .fab-icon {
    transform: rotate(12deg);
  } */
  .fab:active {
    transform: translateY(0) scale(0.98);
  }
  @keyframes fab-bounce {
    0% {
      opacity: 0;
      transform: translateY(20px);
    }
    60% {
      opacity: 1;
      transform: translateY(-4px);
    }
    100% {
      transform: translateY(0);
    }
  }

  /* Mode tabs */
  .mode-tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    border-bottom: 1px solid var(--glass-border);
    flex-shrink: 0;
  }
  .mode-tab {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: var(--s3) var(--s2);
    background: transparent;
    border: none;
    border-right: 1px solid var(--glass-border);
    font-family: var(--font-sans);
    font-size: 0.62rem;
    font-weight: 600;
    color: var(--text-3);
    cursor: pointer;
    transition: all 180ms var(--ease-out);
    letter-spacing: 0.04em;
    position: relative;
    min-width: 52px;
  }
  .mode-tab:last-child {
    border-right: none;
  }
  .mode-tab:nth-child(3n) {
    border-right: none;
  }
  /* .mode-tab i {
    font-size: 0.85rem;
  } */
  .mode-tab:hover {
    background: var(--glass-bg-hover);
    color: var(--text-1);
  }
  .tab-active {
    color: var(--brand);
    background: color-mix(in srgb, var(--brand) 12%, transparent);
  }
  .tab-active::after {
    content: "";
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    height: 2px;
    background: var(--brand);
  }

  /* Panel scroll */
  .panel-scroll {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
  }

  /* Panel sections */
  .panel-section {
    border-bottom: 1px solid var(--glass-border);
  }
  .ps-head {
    display: flex;
    align-items: center;
    gap: var(--s2);
    padding: var(--s3) var(--s4);
    background: var(--bg-raised);
    font-size: 0.68rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--text-3);
    border-bottom: 1px solid var(--glass-border);
    cursor: pointer;
    justify-content: space-between;
  }
  .ps-head > span {
    flex: 1;
  }
  /* .ps-head svg {
    transition: transform 180ms var(--ease-out);
  } */
  .chev-open {
    transform: rotate(90deg);
  }
  .ps-badge {
    margin-left: auto;
    background: var(--brand-dim);
    border: 1px solid var(--brand-glow);
    color: var(--brand);
    font-size: 0.6rem;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: var(--r-pill);
  }
  .badge-err {
    background: rgba(255, 92, 114, 0.18);
    border-color: rgba(255, 92, 114, 0.45);
    color: var(--danger);
  }
  .ps-body {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    padding: var(--s3) var(--s4);
  }
  .panel-accent-bot {
    background: var(--bg-raised);
  }

  .chat-body {
    gap: var(--s2);
  }
  .chat-list {
    max-height: 200px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    padding-right: 4px;
  }
  .chat-msg {
    display: flex;
    gap: var(--s2);
    align-items: flex-start;
    font-size: 0.72rem;
    color: var(--text-1);
  }
  .chat-sym {
    font-family: var(--font-mono);
    font-weight: 700;
  }
  .chat-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .chat-name {
    font-size: 0.62rem;
    color: var(--text-3);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .chat-text {
    color: var(--text-1);
  }
  .chat-quick {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chat-quick-btn {
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-pill);
    padding: 2px 8px;
    font-size: 0.7rem;
    cursor: pointer;
    transition: all var(--dur-base) var(--ease-out);
  }
  .chat-quick-btn:hover {
    background: var(--glass-bg-hover);
    border-color: var(--glass-border-hi);
    transform: translateY(-1px);
  }
  .chat-input-row {
    display: flex;
    gap: var(--s2);
    align-items: center;
  }
  .chat-input-row input {
    flex: 1;
  }

  .friends-block {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
  }
  .friends-head {
    display: flex;
    gap: var(--s2);
    align-items: center;
  }
  /* .friends-head input {
    flex: 1;
  } */
  .friends-list {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
  }
  .friend-item {
    display: flex;
    align-items: center;
    gap: var(--s2);
    justify-content: space-between;
    padding: var(--s1) 0;
  }
  .friend-status {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--text-3);
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.2);
  }
  .friend-online {
    background: var(--success);
    box-shadow: 0 0 8px var(--win-glow);
  }
  .friend-name {
    flex: 1;
    font-size: 0.74rem;
    color: var(--text-1);
  }

  .puzzle-list {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    max-height: 220px;
    overflow-y: auto;
  }
  .puzzle-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s2);
    padding: var(--s2) var(--s3);
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-md);
    text-align: left;
    cursor: pointer;
    transition: all var(--dur-base) var(--ease-out);
  }
  .puzzle-item strong {
    display: block;
    font-size: 0.78rem;
    color: var(--text-1);
  }
  .puzzle-diff {
    font-size: 0.62rem;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--text-3);
  }
  .puzzle-item:hover {
    border-color: var(--glass-border-hi);
    transform: translateY(-1px);
  }
  .puzzle-active {
    border-color: var(--brand);
    box-shadow: 0 0 12px var(--brand-glow);
  }
  .puzzle-check {
    color: var(--success);
    font-weight: 700;
    font-size: 0.85rem;
  }

  .achievements {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
  }
  .achievements-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s2);
  }
  .achievements-count {
    font-size: 0.68rem;
    color: var(--text-3);
  }
  .achievements-bar {
    height: 6px;
    border-radius: var(--r-pill);
    background: var(--glass-border);
    overflow: hidden;
  }
  .achievements-fill {
    height: 100%;
    background: linear-gradient(90deg, var(--warning), var(--brand));
    box-shadow: 0 0 10px rgba(245, 185, 85, 0.4);
  }
  .achievement-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--s2);
  }
  .achievement-item {
    position: relative;
    display: flex;
    gap: var(--s2);
    align-items: flex-start;
    padding: var(--s2) var(--s3);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-md);
    background: var(--bg-float);
    opacity: 0.4;
    filter: grayscale(1);
    transition: all var(--dur-base) var(--ease-out);
    overflow: hidden;
  }
  /* .achievement-item svg {
    flex-shrink: 0;
    color: var(--text-3);
  } */
  .achievement-unlocked {
    opacity: 1;
    filter: none;
    border-color: rgba(245, 185, 85, 0.9);
    box-shadow: 0 0 12px rgba(245, 185, 85, 0.35);
  }
  .achievement-unlocked::after {
    content: "";
    position: absolute;
    inset: -40%;
    background: linear-gradient(
      105deg,
      transparent 20%,
      rgba(255, 255, 255, 0.12) 50%,
      transparent 80%
    );
    background-size: 200% 200%;
    animation: shimmer 3.4s linear infinite;
    pointer-events: none;
  }
  .achievement-body strong {
    display: block;
    font-size: 0.74rem;
    color: var(--text-1);
  }
  .achievement-body span {
    font-size: 0.64rem;
    color: var(--text-3);
  }

  .sync-row {
    display: flex;
    align-items: center;
    gap: var(--s2);
    padding: var(--s2);
    border-radius: var(--r-md);
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
  }
  .sync-icon {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--glass-border);
    color: var(--text-2);
  }
  .sync-fresh {
    background: rgba(80, 224, 122, 0.2);
    color: var(--success);
  }
  .sync-mid {
    background: rgba(245, 185, 85, 0.2);
    color: var(--warning);
  }
  .sync-offline,
  .sync-stale {
    background: rgba(255, 255, 255, 0.08);
    color: var(--text-3);
  }
  .sync-text {
    font-size: 0.7rem;
    color: var(--text-2);
    flex: 1;
  }

  .season-block {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    padding: var(--s2);
    border-radius: var(--r-md);
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
  }
  .season-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.72rem;
    color: var(--text-2);
  }
  .season-trophies {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s1);
  }
  .season-chip {
    padding: 2px 8px;
    border-radius: var(--r-pill);
    font-size: 0.6rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    background: color-mix(in srgb, var(--chip) 15%, transparent);
    border: 1px solid var(--chip);
    color: var(--chip);
  }

  .tournament-lobby {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
  }
  .bracket {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: var(--s3);
    align-items: center;
  }
  .bracket-round {
    display: flex;
    flex-direction: column;
    gap: var(--s3);
    position: relative;
  }
  .bracket-round:not(.bracket-final)::after {
    content: "";
    position: absolute;
    right: calc(-1 * var(--s3));
    top: 18%;
    bottom: 18%;
    width: 1px;
    background: var(--glass-border-hi);
  }
  .bracket-match {
    position: relative;
    padding: var(--s2) var(--s3);
    border-radius: var(--r-md);
    border: 1px solid var(--glass-border);
    background: var(--bg-float);
    min-width: 160px;
    display: flex;
    flex-direction: column;
    gap: var(--s1);
  }
  .bracket-match[data-connector="right"]::after {
    content: "";
    position: absolute;
    right: calc(-1 * var(--s3));
    top: 50%;
    width: var(--s3);
    height: 1px;
    background: var(--glass-border-hi);
  }
  .bm-row {
    font-size: 0.72rem;
    color: var(--text-1);
  }
  .bm-winner {
    font-size: 0.62rem;
    color: var(--success);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .match-active {
    border-color: var(--brand);
    box-shadow: 0 0 12px var(--brand-glow);
    animation: match-pulse 1.4s ease-in-out infinite;
  }
  @keyframes match-pulse {
    0%,
    100% {
      box-shadow: 0 0 10px var(--brand-glow);
    }
    50% {
      box-shadow: 0 0 20px var(--brand-glow);
    }
  }
  .tournament-podium {
    margin-top: var(--s2);
    padding: var(--s3);
    border-radius: var(--r-md);
    background: var(--brand-dim);
    border: 1px solid var(--brand-glow);
    text-align: center;
    color: var(--text-1);
    position: relative;
    overflow: hidden;
  }
  .podium-confetti {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .podium-particle {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 6px;
    height: 6px;
    background: var(--warning);
    border-radius: 2px;
    opacity: 0;
    animation: podium-burst 0.9s var(--ease-out) calc(var(--i) * 0.03s) forwards;
  }
  .podium-particle:nth-child(3n) {
    background: var(--x-col);
  }
  .podium-particle:nth-child(3n + 1) {
    background: var(--o-col);
  }
  @keyframes podium-burst {
    0% {
      opacity: 1;
      transform: translate(-50%, -50%) rotate(calc(var(--i) * 10deg))
        translateY(0);
    }
    100% {
      opacity: 0;
      transform: translate(-50%, -50%) rotate(calc(var(--i) * 10deg))
        translateY(-80px);
    }
  }
  .podium-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--s1);
    padding: var(--s2);
    border-radius: var(--r-md);
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid var(--glass-border-hi);
    position: relative;
    z-index: 1;
  }

  /* Timeline */
  .ps-timeline {
    max-height: 160px;
    overflow-y: auto;
    gap: var(--s1);
    padding: var(--s2) var(--s3);
  }
  .tl-item {
    display: flex;
    align-items: center;
    gap: var(--s2);
    background: var(--bg-raised);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-sm);
    padding: 3px var(--s2);
    font-size: 0.72rem;
    flex-shrink: 0;
    transition: border-color var(--dur-base) ease;
  }
  .tl-item:last-child {
    border-color: var(--glass-border-hi);
  }
  .tl-n {
    color: var(--text-3);
    min-width: 22px;
  }
  .tl-sym {
    font-family: var(--font-mono);
    font-weight: 700;
  }
  .tl-x .tl-sym {
    color: var(--x-col);
  }
  .tl-o .tl-sym {
    color: var(--o-col);
  }
  .tl-pos {
    color: var(--text-3);
    font-size: 0.68rem;
  }
  .tl-empty {
    font-size: 0.76rem;
    color: var(--text-3);
    padding: var(--s1);
  }

  /* Settings fields */
  .sf {
    display: flex;
    flex-direction: column;
    gap: var(--s1);
  }
  .sf p {
    font-size: 0.68rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-3);
    display: flex;
    align-items: center;
    gap: 5px;
  }

  /* Scoreboard */
  .ps-score {
    padding: 0;
    gap: 0;
  }
  .score-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--s3) var(--s4);
    border-bottom: 1px solid var(--glass-border);
    transition: background var(--dur-base) ease;
  }
  .score-row:last-child {
    border-bottom: none;
  }
  .score-row:hover {
    background: var(--bg-raised);
  }
  .score-who {
    display: flex;
    align-items: center;
    gap: var(--s2);
    font-size: 0.82rem;
    color: var(--text-2);
  }
  .score-num {
    font-family: var(--font-mono);
    font-size: 1.1rem;
    font-weight: 700;
    color: var(--text-1);
    letter-spacing: -0.02em;
  }
  .sc-x {
    color: var(--x-col);
  }
  .sc-o {
    color: var(--o-col);
  }
  .sc-d {
    color: var(--text-3);
  }

  /* History */
  .ps-history {
    max-height: 180px;
    overflow-y: auto;
    padding: 0;
    gap: 0;
  }
  .hist-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--s3) var(--s4);
    gap: var(--s2);
    border-bottom: 1px solid var(--glass-border);
    transition: background var(--dur-base) ease;
  }
  .hist-item:last-child {
    border-bottom: none;
  }
  .hist-item:hover {
    background: var(--bg-raised);
  }
  .hist-meta {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .hist-mode-chip {
    font-size: 0.62rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    background: var(--brand-dim);
    border: 1px solid var(--brand-glow);
    color: var(--brand);
    padding: 1px var(--s2);
    border-radius: var(--r-pill);
    width: fit-content;
  }
  .hist-date {
    font-size: 0.65rem;
    color: var(--text-3);
  }

  /* Leaderboard in panel */
  .ps-lb {
    gap: 0;
    padding: 0;
  }
  .lb-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--s2) var(--s4);
    gap: var(--s2);
    border-bottom: 1px solid var(--glass-border);
    font-size: 0.78rem;
  }
  .lb-row:last-child {
    border-bottom: none;
  }
  .lb-pos {
    font-family: var(--font-mono);
    color: var(--text-3);
    min-width: 24px;
    font-size: 0.72rem;
  }
  .lb-name {
    flex: 1;
    color: var(--text-1);
  }
  .lb-elo {
    font-family: var(--font-mono);
    font-weight: 700;
    color: var(--brand);
  }

  /* Room / Social info blocks */
  .room-info-block {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-md);
    padding: var(--s3);
  }
  .room-row {
    display: flex;
    align-items: center;
    gap: var(--s2);
    font-size: 0.8rem;
    color: var(--text-2);
  }
  /* .room-row i {
    color: var(--text-3);
  } */
  .room-row strong {
    color: var(--text-1);
  }
  .room-code-chip {
    font-family: var(--font-mono);
    font-size: 0.9rem;
    font-weight: 700;
    color: var(--brand);
    letter-spacing: 0.1em;
  }
  .input-row {
    display: flex;
    gap: var(--s2);
    align-items: center;
  }
  .input-row input {
    flex: 1;
  }

  .draw-banner {
    background: hsla(34, 96%, 50%, 0.08);
    border: 1px solid hsla(34, 96%, 50%, 0.22);
    border-radius: var(--r-md);
    padding: var(--s3);
    display: flex;
    flex-direction: column;
    gap: var(--s2);
  }
  .draw-banner > span {
    display: flex;
    align-items: center;
    gap: var(--s2);
    font-size: 0.8rem;
    color: var(--x-col);
    font-weight: 600;
  }

  /* ═══════════════════════════════════════════════════════
     GLOBAL COMPONENTS: BUTTONS, INPUTS
     ═══════════════════════════════════════════════════════ */
  .btn-primary,
  .btn-ghost {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--s2);
    padding: var(--s2) var(--s4);
    border-radius: var(--r-md);
    font-family: var(--font-sans);
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid transparent;
    transition: all var(--dur-base) var(--ease-out);
    white-space: nowrap;
    flex-shrink: 0;
    position: relative;
    overflow: hidden;
    will-change: transform;
    line-height: 1.3;
  }
  .btn-sm {
    padding: var(--s1) var(--s3) !important;
    font-size: 0.74rem !important;
  }
  .btn-xs {
    padding: 3px var(--s2) !important;
    font-size: 0.7rem !important;
    border-radius: var(--r-sm) !important;
  }
  .btn-primary {
    background: var(--brand);
    color: var(--on-brand);
    box-shadow:
      0 0 16px var(--brand-glow),
      var(--elev-1);
  }
  .btn-primary:hover {
    transform: translateY(-2px);
    box-shadow:
      0 0 28px var(--brand-glow),
      var(--elev-2);
    filter: brightness(1.08);
  }
  .btn-primary:active {
    transform: translateY(0) scale(0.97);
    transition-duration: var(--dur-fast);
  }
  .btn-primary:disabled {
    opacity: 0.4;
    cursor: not-allowed;
    transform: none;
    box-shadow: none;
    filter: none;
  }
  .btn-ghost {
    background: var(--glass-bg);
    color: var(--text-2);
    border-color: var(--glass-border);
  }
  .btn-ghost:hover {
    background: var(--glass-bg-hover);
    border-color: var(--glass-border-hi);
    color: var(--text-1);
    transform: translateY(-1px);
    box-shadow: var(--elev-1);
  }
  .btn-ghost:active {
    transform: translateY(0) scale(0.97);
    transition-duration: var(--dur-fast);
  }
  .btn-ghost:disabled {
    opacity: 0.35;
    cursor: not-allowed;
    transform: none;
  }

  .btn-row {
    display: flex;
    gap: var(--s2);
    align-items: center;
  }
  .btn-row .btn-primary,
  .btn-row .btn-ghost {
    flex: 1;
  }
  .share-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--s2);
  }
  .share-qr {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    padding: var(--s2);
    background: var(--bg-float);
    border: 1px solid var(--glass-border-hi);
    border-radius: var(--r-md);
    box-shadow: var(--elev-3);
    transform: scale(0.8);
    opacity: 0;
    transform-origin: top left;
    animation: share-pop 0.2s var(--ease-out) forwards;
    z-index: 10;
  }
  .share-qr img {
    display: block;
    width: 120px;
    height: 120px;
  }
  @keyframes share-pop {
    to {
      transform: scale(1);
      opacity: 1;
    }
  }
  .color-row {
    display: flex;
    gap: var(--s2);
    margin: var(--s2) 0;
  }
  .color-chip {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    border: 2px solid transparent;
    background: var(--chip);
    box-shadow: inset 0 0 0 2px rgba(255, 255, 255, 0.3);
    cursor: pointer;
    transition:
      transform var(--dur-base) var(--ease-out),
      box-shadow var(--dur-base) var(--ease-out),
      border-color var(--dur-base) var(--ease-out);
  }
  .color-chip:hover {
    transform: scale(1.08);
  }
  .color-active {
    border-color: var(--text-1);
    box-shadow: 0 0 12px rgba(255, 255, 255, 0.35);
  }

  .icon-btn-sm {
    min-width: 30px;
    height: 30px;
    width: auto;
    padding: 0 var(--s2);
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-sm);
    color: var(--text-2);
    cursor: pointer;
    font-size: 0.75rem;
    transition: all var(--dur-base) var(--ease-out);
    flex-shrink: 0;
  }
  .icon-btn-sm:hover {
    background: var(--glass-bg-hover);
    border-color: var(--glass-border-hi);
    color: var(--text-1);
    transform: scale(1.08);
  }
  .icon-btn-sm:active {
    transform: scale(0.95);
  }

  input,
  select,
  textarea {
    width: 100%;
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-sm);
    padding: var(--s2) var(--s3);
    font-family: var(--font-sans);
    font-size: 0.8rem;
    color: var(--text-1);
    outline: none;
    transition:
      border-color var(--dur-base) ease,
      box-shadow var(--dur-base) ease;
  }
  input:focus,
  select:focus,
  textarea:focus {
    border-color: var(--brand);
    box-shadow: 0 0 0 2px var(--brand-dim);
  }
  button:focus-visible,
  [role="button"]:focus-visible,
  a:focus-visible,
  input:focus-visible,
  select:focus-visible,
  textarea:focus-visible {
    outline: 2px solid var(--brand);
    outline-offset: 2px;
    box-shadow: 0 0 0 3px var(--brand-dim);
  }
  textarea {
    resize: vertical;
    min-height: 56px;
  }
  select {
    cursor: pointer;
    appearance: none;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20' fill='none'%3E%3Cpath stroke='%2364748b' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='M6 8l4 4 4-4'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 8px center;
    background-size: 16px;
    padding-right: 28px;
  }

  .info-line {
    display: flex;
    align-items: center;
    gap: var(--s2);
    font-size: 0.78rem;
    color: var(--text-2);
    flex-wrap: wrap;
  }
  .adaptive-badge {
    padding: 2px 8px;
    border-radius: var(--r-pill);
    font-size: 0.7rem;
    font-weight: 700;
    color: #0b0b0b;
    transition:
      background 600ms ease,
      color 600ms ease;
  }
  .diff-easy {
    background: #22c55e;
    color: #03110a;
  }
  .diff-medium {
    background: #facc15;
    color: #221b03;
  }
  .diff-hard {
    background: #fb923c;
    color: #2a1405;
  }
  .diff-master {
    background: #ef4444;
    color: #240606;
  }
  .adaptive-meter {
    position: relative;
    height: 10px;
    border-radius: var(--r-pill);
    background: var(--glass-border);
    overflow: hidden;
  }
  .adaptive-fill {
    height: 100%;
    background: linear-gradient(90deg, var(--brand), var(--x-col));
    transition: width 0.4s ease;
  }
  .adaptive-meter span {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 0.6rem;
    color: var(--text-1);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    pointer-events: none;
  }
  .adaptive-pulse {
    display: inline-block;
    color: var(--brand);
    animation: adaptive-bump 0.45s var(--ease-spring);
  }
  @keyframes adaptive-bump {
    0% {
      transform: scale(1);
    }
    60% {
      transform: scale(1.15);
    }
    100% {
      transform: scale(1);
    }
  }
  .dim-text {
    color: var(--text-3) !important;
    font-size: 0.8rem;
  }

  /* ═══════════════════════════════════════════════════════
     MODALS
     ═══════════════════════════════════════════════════════ */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(4, 8, 16, 0.72);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--s6);
    z-index: 100;
    animation: fade-in var(--dur-enter) var(--ease-out);
  }
  :global(body[data-theme="light"]) .modal-backdrop {
    background: rgba(15, 30, 60, 0.38);
  }

  .modal-sheet {
    background: var(--glass-bg);
    border: 1px solid var(--glass-border-hi);
    border-radius: var(--r-xl);
    padding: var(--s6);
    width: min(440px, 100%);
    max-height: 90vh;
    overflow-y: auto;
    box-shadow: var(--elev-4);
    display: flex;
    flex-direction: column;
    gap: var(--s4);
    backdrop-filter: blur(24px);
    animation: slide-up var(--dur-enter) var(--ease-spring);
  }
  .modal-wide {
    width: min(560px, 100%);
  }
  .modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s3);
  }
  .modal-head h3 {
    display: flex;
    align-items: center;
    gap: var(--s2);
    font-size: 0.95rem;
    font-weight: 700;
    color: var(--text-1);
  }

  .rules-ol {
    display: flex;
    flex-direction: column;
    gap: var(--s3);
    padding-left: var(--s5);
    font-size: 0.85rem;
    color: var(--text-2);
    line-height: 1.6;
  }
  .rules-ol strong {
    color: var(--text-1);
  }

  /* Win Modal */
  .confetti-canvas {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 49;
  }
  .win-backdrop {
    position: fixed;
    inset: 0;
    background: linear-gradient(
      180deg,
      rgba(2, 5, 9, 0.84) 0%,
      rgba(2, 5, 9, 0.22) 36%,
      rgba(2, 5, 9, 0) 60%
    );
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    z-index: 50;
    animation: fade-in var(--dur-enter) var(--ease-out);
  }
  :global(body[data-theme="light"]) .win-backdrop {
    background: linear-gradient(
      180deg,
      rgba(220, 228, 240, 0.92) 0%,
      rgba(220, 228, 240, 0.24) 36%,
      rgba(220, 228, 240, 0) 60%
    );
  }

  .win-modal {
    position: fixed;
    top: calc(var(--topbar-h) + var(--sp-4));
    left: 50%;
    transform: translateX(-50%);
    width: min(400px, calc(100vw - var(--sp-8)));
    background: var(--glass);
    border: 1px solid var(--border-strong);
    border-radius: var(--r-xl);
    padding: var(--sp-5);
    box-shadow: var(--elev-4);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-3);
    text-align: center;
    overflow: hidden;
    backdrop-filter: blur(24px);
    animation: win-rise var(--dur-enter) var(--ease-spring);
  }
  @keyframes win-rise {
    from {
      opacity: 0;
      transform: translateX(-50%) translateY(-16px) scale(0.96);
    }
    to {
      opacity: 1;
      transform: translateX(-50%);
    }
  }

  .win-sym-wrap {
    width: 84px;
    height: 84px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--brand-dim);
    border: 2px solid var(--brand-glow);
    position: relative;
    z-index: 1;
    animation: sym-pop var(--dur-slow) var(--ease-bounce);
  }
  .ws-x {
    background: var(--x-dim);
    border-color: var(--x-glow);
  }
  .ws-o {
    background: var(--o-dim);
    border-color: var(--o-glow);
  }
  .ws-draw {
    background: rgba(255, 255, 255, 0.04);
    border-color: var(--text-3);
  }
  .win-sym {
    font-family: var(--font-mono);
    font-size: 4rem;
    font-weight: 700;
  }
  .ws-x .win-sym {
    color: var(--x-col);
    text-shadow: 0 0 24px var(--x-glow);
  }
  .ws-o .win-sym {
    color: var(--o-col);
    text-shadow: 0 0 24px var(--o-glow);
  }
  .ws-draw .win-sym {
    color: var(--text-2);
  }
  @keyframes sym-pop {
    from {
      transform: scale(0);
    }
    80% {
      transform: scale(1.2);
    }
    to {
      transform: scale(1);
    }
  }

  .win-title {
    font-size: var(--text-xl);
    font-weight: 800;
    color: var(--text-1);
    position: relative;
    z-index: 1;
  }
  .win-sub {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-1);
    font-size: var(--text-sm);
    color: var(--text-2);
    position: relative;
    z-index: 1;
  }
  .win-sub.win-timeout {
    color: var(--danger);
    font-weight: 700;
  }
  .win-actions {
    display: flex;
    width: 100%;
    gap: var(--sp-2);
    flex-wrap: wrap;
    justify-content: stretch;
    position: relative;
    z-index: 1;
  }
  .win-actions .btn-primary,
  .win-actions .btn-ghost {
    flex: 1;
  }

  /* Replay */
  .replay-board-wrap {
    display: flex;
    justify-content: center;
    position: relative;
  }
  .replay-badge {
    position: absolute;
    top: var(--s2);
    right: var(--s2);
    padding: 2px 8px;
    background: var(--bg-float);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-pill);
    font-size: 0.62rem;
    font-weight: 700;
    color: var(--text-1);
    box-shadow: var(--elev-1);
    animation: badge-pop 0.4s var(--ease-spring);
  }
  @keyframes badge-pop {
    0% {
      transform: scale(0);
    }
    70% {
      transform: scale(1.1);
    }
    100% {
      transform: scale(1);
    }
  }
  .replay-cell {
    aspect-ratio: 1;
    background: var(--bg-raised);
    border: 1px solid var(--glass-border);
    border-radius: var(--r-xs);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .cell-replay-last {
    box-shadow:
      0 0 0 2px var(--brand),
      0 0 12px var(--brand-glow);
    animation: replay-ring 1.2s ease-in-out infinite;
  }
  @keyframes replay-ring {
    0%,
    100% {
      box-shadow:
        0 0 0 2px var(--brand),
        0 0 8px var(--brand-glow);
    }
    50% {
      box-shadow:
        0 0 0 4px var(--brand),
        0 0 16px var(--brand-glow);
    }
  }
  .replay-cell .cell-sym {
    font-size: 0.7rem;
  }
  .replay-controls {
    display: flex;
    gap: var(--s2);
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
  }
  .replay-progress {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
  }
  .rp-track {
    height: 3px;
    background: var(--glass-border);
    border-radius: var(--r-pill);
    overflow: hidden;
  }
  .rp-fill {
    height: 100%;
    background: var(--brand);
    border-radius: var(--r-pill);
    transition: width 0.3s ease;
    box-shadow: 0 0 8px var(--brand-glow);
  }
  .rp-label {
    font-size: 0.7rem;
    color: var(--text-3);
    text-align: center;
  }

  /* ═══════════════════════════════════════════════════════
     TOASTS
     ═══════════════════════════════════════════════════════ */
  .toast-zone {
    position: fixed;
    bottom: var(--s5);
    right: var(--s5);
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    z-index: 200;
    pointer-events: none;
  }
  .toast {
    display: flex;
    align-items: center;
    gap: var(--s3);
    padding: var(--s3) var(--s4);
    background: var(--glass-bg);
    border: 1px solid var(--glass-border-hi);
    border-radius: var(--r-md);
    box-shadow: var(--elev-3);
    font-size: 0.8rem;
    font-weight: 500;
    color: var(--text-1);
    backdrop-filter: blur(16px);
    animation: toast-in var(--dur-slow) var(--ease-spring) both;
    max-width: 300px;
    pointer-events: auto;
    --toast-accent: var(--brand);
    position: relative;
    overflow: hidden;
  }
  .toast::after {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: var(--toast-accent);
    transform-origin: left center;
    animation: toast-progress var(--toast-duration) linear forwards;
  }
  .toast.toast-persistent::after {
    display: none;
  }
  .toast-icon {
    flex-shrink: 0;
    color: var(--toast-accent);
    display: grid;
    place-items: center;
  }
  /* .toast-icon svg {
    width: 16px;
    height: 16px;
  } */
  .toast-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--toast-accent);
    box-shadow: 0 0 10px var(--toast-accent);
  }
  .toast-body {
    display: flex;
    flex-direction: column;
    gap: var(--s1);
    flex: 1;
  }
  .toast-title {
    font-size: 1rem;
    font-weight: 700;
    color: var(--text-1);
  }
  .toast-sub {
    font-size: 0.75rem;
    color: var(--text-2);
  }
  .toast-actions {
    display: flex;
    gap: var(--s1);
    flex-wrap: wrap;
  }
  .toast-action,
  .toast-close {
    background: transparent;
    border: 1px solid var(--glass-border);
    color: var(--text-1);
    border-radius: var(--r-pill);
    padding: 2px 8px;
    font-size: 0.65rem;
    cursor: pointer;
    transition: all var(--dur-base) var(--ease-out);
  }
  .toast-action:hover,
  .toast-close:hover {
    border-color: var(--glass-border-hi);
    transform: translateY(-1px);
  }
  .toast-err {
    border-left: 3px solid var(--danger);
    --toast-accent: var(--danger);
  }
  .toast-ok {
    border-left: 3px solid var(--success);
    --toast-accent: var(--success);
  }
  .toast-trophy {
    min-height: 72px;
    border-left: 6px solid transparent;
    --toast-accent: var(--warning);
    animation-delay: 0.4s;
  }
  .toast-trophy::before {
    content: "";
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 6px;
    background: linear-gradient(180deg, #fcd34d, #f59e0b);
  }
  .toast-trophy .toast-icon {
    width: 32px;
    height: 32px;
  }
  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateX(32px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }
  @keyframes toast-progress {
    from {
      transform: scaleX(1);
    }
    to {
      transform: scaleX(0);
    }
  }

  /* ═══════════════════════════════════════════════════════
     SHARED KEYFRAMES
     ═══════════════════════════════════════════════════════ */
  @keyframes fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @keyframes slide-up {
    from {
      opacity: 0;
      transform: translateY(24px) scale(0.97);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  /* ═══════════════════════════════════════════════════════
     RESPONSIVE
     ═══════════════════════════════════════════════════════ */
  @media (max-width: 980px) {
    .board-stage.has-side {
      grid-template-columns: 1fr;
    }
    .side-timers {
      width: min(100%, 700px);
      order: -1;
    }
  }
  @media (max-width: 860px) {
    .layout.has-sidebar {
      padding-right: 0;
    }
    .side-panel {
      width: min(92vw, var(--sidebar-w));
      border-left: none;
    }
    .hud-bar {
      width: 100%;
    }
    .turn-timer-bar,
    .chess-banks,
    .turn-banner {
      width: 100%;
    }
  }

  @media (max-width: 768px) {
    .topbar-label {
      display: none;
    }
    .topbar-btn {
      width: 34px;
      padding: 0;
    }
  }

  @media (max-width: 580px) {
    .topbar {
      padding: 0 var(--s4);
    }
    .topbar-status {
      display: none;
    }
    .brand-wordmark h1 {
      font-size: 0.8rem;
    }
    .board-zone {
      padding: var(--s3) var(--s3);
      gap: var(--s2);
    }
    .hud-label {
      position: relative;
      color: transparent;
      font-size: 0.52rem;
    }
    .hud-label::after {
      content: attr(data-label-short);
      position: absolute;
      left: 0;
      top: 0;
      color: var(--text-3);
    }
    .turn-timer-caption {
      color: transparent;
    }
    .turn-timer-caption::after {
      content: attr(data-label-short);
      position: absolute;
      left: 0;
      top: 0;
      color: var(--text-3);
    }
    .hud-segment {
      padding: var(--s2) var(--s3);
    }
    .mode-grid {
      grid-template-columns: repeat(2, 1fr);
    }
    .menu-logo {
      font-size: 1.6rem;
    }
    .menu-heading {
      font-size: 1.6rem;
    }
    .menu-shell {
      padding: var(--s5);
      gap: var(--s4);
    }
    .mode-tabs {
      grid-template-columns: repeat(3, 1fr);
    }
    .replay-mode {
      width: min(260px, 88vw);
    }
  }

  .topbar-shell {
    position: relative;
    z-index: 40;
    height: var(--topbar-h);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-4);
    padding-inline: var(--sp-5);
    background: var(--glass);
    border-bottom: var(--size-1) solid var(--border-subtle);
    backdrop-filter: blur(var(--sp-2));
  }
  .brand-block {
    display: flex;
    align-items: center;
    gap: var(--sp-3);
    min-width: 0;
  }
  .brand-mark {
    display: flex;
    align-items: center;
    gap: var(--sp-1);
    padding: var(--sp-1) var(--sp-2);
    border-radius: var(--r-sm);
    background: var(--brand-dim);
    border: var(--size-1) solid var(--border-default);
    font-family: var(--font-mono);
    font-size: var(--text-md);
    line-height: var(--leading-md);
  }
  .brand-x {
    color: var(--cx);
  }
  .brand-o {
    color: var(--co);
  }
  .brand-copy {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .brand-copy strong {
    font-size: var(--text-sm);
    line-height: var(--leading-sm);
    color: var(--text-1);
  }
  .brand-copy span {
    font-size: var(--text-xs);
    line-height: var(--leading-xs);
    color: var(--text-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .topbar-center {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-1) var(--sp-3);
    border-radius: var(--r-pill);
    border: var(--size-1) solid var(--border-default);
    background: var(--bg-3);
    font-size: var(--text-sm);
    line-height: var(--leading-sm);
    font-weight: 700;
    color: var(--text-1);
  }
  .status-symbol {
    font-family: var(--font-mono);
    color: var(--cx);
  }
  .topbar-actions {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
  }

  .app-shell {
    position: relative;
    z-index: 10;
    height: calc(100vh - var(--topbar-h));
    display: flex;
    align-items: stretch;
    overflow: hidden;
  }
  .left-sidebar {
    width: var(--left-sidebar-w);
    padding: var(--sp-4);
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    background: var(--glass);
    border-right: var(--size-1) solid var(--border-subtle);
  }
  .mode-nav {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
  }
  .mode-nav-btn {
    min-height: var(--size-52);
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    padding-inline: var(--sp-3);
    border-radius: var(--r-md);
    border: var(--size-1) solid transparent;
    background: transparent;
    color: var(--text-2);
    font-size: var(--text-sm);
    line-height: var(--leading-sm);
    font-weight: 600;
    cursor: pointer;
    text-align: left;
  }
  .mode-nav-btn:hover {
    background: var(--bg-3);
    color: var(--text-1);
  }
  .mode-nav-btn.is-active {
    background: var(--brand-dim);
    color: var(--brand);
    border-left: var(--size-3) solid var(--brand);
  }
  .left-card {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    padding: var(--sp-3);
    border-radius: var(--r-lg);
    background: var(--bg-2);
    border: var(--size-1) solid var(--border-subtle);
  }
  .left-card h3 {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--text-sm);
    line-height: var(--leading-sm);
    color: var(--text-1);
  }
  .left-card p {
    display: flex;
    justify-content: space-between;
    gap: var(--sp-2);
    font-size: var(--text-sm);
    line-height: var(--leading-sm);
    color: var(--text-2);
  }
  .left-card strong {
    color: var(--text-1);
  }

  .board-zone {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-3);
    padding: var(--sp-4);
    overflow: auto;
  }
  .player-hud {
    width: min(var(--board-max), 100%);
    min-height: var(--size-52);
    display: grid;
    grid-template-columns: 1fr 1fr;
    border-radius: var(--r-lg);
    background: var(--glass);
    border: var(--size-1) solid var(--border-subtle);
    overflow: hidden;
  }
  .hud-half {
    padding: var(--sp-2) var(--sp-3);
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: var(--sp-1);
  }
  .hud-target {
    border-left: var(--size-1) solid var(--border-subtle);
  }
  .hud-target-main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sp-3);
  }
  .hud-label {
    font-size: var(--text-sm);
    line-height: var(--leading-sm);
    color: var(--text-2);
    font-weight: 600;
  }
  .hud-main {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--text-md);
    line-height: var(--leading-md);
    color: var(--text-1);
    font-weight: 700;
  }
  .hud-sym {
    font-family: var(--font-mono);
    font-size: var(--size-28);
    color: var(--cx);
  }
  .player-name {
    display: inline-block;
    transform-origin: center;
  }
  .arc-timer {
    width: 52px;
    height: 52px;
    flex-shrink: 0;
    transform-origin: center;
  }
  .arc-fill {
    transition: stroke 180ms ease;
  }
  :global(.timer-urgent) .arc-timer {
    animation: arc-pulse 700ms ease-in-out infinite;
  }
  @keyframes arc-pulse {
    0%,
    100% {
      transform: scale(1);
    }
    50% {
      transform: scale(1.06);
    }
  }
  :global(.timer-urgent) .player-name {
    animation: name-shake 2s ease-in-out infinite;
  }
  @keyframes name-shake {
    0%,
    85%,
    100% {
      transform: translateX(0);
    }
    88% {
      transform: translateX(-3px);
    }
    92% {
      transform: translateX(3px);
    }
    96% {
      transform: translateX(-2px);
    }
  }
  :global(.timer-critical) .arc-timer text {
    font-size: 14px;
  }

  .board-stage {
    width: 100%;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    justify-items: center;
    gap: var(--sp-3);
  }
  .board-stage-chess {
    grid-template-columns: 60px minmax(0, 1fr) 60px;
    align-items: stretch;
  }
  .board-wrap {
    position: relative;
  }
  .board-zone .ultimate-board {
    --board-glow-intensity: 32px;
    --board-glow-border: 1px;
    --board-max: min(
      calc(100vh - var(--topbar-h) - 200px),
      calc(100vw - var(--left-sidebar-w) - var(--right-panel-w) - 80px)
    );
    --board-gap: 10px;
    width: var(--board-max);
    max-width: 100%;
    margin-inline: auto;
    background: var(--board-bg);
    border-color: var(--border-default);
    border-radius: var(--r-xl);
    gap: var(--board-gap);
  }
  :global(.timer-urgent) .ultimate-board {
    --board-glow-intensity: 36px;
  }
  :global(.timer-critical) .ultimate-board {
    --board-glow-intensity: 46px;
    --board-glow-border: 4px;
    animation: board-critical-pulse 700ms ease-in-out infinite;
  }
  @keyframes board-critical-pulse {
    0%,
    100% {
      transform: scale(1);
    }
    50% {
      transform: scale(1.01);
    }
  }
  .mini-board {
    container-type: inline-size;
  }
  .mini-board-status {
    position: absolute;
    top: var(--sp-1);
    left: var(--sp-1);
    z-index: 7;
    padding: 2px 8px;
    border-radius: var(--r-pill);
    background: rgba(61, 174, 255, 0.16);
    border: var(--size-1) solid rgba(61, 174, 255, 0.28);
    color: var(--brand);
    font-size: var(--text-xs);
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .cell-sym {
    font-family: var(--font-mono);
    font-weight: 800;
    font-size: clamp(var(--sym-min), 5.5cqi, var(--sym-max));
    line-height: 1;
    text-align: center;
  }
  .sym-x {
    color: var(--cx);
    text-shadow: 0 0 var(--sp-4) var(--cx-glow), 0 0 var(--sp-8) var(--cx-glow);
  }
  .sym-o {
    color: var(--co);
    text-shadow: 0 0 var(--sp-4) var(--co-glow), 0 0 var(--sp-8) var(--co-glow);
  }
  .board-overlay-sym {
    font-size: clamp(var(--sym-win-min), 12cqi, var(--sym-win-max));
  }
  .board-overlay-copy {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-1);
  }
  .board-overlay-note {
    font-size: var(--text-xs);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-1);
    text-shadow: 0 2px 12px rgba(0, 0, 0, 0.35);
  }
  .cell-ghost {
    opacity: 0.62;
  }
  .thinking-dot {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 10px;
    height: 10px;
    margin-left: -5px;
    margin-top: -5px;
    border-radius: 50%;
    background: var(--co);
    opacity: 0.55;
    box-shadow: 0 0 12px var(--co-glow);
    animation: think-pulse 400ms ease-in-out calc(var(--rank) * 100ms)
      infinite alternate;
    pointer-events: none;
  }
  @keyframes think-pulse {
    from {
      transform: scale(0.5);
    }
    to {
      transform: scale(1);
    }
  }
  .cell-error {
    animation: cell-shake 240ms ease-out;
    border-color: var(--danger) !important;
  }
  @keyframes cell-shake {
    0% {
      transform: translateX(0);
    }
    15% {
      transform: translateX(-5px);
    }
    35% {
      transform: translateX(5px);
    }
    55% {
      transform: translateX(-4px);
    }
    75% {
      transform: translateX(4px);
    }
    90% {
      transform: translateX(-2px);
    }
    100% {
      transform: translateX(0);
    }
  }
  .cell-tooltip {
    position: absolute;
    left: calc((var(--tooltip-col) + 0.5) * 33.333%);
    top: calc(var(--tooltip-row) * 33.333%);
    transform: translate(-50%, -105%);
    z-index: 1000;
    background: var(--danger);
    color: #ffffff;
    font-size: var(--text-xs);
    line-height: var(--leading-xs);
    border-radius: var(--r-sm);
    padding: 4px 8px;
    box-shadow: var(--elev-3);
    pointer-events: none;
    white-space: nowrap;
  }
  .chess-bank-v2 {
    width: 60px;
    min-height: 100%;
    padding: var(--sp-2) var(--sp-1);
    border-radius: var(--r-lg);
    background: var(--glass);
    border: var(--size-1) solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-3);
    opacity: 0.4;
    transition:
      opacity 180ms ease,
      border-color 180ms ease,
      box-shadow 180ms ease;
  }
  .chess-bank-v2.is-active {
    opacity: 1;
  }
  .chess-bank-x.is-active {
    border-color: var(--cx);
    box-shadow: 0 0 24px var(--cx-glow);
  }
  .chess-bank-o.is-active {
    border-color: var(--co);
    box-shadow: 0 0 24px var(--co-glow);
  }
  .chess-bank-v2.is-low {
    border-color: var(--danger);
  }
  .chess-bank-player {
    font-size: 28px;
    line-height: 1;
  }
  .chess-bank-track-v2 {
    position: relative;
    flex: 1;
    width: 8px;
    min-height: 100%;
    border-radius: var(--r-pill);
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }
  .chess-bank-fill-v2 {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.16), var(--co));
    transition: height 120ms linear, width 120ms linear;
  }
  .chess-bank-x .chess-bank-fill-v2 {
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.16), var(--cx));
  }
  .chess-bank-o .chess-bank-fill-v2 {
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.16), var(--co));
  }
  .chess-bank-time-v2 {
    font-family: var(--font-mono);
    font-size: var(--text-md);
    line-height: var(--leading-md);
    color: var(--text-1);
  }
  .timer-mode-preview {
    position: relative;
    width: 40px;
    height: 40px;
    display: grid;
    place-items: center;
    border-radius: var(--r-md);
    background: var(--bg-3);
    border: var(--size-1) solid var(--border-subtle);
  }
  .timer-preview-off {
    font-family: var(--font-mono);
    font-size: var(--text-lg);
    color: var(--text-2);
  }
  .timer-preview-shared .timer-preview-ring,
  .timer-preview-shared .timer-preview-arc {
    position: absolute;
    inset: 8px;
    border-radius: 50%;
  }
  .timer-preview-shared .timer-preview-ring {
    border: 3px solid var(--border-subtle);
  }
  .timer-preview-shared .timer-preview-arc {
    border: 3px solid transparent;
    border-top-color: var(--success);
    border-right-color: var(--success);
    transform: rotate(25deg);
  }
  .timer-preview-chess {
    display: flex;
    align-items: end;
    justify-content: center;
    gap: 6px;
  }
  .timer-preview-bank {
    width: 6px;
    border-radius: var(--r-pill);
    background: var(--text-3);
  }
  .timer-preview-bank-a {
    height: 22px;
    background: var(--cx);
  }
  .timer-preview-bank-b {
    height: 14px;
    background: var(--co);
  }
  .timer-preview-blitz {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    color: var(--warning);
  }
  .timer-preview-bolt {
    font-size: 16px;
    line-height: 1;
  }
  .timer-preview-count {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    line-height: var(--leading-xs);
  }
  .right-panel-v2 {
    position: relative;
    transform: none;
    flex-shrink: 0;
    width: var(--right-panel-w);
    border-left: var(--size-1) solid var(--border-subtle);
    background: var(--glass);
    display: flex;
    flex-direction: column;
    z-index: 25;
  }
  .panel-close-row {
    display: none;
    justify-content: flex-end;
    padding: var(--sp-2);
  }
  .panel-tabs {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--sp-1);
    padding: var(--sp-2);
    border-bottom: var(--size-1) solid var(--border-subtle);
  }
  .panel-tab {
    min-height: var(--panel-tab-h);
    border-radius: var(--r-md);
    border: var(--size-1) solid var(--border-default);
    background: var(--bg-3);
    color: var(--text-2);
    font-size: var(--text-sm);
    line-height: var(--leading-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--sp-1);
    cursor: pointer;
  }
  .panel-tab.is-active {
    background: var(--brand-dim);
    color: var(--brand);
    border-color: var(--brand);
  }
  .panel-content {
    flex: 1;
    overflow: auto;
    padding: var(--sp-3);
  }
  .panel-screen,
  .settings-stack,
  .panel-group {
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
  }
  .panel-group h3,
  .settings-section h4 {
    display: inline-flex;
    align-items: center;
    gap: var(--sp-2);
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--text-1);
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .settings-section {
    border-top: var(--size-1) solid var(--border-subtle);
    padding-top: var(--sp-3);
  }
  .input-wrap {
    display: flex;
    align-items: center;
    gap: var(--sp-2);
    border: var(--size-1) solid var(--border-default);
    border-radius: var(--r-md);
    padding: var(--sp-2);
    background: var(--bg-3);
  }
  .input-x {
    border-left: var(--size-3) solid var(--cx);
  }
  .input-o {
    border-left: var(--size-3) solid var(--co);
  }
  .meta-count,
  .meta-copy {
    font-size: var(--text-xs);
    color: var(--text-3);
  }
  .row-item,
  .timeline-item,
  .history-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-2);
    border-radius: var(--r-md);
    border: var(--size-1) solid var(--border-subtle);
    background: var(--bg-3);
    font-size: var(--text-sm);
    color: var(--text-2);
  }
  .hist-mode-chip {
    padding: var(--sp-1) var(--sp-2);
    border-radius: var(--r-pill);
    background: var(--brand-dim);
    color: var(--brand);
    border: var(--size-1) solid var(--brand-glow);
    font-size: var(--text-xs);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .timeline-list,
  .history-list,
  .chat-list {
    display: flex;
    flex-direction: column;
    gap: var(--sp-2);
    max-height: 18rem;
    overflow: auto;
  }
  .chat-item {
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
    padding: var(--sp-2);
    border-radius: var(--r-md);
    background: var(--bg-3);
    border: var(--size-1) solid var(--border-subtle);
    font-size: var(--text-sm);
  }
  .chat-compose {
    display: flex;
    gap: var(--sp-2);
  }
  .empty-copy,
  .empty-state span {
    font-size: var(--text-sm);
    color: var(--text-2);
  }
  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sp-2);
    padding: var(--sp-6);
    border: var(--size-1) dashed var(--border-default);
    border-radius: var(--r-lg);
    color: var(--text-3);
  }
  .achievement-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--sp-2);
  }
  .achievement-item {
    padding: var(--sp-2);
    border-radius: var(--r-md);
    border: var(--size-1) solid var(--border-subtle);
    background: var(--bg-3);
    opacity: 0.5;
    display: flex;
    flex-direction: column;
    gap: var(--sp-1);
  }
  .achievement-item strong {
    font-size: var(--text-sm);
  }
  .achievement-item span {
    font-size: var(--text-xs);
    color: var(--text-2);
  }
  .achievement-unlocked {
    opacity: 1;
    border-color: var(--brand);
  }
  .theme-row {
    display: flex;
    gap: var(--sp-2);
    overflow: auto;
  }
  .theme-preview {
    min-width: var(--size-72);
    min-height: var(--size-72);
    border-radius: var(--r-md);
    border: var(--size-1) solid var(--border-default);
    background: var(--bg-3);
    color: var(--text-2);
    font-size: var(--text-xs);
    text-transform: capitalize;
    cursor: pointer;
  }
  .theme-preview.is-active {
    border-color: var(--brand);
    box-shadow: var(--glow-brand);
  }
  .pill-group {
    display: flex;
    background: var(--bg-2);
    border-radius: var(--r-pill);
    padding: var(--size-3);
    gap: var(--size-2);
  }
  .pill-option {
    flex: 1;
    min-height: var(--size-32);
    border-radius: var(--r-pill);
    border: none;
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--text-2);
    background: transparent;
    cursor: pointer;
    transition: all 150ms;
  }
  .pill-option.active {
    background: var(--bg-4);
    color: var(--text-1);
    box-shadow: var(--elev-1);
  }
  .timer-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sp-2);
  }
  .mode-card {
    min-height: var(--size-44);
  }
  .btn-primary,
  .btn-ghost {
    min-height: var(--btn-h);
    cursor: pointer;
  }
  .btn-primary:disabled,
  .btn-ghost:disabled {
    opacity: 0.4;
    cursor: not-allowed;
    transform: none;
  }
  .btn-primary {
    font-weight: 700;
    font-size: var(--text-sm);
    padding: var(--sp-2) var(--sp-5);
    border-radius: var(--r-md);
    box-shadow: 0 0 0 0 var(--brand-glow);
  }
  .btn-primary:hover {
    transform: translateY(calc(var(--size-2) * -1));
    box-shadow: 0 6px 20px var(--brand-glow);
    filter: brightness(1.08);
  }
  .btn-primary:active {
    transform: scale(0.96);
  }
  .btn-ghost {
    background: var(--bg-3);
    color: var(--text-2);
    border: var(--size-1) solid var(--border-default);
  }
  .btn-ghost:hover {
    background: var(--bg-4);
    border-color: var(--border-strong);
    color: var(--text-1);
  }
  .icon-only {
    min-width: var(--btn-h);
    padding-inline: var(--sp-2);
  }
  .panel-scrim {
    position: fixed;
    inset: 0;
    background: var(--glass);
    opacity: 0;
    pointer-events: none;
    transition: opacity 150ms var(--ease-out);
    z-index: 20;
  }
  .panel-scrim.is-open {
    opacity: 1;
    pointer-events: auto;
  }
  @media (min-width: 68.6875rem) {
    .panel-scrim {
      display: none !important;
    }
  }
  .onboarding-overlay {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: grid;
    place-items: center;
    padding: var(--sp-4);
    background: color-mix(in srgb, var(--bg-0) 70%, transparent);
    backdrop-filter: blur(var(--sp-2));
  }
  .onboarding-card {
    width: min(100%, 25rem);
    border-radius: var(--r-xl);
    border: var(--size-1) solid var(--border-default);
    background: var(--bg-2);
    box-shadow: var(--elev-4);
    padding: var(--sp-6);
    display: flex;
    flex-direction: column;
    gap: var(--sp-3);
    animation: slide-up 400ms var(--ease-out);
  }
  .onboard-logo {
    font-family: var(--font-mono);
    font-size: var(--text-2xl);
    color: var(--brand);
  }
  .onboarding-card h2 {
    font-size: var(--text-xl);
    color: var(--text-1);
  }
  .onboarding-card p {
    font-size: var(--text-base);
    color: var(--text-2);
  }
  .onboard-modes {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--sp-2);
  }
  .onboard-modes .btn-ghost.is-active {
    border-color: var(--brand);
    color: var(--brand);
    background: var(--brand-dim);
  }

  @media (max-width: 68.6875rem) {
    .right-panel-v2 {
      position: fixed;
      top: var(--topbar-h);
      right: 0;
      bottom: 0;
      transform: translateX(100%);
      transition: transform 180ms var(--ease-out);
    }
    .right-panel-v2.panel-open {
      transform: translateX(0);
    }
    .panel-close-row {
      display: flex;
    }
    .board-zone .ultimate-board {
      --board-max: calc(100vw - var(--left-sidebar-w) - 80px);
    }
    .board-stage-chess {
      grid-template-columns: 52px minmax(0, 1fr) 52px;
    }
  }

  @media (max-width: 47.9375rem) {
    .topbar-center,
    .brand-copy span {
      display: none;
    }
    .panel-toggle {
      display: inline-flex;
    }
    .left-sidebar {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      width: 100%;
      min-height: var(--mobile-nav-h);
      padding: var(--sp-2);
      z-index: 35;
      background: var(--bg-2);
      border-right: none;
      border-top: var(--size-1) solid var(--border-default);
    }
    .left-card {
      display: none;
    }
    .mode-nav {
      display: grid;
      grid-template-columns: repeat(6, minmax(0, 1fr));
      gap: var(--sp-1);
    }
    .mode-nav-btn {
      min-height: var(--mobile-nav-h);
      padding: var(--sp-1);
      flex-direction: column;
      justify-content: center;
      font-size: var(--text-xs);
      text-align: center;
      gap: var(--sp-1);
    }
    .board-zone {
      padding-bottom: calc(var(--mobile-nav-h) + var(--sp-3));
    }
    .player-hud {
      grid-template-columns: 1fr;
    }
    .hud-target {
      border-left: none;
      border-top: var(--size-1) solid var(--border-subtle);
    }
    .board-stage-chess {
      width: 100%;
      grid-template-columns: 1fr;
    }
    .board-stage-chess .board-wrap {
      order: 0;
    }
    .chess-bank-v2 {
      width: min(100%, calc(100vw - 32px));
      min-height: auto;
      flex-direction: row;
      justify-content: space-between;
      opacity: 1;
    }
    .chess-bank-track-v2 {
      width: 100%;
      min-height: 8px;
      height: 8px;
    }
    .chess-bank-fill-v2 {
      top: 0;
      bottom: 0;
      width: 100%;
      height: 100%;
    }
    .board-zone .ultimate-board {
      --board-max: calc(100vw - 32px);
    }
    .right-panel-v2 {
      top: auto;
      width: 100%;
      max-height: 80vh;
      border-left: none;
      border-top: var(--size-1) solid var(--border-default);
      border-top-left-radius: var(--r-xl);
      border-top-right-radius: var(--r-xl);
      transform: translateY(100%);
    }
    .right-panel-v2.panel-open {
      transform: translateY(0);
    }
    .btn-primary,
    .btn-ghost {
      min-height: var(--btn-h-mobile);
    }
    .win-modal {
      top: calc(var(--topbar-h) + var(--sp-2));
      width: min(100vw - 24px, 400px);
    }
  }

  .app {
    background: var(--bg-0);
    color: var(--text-1);
  }

  .topbar-shell {
    height: var(--topbar-h);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 20px;
    background: var(--glass);
    border-bottom: 1px solid var(--border-subtle);
    backdrop-filter: blur(16px);
    position: relative;
    z-index: 40;
    flex-shrink: 0;
  }

  .brand-block {
    gap: 12px;
  }

  .brand-mark {
    width: 32px;
    height: 28px;
    padding: 0;
    justify-content: center;
    gap: 4px;
    font-size: 14px;
  }

  .brand-copy strong {
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--text-1);
  }

  .brand-copy span {
    font-size: var(--text-xs);
    color: var(--text-3);
  }

  .topbar-center {
    gap: 8px;
    padding: 4px 14px;
    border-radius: var(--r-pill);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--text-1);
  }

  .status-symbol {
    font-family: var(--font-mono);
    font-size: 15px;
    line-height: 1;
  }

  .topbar-actions {
    gap: 8px;
  }

  .app-shell {
    position: relative;
    display: flex;
    height: calc(100vh - var(--topbar-h));
    overflow: hidden;
    padding-right: 0 !important;
    margin-right: 0 !important;
  }

  .left-sidebar {
    width: var(--left-sidebar-w);
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 0;
    padding: 0;
    background: var(--glass);
    border-right: 1px solid var(--border-subtle);
    overflow-y: auto;
  }

  .mode-nav {
    display: flex;
    flex-direction: column;
    gap: 0;
    padding: 0;
  }

  .mode-nav-btn {
    width: 100%;
    min-height: 48px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 16px;
    border: none;
    border-left: 3px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--text-2);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
  }

  .mode-nav-btn:hover {
    background: var(--bg-3);
    color: var(--text-1);
  }

  .mode-nav-btn.is-active {
    background: var(--brand-dim);
    color: var(--brand);
    border-left-color: var(--brand);
  }

  .left-divider {
    margin: 0 12px;
    border-top: 1px solid var(--border-subtle);
  }

  .left-card {
    margin: 12px;
    padding: 12px;
    border-radius: var(--r-md);
    background: var(--bg-2);
    border: 1px solid var(--border-subtle);
  }

  .quick-status-card {
    gap: 0;
  }

  .quick-status-header {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-3);
  }

  .quick-status-divider {
    margin: 10px 0 6px;
    border-top: 1px solid var(--border-subtle);
  }

  .quick-status-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .quick-status-row strong {
    color: var(--text-1);
  }

  .quick-status-turn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .hud-sym-inline {
    font-family: var(--font-mono);
    font-size: 14px;
    line-height: 1;
  }

  .quick-status-x {
    color: var(--cx) !important;
  }

  .quick-status-o {
    color: var(--co) !important;
  }

  .quick-status-draw {
    color: var(--text-3) !important;
  }

  .board-zone {
    --board-max: min(
      calc(100vh - var(--topbar-h) - 240px),
      calc(100vw - var(--left-sidebar-w) - 96px)
    );
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 16px;
    overflow: hidden;
  }

  .player-hud {
    width: min(100%, var(--board-max));
    max-width: var(--board-max);
    height: 52px;
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-areas: "current target";
    align-items: center;
    gap: 12px;
    padding: 0 16px;
    border-radius: var(--r-lg);
    border: 1px solid var(--border-subtle);
    background: var(--glass);
    overflow: visible;
  }

  .player-hud.has-timer {
    grid-template-columns: 1fr auto 1fr;
    grid-template-areas: "current timer target";
  }

  .hud-half {
    padding: 0;
    gap: 2px;
  }

  .hud-current {
    grid-area: current;
    align-items: flex-start;
  }

  .hud-target {
    grid-area: target;
    align-items: flex-end;
    text-align: right;
    border: none;
  }

  .hud-timer {
    grid-area: timer;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .hud-label {
    font-size: var(--text-xs);
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-3);
  }

  .hud-main {
    gap: 8px;
    font-size: var(--text-sm);
    font-weight: 700;
  }

  .hud-sym {
    font-family: var(--font-mono);
    font-size: 24px;
    line-height: 1;
  }

  .hud-target-main {
    justify-content: flex-end;
  }

  .arc-timer {
    width: 48px;
    height: 48px;
  }

  .board-stage {
    width: 100%;
    max-width: calc(var(--board-max) + 128px);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
  }

  .board-stage-chess {
    align-items: stretch;
  }

  .board-wrap {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .board-zone .ultimate-board {
    --board-gap: 10px;
    width: var(--board-max);
    max-width: 100%;
    aspect-ratio: 1 / 1;
    flex-shrink: 0;
    padding: 10px;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--board-gap);
    background: var(--board-bg);
    border: 1px solid var(--board-border);
    border-radius: var(--r-2xl);
    box-shadow: var(--elev-2);
  }

  .board-zone[data-player="X"] .ultimate-board {
    box-shadow:
      var(--elev-2),
      0 0 0 1.5px var(--cx),
      0 0 var(--board-glow-intensity, 32px) var(--cx-glow);
  }

  .board-zone[data-player="O"] .ultimate-board {
    box-shadow:
      var(--elev-2),
      0 0 0 1.5px var(--co),
      0 0 var(--board-glow-intensity, 32px) var(--co-glow);
  }

  .mini-board {
    container-type: inline-size;
    background: var(--bg-2);
    border: 1px solid var(--board-border);
    border-radius: var(--r-lg);
    padding: 5px;
    gap: 4px;
    position: relative;
  }

  .mini-active {
    border-color: var(--brand);
    box-shadow:
      0 0 0 1px var(--brand),
      0 0 14px var(--brand-glow);
    transform: scale(1.01);
    z-index: 2;
    animation: none;
  }

  .board-zone[data-player="X"] .mini-active {
    border-color: var(--cx);
    box-shadow:
      0 0 0 1px var(--cx),
      0 0 14px var(--cx-glow);
  }

  .board-zone[data-player="O"] .mini-active {
    border-color: var(--co);
    box-shadow:
      0 0 0 1px var(--co),
      0 0 14px var(--co-glow);
  }

  .mini-inactive {
    opacity: 0.35;
    filter: grayscale(0.7);
    transition:
      opacity 200ms ease,
      filter 200ms ease;
  }

  .mini-board-status {
    position: absolute;
    top: 4px;
    left: 50%;
    transform: translateX(-50%);
    padding: 2px 8px;
    border-radius: var(--r-pill);
    background: rgba(61, 174, 255, 0.18);
    border: 1px solid rgba(61, 174, 255, 0.32);
    color: var(--brand);
    font-size: var(--text-xs);
    font-weight: 700;
    letter-spacing: 0.06em;
    pointer-events: none;
    z-index: 8;
    white-space: nowrap;
  }

  .board-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    border-radius: calc(var(--r-lg) - 1px);
    backdrop-filter: blur(3px);
    pointer-events: none;
    z-index: 5;
    animation: overlay-in 380ms var(--ease-spring);
  }

  .ov-x {
    background: hsla(34, 90%, 50%, 0.13);
    border: 2px solid var(--cx);
  }

  .ov-o {
    background: hsla(204, 88%, 50%, 0.13);
    border: 2px solid var(--co);
  }

  .ov-draw {
    background: rgba(255, 255, 255, 0.04);
    border: 2px solid var(--text-3);
  }

  .board-overlay-sym {
    font-family: var(--font-mono);
    font-weight: 800;
    font-size: clamp(28px, 11cqi, 64px);
    line-height: 1;
  }

  .cell {
    border: 1px solid var(--cell-border);
    background: var(--cell-bg);
  }

  .cell-sym {
    font-family: var(--font-mono);
    font-weight: 800;
    font-size: clamp(16px, 5.5cqi, 42px);
    line-height: 1;
  }

  .sym-x {
    color: var(--cx);
    text-shadow: 0 0 12px var(--cx-glow);
  }

  .sym-o {
    color: var(--co);
    text-shadow: 0 0 12px var(--co-glow);
  }

  .cell-ghost {
    opacity: 0.35;
  }

  .thinking-dot {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    z-index: 2;
  }

  .thinking-dot::after {
    content: "";
    width: clamp(6px, 1.8cqi, 12px);
    height: clamp(6px, 1.8cqi, 12px);
    border-radius: 50%;
    background: var(--co);
    opacity: 0.6;
    box-shadow: 0 0 8px var(--co-glow);
    animation: think-pulse 400ms ease-in-out calc(var(--rank, 0) * 120ms)
      infinite alternate;
  }

  .cell-error {
    animation: cell-shake 240ms ease-out;
    border-color: var(--danger) !important;
  }

  .cell-tooltip {
    display: none !important;
  }

  .cell-tooltip-bubble {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 200;
    background: var(--danger);
    color: #fff;
    font-size: var(--text-xs);
    border-radius: var(--r-sm);
    padding: 4px 10px;
    white-space: nowrap;
    pointer-events: none;
    box-shadow: var(--elev-2);
    animation: tooltip-in 120ms var(--ease-out);
  }

  .chess-bank-v2 {
    width: 52px;
    min-height: var(--board-max);
    padding: 8px 4px;
    border-radius: var(--r-lg);
    border: 1px solid var(--border-subtle);
    background: var(--glass);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    opacity: 0.4;
    transition:
      opacity var(--dur-base) var(--ease-out),
      border-color var(--dur-base) var(--ease-out),
      box-shadow var(--dur-base) var(--ease-out);
  }

  .chess-bank-v2.is-active {
    opacity: 1;
  }

  .chess-bank-x.is-active {
    border-color: var(--cx);
    box-shadow: 0 0 18px var(--cx-glow);
  }

  .chess-bank-o.is-active {
    border-color: var(--co);
    box-shadow: 0 0 18px var(--co-glow);
  }

  .chess-bank-v2.is-low {
    border-color: var(--danger);
    animation: bank-low-pulse 0.6s ease-in-out infinite alternate;
  }

  .chess-bank-player {
    font-size: 28px;
    line-height: 1;
  }

  .chess-bank-track-v2 {
    position: relative;
    flex: 1;
    width: 8px;
    min-height: 100%;
    border-radius: var(--r-pill);
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }

  .chess-bank-fill-v2 {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 100%;
    border-radius: inherit;
    transition: height 120ms linear, width 120ms linear;
  }

  .chess-bank-x .chess-bank-fill-v2 {
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.12), var(--cx));
  }

  .chess-bank-o .chess-bank-fill-v2 {
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.12), var(--co));
  }

  .chess-bank-time-v2 {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    color: var(--text-1);
  }

  .right-panel-v2 {
    position: fixed;
    top: var(--topbar-h);
    right: 0;
    bottom: 0;
    width: var(--right-panel-w);
    background: var(--glass);
    border-left: 1px solid var(--border-subtle);
    backdrop-filter: blur(16px);
    display: flex;
    flex-direction: column;
    z-index: 25;
    transform: translateX(100%);
    transition: transform 280ms var(--ease-out);
  }

  .right-panel-v2.panel-open {
    transform: translateX(0);
  }

  .panel-close-row {
    display: flex;
    justify-content: flex-end;
    padding: 8px 8px 0;
  }

  .panel-tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
    padding: 8px;
    border-bottom: 1px solid var(--border-subtle);
  }

  .panel-tab {
    min-height: var(--panel-tab-h);
    border-radius: var(--r-md);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    color: var(--text-2);
    font-size: var(--text-xs);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    cursor: pointer;
  }

  .panel-tab.is-active {
    background: var(--brand-dim);
    color: var(--brand);
    border-color: var(--brand);
  }

  .panel-content {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 12px;
  }

  .panel-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .panel-group-header {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--text-3);
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border-subtle);
  }

  .settings-stack {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .settings-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding-top: 14px;
    border-top: 1px solid var(--border-subtle);
  }

  .settings-section:first-child {
    border-top: none;
    padding-top: 0;
  }

  .section-header {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 2px;
    font-size: var(--text-xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: var(--text-3);
  }

  .settings-section label {
    display: block;
    margin-bottom: 2px;
    font-size: var(--text-xs);
    color: var(--text-2);
  }

  .input-wrap {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    background: var(--bg-3);
    border: 1px solid var(--border-default);
    border-radius: var(--r-md);
    transition: all .2s ease-in-out;
  }

  .input-x {
    border-left: 3px solid var(--cx);
  }

  .input-o {
    border-left: 3px solid var(--co);
  }

  .input-wrap input {
    flex: 1;
    background: transparent;
    border: none;
    padding: 0;
    font-size: var(--text-sm);
    color: var(--text-1);
    outline: none;
  }

  .input-wrap input:focus {
    outline: none !important;
    border: none !important;
    box-shadow: none !important;
  }

  .input-wrap:focus-within {
    border-color: var(--brand);
    box-shadow: 0 0 0 1px var(--brand);
  }

  .meta-count {
    font-size: var(--text-xs);
    color: var(--text-3);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .meta-copy {
    font-size: var(--text-xs);
    color: var(--text-3);
    line-height: 1.5;
    margin-top: -4px;
  }

  .pill-group {
    display: flex;
    background: var(--bg-2);
    border-radius: var(--r-pill);
    padding: 3px;
    gap: 2px;
  }

  .pill-option {
    flex: 1;
    height: 30px;
    min-height: 30px;
    border: none;
    border-radius: var(--r-pill);
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-2);
    background: transparent;
    cursor: pointer;
    transition: all 150ms;
    white-space: nowrap;
  }

  .pill-option.active {
    background: var(--bg-4);
    color: var(--text-1);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.22);
  }

  .timer-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .mode-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 12px 8px;
    min-height: 80px;
    border-radius: var(--r-md);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    cursor: pointer;
    transition: all 150ms;
  }

  .mode-card.mode-active {
    border-color: var(--brand);
    background: var(--brand-dim);
    box-shadow: 0 0 0 1px var(--brand);
  }

  .mode-card span {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-2);
  }

  .mode-card.mode-active span {
    color: var(--brand);
  }

  .theme-row {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    padding-bottom: 4px;
  }

  .theme-preview {
    flex-shrink: 0;
    width: 64px;
    height: 64px;
    border-radius: var(--r-md);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    transition: all 150ms;
    text-transform: capitalize;
  }

  .theme-preview.is-active {
    border-color: var(--brand);
    box-shadow: 0 0 0 1px var(--brand);
  }

  .theme-preview-board {
    width: 28px;
    height: 28px;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px;
    padding: 2px;
    border-radius: 8px;
    background: var(--theme-board);
  }

  .theme-preview-cell {
    display: grid;
    place-items: center;
    border-radius: 3px;
    background: var(--theme-cell);
    font-family: var(--font-mono);
    font-size: 9px;
    line-height: 1;
  }

  .theme-preview-cell.is-preview-x::before {
    content: "✕";
    color: var(--theme-cx);
  }

  .theme-preview-cell.is-preview-o::before {
    content: "○";
    color: var(--theme-co);
  }

  .theme-preview-label {
    font-size: var(--text-xs);
    color: var(--text-2);
  }

  .btn-toggle-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 10px;
    min-height: 44px;
    border-radius: var(--r-md);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    color: var(--text-2);
    cursor: pointer;
    font-size: var(--text-sm);
    font-weight: 600;
    text-align: left;
    transition: all var(--dur-base) var(--ease-out);
  }

  .btn-toggle-row:hover {
    background: var(--bg-4);
    border-color: var(--border-strong);
    color: var(--text-1);
  }

  .toggle-pill {
    display: inline-block;
    width: 32px;
    height: 18px;
    margin-left: auto;
    border-radius: var(--r-pill);
    background: var(--bg-2);
    border: 1px solid var(--border-default);
    position: relative;
    flex-shrink: 0;
    transition: background 180ms, border-color 180ms;
  }

  .toggle-pill::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--text-3);
    transition:
      transform 180ms var(--ease-out),
      background 180ms;
  }

  .toggle-pill.toggle-on {
    background: var(--brand-dim);
    border-color: var(--brand);
  }

  .toggle-pill.toggle-on::after {
    transform: translateX(14px);
    background: var(--brand);
  }

  .inline-actions {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .inline-actions > * {
    flex: 1;
  }

  .btn-mini-inline {
    margin-left: auto;
    padding: 0 8px;
    min-height: 24px;
    font-size: 10px;
  }

  .commentary-add-btn {
    flex-shrink: 0;
    min-width: 60px;
  }

  .drop-zone {
    border: 1.5px dashed var(--border-default);
    border-radius: var(--r-md);
    padding: 4px;
    transition:
      border-color 150ms,
      background 150ms;
  }

  .drop-zone.drag-active {
    border-color: var(--brand);
    background: var(--brand-dim);
  }

  .drop-zone textarea {
    min-height: 92px;
    resize: vertical;
  }

  .import-error {
    margin-top: 4px;
    padding: 4px 6px;
    font-size: var(--text-xs);
    color: var(--danger);
  }

  .commentary-list,
  .activity-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 140px;
    overflow-y: auto;
  }

  .commentary-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
    border-radius: var(--r-sm);
    background: var(--bg-3);
    border: 1px solid var(--border-subtle);
  }

  .commentary-move {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-3);
  }

  .commentary-note {
    font-size: var(--text-sm);
    color: var(--text-1);
  }

  .swiss-table {
    border-radius: var(--r-md);
    border: 1px solid var(--border-subtle);
    overflow: hidden;
  }

  .swiss-header {
    display: grid;
    grid-template-columns: 1fr repeat(4, 32px);
    gap: 4px;
    padding: 6px 10px;
    background: var(--bg-2);
    font-size: var(--text-xs);
    font-weight: 700;
    color: var(--text-3);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  .swiss-row {
    display: grid;
    grid-template-columns: 1fr repeat(4, 32px);
    gap: 4px;
    padding: 7px 10px;
    font-size: var(--text-sm);
    color: var(--text-2);
    border-top: 1px solid var(--border-subtle);
    transition: background 150ms;
  }

  .swiss-row:hover {
    background: var(--bg-3);
  }

  .swiss-leader {
    color: var(--text-1);
    background: var(--brand-dim);
  }

  .swiss-leader strong {
    color: var(--brand);
  }

  .activity-item {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-xs);
    color: var(--text-2);
  }

  .activity-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text-3);
    flex-shrink: 0;
  }

  .dot-online {
    background: var(--success);
    box-shadow: 0 0 6px var(--win-glow);
  }

  .activity-name {
    font-weight: 600;
    color: var(--text-1);
  }

  .activity-event {
    flex: 1;
  }

  .activity-time {
    color: var(--text-3);
    white-space: nowrap;
  }

  .reaction-layer {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: var(--r-2xl);
    pointer-events: none;
  }

  .reaction-float {
    position: absolute;
    left: var(--rx);
    top: var(--ry);
    font-size: 28px;
    user-select: none;
    pointer-events: none;
    filter: drop-shadow(0 2px 8px rgba(0, 0, 0, 0.3));
    animation: reaction-rise 2.2s var(--ease-out) forwards;
  }

  .reaction-bar {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    padding: 8px 12px;
    border-radius: var(--r-xl);
    background: var(--glass);
    border: 1px solid var(--border-subtle);
  }

  .reaction-btn {
    width: 44px;
    height: 44px;
    border-radius: var(--r-md);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 22px;
    cursor: pointer;
    transition: all 120ms var(--ease-out);
  }

  .reaction-btn:hover {
    transform: scale(1.15);
    background: var(--bg-4);
  }

  .reaction-btn:active {
    transform: scale(0.92);
  }

  .reaction-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .heatmap-gradient-bar {
    flex: 1;
    height: 6px;
    border-radius: var(--r-pill);
    background: linear-gradient(
      90deg,
      rgba(255, 140, 0, 0.05),
      rgba(255, 140, 0, 0.7)
    );
    border: 1px solid var(--border-subtle);
  }

  .cell-heat {
    background: color-mix(in srgb, #ff8c00 calc(var(--heat) * 55%), var(--cell-bg))
      !important;
  }

  .cell-heat::after {
    content: none !important;
    display: none !important;
  }

  .offline-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border-radius: var(--r-pill);
    background: rgba(255, 77, 94, 0.15);
    border: 1px solid rgba(255, 77, 94, 0.35);
    color: var(--danger);
    font-size: var(--text-xs);
    font-weight: 700;
  }

  .install-sidebar-btn {
    display: flex;
    align-items: center;
    gap: 8px;
    width: calc(100% - 16px);
    margin: 8px 8px 0;
    padding: 8px 12px;
    border-radius: var(--r-md);
    border: 1px solid var(--brand);
    background: var(--brand-dim);
    color: var(--brand);
    font-size: var(--text-xs);
    font-weight: 700;
    cursor: pointer;
    transition: all var(--dur-base) var(--ease-out);
  }

  .install-sidebar-btn:hover {
    background: var(--brand);
    color: #020e1a;
  }

  .atlas-autopsy {
    width: 100%;
    border-radius: var(--r-md);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    overflow: hidden;
  }

  .atlas-autopsy summary {
    padding: 10px 14px;
    font-size: var(--text-xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-3);
    cursor: pointer;
    list-style: none;
    user-select: none;
  }

  .atlas-autopsy summary::-webkit-details-marker {
    display: none;
  }

  .atlas-autopsy[open] summary {
    border-bottom: 1px solid var(--border-subtle);
  }

  .autopsy-body {
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .autopsy-row {
    display: flex;
    justify-content: space-between;
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .autopsy-row strong {
    color: var(--text-1);
  }

  .autopsy-summary {
    margin-top: 4px;
    padding-top: 8px;
    border-top: 1px solid var(--border-subtle);
    font-size: var(--text-xs);
    color: var(--text-3);
    line-height: 1.6;
  }

  .achievement-toast {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%) translateY(120%);
    z-index: 210;
    display: flex;
    align-items: center;
    gap: 14px;
    width: min(400px, calc(100vw - 32px));
    padding: 14px 18px;
    border-radius: var(--r-xl);
    background: var(--glass);
    border: 1.5px solid rgba(245, 185, 85, 0.55);
    box-shadow:
      0 8px 40px rgba(0, 0, 0, 0.36),
      0 0 0 1px rgba(245, 185, 85, 0.22);
    backdrop-filter: blur(20px);
    overflow: hidden;
    transition:
      transform 320ms var(--ease-spring),
      opacity 300ms ease;
    opacity: 0;
    pointer-events: none;
  }

  .achievement-toast-visible {
    transform: translateX(-50%) translateY(0);
    opacity: 1;
    pointer-events: auto;
  }

  .achievement-toast-shimmer {
    position: absolute;
    inset: 0;
    background: linear-gradient(
      105deg,
      transparent 20%,
      rgba(255, 255, 255, 0.08) 50%,
      transparent 80%
    );
    background-size: 200% 200%;
    animation: shimmer-move 2.8s linear infinite;
    pointer-events: none;
  }

  .achievement-toast-icon {
    flex-shrink: 0;
    width: 52px;
    height: 52px;
    border-radius: 50%;
    background: rgba(245, 185, 85, 0.15);
    border: 1.5px solid rgba(245, 185, 85, 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #f5b955;
    box-shadow: 0 0 18px rgba(245, 185, 85, 0.3);
  }

  .achievement-toast-body {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .achievement-toast-label {
    font-size: var(--text-xs);
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: #f5b955;
    font-weight: 700;
  }

  .achievement-toast-name {
    font-size: var(--text-md);
    font-weight: 800;
    color: var(--text-1);
    line-height: 1.2;
  }

  .achievement-toast-desc {
    font-size: var(--text-xs);
    color: var(--text-2);
    line-height: 1.4;
  }

  .achievement-toast-share {
    flex-shrink: 0;
    width: 36px;
    height: 36px;
    border-radius: var(--r-md);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    color: var(--text-2);
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: all var(--dur-base) var(--ease-out);
  }

  .achievement-toast-share:hover {
    background: var(--bg-4);
    color: var(--text-1);
  }

  .share-qr {
    position: fixed;
    bottom: 80px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 150;
  }

  .kbd-grid {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 8px 16px;
    align-items: center;
  }

  .kbd-key {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 4px 8px;
    border-radius: var(--r-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-3);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-1);
    white-space: nowrap;
    box-shadow: 0 2px 0 var(--border-strong);
  }

  .kbd-desc {
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .timeline-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 160px;
    overflow-y: auto;
  }

  .timeline-item,
  .row-item,
  .history-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: var(--r-sm);
    background: var(--bg-3);
    border: 1px solid var(--border-subtle);
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .timeline-item {
    font-size: var(--text-xs);
  }

  .timeline-index {
    min-width: 28px;
    color: var(--text-3);
  }

  .timeline-symbol {
    font-family: var(--font-mono);
    font-size: 14px;
  }

  .timeline-coord {
    color: var(--text-3);
  }

  .empty-copy {
    padding: 8px;
    font-size: var(--text-sm);
    color: var(--text-3);
  }

  .history-list,
  .chat-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .chat-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 12px;
    border-radius: var(--r-md);
    background: var(--bg-3);
    border: 1px solid var(--border-subtle);
  }

  .chat-compose {
    display: flex;
    gap: 8px;
  }

  .chat-compose input {
    flex: 1;
    min-width: 0;
    padding: 10px 12px;
    border-radius: var(--r-md);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    color: var(--text-1);
  }

  .hist-mode-chip {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: var(--r-pill);
    background: var(--brand-dim);
    border: 1px solid var(--border-default);
    color: var(--brand);
    font-size: var(--text-xs);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 24px 12px;
    border-radius: var(--r-md);
    border: 1px dashed var(--border-default);
    color: var(--text-3);
    text-align: center;
  }

  .achievement-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
  }

  .achievement-item {
    padding: 10px;
    border-radius: var(--r-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-3);
    opacity: 0.45;
    display: flex;
    gap: 8px;
    align-items: flex-start;
  }

  .achievement-unlocked {
    opacity: 1;
    border-color: rgba(245, 185, 85, 0.6);
  }

  .btn-primary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 16px;
    min-height: var(--btn-h);
    border-radius: var(--r-md);
    border: none;
    background: var(--brand);
    color: #020e1a;
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    font-weight: 700;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    box-shadow: 0 0 0 0 var(--brand-glow);
    transition: all var(--dur-base) var(--ease-out);
  }

  .btn-primary:hover {
    transform: translateY(-1px);
    box-shadow: 0 4px 16px var(--brand-glow);
    filter: brightness(1.08);
  }

  .btn-primary:active {
    transform: scale(0.97);
    transition-duration: 80ms;
  }

  .btn-primary:disabled {
    opacity: 0.4;
    cursor: not-allowed;
    transform: none;
    box-shadow: none;
  }

  .btn-ghost {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 12px;
    min-height: var(--btn-h);
    border-radius: var(--r-md);
    border: 1px solid var(--border-default);
    background: var(--bg-3);
    color: var(--text-2);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
    transition: all var(--dur-base) var(--ease-out);
  }

  .btn-ghost:hover {
    background: var(--bg-4);
    border-color: var(--border-strong);
    color: var(--text-1);
    transform: translateY(-1px);
  }

  .btn-ghost:active {
    transform: scale(0.97);
    transition-duration: 80ms;
  }

  .btn-ghost:disabled {
    opacity: 0.35;
    cursor: not-allowed;
    transform: none;
  }

  .btn-full {
    width: 100%;
  }

  .icon-only {
    width: var(--btn-h);
    padding: 0;
  }

  .panel-scrim {
    position: fixed;
    inset: 0;
    z-index: 24;
    background: rgba(0, 0, 0, 0.45);
    opacity: 0;
    pointer-events: none;
    transition: opacity 280ms var(--ease-out);
  }

  .onboarding-overlay {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgba(2, 5, 9, 0.72);
    backdrop-filter: blur(12px);
  }

  .onboarding-card {
    width: min(100%, 380px);
    padding: 32px 28px;
    border-radius: var(--r-xl);
    border: 1px solid var(--border-default);
    background: var(--bg-2);
    display: flex;
    flex-direction: column;
    gap: 16px;
    box-shadow: var(--elev-4);
    animation: slide-up 400ms var(--ease-out);
  }

  .onboard-logo {
    font-family: var(--font-mono);
    font-size: 32px;
    color: var(--brand);
  }

  .onboarding-card h2 {
    margin: 0;
    font-size: var(--text-xl);
    font-weight: 800;
    color: var(--text-1);
  }

  .onboarding-card p {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .onboard-modes {
    display: grid;
    gap: 8px;
  }

  .win-backdrop {
    position: fixed;
    inset: 0;
    z-index: 55;
    background: linear-gradient(
      180deg,
      rgba(2, 5, 9, 0.82) 0%,
      rgba(2, 5, 9, 0.18) 38%,
      rgba(2, 5, 9, 0) 62%
    );
    backdrop-filter: blur(4px);
    pointer-events: none;
  }

  .confetti-canvas {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 57;
  }

  .win-modal {
    position: fixed;
    top: calc(var(--topbar-h) + 16px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 60;
    width: min(380px, calc(100vw - 32px));
    padding: 28px 24px;
    border-radius: var(--r-xl);
    border: 1px solid var(--border-strong);
    background: var(--glass);
    box-shadow: var(--elev-4);
    backdrop-filter: blur(24px);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    text-align: center;
    animation: win-rise 400ms var(--ease-spring) both;
    pointer-events: auto;
  }

  .win-sym-wrap {
    width: 80px;
    height: 80px;
  }

  .win-title {
    font-size: var(--text-xl);
    font-weight: 800;
  }

  .win-sub {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .win-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    justify-content: center;
    width: 100%;
  }

  .toast-zone {
    position: fixed;
    right: 20px;
    bottom: 20px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 200;
    pointer-events: none;
  }

  .toast {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 16px;
    max-width: 300px;
    border-radius: var(--r-md);
    border: 1px solid var(--border-strong);
    background: var(--glass);
    box-shadow: var(--elev-3);
    backdrop-filter: blur(16px);
    pointer-events: auto;
    animation: toast-in 280ms var(--ease-spring);
  }

  .toast::after {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: var(--brand);
    transform-origin: left;
    animation: toast-progress var(--toast-duration) linear forwards;
  }

  .toast.toast-persistent::after {
    display: none;
  }

  @media (max-width: 68.6875rem) {
    .panel-scrim.is-open {
      opacity: 1;
      pointer-events: auto;
    }
  }

  @media (min-width: 68.6875rem) {
    .panel-scrim {
      display: none !important;
    }
  }

  @media (max-width: 47.9375rem) {
    .left-sidebar {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      width: 100%;
      height: var(--mobile-nav-h);
      flex-direction: row;
      border-right: none;
      border-top: 1px solid var(--border-default);
      z-index: 35;
      padding: 0;
    }

    .left-divider,
    .left-card {
      display: none;
    }

    .mode-nav {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      height: 100%;
      width: 100%;
    }

    .mode-nav-btn {
      min-height: auto;
      flex-direction: column;
      justify-content: center;
      gap: 4px;
      padding: 8px 4px;
      font-size: 9px;
      border: none;
      border-top: 3px solid transparent;
    }

    .mode-nav-btn.is-active {
      border-left-color: transparent;
      border-top-color: var(--brand);
    }

    .board-zone {
      --board-max: min(
        calc(100vh - var(--topbar-h) - var(--mobile-nav-h) - 160px),
        calc(100vw - 32px)
      );
      padding-bottom: calc(var(--mobile-nav-h) + 12px);
    }

    .player-hud,
    .player-hud.has-timer {
      height: auto;
      padding: 8px 12px;
      grid-template-columns: 1fr 1fr;
      grid-template-areas: "current target";
    }

    .player-hud.has-timer {
      grid-template-areas:
        "current target"
        "timer timer";
    }

    .hud-target {
      align-items: flex-end;
    }

    .board-stage {
      flex-direction: column;
    }

    .board-stage-chess {
      align-items: center;
    }

    .board-stage-chess .chess-bank-v2:first-child {
      order: -1;
    }

    .chess-bank-v2 {
      width: min(100%, var(--board-max));
      min-height: auto;
      flex-direction: row;
      justify-content: space-between;
      gap: 8px;
      opacity: 1;
    }

    .chess-bank-track-v2 {
      width: 100%;
      min-height: 8px;
      height: 8px;
    }

    .chess-bank-fill-v2 {
      top: 0;
      bottom: 0;
      width: 100%;
      height: 100%;
    }

    .right-panel-v2 {
      top: auto;
      left: 0;
      right: 0;
      bottom: var(--mobile-nav-h);
      width: 100%;
      max-height: 80vh;
      border-left: none;
      border-top: 1px solid var(--border-default);
      border-radius: var(--r-xl) var(--r-xl) 0 0;
      transform: translateY(100%);
    }

    .right-panel-v2.panel-open {
      transform: translateY(0);
    }

    .btn-primary,
    .btn-ghost {
      min-height: var(--btn-h-mobile);
    }

    .pill-option,
    .panel-tab {
      min-height: 44px;
    }

    .mode-card {
      min-height: 56px;
    }

    .reaction-btn {
      width: 52px;
      height: 52px;
      font-size: 26px;
    }
  }

  @media (max-width: 29.9375rem) {
    .topbar-center,
    .brand-copy span,
    .hud-timer {
      display: none;
    }
  }

  @keyframes cell-pop {
    0% {
      transform: scale(0) rotate(-10deg);
      opacity: 0;
    }
    55% {
      transform: scale(1.18) rotate(2deg);
      opacity: 1;
    }
    75% {
      transform: scale(0.95) rotate(-1deg);
    }
    100% {
      transform: scale(1) rotate(0);
      opacity: 1;
    }
  }

  @keyframes overlay-in {
    0% {
      transform: scale(0.2);
      opacity: 0;
    }
    60% {
      transform: scale(1.06);
      opacity: 1;
    }
    100% {
      transform: scale(1);
      opacity: 1;
    }
  }

  @keyframes slide-up {
    from {
      opacity: 0;
      transform: translateY(20px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @keyframes fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateX(28px) scale(0.94);
    }
    to {
      opacity: 1;
      transform: none;
    }
  }

  @keyframes ripple-out {
    to {
      transform: scale(3);
      opacity: 0;
    }
  }

  @keyframes strike-draw {
    from {
      transform: scaleX(0);
    }
    to {
      transform: scaleX(1);
    }
  }

  @keyframes strike-draw-y {
    from {
      transform: scaleY(0);
    }
    to {
      transform: scaleY(1);
    }
  }

  @keyframes board-pulse {
    from {
      box-shadow: 0 0 8px var(--pulse-color);
    }
    to {
      box-shadow: 0 0 20px var(--pulse-color);
    }
  }

  @keyframes arc-pulse {
    0%,
    100% {
      transform: scale(1);
    }
    50% {
      transform: scale(1.07);
    }
  }

  @keyframes shimmer-move {
    0% {
      background-position: -200% 0%;
    }
    100% {
      background-position: 200% 0%;
    }
  }

  @keyframes reaction-rise {
    0% {
      transform: translateY(0) scale(0.5);
      opacity: 0;
    }
    15% {
      transform: translateY(-8px) scale(1.2);
      opacity: 1;
    }
    70% {
      opacity: 1;
    }
    100% {
      transform: translateY(-80px) scale(0.9);
      opacity: 0;
    }
  }

  @keyframes bank-low-pulse {
    from {
      box-shadow: none;
    }
    to {
      box-shadow: 0 0 16px rgba(255, 77, 94, 0.5);
    }
  }

  @keyframes tooltip-in {
    from {
      opacity: 0;
      transform: translate(-50%, calc(-100% + 4px));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .cursor-light {
      display: none;
    }

    .orb {
      animation: none;
    }

    .cell-x,
    .cell-o {
      animation: none;
    }

    .board-overlay {
      animation: none;
    }

    .cell-error {
      animation: none;
      border-color: var(--danger) !important;
    }

    .achievement-toast {
      transition: opacity 50ms ease;
    }

    .reaction-float {
      animation: none;
      opacity: 0;
    }

    .mini-active {
      animation: none;
      transform: none;
    }
  }
</style>
