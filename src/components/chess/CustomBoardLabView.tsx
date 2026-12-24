import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Copy,
  Eraser,
  FlipVertical2,
  FlaskConical,
  FolderOpen,
  Play,
  RotateCcw,
  Save,
  Shuffle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  applyMove,
  cloneChessState,
  createInitialChessState,
  evaluateTerminalState,
  fenToState,
  generateLegalMoves,
  getPositionKey,
  parseUciMove,
  stateToFen,
  toAlgebraic,
  type ChessState,
  type Color,
  type Move,
  type Piece,
  type PieceType,
} from '../../../shared/chessRules';
import {
  CUSTOM_BOARD_PRESETS,
  applyExperimentalMove,
  classifyCustomPosition,
  countPieces,
  createEmptyChessState,
  evaluateExperimentalTerminal,
  generateExperimentalMoves,
  mirrorBoardVertical,
  pickExperimentalAiMove,
  swapBoardColors,
  toExperimentalAlgebraic,
} from '../../../shared/experimentalChess';
import { CHESS_BOTS, INFINIT_ENTITY, getBotById } from '../../data/chessBots';
import { arcadeAudio } from '../../engine/arcadeAudio';
import { pickFallbackAiMove } from '../../engine/chessEngine';
import { stockfishService } from '../../engine/stockfishService';
import { apiRequest } from '../../services/api';
import {
  canSideExecuteAutonomous,
  disconnectBoardController,
  doesControlledSideMatchTurn,
  formatControlledSideLabel,
  registerBoardCleanup,
  setAutonomousActivityStatus,
  setAutonomousSpeedMs,
  useAutonomousBoardControl,
} from '../../services/autonomousBoardController';
import { useChessPreferences } from '../../services/chessPreferences';
import {
  NO_TIME_CONTROL,
  TIMED_CHESS_CONTROLS,
  type ChessBotProfile,
  type CustomPositionRecord,
} from '../../types/chess';
import { AutonomousControlBar } from '../AutonomousControlBar';
import { useToast } from '../ToastContext';
import { resolveBoardFrameStyle, resolveBoardTheme } from './BoardThemes';
import { ChessPieceSvg } from './ChessPieceSvg';

const LAB_BOARD_ID = 'nexus-custom-lab';

const GUEST_STORAGE_KEY = 'nexus_guest_custom_positions';
const FILES = 'abcdefgh';
const PIECE_TYPES: PieceType[] = ['k', 'q', 'r', 'b', 'n', 'p'];

type BrushTool = { kind: 'piece'; piece: Piece } | { kind: 'erase' } | { kind: 'move' };

interface DragPayload {
  piece: Piece | null;
  fromSq: [number, number] | null;
  erase?: boolean;
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  active: boolean;
}

interface Props {
  isAuthed: boolean;
  initialFen?: string | null;
  onLaunchCustomMatch: (options: {
    fen: string;
    isExperimental: boolean;
    label: string;
    bot: ChessBotProfile | null;
    playerColor: Color;
    timeControlId: string;
    localMode: boolean;
  }) => void;
}

function readGuestPositions(): CustomPositionRecord[] {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomPositionRecord[]) : [];
  } catch {
    return [];
  }
}

export function CustomBoardLabView({ isAuthed, initialFen, onLaunchCustomMatch }: Props) {
  const { pushToast } = useToast();
  const prefs = useChessPreferences();
  const autoCtrl = useAutonomousBoardControl();
  const theme = resolveBoardTheme(prefs);
  const frame = resolveBoardFrameStyle(prefs);

  const [boardState, setBoardState] = useState<ChessState>(() => {
    if (initialFen) {
      const parsed = fenToState(initialFen);
      if (parsed) return parsed;
    }
    return createInitialChessState();
  });
  const [setupLabel, setSetupLabel] = useState('Custom Formation');
  const [orientation, setOrientation] = useState<Color>('w');
  const [activeBrush, setActiveBrush] = useState<BrushTool>({ kind: 'move' });
  const [fenInput, setFenInput] = useState('');

  // Match launch configuration
  const [matchMode, setMatchMode] = useState<'bot' | 'local'>('bot');
  const [selectedBotId, setSelectedBotId] = useState<string>('bot_tactician_1150');
  const [playerSide, setPlayerSide] = useState<'w' | 'b' | 'random'>('w');
  const [timeControlId, setTimeControlId] = useState<string>('5+0');

  // Autonomous Sandbox Play state
  const [labSpeedMs, setLabSpeedMs] = useState<number>(500);
  const labSpeedMsRef = useRef<number>(labSpeedMs);
  labSpeedMsRef.current = labSpeedMs;
  const [selectedSq, setSelectedSq] = useState<[number, number] | null>(null);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [labMoveHistory, setLabMoveHistory] = useState<string[]>([]);
  const [labResult, setLabResult] = useState<string | null>(null);
  const [labThinking, setLabThinking] = useState<boolean>(false);
  const labPosCountsRef = useRef<Record<string, number>>({});
  const initialLabKingsRef = useRef<{ w: boolean; b: boolean } | null>(null);
  const autoSeqRef = useRef<number>(0);
  const activeWaitRef = useRef<{
    startedAtMs: number;
    selectionBeatMs: number;
    timerId: number | null;
    resolved: boolean;
    resolve: () => void;
  } | null>(null);

  // Saved setups
  const [savedPositions, setSavedPositions] = useState<CustomPositionRecord[]>([]);
  const [savingSetup, setSavingSetup] = useState(false);

  // Pointer drag state for board & palette pieces
  const [drag, setDrag] = useState<DragPayload | null>(null);
  const dragRef = useRef<DragPayload | null>(null);
  dragRef.current = drag;
  const gridRef = useRef<HTMLDivElement | null>(null);
  const suppressClickRef = useRef(false);

  const analysis = useMemo(() => classifyCustomPosition(boardState), [boardState]);
  const currentFen = useMemo(() => stateToFen(boardState), [boardState]);
  const selectedBotProfile = useMemo(
    () => getBotById(selectedBotId) || CHESS_BOTS.find((b) => b.id === 'bot_tactician_1150') || CHESS_BOTS[0],
    [selectedBotId]
  );
  const selectedBotRef = useRef(selectedBotProfile);
  selectedBotRef.current = selectedBotProfile;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const isSystemControllingLab =
    autoCtrl.permission === 'granted' &&
    autoCtrl.activeBoardId === LAB_BOARD_ID &&
    autoCtrl.controlState === 'SYSTEM_CONTROL';

  const isLabControllerConnected =
    autoCtrl.permission === 'granted' &&
    autoCtrl.activeBoardId === LAB_BOARD_ID &&
    (autoCtrl.controlState === 'SYSTEM_CONTROL' || autoCtrl.controlState === 'PAUSED');

  const isLabTurnAuthorized =
    isSystemControllingLab &&
    doesControlledSideMatchTurn(autoCtrl.controlledSide, boardState.turn);

  const isLabAwaitingManualMove =
    isSystemControllingLab &&
    !labResult &&
    autoCtrl.controlledSide !== null &&
    !doesControlledSideMatchTurn(autoCtrl.controlledSide, boardState.turn);

  const labManualLegalMoves = useMemo(() => {
    if (!isLabAwaitingManualMove) return [];
    return analysis.mode === 'experimental'
      ? generateExperimentalMoves(boardState)
      : generateLegalMoves(boardState);
  }, [isLabAwaitingManualMove, analysis.mode, boardState]);

  const labSelectedTargets = useMemo(() => {
    if (!selectedSq || !isLabAwaitingManualMove) return [];
    return labManualLegalMoves.filter((m) => m.fr === selectedSq[0] && m.fc === selectedSq[1]);
  }, [selectedSq, isLabAwaitingManualMove, labManualLegalMoves]);

  function resetLabPlayProgress(baseState?: ChessState) {
    autoSeqRef.current += 1;
    if (activeWaitRef.current?.timerId != null) {
      window.clearTimeout(activeWaitRef.current.timerId);
      activeWaitRef.current = null;
    }
    setSelectedSq(null);
    setLastMove(null);
    setLabMoveHistory([]);
    setLabResult(null);
    setLabThinking(false);
    initialLabKingsRef.current = null;
    labPosCountsRef.current = baseState ? { [getPositionKey(baseState)]: 1 } : {};
  }

  function handleSelectLabSpeed(nextMs: number) {
    setLabSpeedMs(nextMs);
    labSpeedMsRef.current = nextMs;
    setAutonomousSpeedMs(nextMs);

    const pending = activeWaitRef.current;
    if (pending && !pending.resolved) {
      const nextPreDelay = Math.max(0, nextMs - pending.selectionBeatMs);
      const elapsed = Math.max(0, Date.now() - pending.startedAtMs);
      const remaining = Math.max(0, nextPreDelay - elapsed);
      if (pending.timerId !== null) {
        window.clearTimeout(pending.timerId);
      }
      pending.timerId = window.setTimeout(() => {
        if (!pending.resolved) {
          pending.resolved = true;
          pending.timerId = null;
          if (activeWaitRef.current === pending) {
            activeWaitRef.current = null;
          }
          pending.resolve();
        }
      }, remaining);
    }
  }

  useEffect(() => {
    setFenInput(currentFen);
  }, [currentFen]);

  useEffect(() => {
    if (initialFen) {
      const parsed = fenToState(initialFen);
      if (parsed) {
        setBoardState(parsed);
        resetLabPlayProgress(parsed);
      }
    }
  }, [initialFen]);

  useEffect(() => {
    const unregister = registerBoardCleanup(LAB_BOARD_ID, () => {
      autoSeqRef.current += 1;
      if (activeWaitRef.current?.timerId != null) {
        window.clearTimeout(activeWaitRef.current.timerId);
        activeWaitRef.current = null;
      }
      stockfishService.stopActiveSearch();
      setSelectedSq(null);
      setLabThinking(false);
    });
    return () => {
      unregister();
      disconnectBoardController(LAB_BOARD_ID, 'Left Custom Board Lab');
    };
  }, []);

  useEffect(() => {
    if (!isLabControllerConnected) {
      setLabThinking(false);
      setSelectedSq(null);
      if (autoCtrl.activeBoardId !== LAB_BOARD_ID) {
        initialLabKingsRef.current = null;
      }
    } else if (initialLabKingsRef.current === null) {
      const c = countPieces(boardState.board);
      initialLabKingsRef.current = { w: c.whiteKings > 0, b: c.blackKings > 0 };
      if (Object.keys(labPosCountsRef.current).length === 0) {
        labPosCountsRef.current = { [getPositionKey(boardState)]: 1 };
      }
    }
  }, [isLabControllerConnected, autoCtrl.activeBoardId, boardState]);

  useEffect(() => {
    if (!isSystemControllingLab || labResult) {
      setLabThinking(false);
      return;
    }

    if (!isLabTurnAuthorized) {
      setLabThinking(false);
      setAutonomousActivityStatus(
        LAB_BOARD_ID,
        `Waiting for manual ${boardState.turn === 'w' ? 'White' : 'Black'} move (${formatControlledSideLabel(autoCtrl.controlledSide)})`
      );
      return;
    }

    let cancelled = false;
    const seq = ++autoSeqRef.current;
    const ctrlGen = autoCtrl.generation;
    const turnAtStart = boardState.turn;
    let selectionBeatTimer: number | null = null;

    const stillAllowed = () =>
      !cancelled &&
      seq === autoSeqRef.current &&
      canSideExecuteAutonomous(LAB_BOARD_ID, turnAtStart, ctrlGen);

    const runSandboxTurn = async () => {
      const snapshot = boardState;
      const posAnalysis = classifyCustomPosition(snapshot);
      if (!posAnalysis.canPlay) {
        setLabResult(posAnalysis.reason);
        disconnectBoardController(LAB_BOARD_ID, posAnalysis.reason);
        return;
      }

      const hadKings =
        initialLabKingsRef.current ||
        (() => {
          const c = countPieces(snapshot.board);
          const derived = { w: c.whiteKings > 0, b: c.blackKings > 0 };
          initialLabKingsRef.current = derived;
          return derived;
        })();

      if (Object.keys(labPosCountsRef.current).length === 0) {
        labPosCountsRef.current = { [getPositionKey(snapshot)]: 1 };
      }

      const expMode = posAnalysis.mode === 'experimental';
      const termBefore = expMode
        ? evaluateExperimentalTerminal(snapshot, labPosCountsRef.current, hadKings)
        : evaluateTerminalState(snapshot, labPosCountsRef.current);

      if (termBefore.over) {
        const reason = termBefore.label || 'Position complete';
        setLabResult(reason);
        disconnectBoardController(LAB_BOARD_ID, reason);
        return;
      }

      const legalPool = expMode
        ? generateExperimentalMoves(snapshot)
        : generateLegalMoves(snapshot);
      if (legalPool.length === 0) {
        setLabResult('No legal moves');
        disconnectBoardController(LAB_BOARD_ID, 'No legal moves');
        return;
      }

      const activeBot = selectedBotRef.current;
      const initialSpeed = labSpeedMsRef.current;
      const selectionBeatMs = Math.min(115, Math.floor(initialSpeed * 0.3));
      const preDelayMs = Math.max(0, initialSpeed - selectionBeatMs);

      setLabThinking(true);
      setAutonomousActivityStatus(
        LAB_BOARD_ID,
        expMode
          ? `Analyzing experimental rules (${activeBot.name})...`
          : `Calculating standard chess move (${activeBot.name})...`
      );

      const delayPromise = new Promise<void>((resolve) => {
        const handle = {
          startedAtMs: Date.now(),
          selectionBeatMs,
          timerId: null as number | null,
          resolved: false,
          resolve,
        };
        handle.timerId = window.setTimeout(() => {
          if (!handle.resolved) {
            handle.resolved = true;
            handle.timerId = null;
            if (activeWaitRef.current === handle) {
              activeWaitRef.current = null;
            }
            resolve();
          }
        }, preDelayMs);
        activeWaitRef.current = handle;
      });

      const calcPromise = (async (): Promise<Move | null> => {
        if (expMode) {
          const picked = pickExperimentalAiMove(
            snapshot,
            activeBot.rating || 2200,
            hadKings
          );
          return picked.move || legalPool[0] || null;
        }

        const fen = stateToFen(snapshot);
        const picked = await stockfishService.getBotMove(fen, activeBot, [], {
          isCustomStart: true,
          targetResponseMs: Math.max(120, Math.min(1400, initialSpeed)),
          maxResponseMs: Math.max(450, initialSpeed + 450),
        });
        if (!stillAllowed()) return null;
        if (picked.uci && !picked.aborted) {
          const parsed = parseUciMove(snapshot, picked.uci);
          if (parsed) return parsed;
        }
        const fb = pickFallbackAiMove(snapshot, activeBot.rating || 1800);
        return fb.move || legalPool[0] || null;
      })();

      const [pickedMove] = await Promise.all([calcPromise, delayPromise]);
      if (!stillAllowed()) return;

      const candidate = pickedMove || legalPool[0];
      const exactLegal =
        legalPool.find(
          (cand) =>
            cand.fr === candidate.fr &&
            cand.fc === candidate.fc &&
            cand.tr === candidate.tr &&
            cand.tc === candidate.tc &&
            cand.promo === candidate.promo
        ) || legalPool[0];

      if (!exactLegal) return;

      if (selectionBeatMs > 0) {
        const fromSq = `${FILES[exactLegal.fc]}${8 - exactLegal.fr}`;
        const toSq = `${FILES[exactLegal.tc]}${8 - exactLegal.tr}`;
        setSelectedSq([exactLegal.fr, exactLegal.fc]);
        setAutonomousActivityStatus(LAB_BOARD_ID, `Moving ${fromSq} → ${toSq}`);
        await new Promise<void>((resolve) => {
          selectionBeatTimer = window.setTimeout(resolve, selectionBeatMs);
        });
        if (!stillAllowed()) return;
      }

      const nextState = expMode
        ? applyExperimentalMove(snapshot, exactLegal)
        : applyMove(snapshot, exactLegal);
      const san = expMode
        ? toExperimentalAlgebraic(snapshot, exactLegal)
        : toAlgebraic(snapshot, exactLegal, nextState);
      const captured = Boolean(snapshot.board[exactLegal.tr][exactLegal.tc] || exactLegal.enPassant);

      if (prefsRef.current.soundEffects) {
        if (exactLegal.castle) arcadeAudio.playChessCastle();
        else if (captured) arcadeAudio.playChessCapture();
        else arcadeAudio.playChessMove();
      }

      const nextKey = getPositionKey(nextState);
      labPosCountsRef.current[nextKey] = (labPosCountsRef.current[nextKey] || 0) + 1;

      setBoardState(nextState);
      setLastMove(exactLegal);
      setSelectedSq(null);
      setLabMoveHistory((prev) => [...prev, san]);
      setLabThinking(false);
      setAutonomousActivityStatus(LAB_BOARD_ID, `Played ${san}`);

      const termAfter = expMode
        ? evaluateExperimentalTerminal(nextState, labPosCountsRef.current, hadKings)
        : evaluateTerminalState(nextState, labPosCountsRef.current);
      if (termAfter.over) {
        const reason = termAfter.label || 'Position complete';
        setLabResult(reason);
        disconnectBoardController(LAB_BOARD_ID, reason);
      }
    };

    const kickOffTimer = window.setTimeout(() => {
      void runSandboxTurn();
    }, 0);

    return () => {
      cancelled = true;
      autoSeqRef.current += 1;
      window.clearTimeout(kickOffTimer);
      if (activeWaitRef.current?.timerId != null) {
        window.clearTimeout(activeWaitRef.current.timerId);
        activeWaitRef.current = null;
      }
      if (selectionBeatTimer !== null) window.clearTimeout(selectionBeatTimer);
      stockfishService.stopActiveSearch();
    };
  }, [isSystemControllingLab, isLabTurnAuthorized, autoCtrl.generation, autoCtrl.controlledSide, boardState, labResult]);

  useEffect(() => {
    if (!isAuthed) {
      setSavedPositions(readGuestPositions());
      return;
    }
    apiRequest<{ positions: CustomPositionRecord[] }>('/api/chess/custom-positions')
      .then((res) => setSavedPositions(res.positions || []))
      .catch(() => setSavedPositions(readGuestPositions()));
  }, [isAuthed]);

  const rows = orientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const cols = orientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

  function updateSquare(r: number, c: number, piece: Piece | null) {
    if (isSystemControllingLab) return;
    setBoardState((prev) => {
      const next = cloneChessState(prev);
      next.board[r][c] = piece ? { ...piece } : null;
      resetLabPlayProgress(next);
      return next;
    });
  }

  function applyDropAtPoint(clientX: number, clientY: number, d: DragPayload) {
    if (isSystemControllingLab) return;
    const grid = gridRef.current;
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    const inside =
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;

    if (!inside) {
      // Dragged off board -> remove piece if it came from a board square
      if (d.fromSq) {
        updateSquare(d.fromSq[0], d.fromSq[1], null);
        if (prefs.soundEffects) arcadeAudio.playClick();
      }
      return;
    }

    const sqSize = rect.width / 8;
    const visC = Math.min(7, Math.max(0, Math.floor((clientX - rect.left) / sqSize)));
    const visR = Math.min(7, Math.max(0, Math.floor((clientY - rect.top) / sqSize)));
    const tr = orientation === 'w' ? visR : 7 - visR;
    const tc = orientation === 'w' ? visC : 7 - visC;

    if (d.fromSq && d.fromSq[0] === tr && d.fromSq[1] === tc) return;

    setBoardState((prev) => {
      const next = cloneChessState(prev);
      if (d.fromSq) {
        next.board[d.fromSq[0]][d.fromSq[1]] = null;
      }
      if (d.erase) {
        next.board[tr][tc] = null;
      } else if (d.piece) {
        next.board[tr][tc] = { ...d.piece };
      }
      resetLabPlayProgress(next);
      return next;
    });
    if (prefs.soundEffects) arcadeAudio.playChessMove();
  }

  useEffect(() => {
    if (!drag) return;
    const onMove = (ev: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const dist = Math.hypot(ev.clientX - cur.startX, ev.clientY - cur.startY);
      setDrag({
        ...cur,
        curX: ev.clientX,
        curY: ev.clientY,
        active: cur.active || dist > 5,
      });
    };
    const onUp = (ev: PointerEvent) => {
      const cur = dragRef.current;
      if (cur && cur.active) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 60);
        applyDropAtPoint(ev.clientX, ev.clientY, cur);
      }
      setDrag(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [Boolean(drag), orientation, isSystemControllingLab]);

  function executeLabManualMove(mv: Move) {
    const expMode = analysis.mode === 'experimental';
    const hadKings =
      initialLabKingsRef.current ||
      (() => {
        const c = countPieces(boardState.board);
        const derived = { w: c.whiteKings > 0, b: c.blackKings > 0 };
        initialLabKingsRef.current = derived;
        return derived;
      })();
    const nextState = expMode
      ? applyExperimentalMove(boardState, mv)
      : applyMove(boardState, mv);
    const san = expMode
      ? toExperimentalAlgebraic(boardState, mv)
      : toAlgebraic(boardState, mv, nextState);
    const captured = Boolean(boardState.board[mv.tr][mv.tc] || mv.enPassant);
    if (prefs.soundEffects) {
      if (mv.castle) arcadeAudio.playChessCastle();
      else if (captured) arcadeAudio.playChessCapture();
      else arcadeAudio.playChessMove();
    }
    const nextKey = getPositionKey(nextState);
    labPosCountsRef.current[nextKey] = (labPosCountsRef.current[nextKey] || 0) + 1;
    setBoardState(nextState);
    setLastMove(mv);
    setSelectedSq(null);
    setLabMoveHistory((prev) => [...prev, san]);
    setAutonomousActivityStatus(LAB_BOARD_ID, `User played ${san}`);

    const termAfter = expMode
      ? evaluateExperimentalTerminal(nextState, labPosCountsRef.current, hadKings)
      : evaluateTerminalState(nextState, labPosCountsRef.current);
    if (termAfter.over) {
      const reason = termAfter.label || 'Position complete';
      setLabResult(reason);
      disconnectBoardController(LAB_BOARD_ID, reason);
    }
  }

  function handleSquareClick(r: number, c: number) {
    if (isLabAwaitingManualMove) {
      const matching = labSelectedTargets.filter((m) => m.tr === r && m.tc === c);
      if (matching.length > 0) {
        executeLabManualMove(matching[0]);
        return;
      }
      const existing = boardState.board[r][c];
      if (existing && existing.color === boardState.turn) {
        if (prefs.soundEffects) arcadeAudio.playClick();
        setSelectedSq([r, c]);
      } else {
        setSelectedSq(null);
      }
      return;
    }

    if (isSystemControllingLab) return;
    if (suppressClickRef.current) return;
    if (activeBrush.kind === 'erase') {
      updateSquare(r, c, null);
      return;
    }
    if (activeBrush.kind === 'piece') {
      const existing = boardState.board[r][c];
      if (
        existing &&
        existing.color === activeBrush.piece.color &&
        existing.type === activeBrush.piece.type
      ) {
        updateSquare(r, c, null);
      } else {
        updateSquare(r, c, activeBrush.piece);
      }
      if (prefs.soundEffects) arcadeAudio.playClick();
    }
  }

  function loadPreset(presetId: string) {
    const preset = CUSTOM_BOARD_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    disconnectBoardController(LAB_BOARD_ID, `Loaded preset: ${preset.name}`);
    const next = preset.build();
    setBoardState(next);
    setSetupLabel(preset.name);
    resetLabPlayProgress(next);
    if (prefs.soundEffects) arcadeAudio.playClick();
    pushToast(`Loaded preset: ${preset.name}`, 'info');
  }

  async function handleSaveSetup() {
    const rawTitle = setupLabel.trim() || 'Custom Setup';
    const name = rawTitle.length < 2 ? `${rawTitle} Setup` : rawTitle;
    setSavingSetup(true);
    try {
      if (isAuthed) {
        const res = await apiRequest<{ position: CustomPositionRecord }>('/api/chess/custom-positions', {
          method: 'POST',
          body: JSON.stringify({
            name,
            fen: currentFen,
            mode: analysis.mode,
          }),
        });
        if (res.position) {
          setSavedPositions((prev) => [res.position, ...prev]);
        }
        pushToast('Custom board saved to your NEXORA profile.', 'success');
      } else {
        const now = new Date().toISOString();
        const localRec: CustomPositionRecord = {
          id: `guest_pos_${Date.now()}`,
          name,
          fen: currentFen,
          mode: analysis.mode,
          created_at: now,
          updated_at: now,
        };
        const next = [localRec, ...savedPositions].slice(0, 20);
        setSavedPositions(next);
        localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(next));
        pushToast('Custom board saved locally in browser.', 'success');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to save setup.', 'error');
    } finally {
      setSavingSetup(false);
    }
  }

  async function handleDeleteSaved(id: string) {
    try {
      if (isAuthed && !id.startsWith('guest_pos_')) {
        await apiRequest(`/api/chess/custom-positions/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
      }
      const next = savedPositions.filter((p) => p.id !== id);
      setSavedPositions(next);
      if (!isAuthed) {
        localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(next));
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to delete setup.', 'error');
    }
  }

  function handleLaunch() {
    if (!analysis.canPlay) {
      pushToast(analysis.reason, 'error');
      return;
    }
    disconnectBoardController(LAB_BOARD_ID, 'Launched custom match');
    const chosenColor: Color =
      playerSide === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : playerSide;
    const bot =
      matchMode === 'local'
        ? null
        : getBotById(selectedBotId) || CHESS_BOTS[0];

    onLaunchCustomMatch({
      fen: currentFen,
      isExperimental: analysis.mode === 'experimental',
      label: setupLabel.trim() || 'Custom Board Match',
      bot,
      playerColor: chosenColor,
      timeControlId,
      localMode: matchMode === 'local',
    });
  }

  return (
    <div className="animate-panel-enter max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-cyan-400/25 bg-[#101320] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-300">
            <FlaskConical className="h-4 w-4" />
            <span>Custom Board Lab</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
            Visual Chessboard Sandbox &amp; Experimental Rules
          </h1>
          <p className="text-xs text-slate-400 max-w-2xl">
            Drag pieces onto any square, place multiple Queens or Kings, swap armies, or load 10 classic &amp; chaotic presets before launching a bot or pass-and-play battle.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <FlipVertical2 className="h-3.5 w-3.5 text-cyan-300" />
            <span>Flip View</span>
          </button>
          <button
            type="button"
            onClick={() => {
              disconnectBoardController(LAB_BOARD_ID, 'Swapped board colors');
              setBoardState((st) => {
                const next = swapBoardColors(st);
                resetLabPlayProgress(next);
                return next;
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-violet-300" />
            <span>Swap Colors</span>
          </button>
          <button
            type="button"
            onClick={() => {
              disconnectBoardController(LAB_BOARD_ID, 'Mirrored board');
              setBoardState((st) => {
                const next = mirrorBoardVertical(st);
                resetLabPlayProgress(next);
                return next;
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Shuffle className="h-3.5 w-3.5 text-emerald-300" />
            <span>Mirror</span>
          </button>
          <button
            type="button"
            onClick={() => {
              disconnectBoardController(LAB_BOARD_ID, 'Reset board');
              const next = createInitialChessState();
              setBoardState(next);
              resetLabPlayProgress(next);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Standard Reset</span>
          </button>
          <button
            type="button"
            onClick={() => {
              disconnectBoardController(LAB_BOARD_ID, 'Cleared board');
              const next = createEmptyChessState();
              setBoardState(next);
              resetLabPlayProgress(next);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-200"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Board</span>
          </button>
        </div>
      </div>

      {/* Main Editor + Controls Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)] gap-6 items-start">
        {/* Left: Interactive 8x8 Drag & Drop Editor + Piece Palettes */}
        <div className="space-y-4">
          {/* Black Piece Tray */}
          <div className="rounded-xl border border-white/10 bg-[#101320] p-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
              Black Pieces
            </span>
            <div className="flex items-center gap-1">
              {PIECE_TYPES.map((t) => {
                const piece: Piece = { color: 'b', type: t };
                const isSelected =
                  activeBrush.kind === 'piece' &&
                  activeBrush.piece.color === 'b' &&
                  activeBrush.piece.type === t;
                return (
                  <button
                    key={`b-${t}`}
                    type="button"
                    onClick={() => setActiveBrush({ kind: 'piece', piece })}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || isSystemControllingLab) return;
                        setDrag({
                          piece,
                          fromSq: null,
                          startX: e.clientX,
                          startY: e.clientY,
                          curX: e.clientX,
                          curY: e.clientY,
                          active: false,
                        });
                      }}
                      title={`Place or drag Black ${t.toUpperCase()}`}
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center touch-none cursor-grab active:cursor-grabbing ${
                        isSelected
                          ? 'border-violet-400 bg-violet-500/25'
                          : 'border-white/10 bg-[#070910] hover:border-white/25'
                      }`}
                    >
                      <ChessPieceSvg color="b" type={t} pieceSet={prefs.pieceSet} className="w-7 h-7" />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 8x8 Editor Grid */}
            <div
              style={frame.style}
              className="w-full max-w-[540px] mx-auto rounded-2xl border p-2.5 shadow-2xl select-none"
            >
              <div
                ref={gridRef}
                data-nexus-board="true"
                data-fen={currentFen}
                data-orientation={orientation}
                data-board-context="custom_lab"
                data-board-label={setupLabel.trim() || 'Custom Board Lab'}
                className="relative grid grid-cols-8 aspect-square w-full overflow-hidden rounded-xl border border-black/35 touch-none"
              >
                {rows.map((r) =>
                  cols.map((c) => {
                    const piece = boardState.board[r][c];
                    const isLight = (r + c) % 2 === 0;
                    const sqColor = isLight ? theme.light : theme.dark;
                    const sqPattern = isLight ? theme.lightPattern : theme.darkPattern;
                    const isBeingDragged =
                      drag?.active && drag.fromSq?.[0] === r && drag.fromSq?.[1] === c;
                    const isSelectedSq = selectedSq?.[0] === r && selectedSq?.[1] === c;
                    const isLegalTargetSq = labSelectedTargets.some((m) => m.tr === r && m.tc === c);
                    const isLastMoveSq =
                      lastMove !== null &&
                      ((lastMove.fr === r && lastMove.fc === c) ||
                        (lastMove.tr === r && lastMove.tc === c));

                    const showRank = c === (orientation === 'w' ? 0 : 7);
                    const showFile = r === (orientation === 'w' ? 7 : 0);

                    return (
                      <div
                        key={`${r}-${c}`}
                        onClick={() => handleSquareClick(r, c)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          if (!isSystemControllingLab) updateSquare(r, c, null);
                        }}
                        onPointerDown={(e) => {
                          if (e.button !== 0 || !piece || isSystemControllingLab) return;
                          setDrag({
                            piece,
                            fromSq: [r, c],
                            startX: e.clientX,
                            startY: e.clientY,
                            curX: e.clientX,
                            curY: e.clientY,
                            active: false,
                          });
                        }}
                        style={{
                          backgroundColor: sqColor,
                          backgroundImage: sqPattern,
                        }}
                        className="relative flex items-center justify-center cursor-pointer"
                      >
                        {(isSelectedSq || isLastMoveSq) && (
                          <div
                            className={`pointer-events-none absolute inset-0 ${
                              isSelectedSq ? 'bg-cyan-400/35 ring-2 ring-inset ring-cyan-300/75' : 'bg-amber-400/25'
                            }`}
                          />
                        )}
                        {isLegalTargetSq && (
                          <div
                            className={`pointer-events-none absolute z-10 ${
                              piece
                                ? 'inset-1 rounded-full ring-2 ring-emerald-400/75'
                                : 'h-3 w-3 rounded-full bg-emerald-400/70'
                            }`}
                          />
                        )}
                      {showRank && (
                        <span
                          style={{ color: isLight ? theme.dark : theme.light }}
                          className="pointer-events-none absolute top-0.5 left-1 font-mono text-[10px] font-bold opacity-80"
                        >
                          {8 - r}
                        </span>
                      )}
                      {showFile && (
                        <span
                          style={{ color: isLight ? theme.dark : theme.light }}
                          className="pointer-events-none absolute bottom-0.5 right-1 font-mono text-[10px] font-bold opacity-80"
                        >
                          {FILES[c]}
                        </span>
                      )}
                      {piece && !isBeingDragged && (
                        <div className="w-[82%] h-[82%] pointer-events-none">
                          <ChessPieceSvg
                            color={piece.color}
                            type={piece.type}
                            pieceSet={prefs.pieceSet}
                            className="w-full h-full"
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* White Piece Tray + Tools */}
          <div className="rounded-xl border border-white/10 bg-[#101320] p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {PIECE_TYPES.map((t) => {
                const piece: Piece = { color: 'w', type: t };
                const isSelected =
                  activeBrush.kind === 'piece' &&
                  activeBrush.piece.color === 'w' &&
                  activeBrush.piece.type === t;
                return (
                  <button
                    key={`w-${t}`}
                    type="button"
                    onClick={() => setActiveBrush({ kind: 'piece', piece })}
                    onPointerDown={(e) => {
                      if (e.button !== 0 || isSystemControllingLab) return;
                      setDrag({
                        piece,
                        fromSq: null,
                        startX: e.clientX,
                        startY: e.clientY,
                        curX: e.clientX,
                        curY: e.clientY,
                        active: false,
                      });
                    }}
                    title={`Place or drag White ${t.toUpperCase()}`}
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center touch-none cursor-grab active:cursor-grabbing ${
                      isSelected
                        ? 'border-violet-400 bg-violet-500/25'
                        : 'border-white/10 bg-[#070910] hover:border-white/25'
                    }`}
                  >
                    <ChessPieceSvg color="w" type={t} pieceSet={prefs.pieceSet} className="w-7 h-7" />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveBrush({ kind: 'move' })}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                  activeBrush.kind === 'move'
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                    : 'border-white/10 bg-[#070910] text-slate-300'
                }`}
              >
                Drag Mode
              </button>
              <button
                type="button"
                onClick={() => setActiveBrush({ kind: 'erase' })}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                  activeBrush.kind === 'erase'
                    ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                    : 'border-white/10 bg-[#070910] text-slate-300'
                }`}
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>Erase</span>
              </button>
            </div>
          </div>

          <AutonomousControlBar
            boardId={LAB_BOARD_ID}
            boardLabel={setupLabel.trim() || 'Custom Board Lab'}
            speedLabel={`${(labSpeedMs / 1000).toFixed(labSpeedMs % 1000 === 0 ? 0 : 2)}s`}
            speedOptions={[250, 500, 1000, 2000].map((ms) => ({
              label: `${ms / 1000}s`,
              ms,
              active: labSpeedMs === ms,
              onSelect: () => handleSelectLabSpeed(ms),
            }))}
            disabledReason={!analysis.canPlay ? analysis.reason : labResult}
            compact
          />

          {(labMoveHistory.length > 0 || labResult || labThinking) && (
            <div className="rounded-xl border border-white/10 bg-[#101320] p-3 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-200">
                  {labResult
                    ? labResult
                    : labThinking
                      ? `Live Sandbox · ${analysis.mode === 'experimental' ? 'Experimental' : 'Standard'} Move ${Math.floor(labMoveHistory.length / 2) + 1}...`
                      : `Sandbox Moves (${labMoveHistory.length})`}
                </span>
                <button
                  type="button"
                  onClick={() => resetLabPlayProgress(boardState)}
                  className="text-[11px] font-semibold text-cyan-300 hover:text-white"
                >
                  Clear Log
                </button>
              </div>
              {labMoveHistory.length > 0 && (
                <p className="font-mono text-[11px] text-slate-300 break-words leading-relaxed">
                  {labMoveHistory.slice(-16).join(' · ')}
                </p>
              )}
            </div>
          )}

          <p className="text-[11px] text-slate-400 text-center">
            Tip: Drag pieces directly from either tray onto any square, drag pieces off the board to remove them, or toggle Autonomous Play to test this position live.
          </p>
        </div>

        {/* Right: Classification, Presets, Rules Flags, Save/Load, Launch */}
        <div className="space-y-5">
          {/* Rules Validation Banner */}
          <div
            className={`rounded-2xl border p-4 space-y-2 ${
              !analysis.canPlay
                ? 'border-rose-500/40 bg-rose-500/10'
                : analysis.mode === 'standard'
                  ? 'border-emerald-400/35 bg-emerald-500/10'
                  : 'border-amber-400/35 bg-amber-500/10'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
                {analysis.canPlay && analysis.mode === 'standard' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                ) : (
                  <AlertTriangle
                    className={`h-4 w-4 ${analysis.canPlay ? 'text-amber-300' : 'text-rose-300'}`}
                  />
                )}
                <span className="text-white">
                  {!analysis.canPlay
                    ? 'Setup Incomplete'
                    : analysis.mode === 'standard'
                      ? 'Standard Legal Chess · Stockfish 17.1 Ready'
                      : 'Custom Experimental Mode · Elimination Rules'}
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                W:{analysis.whitePieces} · B:{analysis.blackPieces}
              </span>
            </div>
            <p className="text-xs text-slate-200">{analysis.reason}</p>
            {analysis.warnings.length > 0 && (
              <ul className="space-y-1 text-[11px] text-slate-300 list-disc pl-4">
                {analysis.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>

          {/* 10 Presets */}
          <section className="rounded-2xl border border-white/10 bg-[#101320] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-violet-300">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Army &amp; Scenario Presets ({CUSTOM_BOARD_PRESETS.length})</span>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {CUSTOM_BOARD_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => loadPreset(preset.id)}
                  className="rounded-xl border border-white/10 bg-[#070910] hover:border-violet-400/50 px-3 py-2 text-left transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white truncate">{preset.name}</span>
                    <span className="font-mono text-[10px] uppercase text-cyan-300 shrink-0">
                      {preset.recommendedMode === 'standard' ? 'STD' : 'EXP'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400 line-clamp-1">{preset.description}</p>
                </button>
              ))}
            </div>
          </section>

          {/* Turn, Castling, FEN & Save Setup */}
          <section className="rounded-2xl border border-white/10 bg-[#101320] p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Side to Move First
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['w', 'b'] as Color[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        if (isSystemControllingLab) return;
                        setBoardState((prev) => {
                          const next = { ...cloneChessState(prev), turn: c };
                          resetLabPlayProgress(next);
                          return next;
                        });
                      }}
                      className={`rounded-lg border py-1.5 text-xs font-bold ${
                        boardState.turn === c
                          ? 'border-violet-400 bg-violet-500/20 text-white'
                          : 'border-white/10 bg-[#070910] text-slate-300'
                      }`}
                    >
                      {c === 'w' ? 'White to Move' : 'Black to Move'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Castling Rights
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      ['wK', 'W O-O'],
                      ['wQ', 'W O-O-O'],
                      ['bK', 'B O-O'],
                      ['bQ', 'B O-O-O'],
                    ] as const
                  ).map(([key, lbl]) => {
                    const enabled = boardState.castling[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          if (isSystemControllingLab) return;
                          setBoardState((prev) => {
                            const next = cloneChessState(prev);
                            next.castling[key] = !next.castling[key];
                            resetLabPlayProgress(next);
                            return next;
                          });
                        }}
                        className={`rounded-lg border py-1.5 font-mono text-[10px] font-bold ${
                          enabled
                            ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                            : 'border-white/10 bg-[#070910] text-slate-500'
                        }`}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* FEN String */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-semibold uppercase tracking-wider">Position FEN</span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(currentFen);
                      pushToast('Copied setup FEN.', 'success');
                    } catch {
                      pushToast('Copy failed.', 'error');
                    }
                  }}
                  className="inline-flex items-center gap-1 text-violet-300 hover:text-white font-semibold"
                >
                  <Copy className="h-3 w-3" />
                  <span>Copy FEN</span>
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={fenInput}
                  onChange={(e) => setFenInput(e.target.value)}
                  className="flex-1 rounded-lg border border-white/10 bg-[#070910] px-3 py-1.5 font-mono text-xs text-slate-200 focus:border-violet-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const parsed = fenToState(fenInput.trim());
                    if (!parsed) {
                      pushToast('Invalid FEN string.', 'error');
                      return;
                    }
                    disconnectBoardController(LAB_BOARD_ID, 'Loaded FEN position');
                    setBoardState(parsed);
                    resetLabPlayProgress(parsed);
                    pushToast('Applied FEN position.', 'success');
                  }}
                  className="rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Load FEN
                </button>
              </div>
            </div>

            {/* Save Setup */}
            <div className="flex flex-wrap gap-2 pt-1">
              <input
                type="text"
                value={setupLabel}
                onChange={(e) => setSetupLabel(e.target.value)}
                placeholder="Setup Name (e.g., 5 Queen Siege)"
                maxLength={60}
                className="flex-1 min-w-[180px] rounded-lg border border-white/10 bg-[#070910] px-3 py-1.5 text-xs text-white focus:border-violet-400 focus:outline-none"
              />
              <button
                type="button"
                disabled={savingSetup}
                onClick={() => void handleSaveSetup()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-3.5 py-1.5 text-xs font-bold text-cyan-200 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingSetup ? 'Saving...' : 'Save Board'}</span>
              </button>
            </div>
          </section>

          {/* Match Launch Options */}
          <section className="rounded-2xl border border-violet-400/30 bg-[#101320] p-4 space-y-3">
            <h2 className="font-display text-sm font-bold text-white">
              Play from This Position
            </h2>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMatchMode('bot')}
                className={`rounded-xl border py-2 px-3 text-xs font-bold ${
                  matchMode === 'bot'
                    ? 'border-violet-400 bg-violet-500/20 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-300'
                }`}
              >
                Play vs AI Bot
              </button>
              <button
                type="button"
                onClick={() => setMatchMode('local')}
                className={`rounded-xl border py-2 px-3 text-xs font-bold ${
                  matchMode === 'local'
                    ? 'border-cyan-400 bg-cyan-500/15 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-300'
                }`}
              >
                Pass &amp; Play (2 Players)
              </button>
            </div>

            {matchMode === 'bot' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="space-y-1 text-xs">
                  <span className="block text-[11px] text-slate-400">Opponent Bot (400–3500)</span>
                  <select
                    value={selectedBotId}
                    onChange={(e) => setSelectedBotId(e.target.value)}
                    className="w-full rounded-lg border border-white/15 bg-[#070910] px-2.5 py-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                  >
                    <option value={INFINIT_ENTITY.id}>
                      ∞ INFINIT (UNRATED · MAXIMUM ENGINE)
                    </option>
                    {CHESS_BOTS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.rating} · {b.tier})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="block text-[11px] text-slate-400">Your Side</span>
                  <select
                    value={playerSide}
                    onChange={(e) => setPlayerSide(e.target.value as 'w' | 'b' | 'random')}
                    className="w-full rounded-lg border border-white/15 bg-[#070910] px-2.5 py-2 text-xs text-white focus:border-violet-400 focus:outline-none"
                  >
                    <option value="w">White</option>
                    <option value="b">Black</option>
                    <option value="random">Random</option>
                  </select>
                </label>
              </div>
            )}

            <div className="space-y-1">
              <span className="block text-[11px] text-slate-400">Clock</span>
              <div className="flex flex-wrap gap-1.5">
                {[...TIMED_CHESS_CONTROLS.slice(0, 4), NO_TIME_CONTROL].map((tc) => (
                  <button
                    key={tc.id}
                    type="button"
                    onClick={() => setTimeControlId(tc.id)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold ${
                      timeControlId === tc.id
                        ? 'border-violet-400 bg-violet-500/20 text-white'
                        : 'border-white/10 bg-[#070910] text-slate-300'
                    }`}
                  >
                    {tc.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={!analysis.canPlay}
              onClick={handleLaunch}
              className="nexus-cta-primary w-full rounded-xl bg-gradient-to-r from-violet-600 via-indigo-600 to-cyan-600 hover:from-violet-500 hover:via-indigo-500 hover:to-cyan-500 py-3 px-4 text-sm font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-45"
            >
              <Play className="h-4 w-4 fill-white" />
              <span>Launch Custom Board Match</span>
            </button>
          </section>

          {/* Saved Setups */}
          {savedPositions.length > 0 && (
            <section className="rounded-2xl border border-white/10 bg-[#101320] p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                <FolderOpen className="h-3.5 w-3.5 text-cyan-300" />
                <span>Saved Setups ({savedPositions.length})</span>
              </div>
              <div className="max-h-44 overflow-y-auto space-y-1.5">
                {savedPositions.map((pos) => (
                  <div
                    key={pos.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#070910] px-3 py-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const st = fenToState(pos.fen);
                        if (st) {
                          disconnectBoardController(LAB_BOARD_ID, `Loaded "${pos.name}"`);
                          setBoardState(st);
                          setSetupLabel(pos.name);
                          resetLabPlayProgress(st);
                          pushToast(`Loaded "${pos.name}"`, 'info');
                        }
                      }}
                      className="text-left min-w-0 flex-1"
                    >
                      <div className="font-semibold text-white truncate">{pos.name}</div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {pos.mode === 'experimental' ? 'Experimental' : 'Standard'}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSaved(pos.id)}
                      aria-label="Delete saved setup"
                      className="text-slate-500 hover:text-rose-400 p-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Floating dragged piece ghost */}
      {drag?.active && drag.piece && (
        <div
          style={{
            position: 'fixed',
            left: drag.curX - 28,
            top: drag.curY - 28,
            width: 56,
            height: 56,
            pointerEvents: 'none',
            zIndex: 90,
            filter: 'drop-shadow(0 12px 20px rgba(0,0,0,0.65))',
          }}
        >
          <ChessPieceSvg
            color={drag.piece.color}
            type={drag.piece.type}
            pieceSet={prefs.pieceSet}
            className="w-full h-full"
          />
        </div>
      )}
    </div>
  );
}
