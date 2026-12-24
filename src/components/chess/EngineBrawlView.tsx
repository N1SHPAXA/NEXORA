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
  generateLegalMoves,
  getCapturedAndMaterial,
  getPositionKey,
  isInCheck,
  moveToUci,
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
import { pickFallbackAiMove } from '../../engine/chessEngine';
import { stockfishService } from '../../engine/stockfishService';
import {
  generateBrawlLiveCommentary,
  generateDynamicBrawlDialogue,
  synthesizeCharacterVoice,
} from '../../services/brawlAiService';
import {
  canBoardExecuteAutonomous,
  canSideExecuteAutonomous,
  disconnectBoardController,
  doesControlledSideMatchTurn,
  formatControlledSideLabel,
  getAutonomousBoardSnapshot,
  pauseAutonomousControl,
  registerBoardCleanup,
  requestBoardControl,
  requestSideChange,
  resumeAutonomousControl,
  revokeAutonomousControlPermission,
  setAutonomousActivityStatus,
  setAutonomousSpeedMs,
  takeBackBoardControl,
  useAutonomousBoardControl,
  type ControlledSide,
} from '../../services/autonomousBoardController';
import { setBrawlMasterActive, useBrawlSettings } from '../../services/brawlPreferences';
import { BrawlControlHub } from '../brawl/BrawlControlHub';
import { BrawlMark } from '../brawl/BrawlLogo';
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
type ReactionSpeed = 'instant' | 'fast' | 'normal' | 'slow';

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

const REACTION_SPEED_OPTIONS: ReadonlyArray<{
  id: ReactionSpeed;
  label: string;
  sub: string;
}> = [
  { id: 'instant', label: 'Instant', sub: '0ms · Ready' },
  { id: 'fast', label: 'Fast', sub: '80ms' },
  { id: 'normal', label: 'Normal', sub: '300ms' },
  { id: 'slow', label: 'Slow', sub: '900ms' },
];

const SIDE_SELECTION_OPTIONS: ReadonlyArray<{
  id: ControlledSide;
  label: string;
  description: string;
}> = [
  { id: 'white', label: 'WHITE', description: 'System plays White only.' },
  { id: 'black', label: 'BLACK', description: 'System plays Black only.' },
  { id: 'both', label: 'BOTH', description: 'System plays both sides.' },
];

function speedToDelayMs(spd: ReactionSpeed): number {
  switch (spd) {
    case 'instant':
      return 0;
    case 'fast':
      return 80;
    case 'normal':
      return 300;
    case 'slow':
      return 900;
  }
}

function speedToEngineTuning(
  baseThinkMs: number,
  spd: ReactionSpeed
): { thinkTimeMs: number; maxDepthCap: number; bookDelayMs: number } {
  switch (spd) {
    case 'instant':
      return {
        thinkTimeMs: 25,
        maxDepthCap: 2,
        bookDelayMs: 0,
      };
    case 'fast':
      return {
        thinkTimeMs: Math.max(45, Math.min(140, Math.round(baseThinkMs * 0.2))),
        maxDepthCap: 4,
        bookDelayMs: 0,
      };
    case 'normal':
      return {
        thinkTimeMs: Math.max(120, Math.min(450, Math.round(baseThinkMs * 0.65))),
        maxDepthCap: 0,
        bookDelayMs: 60,
      };
    case 'slow':
      return {
        thinkTimeMs: Math.max(350, Math.min(4500, Math.round(baseThinkMs * 1.35))),
        maxDepthCap: 0,
        bookDelayMs: 140,
      };
  }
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
  const brawlSettings = useBrawlSettings();

  const [activeTab, setActiveTab] = useState<BrawlViewTab>('arena');
  const [rightTab, setRightTab] = useState<RightFeedTab>('chat');
  const [showAudioMixer, setShowAudioMixer] = useState(false);
  const [showConfigDrawer, setShowConfigDrawer] = useState(true);
  const [showLiveAnalysis, setShowLiveAnalysis] = useState(false);
  const showLiveAnalysisRef = useRef<boolean>(showLiveAnalysis);
  showLiveAnalysisRef.current = showLiveAnalysis;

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
  const [reactionSpeed, setReactionSpeed] = useState<ReactionSpeed>('normal');
  const [pendingSideChoice, setPendingSideChoice] = useState<ControlledSide | null>(null);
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
  const [brawlSelectedSq, setBrawlSelectedSq] = useState<[number, number] | null>(null);
  const [brawlPendingPromo, setBrawlPendingPromo] = useState<Move[] | null>(null);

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
  const resultBannerRef = useRef(resultBanner);
  resultBannerRef.current = resultBanner;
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
  const reactionSpeedRef = useRef<ReactionSpeed>(reactionSpeed);
  reactionSpeedRef.current = reactionSpeed;
  const audioSettingsRef = useRef<BrawlAudioSettings>(audioSettings);
  audioSettingsRef.current = audioSettings;
  const chatHistoryRef = useRef<BrawlChatMessage[]>([]);
  chatHistoryRef.current = chatMessages;
  const lastDialoguePlyRef = useRef<number>(-10);
  const dialogueInFlightRef = useRef<boolean>(false);
  const commentaryInFlightRef = useRef<boolean>(false);
  const turnTimerRef = useRef<number | null>(null);
  const turnScheduleTokenRef = useRef<number>(0);
  const turnWaitStartedAtRef = useRef<number>(0);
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
    forceFresh?: boolean;
  } | null>(null);
  const resumeExistingOnGrantRef = useRef<boolean>(false);
  const lastHandledAutoGenRef = useRef<number>(autoCtrl.generation);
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

  // Probe server INFINIT capabilities, prewarm local workers on mount, & clean up on unmount
  useEffect(() => {
    brawlEngine.prewarm();
    stockfishService.getInfinitCapabilities().then(setCapabilities).catch(() => {});
    const unregister = registerBoardCleanup('nexus-brawl', () => {
      const snap = getAutonomousBoardSnapshot();
      if (
        snap.pendingPromptBoardId === 'nexus-brawl' &&
        (battleStatusRef.current === 'RUNNING' ||
          battleStatusRef.current === 'PAUSED' ||
          resumeExistingOnGrantRef.current) &&
        movesRef.current.length > 0
      ) {
        resumeExistingOnGrantRef.current = true;
      } else {
        resumeExistingOnGrantRef.current = false;
      }
      battleEpochRef.current += 1;
      turnScheduleTokenRef.current += 1;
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
      turnScheduleTokenRef.current += 1;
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
      setBrawlSelectedSq(null);
      setBrawlPendingPromo(null);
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
        event: 'NEXORA CHESS — ENGINE DEATHBATTEL',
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

  // Core recursive Engine vs Engine loop (microtask for Instant, single timer otherwise, strict duplicate/stale protection)
  const scheduleNextEngineTurn = useCallback(
    (epoch: number, delayMs: number, expectedCtrlGen: number) => {
      if (epoch !== battleEpochRef.current) return;
      if (battleStatusRef.current !== 'RUNNING') return;
      if (!canBoardExecuteAutonomous('nexus-brawl', expectedCtrlGen)) return;

      const preTurn = liveStateRef.current.turn;
      if (!canSideExecuteAutonomous('nexus-brawl', preTurn, expectedCtrlGen)) {
        const snapNow = getAutonomousBoardSnapshot();
        if (
          snapNow.activeBoardId === 'nexus-brawl' &&
          snapNow.controlState === 'SYSTEM_CONTROL'
        ) {
          setAutonomousActivityStatus(
            'nexus-brawl',
            `Waiting for manual ${preTurn === 'w' ? 'White' : 'Black'} move (${formatControlledSideLabel(snapNow.controlledSide)})`
          );
        }
        return;
      }

      if (turnTimerRef.current) {
        window.clearTimeout(turnTimerRef.current);
        turnTimerRef.current = null;
      }
      const scheduleToken = ++turnScheduleTokenRef.current;
      turnWaitStartedAtRef.current = Date.now();

      const executeTurnStep = async () => {
        if (
          scheduleToken !== turnScheduleTokenRef.current ||
          epoch !== battleEpochRef.current ||
          battleStatusRef.current !== 'RUNNING' ||
          !canBoardExecuteAutonomous('nexus-brawl', expectedCtrlGen) ||
          activelyComputingMoveRef.current !== null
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
        if (!canSideExecuteAutonomous('nexus-brawl', turnColor, expectedCtrlGen)) {
          const snapWait = getAutonomousBoardSnapshot();
          setThinkingColor(null);
          setAutonomousActivityStatus(
            'nexus-brawl',
            `Waiting for manual ${turnColor === 'w' ? 'White' : 'Black'} move (${formatControlledSideLabel(snapWait.controlledSide)})`
          );
          return;
        }

        const startFenSnapshot = stateToFen(st);
        const legalNow = generateLegalMoves(st);
        if (legalNow.length === 0) {
          finalizeCurrentGame({
            result: '1/2-1/2',
            termination: 'stalemate',
            winnerColor: null,
            label: 'Draw — No legal moves',
          });
          return;
        }
        const activeBot = turnColor === 'w' ? whiteBotRef.current : blackBotRef.current;
        const oppBot = turnColor === 'w' ? blackBotRef.current : whiteBotRef.current;
        const rawThinkMs = turnColor === 'w' ? whiteThinkMsRef.current : blackThinkMsRef.current;
        const activeSpeed = reactionSpeedRef.current;
        const speedTuning = speedToEngineTuning(rawThinkMs, activeSpeed);
        const userDepthCap = turnColor === 'w' ? whiteDepthCapRef.current : blackDepthCapRef.current;
        const maxDepth =
          userDepthCap > 0 && speedTuning.maxDepthCap > 0
            ? Math.min(userDepthCap, speedTuning.maxDepthCap)
            : userDepthCap > 0
              ? userDepthCap
              : speedTuning.maxDepthCap;
        const activeIdentity = getBrawlCharacterIdentity(activeBot);

        setThinkingColor(turnColor);
        if (activeSpeed !== 'instant') {
          setLiveTelemetry(null);
          setAutonomousActivityStatus('nexus-brawl', `${activeBot.name} calculating move...`);
        }
        activelyComputingMoveRef.current = turnColor;

        const moveStartedAt = performance.now();
        let outcome: Awaited<ReturnType<typeof brawlEngine.computeMoveForSide>> | null = null;
        try {
          outcome = await brawlEngine.computeMoveForSide({
            side: turnColor,
            sideConfig: {
              bot: activeBot,
              thinkTimeMs: speedTuning.thinkTimeMs,
              maxDepth,
              bookDelayMs: speedTuning.bookDelayMs,
            },
            opponentIsInfinit: isInfinitBot(oppBot),
            fen: startFenSnapshot,
            state: st,
            legalMoves: legalNow,
            moveHistoryUci: movesRef.current.map((m) => m.uci),
            capabilities,
            onProgress:
              activeSpeed === 'instant'
                ? undefined
                : (snap) => {
                    if (epoch !== battleEpochRef.current) return;
                    if (!canSideExecuteAutonomous('nexus-brawl', turnColor, expectedCtrlGen)) return;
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
          const stillAuthorized =
            scheduleToken === turnScheduleTokenRef.current &&
            epoch === battleEpochRef.current &&
            battleStatusRef.current === 'RUNNING' &&
            canSideExecuteAutonomous('nexus-brawl', turnColor, expectedCtrlGen) &&
            liveStateRef.current.turn === turnColor &&
            stateToFen(liveStateRef.current) === startFenSnapshot;

          if (!stillAuthorized) {
            setThinkingColor(null);
            return;
          }
          // Recover smoothly with local heuristic fallback if worker/SSE threw unexpectedly
          const fb = pickFallbackAiMove(st, activeBot.rating || 1200);
          const fbMove = fb.move || legalNow[0];
          outcome = {
            move: fbMove,
            uci: moveToUci(fbMove),
            scoreCp: fb.evalCp,
            mateIn: null,
            depth: 1,
            nodes: 0,
            nps: 0,
            bestLineSan: [],
            source: 'fallback',
          };
        }
        if (activelyComputingMoveRef.current === turnColor) {
          activelyComputingMoveRef.current = null;
        }

        if (
          scheduleToken !== turnScheduleTokenRef.current ||
          epoch !== battleEpochRef.current ||
          battleStatusRef.current !== 'RUNNING' ||
          !canSideExecuteAutonomous('nexus-brawl', turnColor, expectedCtrlGen) ||
          liveStateRef.current.turn !== turnColor ||
          stateToFen(liveStateRef.current) !== startFenSnapshot
        ) {
          setThinkingColor(null);
          return;
        }

        const matchedMove = legalNow.find(
          (cand) =>
            cand.fr === outcome.move.fr &&
            cand.fc === outcome.move.fc &&
            cand.tr === outcome.move.tr &&
            cand.tc === outcome.move.tc &&
            cand.promo === outcome.move.promo
        );
        const verifiedMove = matchedMove || pickFallbackAiMove(st, activeBot.rating || 1200).move || legalNow[0];
        const verifiedUci = moveToUci(verifiedMove);

        const elapsedMs = Math.max(15, Math.round(performance.now() - moveStartedAt));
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

        const mv = verifiedMove;
        const capturedPiece = st.board[mv.tr][mv.tc];
        const nextState = applyMove(st, mv);
        const san = toAlgebraic(st, mv, nextState);
        const nextFen = stateToFen(nextState);
        const nextKey = getPositionKey(nextState);

        posCountsRef.current[nextKey] = (posCountsRef.current[nextKey] || 0) + 1;
        liveStateRef.current = nextState;

        const record: ChessMoveRecord = {
          uci: verifiedUci,
          san,
          fen: nextFen,
          from: verifiedUci.slice(0, 2),
          to: verifiedUci.slice(2, 4),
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
        const runId = matchRunIdRef.current;

        // Commit board & UI state immediately so refs and visible board never diverge
        const evalBefore = evalRef.current;
        const hasOutcomeEval = outcome.scoreCp !== null || outcome.mateIn !== null;
        const evalAfter: { scoreCp: number | null; mateIn: number | null } = hasOutcomeEval
          ? { scoreCp: outcome.scoreCp, mateIn: outcome.mateIn }
          : { scoreCp: evalBefore.scoreCp, mateIn: evalBefore.mateIn };
        const bestLineSan = outcome.bestLineSan;
        evalRef.current = evalAfter;

        setMoves([...movesRef.current]);
        setStatesTimeline((prev) => [...prev, nextState]);
        setLastMovesTimeline((prev) => [...prev, mv]);
        setEvalTimeline((prev) => [...prev, evalAfter]);
        setThinkingColor(null);
        setLiveTelemetry({ depth: outcome.depth, nps: outcome.nps, source: outcome.source });
        setAutonomousActivityStatus('nexus-brawl', `${activeBot.name} played ${san}`);

        if (showLiveAnalysisRef.current && !hasOutcomeEval && reactionSpeedRef.current !== 'instant') {
          void brawlEngine
            .evaluatePosition(nextFen)
            .then((refEval) => {
              if (matchRunIdRef.current !== runId) return;
              if (refEval.scoreCp === null && refEval.mateIn === null) return;
              const resolvedEval = { scoreCp: refEval.scoreCp, mateIn: refEval.mateIn };
              if (movesRef.current.length === plyNumber) {
                evalRef.current = resolvedEval;
              }
              setEvalTimeline((prev) => {
                if (plyNumber >= prev.length) return prev;
                const next = [...prev];
                next[plyNumber] = resolvedEval;
                return next;
              });
            })
            .catch(() => {
              // Non-blocking eval patch failure
            });
        }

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
          setLastEventBanner(
            showLiveAnalysisRef.current
              ? `EVAL SWING · ${san} (${formatEvalText(evalAfter.scoreCp, evalAfter.mateIn)})`
              : `BLUNDER ALERT · ${san}`
          );
        } else if (eventTags.includes('comeback')) {
          setLastEventBanner(`COMEBACK TURNAROUND · ${san}`);
        } else if (eventTags.includes('check')) {
          setLastEventBanner(`CHECK · ${san}`);
        } else if (eventTags.includes('castle')) {
          setLastEventBanner(`CASTLED · ${san}`);
        } else {
          setLastEventBanner(null);
        }

        // Decide whether AI Character Dialogue triggers organically on this ply (throttle during Instant speed)
        const isMajorEvent =
          postTerm.over ||
          eventTags.includes('blunder') ||
          eventTags.includes('comeback') ||
          eventTags.includes('decisive_advantage') ||
          eventTags.includes('heavy_capture');
        const pliesSinceDialogue = plyNumber - lastDialoguePlyRef.current;
        const allowDialogueAtCurrentSpeed =
          reactionSpeedRef.current !== 'instant' || postTerm.over || plyNumber === 1;

        if (
          allowDialogueAtCurrentSpeed &&
          ((isMajorEvent && pliesSinceDialogue >= 1) ||
            plyNumber === 1 ||
            plyNumber === 2 ||
            (pliesSinceDialogue >= 3 && Math.random() < activeIdentity.talkativeness * 0.72))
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

        // Broadcast commentary on major shifts or periodic checkpoints (only terminal/key moments in Instant)
        const allowCommentaryAtCurrentSpeed =
          reactionSpeedRef.current !== 'instant' || postTerm.over;
        if (
          allowCommentaryAtCurrentSpeed &&
          (postTerm.over ||
            eventTags.includes('blunder') ||
            eventTags.includes('comeback') ||
            eventTags.includes('decisive_advantage') ||
            plyNumber === 4 ||
            plyNumber % 6 === 0)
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
            bestLineSan: showLiveAnalysisRef.current ? bestLineSan : [],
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

        // Pacing delay governed immediately by reactionSpeedRef; never block on animations or audio
        if (canSideExecuteAutonomous('nexus-brawl', nextState.turn, expectedCtrlGen)) {
          const interMoveDelay = speedToDelayMs(reactionSpeedRef.current);
          scheduleNextEngineTurn(epoch, interMoveDelay, expectedCtrlGen);
        } else {
          const snapAfter = getAutonomousBoardSnapshot();
          setAutonomousActivityStatus(
            'nexus-brawl',
            `Waiting for manual ${nextState.turn === 'w' ? 'White' : 'Black'} move (${formatControlledSideLabel(snapAfter.controlledSide)})`
          );
        }
      };

      // Use cancellable 0ms macrotask for Instant so React commits every visible board update without blocking
      turnTimerRef.current = window.setTimeout(
        () => {
          turnTimerRef.current = null;
          void executeTurnStep();
        },
        Math.max(0, delayMs)
      );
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
      forceFresh?: boolean;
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
      turnScheduleTokenRef.current += 1;

      const wId = opts?.overrideWhiteId || whiteBotRef.current.id;
      const bId = opts?.overrideBlackId || blackBotRef.current.id;
      const wBot = getBotById(wId) || whiteBotRef.current;
      const bBot = getBotById(bId) || blackBotRef.current;
      whiteBotRef.current = wBot;
      blackBotRef.current = bBot;

      const shouldContinueLivePosition =
        !opts?.forceFresh &&
        !opts?.customStartFen &&
        !resultBannerRef.current &&
        battleStatusRef.current !== 'FINISHED' &&
        movesRef.current.length > 0 &&
        !evaluateTerminalState(liveStateRef.current, posCountsRef.current).over;

      const boardSnapshot = shouldContinueLivePosition
        ? liveStateRef.current
        : prepareFreshBoardState(opts?.customStartFen);
      if (!boardSnapshot) return;

      if (!shouldContinueLivePosition && !opts?.skipSeriesReset) {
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
      if (canSideExecuteAutonomous('nexus-brawl', boardSnapshot.turn, snap.generation)) {
        scheduleNextEngineTurn(battleEpochRef.current, 0, snap.generation);
      } else {
        setAutonomousActivityStatus(
          'nexus-brawl',
          `Waiting for manual ${boardSnapshot.turn === 'w' ? 'White' : 'Black'} move (${formatControlledSideLabel(snap.controlledSide)})`
        );
      }
    },
    [prepareFreshBoardState, scheduleNextEngineTurn]
  );

  const pauseBattleInternal = useCallback(() => {
    clearScheduledTimers();
    battleEpochRef.current += 1;
    turnScheduleTokenRef.current += 1;
    activelyComputingMoveRef.current = null;
    brawlEngine.stopAll();
    brawlAudio.stopAmbience();
    setThinkingColor(null);
    setBrawlSelectedSq(null);
    setBrawlPendingPromo(null);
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
    const turnNow = liveStateRef.current.turn;
    if (canSideExecuteAutonomous('nexus-brawl', turnNow, snap.generation)) {
      scheduleNextEngineTurn(battleEpochRef.current, 0, snap.generation);
    } else {
      setAutonomousActivityStatus(
        'nexus-brawl',
        `Waiting for manual ${turnNow === 'w' ? 'White' : 'Black'} move (${formatControlledSideLabel(snap.controlledSide)})`
      );
    }
  }, [scheduleNextEngineTurn]);

  const stopBattleInternal = useCallback(() => {
    clearScheduledTimers();
    battleEpochRef.current += 1;
    turnScheduleTokenRef.current += 1;
    activelyComputingMoveRef.current = null;
    brawlEngine.stopAll();
    brawlAudio.stopAmbience();
    brawlAudio.stopAllVoices();
    setThinkingColor(null);
    setLiveTelemetry(null);
    setBrawlSelectedSq(null);
    setBrawlPendingPromo(null);
    setActiveTournamentMatchId(null);
    setBattleStatus('IDLE');
    battleStatusRef.current = 'IDLE';
  }, []);

  // Synchronize Arena Battle lifecycle with central AutonomousBoardController state
  useEffect(() => {
    const genChanged = lastHandledAutoGenRef.current !== autoCtrl.generation;
    lastHandledAutoGenRef.current = autoCtrl.generation;

    const isThisBoard = autoCtrl.activeBoardId === 'nexus-brawl';
    if (isThisBoard && autoCtrl.controlState === 'SYSTEM_CONTROL') {
      if (autoCtrl.controlledSide) {
        setPendingSideChoice(autoCtrl.controlledSide);
      }
      if (
        battleStatusRef.current === 'IDLE' ||
        (battleStatusRef.current === 'FINISHED' && genChanged)
      ) {
        const shouldContinueExisting =
          resumeExistingOnGrantRef.current &&
          battleStatusRef.current === 'IDLE' &&
          movesRef.current.length > 0 &&
          !resultBannerRef.current;
        resumeExistingOnGrantRef.current = false;
        if (shouldContinueExisting) {
          resumeBattleInternal();
        } else {
          const pending = pendingStartOptsRef.current || undefined;
          pendingStartOptsRef.current = null;
          startArenaBattleInternal(pending);
        }
      } else if (battleStatusRef.current === 'PAUSED') {
        resumeExistingOnGrantRef.current = false;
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
      resumeExistingOnGrantRef.current = false;
    }
    if (battleStatusRef.current === 'RUNNING' || battleStatusRef.current === 'PAUSED') {
      if (
        autoCtrl.pendingPromptBoardId === 'nexus-brawl' &&
        movesRef.current.length > 0 &&
        !resultBannerRef.current
      ) {
        resumeExistingOnGrantRef.current = true;
      }
      stopBattleInternal();
    }
  }, [
    autoCtrl.activeBoardId,
    autoCtrl.controlState,
    autoCtrl.controlledSide,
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
    forceFresh?: boolean;
  }) {
    brawlAudio.unlockFromGesture();
    resumeExistingOnGrantRef.current = false;
    pendingStartOptsRef.current = opts || {};
    const outcome = requestBoardControl('nexus-brawl', 'Engine DEATHBATTEL Arena', pendingSideChoice);
    if (outcome === 'activated') {
      const pending = pendingStartOptsRef.current || undefined;
      pendingStartOptsRef.current = null;
      startArenaBattleInternal(pending);
    }
  }

  function handleGrantControlFromSection() {
    if (!pendingSideChoice) return;
    brawlAudio.unlockFromGesture();
    resumeExistingOnGrantRef.current = false;
    pendingStartOptsRef.current = null;
    const outcome = requestBoardControl('nexus-brawl', 'Engine DEATHBATTEL Arena', pendingSideChoice);
    if (outcome === 'activated') {
      startArenaBattleInternal();
    }
  }

  function handleSelectSideInSection(side: ControlledSide) {
    setPendingSideChoice(side);
    const snap = getAutonomousBoardSnapshot();
    const isActiveOrPaused =
      snap.activeBoardId === 'nexus-brawl' &&
      (snap.controlState === 'SYSTEM_CONTROL' || snap.controlState === 'PAUSED');
    if (isActiveOrPaused && snap.controlledSide !== side) {
      requestSideChange('nexus-brawl', 'Engine DEATHBATTEL Arena', side);
    }
  }

  function handlePauseResume() {
    brawlAudio.unlockFromGesture();
    if (battleStatus === 'RUNNING') {
      pauseAutonomousControl('nexus-brawl');
      pauseBattleInternal();
    } else if (battleStatus === 'PAUSED') {
      resumeAutonomousControl('nexus-brawl', 'Engine DEATHBATTEL Arena');
    }
  }

  function handleStopBattle() {
    stopBattleInternal();
    takeBackBoardControl('nexus-brawl');
  }

  function handleRevokeSystemControl() {
    stopBattleInternal();
    setPendingSideChoice(null);
    revokeAutonomousControlPermission();
  }

  function handleRestartBoard() {
    brawlAudio.unlockFromGesture();
    const snap = getAutonomousBoardSnapshot();
    if (
      snap.activeBoardId === 'nexus-brawl' &&
      snap.permission === 'granted' &&
      snap.controlState === 'SYSTEM_CONTROL'
    ) {
      startArenaBattleInternal({ skipSeriesReset: true, forceFresh: true });
      return;
    }
    stopBattleInternal();
    if (snap.activeBoardId === 'nexus-brawl' && snap.controlState === 'PAUSED') {
      takeBackBoardControl('nexus-brawl');
    }
    prepareFreshBoardState();
  }

  function handleSelectReactionSpeed(spd: ReactionSpeed) {
    const prevSpeed = reactionSpeedRef.current;
    setReactionSpeed(spd);
    reactionSpeedRef.current = spd;
    const nextDelay = speedToDelayMs(spd);
    setAutonomousSpeedMs(nextDelay);
    const snap = getAutonomousBoardSnapshot();
    if (
      battleStatusRef.current !== 'RUNNING' ||
      snap.activeBoardId !== 'nexus-brawl' ||
      snap.controlState !== 'SYSTEM_CONTROL'
    ) {
      return;
    }

    // Apply immediately if waiting between moves
    if (activelyComputingMoveRef.current === null && turnTimerRef.current !== null) {
      const elapsed = Math.max(0, Date.now() - turnWaitStartedAtRef.current);
      const remaining = spd === 'instant' ? 0 : Math.max(0, nextDelay - elapsed);
      window.clearTimeout(turnTimerRef.current);
      turnTimerRef.current = null;
      scheduleNextEngineTurn(battleEpochRef.current, remaining, snap.generation);
      return;
    }

    // Apply immediately mid-think when accelerating to Instant or Fast
    const computingSide = activelyComputingMoveRef.current;
    if (computingSide && nextDelay < speedToDelayMs(prevSpeed) && (spd === 'instant' || spd === 'fast')) {
      battleEpochRef.current += 1;
      turnScheduleTokenRef.current += 1;
      activelyComputingMoveRef.current = null;
      brawlEngine.stopSide(computingSide);
      setThinkingColor(null);
      scheduleNextEngineTurn(battleEpochRef.current, 0, snap.generation);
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

  const isThisBrawlActive =
    autoCtrl.activeBoardId === 'nexus-brawl' &&
    autoCtrl.permission === 'granted' &&
    autoCtrl.controlState === 'SYSTEM_CONTROL';

  const isThisBrawlPaused =
    autoCtrl.activeBoardId === 'nexus-brawl' && autoCtrl.controlState === 'PAUSED';

  const isHumanTurnInBrawl =
    activeTab === 'arena' &&
    !resultBanner &&
    !isScrubbingHistory &&
    !thinkingColor &&
    !isThisBrawlPaused &&
    (isThisBrawlActive
      ? battleStatus === 'RUNNING' &&
        autoCtrl.controlledSide !== null &&
        !doesControlledSideMatchTurn(autoCtrl.controlledSide, displayedState.turn)
      : battleStatus !== 'FINISHED');

  const brawlLegalMoves = useMemo(() => {
    if (!isHumanTurnInBrawl) return [];
    return generateLegalMoves(displayedState);
  }, [isHumanTurnInBrawl, displayedState]);

  const brawlSelectedTargets = useMemo(() => {
    if (!isHumanTurnInBrawl || !brawlSelectedSq) return [];
    return brawlLegalMoves.filter(
      (m) => m.fr === brawlSelectedSq[0] && m.fc === brawlSelectedSq[1]
    );
  }, [isHumanTurnInBrawl, brawlSelectedSq, brawlLegalMoves]);

  function commitManualBrawlMove(mv: Move) {
    const snap = getAutonomousBoardSnapshot();
    const isSystemRunningOnBrawl =
      snap.activeBoardId === 'nexus-brawl' &&
      snap.permission === 'granted' &&
      snap.controlState === 'SYSTEM_CONTROL';

    if (snap.activeBoardId === 'nexus-brawl' && snap.controlState === 'PAUSED') {
      return;
    }

    const st = liveStateRef.current;
    if (isSystemRunningOnBrawl && doesControlledSideMatchTurn(snap.controlledSide, st.turn)) {
      return;
    }

    const legal = generateLegalMoves(st);
    const verifiedMove = legal.find(
      (cand) =>
        cand.fr === mv.fr &&
        cand.fc === mv.fc &&
        cand.tr === mv.tr &&
        cand.tc === mv.tc &&
        cand.promo === mv.promo
    );
    if (!verifiedMove) return;

    const moverColor = st.turn;
    const tc = selectedTimeControlRef.current;
    if (isSystemRunningOnBrawl && !tc.untimed && tc.incrementSec > 0) {
      const updatedClock = clocksRef.current[moverColor] + tc.incrementSec * 1000;
      clocksRef.current[moverColor] = updatedClock;
      if (moverColor === 'w') setWhiteClockMs(updatedClock);
      else setBlackClockMs(updatedClock);
    }

    const capturedPiece = st.board[verifiedMove.tr][verifiedMove.tc];
    const nextState = applyMove(st, verifiedMove);
    const san = toAlgebraic(st, verifiedMove, nextState);
    const uci = moveToUci(verifiedMove);
    const nextFen = stateToFen(nextState);
    const nextKey = getPositionKey(nextState);

    posCountsRef.current[nextKey] = (posCountsRef.current[nextKey] || 0) + 1;
    liveStateRef.current = nextState;

    const record: ChessMoveRecord = {
      uci,
      san,
      fen: nextFen,
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      color: moverColor,
      captured: capturedPiece?.type || (verifiedMove.enPassant ? 'p' : null),
      castle: verifiedMove.castle || null,
      promo: verifiedMove.promo || null,
      isCheck: san.includes('+'),
      isCheckmate: san.includes('#'),
      playedAtMs: Date.now(),
    };

    movesRef.current = [...movesRef.current, record];
    const prevEval = evalRef.current;

    setMoves([...movesRef.current]);
    setStatesTimeline((prev) => [...prev, nextState]);
    setLastMovesTimeline((prev) => [...prev, verifiedMove]);
    setEvalTimeline((prev) => [...prev, prevEval]);
    setBrawlSelectedSq(null);
    setBrawlPendingPromo(null);
    setCaptureFlashSquare(
      capturedPiece || verifiedMove.enPassant ? [verifiedMove.tr, verifiedMove.tc] : null
    );
    if (isSystemRunningOnBrawl) {
      setAutonomousActivityStatus('nexus-brawl', `User played ${san}`);
    }

    const postTerm = evaluateTerminalState(nextState, posCountsRef.current);
    const inChk = isInCheck(nextState.board, nextState.turn);
    const moverBot = moverColor === 'w' ? whiteBotRef.current : blackBotRef.current;
    const moverVoice = getBrawlCharacterIdentity(moverBot).voiceHierarchy;

    if (postTerm.over && postTerm.termination === 'checkmate') {
      brawlAudio.playCheckmate(moverVoice);
    } else if (inChk) {
      brawlAudio.playCheck(moverVoice);
    } else if (verifiedMove.castle) {
      brawlAudio.playCastle(moverVoice);
    } else if (capturedPiece || verifiedMove.enPassant) {
      brawlAudio.playCapture(moverVoice);
    } else {
      brawlAudio.playMove(moverVoice);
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

    if (
      isSystemRunningOnBrawl &&
      canSideExecuteAutonomous('nexus-brawl', nextState.turn, snap.generation)
    ) {
      const interMoveDelay = speedToDelayMs(reactionSpeedRef.current);
      scheduleNextEngineTurn(battleEpochRef.current, interMoveDelay, snap.generation);
    }
  }

  function handleBrawlSquareClick(r: number, c: number) {
    if (!isHumanTurnInBrawl || brawlPendingPromo) return;
    const matching = brawlSelectedTargets.filter((m) => m.tr === r && m.tc === c);
    if (matching.length > 0) {
      if (matching.length > 1 && matching[0].promo) {
        setBrawlPendingPromo(matching);
      } else {
        commitManualBrawlMove(matching[0]);
      }
      return;
    }
    const piece = displayedState.board[r][c];
    if (piece && piece.color === displayedState.turn) {
      setBrawlSelectedSq([r, c]);
    } else {
      setBrawlSelectedSq(null);
    }
  }

  function canBrawlDragPiece(r: number, c: number): boolean {
    if (!isHumanTurnInBrawl || brawlPendingPromo) return false;
    const piece = displayedState.board[r][c];
    return Boolean(piece && piece.color === displayedState.turn);
  }

  function handleBrawlMoveDrop(fr: number, fc: number, tr: number, tc: number) {
    if (!isHumanTurnInBrawl || brawlPendingPromo) return;
    if (fr === tr && fc === tc) return;
    const matching = brawlLegalMoves.filter(
      (m) => m.fr === fr && m.fc === fc && m.tr === tr && m.tc === tc
    );
    if (matching.length > 0) {
      if (matching.length > 1 && matching[0].promo) {
        setBrawlPendingPromo(matching);
      } else {
        commitManualBrawlMove(matching[0]);
      }
    }
  }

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
        event: 'NEXORA CHESS — ENGINE DEATHBATTEL',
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
    const isBrawlBoardSelected =
      autoCtrl.activeBoardId === 'nexus-brawl' &&
      autoCtrl.permission === 'granted' &&
      autoCtrl.controlledSide !== null;
    const sideIsSystemControlled =
      isBrawlBoardSelected && doesControlledSideMatchTurn(autoCtrl.controlledSide, side);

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
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400">
                <span
                  className={`inline-block h-2 w-2 rounded-xs border ${
                    side === 'w' ? 'bg-white border-slate-300' : 'bg-slate-900 border-slate-500'
                  }`}
                />
                <span>{sideLabel}</span>
                <span>·</span>
                <span className="text-violet-300 tabular-nums">{formatBotRating(bot)}</span>
                {isBrawlBoardSelected && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider ${
                      sideIsSystemControlled
                        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                        : 'bg-slate-800 text-slate-300 border border-white/15'
                    }`}
                  >
                    {sideIsSystemControlled ? 'SYSTEM' : 'MANUAL'}
                  </span>
                )}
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
            <span>NEXORA CHESS ARENA</span>
            <span className="text-slate-600">·</span>
            <span className="text-violet-300 font-bold">LET THE MACHINES FIGHT.</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            ENGINE DEATHBATTEL · AI vs AI Arena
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

          <button
            type="button"
            onClick={() => {
              setBrawlMasterActive(!brawlSettings.active, { openPanel: true, autoScan: true });
            }}
            title="Toggle BRAWL floating chess assistant"
            aria-label={brawlSettings.active ? 'Deactivate BRAWL' : 'Activate BRAWL'}
            aria-pressed={brawlSettings.active}
            className={`brawl-glass-btn inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-extrabold tracking-wide whitespace-nowrap transition-all ${
              brawlSettings.active
                ? 'border-purple-300/80 bg-gradient-to-r from-violet-600/35 to-indigo-600/25 text-white shadow-[0_0_20px_-4px_rgba(168,85,247,0.85)]'
                : 'border-white/12 bg-[#070910] text-slate-300 hover:border-purple-400/55 hover:text-white'
            }`}
          >
            <BrawlMark size="xs" active={brawlSettings.active} animated={brawlSettings.active} />
            <span>BRAWL · {brawlSettings.active ? 'ON' : 'OFF'}</span>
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

      {/* Unified NEXORA BRAWL Master Control Hub (ACTIVE / INACTIVE + 4 Purple Boxes) */}
      <BrawlControlHub />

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
          <div className="grid grid-cols-1 xl:grid-cols-[315px_minmax(0,1fr)_350px] gap-5 items-start">
            {/* LEFT PANEL: Dedicated SYSTEM CONTROL Section + Left Fighter Card */}
            <div className="space-y-4">
              {/* DEDICATED SYSTEM CONTROL SECTION */}
              <section
                aria-label="SYSTEM CONTROL"
                data-brawl-system-control="true"
                className={`rounded-2xl border p-4 space-y-3.5 transition-colors ${
                  isThisBrawlActive
                    ? 'border-emerald-400/50 bg-gradient-to-b from-[#0A1718] to-[#080B14] shadow-[0_0_28px_-12px_rgba(16,185,129,0.55)]'
                    : isThisBrawlPaused
                      ? 'border-amber-400/50 bg-gradient-to-b from-[#17130A] to-[#080B14]'
                      : 'border-violet-400/35 bg-gradient-to-b from-[#101222] to-[#080B14]'
                }`}
              >
                {/* Header & Control Status Badge */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        isThisBrawlActive
                          ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                          : isThisBrawlPaused
                            ? 'bg-amber-400'
                            : 'bg-slate-400'
                      }`}
                    />
                    <h2 className="font-display text-xs font-extrabold uppercase tracking-widest text-white">
                      SYSTEM CONTROL
                    </h2>
                  </div>
                  <span
                    data-brawl-control-status={
                      isThisBrawlActive
                        ? 'SYSTEM CONTROL'
                        : isThisBrawlPaused
                          ? 'PAUSED'
                          : 'USER CONTROL'
                    }
                    className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-extrabold tracking-wide ${
                      isThisBrawlActive
                        ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                        : isThisBrawlPaused
                          ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                          : 'border-white/15 bg-[#070910] text-slate-200'
                    }`}
                  >
                    {isThisBrawlActive
                      ? 'SYSTEM CONTROL'
                      : isThisBrawlPaused
                        ? 'PAUSED'
                        : 'USER CONTROL'}
                  </span>
                </div>

                {/* Live Telemetry Readout: Controlled Side & Activity */}
                <div className="rounded-xl border border-white/10 bg-[#060810] px-3 py-2 space-y-1 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Current Controlled Side</span>
                    <span
                      data-brawl-controlled-side={
                        (isThisBrawlActive || isThisBrawlPaused) && autoCtrl.controlledSide
                          ? autoCtrl.controlledSide.toUpperCase()
                          : 'NONE'
                      }
                      className="font-mono font-extrabold text-cyan-200"
                    >
                      {(isThisBrawlActive || isThisBrawlPaused) && autoCtrl.controlledSide
                        ? autoCtrl.controlledSide.toUpperCase()
                        : 'Not Selected'}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {isThisBrawlActive || isThisBrawlPaused
                      ? autoCtrl.activityStatus
                      : 'User in manual control — pick a side and grant control'}
                  </div>
                </div>

                {/* Side Selection (Never auto-selected) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-white">
                      Which side should the system play?
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Which side should the system play?">
                    {SIDE_SELECTION_OPTIONS.map((opt) => {
                      const activeSide =
                        isThisBrawlActive || isThisBrawlPaused
                          ? autoCtrl.controlledSide === opt.id
                          : pendingSideChoice === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={activeSide}
                          data-brawl-side={opt.id}
                          onClick={() => handleSelectSideInSection(opt.id)}
                          title={opt.description}
                          className={`rounded-xl border px-2 py-2 text-center transition-colors ${
                            activeSide
                              ? 'border-emerald-400 bg-emerald-500/20 text-white shadow-[0_0_16px_-8px_rgba(16,185,129,0.75)]'
                              : 'border-white/10 bg-[#070910] text-slate-300 hover:border-violet-400/45'
                          }`}
                        >
                          <div className="font-mono text-[11px] font-extrabold">{opt.label}</div>
                          <div className="text-[9px] text-slate-400 leading-tight mt-0.5">
                            {opt.id === 'white'
                              ? 'White only'
                              : opt.id === 'black'
                                ? 'Black only'
                                : 'Both sides'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    {(() => {
                      const shownSide =
                        isThisBrawlActive || isThisBrawlPaused
                          ? autoCtrl.controlledSide
                          : pendingSideChoice;
                      const match = SIDE_SELECTION_OPTIONS.find((o) => o.id === shownSide);
                      return match ? `${match.label} — ${match.description}` : 'Explicit selection required before granting control.';
                    })()}
                  </div>
                </div>

                {/* Primary Permission & Lifecycle Buttons */}
                <div className="space-y-1.5">
                  <button
                    type="button"
                    disabled={isThisBrawlActive || isThisBrawlPaused || !pendingSideChoice}
                    onClick={handleGrantControlFromSection}
                    className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-emerald-500/20 disabled:text-slate-400 disabled:cursor-not-allowed px-3 py-2 text-xs font-extrabold text-slate-950 transition-colors"
                  >
                    {isThisBrawlActive || isThisBrawlPaused
                      ? `Grant Control (${autoCtrl.controlledSide?.toUpperCase() || 'ACTIVE'})`
                      : pendingSideChoice
                        ? 'Grant Control'
                        : 'Grant Control (Select Side First)'}
                  </button>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={!isThisBrawlActive}
                      onClick={() => {
                        pauseAutonomousControl('nexus-brawl');
                        pauseBattleInternal();
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-35 disabled:cursor-not-allowed px-2.5 py-1.5 text-[11px] font-bold text-amber-100"
                    >
                      <Pause className="h-3 w-3" />
                      <span>Pause</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isThisBrawlPaused}
                      onClick={() => resumeAutonomousControl('nexus-brawl', 'Engine DEATHBATTEL Arena')}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-35 disabled:cursor-not-allowed px-2.5 py-1.5 text-[11px] font-bold text-emerald-100"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      <span>Resume</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isThisBrawlActive && !isThisBrawlPaused}
                      onClick={handleStopBattle}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-35 disabled:cursor-not-allowed px-2.5 py-1.5 text-[11px] font-bold text-rose-100"
                    >
                      <span>Take Back Control</span>
                    </button>
                    <button
                      type="button"
                      disabled={autoCtrl.permission !== 'granted' && !isThisBrawlActive && !isThisBrawlPaused}
                      onClick={handleRevokeSystemControl}
                      className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/15 bg-[#070910] hover:border-rose-400/45 hover:text-rose-200 disabled:opacity-35 disabled:cursor-not-allowed px-2.5 py-1.5 text-[11px] font-bold text-slate-200"
                    >
                      <span>Revoke Permission</span>
                    </button>
                  </div>
                </div>

                {/* Reaction Speed Selector */}
                <div className="space-y-1.5 pt-1 border-t border-white/10">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="flex items-center gap-1 font-bold text-white">
                      <Zap className="h-3.5 w-3.5 text-cyan-300" />
                      <span>Reaction Speed</span>
                    </span>
                    <span className="font-mono text-[10px] text-cyan-300 uppercase">
                      {reactionSpeed}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {REACTION_SPEED_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-brawl-speed={opt.id}
                        onClick={() => handleSelectReactionSpeed(opt.id)}
                        title={opt.sub}
                        className={`rounded-lg border py-1.5 px-1 text-[10px] font-bold transition-colors ${
                          reactionSpeed === opt.id
                            ? 'border-cyan-400 bg-cyan-500/20 text-white'
                            : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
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
              </section>

              {renderFighterCard(leftSideColor)}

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
                {/* Live Evaluation Bar — hidden unless explicitly requested by user */}
                {showLiveAnalysis ? (
                  <div className="w-8 sm:w-9 rounded-xl border border-white/15 bg-[#090B14] overflow-hidden flex flex-col justify-between select-none shrink-0">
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
                    <button
                      type="button"
                      onClick={() => setShowLiveAnalysis(false)}
                      title="Hide live evaluation"
                      className="border-t border-white/10 bg-[#070910] hover:bg-white/10 py-1 text-[9px] font-mono font-bold text-slate-400 hover:text-white"
                    >
                      HIDE
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowLiveAnalysis(true)}
                    title="Request live position evaluation"
                    className="w-8 sm:w-9 rounded-xl border border-white/10 bg-[#090B14] hover:border-violet-400/45 flex flex-col items-center justify-center gap-2 text-slate-400 hover:text-violet-200 transition-colors shrink-0"
                  >
                    <Microscope className="h-3.5 w-3.5" />
                    <span className="[writing-mode:vertical-rl] rotate-180 font-mono text-[9px] font-bold uppercase tracking-wider">
                      Eval
                    </span>
                  </button>
                )}

                {/* Main Chessboard */}
                <div className="flex-1 max-w-[600px]">
                  <ChessBoardView
                    gameState={displayedState}
                    config={chessPrefs}
                    orientation={flipped ? 'b' : 'w'}
                    interactive={isHumanTurnInBrawl}
                    selected={isHumanTurnInBrawl ? brawlSelectedSq : null}
                    legalTargets={isHumanTurnInBrawl ? brawlSelectedTargets : []}
                    pendingPromo={isHumanTurnInBrawl ? brawlPendingPromo : null}
                    onSelectPromo={(mv) => commitManualBrawlMove(mv)}
                    onCancelPromo={() => setBrawlPendingPromo(null)}
                    onSquareClick={handleBrawlSquareClick}
                    onMoveDrop={handleBrawlMoveDrop}
                    canDragPiece={canBrawlDragPiece}
                    onDragStartSquare={(r, c) => setBrawlSelectedSq([r, c])}
                    lastMove={displayedLastMove}
                    captureFlashSquare={isScrubbingHistory ? null : captureFlashSquare}
                    maxWidthClass="max-w-[600px]"
                    boardContext="bot_game"
                    boardLabel="Engine DEATHBATTEL Arena"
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
                    onClick={handleRestartBoard}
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
                              {showLiveAnalysis && (
                                <span className="text-emerald-300 tabular-nums">
                                  Eval: {entry.verifiedEvalLabel}
                                </span>
                              )}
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
              Complete an Engine DEATHBATTEL match or tournament fixture to save PGN archives here.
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
