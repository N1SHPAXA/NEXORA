import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  FlipVertical2,
  History,
  Infinity as InfinityIcon,
  MessageSquare,
  Mic,
  MicOff,
  Microscope,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Swords,
  Trophy,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  applyMove,
  buildPgn,
  createInitialChessState,
  evaluateTerminalState,
  fenToState,
  getCapturedAndMaterial,
  getPositionKey,
  isInCheck,
  PIECE_VALUES,
  stateToFen,
  toAlgebraic,
  type ChessMoveRecord,
  type ChessState,
  type Color,
  type Move,
} from '../../../shared/chessRules';
import {
  ALL_BRAWL_OPPONENTS,
  FAMOUS_BRAWL_MATCHUPS,
  getBrawlCharacterIdentity,
} from '../../data/brawlPersonalities';
import { formatBotRating, getBotById, INFINIT_ENTITY, isInfinitBot } from '../../data/chessBots';
import { brawlAudio } from '../../engine/brawlAudio';
import { brawlEngine } from '../../engine/brawlEngineClient';
import { stockfishService } from '../../engine/stockfishService';
import {
  generateBrawlLiveCommentary,
  generateDynamicBrawlDialogue,
  synthesizeCharacterVoice,
} from '../../services/brawlAiService';
import {
  canBoardExecuteAutonomous,
  disconnectBoardController,
  getAutonomousBoardSnapshot,
  pauseAutonomousControl,
  registerBoardCleanup,
  requestBoardControl,
  resumeAutonomousControl,
  setAutonomousActivityStatus,
  setAutonomousSpeedMs,
  takeBackBoardControl,
  useAutonomousBoardControl,
} from '../../services/autonomousBoardController';
import { useChessPreferences } from '../../services/chessPreferences';
import {
  NO_TIME_CONTROL,
  TIMED_CHESS_CONTROLS,
  type BrawlAudioSettings,
  type BrawlChatMessage,
  type BrawlCommentaryEntry,
  type BrawlCompletedGameRecord,
  type BrawlSideConfig,
  type BrawlTournamentMatch,
  type ChessBotProfile,
  type InfinitCapabilities,
} from '../../types/chess';
import { AutonomousControlBar } from '../AutonomousControlBar';
import { useToast } from '../ToastContext';
import { BotAvatarSvg } from './BotAvatarSvg';
import { BrawlAudioMixer } from './BrawlAudioMixer';
import { BrawlTournamentPanel, type ActiveTournamentPlan } from './BrawlTournamentPanel';
import { ChessBoardView } from './ChessBoardView';
import { InfinitEmblemSvg } from './InfinitEmblemSvg';
import { InMatchBotSwitcherModal } from './InMatchBotSwitcherModal';

interface Props {
  initialWhiteBotId?: string | null;
  initialBlackBotId?: string | null;
  initialFen?: string | null;
  onAnalyzePgn: (pgn: string, title?: string) => void;
  onOpenInfinitAnalysis: (pgnOrFen: string, title?: string) => void;
  onBackToChessHome?: () => void;
}

type BrawlViewTab = 'arena' | 'tournament' | 'archives';
type RightFeedTab = 'chat' | 'commentary' | 'moves';
type BattleStatus = 'IDLE' | 'RUNNING' | 'PAUSED' | 'FINISHED';
type GameSpeed = 0.5 | 1 | 2 | 'turbo';

const STANDARD_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const PRESET_POSITIONS: Array<{ id: string; label: string; fen: string }> = [
  { id: 'standard', label: 'Standard Start', fen: STANDARD_FEN },
  {
    id: 'najdorf',
    label: 'Sicilian Najdorf Clash',
    fen: 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6',
  },
  {
    id: 'kings_indian',
    label: 'King’s Indian Tension',
    fen: 'rnbq1rk1/ppp1ppbp/3p1np1/8/2PPP3/2N2N2/PP2BPPP/R1BQK2R w KQ - 4 6',
  },
  {
    id: 'lucena',
    label: 'Endgame Test (Queen + Rook)',
    fen: '4r1k1/1p3pp1/p1p4p/8/P2P4/2P2Q2/1P3PPP/4R1K1 w - - 0 26',
  },
];

const BRAWL_TIME_OPTIONS = [
  NO_TIME_CONTROL,
  TIMED_CHESS_CONTROLS[0], // 1+0
  TIMED_CHESS_CONTROLS[2], // 3+0
  TIMED_CHESS_CONTROLS[3], // 3+2
  TIMED_CHESS_CONTROLS[4], // 5+0
  TIMED_CHESS_CONTROLS[6], // 10+0
  TIMED_CHESS_CONTROLS[8], // 15+10
];

function formatClockMs(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = Math.ceil(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (clamped < 10_000 && clamped > 0) {
    return `${mins}:${secs.toString().padStart(2, '0')}.${Math.floor((clamped % 1000) / 100)}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatEvalText(scoreCp: number | null, mateIn: number | null): string {
  if (mateIn !== null && mateIn !== 0) {
    return mateIn > 0 ? `#${mateIn}` : `-#${Math.abs(mateIn)}`;
  }
  if (scoreCp === null) return '0.00';
  const pawns = scoreCp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

function evalToWhitePercent(scoreCp: number | null, mateIn: number | null): number {
  if (mateIn !== null && mateIn !== 0) {
    return mateIn > 0 ? 97 : 3;
  }
  if (scoreCp === null) return 50;
  const clamped = Math.max(-1000, Math.min(1000, scoreCp));
  return Math.max(4, Math.min(96, 50 + (clamped / 1000) * 46));
}

function describeMaterialForPrompt(board: ChessState['board']): string {
  const mat = getCapturedAndMaterial(board);
  if (mat.whiteAdvantage === 0) return 'Material is equal.';
  if (mat.whiteAdvantage > 0) return `White leads by +${mat.whiteAdvantage} pawn-units of material.`;
  return `Black leads by +${Math.abs(mat.whiteAdvantage)} pawn-units of material.`;
}

function describeStandingForSpeaker(
  speakerColor: Color,
  scoreCp: number | null,
  mateIn: number | null
): string {
  if (mateIn !== null && mateIn !== 0) {
    const whiteWinning = mateIn > 0;
    if ((speakerColor === 'w' && whiteWinning) || (speakerColor === 'b' && !whiteWinning)) {
      return `Speaker has forced checkmate in ${Math.abs(mateIn)} moves.`;
    }
    return `Speaker is facing forced checkmate in ${Math.abs(mateIn)} moves.`;
  }
  const cp = scoreCp ?? 0;
  const speakerCp = speakerColor === 'w' ? cp : -cp;
  if (speakerCp >= 300) return 'Speaker holds a decisive winning advantage.';
  if (speakerCp >= 110) return 'Speaker holds a clear advantage.';
  if (speakerCp <= -300) return 'Speaker is under heavy pressure in a losing position.';
  if (speakerCp <= -110) return 'Speaker is slightly worse and defending.';
  return 'Position is sharp and roughly balanced.';
}

function getGamePhase(
  board: ChessState['board'],
  ply: number,
  terminationOver: boolean,
  winnerColor: Color | null
): 'opening' | 'middlegame' | 'endgame' | 'checkmate' | 'draw' {
  if (terminationOver) {
    return winnerColor ? 'checkmate' : 'draw';
  }
  if (ply <= 14) return 'opening';
  let nonKingTotal = 0;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.type !== 'k' && p.type !== 'p') {
        nonKingTotal += PIECE_VALUES[p.type];
      }
    }
  }
  return nonKingTotal <= 2600 ? 'endgame' : 'middlegame';
}

function formatVoiceHierarchyBadge(hierarchy: string): string {
  switch (hierarchy) {
    case 'beginner':
      return 'Light · Bright Voice';
    case 'intermediate':
      return 'Balanced · Analytical Voice';
    case 'advanced':
      return 'Deep · Assertive Voice';
    case 'grandmaster':
      return 'Deep · Bass Resonance';
    case 'infinit':
      return '∞ Synthetic Intelligence';
    default:
      return 'Engine Voice';
  }
}

function speedToDelayMs(spd: GameSpeed): number {
  return spd === 'turbo' ? 40 : spd === 2 ? 220 : spd === 1 ? 520 : 1050;
}

function effectiveThinkMsForSpeed(baseThinkMs: number, spd: GameSpeed): number {
  if (spd === 'turbo') return Math.max(120, Math.min(260, Math.round(baseThinkMs * 0.25)));
  if (spd === 2) return Math.max(150, Math.round(baseThinkMs * 0.55));
  if (spd === 0.5) return Math.min(8000, Math.round(baseThinkMs * 1.35));
  return baseThinkMs;
}

export function EngineBrawlView({
  initialWhiteBotId,
  initialBlackBotId,
  initialFen,
  onAnalyzePgn,
  onOpenInfinitAnalysis,
  onBackToChessHome,
}: Props) {
  const { pushToast } = useToast();
  const chessPrefs = useChessPreferences();
  const autoCtrl = useAutonomousBoardControl();

  const [activeTab, setActiveTab] = useState<BrawlViewTab>('arena');
  const [rightTab, setRightTab] = useState<RightFeedTab>('chat');
  const [showAudioMixer, setShowAudioMixer] = useState(false);
  const [showConfigDrawer, setShowConfigDrawer] = useState(true);

  const [capabilities, setCapabilities] = useState<InfinitCapabilities | null>(null);
  const [audioSettings, setAudioSettings] = useState<BrawlAudioSettings>(() =>
    brawlAudio.getSettings()
  );

  // Selected engines & per-side overrides
  const [whiteBotId, setWhiteBotId] = useState<string>(
    () => initialWhiteBotId || 'bot_rookie_400'
  );
  const [blackBotId, setBlackBotId] = useState<string>(
    () => initialBlackBotId || 'bot_grandmaster_2760'
  );
  const [whiteThinkMs, setWhiteThinkMs] = useState<number>(650);
  const [blackThinkMs, setBlackThinkMs] = useState<number>(650);
  const [whiteDepthCap, setWhiteDepthCap] = useState<number>(0);
  const [blackDepthCap, setBlackDepthCap] = useState<number>(0);

  // Match parameters
  const [timeControlId, setTimeControlId] = useState<string>('untimed');
  const [customFenInput, setCustomFenInput] = useState<string>(initialFen || STANDARD_FEN);
  const [fenError, setFenError] = useState<string | null>(null);
  const [seriesTargetGames, setSeriesTargetGames] = useState<number>(1);
  const [swapColorsPerGame, setSwapColorsPerGame] = useState<boolean>(true);
  const [gameSpeed, setGameSpeed] = useState<GameSpeed>(1);
  const [flipped, setFlipped] = useState<boolean>(false);

  // Authoritative game state
  const [battleStatus, setBattleStatus] = useState<BattleStatus>('IDLE');
  const [initialStateSnapshot, setInitialStateSnapshot] = useState<ChessState>(() =>
    fenToState(initialFen || STANDARD_FEN) || createInitialChessState()
  );
  const [moves, setMoves] = useState<ChessMoveRecord[]>([]);
  const [statesTimeline, setStatesTimeline] = useState<ChessState[]>(() => [
    fenToState(initialFen || STANDARD_FEN) || createInitialChessState(),
  ]);
  const [lastMovesTimeline, setLastMovesTimeline] = useState<Array<Move | null>>([null]);
  const [evalTimeline, setEvalTimeline] = useState<Array<{ scoreCp: number | null; mateIn: number | null }>>([
    { scoreCp: 0, mateIn: null },
  ]);
  const [viewPly, setViewPly] = useState<number | null>(null); // null = live tip
  const [captureFlashSquare, setCaptureFlashSquare] = useState<[number, number] | null>(null);

  const [whiteClockMs, setWhiteClockMs] = useState<number>(0);
  const [blackClockMs, setBlackClockMs] = useState<number>(0);
  const [thinkingColor, setThinkingColor] = useState<Color | null>(null);
  const [liveTelemetry, setLiveTelemetry] = useState<{
    depth: number;
    nps: number;
    source?: string;
  } | null>(null);

  const [resultBanner, setResultBanner] = useState<{
    result: string;
    label: string;
    winnerColor: Color | null;
  } | null>(null);
  const [lastEventBanner, setLastEventBanner] = useState<string | null>(null);

  // Multi-game series tracking
  const [seriesGameIndex, setSeriesGameIndex] = useState<number>(1);
  const [seriesScores, setSeriesScores] = useState<{
    p1BotId: string;
    p2BotId: string;
    p1Score: number;
    p2Score: number;
    draws: number;
  }>({
    p1BotId: initialWhiteBotId || 'bot_rookie_400',
    p2BotId: initialBlackBotId || 'bot_grandmaster_2760',
    p1Score: 0,
    p2Score: 0,
    draws: 0,
  });

  // Dynamic AI Chat + Live Commentary + Subtitles + Voice State
  const [chatMessages, setChatMessages] = useState<BrawlChatMessage[]>([]);
  const [commentaryEntries, setCommentaryEntries] = useState<BrawlCommentaryEntry[]>([]);
  const [speakingColor, setSpeakingColor] = useState<Color | null>(null);
  const [activeSubtitle, setActiveSubtitle] = useState<{
    speakerName: string;
    speakerColor: Color;
    emotion: string;
    text: string;
  } | null>(null);
  const [aiErrorBanner, setAiErrorBanner] = useState<string | null>(null);

  // Completed games & Tournaments
  const [completedGames, setCompletedGames] = useState<BrawlCompletedGameRecord[]>([]);
  const [activeTournament, setActiveTournament] = useState<ActiveTournamentPlan | null>(null);
  const [activeTournamentMatchId, setActiveTournamentMatchId] = useState<string | null>(null);
  const [tournamentAutoAdvance, setTournamentAutoAdvance] = useState<boolean>(true);

  // Imperative refs preventing stale async closures across pause/stop/restart/speed edits
  const battleStatusRef = useRef<BattleStatus>('IDLE');
  battleStatusRef.current = battleStatus;
  const battleEpochRef = useRef<number>(0);
  const matchRunIdRef = useRef<string>(`brawl_${Date.now()}`);
  const matchStartTimeRef = useRef<number>(Date.now());
  const liveStateRef = useRef<ChessState>(initialStateSnapshot);
  const movesRef = useRef<ChessMoveRecord[]>([]);
  const posCountsRef = useRef<Record<string, number>>({
    [getPositionKey(initialStateSnapshot)]: 1,
  });
  const evalRef = useRef<{ scoreCp: number | null; mateIn: number | null }>({
    scoreCp: 0,
    mateIn: null,
  });
  const clocksRef = useRef<{ w: number; b: number }>({ w: 0, b: 0 });
  const gameSpeedRef = useRef<GameSpeed>(gameSpeed);
  gameSpeedRef.current = gameSpeed;
  const audioSettingsRef = useRef<BrawlAudioSettings>(audioSettings);
  audioSettingsRef.current = audioSettings;
  const chatHistoryRef = useRef<BrawlChatMessage[]>([]);
  chatHistoryRef.current = chatMessages;
  const lastDialoguePlyRef = useRef<number>(-10);
  const dialogueInFlightRef = useRef<boolean>(false);
  const commentaryInFlightRef = useRef<boolean>(false);
  const turnTimerRef = useRef<number | null>(null);
  const seriesTimerRef = useRef<number | null>(null);
  const switchedSideTimerRef = useRef<number | null>(null);
  const activelyComputingMoveRef = useRef<Color | null>(null);
  const [botSwitcherSide, setBotSwitcherSide] = useState<Color | null>(null);
  const [switchedSideFlash, setSwitchedSideFlash] = useState<{ side: Color; botName: string } | null>(null);
  const activeTournamentRef = useRef<ActiveTournamentPlan | null>(null);
  activeTournamentRef.current = activeTournament;
  const activeTournamentMatchIdRef = useRef<string | null>(null);
  activeTournamentMatchIdRef.current = activeTournamentMatchId;
  const tournamentAutoAdvanceRef = useRef<boolean>(tournamentAutoAdvance);
  tournamentAutoAdvanceRef.current = tournamentAutoAdvance;
  const seriesGameIndexRef = useRef<number>(seriesGameIndex);
  seriesGameIndexRef.current = seriesGameIndex;
  const seriesTargetGamesRef = useRef<number>(seriesTargetGames);
  seriesTargetGamesRef.current = seriesTargetGames;
  const pendingStartOptsRef = useRef<{
    skipSeriesReset?: boolean;
    overrideWhiteId?: string;
    overrideBlackId?: string;
    customStartFen?: string;
  } | null>(null);
  const ctrlGenRef = useRef<number>(autoCtrl.generation);
  ctrlGenRef.current =
    autoCtrl.activeBoardId === 'nexus-brawl' && autoCtrl.controlState === 'SYSTEM_CONTROL'
      ? autoCtrl.generation
      : 0;

  const whiteBot = useMemo(
    () => getBotById(whiteBotId) || ALL_BRAWL_OPPONENTS[0],
    [whiteBotId]
  );
  const blackBot = useMemo(
    () => getBotById(blackBotId) || ALL_BRAWL_OPPONENTS[ALL_BRAWL_OPPONENTS.length - 1],
    [blackBotId]
  );

  const whiteBotRef = useRef<ChessBotProfile>(whiteBot);
  whiteBotRef.current = whiteBot;
  const blackBotRef = useRef<ChessBotProfile>(blackBot);
  blackBotRef.current = blackBot;

  const whiteIdentity = useMemo(() => getBrawlCharacterIdentity(whiteBot), [whiteBot]);
  const blackIdentity = useMemo(() => getBrawlCharacterIdentity(blackBot), [blackBot]);
  const selectedTimeControl = useMemo(
    () => BRAWL_TIME_OPTIONS.find((t) => t.id === timeControlId) || NO_TIME_CONTROL,
    [timeControlId]
  );
  const selectedTimeControlRef = useRef(selectedTimeControl);
  selectedTimeControlRef.current = selectedTimeControl;

  const whiteThinkMsRef = useRef(whiteThinkMs);
  whiteThinkMsRef.current = whiteThinkMs;
  const blackThinkMsRef = useRef(blackThinkMs);
  blackThinkMsRef.current = blackThinkMs;
  const whiteDepthCapRef = useRef(whiteDepthCap);
  whiteDepthCapRef.current = whiteDepthCap;
  const blackDepthCapRef = useRef(blackDepthCap);
  blackDepthCapRef.current = blackDepthCap;

  // Probe server INFINIT capabilities once on mount & clean up workers/audio/controller on unmount
  useEffect(() => {
    stockfishService.getInfinitCapabilities().then(setCapabilities).catch(() => {});
    const unregister = registerBoardCleanup('nexus-brawl', () => {
      battleEpochRef.current += 1;
      activelyComputingMoveRef.current = null;
      if (turnTimerRef.current) {
        window.clearTimeout(turnTimerRef.current);
        turnTimerRef.current = null;
      }
      if (seriesTimerRef.current) {
        window.clearTimeout(seriesTimerRef.current);
        seriesTimerRef.current = null;
      }
      brawlEngine.stopAll();
      brawlAudio.stopAmbience();
      brawlAudio.stopAllVoices();
      setThinkingColor(null);
      setLiveTelemetry(null);
      setActiveTournamentMatchId(null);
      setBattleStatus('IDLE');
      battleStatusRef.current = 'IDLE';
    });
    return () => {
      unregister();
      disconnectBoardController('nexus-brawl', 'Left BOT BRAWLS Arena');
      battleEpochRef.current += 1;
      activelyComputingMoveRef.current = null;
      if (turnTimerRef.current) window.clearTimeout(turnTimerRef.current);
      if (seriesTimerRef.current) window.clearTimeout(seriesTimerRef.current);
      if (switchedSideTimerRef.current) window.clearTimeout(switchedSideTimerRef.current);
      brawlEngine.shutdownWorkers();
      brawlAudio.stopAmbience();
      brawlAudio.stopAllVoices();
    };
  }, []);

  // Sync per-side defaults when picking a new bot
  function applyWhiteBotSelection(id: string) {
    const b = getBotById(id);
    setWhiteBotId(id);
    if (b) {
      whiteBotRef.current = b;
      const t = isInfinitBot(b) ? 1800 : Math.max(250, Math.min(2000, b.moveTimeMs));
      setWhiteThinkMs(t);
      whiteThinkMsRef.current = t;
      setWhiteDepthCap(0);
      whiteDepthCapRef.current = 0;
    }
  }

  function applyBlackBotSelection(id: string) {
    const b = getBotById(id);
    setBlackBotId(id);
    if (b) {
      blackBotRef.current = b;
      const t = isInfinitBot(b) ? 1800 : Math.max(250, Math.min(2000, b.moveTimeMs));
      setBlackThinkMs(t);
      blackThinkMsRef.current = t;
      setBlackDepthCap(0);
      blackDepthCapRef.current = 0;
    }
  }

  function updateAudioSettings(patch: Partial<BrawlAudioSettings>) {
    const updated = brawlAudio.updateSettings(patch);
    setAudioSettings(updated);
    if (battleStatusRef.current === 'RUNNING' && updated.ambienceEnabled && !updated.muted) {
      brawlAudio.startAmbience(isInfinitBot(whiteBotRef.current) || isInfinitBot(blackBotRef.current));
    }
  }

  function clearScheduledTimers() {
    if (turnTimerRef.current) {
      window.clearTimeout(turnTimerRef.current);
      turnTimerRef.current = null;
    }
    if (seriesTimerRef.current) {
      window.clearTimeout(seriesTimerRef.current);
      seriesTimerRef.current = null;
    }
  }

  const prepareFreshBoardState = useCallback(
    (fenOverride?: string) => {
      const targetFen = (fenOverride ?? customFenInput).trim() || STANDARD_FEN;
      const parsed = fenToState(targetFen);
      if (!parsed) {
        setFenError('Invalid FEN string. Check piece ranks, turn, and castling fields.');
        return null;
      }
      setFenError(null);
      const startKey = getPositionKey(parsed);
      liveStateRef.current = parsed;
      movesRef.current = [];
      posCountsRef.current = { [startKey]: 1 };
      evalRef.current = { scoreCp: 0, mateIn: null };
      matchRunIdRef.current = `brawl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      matchStartTimeRef.current = Date.now();
      lastDialoguePlyRef.current = -10;
      dialogueInFlightRef.current = false;
      commentaryInFlightRef.current = false;

      const tc = selectedTimeControlRef.current;
      const startMs = tc.untimed ? 0 : tc.initialSec * 1000;
      clocksRef.current = { w: startMs, b: startMs };
      setWhiteClockMs(startMs);
      setBlackClockMs(startMs);

      setInitialStateSnapshot(parsed);
      setMoves([]);
      setStatesTimeline([parsed]);
      setLastMovesTimeline([null]);
      setEvalTimeline([{ scoreCp: 0, mateIn: null }]);
      setViewPly(null);
      setCaptureFlashSquare(null);
      setThinkingColor(null);
      setLiveTelemetry(null);
      setResultBanner(null);
      setLastEventBanner(null);
      setChatMessages([]);
      setCommentaryEntries([]);
      setActiveSubtitle(null);
      setSpeakingColor(null);
      setAiErrorBanner(null);
      brawlEngine.resetForNewMatch();
      brawlAudio.stopAllVoices();
      return parsed;
    },
    [customFenInput]
  );

  // Async non-blocking Dynamic AI Chat + TTS generator
  const triggerDynamicDialogueAndVoice = useCallback(
    async (params: {
      runId: string;
      speakerBot: ChessBotProfile;
      opponentBot: ChessBotProfile;
      speakerColor: Color;
      moverColor: Color;
      ply: number;
      moveSan: string;
      evalBefore: { scoreCp: number | null; mateIn: number | null };
      evalAfter: { scoreCp: number | null; mateIn: number | null };
      boardAfter: ChessState['board'];
      movesSanSnapshot: string[];
      eventTags: string[];
      terminationOver: boolean;
      winnerColor: Color | null;
    }) => {
      const curSettings = audioSettingsRef.current;
      if (!curSettings.chatEnabled && !curSettings.voicesEnabled) return;
      if (dialogueInFlightRef.current && !params.terminationOver) return;

      dialogueInFlightRef.current = true;
      lastDialoguePlyRef.current = params.ply;

      try {
        const recentMoves = params.movesSanSnapshot.slice(-8).join(' ');
        const dialogue = await generateDynamicBrawlDialogue({
          speakerBot: params.speakerBot,
          opponentBot: params.opponentBot,
          speakerColor: params.speakerColor,
          moverColor: params.moverColor,
          ply: params.ply,
          moveSan: params.moveSan,
          evalBeforeLabel: formatEvalText(params.evalBefore.scoreCp, params.evalBefore.mateIn),
          evalAfterLabel: formatEvalText(params.evalAfter.scoreCp, params.evalAfter.mateIn),
          materialSummary: describeMaterialForPrompt(params.boardAfter),
          speakerStanding: describeStandingForSpeaker(
            params.speakerColor,
            params.evalAfter.scoreCp,
            params.evalAfter.mateIn
          ),
          phase: getGamePhase(
            params.boardAfter,
            params.ply,
            params.terminationOver,
            params.winnerColor
          ),
          recentMoves,
          eventTags: params.eventTags,
          conversationHistory: chatHistoryRef.current.slice(-10).map((m) => ({
            speakerName: m.speakerName,
            emotion: m.emotion,
            text: m.text,
          })),
        });

        if (matchRunIdRef.current !== params.runId) return;

        const msgId = `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        let voiceAudioUrl: string | null = null;
        let ttsError: string | null = null;

        if (audioSettingsRef.current.voicesEnabled && !audioSettingsRef.current.muted) {
          try {
            voiceAudioUrl = await synthesizeCharacterVoice({
              bot: params.speakerBot,
              text: dialogue.text,
              emotion: dialogue.emotion,
              deliveryDirection: dialogue.deliveryDirection,
            });
          } catch (ttsErr) {
            ttsError = ttsErr instanceof Error ? ttsErr.message : 'TTS synthesis failed';
          }
        }

        if (matchRunIdRef.current !== params.runId) return;

        const newMsg: BrawlChatMessage = {
          id: msgId,
          speakerColor: params.speakerColor,
          speakerBotId: params.speakerBot.id,
          speakerName: params.speakerBot.name,
          text: dialogue.text,
          emotion: dialogue.emotion,
          deliveryDirection: dialogue.deliveryDirection,
          ply: params.ply,
          moveSan: params.moveSan,
          voiceAudioUrl,
          ttsError,
          createdAt: new Date().toISOString(),
        };

        if (audioSettingsRef.current.chatEnabled) {
          setChatMessages((prev) => [...prev, newMsg]);
        }

        if (ttsError) {
          setAiErrorBanner(`Voice synthesis notice: ${ttsError}`);
        }

        if (voiceAudioUrl && audioSettingsRef.current.voicesEnabled && !audioSettingsRef.current.muted) {
          brawlAudio.enqueueVoiceClip({
            audioUrl: voiceAudioUrl,
            speakerColor: params.speakerColor,
            messageId: msgId,
            onStart: () => {
              if (matchRunIdRef.current !== params.runId) return;
              setSpeakingColor(params.speakerColor);
              setActiveSubtitle({
                speakerName: params.speakerBot.name,
                speakerColor: params.speakerColor,
                emotion: dialogue.emotion,
                text: dialogue.text,
              });
            },
            onEnd: () => {
              setSpeakingColor((cur) => (cur === params.speakerColor ? null : cur));
            },
          });
        } else if (audioSettingsRef.current.subtitlesEnabled) {
          setActiveSubtitle({
            speakerName: params.speakerBot.name,
            speakerColor: params.speakerColor,
            emotion: dialogue.emotion,
            text: dialogue.text,
          });
        }
      } catch (err) {
        if (matchRunIdRef.current === params.runId) {
          const msg = err instanceof Error ? err.message : 'AI dialogue request failed';
          setAiErrorBanner(msg);
        }
      } finally {
        dialogueInFlightRef.current = false;
      }
    },
    []
  );

  // Async non-blocking Live Broadcast Commentary generator
  const triggerLiveCommentary = useCallback(
    async (params: {
      runId: string;
      whiteName: string;
      blackName: string;
      moveSan: string;
      ply: number;
      fen: string;
      evalBefore: { scoreCp: number | null; mateIn: number | null };
      evalAfter: { scoreCp: number | null; mateIn: number | null };
      bestLineSan: string[];
      eventTags: string[];
    }) => {
      if (!audioSettingsRef.current.liveCommentaryEnabled) return;
      if (commentaryInFlightRef.current && !params.eventTags.includes('checkmate')) return;
      commentaryInFlightRef.current = true;
      try {
        const res = await generateBrawlLiveCommentary({
          whiteName: params.whiteName,
          blackName: params.blackName,
          moveSan: params.moveSan,
          ply: params.ply,
          fen: params.fen,
          evalBeforeLabel: formatEvalText(params.evalBefore.scoreCp, params.evalBefore.mateIn),
          evalAfterLabel: formatEvalText(params.evalAfter.scoreCp, params.evalAfter.mateIn),
          bestLineSan: params.bestLineSan.join(' '),
          eventTags: params.eventTags,
        });
        if (matchRunIdRef.current !== params.runId) return;
        const entry: BrawlCommentaryEntry = {
          id: `comm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          ply: params.ply,
          moveSan: params.moveSan,
          headline: res.headline,
          commentary: res.commentary,
          verifiedEvalLabel: formatEvalText(params.evalAfter.scoreCp, params.evalAfter.mateIn),
          eventTags: params.eventTags,
          model: res.model,
          createdAt: new Date().toISOString(),
        };
        setCommentaryEntries((prev) => [entry, ...prev].slice(0, 40));
      } catch {
        // Silently avoid crashing match on transient commentary failure
      } finally {
        commentaryInFlightRef.current = false;
      }
    },
    []
  );

  // Tournament match completion & bracket progression
  const recordTournamentGameResult = useCallback(
    (winnerColor: Color | null, resultCode: string, pgnText: string) => {
      const tourney = activeTournamentRef.current;
      const matchId = activeTournamentMatchIdRef.current;
      if (!tourney || !matchId) return;

      const curWhite = whiteBotRef.current;
      const curBlack = blackBotRef.current;
      const wPoint = winnerColor === 'w' ? 1 : winnerColor === null ? 0.5 : 0;
      const bPoint = winnerColor === 'b' ? 1 : winnerColor === null ? 0.5 : 0;

      const updatedMatches = tourney.matches.map((m) => ({ ...m }));
      const idx = updatedMatches.findIndex((m) => m.id === matchId);
      if (idx === -1) return;

      const targetMatch = updatedMatches[idx];
      const mWhiteBotId = targetMatch.whiteBotId;
      const prevWScore = targetMatch.whiteScore ?? 0;
      const prevBScore = targetMatch.blackScore ?? 0;

      // Attribute score to original match white/black seed regardless of mid-series color swaps
      const whiteSeedScored =
        curWhite.id === mWhiteBotId ? wPoint : curBlack.id === mWhiteBotId ? bPoint : wPoint;
      const blackSeedScored = 1 - whiteSeedScored;

      const nextWScore = prevWScore + whiteSeedScored;
      const nextBScore = prevBScore + blackSeedScored;
      const nextGamesPlayed = targetMatch.gamesPlayed + 1;

      const neededToWin = Math.floor(targetMatch.bestOf / 2) + 1;
      const maxGames = targetMatch.bestOf;

      let matchComplete = false;
      let winnerBotId: string | null = null;
      if (nextWScore >= neededToWin) {
        matchComplete = true;
        winnerBotId = targetMatch.whiteBotId;
      } else if (nextBScore >= neededToWin) {
        matchComplete = true;
        winnerBotId = targetMatch.blackBotId;
      } else if (nextGamesPlayed >= maxGames) {
        matchComplete = true;
        if (nextWScore > nextBScore) winnerBotId = targetMatch.whiteBotId;
        else if (nextBScore > nextWScore) winnerBotId = targetMatch.blackBotId;
        else {
          // Knockout needs decisive winner on ties; award to higher rating/INFINIT or white seed
          winnerBotId = tourney.format === 'knockout' ? targetMatch.whiteBotId : null;
        }
      }

      targetMatch.whiteScore = nextWScore;
      targetMatch.blackScore = nextBScore;
      targetMatch.gamesPlayed = nextGamesPlayed;
      targetMatch.pgn = pgnText;

      if (matchComplete) {
        targetMatch.status = 'completed';
        targetMatch.winnerBotId = winnerBotId;
        targetMatch.resultText =
          targetMatch.bestOf === 1 ? resultCode : `${nextWScore}–${nextBScore}`;

        // Advance knockout bracket winner
        if (tourney.format === 'knockout' && winnerBotId) {
          const nextRound = targetMatch.round + 1;
          const nextBracketIdx = Math.floor(targetMatch.bracketIndex / 2);
          const nextFixture = updatedMatches.find(
            (m) => m.round === nextRound && m.bracketIndex === nextBracketIdx
          );
          if (nextFixture) {
            if (targetMatch.bracketIndex % 2 === 0) {
              nextFixture.whiteBotId = winnerBotId;
            } else {
              nextFixture.blackBotId = winnerBotId;
            }
          }
        }
      }

      // Check tournament champion
      let championBotId: string | null = tourney.championBotId;
      const allCompleted = updatedMatches.every((m) => m.status === 'completed');
      if (allCompleted) {
        if (tourney.format === 'knockout' || tourney.format === 'duel') {
          const finalFixture = updatedMatches[updatedMatches.length - 1];
          championBotId = finalFixture.winnerBotId || finalFixture.whiteBotId;
        } else {
          // Round-robin leader
          const scoreMap = new Map<string, number>();
          tourney.entrantIds.forEach((id) => scoreMap.set(id, 0));
          for (const m of updatedMatches) {
            if (m.winnerBotId) {
              scoreMap.set(m.winnerBotId, (scoreMap.get(m.winnerBotId) || 0) + 1);
            } else {
              if (m.whiteBotId) scoreMap.set(m.whiteBotId, (scoreMap.get(m.whiteBotId) || 0) + 0.5);
              if (m.blackBotId) scoreMap.set(m.blackBotId, (scoreMap.get(m.blackBotId) || 0) + 0.5);
            }
          }
          championBotId =
            Array.from(scoreMap.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
        }
        brawlAudio.playTournamentAnnounce();
        const champBot = championBotId ? getBotById(championBotId) : null;
        if (champBot) {
          pushToast(`Tournament Champion: ${champBot.name}!`, 'success');
        }
      }

      const updatedPlan: ActiveTournamentPlan = {
        ...tourney,
        matches: updatedMatches,
        championBotId,
      };
      setActiveTournament(updatedPlan);
      activeTournamentRef.current = updatedPlan;

      if (!matchComplete && tournamentAutoAdvanceRef.current) {
        // Next game in BoN tournament fixture (swap colors)
        seriesTimerRef.current = window.setTimeout(() => {
          const nextW = curBlack.id;
          const nextB = curWhite.id;
          setWhiteBotId(nextW);
          setBlackBotId(nextB);
          whiteBotRef.current = getBotById(nextW) || curBlack;
          blackBotRef.current = getBotById(nextB) || curWhite;
          startArenaBattle({ skipSeriesReset: true, overrideWhiteId: nextW, overrideBlackId: nextB });
        }, 1700);
        return;
      }

      if (matchComplete && !allCompleted && tournamentAutoAdvanceRef.current) {
        const nextReady = updatedMatches.find(
          (m) => m.status === 'pending' && Boolean(m.whiteBotId && m.blackBotId)
        );
        if (nextReady) {
          seriesTimerRef.current = window.setTimeout(() => {
            launchTournamentFixture(nextReady, updatedPlan);
          }, 2100);
        } else {
          setActiveTournamentMatchId(null);
          disconnectBoardController('nexus-brawl', 'Tournament bracket paused');
        }
      } else if (matchComplete) {
        setActiveTournamentMatchId(null);
        disconnectBoardController('nexus-brawl', allCompleted ? 'Tournament completed' : 'Match completed');
      } else if (!tournamentAutoAdvanceRef.current) {
        disconnectBoardController('nexus-brawl', 'Game finished');
      }
    },
    [pushToast]
  );

  // Finish single game cleanly
  const finalizeCurrentGame = useCallback(
    (params: {
      result: string;
      termination: string;
      winnerColor: Color | null;
      label: string;
    }) => {
      clearScheduledTimers();
      brawlEngine.stopAll();
      brawlAudio.stopAmbience();
      setBattleStatus('FINISHED');
      battleStatusRef.current = 'FINISHED';
      setThinkingColor(null);
      setLiveTelemetry(null);
      setResultBanner({
        result: params.result,
        label: params.label,
        winnerColor: params.winnerColor,
      });

      const curWhite = whiteBotRef.current;
      const curBlack = blackBotRef.current;

      if (params.termination === 'checkmate' && params.winnerColor) {
        const winnerBot = params.winnerColor === 'w' ? curWhite : curBlack;
        brawlAudio.playCheckmate(getBrawlCharacterIdentity(winnerBot).voiceHierarchy);
      } else if (params.winnerColor) {
        brawlAudio.playVictory();
      } else {
        brawlAudio.playDraw();
      }

      const pgnText = buildPgn({
        movesSan: movesRef.current.map((m) => m.san),
        whiteName: `${curWhite.name} (${formatBotRating(curWhite)})`,
        blackName: `${curBlack.name} (${formatBotRating(curBlack)})`,
        result: params.result as '1-0' | '0-1' | '1/2-1/2',
        event: 'NEXUS CHESS — ENGINE BRAWL',
        timeControl: selectedTimeControlRef.current.label,
        initialFen: stateToFen(initialStateSnapshot) === STANDARD_FEN ? undefined : stateToFen(initialStateSnapshot),
      });

      const record: BrawlCompletedGameRecord = {
        id: `game_${Date.now().toString(36)}`,
        whiteBotId: curWhite.id,
        blackBotId: curBlack.id,
        whiteName: curWhite.name,
        blackName: curBlack.name,
        result: params.result,
        termination: params.termination,
        movesCount: Math.ceil(movesRef.current.length / 2),
        pgn: pgnText,
        initialFen: stateToFen(initialStateSnapshot),
        durationMs: Date.now() - matchStartTimeRef.current,
        tournamentMatchId: activeTournamentMatchIdRef.current || undefined,
        createdAt: new Date().toISOString(),
      };
      setCompletedGames((prev) => [record, ...prev].slice(0, 50));

      // Update standard non-tournament multi-game series
      if (activeTournamentMatchIdRef.current) {
        recordTournamentGameResult(params.winnerColor, params.result, pgnText);
        return;
      }

      setSeriesScores((prev) => {
        const wPts = params.winnerColor === 'w' ? 1 : params.winnerColor === null ? 0.5 : 0;
        const bPts = params.winnerColor === 'b' ? 1 : params.winnerColor === null ? 0.5 : 0;
        const addP1 = curWhite.id === prev.p1BotId ? wPts : bPts;
        const addP2 = curBlack.id === prev.p2BotId ? bPts : wPts;
        return {
          ...prev,
          p1Score: prev.p1Score + (params.winnerColor === null ? 0.5 : addP1),
          p2Score: prev.p2Score + (params.winnerColor === null ? 0.5 : addP2),
          draws: prev.draws + (params.winnerColor === null ? 1 : 0),
        };
      });

      if (seriesGameIndexRef.current >= seriesTargetGamesRef.current) {
        disconnectBoardController('nexus-brawl', 'Arena battle completed');
      } else {
        setAutonomousActivityStatus('nexus-brawl', `Game ${seriesGameIndexRef.current}/${seriesTargetGamesRef.current} finished`);
      }
    },
    [initialStateSnapshot, recordTournamentGameResult]
  );

  // Core recursive Engine vs Engine loop
  const scheduleNextEngineTurn = useCallback(
    (epoch: number, delayMs: number, expectedCtrlGen: number) => {
      if (epoch !== battleEpochRef.current) return;
      if (battleStatusRef.current !== 'RUNNING') return;
      if (!canBoardExecuteAutonomous('nexus-brawl', expectedCtrlGen)) return;

      if (turnTimerRef.current) window.clearTimeout(turnTimerRef.current);
      turnTimerRef.current = window.setTimeout(async () => {
        if (
          epoch !== battleEpochRef.current ||
          battleStatusRef.current !== 'RUNNING' ||
          !canBoardExecuteAutonomous('nexus-brawl', expectedCtrlGen)
        ) {
          return;
        }

        const st = liveStateRef.current;
        const term = evaluateTerminalState(st, posCountsRef.current);
        if (term.over) {
          finalizeCurrentGame({
            result: term.result || '1/2-1/2',
            termination: term.termination || 'stalemate',
            winnerColor: term.winnerColor,
            label: term.label || 'Game Over',
          });
          return;
        }

        const turnColor = st.turn;
        const activeBot = turnColor === 'w' ? whiteBotRef.current : blackBotRef.current;
        const oppBot = turnColor === 'w' ? blackBotRef.current : whiteBotRef.current;
        const rawThinkMs = turnColor === 'w' ? whiteThinkMsRef.current : blackThinkMsRef.current;
        const thinkMs = effectiveThinkMsForSpeed(rawThinkMs, gameSpeedRef.current);
        const maxDepth = turnColor === 'w' ? whiteDepthCapRef.current : blackDepthCapRef.current;
        const activeIdentity = getBrawlCharacterIdentity(activeBot);

        setThinkingColor(turnColor);
        setLiveTelemetry(null);
        activelyComputingMoveRef.current = turnColor;
        setAutonomousActivityStatus('nexus-brawl', `${activeBot.name} calculating move...`);

        const moveStartedAt = performance.now();
        let outcome;
        try {
          outcome = await brawlEngine.computeMoveForSide({
            side: turnColor,
            sideConfig: {
              bot: activeBot,
              thinkTimeMs: thinkMs,
              maxDepth,
            },
            opponentIsInfinit: isInfinitBot(oppBot),
            fen: stateToFen(st),
            moveHistoryUci: movesRef.current.map((m) => m.uci),
            capabilities,
            onProgress: (snap) => {
              if (epoch !== battleEpochRef.current) return;
              if (!canBoardExecuteAutonomous('nexus-brawl', expectedCtrlGen)) return;
              setLiveTelemetry({
                depth: snap.depth || 0,
                nps: snap.nps || 0,
                source: snap.source,
              });
            },
          });
        } catch {
          if (activelyComputingMoveRef.current === turnColor) {
            activelyComputingMoveRef.current = null;
          }
          if (epoch !== battleEpochRef.current) return;
          // If paused or aborted cleanly, do not finalize or crash
          return;
        }
        if (activelyComputingMoveRef.current === turnColor) {
          activelyComputingMoveRef.current = null;
        }

        if (
          epoch !== battleEpochRef.current ||
          battleStatusRef.current !== 'RUNNING' ||
          !canBoardExecuteAutonomous('nexus-brawl', expectedCtrlGen)
        ) {
          return;
        }

        const elapsedMs = Math.max(40, Math.round(performance.now() - moveStartedAt));
        const tc = selectedTimeControlRef.current;
        if (!tc.untimed) {
          const remainingAfterThink = Math.max(0, clocksRef.current[turnColor] - elapsedMs);
          if (remainingAfterThink <= 0) {
            clocksRef.current[turnColor] = 0;
            if (turnColor === 'w') setWhiteClockMs(0);
            else setBlackClockMs(0);
            const winner: Color = turnColor === 'w' ? 'b' : 'w';
            finalizeCurrentGame({
              result: winner === 'w' ? '1-0' : '0-1',
              termination: 'timeout',
              winnerColor: winner,
              label: `Time Out — ${winner === 'w' ? whiteBotRef.current.name : blackBotRef.current.name} wins`,
            });
            return;
          }
          const updatedClock = remainingAfterThink + tc.incrementSec * 1000;
          clocksRef.current[turnColor] = updatedClock;
          if (turnColor === 'w') setWhiteClockMs(updatedClock);
          else setBlackClockMs(updatedClock);
        }

        const mv = outcome.move;
        const capturedPiece = st.board[mv.tr][mv.tc];
        const nextState = applyMove(st, mv);
        const san = toAlgebraic(st, mv, nextState);
        const nextFen = stateToFen(nextState);
        const nextKey = getPositionKey(nextState);

        posCountsRef.current[nextKey] = (posCountsRef.current[nextKey] || 0) + 1;
        liveStateRef.current = nextState;

        const record: ChessMoveRecord = {
          uci: outcome.uci,
          san,
          fen: nextFen,
          from: outcome.uci.slice(0, 2),
          to: outcome.uci.slice(2, 4),
          color: turnColor,
          captured: capturedPiece?.type || (mv.enPassant ? 'p' : null),
          castle: mv.castle || null,
          promo: mv.promo || null,
          isCheck: san.includes('+'),
          isCheckmate: san.includes('#'),
          playedAtMs: Date.now(),
        };

        movesRef.current = [...movesRef.current, record];
        const plyNumber = movesRef.current.length;

        // Verified eval after the move
        const evalBefore = evalRef.current;
        let evalAfter: { scoreCp: number | null; mateIn: number | null } = {
          scoreCp: outcome.scoreCp,
          mateIn: outcome.mateIn,
        };
        let bestLineSan = outcome.bestLineSan;
        if (evalAfter.scoreCp === null && evalAfter.mateIn === null) {
          const refEval = await brawlEngine.evaluatePosition(nextFen);
          if (
            epoch !== battleEpochRef.current ||
            battleStatusRef.current !== 'RUNNING' ||
            !canBoardExecuteAutonomous('nexus-brawl', expectedCtrlGen)
          ) {
            return;
          }
          evalAfter = { scoreCp: refEval.scoreCp, mateIn: refEval.mateIn };
          if (bestLineSan.length === 0) bestLineSan = refEval.bestLineSan;
        }
        evalRef.current = evalAfter;

        setMoves([...movesRef.current]);
        setStatesTimeline((prev) => [...prev, nextState]);
        setLastMovesTimeline((prev) => [...prev, mv]);
        setEvalTimeline((prev) => [...prev, evalAfter]);
        setThinkingColor(null);
        setLiveTelemetry({ depth: outcome.depth, nps: outcome.nps, source: outcome.source });
        setAutonomousActivityStatus('nexus-brawl', `${activeBot.name} played ${san}`);

        if (capturedPiece || mv.enPassant) {
          setCaptureFlashSquare([mv.tr, mv.tc]);
        } else {
          setCaptureFlashSquare(null);
        }

        // Play tier-adaptive chess SFX
        const postTerm = evaluateTerminalState(nextState, posCountsRef.current);
        const inChk = isInCheck(nextState.board, nextState.turn);

        if (postTerm.over && postTerm.termination === 'checkmate') {
          brawlAudio.playCheckmate(activeIdentity.voiceHierarchy);
        } else if (inChk) {
          brawlAudio.playCheck(activeIdentity.voiceHierarchy);
        } else if (mv.castle) {
          brawlAudio.playCastle(activeIdentity.voiceHierarchy);
        } else if (capturedPiece || mv.enPassant) {
          brawlAudio.playCapture(activeIdentity.voiceHierarchy);
        } else {
          brawlAudio.playMove(activeIdentity.voiceHierarchy);
        }

        // Detect verified game events for dialogue & commentary
        const eventTags: string[] = [];
        if (postTerm.over && postTerm.termination === 'checkmate') eventTags.push('checkmate');
        else if (postTerm.over) eventTags.push('draw');
        if (inChk && !postTerm.over) eventTags.push('check');
        if (mv.castle) eventTags.push('castle');
        if (mv.promo) eventTags.push('promotion');
        if (capturedPiece && (capturedPiece.type === 'q' || capturedPiece.type === 'r')) {
          eventTags.push('heavy_capture');
        }

        const beforeCp = evalBefore.scoreCp ?? (evalBefore.mateIn ? (evalBefore.mateIn > 0 ? 1500 : -1500) : 0);
        const afterCp = evalAfter.scoreCp ?? (evalAfter.mateIn ? (evalAfter.mateIn > 0 ? 1500 : -1500) : 0);
        const moverDelta = turnColor === 'w' ? afterCp - beforeCp : beforeCp - afterCp;

        if (moverDelta <= -160 && !postTerm.over) eventTags.push('blunder');
        if (
          (beforeCp <= -150 && afterCp >= 80) ||
          (beforeCp >= 150 && afterCp <= -80)
        ) {
          eventTags.push('comeback');
        }
        if (Math.abs(afterCp) >= 320 && Math.abs(beforeCp) < 260) {
          eventTags.push('decisive_advantage');
        }
        if (
          (mv.fr !== undefined &&
            st.board[mv.fr][mv.fc] &&
            ['n', 'b', 'r', 'q'].includes(st.board[mv.fr][mv.fc]!.type) &&
            !capturedPiece &&
            moverDelta >= 40 &&
            plyNumber > 10) ||
          (capturedPiece && PIECE_VALUES[capturedPiece.type] < PIECE_VALUES[st.board[mv.fr][mv.fc]!.type] && moverDelta >= 20)
        ) {
          eventTags.push('sacrifice_or_tactic');
        }
        if (plyNumber <= 2) eventTags.push('opening_clash');

        if (eventTags.includes('checkmate')) {
          setLastEventBanner(`CHECKMATE · ${activeBot.name} plays ${san}`);
        } else if (eventTags.includes('blunder')) {
          setLastEventBanner(`EVAL SWING · ${san} (${formatEvalText(evalAfter.scoreCp, evalAfter.mateIn)})`);
        } else if (eventTags.includes('comeback')) {
          setLastEventBanner(`COMEBACK TURNAROUND · ${san}`);
        } else if (eventTags.includes('check')) {
          setLastEventBanner(`CHECK · ${san}`);
        } else if (eventTags.includes('castle')) {
          setLastEventBanner(`CASTLED · ${san}`);
        } else {
          setLastEventBanner(null);
        }

        // Decide whether AI Character Dialogue triggers organically on this ply
        const isMajorEvent =
          postTerm.over ||
          eventTags.includes('blunder') ||
          eventTags.includes('comeback') ||
          eventTags.includes('decisive_advantage') ||
          eventTags.includes('heavy_capture');
        const pliesSinceDialogue = plyNumber - lastDialoguePlyRef.current;

        const runId = matchRunIdRef.current;
        if (
          (isMajorEvent && pliesSinceDialogue >= 1) ||
          (plyNumber === 1) ||
          (plyNumber === 2) ||
          (pliesSinceDialogue >= (gameSpeedRef.current === 'turbo' ? 5 : 3) &&
            Math.random() < activeIdentity.talkativeness * 0.72)
        ) {
          // Alternate organically between mover & defender reaction
          const responderSpeak =
            !postTerm.over &&
            (eventTags.includes('blunder') || eventTags.includes('check') || Math.random() < 0.42);
          const speakerColor: Color = responderSpeak ? (turnColor === 'w' ? 'b' : 'w') : turnColor;
          const speakerBot = speakerColor === 'w' ? whiteBotRef.current : blackBotRef.current;
          const otherBot = speakerColor === 'w' ? blackBotRef.current : whiteBotRef.current;

          void triggerDynamicDialogueAndVoice({
            runId,
            speakerBot,
            opponentBot: otherBot,
            speakerColor,
            moverColor: turnColor,
            ply: plyNumber,
            moveSan: san,
            evalBefore,
            evalAfter,
            boardAfter: nextState.board,
            movesSanSnapshot: movesRef.current.map((m) => m.san),
            eventTags,
            terminationOver: postTerm.over,
            winnerColor: postTerm.winnerColor,
          });
        }

        // Broadcast commentary on major shifts or periodic checkpoints
        if (
          postTerm.over ||
          eventTags.includes('blunder') ||
          eventTags.includes('comeback') ||
          eventTags.includes('decisive_advantage') ||
          plyNumber === 4 ||
          plyNumber % 6 === 0
        ) {
          void triggerLiveCommentary({
            runId,
            whiteName: whiteBotRef.current.name,
            blackName: blackBotRef.current.name,
            moveSan: san,
            ply: plyNumber,
            fen: nextFen,
            evalBefore,
            evalAfter,
            bestLineSan,
            eventTags,
          });
        }

        if (postTerm.over) {
          finalizeCurrentGame({
            result: postTerm.result || '1/2-1/2',
            termination: postTerm.termination || 'stalemate',
            winnerColor: postTerm.winnerColor,
            label: postTerm.label || 'Game Over',
          });
          return;
        }

        // Pacing delay governed by speed control
        const interMoveDelay = speedToDelayMs(gameSpeedRef.current);
        scheduleNextEngineTurn(epoch, interMoveDelay, expectedCtrlGen);
      }, delayMs);
    },
    [capabilities, finalizeCurrentGame, triggerDynamicDialogueAndVoice, triggerLiveCommentary]
  );

  // Smooth live clock ticker when battle is running with timed control
  useEffect(() => {
    if (battleStatus !== 'RUNNING' || selectedTimeControl.untimed) return;
    const id = window.setInterval(() => {
      const st = liveStateRef.current;
      const turn = st.turn;
      if (battleStatusRef.current !== 'RUNNING') return;
      clocksRef.current[turn] = Math.max(0, clocksRef.current[turn] - 100);
      if (turn === 'w') setWhiteClockMs(clocksRef.current.w);
      else setBlackClockMs(clocksRef.current.b);

      if (clocksRef.current[turn] <= 0) {
        const winner: Color = turn === 'w' ? 'b' : 'w';
        finalizeCurrentGame({
          result: winner === 'w' ? '1-0' : '0-1',
          termination: 'timeout',
          winnerColor: winner,
          label: `Time Out — ${winner === 'w' ? whiteBotRef.current.name : blackBotRef.current.name} wins`,
        });
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [battleStatus, selectedTimeControl.untimed, finalizeCurrentGame]);

  const startArenaBattleInternal = useCallback(
    (opts?: {
      skipSeriesReset?: boolean;
      overrideWhiteId?: string;
      overrideBlackId?: string;
      customStartFen?: string;
    }) => {
      const snap = getAutonomousBoardSnapshot();
      if (
        snap.permission !== 'granted' ||
        snap.activeBoardId !== 'nexus-brawl' ||
        snap.controlState !== 'SYSTEM_CONTROL'
      ) {
        return;
      }

      clearScheduledTimers();
      battleEpochRef.current += 1;

      const wId = opts?.overrideWhiteId || whiteBotRef.current.id;
      const bId = opts?.overrideBlackId || blackBotRef.current.id;
      const wBot = getBotById(wId) || whiteBotRef.current;
      const bBot = getBotById(bId) || blackBotRef.current;
      whiteBotRef.current = wBot;
      blackBotRef.current = bBot;

      const prepared = prepareFreshBoardState(opts?.customStartFen);
      if (!prepared) return;

      if (!opts?.skipSeriesReset) {
        setSeriesGameIndex(1);
        setSeriesScores({
          p1BotId: wBot.id,
          p2BotId: bBot.id,
          p1Score: 0,
          p2Score: 0,
          draws: 0,
        });
      }

      const hasInf = isInfinitBot(wBot) || isInfinitBot(bBot);
      brawlAudio.playBattleStart(hasInf);
      if (audioSettingsRef.current.ambienceEnabled && !audioSettingsRef.current.muted) {
        brawlAudio.startAmbience(hasInf);
      }

      setShowConfigDrawer(false);
      setBattleStatus('RUNNING');
      battleStatusRef.current = 'RUNNING';
      scheduleNextEngineTurn(battleEpochRef.current, Math.min(280, speedToDelayMs(gameSpeedRef.current)), snap.generation);
    },
    [prepareFreshBoardState, scheduleNextEngineTurn]
  );

  const pauseBattleInternal = useCallback(() => {
    clearScheduledTimers();
    battleEpochRef.current += 1;
    activelyComputingMoveRef.current = null;
    brawlEngine.stopAll();
    brawlAudio.stopAmbience();
    setThinkingColor(null);
    setBattleStatus('PAUSED');
    battleStatusRef.current = 'PAUSED';
  }, []);

  const resumeBattleInternal = useCallback(() => {
    const snap = getAutonomousBoardSnapshot();
    if (!canBoardExecuteAutonomous('nexus-brawl', snap.generation)) return;
    const hasInf = isInfinitBot(whiteBotRef.current) || isInfinitBot(blackBotRef.current);
    if (audioSettingsRef.current.ambienceEnabled && !audioSettingsRef.current.muted) {
      brawlAudio.startAmbience(hasInf);
    }
    setBattleStatus('RUNNING');
    battleStatusRef.current = 'RUNNING';
    scheduleNextEngineTurn(battleEpochRef.current, Math.min(160, speedToDelayMs(gameSpeedRef.current)), snap.generation);
  }, [scheduleNextEngineTurn]);

  const stopBattleInternal = useCallback(() => {
    clearScheduledTimers();
    battleEpochRef.current += 1;
    activelyComputingMoveRef.current = null;
    brawlEngine.stopAll();
    brawlAudio.stopAmbience();
    brawlAudio.stopAllVoices();
    setThinkingColor(null);
    setLiveTelemetry(null);
    setActiveTournamentMatchId(null);
    setBattleStatus('IDLE');
    battleStatusRef.current = 'IDLE';
  }, []);

  // Synchronize Arena Battle lifecycle with central AutonomousBoardController state
  useEffect(() => {
    const isThisBoard = autoCtrl.activeBoardId === 'nexus-brawl';
    if (isThisBoard && autoCtrl.controlState === 'SYSTEM_CONTROL') {
      if (battleStatusRef.current === 'IDLE' || battleStatusRef.current === 'FINISHED') {
        const pending = pendingStartOptsRef.current || undefined;
        pendingStartOptsRef.current = null;
        startArenaBattleInternal(pending);
      } else if (battleStatusRef.current === 'PAUSED') {
        resumeBattleInternal();
      }
      return;
    }

    if (isThisBoard && autoCtrl.controlState === 'PAUSED') {
      if (battleStatusRef.current === 'RUNNING') {
        pauseBattleInternal();
      }
      return;
    }

    if (!autoCtrl.pendingPromptBoardId) {
      pendingStartOptsRef.current = null;
    }
    if (battleStatusRef.current === 'RUNNING' || battleStatusRef.current === 'PAUSED') {
      stopBattleInternal();
    }
  }, [
    autoCtrl.activeBoardId,
    autoCtrl.controlState,
    autoCtrl.generation,
    autoCtrl.pendingPromptBoardId,
    pauseBattleInternal,
    resumeBattleInternal,
    startArenaBattleInternal,
    stopBattleInternal,
  ]);

  function startArenaBattle(opts?: {
    skipSeriesReset?: boolean;
    overrideWhiteId?: string;
    overrideBlackId?: string;
    customStartFen?: string;
  }) {
    brawlAudio.unlockFromGesture();
    pendingStartOptsRef.current = opts || {};
    const outcome = requestBoardControl('nexus-brawl', 'BOT BRAWLS Arena');
    if (outcome === 'activated') {
      const pending = pendingStartOptsRef.current || undefined;
      pendingStartOptsRef.current = null;
      startArenaBattleInternal(pending);
    }
  }

  function handlePauseResume() {
    brawlAudio.unlockFromGesture();
    if (battleStatus === 'RUNNING') {
      pauseAutonomousControl('nexus-brawl');
      pauseBattleInternal();
    } else if (battleStatus === 'PAUSED') {
      resumeAutonomousControl('nexus-brawl', 'BOT BRAWLS Arena');
    }
  }

  function handleStopBattle() {
    stopBattleInternal();
    takeBackBoardControl('nexus-brawl');
  }

  function handleSelectGameSpeed(spd: GameSpeed) {
    setGameSpeed(spd);
    gameSpeedRef.current = spd;
    const nextDelay = speedToDelayMs(spd);
    setAutonomousSpeedMs(nextDelay);
    if (
      battleStatusRef.current === 'RUNNING' &&
      activelyComputingMoveRef.current === null &&
      turnTimerRef.current !== null &&
      canBoardExecuteAutonomous('nexus-brawl', ctrlGenRef.current)
    ) {
      window.clearTimeout(turnTimerRef.current);
      turnTimerRef.current = null;
      scheduleNextEngineTurn(battleEpochRef.current, nextDelay, ctrlGenRef.current);
    }
  }

  function switchBrawlBot(side: Color, nextBotId: string) {
    const nextBot = getBotById(nextBotId);
    if (!nextBot) return;
    const currentBot = side === 'w' ? whiteBotRef.current : blackBotRef.current;
    if (currentBot.id === nextBot.id) return;

    brawlAudio.unlockFromGesture();
    if (side === 'w') {
      applyWhiteBotSelection(nextBot.id);
    } else {
      applyBlackBotSelection(nextBot.id);
    }

    if (
      battleStatusRef.current === 'RUNNING' &&
      audioSettingsRef.current.ambienceEnabled &&
      !audioSettingsRef.current.muted
    ) {
      brawlAudio.startAmbience(
        isInfinitBot(whiteBotRef.current) || isInfinitBot(blackBotRef.current)
      );
    }

    setSwitchedSideFlash({ side, botName: nextBot.name });
    if (switchedSideTimerRef.current) {
      window.clearTimeout(switchedSideTimerRef.current);
    }
    switchedSideTimerRef.current = window.setTimeout(() => {
      setSwitchedSideFlash(null);
    }, 2800);

    if (battleStatusRef.current === 'RUNNING' || battleStatusRef.current === 'PAUSED') {
      setLastEventBanner(
        `${side === 'w' ? 'WHITE' : 'BLACK'} TAKEOVER · ${nextBot.name} (${formatBotRating(nextBot)})`
      );
    }
    pushToast(
      `${side === 'w' ? 'White' : 'Black'} fighter switched to ${nextBot.name} (${formatBotRating(nextBot)}). Match preserved.`,
      'info'
    );

    if (
      battleStatusRef.current === 'RUNNING' &&
      activelyComputingMoveRef.current === side &&
      canBoardExecuteAutonomous('nexus-brawl', ctrlGenRef.current)
    ) {
      if (turnTimerRef.current) {
        window.clearTimeout(turnTimerRef.current);
        turnTimerRef.current = null;
      }
      battleEpochRef.current += 1;
      activelyComputingMoveRef.current = null;
      brawlEngine.stopSide(side);
      setThinkingColor(null);
      setLiveTelemetry(null);
      scheduleNextEngineTurn(battleEpochRef.current, 140, ctrlGenRef.current);
    }
  }

  function handleStartNextSeriesGame() {
    const nextIdx = seriesGameIndex + 1;
    setSeriesGameIndex(nextIdx);
    if (swapColorsPerGame) {
      const nextW = blackBotId;
      const nextB = whiteBotId;
      setWhiteBotId(nextW);
      setBlackBotId(nextB);
      startArenaBattle({ skipSeriesReset: true, overrideWhiteId: nextW, overrideBlackId: nextB });
    } else {
      startArenaBattle({ skipSeriesReset: true });
    }
  }

  function launchTournamentFixture(match: BrawlTournamentMatch, planOverride?: ActiveTournamentPlan) {
    const plan = planOverride || activeTournamentRef.current;
    if (!plan || !match.whiteBotId || !match.blackBotId) return;
    const wId = match.whiteBotId;
    const bId = match.blackBotId;
    setWhiteBotId(wId);
    setBlackBotId(bId);
    setWhiteThinkMs(plan.fairThinkMs);
    setBlackThinkMs(plan.fairThinkMs);
    whiteThinkMsRef.current = plan.fairThinkMs;
    blackThinkMsRef.current = plan.fairThinkMs;
    setWhiteDepthCap(0);
    setBlackDepthCap(0);
    setActiveTournamentMatchId(match.id);
    activeTournamentMatchIdRef.current = match.id;
    setActiveTab('arena');
    brawlAudio.playTournamentAnnounce();
    startArenaBattle({
      skipSeriesReset: false,
      overrideWhiteId: wId,
      overrideBlackId: bId,
      customStartFen: STANDARD_FEN,
    });
  }

  function handleLoadArchiveIntoReplay(game: BrawlCompletedGameRecord) {
    handleStopBattle();
    setWhiteBotId(game.whiteBotId);
    setBlackBotId(game.blackBotId);
    const startSt = fenToState(game.initialFen) || createInitialChessState();
    // Reconstruct timeline safely from initial FEN + PGN SAN/UCI moves? Simplest: send to Analysis or rebuild via parsePgn
    setCustomFenInput(game.initialFen || STANDARD_FEN);
    setInitialStateSnapshot(startSt);
    setActiveTab('arena');
    onAnalyzePgn(game.pgn, `${game.whiteName} vs ${game.blackName}`);
  }

  function swapConfiguredSides() {
    const prevW = whiteBotId;
    const prevB = blackBotId;
    const prevWT = whiteThinkMs;
    const prevBT = blackThinkMs;
    const prevWD = whiteDepthCap;
    const prevBD = blackDepthCap;
    setWhiteBotId(prevB);
    setBlackBotId(prevW);
    setWhiteThinkMs(prevBT);
    setBlackThinkMs(prevWT);
    setWhiteDepthCap(prevBD);
    setBlackDepthCap(prevWD);
  }

  // Compute displayed board / eval / move highlight cleanly (supporting non-destructive replay scrub)
  const effectivePly =
    viewPly === null ? moves.length : Math.max(0, Math.min(moves.length, viewPly));
  const displayedState = statesTimeline[effectivePly] || initialStateSnapshot;
  const displayedLastMove = lastMovesTimeline[effectivePly] || null;
  const displayedEval = evalTimeline[effectivePly] || { scoreCp: 0, mateIn: null };
  const isScrubbingHistory = viewPly !== null && viewPly < moves.length;

  const evalWhitePct = evalToWhitePercent(displayedEval.scoreCp, displayedEval.mateIn);
  const evalLabel = formatEvalText(displayedEval.scoreCp, displayedEval.mateIn);

  // Move pairs for move-list table
  const movePairs = useMemo(() => {
    const pairs: Array<{
      moveNumber: number;
      white?: { san: string; ply: number };
      black?: { san: string; ply: number };
    }> = [];
    for (let i = 0; i < moves.length; i += 2) {
      pairs.push({
        moveNumber: Math.floor(i / 2) + 1,
        white: moves[i] ? { san: moves[i].san, ply: i + 1 } : undefined,
        black: moves[i + 1] ? { san: moves[i + 1].san, ply: i + 2 } : undefined,
      });
    }
    return pairs;
  }, [moves]);

  const currentPgn = useMemo(
    () =>
      buildPgn({
        movesSan: moves.map((m) => m.san),
        whiteName: `${whiteBot.name} (${formatBotRating(whiteBot)})`,
        blackName: `${blackBot.name} (${formatBotRating(blackBot)})`,
        result: (resultBanner?.result as '1-0' | '0-1' | '1/2-1/2') || '*',
        event: 'NEXUS CHESS — ENGINE BRAWL',
        timeControl: selectedTimeControl.label,
        initialFen:
          stateToFen(initialStateSnapshot) === STANDARD_FEN
            ? undefined
            : stateToFen(initialStateSnapshot),
      }),
    [moves, whiteBot, blackBot, resultBanner, selectedTimeControl.label, initialStateSnapshot]
  );

  // Render helper for Engine Fighter Card
  function renderFighterCard(side: Color, compact = false) {
    const bot = side === 'w' ? whiteBot : blackBot;
    const identity = side === 'w' ? whiteIdentity : blackIdentity;
    const isThinking = thinkingColor === side && battleStatus === 'RUNNING';
    const isSpeaking = speakingColor === side;
    const justSwitched = switchedSideFlash?.side === side;
    const isVoiceMuted =
      audioSettings.muted ||
      !audioSettings.voicesEnabled ||
      (side === 'w' ? audioSettings.muteWhiteVoice : audioSettings.muteBlackVoice);
    const clockMs = side === 'w' ? whiteClockMs : blackClockMs;
    const sideLabel = side === 'w' ? 'WHITE' : 'BLACK';
    const isInf = isInfinitBot(bot);

    return (
      <div
        className={`rounded-2xl border p-4 transition-all ${
          justSwitched
            ? 'border-emerald-400/80 bg-[#0D1A18] shadow-[0_0_28px_-8px_rgba(16,185,129,0.65)]'
            : isThinking
              ? 'border-cyan-400/70 bg-[#0F1629] shadow-[0_0_28px_-10px_rgba(34,211,238,0.55)]'
              : isSpeaking
                ? 'border-violet-400/75 bg-[#121028] shadow-[0_0_28px_-10px_rgba(168,85,247,0.55)]'
                : isInf
                  ? 'border-violet-400/35 bg-[#0A0914]'
                  : 'border-white/10 bg-[#0D101B]'
        }`}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-3 min-w-0">
            {isInf ? (
              <InfinitEmblemSvg className={`${compact ? 'w-11 h-11' : 'w-13 h-13'} shrink-0`} />
            ) : (
              <BotAvatarSvg bot={bot} className={`${compact ? 'w-11 h-11' : 'w-13 h-13'} shrink-0`} />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                <span
                  className={`inline-block h-2 w-2 rounded-xs border ${
                    side === 'w' ? 'bg-white border-slate-300' : 'bg-slate-900 border-slate-500'
                  }`}
                />
                <span>{sideLabel}</span>
                <span>·</span>
                <span className="text-violet-300 tabular-nums">{formatBotRating(bot)}</span>
              </div>
              <h3 className="font-display text-sm sm:text-base font-extrabold text-white truncate">
                {bot.name}
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                {identity.archetype}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              updateAudioSettings(
                side === 'w'
                  ? { muteWhiteVoice: !audioSettings.muteWhiteVoice }
                  : { muteBlackVoice: !audioSettings.muteBlackVoice }
              )
            }
            title={isVoiceMuted ? `Unmute ${bot.name}` : `Mute ${bot.name}`}
            className={`rounded-lg border p-1.5 shrink-0 transition-colors ${
              isVoiceMuted
                ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
            }`}
          >
            {isVoiceMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* Voice hierarchy + Clock + In-Match Switch Bot Action */}
        <div className="mt-3 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-mono text-slate-400 truncate">
            {formatVoiceHierarchyBadge(identity.voiceHierarchy)}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                brawlAudio.unlockFromGesture();
                setBotSwitcherSide(side);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-violet-400/45 bg-violet-500/20 hover:bg-violet-500/35 px-2.5 py-1 text-[11px] font-extrabold text-white whitespace-nowrap"
            >
              <ArrowLeftRight className="h-3 w-3 text-cyan-300" />
              <span>SWITCH BOT</span>
            </button>
            {!selectedTimeControl.untimed ? (
              <span
                className={`font-mono text-sm font-extrabold tabular-nums px-2 py-0.5 rounded-md ${
                  isThinking
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/35'
                    : 'bg-[#070910] text-white border border-white/10'
                }`}
              >
                {formatClockMs(clockMs)}
              </span>
            ) : (
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {((side === 'w' ? whiteThinkMs : blackThinkMs) / 1000).toFixed(2)}s/mv
              </span>
            )}
          </div>
        </div>

        {justSwitched && (
          <div className="mt-2.5 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-mono font-bold text-emerald-200">
            Active takeover · Continuing from live board
          </div>
        )}

        {/* Live Computing or Speaking Indicator (only shown when genuinely active) */}
        {(isThinking || isSpeaking) && (
          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] font-mono">
            {isThinking ? (
              <span className="text-cyan-300 truncate tabular-nums">
                Computing{liveTelemetry?.depth ? ` · Depth ${liveTelemetry.depth}` : '...'}
                {liveTelemetry?.nps ? ` · ${Math.round(liveTelemetry.nps / 1000)}k NPS` : ''}
              </span>
            ) : (
              <span className="text-slate-500" />
            )}
            {isSpeaking && (
              <span className="inline-flex items-center gap-1 text-violet-300 font-bold shrink-0">
                <Volume2 className="h-3.5 w-3.5 animate-pulse" />
                <span>Speaking</span>
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  const leftSideColor: Color = flipped ? 'b' : 'w';
  const rightSideColor: Color = flipped ? 'w' : 'b';

  return (
    <div className="animate-panel-enter space-y-6">
      {/* Arena Header & Primary Mode Tabs */}
      <section className="rounded-3xl border border-violet-400/25 bg-[#0D101B] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono uppercase tracking-wider text-cyan-300">
            <Swords className="h-4 w-4 text-violet-400" />
            <span>NEXUS CHESS ARENA</span>
            <span className="text-slate-600">·</span>
            <span className="text-violet-300 font-bold">LET THE MACHINES FIGHT.</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            ENGINE BRAWL · AI vs AI Arena
          </h1>
          <p className="text-xs text-slate-400 max-w-2xl">
            Watch independent Stockfish &amp; ∞ INFINIT engines battle live with unscripted AI banter, hierarchical character voices, live commentary, and full brackets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'arena', label: 'Arena Battle', icon: Swords },
              { id: 'tournament', label: 'Tournament Mode', icon: Trophy },
              { id: 'archives', label: `Archives (${completedGames.length})`, icon: History },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold whitespace-nowrap transition-colors ${
                  active
                    ? 'border-violet-400 bg-gradient-to-r from-violet-600 to-indigo-600 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setShowAudioMixer((s) => !s)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold whitespace-nowrap transition-colors ${
              showAudioMixer
                ? 'border-cyan-400 bg-cyan-500/20 text-white'
                : 'border-white/10 bg-[#070910] text-slate-200 hover:border-white/25'
            }`}
          >
            <Volume2 className="h-3.5 w-3.5 text-cyan-300" />
            <span>Audio &amp; Voices</span>
          </button>

          {onBackToChessHome && (
            <button
              type="button"
              onClick={onBackToChessHome}
              className="rounded-xl border border-white/10 bg-[#070910] hover:border-white/25 px-3 py-2 text-xs font-semibold text-slate-300 whitespace-nowrap"
            >
              Chess Home
            </button>
          )}
        </div>
      </section>

      {/* Expandable Audio & Voice Mixer */}
      {showAudioMixer && (
        <BrawlAudioMixer
          settings={audioSettings}
          whiteName={whiteBot.name}
          blackName={blackBot.name}
          onChange={updateAudioSettings}
        />
      )}

      {/* AI / TTS Error Alert if backend Gemini API fails */}
      {aiErrorBanner && (
        <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0" />
            <span className="truncate">{aiErrorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setAiErrorBanner(null)}
            className="text-[11px] font-bold text-amber-300 hover:text-white shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: ARENA BATTLE */}
      {activeTab === 'arena' && (
        <div className="space-y-5">
          {/* Match Setup & Configuration Panel */}
          <div className="rounded-3xl border border-white/10 bg-[#0D101B] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <SlidersHorizontal className="h-4 w-4 text-violet-400" />
                <span className="font-bold text-white">Match Setup</span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-300 font-semibold">
                  {whiteBot.name} vs {blackBot.name}
                </span>
                {seriesTargetGames > 1 && (
                  <>
                    <span className="text-slate-600">·</span>
                    <span className="font-mono text-cyan-300 tabular-nums">
                      Game {seriesGameIndex}/{seriesTargetGames} ({seriesScores.p1Score}–{seriesScores.p2Score})
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    brawlAudio.unlockFromGesture();
                    setBotSwitcherSide('w');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/45 bg-violet-500/20 hover:bg-violet-500/30 px-3 py-1.5 text-xs font-extrabold text-white whitespace-nowrap"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5 text-cyan-300" />
                  <span>SWITCH BOT</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfigDrawer((v) => !v)}
                  className="rounded-lg border border-white/15 bg-[#070910] hover:border-white/30 px-3 py-1.5 text-xs font-semibold text-slate-200 whitespace-nowrap"
                >
                  {showConfigDrawer ? 'Hide Match Config' : 'Configure Engines & FEN'}
                </button>
              </div>
            </div>

            {showConfigDrawer && (
              <div className="space-y-4 pt-2 border-t border-white/10">
                {/* Famous Matchups */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    Featured Machine Rivalries
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    {FAMOUS_BRAWL_MATCHUPS.map((m) => {
                      const active = whiteBotId === m.whiteId && blackBotId === m.blackId;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            switchBrawlBot('w', m.whiteId);
                            switchBrawlBot('b', m.blackId);
                          }}
                          className={`rounded-xl border p-2.5 text-left transition-colors ${
                            active
                              ? 'border-violet-400 bg-violet-500/20 text-white'
                              : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                          }`}
                        >
                          <div className="text-xs font-bold text-white truncate">{m.label}</div>
                          <div className="text-[10px] text-slate-400 truncate mt-0.5">{m.subtitle}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* White vs Black Engine Selectors */}
                <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-3 items-center">
                  {/* White Side */}
                  <div className="rounded-2xl border border-white/10 bg-[#070910] p-3.5 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-white">White Engine</span>
                      <span className="font-mono text-violet-300 tabular-nums">{formatBotRating(whiteBot)}</span>
                    </div>
                    <select
                      value={whiteBotId}
                      onChange={(e) => switchBrawlBot('w', e.target.value)}
                      className="w-full rounded-xl border border-white/15 bg-[#0D101B] px-3 py-2 text-xs font-semibold text-white focus:border-violet-400 focus:outline-none"
                    >
                      {ALL_BRAWL_OPPONENTS.map((b) => (
                        <option key={b.id} value={b.id} className="bg-[#0B0E1A]">
                          {b.name} — {isInfinitBot(b) ? 'UNRATED · ∞' : `${b.rating} ELO`} ({b.tier})
                        </option>
                      ))}
                    </select>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Think Time (ms)</span>
                        <select
                          value={whiteThinkMs}
                          onChange={(e) => setWhiteThinkMs(Number(e.target.value))}
                          className="w-full rounded-lg border border-white/10 bg-[#0D101B] px-2 py-1.5 font-mono text-xs text-white"
                        >
                          {[250, 450, 650, 1000, 1500, 2200, 3500, 6000].map((ms) => (
                            <option key={ms} value={ms}>{ms} ms</option>
                          ))}
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Depth Cap</span>
                        <select
                          value={whiteDepthCap}
                          onChange={(e) => setWhiteDepthCap(Number(e.target.value))}
                          className="w-full rounded-lg border border-white/10 bg-[#0D101B] px-2 py-1.5 font-mono text-xs text-white"
                        >
                          <option value={0}>Default / Unrestricted</option>
                          {[2, 4, 6, 8, 10, 12, 16, 20].map((d) => (
                            <option key={d} value={d}>Depth {d}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>

                  {/* Swap Sides Button */}
                  <div className="flex justify-center">
                    <button
                      type="button"
                      disabled={battleStatus === 'RUNNING'}
                      onClick={swapConfiguredSides}
                      title="Swap White and Black engines"
                      className="rounded-xl border border-white/15 bg-[#070910] hover:border-violet-400/50 p-2.5 text-slate-200 disabled:opacity-40"
                    >
                      <ArrowLeftRight className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Black Side */}
                  <div className="rounded-2xl border border-white/10 bg-[#070910] p-3.5 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-white">Black Engine</span>
                      <span className="font-mono text-cyan-300 tabular-nums">{formatBotRating(blackBot)}</span>
                    </div>
                    <select
                      value={blackBotId}
                      onChange={(e) => switchBrawlBot('b', e.target.value)}
                      className="w-full rounded-xl border border-white/15 bg-[#0D101B] px-3 py-2 text-xs font-semibold text-white focus:border-cyan-400 focus:outline-none"
                    >
                      {ALL_BRAWL_OPPONENTS.map((b) => (
                        <option key={b.id} value={b.id} className="bg-[#0B0E1A]">
                          {b.name} — {isInfinitBot(b) ? 'UNRATED · ∞' : `${b.rating} ELO`} ({b.tier})
                        </option>
                      ))}
                    </select>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Think Time (ms)</span>
                        <select
                          value={blackThinkMs}
                          onChange={(e) => setBlackThinkMs(Number(e.target.value))}
                          className="w-full rounded-lg border border-white/10 bg-[#0D101B] px-2 py-1.5 font-mono text-xs text-white"
                        >
                          {[250, 450, 650, 1000, 1500, 2200, 3500, 6000].map((ms) => (
                            <option key={ms} value={ms}>{ms} ms</option>
                          ))}
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-400 space-y-1">
                        <span>Depth Cap</span>
                        <select
                          value={blackDepthCap}
                          onChange={(e) => setBlackDepthCap(Number(e.target.value))}
                          className="w-full rounded-lg border border-white/10 bg-[#0D101B] px-2 py-1.5 font-mono text-xs text-white"
                        >
                          <option value={0}>Default / Unrestricted</option>
                          {[2, 4, 6, 8, 10, 12, 16, 20].map((d) => (
                            <option key={d} value={d}>Depth {d}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                </div>

                {/* Time Control + Series + Starting FEN */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-400">Time Control</span>
                    <select
                      disabled={battleStatus === 'RUNNING'}
                      value={timeControlId}
                      onChange={(e) => setTimeControlId(e.target.value)}
                      className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 text-xs font-mono text-white"
                    >
                      {BRAWL_TIME_OPTIONS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label} ({t.category})
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="space-y-1 text-xs">
                    <span className="font-semibold text-slate-400 block">Series Length &amp; Color Swap</span>
                    <div className="flex items-center gap-2">
                      <select
                        disabled={battleStatus === 'RUNNING'}
                        value={seriesTargetGames}
                        onChange={(e) => setSeriesTargetGames(Number(e.target.value))}
                        className="flex-1 rounded-xl border border-white/15 bg-[#070910] px-3 py-2 text-xs font-mono text-white"
                      >
                        <option value={1}>Single Match (1 Game)</option>
                        <option value={3}>Best of 3 Games</option>
                        <option value={5}>Best of 5 Games</option>
                        <option value={10}>10-Game Marathon</option>
                      </select>
                      <button
                        type="button"
                        disabled={battleStatus === 'RUNNING' || seriesTargetGames === 1}
                        onClick={() => setSwapColorsPerGame((s) => !s)}
                        className={`rounded-xl border px-2.5 py-2 text-[11px] font-bold whitespace-nowrap disabled:opacity-40 ${
                          swapColorsPerGame
                            ? 'border-violet-400/50 bg-violet-500/20 text-white'
                            : 'border-white/10 bg-[#070910] text-slate-400'
                        }`}
                      >
                        Swap Colors
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-400">Starting Position / FEN</span>
                      <div className="flex gap-1.5">
                        {PRESET_POSITIONS.slice(0, 3).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            disabled={battleStatus === 'RUNNING'}
                            onClick={() => {
                              setCustomFenInput(p.fen);
                              setFenError(null);
                            }}
                            className="text-[10px] font-semibold text-cyan-300 hover:text-cyan-200 disabled:opacity-40"
                          >
                            {p.id === 'standard' ? 'Std' : p.id === 'najdorf' ? 'Najdorf' : 'KID'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="text"
                      disabled={battleStatus === 'RUNNING'}
                      value={customFenInput}
                      onChange={(e) => {
                        setCustomFenInput(e.target.value);
                        setFenError(null);
                      }}
                      placeholder="Paste custom FEN..."
                      className="w-full rounded-xl border border-white/15 bg-[#070910] px-3 py-2 text-[11px] font-mono text-white focus:border-violet-400 focus:outline-none"
                    />
                    {fenError && <p className="text-[11px] text-rose-400">{fenError}</p>}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* LIVE 3-COLUMN ARENA */}
          <div className="grid grid-cols-1 xl:grid-cols-[270px_minmax(0,1fr)_370px] gap-5 items-start">
            {/* LEFT PANEL: Bottom/Left Engine Card + Autonomous Control & Speed */}
            <div className="space-y-4">
              {renderFighterCard(leftSideColor)}

              <AutonomousControlBar
                boardId="nexus-brawl"
                boardLabel="BOT BRAWLS Arena"
                speedLabel={gameSpeed === 'turbo' ? 'Turbo' : `${gameSpeed}x`}
                speedOptions={([0.5, 1, 2, 'turbo'] as const).map((spd) => ({
                  label: spd === 'turbo' ? 'Turbo' : `${spd}x`,
                  ms: speedToDelayMs(spd),
                  active: gameSpeed === spd,
                  onSelect: () => handleSelectGameSpeed(spd),
                }))}
                compact
              />

              {/* Quick Arena Toggles & Speed */}
              <div className="rounded-2xl border border-white/10 bg-[#0D101B] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs font-bold text-white">
                  <span className="flex items-center gap-1.5">
                    <Zap className="h-3.5 w-3.5 text-amber-300" />
                    <span>Match Speed</span>
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {gameSpeed === 'turbo' ? 'Turbo' : `${gameSpeed}x`}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {([0.5, 1, 2, 'turbo'] as const).map((spd) => (
                    <button
                      key={String(spd)}
                      type="button"
                      onClick={() => handleSelectGameSpeed(spd)}
                      className={`rounded-lg border py-1.5 text-[11px] font-mono font-bold transition-colors ${
                        gameSpeed === spd
                          ? 'border-amber-400 bg-amber-500/20 text-white'
                          : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {spd === 'turbo' ? 'Turbo' : `${spd}x`}
                    </button>
                  ))}
                </div>

                {/* Quick Voice & Chat Toggles */}
                <div className="pt-2 border-t border-white/10 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateAudioSettings({ chatEnabled: !audioSettings.chatEnabled })}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                      audioSettings.chatEnabled
                        ? 'border-cyan-400/45 bg-cyan-500/15 text-cyan-200'
                        : 'border-white/10 bg-[#070910] text-slate-400'
                    }`}
                  >
                    Chat: {audioSettings.chatEnabled ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateAudioSettings({ voicesEnabled: !audioSettings.voicesEnabled })}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                      audioSettings.voicesEnabled
                        ? 'border-violet-400/45 bg-violet-500/15 text-violet-200'
                        : 'border-white/10 bg-[#070910] text-slate-400'
                    }`}
                  >
                    Voices: {audioSettings.voicesEnabled ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateAudioSettings({ liveCommentaryEnabled: !audioSettings.liveCommentaryEnabled })
                    }
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                      audioSettings.liveCommentaryEnabled
                        ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                        : 'border-white/10 bg-[#070910] text-slate-400'
                    }`}
                  >
                    Broadcast: {audioSettings.liveCommentaryEnabled ? 'On' : 'Off'}
                  </button>
                </div>
              </div>

              {/* Dual INFINIT Core Info */}
              {(isInfinitBot(whiteBot) || isInfinitBot(blackBot)) && (
                <div className="rounded-2xl border border-violet-400/35 bg-[#090814] p-3.5 text-[11px] space-y-1">
                  <div className="font-mono font-bold text-violet-300 flex items-center gap-1.5">
                    <InfinityIcon className="h-3.5 w-3.5" />
                    <span>∞ INFINIT Computation Active</span>
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    {isInfinitBot(whiteBot) && isInfinitBot(blackBot)
                      ? `Dual independent server Stockfish 17.1 NNUE slots running with equal ${Math.max(1, Math.floor((capabilities?.safeMaxThreads || 2) / 2))}-thread budget per side.`
                      : `Independent server Stockfish 17.1 NNUE process active for ∞ INFINIT (${capabilities?.recommendedThreads || 4} threads).`}
                  </p>
                </div>
              )}
            </div>

            {/* CENTER PANEL: Eval Bar + Large Chessboard + Subtitles + Transport */}
            <div className="space-y-4">
              {/* Major Event / Result Banner */}
              {(resultBanner || lastEventBanner) && (
                <div
                  className={`rounded-2xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-bold ${
                    resultBanner
                      ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100'
                      : 'border-amber-400/40 bg-amber-500/10 text-amber-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 shrink-0" />
                    <span>{resultBanner ? `${resultBanner.result} · ${resultBanner.label}` : lastEventBanner}</span>
                  </div>
                  {resultBanner && seriesGameIndex < seriesTargetGames && !activeTournamentMatchId && (
                    <button
                      type="button"
                      onClick={handleStartNextSeriesGame}
                      className="rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-1 text-[11px] font-extrabold text-slate-950 whitespace-nowrap"
                    >
                      Start Game {seriesGameIndex + 1}/{seriesTargetGames}
                    </button>
                  )}
                </div>
              )}

              {/* Eval Bar + Chessboard */}
              <div className="flex items-stretch justify-center gap-3">
                {/* Live Evaluation Bar */}
                <div className="w-7 sm:w-8 rounded-xl border border-white/15 bg-[#090B14] overflow-hidden flex flex-col justify-between select-none shrink-0">
                  <div className="flex-1 relative w-full bg-[#181B2C] flex flex-col justify-end">
                    <div
                      style={{ height: `${flipped ? 100 - evalWhitePct : evalWhitePct}%` }}
                      className={`w-full transition-all duration-300 ${
                        flipped ? 'bg-[#1D2235]' : 'bg-[#ECE9DF]'
                      }`}
                    />
                    <span
                      className={`absolute inset-x-0 text-center font-mono text-[9px] font-extrabold tabular-nums ${
                        evalWhitePct >= 50
                          ? 'bottom-1.5 text-slate-950'
                          : 'top-1.5 text-slate-100'
                      }`}
                    >
                      {evalLabel}
                    </span>
                  </div>
                </div>

                {/* Main Chessboard */}
                <div className="flex-1 max-w-[600px]">
                  <ChessBoardView
                    gameState={displayedState}
                    config={chessPrefs}
                    orientation={flipped ? 'b' : 'w'}
                    interactive={false}
                    lastMove={displayedLastMove}
                    captureFlashSquare={isScrubbingHistory ? null : captureFlashSquare}
                    maxWidthClass="max-w-[600px]"
                    boardContext="bot_game"
                    boardLabel="Engine Brawl Arena"
                  />
                </div>
              </div>

              {/* Live Voice Subtitles Strip */}
              {audioSettings.subtitlesEnabled && activeSubtitle && (
                <div className="rounded-2xl border border-violet-400/35 bg-[#0A0D18] px-4 py-3 flex items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 text-[11px] font-mono">
                      <span
                        className={`font-bold ${
                          activeSubtitle.speakerColor === 'w' ? 'text-white' : 'text-cyan-300'
                        }`}
                      >
                        {activeSubtitle.speakerName}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-violet-300 uppercase">{activeSubtitle.emotion}</span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-100 leading-snug">
                      “{activeSubtitle.text}”
                    </p>
                  </div>
                </div>
              )}

              {/* Primary Battle Transport & Replay Bar */}
              <div className="rounded-2xl border border-white/10 bg-[#0D101B] p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {battleStatus === 'IDLE' || battleStatus === 'FINISHED' ? (
                    <button
                      type="button"
                      onClick={() => startArenaBattle()}
                      className="nexus-cta-primary inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-600 hover:from-violet-500 hover:to-cyan-500 px-4 py-2 text-xs font-extrabold uppercase tracking-wider text-white whitespace-nowrap"
                    >
                      <Play className="h-3.5 w-3.5 fill-white" />
                      <span>{battleStatus === 'FINISHED' ? 'Rematch' : 'Start Battle'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handlePauseResume}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-500/20 hover:bg-amber-500/30 px-4 py-2 text-xs font-bold text-amber-100 whitespace-nowrap"
                    >
                      {battleStatus === 'RUNNING' ? (
                        <>
                          <Pause className="h-3.5 w-3.5" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>Resume</span>
                        </>
                      )}
                    </button>
                  )}

                  {(battleStatus === 'RUNNING' || battleStatus === 'PAUSED') && (
                    <button
                      type="button"
                      onClick={handleStopBattle}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 px-3 py-2 text-xs font-bold text-rose-200 whitespace-nowrap"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                      <span>Stop</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => startArenaBattle({ skipSeriesReset: true })}
                    title="Restart current game"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-3 py-2 text-xs font-semibold text-slate-200 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Restart</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFlipped((f) => !f)}
                    title="Flip camera orientation"
                    className="rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 p-2 text-slate-200"
                  >
                    <FlipVertical2 className="h-4 w-4" />
                  </button>
                </div>

                {/* Non-destructive Replay Scrub Controls */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={effectivePly <= 0}
                    onClick={() => setViewPly(0)}
                    title="Start of game"
                    className="rounded-lg border border-white/10 bg-[#070910] p-1.5 text-slate-300 hover:border-white/25 disabled:opacity-35"
                  >
                    <ChevronsLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={effectivePly <= 0}
                    onClick={() => setViewPly(Math.max(0, effectivePly - 1))}
                    title="Previous move"
                    className="rounded-lg border border-white/10 bg-[#070910] p-1.5 text-slate-300 hover:border-white/25 disabled:opacity-35"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="px-2 font-mono text-[11px] text-slate-300 tabular-nums">
                    {effectivePly}/{moves.length}
                  </span>
                  <button
                    type="button"
                    disabled={effectivePly >= moves.length}
                    onClick={() =>
                      setViewPly(effectivePly + 1 >= moves.length ? null : effectivePly + 1)
                    }
                    title="Next move"
                    className="rounded-lg border border-white/10 bg-[#070910] p-1.5 text-slate-300 hover:border-white/25 disabled:opacity-35"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!isScrubbingHistory}
                    onClick={() => setViewPly(null)}
                    title="Jump to live position"
                    className="rounded-lg border border-white/10 bg-[#070910] p-1.5 text-slate-300 hover:border-white/25 disabled:opacity-35"
                  >
                    <ChevronsRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Export / Analysis Shortcuts */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={moves.length === 0}
                    onClick={() =>
                      onAnalyzePgn(currentPgn, `${whiteBot.name} vs ${blackBot.name}`)
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-white/15 bg-[#070910] hover:border-violet-400/50 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Microscope className="h-3.5 w-3.5 text-violet-300" />
                    <span>Analyze</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenInfinitAnalysis(
                        moves.length > 0 ? currentPgn : stateToFen(displayedState),
                        `${whiteBot.name} vs ${blackBot.name}`
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-xl border border-violet-400/35 bg-violet-500/15 hover:bg-violet-500/25 px-2.5 py-1.5 text-[11px] font-bold text-violet-200 whitespace-nowrap"
                  >
                    <InfinityIcon className="h-3.5 w-3.5" />
                    <span>∞ Lab</span>
                  </button>
                </div>
              </div>
            </div>

            {/* RIGHT PANEL: Opposite Engine + AI Chat / Commentary / Moves */}
            <div className="space-y-4">
              {renderFighterCard(rightSideColor, true)}

              {/* Segmented Arena Feed */}
              <div className="rounded-3xl border border-white/10 bg-[#0D101B] overflow-hidden flex flex-col h-[500px]">
                <div className="grid grid-cols-3 border-b border-white/10 bg-[#080B14] p-1.5 gap-1">
                  {(
                    [
                      { id: 'chat', label: `AI Chat (${chatMessages.length})`, icon: MessageSquare },
                      { id: 'commentary', label: `Broadcast (${commentaryEntries.length})`, icon: Radio },
                      { id: 'moves', label: `Moves (${moves.length})`, icon: History },
                    ] as const
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = rightTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setRightTab(t.id)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 px-2 text-[11px] font-bold whitespace-nowrap transition-colors ${
                          active
                            ? 'bg-violet-600/30 text-white border border-violet-400/40'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{t.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* FEED BODY */}
                <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
                  {rightTab === 'chat' && (
                    <>
                      {!audioSettings.chatEnabled ? (
                        <div className="py-12 text-center space-y-2 text-xs text-slate-400">
                          <p>Character Chat is currently disabled.</p>
                          <button
                            type="button"
                            onClick={() => updateAudioSettings({ chatEnabled: true })}
                            className="text-violet-300 font-bold hover:underline"
                          >
                            Enable AI Chat
                          </button>
                        </div>
                      ) : chatMessages.length === 0 ? (
                        <div className="py-12 text-center space-y-1.5 text-xs text-slate-400">
                          <p className="font-semibold text-slate-300">No dialogue yet</p>
                          <p>
                            Start the battle to hear unscripted AI reactions grounded in real board moves and eval shifts.
                          </p>
                        </div>
                      ) : (
                        chatMessages.map((msg) => (
                          <div
                            key={msg.id}
                            className={`rounded-2xl border p-3 space-y-1.5 ${
                              msg.speakerColor === 'w'
                                ? 'border-white/15 bg-[#121626]'
                                : 'border-cyan-400/20 bg-[#0A1320]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className={`font-bold truncate ${
                                    msg.speakerColor === 'w' ? 'text-white' : 'text-cyan-300'
                                  }`}
                                >
                                  {msg.speakerName}
                                </span>
                                <span className="text-slate-600">·</span>
                                <span className="font-mono text-[10px] uppercase text-violet-300">
                                  {msg.emotion}
                                </span>
                                {msg.moveSan && (
                                  <>
                                    <span className="text-slate-600">·</span>
                                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                                      #{msg.ply} {msg.moveSan}
                                    </span>
                                  </>
                                )}
                              </div>
                              {msg.voiceAudioUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    brawlAudio.playImmediateVoiceClip({
                                      audioUrl: msg.voiceAudioUrl!,
                                      speakerColor: msg.speakerColor,
                                      messageId: msg.id,
                                      onStart: () => setSpeakingColor(msg.speakerColor),
                                      onEnd: () =>
                                        setSpeakingColor((c) =>
                                          c === msg.speakerColor ? null : c
                                        ),
                                    })
                                  }
                                  title="Replay character voice"
                                  className="rounded-md border border-white/10 bg-[#070910] p-1 text-slate-300 hover:text-white shrink-0"
                                >
                                  <Volume2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-slate-100 leading-relaxed">{msg.text}</p>
                          </div>
                        ))
                      )}
                    </>
                  )}

                  {rightTab === 'commentary' && (
                    <>
                      {commentaryEntries.length === 0 ? (
                        <div className="py-12 text-center space-y-1.5 text-xs text-slate-400">
                          <p className="font-semibold text-slate-300">Live Broadcast Desk Ready</p>
                          <p>
                            AI broadcast commentary highlights turning points alongside verified Stockfish evaluations.
                          </p>
                        </div>
                      ) : (
                        commentaryEntries.map((entry) => (
                          <div
                            key={entry.id}
                            className="rounded-2xl border border-amber-400/20 bg-[#10121E] p-3 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                              <span className="text-amber-300 font-bold">
                                AI Broadcast · Ply {entry.ply} ({entry.moveSan})
                              </span>
                              <span className="text-emerald-300 tabular-nums">
                                Eval: {entry.verifiedEvalLabel}
                              </span>
                            </div>
                            <div className="text-xs font-bold text-white">{entry.headline}</div>
                            <p className="text-xs text-slate-300 leading-relaxed">
                              {entry.commentary}
                            </p>
                          </div>
                        ))
                      )}
                    </>
                  )}

                  {rightTab === 'moves' && (
                    <>
                      {movePairs.length === 0 ? (
                        <div className="py-12 text-center text-xs text-slate-400">
                          No moves played yet.
                        </div>
                      ) : (
                        <div className="space-y-1 font-mono text-xs">
                          {movePairs.map((pair) => (
                            <div
                              key={pair.moveNumber}
                              className="grid grid-cols-[36px_1fr_1fr] gap-1 items-center"
                            >
                              <span className="text-slate-500 tabular-nums">
                                {pair.moveNumber}.
                              </span>
                              {pair.white ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setViewPly(
                                      pair.white!.ply === moves.length ? null : pair.white!.ply
                                    )
                                  }
                                  className={`rounded-lg px-2 py-1 text-left tabular-nums transition-colors ${
                                    effectivePly === pair.white.ply
                                      ? 'bg-violet-500/30 text-white font-bold'
                                      : 'text-slate-200 hover:bg-white/5'
                                  }`}
                                >
                                  {pair.white.san}
                                </button>
                              ) : (
                                <span />
                              )}
                              {pair.black ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setViewPly(
                                      pair.black!.ply === moves.length ? null : pair.black!.ply
                                    )
                                  }
                                  className={`rounded-lg px-2 py-1 text-left tabular-nums transition-colors ${
                                    effectivePly === pair.black.ply
                                      ? 'bg-cyan-500/30 text-white font-bold'
                                      : 'text-slate-200 hover:bg-white/5'
                                  }`}
                                >
                                  {pair.black.san}
                                </button>
                              ) : (
                                <span />
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: TOURNAMENT MODE */}
      {activeTab === 'tournament' && (
        <BrawlTournamentPanel
          activeTournament={activeTournament}
          activeMatchId={activeTournamentMatchId}
          completedGames={completedGames}
          autoAdvance={tournamentAutoAdvance}
          battleRunning={battleStatus === 'RUNNING'}
          onCreateTournament={(plan) => {
            brawlAudio.playTournamentAnnounce();
            setActiveTournament(plan);
            activeTournamentRef.current = plan;
          }}
          onLaunchTournamentMatch={(match) => launchTournamentFixture(match)}
          onToggleAutoAdvance={(next) => setTournamentAutoAdvance(next)}
          onResetTournament={() => {
            handleStopBattle();
            setActiveTournament(null);
            setActiveTournamentMatchId(null);
          }}
          onReplayGame={handleLoadArchiveIntoReplay}
          onAnalyzeGame={(pgn, title, useInf) =>
            useInf ? onOpenInfinitAnalysis(pgn, title) : onAnalyzePgn(pgn, title)
          }
        />
      )}

      {/* TAB 3: MATCH ARCHIVES */}
      {activeTab === 'archives' && (
        <div className="rounded-3xl border border-white/10 bg-[#0D101B] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-extrabold text-white">
                Completed Brawl Match Archives
              </h2>
              <p className="text-xs text-slate-400">
                Inspect PGNs, analyze critical positions in standard Analysis Lab or ∞ INFINIT, and review past machine clashes.
              </p>
            </div>
          </div>

          {completedGames.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Complete an Engine Brawl match or tournament fixture to save PGN archives here.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {completedGames.map((g) => (
                <div
                  key={g.id}
                  className="rounded-2xl border border-white/10 bg-[#070910] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="text-sm font-bold text-white truncate">
                      {g.whiteName} vs {g.blackName}
                    </div>
                    <div className="text-xs font-mono text-slate-400 tabular-nums">
                      {g.result} · {g.termination} · {g.movesCount} moves
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(g.pgn).catch(() => {});
                        pushToast('PGN copied to clipboard.', 'success');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#121628] px-2.5 py-1.5 text-[11px] font-semibold text-slate-200"
                    >
                      <Copy className="h-3 w-3" />
                      <span>PGN</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onAnalyzePgn(g.pgn, `${g.whiteName} vs ${g.blackName}`)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#121628] px-2.5 py-1.5 text-[11px] font-bold text-white"
                    >
                      <Microscope className="h-3 w-3 text-violet-300" />
                      <span>Lab</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenInfinitAnalysis(g.pgn, `${g.whiteName} vs ${g.blackName}`)
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-500/20 px-2.5 py-1.5 text-[11px] font-bold text-violet-200"
                    >
                      <InfinityIcon className="h-3 w-3" />
                      <span>∞</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <InMatchBotSwitcherModal
        open={botSwitcherSide !== null}
        onClose={() => setBotSwitcherSide(null)}
        currentBotId={(botSwitcherSide === 'b' ? blackBot : whiteBot).id}
        onSelectBot={(bot) => {
          if (!botSwitcherSide) return;
          switchBrawlBot(botSwitcherSide, bot.id);
          setBotSwitcherSide(null);
        }}
        targetSide={botSwitcherSide || 'w'}
        onChangeTargetSide={(s) => setBotSwitcherSide(s)}
        whiteBot={whiteBot}
        blackBot={blackBot}
        modeLabel={`BOT BRAWLS · SWITCH ${botSwitcherSide === 'b' ? 'BLACK' : 'WHITE'} FIGHTER`}
        subtitle="Switch either fighter at any point during the battle. Moves, clocks, evaluation, and broadcast continue uninterrupted."
      />
    </div>
  );
}
