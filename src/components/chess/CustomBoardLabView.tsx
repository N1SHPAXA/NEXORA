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
  cloneChessState,
  createInitialChessState,
  fenToState,
  stateToFen,
  type ChessState,
  type Color,
  type Piece,
  type PieceType,
} from '../../../shared/chessRules';
import {
  CUSTOM_BOARD_PRESETS,
  classifyCustomPosition,
  createEmptyChessState,
  mirrorBoardVertical,
  swapBoardColors,
} from '../../../shared/experimentalChess';
import { CHESS_BOTS, INFINIT_ENTITY, getBotById } from '../../data/chessBots';
import { arcadeAudio } from '../../engine/arcadeAudio';
import { apiRequest } from '../../services/api';
import { useChessPreferences } from '../../services/chessPreferences';
import {
  NO_TIME_CONTROL,
  TIMED_CHESS_CONTROLS,
  type ChessBotProfile,
  type CustomPositionRecord,
} from '../../types/chess';
import { useToast } from '../ToastContext';
import { resolveBoardFrameStyle, resolveBoardTheme } from './BoardThemes';
import { ChessPieceSvg } from './ChessPieceSvg';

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

  useEffect(() => {
    setFenInput(currentFen);
  }, [currentFen]);

  useEffect(() => {
    if (initialFen) {
      const parsed = fenToState(initialFen);
      if (parsed) setBoardState(parsed);
    }
  }, [initialFen]);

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
    setBoardState((prev) => {
      const next = cloneChessState(prev);
      next.board[r][c] = piece ? { ...piece } : null;
      return next;
    });
  }

  function applyDropAtPoint(clientX: number, clientY: number, d: DragPayload) {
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
  }, [Boolean(drag), orientation]);

  function handleSquareClick(r: number, c: number) {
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
    setBoardState(preset.build());
    setSetupLabel(preset.name);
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
        pushToast('Custom board saved to your NEXUS profile.', 'success');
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
            onClick={() => setBoardState((st) => swapBoardColors(st))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-violet-300" />
            <span>Swap Colors</span>
          </button>
          <button
            type="button"
            onClick={() => setBoardState((st) => mirrorBoardVertical(st))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Shuffle className="h-3.5 w-3.5 text-emerald-300" />
            <span>Mirror</span>
          </button>
          <button
            type="button"
            onClick={() => setBoardState(createInitialChessState())}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#070910] hover:border-white/30 px-3.5 py-2 text-xs font-semibold text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Standard Reset</span>
          </button>
          <button
            type="button"
            onClick={() => setBoardState(createEmptyChessState())}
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
                      if (e.button !== 0) return;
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
              className="grid grid-cols-8 aspect-square w-full overflow-hidden rounded-xl border border-black/35 touch-none"
            >
              {rows.map((r) =>
                cols.map((c) => {
                  const piece = boardState.board[r][c];
                  const isLight = (r + c) % 2 === 0;
                  const sqColor = isLight ? theme.light : theme.dark;
                  const sqPattern = isLight ? theme.lightPattern : theme.darkPattern;
                  const isBeingDragged =
                    drag?.active && drag.fromSq?.[0] === r && drag.fromSq?.[1] === c;

                  const showRank = c === (orientation === 'w' ? 0 : 7);
                  const showFile = r === (orientation === 'w' ? 7 : 0);

                  return (
                    <div
                      key={`${r}-${c}`}
                      onClick={() => handleSquareClick(r, c)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        updateSquare(r, c, null);
                      }}
                      onPointerDown={(e) => {
                        if (e.button !== 0 || !piece) return;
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
                      if (e.button !== 0) return;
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

          <p className="text-[11px] text-slate-400 text-center">
            Tip: Drag pieces directly from either tray onto any square, drag pieces off the board to remove them, or right-click a square to clear it.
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
                      onClick={() =>
                        setBoardState((prev) => ({ ...cloneChessState(prev), turn: c }))
                      }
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
                        onClick={() =>
                          setBoardState((prev) => {
                            const next = cloneChessState(prev);
                            next.castling[key] = !next.castling[key];
                            return next;
                          })
                        }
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
                    setBoardState(parsed);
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
                          setBoardState(st);
                          setSetupLabel(pos.name);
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
