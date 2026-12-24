import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bookmark,
  Bot,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  Download,
  Flag,
  FlipVertical2,
  FlaskConical,
  Globe,
  Handshake,
  History,
  Infinity as InfinityIcon,
  Microscope,
  Palette,
  Play,
  Redo2,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  Square,
  Undo2,
  Users,
} from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';
import { apiRequest } from '../services/api';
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
  parseUciMove,
  stateToFen,
  toAlgebraic,
  type ChessState,
  type Color,
  type GameResultCode,
  type Move,
} from '../engine/chessEngine';
import {
  applyExperimentalMove,
  classifyCustomPosition,
  countPieces,
  evaluateExperimentalTerminal,
  generateExperimentalMoves,
  pickExperimentalAiMove,
  toExperimentalAlgebraic,
} from '../../shared/experimentalChess';
import { stockfishService } from '../engine/stockfishService';
import { CHESS_BOTS, INFINIT_ENTITY, formatBotRating, isInfinitBot } from '../data/chessBots';
import { BotAvatarSvg } from '../components/chess/BotAvatarSvg';
import { ChessBoardView } from '../components/chess/ChessBoardView';
import { ChessPieceSvg } from '../components/chess/ChessPieceSvg';
import { InMatchBotSwitcherModal } from '../components/chess/InMatchBotSwitcherModal';
import {
  ChessAiControlPanel,
  type ActiveAiSearchInfo,
  type AiMoveTelemetry,
} from '../components/chess/ChessAiControlPanel';
import { pickFallbackAiMove } from '../engine/chessEngine';
import {
  resolveSnipeeBot,
  sampleResponseBudget,
} from '../engine/snipeePhaseEngine';
import {
  updateChessAiControlSettings,
  useChessAiControlSettings,
  type PlayAsOption,
} from '../services/chessAiControlSettings';
import {
  activateBrawlAutonomousControl,
  canBoardExecuteAutonomous,
  canSideExecuteAutonomous,
  disconnectBoardController,
  doesControlledSideMatchTurn,
  formatControlledSideLabel,
  pauseAutonomousControl,
  registerBoardCleanup,
  resumeAutonomousControl,
  setAutonomousActivityStatus,
  setAutonomousSpeedMs,
  takeBackBoardControl,
  useAutonomousBoardControl,
} from '../services/autonomousBoardController';
import {
  mapBrawlSideToSystemSide,
  registerLiveNexusBoard,
  updateLiveNexusBoard,
} from '../services/brawlBoardAutomation';
import { getBrawlSettings, updateBrawlSettings } from '../services/brawlPreferences';
import { AutonomousControlBar } from '../components/AutonomousControlBar';
import { useChessPreferences } from '../services/chessPreferences';
import {
  NO_TIME_CONTROL,
  TIMED_CHESS_CONTROLS,
  getTimeControlPreset,
  type ChessBotProfile,
  type InfinitMatchConfig,
  type TimeControlPreset,
} from '../types/chess';
import { useToast } from '../components/ToastContext';
import type { PlayableGameProps } from './GameProps';

interface PlayedMoveSnapshot {
  san: string;
  uci: string;
  move: Move;
  stateAfter: ChessState;
  fenAfter: string;
}

interface ExtendedChessProps extends PlayableGameProps {
  selectedBot?: ChessBotProfile | null;
  onSelectBot?: (bot: ChessBotProfile | null) => void;
}

function formatClock(sec: number, untimed = false): string {
  if (untimed) return 'No Time';
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

const SETUP_TIER_TABS: Array<'All' | 'Beginner' | 'Intermediate' | 'Advanced' | 'Expert' | 'Master+'> = [
  'All',
  'Beginner',
  'Intermediate',
  'Advanced',
  'Expert',
  'Master+',
];

function matchesSetupTierTab(
  bot: ChessBotProfile,
  tab: 'All' | 'Beginner' | 'Intermediate' | 'Advanced' | 'Expert' | 'Master+'
): boolean {
  if (tab === 'All') return true;
  if (tab === 'Beginner') return bot.tier === 'Beginner' || bot.tier === 'Casual';
  if (tab === 'Master+') {
    return (
      bot.tier === 'Master' ||
      bot.tier === 'Grandmaster' ||
      bot.tier === 'Elite' ||
      bot.tier === 'FINAL BOSS' ||
      bot.tier === 'ULTIMATE'
    );
  }
  return bot.tier === tab;
}

function rebuildPositionCounts(
  baseState: ChessState,
  moves: PlayedMoveSnapshot[]
): Record<string, number> {
  const counts: Record<string, number> = { [getPositionKey(baseState)]: 1 };
  for (const snap of moves) {
    const key = getPositionKey(snap.stateAfter);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

export function NexusChess({
  onScoreSubmit,
  multiplayer,
  paused = false,
  defaultTimeControlId = '5+0',
  onOpenCustomize,
  onOpenBots,
  onOpenCustomBoard,
  onAnalyzePgn,
  onOpenInfinitAnalysis,
  onSwitchToMultiplayer,
  selectedBot = null,
  onSelectBot,
  defaultPlayerColor = 'w',
  defaultPlayMode,
  autoStartBot = false,
  isAuthed = false,
  initialFen = null,
  isExperimental = false,
  customSetupLabel = null,
  voidFocusMode = false,
  infinitConfig = null,
}: ExtendedChessProps) {
  const { pushToast } = useToast();
  const prefs = useChessPreferences();
  const aiControl = useChessAiControlSettings();
  const aiControlRef = useRef(aiControl);
  aiControlRef.current = aiControl;
  const autoCtrl = useAutonomousBoardControl();
  const isOnline = Boolean(multiplayer);

  const parsedInitial = useMemo<ChessState>(() => {
    if (!isOnline && initialFen) {
      const parsed = fenToState(initialFen);
      if (parsed) return parsed;
    }
    return createInitialChessState();
  }, [initialFen, isOnline]);

  const effectiveExperimental = useMemo(() => {
    if (isOnline) return false;
    if (isExperimental) return true;
    if (initialFen) {
      return classifyCustomPosition(parsedInitial).mode === 'experimental';
    }
    return false;
  }, [isOnline, isExperimental, initialFen, parsedInitial]);

  const isCustomStart = Boolean(!isOnline && initialFen);
  const boardId = isCustomStart || effectiveExperimental ? 'nexus-custom-chess' : 'nexus-chess';
  const defaultBoardLabel = isCustomStart
    ? customSetupLabel || 'Custom Board Match'
    : 'NEXORA Chess';
  const startingFen = useMemo(() => stateToFen(parsedInitial), [parsedInitial]);
  const initialHadKings = useMemo(() => {
    const counts = countPieces(parsedInitial.board);
    return { w: counts.whiteKings > 0, b: counts.blackKings > 0 };
  }, [parsedInitial]);

  const rawSnap = multiplayer?.latestState as Record<string, unknown> | null | undefined;
  const myOnlineColor: Color =
    rawSnap && typeof rawSnap.whiteUserId === 'string' && typeof rawSnap.blackUserId === 'string'
      ? rawSnap.whiteUserId === multiplayer?.myUserId
        ? 'w'
        : 'b'
      : multiplayer?.mySlot === 2
        ? 'b'
        : 'w';

  const effectiveDefaultTc = (isOnline && multiplayer?.timeControlId) || defaultTimeControlId;
  const initialPreset = useMemo<TimeControlPreset>(
    () => getTimeControlPreset(effectiveDefaultTc),
    [effectiveDefaultTc]
  );

  const [timePreset, setTimePreset] = useState<TimeControlPreset>(initialPreset);
  const [chosenBot, setChosenBot] = useState<ChessBotProfile | null>(() => selectedBot);
  const [playMode, setPlayMode] = useState<'ai' | 'local'>(
    () => defaultPlayMode ?? (isCustomStart && !selectedBot ? 'local' : 'ai')
  );
  const [colorPreference, setColorPreference] = useState<'w' | 'b' | 'random'>(defaultPlayerColor);
  const [playerColor, setPlayerColor] = useState<Color>(isOnline ? myOnlineColor : defaultPlayerColor);
  const [flippedOverride, setFlippedOverride] = useState(false);

  const [gameState, setGameState] = useState<ChessState>(() => parsedInitial);
  const [timeline, setTimeline] = useState<PlayedMoveSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<PlayedMoveSnapshot[]>([]);
  const [viewPly, setViewPly] = useState<number | null>(null); // null = live head
  const [selected, setSelected] = useState<[number, number] | null>(null);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [captureFlashSquare, setCaptureFlashSquare] = useState<[number, number] | null>(null);
  const [pendingPromo, setPendingPromo] = useState<Move[] | null>(null);
  const [positionCounts, setPositionCounts] = useState<Record<string, number>>(() => ({
    [getPositionKey(parsedInitial)]: 1,
  }));
  const [timers, setTimers] = useState({
    w: initialPreset.initialSec,
    b: initialPreset.initialSec,
  });
  const [result, setResult] = useState<string | null>(null);
  const [resultCode, setResultCode] = useState<GameResultCode | '*'>('*');
  const [onlineDelta, setOnlineDelta] = useState<number>(0);
  const [started, setStarted] = useState(
    isOnline || (autoStartBot && (Boolean(selectedBot) || isCustomStart)) || voidFocusMode
  );
  const [aiThinking, setAiThinking] = useState(false);
  const [activeSearchInfo, setActiveSearchInfo] = useState<ActiveAiSearchInfo | null>(null);
  const [lastAiMoveTelemetry, setLastAiMoveTelemetry] = useState<AiMoveTelemetry | null>(null);
  const [manualAiStepNonce, setManualAiStepNonce] = useState(0);
  const manualAiStepConsumedRef = useRef(0);
  const [infinitTelemetry, setInfinitTelemetry] = useState<{
    depth: number;
    nodes: number;
    nps: number;
    elapsedMs: number;
  } | null>(null);
  const infinitCancelRef = useRef<(() => void) | null>(null);
  const aiSearchSeqRef = useRef(0);
  const activeTurnWaitRef = useRef<{
    startedAtMs: number;
    selectionBeatMs: number;
    timerId: number | null;
    resolved: boolean;
    resolve: () => void;
  } | null>(null);
  const prevStartedForDisconnectRef = useRef(started);
  const [setupTierFilter, setSetupTierFilter] = useState<
    'All' | 'Beginner' | 'Intermediate' | 'Advanced' | 'Expert' | 'Master+'
  >('All');
  const [botSwitcherOpen, setBotSwitcherOpen] = useState(false);
  const [switchTransitionBanner, setSwitchTransitionBanner] = useState<{
    botName: string;
    ratingLabel: string;
    isInfinit: boolean;
  } | null>(null);
  const switchBannerTimerRef = useRef<number | null>(null);
  const [incomingDrawOffer, setIncomingDrawOffer] = useState(false);
  const [sentDrawOffer, setSentDrawOffer] = useState(false);
  const [rematchRequested, setRematchRequested] = useState(false);
  const [lastSavedGameId, setLastSavedGameId] = useState<string | null>(null);
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [savingBookmark, setSavingBookmark] = useState(false);

  const soloClockRef = useRef<{
    wMs: number;
    bMs: number;
    turn: Color;
    turnStartedAtMs: number;
    active: boolean;
  }>({
    wMs: initialPreset.initialSec * 1000,
    bMs: initialPreset.initialSec * 1000,
    turn: parsedInitial.turn,
    turnStartedAtMs: Date.now(),
    active: Boolean((autoStartBot || voidFocusMode) && !initialPreset.untimed),
  });

  const onlineClockRef = useRef<{
    wMs: number;
    bMs: number;
    turn: Color;
    receivedAtMs: number;
    active: boolean;
  }>({
    wMs: initialPreset.initialSec * 1000,
    bMs: initialPreset.initialSec * 1000,
    turn: 'w',
    receivedAtMs: Date.now(),
    active: false,
  });
  const lastOnlinePlyRef = useRef(0);
  const lastOnlineSeedRef = useRef<number | null>(null);
  const onlineResultAnnouncedRef = useRef<string | null>(null);
  const savedSoloGameRef = useRef(false);
  const wasPausedRef = useRef(paused);

  const startTimeRef = useRef(Date.now());
  const stateRef = useRef(gameState);
  stateRef.current = gameState;
  const timersRef = useRef(timers);
  timersRef.current = timers;
  const posCountsRef = useRef(positionCounts);
  posCountsRef.current = positionCounts;
  const timeoutHandledRef = useRef(false);
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const multiplayerRef = useRef(multiplayer);
  multiplayerRef.current = multiplayer;
  const onScoreSubmitRef = useRef(onScoreSubmit);
  onScoreSubmitRef.current = onScoreSubmit;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const timePresetRef = useRef(timePreset);
  timePresetRef.current = timePreset;
  const playerColorRef = useRef(playerColor);
  playerColorRef.current = playerColor;

  useEffect(() => {
    if (!selectedBot) return;
    setChosenBot((prev) => (prev?.id === selectedBot.id ? prev : selectedBot));
  }, [selectedBot]);

  useEffect(() => {
    if (
      !isOnline &&
      started &&
      playMode === 'ai' &&
      selectedBot &&
      !(autoCtrl.activeBoardId === boardId && autoCtrl.controlState === 'SYSTEM_CONTROL')
    ) {
      const targetPlayAs: PlayAsOption = defaultPlayerColor === 'w' ? 'black' : 'white';
      if (aiControlRef.current.playAs !== targetPlayAs) {
        updateChessAiControlSettings((prev) => ({
          ...prev,
          playAs: targetPlayAs,
        }));
      }
    }
    // Sync initial AI side once on auto-started entry
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const unregister = registerBoardCleanup(boardId, () => {
      aiSearchSeqRef.current += 1;
      if (activeTurnWaitRef.current?.timerId != null) {
        window.clearTimeout(activeTurnWaitRef.current.timerId);
        activeTurnWaitRef.current = null;
      }
      infinitCancelRef.current?.();
      infinitCancelRef.current = null;
      stockfishService.stopActiveSearch();
      setAiThinking(false);
      setActiveSearchInfo(null);
      setInfinitTelemetry(null);
      setSelected(null);
      setPendingPromo(null);
    });
    return () => {
      unregister();
      disconnectBoardController(boardId, `Left ${defaultBoardLabel}`);
      if (switchBannerTimerRef.current) {
        window.clearTimeout(switchBannerTimerRef.current);
      }
    };
  }, [boardId, defaultBoardLabel]);

  useEffect(() => {
    const wasStarted = prevStartedForDisconnectRef.current;
    prevStartedForDisconnectRef.current = started;

    if (isOnline) {
      disconnectBoardController(boardId, 'Online PvP active');
    } else if (result) {
      disconnectBoardController(boardId, 'Match completed');
      const curBrawl = getBrawlSettings();
      if (curBrawl.autoPlayStatus === 'running' || curBrawl.autoPlayStatus === 'paused') {
        updateBrawlSettings({ autoPlayStatus: 'idle' });
      }
    } else if (wasStarted && !started) {
      disconnectBoardController(boardId, 'Returned to setup');
    }
  }, [isOnline, result, started, boardId]);

  const pauseAutoPlaySearchRef = useRef<() => void>(() => {});
  pauseAutoPlaySearchRef.current = pauseAutoPlaySearch;

  useEffect(() => {
    if (isOnline) return;
    const buildPayload = () => ({
      boardId,
      boardLabel: defaultBoardLabel,
      turn: gameState.turn,
      fen: stateToFen(gameState),
      started,
      isOnline: false,
      result,
      resultCode,
      legalMovesCount: (effectiveExperimental
        ? generateExperimentalMoves(gameState)
        : generateLegalMoves(gameState)
      ).length,
      applySideSelection: (side: 'white' | 'black' | 'both' | null) => {
        const sysSide = mapBrawlSideToSystemSide(side);
        if (!sysSide) {
          pauseAutoPlaySearchRef.current();
          takeBackBoardControl(boardId);
          return;
        }
        pauseAutoPlaySearchRef.current();
        if (side === 'white') {
          setPlayerColor('w');
          setColorPreference('w');
        } else if (side === 'black') {
          setPlayerColor('b');
          setColorPreference('b');
        }
        activateBrawlAutonomousControl(boardId, defaultBoardLabel, sysSide);
      },
      pauseAutoPlay: () => {
        pauseAutoPlaySearchRef.current();
        pauseAutonomousControl(boardId);
      },
      resumeAutoPlay: () => {
        resumeAutonomousControl(boardId, defaultBoardLabel);
      },
      stopAutoPlay: () => {
        pauseAutoPlaySearchRef.current();
        takeBackBoardControl(boardId);
      },
    });

    const unregister = registerLiveNexusBoard(buildPayload());

    // If user explicitly chose a side and started Brawl before entering this board, honor it immediately
    const curBrawl = getBrawlSettings();
    if (
      curBrawl.active &&
      curBrawl.autoPlayStatus === 'running' &&
      curBrawl.sideSelection &&
      !result
    ) {
      const sysSide = mapBrawlSideToSystemSide(curBrawl.sideSelection);
      if (sysSide) {
        if (curBrawl.sideSelection === 'white') {
          setPlayerColor('w');
          setColorPreference('w');
        } else if (curBrawl.sideSelection === 'black') {
          setPlayerColor('b');
          setColorPreference('b');
        }
        activateBrawlAutonomousControl(boardId, defaultBoardLabel, sysSide);
      }
    }

    return unregister;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, boardId, defaultBoardLabel]);


  useEffect(() => {
    const preview = sampleResponseBudget(aiControl.responseTime, () => 0.5);
    setAutonomousSpeedMs(preview.targetMs);

    const pending = activeTurnWaitRef.current;
    if (pending && !pending.resolved) {
      const nextTargetMs = Math.max(250, preview.targetMs);
      const nextPreSelectionMs = Math.max(0, nextTargetMs - pending.selectionBeatMs);
      const elapsedMs = Math.max(0, Date.now() - pending.startedAtMs);
      const remainingMs = Math.max(0, nextPreSelectionMs - elapsedMs);
      if (pending.timerId !== null) {
        window.clearTimeout(pending.timerId);
      }
      pending.timerId = window.setTimeout(() => {
        if (!pending.resolved) {
          pending.resolved = true;
          pending.timerId = null;
          pending.resolve();
        }
      }, remainingMs);
      setActiveSearchInfo((prev) =>
        prev
          ? {
              ...prev,
              targetMs: nextTargetMs,
              maxMs: preview.maxMs,
              isRange: preview.isRange,
            }
          : prev
      );
    }
  }, [aiControl.responseTime]);

  useEffect(() => {
    if (!isOnline && initialFen) {
      setGameState(parsedInitial);
      setTimeline([]);
      setRedoStack([]);
      setViewPly(null);
      setSelected(null);
      setLastMove(null);
      setPendingPromo(null);
      setCaptureFlashSquare(null);
      setPositionCounts({ [getPositionKey(parsedInitial)]: 1 });
      setResult(null);
      setResultCode('*');
      savedSoloGameRef.current = false;
      setLastSavedGameId(null);
      setIsBookmarked(false);
    }
  }, [initialFen, parsedInitial, isOnline]);

  useEffect(() => {
    setTimePreset(initialPreset);
    if (!started && !isOnline) {
      setTimers({ w: initialPreset.initialSec, b: initialPreset.initialSec });
      soloClockRef.current = {
        wMs: initialPreset.initialSec * 1000,
        bMs: initialPreset.initialSec * 1000,
        turn: parsedInitial.turn,
        turnStartedAtMs: Date.now(),
        active: false,
      };
    }
  }, [initialPreset, started, isOnline, parsedInitial.turn]);

  // Sync online authoritative match snapshots
  useEffect(() => {
    if (!isOnline || !multiplayer) return;

    const isNewMatch = lastOnlineSeedRef.current !== multiplayer.matchSeed;
    if (isNewMatch) {
      lastOnlineSeedRef.current = multiplayer.matchSeed;
      lastOnlinePlyRef.current = 0;
      onlineResultAnnouncedRef.current = null;
      setFlippedOverride(false);
      setSelected(null);
      setPendingPromo(null);
      setViewPly(null);
      setRedoStack([]);
      setRematchRequested(false);
      setOnlineDelta(0);
      timeoutHandledRef.current = false;
      startTimeRef.current = Date.now();
    }

    setPlayerColor(myOnlineColor);
    setStarted(true);

    const snap = multiplayer.latestState as Record<string, unknown> | null | undefined;
    if (
      snap &&
      snap.kind === 'chess_snapshot' &&
      snap.seed === multiplayer.matchSeed &&
      snap.gameState &&
      typeof snap.gameState === 'object'
    ) {
      const nextState = snap.gameState as ChessState;
      setGameState(nextState);
      setSelected(null);
      setPendingPromo(null);

      let nextTimeline: PlayedMoveSnapshot[] = [];
      if (Array.isArray(snap.timeline)) {
        nextTimeline = (snap.timeline as Array<{
          san: string;
          uci?: string;
          move: Move;
          fenAfter: string;
          stateAfter?: ChessState;
        }>).map((entry) => ({
          san: entry.san,
          uci: entry.uci || '',
          move: entry.move,
          fenAfter: entry.fenAfter,
          stateAfter: entry.stateAfter || fenToState(entry.fenAfter) || nextState,
        }));
      }
      setTimeline(nextTimeline);

      const nextLastMove = (snap.lastMove as Move | null) ?? null;
      setLastMove(nextLastMove);

      if (nextTimeline.length > lastOnlinePlyRef.current && nextLastMove) {
        lastOnlinePlyRef.current = nextTimeline.length;
        const lastSan = nextTimeline[nextTimeline.length - 1]?.san || '';
        const isCap = lastSan.includes('x');
        if (isCap) setCaptureFlashSquare([nextLastMove.tr, nextLastMove.tc]);
        else setCaptureFlashSquare(null);
        if (prefsRef.current.soundEffects) {
          if (nextLastMove.castle) arcadeAudio.playChessCastle();
          else if (isCap) arcadeAudio.playChessCapture();
          else arcadeAudio.playChessMove();
          if (lastSan.includes('+')) arcadeAudio.playChessCheck();
        }
      }

      const isSnapUntimed =
        Boolean(snap.untimed) ||
        Boolean(
          getTimeControlPreset(typeof snap.timeControlId === 'string' ? snap.timeControlId : effectiveDefaultTc)
            .untimed
        );
      const tMs = (snap.timersMs as { w?: number; b?: number } | undefined) || null;
      const tSec = (snap.timers as { w?: number; b?: number } | undefined) || {};
      const serverNow = typeof snap.serverNowMs === 'number' ? snap.serverNowMs : Date.now();
      const turnStartedAt =
        typeof snap.turnStartedAtMs === 'number' ? snap.turnStartedAtMs : serverNow;
      const elapsedOnServer = Math.max(0, serverNow - turnStartedAt);
      const rawWMs = isSnapUntimed
        ? 0
        : typeof tMs?.w === 'number'
          ? tMs.w
          : (typeof tSec.w === 'number' ? tSec.w : 300) * 1000;
      const rawBMs = isSnapUntimed
        ? 0
        : typeof tMs?.b === 'number'
          ? tMs.b
          : (typeof tSec.b === 'number' ? tSec.b : 300) * 1000;
      const adjWMs =
        isSnapUntimed
          ? 0
          : nextState.turn === 'w' && !snap.result
            ? Math.max(0, rawWMs - elapsedOnServer)
            : rawWMs;
      const adjBMs =
        isSnapUntimed
          ? 0
          : nextState.turn === 'b' && !snap.result
            ? Math.max(0, rawBMs - elapsedOnServer)
            : rawBMs;

      onlineClockRef.current = {
        wMs: adjWMs,
        bMs: adjBMs,
        turn: nextState.turn,
        receivedAtMs: Date.now(),
        active: !snap.result && !isSnapUntimed,
      };
      setTimers({ w: Math.ceil(adjWMs / 1000), b: Math.ceil(adjBMs / 1000) });

      setPositionCounts(
        snap.positionCounts && typeof snap.positionCounts === 'object'
          ? (snap.positionCounts as Record<string, number>)
          : { [getPositionKey(nextState)]: 1 }
      );

      const pendingFrom =
        typeof snap.pendingDrawFromUserId === 'string' ? snap.pendingDrawFromUserId : null;
      if (pendingFrom) {
        setIncomingDrawOffer(pendingFrom !== multiplayer.myUserId);
        setSentDrawOffer(pendingFrom === multiplayer.myUserId);
      } else {
        setIncomingDrawOffer(false);
        setSentDrawOffer(false);
      }

      const snapResult = typeof snap.result === 'string' ? snap.result : null;
      const snapResultCode = (snap.resultCode as GameResultCode | '*') || '*';
      setResult(snapResult);
      setResultCode(snapResultCode);

      const myDelta =
        myOnlineColor === 'w'
          ? Number(snap.whiteDelta || 0)
          : Number(snap.blackDelta || 0);
      setOnlineDelta(myDelta);

      if (snapResult) {
        const announceKey = `${multiplayer.roomCode}-${multiplayer.matchSeed}-${snapResultCode}`;
        if (onlineResultAnnouncedRef.current !== announceKey) {
          onlineResultAnnouncedRef.current = announceKey;
          const winnerCol =
            snapResultCode === '1-0' ? 'w' : snapResultCode === '0-1' ? 'b' : null;
          if (winnerCol === myOnlineColor) {
            if (prefsRef.current.soundEffects) arcadeAudio.playWin();
            onScoreSubmitRef.current?.(1000, Date.now() - startTimeRef.current);
          } else if (winnerCol) {
            if (prefsRef.current.soundEffects) arcadeAudio.playGameOver();
            onScoreSubmitRef.current?.(100, Date.now() - startTimeRef.current);
          } else {
            onScoreSubmitRef.current?.(250, Date.now() - startTimeRef.current);
          }
        }
      }
    } else if (isNewMatch) {
      const init = createInitialChessState();
      const isInitUntimed = Boolean(initialPreset.untimed);
      setGameState(init);
      setLastMove(null);
      setCaptureFlashSquare(null);
      setTimeline([]);
      setRedoStack([]);
      setPositionCounts({ [getPositionKey(init)]: 1 });
      setTimers({ w: isInitUntimed ? 0 : initialPreset.initialSec, b: isInitUntimed ? 0 : initialPreset.initialSec });
      onlineClockRef.current = {
        wMs: isInitUntimed ? 0 : initialPreset.initialSec * 1000,
        bMs: isInitUntimed ? 0 : initialPreset.initialSec * 1000,
        turn: 'w',
        receivedAtMs: Date.now(),
        active: !isInitUntimed,
      };
      setResult(null);
      setResultCode('*');
      setIncomingDrawOffer(false);
      setSentDrawOffer(false);
    }
  }, [
    isOnline,
    multiplayer?.roomCode,
    multiplayer?.matchSeed,
    multiplayer?.latestState,
    multiplayer?.myUserId,
    myOnlineColor,
    initialPreset.initialSec,
    effectiveDefaultTc,
    initialPreset.untimed,
  ]);

  const isInspectingHistory = viewPly !== null && viewPly < timeline.length;
  const displayedState = useMemo(() => {
    if (viewPly === null || viewPly >= timeline.length) return gameState;
    if (viewPly <= 0) return parsedInitial;
    return timeline[viewPly - 1]?.stateAfter || gameState;
  }, [viewPly, timeline, gameState, parsedInitial]);

  const displayedLastMove = useMemo(() => {
    if (viewPly === null || viewPly >= timeline.length) return lastMove;
    if (viewPly <= 0) return null;
    return timeline[viewPly - 1]?.move || null;
  }, [viewPly, timeline, lastMove]);

  const legalMoves = useMemo(() => {
    if (isInspectingHistory) return [];
    return effectiveExperimental ? generateExperimentalMoves(gameState) : generateLegalMoves(gameState);
  }, [gameState, isInspectingHistory, effectiveExperimental]);

  useEffect(() => {
    if (isOnline) return;
    updateLiveNexusBoard({
      boardId,
      boardLabel: defaultBoardLabel,
      turn: gameState.turn,
      fen: stateToFen(gameState),
      started,
      isOnline: false,
      result,
      resultCode,
      legalMovesCount: legalMoves.length,
      applySideSelection: (side) => {
        const sysSide = mapBrawlSideToSystemSide(side);
        if (!sysSide) {
          pauseAutoPlaySearchRef.current();
          takeBackBoardControl(boardId);
          return;
        }
        pauseAutoPlaySearchRef.current();
        if (side === 'white') {
          setPlayerColor('w');
          setColorPreference('w');
        } else if (side === 'black') {
          setPlayerColor('b');
          setColorPreference('b');
        }
        activateBrawlAutonomousControl(boardId, defaultBoardLabel, sysSide);
      },
      pauseAutoPlay: () => {
        pauseAutoPlaySearchRef.current();
        pauseAutonomousControl(boardId);
      },
      resumeAutoPlay: () => {
        resumeAutonomousControl(boardId, defaultBoardLabel);
      },
      stopAutoPlay: () => {
        pauseAutoPlaySearchRef.current();
        takeBackBoardControl(boardId);
      },
    });
  }, [isOnline, boardId, defaultBoardLabel, gameState, started, result, resultCode, legalMoves.length]);

  const inCheck = useMemo(() => {
    const counts = countPieces(displayedState.board);
    const turnKings = displayedState.turn === 'w' ? counts.whiteKings : counts.blackKings;
    if (turnKings !== 1) return false;
    return isInCheck(displayedState.board, displayedState.turn);
  }, [displayedState]);

  const material = useMemo(() => getCapturedAndMaterial(displayedState.board), [displayedState.board]);

  const selectedTargets = useMemo(() => {
    if (!selected || isInspectingHistory) return [];
    return legalMoves.filter((m) => m.fr === selected[0] && m.fc === selected[1]);
  }, [legalMoves, selected, isInspectingHistory]);

  const activeBotProfile = useMemo<ChessBotProfile>(() => {
    if (chosenBot) return chosenBot;
    return CHESS_BOTS.find((b) => b.id === 'bot_tactician_1150') || CHESS_BOTS[0];
  }, [chosenBot]);

  const activeBotRef = useRef(activeBotProfile);
  activeBotRef.current = activeBotProfile;

  const isUntimed = isOnline
    ? Boolean(rawSnap?.untimed) || Boolean(timePreset.untimed)
    : Boolean(timePreset.untimed);

  function startNewGame(
    color: Color = playerColor,
    botToUse: ChessBotProfile | null = chosenBot,
    mode: 'ai' | 'local' = playMode,
    preset: TimeControlPreset = timePreset
  ) {
    stockfishService.stopActiveSearch();
    const init = parsedInitial;
    const isNoTime = Boolean(preset.untimed);
    const initSec = isNoTime ? 0 : preset.initialSec;
    setPlayMode(mode);
    setPlayerColor(color);
    if (botToUse !== undefined) setChosenBot(botToUse);
    if (mode === 'ai' && !isAutonomousActive) {
      const targetPlayAs: PlayAsOption = color === 'w' ? 'black' : 'white';
      updateChessAiControlSettings((prev) =>
        prev.playAs === targetPlayAs ? prev : { ...prev, playAs: targetPlayAs }
      );
    }
    setTimePreset(preset);
    setFlippedOverride(false);
    setGameState(init);
    setSelected(null);
    setLastMove(null);
    setCaptureFlashSquare(null);
    setPendingPromo(null);
    setTimeline([]);
    setRedoStack([]);
    setViewPly(null);
    setPositionCounts({ [getPositionKey(init)]: 1 });
    setTimers({ w: initSec, b: initSec });
    soloClockRef.current = {
      wMs: initSec * 1000,
      bMs: initSec * 1000,
      turn: init.turn,
      turnStartedAtMs: Date.now(),
      active: !isNoTime,
    };
    setResult(null);
    setResultCode('*');
    setIncomingDrawOffer(false);
    setSentDrawOffer(false);
    setLastAiMoveTelemetry(null);
    setActiveSearchInfo(null);
    setStarted(true);
    timeoutHandledRef.current = false;
    savedSoloGameRef.current = false;
    setLastSavedGameId(null);
    setIsBookmarked(false);
    startTimeRef.current = Date.now();
    if (prefsRef.current.soundEffects) arcadeAudio.playClick();
  }

  function switchOpponentBot(nextBot: ChessBotProfile) {
    if (isOnline) return;
    if (nextBot.id === activeBotProfile.id) {
      setBotSwitcherOpen(false);
      return;
    }

    // Cancel any in-flight calculation without disturbing board, moves, score, or clocks
    aiSearchSeqRef.current += 1;
    infinitCancelRef.current?.();
    infinitCancelRef.current = null;
    stockfishService.stopActiveSearch();
    setAiThinking(false);
    setInfinitTelemetry(null);

    setChosenBot(nextBot);
    onSelectBot?.(nextBot);
    setBotSwitcherOpen(false);

    setSwitchTransitionBanner({
      botName: nextBot.name,
      ratingLabel: formatBotRating(nextBot),
      isInfinit: isInfinitBot(nextBot),
    });
    if (switchBannerTimerRef.current) {
      window.clearTimeout(switchBannerTimerRef.current);
    }
    switchBannerTimerRef.current = window.setTimeout(() => {
      setSwitchTransitionBanner(null);
    }, 3200);

    if (prefsRef.current.soundEffects) {
      arcadeAudio.playClick();
    }
    pushToast(
      started
        ? `Switched opponent to ${nextBot.name} (${formatBotRating(nextBot)}) · Match progress preserved.`
        : `Selected opponent: ${nextBot.name} (${formatBotRating(nextBot)}).`,
      'info'
    );
  }

  function triggerSoloTimeout(timedOutColor: Color) {
    if (timeoutHandledRef.current) return;
    timeoutHandledRef.current = true;
    soloClockRef.current.active = false;
    const winnerColor: Color = timedOutColor === 'w' ? 'b' : 'w';
    setTimers((prev) => ({ ...prev, [timedOutColor]: 0 }));
    setResult(`Time Out — ${winnerColor === 'w' ? 'White' : 'Black'} wins`);
    setResultCode(winnerColor === 'w' ? '1-0' : '0-1');
    const iWon = winnerColor === playerColorRef.current;
    if (iWon) {
      if (prefsRef.current.soundEffects) arcadeAudio.playWin();
      const rating = activeBotRef.current.rating;
      const pts = rating >= 2000 ? 1200 : rating >= 1200 ? 750 : 400;
      onScoreSubmitRef.current?.(pts, Date.now() - startTimeRef.current);
    } else {
      if (prefsRef.current.soundEffects) arcadeAudio.playGameOver();
      onScoreSubmitRef.current?.(100, Date.now() - startTimeRef.current);
    }
  }

  function commitMove(
    m: Move,
    st: ChessState,
    fromRemote = false
  ): { registered: boolean; san: string; newFen: string; newPly: number } {
    const prevFen = stateToFen(st);
    const prevPly = timelineRef.current.length;
    const next = effectiveExperimental ? applyExperimentalMove(st, m) : applyMove(st, m);
    const notation = effectiveExperimental
      ? toExperimentalAlgebraic(st, m)
      : toAlgebraic(st, m, next);
    const captured = Boolean(st.board[m.tr][m.tc] || m.enPassant);

    if (prefsRef.current.soundEffects) {
      if (m.castle) arcadeAudio.playChessCastle();
      else if (captured) arcadeAudio.playChessCapture();
      else arcadeAudio.playChessMove();
    }

    const posKey = getPositionKey(next);
    const nextPosCounts = {
      ...posCountsRef.current,
      [posKey]: (posCountsRef.current[posKey] || 0) + 1,
    };

    const newFen = stateToFen(next);
    const nextEntry: PlayedMoveSnapshot = {
      san: notation,
      uci: moveToUci(m),
      move: m,
      stateAfter: next,
      fenAfter: newFen,
    };
    const nextTimeline = [...timelineRef.current, nextEntry];

    let nextTimers = timersRef.current;
    if (!isOnline && !timePresetRef.current.untimed) {
      const now = Date.now();
      const clock = soloClockRef.current;
      const elapsed = Math.max(0, now - clock.turnStartedAtMs);
      const currentSideMs = st.turn === 'w' ? clock.wMs : clock.bMs;
      const remainingBeforeInc = Math.max(0, currentSideMs - elapsed);
      const incMs = timePresetRef.current.incrementSec * 1000;
      const updatedSideMs = remainingBeforeInc + incMs;
      if (st.turn === 'w') clock.wMs = updatedSideMs;
      else clock.bMs = updatedSideMs;
      clock.turn = next.turn;
      clock.turnStartedAtMs = now;
      nextTimers = {
        w: Math.ceil(clock.wMs / 1000),
        b: Math.ceil(clock.bMs / 1000),
      };
      setTimers(nextTimers);
    }

    setGameState(next);
    setLastMove(m);
    setCaptureFlashSquare(captured ? [m.tr, m.tc] : null);
    setSelected(null);
    setPendingPromo(null);
    setViewPly(null);
    setRedoStack([]);
    setIncomingDrawOffer(false);
    setSentDrawOffer(false);
    setPositionCounts(nextPosCounts);
    setTimeline(nextTimeline);

    if (isOnline && !fromRemote && multiplayer) {
      multiplayer.sendGameEvent({
        kind: 'chess_move',
        move: m,
        timers: nextTimers,
      });
      multiplayer.sendStateSnapshot({
        kind: 'chess_snapshot',
        seed: multiplayer.matchSeed,
        gameState: next,
        history: nextTimeline.map((e) => e.san),
        timeline: nextTimeline,
        timers: nextTimers,
        lastMove: m,
        positionCounts: nextPosCounts,
        result: null,
        resultCode: '*',
      });
    }

    const term = effectiveExperimental
      ? evaluateExperimentalTerminal(next, nextPosCounts, initialHadKings)
      : evaluateTerminalState(next, nextPosCounts);
    if (term.over && term.label && term.result) {
      soloClockRef.current.active = false;
      setResult(term.label);
      setResultCode(term.result);
      if (term.winnerColor) {
        const iWon = term.winnerColor === (isOnline ? myOnlineColor : playerColor);
        if (iWon) {
          if (prefsRef.current.soundEffects) arcadeAudio.playWin();
          const rating = activeBotRef.current.rating;
          const pts = isOnline ? 1000 : rating >= 2000 ? 1200 : rating >= 1200 ? 750 : 400;
          onScoreSubmit?.(pts, Date.now() - startTimeRef.current);
          if (isOnline && !fromRemote) multiplayer?.reportMatchResult('win');
        } else {
          if (prefsRef.current.soundEffects) arcadeAudio.playGameOver();
          onScoreSubmit?.(100, Date.now() - startTimeRef.current);
          if (isOnline && !fromRemote) multiplayer?.reportMatchResult('loss');
        }
      } else {
        onScoreSubmit?.(250, Date.now() - startTimeRef.current);
        if (isOnline && !fromRemote) multiplayer?.reportMatchResult('draw');
      }
      return {
        registered: newFen !== prevFen && nextTimeline.length === prevPly + 1,
        san: notation,
        newFen,
        newPly: nextTimeline.length,
      };
    }

    const oppCounts = countPieces(next.board);
    const nextTurnKings = next.turn === 'w' ? oppCounts.whiteKings : oppCounts.blackKings;
    if (nextTurnKings === 1 && isInCheck(next.board, next.turn) && prefsRef.current.soundEffects) {
      arcadeAudio.playChessCheck();
    }

    return {
      registered: newFen !== prevFen && nextTimeline.length === prevPly + 1,
      san: notation,
      newFen,
      newPly: nextTimeline.length,
    };
  }

  const commitMoveRef = useRef(commitMove);
  commitMoveRef.current = commitMove;

  const isFacingInfinit = playMode === 'ai' && isInfinitBot(activeBotProfile);
  const takebacksAllowed = !isOnline && (!isFacingInfinit || (infinitConfig?.takebacksEnabled ?? true));

  // Unlimited Takebacks & Rewind System
  function applyTimelineHead(newTimeline: PlayedMoveSnapshot[], nextRedo: PlayedMoveSnapshot[]) {
    infinitCancelRef.current?.();
    infinitCancelRef.current = null;
    stockfishService.stopActiveSearch();
    const headSnap = newTimeline[newTimeline.length - 1] || null;
    const restoredState = headSnap ? headSnap.stateAfter : parsedInitial;
    const rebuiltCounts = rebuildPositionCounts(parsedInitial, newTimeline);

    setTimeline(newTimeline);
    setRedoStack(nextRedo);
    setGameState(restoredState);
    setLastMove(headSnap ? headSnap.move : null);
    setCaptureFlashSquare(null);
    setSelected(null);
    setPendingPromo(null);
    setViewPly(null);
    setPositionCounts(rebuiltCounts);
    setResult(null);
    setResultCode('*');
    savedSoloGameRef.current = false;
    setLastSavedGameId(null);
    setIsBookmarked(false);
    setAiThinking(false);
    setInfinitTelemetry(null);

    if (!isUntimed) {
      soloClockRef.current.turn = restoredState.turn;
      soloClockRef.current.turnStartedAtMs = Date.now();
      soloClockRef.current.active = started;
    }
    if (prefs.soundEffects) arcadeAudio.playClick();
  }

  function pauseAutoPlaySearch() {
    if (isOnline) return;
    aiSearchSeqRef.current += 1;
    if (activeTurnWaitRef.current?.timerId != null) {
      window.clearTimeout(activeTurnWaitRef.current.timerId);
      activeTurnWaitRef.current = null;
    }
    infinitCancelRef.current?.();
    infinitCancelRef.current = null;
    stockfishService.stopActiveSearch();
    setAiThinking(false);
    setActiveSearchInfo(null);
    setInfinitTelemetry(null);
    setSelected(null);
  }

  function takeManualControl() {
    if (isOnline) return;
    pauseAutoPlaySearch();
    takeBackBoardControl(boardId);
    const curBrawl = getBrawlSettings();
    if (curBrawl.sideSelection !== null || curBrawl.autoPlayStatus === 'running' || curBrawl.autoPlayStatus === 'paused') {
      updateBrawlSettings({ sideSelection: null, autoPlayStatus: 'stopped' });
    }
  }

  function handleTakeback() {
    if (!takebacksAllowed || timeline.length === 0) return;
    if (autoCtrl.activeBoardId === boardId && autoCtrl.controlState === 'SYSTEM_CONTROL') {
      takeManualControl();
    }
    // In bot mode, step back to the player's previous turn when possible (2 plies if bot replied, 1 ply if currently bot's turn or initial)
    let steps = 1;
    if (playMode === 'ai') {
      if (gameState.turn === playerColor && timeline.length >= 2) {
        steps = 2;
      } else if (gameState.turn !== playerColor) {
        steps = 1;
      }
    }
    const cutIdx = Math.max(0, timeline.length - steps);
    const removed = timeline.slice(cutIdx);
    const kept = timeline.slice(0, cutIdx);
    applyTimelineHead(kept, [...removed, ...redoStack]);
  }

  function handleRedo() {
    if (!takebacksAllowed || redoStack.length === 0) return;
    let count = 1;
    if (playMode === 'ai' && redoStack.length >= 2) {
      const afterOne = redoStack[0].stateAfter;
      if (afterOne.turn !== playerColor) count = 2;
    }
    const restored = redoStack.slice(0, count);
    const remainingRedo = redoStack.slice(count);
    applyTimelineHead([...timeline, ...restored], remainingRedo);
  }

  function handleRewindToViewPly() {
    if (!takebacksAllowed || viewPly === null || viewPly >= timeline.length) return;
    const kept = timeline.slice(0, viewPly);
    const removed = timeline.slice(viewPly);
    applyTimelineHead(kept, [...removed, ...redoStack]);
    pushToast(`Rewound live board to ply ${viewPly}.`, 'info');
  }

  // Bank/resume solo clock cleanly across pause transitions
  useEffect(() => {
    if (isOnline || !started || result || isUntimed) {
      wasPausedRef.current = paused;
      return;
    }
    const clock = soloClockRef.current;
    const now = Date.now();
    if (paused && !wasPausedRef.current) {
      const elapsed = Math.max(0, now - clock.turnStartedAtMs);
      if (clock.turn === 'w') clock.wMs = Math.max(0, clock.wMs - elapsed);
      else clock.bMs = Math.max(0, clock.bMs - elapsed);
      clock.active = false;
    } else if (!paused && wasPausedRef.current) {
      clock.turnStartedAtMs = now;
      clock.active = true;
    }
    wasPausedRef.current = paused;
  }, [paused, isOnline, started, result, isUntimed]);

  // Smooth timestamp-based clock tick
  useEffect(() => {
    if (!started || result || isUntimed || (paused && !isOnline)) return;

    if (isOnline) {
      const id = window.setInterval(() => {
        const ref = onlineClockRef.current;
        if (!ref.active) return;
        const elapsed = Math.max(0, Date.now() - ref.receivedAtMs);
        const wSec = Math.ceil(Math.max(0, ref.turn === 'w' ? ref.wMs - elapsed : ref.wMs) / 1000);
        const bSec = Math.ceil(Math.max(0, ref.turn === 'b' ? ref.bMs - elapsed : ref.bMs) / 1000);
        setTimers((prev) => (prev.w === wSec && prev.b === bSec ? prev : { w: wSec, b: bSec }));
      }, 150);
      return () => clearInterval(id);
    }

    const id = window.setInterval(() => {
      const clock = soloClockRef.current;
      if (!clock.active) return;
      const now = Date.now();
      const elapsed = Math.max(0, now - clock.turnStartedAtMs);
      const wMs = clock.turn === 'w' ? Math.max(0, clock.wMs - elapsed) : clock.wMs;
      const bMs = clock.turn === 'b' ? Math.max(0, clock.bMs - elapsed) : clock.bMs;
      const wSec = Math.ceil(wMs / 1000);
      const bSec = Math.ceil(bMs / 1000);
      setTimers((prev) => (prev.w === wSec && prev.b === bSec ? prev : { w: wSec, b: bSec }));
      if ((clock.turn === 'w' ? wMs : bMs) <= 0) {
        triggerSoloTimeout(clock.turn);
      }
    }, 100);
    return () => clearInterval(id);
  }, [started, result, paused, isOnline, isUntimed]);

  const isAutonomousPermitted = !isOnline && autoCtrl.permission === 'granted';
  const isAutonomousForThisBoard =
    !isOnline && autoCtrl.activeBoardId === boardId;
  const isAutonomousActive =
    isAutonomousPermitted &&
    isAutonomousForThisBoard &&
    autoCtrl.controlState === 'SYSTEM_CONTROL';
  const isAutonomousPaused =
    isAutonomousForThisBoard && autoCtrl.controlState === 'PAUSED';
  const isTurnAiSelected =
    !isOnline &&
    (isAutonomousForThisBoard
      ? doesControlledSideMatchTurn(autoCtrl.controlledSide, gameState.turn)
      : playMode === 'ai'
        ? gameState.turn !== playerColor
        : false);
  const manualStepPending = manualAiStepNonce > manualAiStepConsumedRef.current;

  const wasAutonomousActiveRef = useRef(false);

  useEffect(() => {
    const prevActive = wasAutonomousActiveRef.current;
    wasAutonomousActiveRef.current = isAutonomousActive;

    if (!prevActive && isAutonomousActive) {
      if (viewPly !== null) {
        setViewPly(null);
      }
      if (!started && !isOnline && !result) {
        const finalColor: Color =
          autoCtrl.controlledSide === 'white'
            ? 'b'
            : autoCtrl.controlledSide === 'black'
              ? 'w'
              : playMode === 'local'
                ? 'w'
                : colorPreference === 'random'
                  ? Math.random() < 0.5
                    ? 'w'
                    : 'b'
                  : colorPreference;
        startNewGame(finalColor, chosenBot, playMode, timePreset);
      }
    }
  }, [
    isAutonomousActive,
    viewPly,
    started,
    isOnline,
    result,
    playMode,
    colorPreference,
    chosenBot,
    timePreset,
  ]);

  useEffect(() => {
    if (
      isAutonomousActive &&
      started &&
      !result &&
      !paused &&
      autoCtrl.controlledSide !== null &&
      !doesControlledSideMatchTurn(autoCtrl.controlledSide, gameState.turn)
    ) {
      setAutonomousActivityStatus(
        boardId,
        `Waiting for manual ${gameState.turn === 'w' ? 'White' : 'Black'} move (${formatControlledSideLabel(autoCtrl.controlledSide)})`
      );
    }
  }, [
    isAutonomousActive,
    started,
    result,
    paused,
    autoCtrl.controlledSide,
    gameState.turn,
    boardId,
  ]);

  const shouldAiMoveThisTurn =
    !isOnline &&
    started &&
    !result &&
    !paused &&
    (manualStepPending ||
      (isAutonomousForThisBoard
        ? isTurnAiSelected &&
          isAutonomousActive &&
          canSideExecuteAutonomous(boardId, gameState.turn, autoCtrl.generation)
        : playMode === 'ai' && gameState.turn !== playerColor));

  // Native Autonomous Chess Board Control & AI Turn Loop
  useEffect(() => {
    if (!shouldAiMoveThisTurn) {
      setAiThinking(false);
      setActiveSearchInfo(null);
      setInfinitTelemetry(null);
      return;
    }

    if (manualStepPending) {
      manualAiStepConsumedRef.current = manualAiStepNonce;
    }

    let cancelled = false;
    const mySeq = ++aiSearchSeqRef.current;
    const ctrlGenAtStart = isAutonomousActive ? autoCtrl.generation : null;
    const turnAtStart = gameState.turn;
    const stillAllowed = () =>
      !cancelled &&
      mySeq === aiSearchSeqRef.current &&
      (ctrlGenAtStart === null || canSideExecuteAutonomous(boardId, turnAtStart, ctrlGenAtStart));

    let elapsedTimer: number | null = null;
    let preDelayTimer: number | null = null;
    let selectionBeatTimer: number | null = null;

    // Step 1: Identify current board state & start configured response delay
    const liveAiSettings = aiControlRef.current;
    const currentSnapshot = stateRef.current;
    const plyCount = timelineRef.current.length;
    const snipeeRes = resolveSnipeeBot(
      currentSnapshot,
      plyCount,
      liveAiSettings.snipee,
      activeBotProfile
    );
    const effectiveBot = snipeeRes.effectiveBot;
    const activePhase = snipeeRes.metrics.phase;
    const budget = sampleResponseBudget(liveAiSettings.responseTime);
    const configuredDelayMs = Math.max(250, budget.targetMs);
    const selectionBeatMs = isAutonomousActive ? Math.min(135, Math.floor(configuredDelayMs * 0.35)) : 0;
    const preSelectionDelayMs = Math.max(0, configuredDelayMs - selectionBeatMs);

    setAiThinking(true);
    setActiveSearchInfo({
      targetMs: configuredDelayMs,
      maxMs: budget.maxMs,
      isRange: budget.isRange,
      phase: activePhase,
      botName: effectiveBot.name,
      stageLabel: isAutonomousActive
        ? `Analyzing board (${effectiveBot.name})...`
        : `${effectiveBot.name} (${activePhase})`,
    });
    if (isAutonomousActive) {
      setAutonomousActivityStatus(boardId, `Observing & calculating (${effectiveBot.name})...`);
    }

    const fen = stateToFen(currentSnapshot);
    const playedUci = isCustomStart ? [] : timelineRef.current.map((t) => t.uci).filter(Boolean);
    const usingInfinit = !effectiveExperimental && isInfinitBot(effectiveBot);
    const turnStartPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const formatSquare = (r: number, c: number) => `${'abcdefgh'[c]}${8 - r}`;

    const executeAndVerifyMove = async (mv: Move, timedOut = false) => {
      if (!stillAllowed()) return;
      const preExecState = stateRef.current;
      const preExecAuthorized =
        preExecState.turn === turnAtStart &&
        (ctrlGenAtStart !== null
          ? canSideExecuteAutonomous(boardId, preExecState.turn, ctrlGenAtStart)
          : playMode === 'ai'
            ? preExecState.turn !== playerColorRef.current
            : true);
      if (!preExecAuthorized) return;

      // Ensure move is legal on current board state
      const legalPool = effectiveExperimental
        ? generateExperimentalMoves(preExecState)
        : generateLegalMoves(preExecState);
      const exactLegal =
        legalPool.find(
          (cand) =>
            cand.fr === mv.fr &&
            cand.fc === mv.fc &&
            cand.tr === mv.tr &&
            cand.tc === mv.tc &&
            cand.promo === mv.promo
        ) ||
        (effectiveExperimental
          ? pickExperimentalAiMove(preExecState, effectiveBot.rating || 1800, initialHadKings).move
          : pickFallbackAiMove(preExecState, effectiveBot.rating || 1800).move) ||
        legalPool[0];
      if (!exactLegal) return;

      const activeBudget = sampleResponseBudget(aiControlRef.current.responseTime, () => 0.5);
      const activeDelayMs = Math.max(250, activeBudget.targetMs);

      // Step 3: Select the appropriate piece internally on the live NEXORA chessboard
      if (selectionBeatMs > 0) {
        const fromSq = formatSquare(exactLegal.fr, exactLegal.fc);
        const toSq = formatSquare(exactLegal.tr, exactLegal.tc);
        setSelected([exactLegal.fr, exactLegal.fc]);
        setActiveSearchInfo({
          targetMs: activeDelayMs,
          maxMs: activeBudget.maxMs,
          isRange: activeBudget.isRange,
          phase: activePhase,
          botName: effectiveBot.name,
          stageLabel: `Selected ${fromSq} → moving to ${toSq}`,
        });
        if (isAutonomousActive) {
          setAutonomousActivityStatus(boardId, `Moving ${fromSq} → ${toSq}`);
        }
        await new Promise<void>((resolve) => {
          selectionBeatTimer = window.setTimeout(resolve, selectionBeatMs);
        });
        if (!stillAllowed()) return;
      }

      // Step 4: Execute move through the actual NEXORA chessboard interface
      const latestBeforeCommit = stateRef.current;
      const commitAuthorized =
        latestBeforeCommit.turn === turnAtStart &&
        (ctrlGenAtStart !== null
          ? canSideExecuteAutonomous(boardId, latestBeforeCommit.turn, ctrlGenAtStart)
          : playMode === 'ai'
            ? latestBeforeCommit.turn !== playerColorRef.current
            : true);
      if (!commitAuthorized) return;
      if (!stillAllowed()) return;
      const verification = commitMoveRef.current(exactLegal, latestBeforeCommit);

      // Step 5: Verify move was successfully registered; recover if needed
      let finalVerification = verification;
      if (!finalVerification.registered && stillAllowed()) {
        const retryState = stateRef.current;
        const retryMoves = effectiveExperimental
          ? generateExperimentalMoves(retryState)
          : generateLegalMoves(retryState);
        if (retryMoves[0]) {
          finalVerification = commitMoveRef.current(retryMoves[0], retryState);
        }
      }

      if (isAutonomousActive && finalVerification.registered) {
        setAutonomousActivityStatus(boardId, `Played ${finalVerification.san}`);
      }

      const elapsedMs = Math.max(
        1,
        Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - turnStartPerf)
      );

      setLastAiMoveTelemetry({
        san: finalVerification.san,
        uci: moveToUci(exactLegal),
        elapsedMs,
        targetMs: activeDelayMs,
        maxMs: activeBudget.maxMs,
        isRange: activeBudget.isRange,
        phase: activePhase,
        botName: effectiveBot.name,
        botRating: effectiveBot.rating,
        isInfinit: isInfinitBot(effectiveBot),
        snipeeOverride: snipeeRes.snipeeOverrideActive,
        timedOut,
        verified: finalVerification.registered,
      });
    };

    const runTurn = async () => {
      try {
        if (!stillAllowed()) return;

        // Start configured turn delay concurrently with move calculation (reschedulable on speed changes)
        const delayPromise = new Promise<void>((resolve) => {
          const waitHandle = {
            startedAtMs: Date.now(),
            selectionBeatMs,
            timerId: null as number | null,
            resolved: false,
            resolve,
          };
          waitHandle.timerId = window.setTimeout(() => {
            if (!waitHandle.resolved) {
              waitHandle.resolved = true;
              waitHandle.timerId = null;
              if (activeTurnWaitRef.current === waitHandle) {
                activeTurnWaitRef.current = null;
              }
              resolve();
            }
          }, preSelectionDelayMs);
          preDelayTimer = waitHandle.timerId;
          activeTurnWaitRef.current = waitHandle;
        });

        const calcBudgetMs = Math.max(110, Math.min(budget.maxMs, configuredDelayMs - selectionBeatMs));

        // Step 2: Calculate legal move
        const calcPromise = (async (): Promise<{ move: Move | null; timedOut: boolean }> => {
          if (effectiveExperimental) {
            const pickedExp = pickExperimentalAiMove(
              currentSnapshot,
              effectiveBot.rating || 3500,
              initialHadKings
            );
            return { move: pickedExp.move || null, timedOut: false };
          }

          if (usingInfinit) {
            const searchStart = Date.now();
            let latestProvisionalUci: string | null = null;
            setInfinitTelemetry({ depth: 0, nodes: 0, nps: 0, elapsedMs: 0 });
            elapsedTimer = window.setInterval(() => {
              if (!cancelled && mySeq === aiSearchSeqRef.current) {
                setInfinitTelemetry((prev) =>
                  prev
                    ? { ...prev, elapsedMs: Date.now() - searchStart }
                    : { depth: 0, nodes: 0, nps: 0, elapsedMs: Date.now() - searchStart }
                );
              }
            }, 100);

            const infinitMovetimeMs = Math.max(
              60,
              Math.min(calcBudgetMs - 20, Math.floor(calcBudgetMs * 0.85))
            );

            const stream = stockfishService.streamInfinitSearch({
              fen,
              movetimeMs: infinitMovetimeMs,
              maxDepth: infinitConfig?.maxDepth ?? effectiveBot.maxDepth ?? 0,
              multiPv: 1,
              threads: infinitConfig?.threads,
              hashMb: infinitConfig?.hashMb,
              onProgress: (snap) => {
                if (snap.bestMoveUci) latestProvisionalUci = snap.bestMoveUci;
                if (cancelled || mySeq !== aiSearchSeqRef.current) return;
                setInfinitTelemetry({
                  depth: snap.depth,
                  nodes: snap.nodes,
                  nps: snap.nps,
                  elapsedMs: Date.now() - searchStart,
                });
              },
            });
            infinitCancelRef.current = stream.cancel;

            let deadlineTimer: number | null = null;
            let hitDeadline = false;
            const picked = await Promise.race([
              stream.promise,
              new Promise<{ bestMoveUci: string | null; cancelled: boolean }>((resolve) => {
                deadlineTimer = window.setTimeout(() => {
                  hitDeadline = true;
                  stream.cancel();
                  resolve({ bestMoveUci: latestProvisionalUci, cancelled: false });
                }, Math.max(40, calcBudgetMs - 15));
              }),
            ]);
            if (deadlineTimer !== null) window.clearTimeout(deadlineTimer);
            if (elapsedTimer !== null) {
              window.clearInterval(elapsedTimer);
              elapsedTimer = null;
            }
            infinitCancelRef.current = null;
            if (cancelled || mySeq !== aiSearchSeqRef.current || (picked.cancelled && !hitDeadline)) {
              return { move: null, timedOut: hitDeadline };
            }

            if (picked.bestMoveUci) {
              const mv = parseUciMove(currentSnapshot, picked.bestMoveUci);
              if (mv) return { move: mv, timedOut: hitDeadline };
            }
            const fb = pickFallbackAiMove(currentSnapshot, effectiveBot.rating || 3500);
            if (fb.move) return { move: fb.move, timedOut: hitDeadline };
            const legal = generateLegalMoves(currentSnapshot);
            return { move: legal[0] || null, timedOut: hitDeadline };
          }

          const picked = await stockfishService.getBotMove(fen, effectiveBot, playedUci, {
            isCustomStart,
            targetResponseMs: calcBudgetMs,
            maxResponseMs: budget.maxMs,
          });
          if (cancelled || mySeq !== aiSearchSeqRef.current || picked.aborted) {
            return { move: null, timedOut: Boolean(picked.timedOut) };
          }
          if (picked.uci) {
            const mv = parseUciMove(currentSnapshot, picked.uci);
            if (mv) return { move: mv, timedOut: Boolean(picked.timedOut) };
          }
          const fb = pickFallbackAiMove(currentSnapshot, effectiveBot.rating || 1800);
          if (fb.move) return { move: fb.move, timedOut: Boolean(picked.timedOut) };
          const legal = generateLegalMoves(currentSnapshot);
          return { move: legal[0] || null, timedOut: Boolean(picked.timedOut) };
        })();

        // Execute once BOTH the configured delay and move calculation are complete
        const [calcResult] = await Promise.all([calcPromise, delayPromise]);
        if (!stillAllowed()) return;

        if (calcResult.move) {
          await executeAndVerifyMove(calcResult.move, calcResult.timedOut);
        } else {
          const fallbackMove = effectiveExperimental
            ? pickExperimentalAiMove(stateRef.current, effectiveBot.rating || 1800, initialHadKings).move
            : pickFallbackAiMove(stateRef.current, effectiveBot.rating || 1800).move;
          const fallbackLegal = effectiveExperimental
            ? generateExperimentalMoves(stateRef.current)
            : generateLegalMoves(stateRef.current);
          const chosenFallback = fallbackMove || fallbackLegal[0] || null;
          if (chosenFallback) {
            await executeAndVerifyMove(chosenFallback, calcResult.timedOut);
          }
        }
      } finally {
        if (elapsedTimer !== null) window.clearInterval(elapsedTimer);
        if (!cancelled && mySeq === aiSearchSeqRef.current) {
          setAiThinking(false);
          setActiveSearchInfo(null);
          setInfinitTelemetry(null);
        }
      }
    };

    const kickOffTimer = window.setTimeout(() => {
      void runTurn();
    }, 0);

    return () => {
      cancelled = true;
      aiSearchSeqRef.current += 1;
      window.clearTimeout(kickOffTimer);
      if (preDelayTimer !== null) window.clearTimeout(preDelayTimer);
      if (activeTurnWaitRef.current?.timerId != null) {
        window.clearTimeout(activeTurnWaitRef.current.timerId);
        activeTurnWaitRef.current = null;
      }
      if (selectionBeatTimer !== null) window.clearTimeout(selectionBeatTimer);
      if (elapsedTimer !== null) window.clearInterval(elapsedTimer);
      infinitCancelRef.current?.();
      infinitCancelRef.current = null;
      stockfishService.stopActiveSearch();
    };
  }, [
    boardId,
    shouldAiMoveThisTurn,
    isAutonomousActive,
    autoCtrl.generation,
    manualStepPending,
    manualAiStepNonce,
    isOnline,
    playMode,
    started,
    result,
    paused,
    gameState,
    aiControl.playAs,
    activeBotProfile,
    effectiveExperimental,
    isCustomStart,
    initialHadKings,
    infinitConfig,
  ]);

  const activeTurnColor = isOnline
    ? myOnlineColor
    : gameState.turn;

  // During bot calculation or autonomous AI turns, board locks player input so no illegal/double moves occur;
  // on the human's turn, player moves normally.
  const humanCanMoveNow = isOnline
    ? gameState.turn === myOnlineColor
    : aiThinking
      ? false
      : isAutonomousActive && isTurnAiSelected
        ? false
        : playMode === 'local' ||
          isAutonomousPaused ||
          !isTurnAiSelected;

  function executeMoveChoice(matchingMoves: Move[]) {
    if (matchingMoves.length === 0) return;
    if (!isOnline && aiThinking) return;
    if (!isOnline && isAutonomousActive && isTurnAiSelected) {
      takeManualControl();
    }
    if (matchingMoves.length > 1 && matchingMoves[0].promo) {
      setPendingPromo(matchingMoves);
    } else if (isOnline && multiplayer) {
      multiplayer.chessMove({
        fr: matchingMoves[0].fr,
        fc: matchingMoves[0].fc,
        tr: matchingMoves[0].tr,
        tc: matchingMoves[0].tc,
        promo: matchingMoves[0].promo,
      });
      setSelected(null);
    } else {
      commitMove(matchingMoves[0], gameState);
    }
  }

  function handleSquareClick(r: number, c: number) {
    if (!started || result || pendingPromo || (paused && !isOnline)) return;
    if (!isOnline && aiThinking) return;
    if (isInspectingHistory) {
      setViewPly(null);
      return;
    }
    if (!humanCanMoveNow || gameState.turn !== activeTurnColor) return;

    const matchingMoves = selectedTargets.filter((m) => m.tr === r && m.tc === c);
    if (matchingMoves.length > 0) {
      executeMoveChoice(matchingMoves);
      return;
    }

    const piece = gameState.board[r][c];
    if (piece && piece.color === activeTurnColor) {
      if (prefs.soundEffects) arcadeAudio.playClick();
      if (!isOnline && isAutonomousActive && isTurnAiSelected) {
        takeManualControl();
      }
      setSelected([r, c]);
    } else {
      setSelected(null);
    }
  }

  function canDragPiece(r: number, c: number): boolean {
    if (!started || result || pendingPromo || isInspectingHistory || (paused && !isOnline)) return false;
    if (!isOnline && aiThinking) return false;
    if (!humanCanMoveNow || gameState.turn !== activeTurnColor) return false;
    const piece = gameState.board[r][c];
    return Boolean(piece && piece.color === activeTurnColor);
  }

  function handleDragStartSquare(r: number, c: number) {
    if (!canDragPiece(r, c)) return;
    if (!isOnline && isAutonomousActive && isTurnAiSelected) {
      takeManualControl();
    }
    setSelected([r, c]);
  }

  function handleMoveDrop(fr: number, fc: number, tr: number, tc: number) {
    if (!started || result || pendingPromo || isInspectingHistory || (paused && !isOnline)) return;
    if (!isOnline && aiThinking) return;
    if (!humanCanMoveNow || gameState.turn !== activeTurnColor) return;
    if (fr === tr && fc === tc) return;
    const matchingMoves = legalMoves.filter(
      (m) => m.fr === fr && m.fc === fc && m.tr === tr && m.tc === tc
    );
    if (matchingMoves.length > 0) {
      executeMoveChoice(matchingMoves);
    }
  }

  const baseOrientation: Color = isOnline ? myOnlineColor : playerColor;
  const orientationColor: Color = flippedOverride
    ? baseOrientation === 'w'
      ? 'b'
      : 'w'
    : baseOrientation;

  const topColor: Color = orientationColor === 'w' ? 'b' : 'w';
  const bottomColor: Color = orientationColor;
  const topCaptured = topColor === 'w' ? material.capturedByWhite : material.capturedByBlack;
  const bottomCaptured = bottomColor === 'w' ? material.capturedByWhite : material.capturedByBlack;
  const topAdv = topColor === 'w' ? material.whiteAdvantage : -material.whiteAdvantage;
  const bottomAdv = bottomColor === 'w' ? material.whiteAdvantage : -material.whiteAdvantage;

  const botDisplayBadge = isInfinitBot(activeBotProfile)
    ? `${activeBotProfile.name} (UNRATED)`
    : `${activeBotProfile.name} (${activeBotProfile.rating})`;

  const effectivePlayAs = isAutonomousForThisBoard
    ? autoCtrl.controlledSide
    : aiControl.playAs;
  const whiteIsAi =
    !isOnline &&
    (effectivePlayAs === 'white' || effectivePlayAs === 'both') &&
    (playMode === 'ai' || isAutonomousForThisBoard);
  const blackIsAi =
    !isOnline &&
    (effectivePlayAs === 'black' || effectivePlayAs === 'both') &&
    (playMode === 'ai' || isAutonomousForThisBoard);

  const whiteName = isOnline
    ? myOnlineColor === 'w'
      ? 'You'
      : multiplayer?.opponent?.username || 'Opponent'
    : whiteIsAi
      ? botDisplayBadge
      : playMode === 'local' && !isAutonomousForThisBoard
        ? 'White'
        : 'You';

  const blackName = isOnline
    ? myOnlineColor === 'b'
      ? 'You'
      : multiplayer?.opponent?.username || 'Opponent'
    : blackIsAi
      ? botDisplayBadge
      : playMode === 'local' && !isAutonomousForThisBoard
        ? 'Black'
        : 'You';

  const currentPgn = useMemo(
    () =>
      buildPgn({
        movesSan: timeline.map((t) => t.san),
        whiteName,
        blackName,
        result: resultCode,
        timeControl: timePreset.label,
        initialFen: isCustomStart ? startingFen : undefined,
      }),
    [timeline, whiteName, blackName, resultCode, timePreset.label, isCustomStart, startingFen]
  );

  // Persist finished solo bot/local/custom/experimental games to player's chess history
  useEffect(() => {
    if (
      isOnline ||
      !isAuthed ||
      !result ||
      savedSoloGameRef.current ||
      timeline.length === 0 ||
      (resultCode !== '1-0' && resultCode !== '0-1' && resultCode !== '1/2-1/2')
    ) {
      return;
    }
    savedSoloGameRef.current = true;
    const winnerColor = resultCode === '1-0' ? 'w' : resultCode === '0-1' ? 'b' : null;
    const resolvedMode = effectiveExperimental
      ? 'experimental'
      : isCustomStart
        ? 'custom'
        : playMode === 'local'
          ? 'local'
          : 'bot';

    void apiRequest<{ game?: { id: string; is_saved?: boolean } }>('/api/chess/games', {
      method: 'POST',
      body: JSON.stringify({
        mode: resolvedMode,
        time_control: timePreset.id,
        playerColor,
        white_name: whiteName,
        black_name: blackName,
        white_rating: playMode === 'ai' && playerColor === 'b' ? activeBotProfile.rating : 1200,
        black_rating: playMode === 'ai' && playerColor === 'w' ? activeBotProfile.rating : 1200,
        bot_id: playMode === 'ai' ? activeBotProfile.id : null,
        result: resultCode,
        termination: result,
        winner_color: winnerColor,
        final_fen: stateToFen(gameState),
        initial_fen: isCustomStart ? startingFen : null,
        moves: timeline.map((t) => ({ san: t.san, uci: t.uci })),
        pgn: currentPgn,
        duration_ms: Date.now() - startTimeRef.current,
      }),
    })
      .then((res) => {
        if (res?.game?.id) {
          setLastSavedGameId(res.game.id);
          setIsBookmarked(Boolean(res.game.is_saved));
        }
      })
      .catch(() => {
        // non-blocking history write failure
      });
  }, [
    isOnline,
    isAuthed,
    result,
    resultCode,
    timeline,
    playMode,
    timePreset.id,
    playerColor,
    whiteName,
    blackName,
    activeBotProfile,
    gameState,
    currentPgn,
    effectiveExperimental,
    isCustomStart,
    startingFen,
  ]);

  async function handleToggleBookmark() {
    if (!lastSavedGameId || savingBookmark) return;
    setSavingBookmark(true);
    try {
      const res = await apiRequest<{ is_saved: boolean }>(
        `/api/chess/games/${encodeURIComponent(lastSavedGameId)}/save`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_saved: !isBookmarked }),
        }
      );
      setIsBookmarked(Boolean(res.is_saved));
      pushToast(res.is_saved ? 'Game bookmarked to your Saved Archive.' : 'Removed from Saved Archive.', 'success');
    } catch {
      pushToast('Could not update bookmark.', 'error');
    } finally {
      setSavingBookmark(false);
    }
  }

  async function handleCopyFen() {
    try {
      await navigator.clipboard.writeText(stateToFen(displayedState));
      pushToast('Copied current FEN to clipboard.', 'success');
    } catch {
      pushToast('Unable to copy FEN.', 'error');
    }
  }

  async function handleCopyPgn() {
    try {
      await navigator.clipboard.writeText(currentPgn);
      pushToast('Copied full PGN to clipboard.', 'success');
    } catch {
      pushToast('Unable to copy PGN.', 'error');
    }
  }

  function handleDownloadPgn() {
    const blob = new Blob([currentPgn], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chess-void-${new Date().toISOString().slice(0, 10)}.pgn`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const effectiveViewPly = viewPly ?? timeline.length;
  const setupBots = useMemo(
    () =>
      [...CHESS_BOTS, INFINIT_ENTITY].filter((b) =>
        matchesSetupTierTab(b, setupTierFilter)
      ),
    [setupTierFilter]
  );

  const botSwitcherModal = !isOnline ? (
    <InMatchBotSwitcherModal
      open={botSwitcherOpen}
      onClose={() => setBotSwitcherOpen(false)}
      currentBotId={activeBotProfile.id}
      onSelectBot={switchOpponentBot}
      modeLabel="VS YOU · IN-MATCH BOT SWITCH"
      subtitle={
        started
          ? 'Switch to any bot immediately. Board, move history, captured pieces, and clocks are preserved.'
          : `Choose any of the ${CHESS_BOTS.length + 1} opponents including ∞ INFINIT and THE VOID KING.`
      }
    />
  ) : null;

  // Match setup screen before starting a solo game
  if (!started && !isOnline) {
    const resolvedPreviewColor: Color =
      colorPreference === 'random' ? 'w' : colorPreference;
    return (
      <>
        <div className="w-full max-w-[1040px] mx-auto grid grid-cols-1 lg:grid-cols-[440px_minmax(0,1fr)] gap-6 items-start">
        <div className="rounded-2xl border border-white/10 bg-[#101320] p-4 space-y-3">
          <ChessBoardView
            gameState={gameState}
            config={prefs}
            orientation={resolvedPreviewColor}
            interactive={false}
            experimentalMode={effectiveExperimental}
            maxWidthClass="max-w-[400px]"
            boardContext="practice"
            boardLabel="Match Setup Preview"
          />
          <div className="flex items-center justify-between text-xs px-1">
            <span className="text-slate-400">
              {isCustomStart ? (
                <span className="text-cyan-300 font-semibold">
                  {customSetupLabel || 'Custom Board Setup'} ·{' '}
                  {effectiveExperimental ? 'Experimental Rules' : 'Standard Rules'}
                </span>
              ) : (
                <>
                  Active Theme ·{' '}
                  <span className="text-slate-200 font-semibold capitalize">
                    {prefs.boardTheme.replace(/_/g, ' ')}
                  </span>
                </>
              )}
            </span>
            {onOpenCustomize && (
              <button
                type="button"
                onClick={onOpenCustomize}
                className="inline-flex items-center gap-1 font-semibold text-violet-300 hover:text-violet-200"
              >
                <Palette className="h-3.5 w-3.5" />
                <span>Customize Look</span>
              </button>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#101320] p-5 sm:p-6 space-y-5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-2xl font-extrabold text-white tracking-tight">
                CHESS VOID · Match Setup
              </h2>
              {onOpenCustomBoard && (
                <button
                  type="button"
                  onClick={onOpenCustomBoard}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/10 hover:bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-200"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  <span>Custom Board Lab</span>
                </button>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Unlimited takebacks and position rewind are enabled in every bot &amp; local match.
            </p>
          </div>

          {/* 1. Primary Game Mode */}
          <div className="space-y-2">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Game Mode
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPlayMode('ai')}
                className={`rounded-xl border px-3.5 py-2.5 text-left transition-all ${
                  playMode === 'ai'
                    ? 'border-violet-400 bg-violet-500/20 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center gap-2 font-display text-sm font-bold">
                  <Bot className="h-4 w-4 text-violet-400 shrink-0" />
                  <span>Play vs Bot</span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">400–3500 ELO AI</p>
              </button>

              <button
                type="button"
                onClick={() => setPlayMode('local')}
                className={`rounded-xl border px-3.5 py-2.5 text-left transition-all ${
                  playMode === 'local'
                    ? 'border-cyan-400 bg-cyan-500/15 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center gap-2 font-display text-sm font-bold">
                  <Users className="h-4 w-4 text-cyan-400 shrink-0" />
                  <span>Pass &amp; Play</span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">Local 2-player board</p>
              </button>

              {onSwitchToMultiplayer && (
                <button
                  type="button"
                  onClick={() => {
                    arcadeAudio.playClick();
                    onSwitchToMultiplayer();
                  }}
                  className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-3.5 py-2.5 text-left transition-all text-white"
                >
                  <div className="flex items-center gap-2 font-display text-sm font-bold">
                    <Globe className="h-4 w-4 text-emerald-400 shrink-0" />
                    <span>Online Match</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-emerald-200/80">Ranked, Casual &amp; Rooms</p>
                </button>
              )}
            </div>
          </div>

          {/* 2. Bot Opponent + Color */}
          {playMode === 'ai' && (
            <div className="space-y-4">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Stockfish AI Opponents
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      arcadeAudio.playClick();
                      setBotSwitcherOpen(true);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-violet-300 hover:text-violet-200"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    <span>Browse All {CHESS_BOTS.length + 1} Bots →</span>
                  </button>
                </div>

                {/* Tier Filter Tabs */}
                <div className="flex flex-wrap gap-1.5">
                  {SETUP_TIER_TABS.map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setSetupTierFilter(tab)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        setupTierFilter === tab
                          ? 'border-violet-400 bg-violet-500/25 text-white'
                          : 'border-white/10 bg-[#070910] text-slate-400 hover:border-white/25 hover:text-slate-200'
                      }`}
                    >
                      {tab}
                    </button>
                  ))}
                </div>

                {/* Active Bot Summary Banner */}
                <div className="rounded-xl border border-violet-400/35 bg-[#070910] p-3 flex items-start gap-3">
                  <BotAvatarSvg bot={activeBotProfile} className="w-11 h-11 shrink-0" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-display text-sm font-extrabold text-white truncate">
                          {activeBotProfile.name}
                        </span>
                        <span className="font-mono text-xs font-bold text-violet-300 tabular-nums">
                          {formatBotRating(activeBotProfile)}
                        </span>
                      </div>
                      <span className="rounded-md border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                        {activeBotProfile.tier} · {activeBotProfile.style}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-snug">
                      {activeBotProfile.difficultySummary || activeBotProfile.personality}
                    </p>
                  </div>
                </div>

                {/* Real Playable Stockfish Opponents Grid */}
                <div className="max-h-[210px] overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {setupBots.map((bot) => {
                    const isPicked = activeBotProfile.id === bot.id;
                    const isInf = isInfinitBot(bot);
                    return (
                      <button
                        key={bot.id}
                        type="button"
                        onClick={() => setChosenBot(bot)}
                        className={`rounded-xl border p-2.5 text-left flex items-center gap-2.5 transition-all ${
                          isInf
                            ? isPicked
                              ? 'border-violet-400 bg-[#05050A] text-white shadow-[0_0_24px_-8px_rgba(168,85,247,0.85)]'
                              : 'border-violet-500/35 bg-[#05050A] text-slate-200 hover:border-violet-400/70'
                            : isPicked
                              ? 'border-violet-400 bg-violet-500/20 text-white'
                              : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <BotAvatarSvg bot={bot} className="w-9 h-9 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-display text-xs font-bold text-white truncate">
                              {bot.name}
                            </span>
                            <span className="font-mono text-[11px] font-bold text-violet-300 tabular-nums shrink-0">
                              {isInf ? '∞' : bot.rating}
                            </span>
                          </div>
                          <div className="text-[10px] text-cyan-300/90 truncate">
                            {isInf ? 'UNRATED · MAX ENGINE' : `${bot.tier} · ${bot.style}`}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {bot.difficultySummary || bot.personality}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Play Side (White vs Bot / Black vs Bot)
                </span>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setColorPreference('w')}
                    className={`rounded-xl border py-2 px-3 text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                      colorPreference === 'w'
                        ? 'border-violet-400 bg-violet-500/20 text-white'
                        : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <span className="h-3 w-3 rounded-full bg-slate-100 ring-1 ring-white/40" />
                    <span>White vs Bot</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setColorPreference('random')}
                    className={`rounded-xl border py-2 px-3 text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                      colorPreference === 'random'
                        ? 'border-violet-400 bg-violet-500/20 text-white'
                        : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <Shuffle className="h-3.5 w-3.5 text-violet-300" />
                    <span>Random</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setColorPreference('b')}
                    className={`rounded-xl border py-2 px-3 text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                      colorPreference === 'b'
                        ? 'border-violet-400 bg-violet-500/20 text-white'
                        : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <span className="h-3 w-3 rounded-full bg-slate-800 ring-1 ring-white/40" />
                    <span>Black vs Bot</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 3. Timed Games & No Time Option */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Time Control
              </span>
              <span className="font-mono text-xs font-bold text-violet-300">
                {timePreset.untimed ? 'No Time (Untimed)' : `${timePreset.label} · ${timePreset.category}`}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              {TIMED_CHESS_CONTROLS.map((tc) => (
                <button
                  key={tc.id}
                  type="button"
                  onClick={() => {
                    setTimePreset(tc);
                    setTimers({ w: tc.initialSec, b: tc.initialSec });
                  }}
                  className={`rounded-xl py-2 px-2 border text-center transition-colors ${
                    timePreset.id === tc.id
                      ? 'border-violet-400 bg-violet-500/25 text-white'
                      : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                  }`}
                >
                  <div className="font-mono text-xs font-bold tabular-nums">{tc.label}</div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    {tc.category}
                  </div>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setTimePreset(NO_TIME_CONTROL);
                setTimers({ w: 0, b: 0 });
              }}
              className={`w-full rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-3 text-left transition-colors ${
                timePreset.id === NO_TIME_CONTROL.id
                  ? 'border-cyan-400 bg-cyan-500/15 text-white'
                  : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
              }`}
            >
              <div>
                <div className="text-xs font-bold">No Time (Untimed Game)</div>
                <div className="text-[11px] text-slate-400">
                  Play at your own pace with no countdown clock or timeout
                </div>
              </div>
              <InfinityIcon className="h-4 w-4 text-cyan-300 shrink-0" />
            </button>
          </div>

          {/* Compact AI Control & SNIPEE Settings (Setup) */}
          <ChessAiControlPanel
            gameState={gameState}
            plyCount={timeline.length}
            fallbackBot={activeBotProfile}
            aiThinking={false}
            activeSearchInfo={null}
            lastAiMove={null}
            started={false}
            gameOver={false}
            isTurnAiSelected={isTurnAiSelected}
            onRequestManualAiStep={() => setManualAiStepNonce((n) => n + 1)}
            onTakeManualControl={takeManualControl}
            onPauseAutoPlay={pauseAutoPlaySearch}
            boardId={boardId}
            boardLabel={defaultBoardLabel}
          />

          {/* 4. Start Game CTA */}
          <button
            type="button"
            onClick={() => {
              const finalColor: Color =
                playMode === 'local'
                  ? 'w'
                  : colorPreference === 'random'
                    ? Math.random() < 0.5
                      ? 'w'
                      : 'b'
                    : colorPreference;
              if (playMode === 'ai' && !isAutonomousActive) {
                updateChessAiControlSettings((prev) => ({
                  ...prev,
                  playAs: finalColor === 'w' ? 'black' : 'white',
                }));
              }
              startNewGame(finalColor, chosenBot, playMode, timePreset);
            }}
            className="nexus-cta-primary w-full rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-blue-600 hover:from-violet-500 hover:via-indigo-500 hover:to-blue-500 py-3 px-5 text-sm font-bold text-white shadow-[0_12px_28px_-8px_rgba(124,58,237,0.75)] inline-flex items-center justify-center gap-2"
          >
            <Play className="h-4 w-4 fill-white" />
            <span>
              {playMode === 'local'
                ? `Start Pass & Play (${timePreset.label})`
                : `Start vs ${activeBotProfile.name} (${timePreset.label})`}
            </span>
          </button>
        </div>
      </div>
      {botSwitcherModal}
      </>
    );
  }

  return (
    <>
    <div className="w-full max-w-[1060px] mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start">
      {/* Board Column */}
      <div className="w-full max-w-[580px] mx-auto space-y-2.5">
        {isCustomStart && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-3 py-2 text-xs">
            <div className="flex items-center gap-2 text-cyan-200 font-semibold">
              <FlaskConical className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
              <span>
                {customSetupLabel || 'Custom Position'} ·{' '}
                {effectiveExperimental ? 'Experimental Rules (King/Piece Elimination)' : 'Standard Legal Chess'}
              </span>
            </div>
            {onOpenCustomBoard && (
              <button
                type="button"
                onClick={onOpenCustomBoard}
                className="font-semibold text-cyan-300 hover:text-white underline-offset-2 hover:underline"
              >
                Edit Setup
              </button>
            )}
          </div>
        )}

        {!isOnline && (
          <AutonomousControlBar
            boardId={boardId}
            boardLabel={
              isCustomStart
                ? defaultBoardLabel
                : playMode === 'local'
                  ? 'Pass & Play Board'
                  : `VS ${activeBotProfile.name}`
            }
            speedLabel={
              aiControl.responseTime.mode === 'custom_range'
                ? `${aiControl.responseTime.rangeMinSec}–${aiControl.responseTime.rangeMaxSec}s`
                : `${aiControl.responseTime.presetSec}s`
            }
            speedOptions={([0.25, 0.5, 1, 2, 5] as const).map((sec) => ({
              label: `${sec}s`,
              ms: Math.round(sec * 1000),
              active:
                aiControl.responseTime.mode === 'preset' &&
                aiControl.responseTime.presetSec === sec,
              onSelect: () => {
                updateChessAiControlSettings((prev) => ({
                  ...prev,
                  responseTime: {
                    ...prev.responseTime,
                    mode: 'preset',
                    presetSec: sec,
                  },
                }));
                setAutonomousSpeedMs(Math.round(sec * 1000));
              },
            }))}
            disabledReason={result ? 'Match finished' : null}
            compact
          />
        )}

        {/* Top Player Strip & Captured Material */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#101320] px-3 py-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                topColor === 'w' ? 'bg-slate-100 ring-1 ring-white/40' : 'bg-slate-800 ring-1 ring-white/30'
              }`}
            />
            <span className="font-display font-bold text-white truncate">
              {topColor === 'w' ? whiteName : blackName}
            </span>
            <div className="flex items-center gap-0.5 flex-wrap ml-1">
              {topCaptured.map((t, idx) => (
                <ChessPieceSvg
                  key={`tc-${idx}`}
                  color={topColor === 'w' ? 'b' : 'w'}
                  type={t}
                  pieceSet={prefs.pieceSet}
                  className="w-4 h-4"
                />
              ))}
              {topAdv > 0 && (
                <span className="ml-1 font-mono text-[11px] font-bold text-emerald-400 tabular-nums">
                  +{topAdv}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!isOnline && playMode === 'ai' && topColor !== playerColor && aiThinking && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 py-1 text-[10px] font-bold text-cyan-200 animate-pulse">
                <Cpu className="h-3 w-3" />
                <span>Thinking...</span>
              </span>
            )}
            {!isOnline && playMode === 'ai' && topColor !== playerColor && (
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  setBotSwitcherOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-500/15 hover:bg-violet-500/25 px-2.5 py-1 text-[11px] font-bold text-violet-100 whitespace-nowrap"
              >
                <ArrowLeftRight className="h-3 w-3 text-cyan-300" />
                <span>SWITCH BOT</span>
              </button>
            )}
            <div
              className={`font-mono text-sm font-bold tabular-nums flex items-center gap-1.5 rounded-lg px-2.5 py-1 border shrink-0 ${
                gameState.turn === topColor && started && !result
                  ? 'border-violet-400/50 bg-violet-500/15 text-white'
                  : 'border-white/10 bg-[#070910] text-slate-300'
              } ${!isUntimed && timers[topColor] <= 20 ? 'text-rose-400 border-rose-500/40' : ''}`}
            >
              {isUntimed ? <InfinityIcon className="h-3.5 w-3.5 text-cyan-300" /> : <Clock className="h-3.5 w-3.5 opacity-75" />}
              <span>{formatClock(timers[topColor], isUntimed)}</span>
            </div>
          </div>
        </div>

        {/* Main Board + Drag & Drop + Modals */}
        <div className="relative">
          <ChessBoardView
            gameState={displayedState}
            config={prefs}
            orientation={orientationColor}
            selected={selected}
            legalTargets={selectedTargets}
            lastMove={displayedLastMove}
            pendingPromo={pendingPromo}
            onSelectPromo={(m) => {
              if (isOnline && multiplayer) {
                multiplayer.chessMove({ fr: m.fr, fc: m.fc, tr: m.tr, tc: m.tc, promo: m.promo });
                setPendingPromo(null);
                setSelected(null);
              } else {
                commitMove(m, gameState);
              }
            }}
            onCancelPromo={() => setPendingPromo(null)}
            onSquareClick={handleSquareClick}
            onMoveDrop={handleMoveDrop}
            onDragStartSquare={handleDragStartSquare}
            canDragPiece={canDragPiece}
            experimentalMode={effectiveExperimental}
            pausedOverlay={paused && !isOnline}
            captureFlashSquare={captureFlashSquare}
            maxWidthClass="max-w-[580px]"
            boardContext={isOnline ? 'pvp_live' : 'bot_game'}
            boardLabel={isOnline ? 'Online PvP Match' : `VS ${activeBotProfile.name}`}
          />

          {/* Rewind from history preview bar */}
          {isInspectingHistory && !isOnline && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-2 text-xs">
              <span className="font-semibold text-amber-200">
                Inspecting ply {viewPly} of {timeline.length}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRewindToViewPly}
                  className="rounded-lg bg-amber-400 hover:bg-amber-300 px-3 py-1 font-bold text-slate-950"
                >
                  Rewind &amp; Play from Here
                </button>
                <button
                  type="button"
                  onClick={() => setViewPly(null)}
                  className="rounded-lg border border-white/20 bg-[#070910] px-2.5 py-1 font-semibold text-white"
                >
                  Return to Live
                </button>
              </div>
            </div>
          )}

          {/* Post-Game Result Overlay */}
          {result && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center rounded-2xl bg-[#070910]/88 backdrop-blur-xs p-6 text-center">
              <h3 className="font-display text-2xl font-extrabold text-white">{result}</h3>
              <p className="mt-1 text-xs font-mono text-slate-300 tabular-nums">
                {resultCode} · {timeline.length} half-moves · {timePreset.label}
                {isOnline && onlineDelta !== 0
                  ? ` · ${onlineDelta > 0 ? '+' : ''}${onlineDelta} Elo`
                  : ''}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  disabled={isOnline && rematchRequested}
                  onClick={() => {
                    if (isOnline) {
                      setRematchRequested(true);
                      multiplayer?.requestRematch();
                    } else {
                      startNewGame(playerColor, chosenBot, playMode, timePreset);
                    }
                  }}
                  className="nexus-cta-primary rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 px-5 py-2.5 text-xs font-bold text-white disabled:opacity-60"
                >
                  {isOnline ? (rematchRequested ? 'Waiting for Opponent...' : 'Rematch') : 'Play Again'}
                </button>
                {takebacksAllowed && timeline.length > 0 && (
                  <button
                    type="button"
                    onClick={handleTakeback}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-4 py-2.5 text-xs font-bold text-amber-200"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    <span>Takeback &amp; Resume</span>
                  </button>
                )}
                {!isOnline && lastSavedGameId && (
                  <button
                    type="button"
                    disabled={savingBookmark}
                    onClick={() => void handleToggleBookmark()}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-xs font-bold ${
                      isBookmarked
                        ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                        : 'border-white/20 bg-[#101320] hover:border-white/35 text-slate-200'
                    }`}
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    <span>{isBookmarked ? 'Saved' : 'Save Game'}</span>
                  </button>
                )}
                {!isOnline && (
                  <button
                    type="button"
                    onClick={() => {
                      soloClockRef.current.active = false;
                      setStarted(false);
                      setResult(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#101320] hover:border-white/30 px-4 py-2.5 text-xs font-bold text-white"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>Setup</span>
                  </button>
                )}
                {onOpenInfinitAnalysis && timeline.length > 0 && !effectiveExperimental && (
                  <button
                    type="button"
                    onClick={() => onOpenInfinitAnalysis(currentPgn, `${whiteName} vs ${blackName}`)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/50 bg-violet-500/20 hover:bg-violet-500/30 px-4 py-2.5 text-xs font-bold text-violet-100"
                  >
                    <InfinityIcon className="h-3.5 w-3.5" />
                    <span>INFINIT Analyze</span>
                  </button>
                )}
                {onAnalyzePgn && timeline.length > 0 && !effectiveExperimental && (
                  <button
                    type="button"
                    onClick={() => onAnalyzePgn(currentPgn, `${whiteName} vs ${blackName}`)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-4 py-2.5 text-xs font-bold text-emerald-200"
                  >
                    <Microscope className="h-3.5 w-3.5" />
                    <span>Analyze Game</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Player Strip + Quick Board Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#101320] px-3 py-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                bottomColor === 'w' ? 'bg-slate-100 ring-1 ring-white/40' : 'bg-slate-800 ring-1 ring-white/30'
              }`}
            />
            <span className="font-display font-bold text-white truncate">
              {bottomColor === 'w' ? whiteName : blackName}
            </span>
            <div className="flex items-center gap-0.5 flex-wrap ml-1">
              {bottomCaptured.map((t, idx) => (
                <ChessPieceSvg
                  key={`bc-${idx}`}
                  color={bottomColor === 'w' ? 'b' : 'w'}
                  type={t}
                  pieceSet={prefs.pieceSet}
                  className="w-4 h-4"
                />
              ))}
              {bottomAdv > 0 && (
                <span className="ml-1 font-mono text-[11px] font-bold text-emerald-400 tabular-nums">
                  +{bottomAdv}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {!isOnline && playMode === 'ai' && bottomColor !== playerColor && aiThinking && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 py-1 text-[10px] font-bold text-cyan-200 animate-pulse">
                <Cpu className="h-3 w-3" />
                <span>Thinking...</span>
              </span>
            )}
            {!isOnline && playMode === 'ai' && bottomColor !== playerColor && (
              <button
                type="button"
                onClick={() => {
                  arcadeAudio.playClick();
                  setBotSwitcherOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-500/15 hover:bg-violet-500/25 px-2.5 py-1 text-[11px] font-bold text-violet-100 whitespace-nowrap"
              >
                <ArrowLeftRight className="h-3 w-3 text-cyan-300" />
                <span>SWITCH BOT</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setFlippedOverride((f) => !f)}
              title="Flip Board"
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] hover:border-white/25 px-2.5 py-1 text-[11px] font-semibold text-slate-300"
            >
              <FlipVertical2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Flip</span>
            </button>
            {onOpenCustomize && (
              <button
                type="button"
                onClick={onOpenCustomize}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-400/30 bg-violet-500/15 hover:bg-violet-500/25 px-2.5 py-1 text-[11px] font-semibold text-violet-200"
              >
                <Palette className="h-3.5 w-3.5" />
                <span>Customize</span>
              </button>
            )}
            <div
              className={`font-mono text-sm font-bold tabular-nums flex items-center gap-1.5 rounded-lg px-2.5 py-1 border shrink-0 ${
                gameState.turn === bottomColor && started && !result
                  ? 'border-violet-400/50 bg-violet-500/15 text-white'
                  : 'border-white/10 bg-[#070910] text-slate-300'
              } ${!isUntimed && timers[bottomColor] <= 20 ? 'text-rose-400 border-rose-500/40' : ''}`}
            >
              {isUntimed ? <InfinityIcon className="h-3.5 w-3.5 text-cyan-300" /> : <Clock className="h-3.5 w-3.5 opacity-75" />}
              <span>{formatClock(timers[bottomColor], isUntimed)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Control, Unlimited Takebacks & Notation Panel */}
      <div className="rounded-2xl border border-white/10 bg-[#101320] p-4 space-y-4">
        <div
          className={`flex items-center justify-between gap-2 text-xs rounded-xl transition-all ${
            switchTransitionBanner
              ? 'ring-1 ring-emerald-400/50 bg-emerald-500/10 p-2 -m-2'
              : ''
          }`}
        >
          <div className="flex items-center gap-2.5 text-slate-200 min-w-0 font-semibold">
            {isOnline ? (
              <>
                <Users className="h-4 w-4 text-violet-400 shrink-0" />
                <span className="truncate">
                  {multiplayer?.opponent?.username || 'Opponent'} · Online Match
                </span>
              </>
            ) : playMode === 'local' ? (
              <>
                <Users className="h-4 w-4 text-cyan-400 shrink-0" />
                <span className="truncate">Local Pass &amp; Play · {timePreset.label}</span>
              </>
            ) : (
              <>
                <BotAvatarSvg bot={activeBotProfile} className="w-9 h-9" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-bold text-white">{activeBotProfile.name}</span>
                    <span className="font-mono text-[11px] text-violet-300 tabular-nums">
                      {formatBotRating(activeBotProfile)}
                    </span>
                  </div>
                  <div className="text-[11px] font-normal text-slate-400 truncate">
                    {isFacingInfinit
                      ? `${((infinitConfig?.thinkTimeMs ?? activeBotProfile.moveTimeMs) / 1000).toFixed(1)}s budget · ${timePreset.label}`
                      : `${activeBotProfile.style} · ${timePreset.label}`}
                  </div>
                </div>
              </>
            )}
          </div>
          {!isOnline && playMode === 'ai' && (
            <button
              type="button"
              onClick={() => {
                arcadeAudio.playClick();
                setBotSwitcherOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/45 bg-violet-500/20 hover:bg-violet-500/30 px-2.5 py-1.5 text-[11px] font-extrabold text-white whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-cyan-300" />
              <span>SWITCH BOT</span>
            </button>
          )}
        </div>

        {switchTransitionBanner && !isOnline && playMode === 'ai' && (
          <div className="animate-panel-enter rounded-xl border border-emerald-400/35 bg-emerald-500/12 px-3 py-2 text-[11px] text-emerald-100 flex items-center justify-between gap-2">
            <span className="font-semibold truncate">
              Takeover: <strong>{switchTransitionBanner.botName}</strong> ({switchTransitionBanner.ratingLabel})
            </span>
            <span className="font-mono text-[10px] text-emerald-300 shrink-0">STATE PRESERVED</span>
          </div>
        )}

        <div className="flex items-center justify-between rounded-xl border border-white/10 bg-[#070910] px-3 py-2 text-xs">
          <span className="text-slate-400">Turn</span>
          {aiThinking ? (
            <span className="inline-flex items-center gap-1.5 font-semibold text-cyan-300 animate-pulse">
              <Cpu className="h-3.5 w-3.5" />
              <span>{activeSearchInfo?.botName || activeBotProfile.name} calculating...</span>
            </span>
          ) : (
            <span className="font-semibold text-white">
              {`${gameState.turn === 'w' ? 'White' : 'Black'}${isOnline && gameState.turn === myOnlineColor ? ' (Your Move)' : ''}${inCheck ? ' · CHECK' : ''}`}
            </span>
          )}
        </div>

        {!isOnline && (
          <ChessAiControlPanel
            gameState={gameState}
            plyCount={timeline.length}
            fallbackBot={activeBotProfile}
            aiThinking={aiThinking}
            activeSearchInfo={activeSearchInfo}
            lastAiMove={lastAiMoveTelemetry}
            started={started}
            gameOver={Boolean(result)}
            isTurnAiSelected={isTurnAiSelected}
            onRequestManualAiStep={() => setManualAiStepNonce((n) => n + 1)}
            onTakeManualControl={takeManualControl}
            onPauseAutoPlay={pauseAutoPlaySearch}
            boardId={boardId}
            boardLabel={
              isCustomStart
                ? defaultBoardLabel
                : playMode === 'local'
                  ? 'Pass & Play Board'
                  : `VS ${activeBotProfile.name}`
            }
            defaultExpanded
          />
        )}

        {/* Live INFINIT Thinking Telemetry Strip */}
        {(isFacingInfinit || Boolean(infinitTelemetry)) && aiThinking && (
          <div className="rounded-xl border border-violet-500/45 bg-[#05050A] p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-violet-300">
                <Cpu className="h-3.5 w-3.5" />
                <span>∞ INFINIT SEARCHING</span>
              </span>
              <span className="font-mono text-xs font-extrabold text-white tabular-nums">
                {((infinitTelemetry?.elapsedMs || 0) / 1000).toFixed(1)}s
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
              <span>
                Depth <strong className="text-slate-200">{infinitTelemetry?.depth ?? 0}</strong>
              </span>
              <span>
                Nodes{' '}
                <strong className="text-slate-200">
                  {infinitTelemetry?.nodes ? `${(infinitTelemetry.nodes / 1000).toFixed(1)}k` : '—'}
                </strong>
              </span>
              <span>
                NPS{' '}
                <strong className="text-violet-300">
                  {infinitTelemetry?.nps ? `${Math.round(infinitTelemetry.nps / 1000)}k/s` : '—'}
                </strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => infinitCancelRef.current?.()}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 py-1.5 text-[11px] font-bold text-rose-200"
            >
              <Square className="h-3 w-3 fill-rose-300" />
              <span>Stop Thinking &amp; Play Best Move</span>
            </button>
          </div>
        )}

        {/* Unlimited Takebacks & Rewind Bar (Solo & Local modes) */}
        {!isOnline && (
          <div className="rounded-xl border border-violet-400/25 bg-[#070910] p-2.5 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-violet-300">
                <History className="h-3.5 w-3.5" />
                <span>{takebacksAllowed ? 'Unlimited Takebacks' : 'Takebacks Disabled'}</span>
              </span>
              <span className="font-mono text-slate-400 tabular-nums">
                {timeline.length} plies
              </span>
            </div>
            {takebacksAllowed ? (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={timeline.length === 0}
                    onClick={handleTakeback}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#101320] hover:border-violet-400/45 py-1.5 text-xs font-bold text-white disabled:opacity-35"
                  >
                    <Undo2 className="h-3.5 w-3.5 text-amber-300" />
                    <span>Takeback</span>
                  </button>
                  <button
                    type="button"
                    disabled={redoStack.length === 0}
                    onClick={handleRedo}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#101320] hover:border-violet-400/45 py-1.5 text-xs font-bold text-white disabled:opacity-35"
                  >
                    <Redo2 className="h-3.5 w-3.5 text-cyan-300" />
                    <span>Redo ({redoStack.length})</span>
                  </button>
                </div>
                {isInspectingHistory && (
                  <button
                    type="button"
                    onClick={handleRewindToViewPly}
                    className="w-full rounded-lg bg-amber-400 hover:bg-amber-300 py-1.5 text-xs font-bold text-slate-950"
                  >
                    Rewind &amp; Play from Ply {viewPly}
                  </button>
                )}
              </>
            ) : (
              <p className="text-[11px] text-slate-500">
                Takebacks were disabled in the ∞ INFINIT Challenge Configurator.
              </p>
            )}
          </div>
        )}

        {incomingDrawOffer && !result && (
          <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 space-y-2">
            <p className="text-xs font-semibold text-amber-200">Opponent offered a draw.</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setIncomingDrawOffer(false);
                  multiplayer?.chessRespondDraw(true);
                }}
                className="flex-1 rounded-lg bg-emerald-500 text-slate-950 font-bold py-1.5 text-xs"
              >
                Accept
              </button>
              <button
                type="button"
                onClick={() => {
                  setIncomingDrawOffer(false);
                  multiplayer?.chessRespondDraw(false);
                }}
                className="flex-1 rounded-lg bg-white/10 text-white py-1.5 text-xs"
              >
                Decline
              </button>
            </div>
          </div>
        )}

        {/* Algebraic Move History + History Stepping */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-400">Move History (SAN)</span>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              Ply {effectiveViewPly}/{timeline.length}
            </span>
          </div>
          <div className="h-48 overflow-y-auto rounded-xl border border-white/10 bg-[#070910] p-2.5 font-mono text-xs text-slate-300 space-y-0.5">
            {timeline.length === 0 ? (
              <p className="text-slate-500 py-2">Drag a piece or click to make your move.</p>
            ) : (
              Array.from({ length: Math.ceil(timeline.length / 2) }).map((_, idx) => {
                const wPly = idx * 2 + 1;
                const bPly = idx * 2 + 2;
                const wMove = timeline[idx * 2];
                const bMove = timeline[idx * 2 + 1];
                return (
                  <div key={idx} className="grid grid-cols-[30px_1fr_1fr] gap-1 tabular-nums items-center">
                    <span className="text-slate-500">{idx + 1}.</span>
                    <button
                      type="button"
                      onClick={() => setViewPly(wPly)}
                      className={`text-left rounded px-1.5 py-0.5 transition-colors ${
                        effectiveViewPly === wPly
                          ? 'bg-violet-600/35 text-white font-bold'
                          : 'hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      {wMove.san}
                    </button>
                    {bMove ? (
                      <button
                        type="button"
                        onClick={() => setViewPly(bPly)}
                        className={`text-left rounded px-1.5 py-0.5 transition-colors ${
                          effectiveViewPly === bPly
                            ? 'bg-violet-600/35 text-white font-bold'
                            : 'hover:bg-white/10 text-slate-300'
                        }`}
                      >
                        {bMove.san}
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Ply Stepper Controls */}
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              disabled={timeline.length === 0 || effectiveViewPly <= 0}
              onClick={() => setViewPly(0)}
              aria-label="First position"
              className="flex items-center justify-center rounded-lg border border-white/10 bg-[#070910] py-1.5 text-slate-300 hover:border-white/25 disabled:opacity-35"
            >
              <ChevronFirst className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={timeline.length === 0 || effectiveViewPly <= 0}
              onClick={() => setViewPly(Math.max(0, effectiveViewPly - 1))}
              aria-label="Previous move"
              className="flex items-center justify-center rounded-lg border border-white/10 bg-[#070910] py-1.5 text-slate-300 hover:border-white/25 disabled:opacity-35"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={timeline.length === 0 || effectiveViewPly >= timeline.length}
              onClick={() => {
                const next = effectiveViewPly + 1;
                setViewPly(next >= timeline.length ? null : next);
              }}
              aria-label="Next move"
              className="flex items-center justify-center rounded-lg border border-white/10 bg-[#070910] py-1.5 text-slate-300 hover:border-white/25 disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={timeline.length === 0 || effectiveViewPly >= timeline.length}
              onClick={() => setViewPly(null)}
              aria-label="Live position"
              className="flex items-center justify-center rounded-lg border border-white/10 bg-[#070910] py-1.5 text-slate-300 hover:border-white/25 disabled:opacity-35"
            >
              <ChevronLast className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Game Actions */}
        <div className="flex gap-2">
          {isOnline ? (
            <button
              type="button"
              disabled={!started || Boolean(result) || sentDrawOffer}
              onClick={() => {
                setSentDrawOffer(true);
                multiplayer?.chessOfferDraw();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 py-2 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-45"
            >
              <Handshake className="h-3.5 w-3.5" />
              <span>{sentDrawOffer ? 'Draw Sent' : 'Offer Draw'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => startNewGame(playerColor, chosenBot, playMode, timePreset)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 py-2 text-xs font-semibold text-white hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Restart</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  soloClockRef.current.active = false;
                  setStarted(false);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10"
                title="Change mode, bot, or clock"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Setup</span>
              </button>
            </>
          )}
          <button
            type="button"
            disabled={!started || Boolean(result)}
            onClick={() => {
              if (!started || result) return;
              if (isOnline) {
                multiplayer?.chessResign();
                return;
              }
              const losingColor = gameState.turn;
              setResult(
                `${losingColor === 'w' ? 'White' : 'Black'} Resigned — ${losingColor === 'w' ? 'Black' : 'White'} Wins`
              );
              setResultCode(losingColor === 'w' ? '0-1' : '1-0');
              if (prefs.soundEffects) arcadeAudio.playGameOver();
            }}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
          >
            <Flag className="h-3.5 w-3.5" />
            <span>Resign</span>
          </button>
        </div>

        {/* FEN / PGN Utilities */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={handleCopyFen}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] hover:border-white/25 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300"
          >
            <Copy className="h-3 w-3" />
            <span>FEN</span>
          </button>
          <button
            type="button"
            onClick={handleCopyPgn}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] hover:border-white/25 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300"
          >
            <Copy className="h-3 w-3" />
            <span>PGN</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPgn}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#070910] hover:border-white/25 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300"
          >
            <Download className="h-3 w-3" />
            <span>Export</span>
          </button>
          {onOpenInfinitAnalysis && timeline.length > 0 && !effectiveExperimental && (
            <button
              type="button"
              onClick={() => onOpenInfinitAnalysis(currentPgn, `${whiteName} vs ${blackName}`)}
              className="inline-flex items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-500/15 hover:bg-violet-500/25 px-2.5 py-1.5 text-[11px] font-semibold text-violet-200"
            >
              <InfinityIcon className="h-3 w-3" />
              <span>INFINIT</span>
            </button>
          )}
          {onAnalyzePgn && timeline.length > 0 && !effectiveExperimental && (
            <button
              type="button"
              onClick={() => onAnalyzePgn(currentPgn, `${whiteName} vs ${blackName}`)}
              className="ml-auto inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200"
            >
              <Microscope className="h-3 w-3" />
              <span>Analyze</span>
            </button>
          )}
        </div>
      </div>
    </div>
    {botSwitcherModal}
    </>
  );
}
