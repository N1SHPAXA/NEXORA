import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  isInCheck,
  stateToFen,
  type ChessState,
  type Color,
  type Move,
  type Piece,
  type PromoType,
} from '../../../shared/chessRules';
import type { BrawlBoardContext } from '../../types/brawl';
import type { ChessCustomizationConfig } from '../../types/chess';
import { resolveBoardFrameStyle, resolveBoardTheme } from './BoardThemes';
import { ChessPieceSvg } from './ChessPieceSvg';
import { BrawlPurpleBox } from '../brawl/BrawlPurpleBox';
import { NexusBoardPurpleHighlight } from '../brawl/BoardPurpleHighlight';

export interface BoardArrow {
  fr: number;
  fc: number;
  tr: number;
  tc: number;
  color?: string;
}

interface Props {
  gameState: ChessState;
  config: ChessCustomizationConfig;
  orientation: Color;
  selected?: [number, number] | null;
  legalTargets?: Move[];
  lastMove?: Move | null;
  pendingPromo?: Move[] | null;
  onSelectPromo?: (move: Move) => void;
  onCancelPromo?: () => void;
  onSquareClick?: (r: number, c: number) => void;
  onMoveDrop?: (fr: number, fc: number, tr: number, tc: number) => void;
  onDragStartSquare?: (r: number, c: number) => void;
  canDragPiece?: (r: number, c: number) => boolean;
  experimentalMode?: boolean;
  arrows?: BoardArrow[];
  pausedOverlay?: boolean;
  interactive?: boolean;
  captureFlashSquare?: [number, number] | null;
  maxWidthClass?: string;
  boardContext?: BrawlBoardContext;
  boardLabel?: string;
  brawlInternal?: boolean;
  purpleSuggestionOverlay?: ReactNode;
}

const FILES = 'abcdefgh';

export function ChessBoardView({
  gameState,
  config,
  orientation,
  selected = null,
  legalTargets = [],
  lastMove = null,
  pendingPromo = null,
  onSelectPromo,
  onCancelPromo,
  onSquareClick,
  onMoveDrop,
  onDragStartSquare,
  canDragPiece,
  experimentalMode = false,
  arrows = [],
  pausedOverlay = false,
  interactive = true,
  captureFlashSquare = null,
  maxWidthClass = 'max-w-[560px]',
  boardContext = 'practice',
  boardLabel = 'NEXORA Board',
  brawlInternal = false,
  purpleSuggestionOverlay = null,
}: Props) {
  const boardDomId = useId();
  const currentFen = useMemo(() => stateToFen(gameState), [gameState]);
  const [capturePulseKey, setCapturePulseKey] = useState(0);
  const [dragState, setDragState] = useState<{
    fr: number;
    fc: number;
    piece: Piece;
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    active: boolean;
    squarePx: number;
  } | null>(null);
  const boardGridRef = useRef<HTMLDivElement | null>(null);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    if (captureFlashSquare && config.captureEffects) {
      setCapturePulseKey((k) => k + 1);
    }
  }, [captureFlashSquare?.[0], captureFlashSquare?.[1], config.captureEffects]);

  const theme = resolveBoardTheme(config);
  const frame = resolveBoardFrameStyle(config);

  const effectiveOrientation: Color =
    config.boardOrientation === 'white'
      ? 'w'
      : config.boardOrientation === 'black'
        ? 'b'
        : orientation;

  // Safely compute check highlight even on experimental multi-king/0-king boards
  let inCheck = false;
  if (config.checkHighlight) {
    let turnKings = 0;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = gameState.board[r][c];
        if (p && p.type === 'k' && p.color === gameState.turn) turnKings += 1;
      }
    }
    if (!experimentalMode || turnKings === 1) {
      inCheck = turnKings > 0 && isInCheck(gameState.board, gameState.turn);
    }
  }

  const rows = effectiveOrientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const cols = effectiveOrientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

  const dragRef = useRef(dragState);
  dragRef.current = dragState;
  const onMoveDropRef = useRef(onMoveDrop);
  onMoveDropRef.current = onMoveDrop;
  const onDragStartSquareRef = useRef(onDragStartSquare);
  onDragStartSquareRef.current = onDragStartSquare;

  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (e: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const movedDist = Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY);
      const becameActive = cur.active || movedDist > 6;
      if (becameActive && !cur.active) {
        onDragStartSquareRef.current?.(cur.fr, cur.fc);
      }
      setDragState((prev) =>
        prev
          ? {
              ...prev,
              curX: e.clientX,
              curY: e.clientY,
              active: becameActive,
            }
          : null
      );
    };

    const handlePointerUp = (e: PointerEvent) => {
      const cur = dragRef.current;
      setDragState(null);
      if (!cur || !cur.active) return;

      suppressNextClickRef.current = true;
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 80);

      const el = boardGridRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        return;
      }

      const relX = (e.clientX - rect.left) / rect.width;
      const relY = (e.clientY - rect.top) / rect.height;
      const visCol = Math.max(0, Math.min(7, Math.floor(relX * 8)));
      const visRow = Math.max(0, Math.min(7, Math.floor(relY * 8)));
      const tr = effectiveOrientation === 'w' ? visRow : 7 - visRow;
      const tc = effectiveOrientation === 'w' ? visCol : 7 - visCol;

      if (tr !== cur.fr || tc !== cur.fc) {
        onMoveDropRef.current?.(cur.fr, cur.fc, tr, tc);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [Boolean(dragState), effectiveOrientation]);

  const coordToSvgPoint = (r: number, c: number) => {
    const xIdx = effectiveOrientation === 'w' ? c : 7 - c;
    const yIdx = effectiveOrientation === 'w' ? r : 7 - r;
    return { x: xIdx * 100 + 50, y: yIdx * 100 + 50 };
  };

  const outsideCoords = config.coordinates === 'outside';

  const hoveredDropSquare = (() => {
    if (!dragState?.active || !boardGridRef.current) return null;
    const rect = boardGridRef.current.getBoundingClientRect();
    if (
      dragState.curX < rect.left ||
      dragState.curX > rect.right ||
      dragState.curY < rect.top ||
      dragState.curY > rect.bottom
    ) {
      return null;
    }
    const visCol = Math.max(0, Math.min(7, Math.floor(((dragState.curX - rect.left) / rect.width) * 8)));
    const visRow = Math.max(0, Math.min(7, Math.floor(((dragState.curY - rect.top) / rect.height) * 8)));
    return [
      effectiveOrientation === 'w' ? visRow : 7 - visRow,
      effectiveOrientation === 'w' ? visCol : 7 - visCol,
    ] as [number, number];
  })();

  return (
    <div className={`w-full ${maxWidthClass} mx-auto`}>
    <div
      style={frame.style}
      className={`relative w-full rounded-2xl border shadow-[0_24px_60px_-18px_rgba(0,0,0,0.85)] ${
        outsideCoords ? 'p-5 sm:p-6' : 'p-2 sm:p-2.5'
      }`}
    >
      {/* Outside Rank Coordinates */}
      {outsideCoords && (
        <div
          style={{ color: frame.coordColor }}
          className="pointer-events-none absolute left-1.5 top-5 bottom-5 sm:top-6 sm:bottom-6 flex flex-col justify-around text-[10px] font-mono font-bold opacity-85"
        >
          {rows.map((r) => (
            <span key={`r-out-${r}`}>{8 - r}</span>
          ))}
        </div>
      )}

      {/* Outside File Coordinates */}
      {outsideCoords && (
        <div
          style={{ color: frame.coordColor }}
          className="pointer-events-none absolute bottom-1 left-5 right-5 sm:left-6 sm:right-6 flex justify-around text-[10px] font-mono font-bold opacity-85"
        >
          {cols.map((c) => (
            <span key={`c-out-${c}`}>{FILES[c]}</span>
          ))}
        </div>
      )}

      <div
        ref={boardGridRef}
        data-nexus-board="true"
        data-board-id={boardDomId}
        data-fen={currentFen}
        data-orientation={effectiveOrientation}
        data-board-context={boardContext}
        data-board-label={boardLabel}
        data-brawl-internal={brawlInternal ? 'true' : undefined}
        className={`relative w-full aspect-square rounded-xl overflow-hidden border border-white/15 bg-black/30 ${
          interactive ? 'touch-none' : ''
        }`}
      >
        <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
          {rows.map((r, rVisIdx) =>
            cols.map((c, cVisIdx) => {
              const isLight = (r + c) % 2 === 0;
              const piece = gameState.board[r][c];
              const isSel = selected?.[0] === r && selected?.[1] === c;
              const isDragSource = dragState?.active && dragState.fr === r && dragState.fc === c;
              const isDropHover = hoveredDropSquare?.[0] === r && hoveredDropSquare?.[1] === c;
              const isTarget = legalTargets.some((m) => m.tr === r && m.tc === c);
              const isLast =
                config.lastMoveHighlight &&
                lastMove &&
                ((lastMove.fr === r && lastMove.fc === c) || (lastMove.tr === r && lastMove.tc === c));
              const isLastDest =
                config.moveAnimations && lastMove && lastMove.tr === r && lastMove.tc === c;
              const isKingCheck =
                inCheck && piece?.type === 'k' && piece.color === gameState.turn;
              const isCaptureFlash =
                config.captureEffects &&
                captureFlashSquare &&
                captureFlashSquare[0] === r &&
                captureFlashSquare[1] === c;

              let bgColor = isLight ? theme.light : theme.dark;
              let bgImage = isLight ? theme.lightPattern : theme.darkPattern;

              if (isLast) {
                bgColor = isLight ? theme.lastLight : theme.lastDark;
              }
              if (isSel) {
                bgColor = theme.selected;
              }
              if (isKingCheck) {
                bgColor = '#DC2626';
                bgImage = 'radial-gradient(circle, rgba(248,113,113,0.95) 0%, rgba(185,28,28,0.95) 80%)';
              }

              const showRankInside = config.coordinates === 'inside' && cVisIdx === 0;
              const showFileInside = config.coordinates === 'inside' && rVisIdx === 7;
              const coordColor = isLight ? theme.coordOnLight : theme.coordOnDark;

              const squareStyle: React.CSSProperties = {
                backgroundColor: bgColor,
                backgroundImage: bgImage,
                boxShadow: isDropHover
                  ? 'inset 0 0 0 3px rgba(255,255,255,0.75)'
                  : theme.squareBorder,
              };
              const squareClass = `relative flex items-center justify-center select-none transition-colors ${
                interactive ? 'cursor-pointer' : 'cursor-default'
              }`;
              const innerContent = (
                <>
                  {showRankInside && (
                    <span
                      style={{ color: isSel || isKingCheck ? '#FFFFFF' : coordColor }}
                      className="pointer-events-none absolute top-0.5 left-1 font-mono text-[10px] font-bold leading-none opacity-85"
                    >
                      {8 - r}
                    </span>
                  )}
                  {showFileInside && (
                    <span
                      style={{ color: isSel || isKingCheck ? '#FFFFFF' : coordColor }}
                      className="pointer-events-none absolute bottom-0.5 right-1 font-mono text-[10px] font-bold leading-none opacity-85"
                    >
                      {FILES[c]}
                    </span>
                  )}

                  {/* Legal Move Indicators */}
                  {isTarget && !piece && config.legalMoveIndicators === 'dots' && (
                    <span className="pointer-events-none h-[26%] w-[26%] rounded-full bg-black/28 ring-1 ring-white/25" />
                  )}
                  {isTarget && !piece && config.legalMoveIndicators === 'rings' && (
                    <span className="pointer-events-none h-[44%] w-[44%] rounded-full border-[3px] border-violet-500/75" />
                  )}
                  {isTarget && !piece && config.legalMoveIndicators === 'subtle' && (
                    <span className="pointer-events-none inset-0 absolute bg-indigo-500/20 ring-1 ring-inset ring-indigo-300/35" />
                  )}
                  {isTarget && piece && config.legalMoveIndicators !== 'none' && (
                    <span className="pointer-events-none absolute inset-[6%] rounded-full border-[3.5px] border-amber-400/90 shadow-sm" />
                  )}

                  {/* Capture Effect Flash */}
                  {isCaptureFlash && (
                    <span
                      key={capturePulseKey}
                      className="pointer-events-none absolute inset-1 rounded-full border-2 border-amber-300 animate-ping opacity-75"
                    />
                  )}

                  {/* Chess Piece */}
                  {piece && !pausedOverlay && (
                    <div
                      style={{
                        width: `${config.pieceSize}%`,
                        height: `${config.pieceSize}%`,
                      }}
                      className={`relative z-10 flex items-center justify-center transition-transform duration-150 ${
                        isDragSource ? 'opacity-20 scale-90' : isSel ? 'scale-110 -translate-y-0.5' : ''
                      } ${isLastDest ? 'animate-panel-enter' : ''}`}
                    >
                      <ChessPieceSvg
                        color={piece.color}
                        type={piece.type}
                        pieceSet={config.pieceSet}
                        className="w-full h-full"
                      />
                    </div>
                  )}
                </>
              );

              return interactive ? (
                <button
                  key={`${r}-${c}`}
                  type="button"
                  onPointerDown={(e) => {
                    if (pausedOverlay || pendingPromo || e.button > 0) return;
                    if (!piece || !onMoveDrop) return;
                    if (canDragPiece && !canDragPiece(r, c)) return;
                    const rect = boardGridRef.current?.getBoundingClientRect();
                    setDragState({
                      fr: r,
                      fc: c,
                      piece,
                      startX: e.clientX,
                      startY: e.clientY,
                      curX: e.clientX,
                      curY: e.clientY,
                      active: false,
                      squarePx: rect ? rect.width / 8 : 56,
                    });
                  }}
                  onClick={() => {
                    if (suppressNextClickRef.current) return;
                    onSquareClick?.(r, c);
                  }}
                  aria-label={`${FILES[c]}${8 - r}`}
                  style={squareStyle}
                  className={squareClass}
                >
                  {innerContent}
                </button>
              ) : (
                <div key={`${r}-${c}`} style={squareStyle} className={squareClass}>
                  {innerContent}
                </div>
              );
            })
          )}
        </div>

        {/* SVG Arrows Overlay */}
        {arrows.length > 0 && !pausedOverlay && (
          <svg
            viewBox="0 0 800 800"
            className="pointer-events-none absolute inset-0 z-20 h-full w-full"
            aria-hidden="true"
          >
            <defs>
              {arrows.map((arr, idx) => {
                const col = arr.color || '#34D399';
                return (
                  <marker
                    key={`m-${idx}`}
                    id={`arrow-head-${idx}`}
                    markerWidth="4"
                    markerHeight="4"
                    refX="2.4"
                    refY="2"
                    orient="auto"
                  >
                    <path d="M0,0.4 L3.5,2 L0,3.6 Z" fill={col} />
                  </marker>
                );
              })}
            </defs>
            {arrows.map((arr, idx) => {
              const p1 = coordToSvgPoint(arr.fr, arr.fc);
              const p2 = coordToSvgPoint(arr.tr, arr.tc);
              const dx = p2.x - p1.x;
              const dy = p2.y - p1.y;
              const len = Math.hypot(dx, dy) || 1;
              const trimEnd = 18;
              const tx = p2.x - (dx / len) * trimEnd;
              const ty = p2.y - (dy / len) * trimEnd;
              const col = arr.color || '#34D399';
              return (
                <line
                  key={`a-${idx}`}
                  x1={p1.x}
                  y1={p1.y}
                  x2={tx}
                  y2={ty}
                  stroke={col}
                  strokeWidth="14"
                  strokeLinecap="round"
                  opacity="0.82"
                  markerEnd={`url(#arrow-head-${idx})`}
                />
              );
            })}
          </svg>
        )}

        {/* BRAWL Universal 3-State Purple Move Highlight (beneath z-10 pieces, zero obstruction) */}
        {interactive && !pausedOverlay && (
          <NexusBoardPurpleHighlight
            boardFen={currentFen}
            boardTurn={gameState.turn}
            orientation={effectiveOrientation}
            boardContext={boardContext}
            layer="underlay"
          />
        )}

        {/* BRAWL Purple Trajectory Overlay */}
        {!pausedOverlay && purpleSuggestionOverlay}

        {/* Pawn Promotion Picker */}
        {pendingPromo && pendingPromo.length > 0 && onSelectPromo && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/82 backdrop-blur-xs">
            <div className="rounded-2xl border border-violet-400/35 bg-[#101320] p-4 shadow-2xl text-center space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-violet-200">
                Choose Promotion Piece
              </p>
              <div className="flex items-center gap-2.5">
                {(['q', 'r', 'b', 'n'] as PromoType[]).map((promoType) => {
                  const move = pendingPromo.find((m) => m.promo === promoType);
                  if (!move) return null;
                  return (
                    <button
                      key={promoType}
                      type="button"
                      onClick={() => onSelectPromo(move)}
                      className="h-14 w-14 rounded-xl border border-white/15 bg-white/5 hover:border-violet-400 hover:bg-violet-500/20 flex items-center justify-center transition-colors"
                    >
                      <ChessPieceSvg
                        color={gameState.turn}
                        type={promoType}
                        pieceSet={config.pieceSet}
                        className="w-10 h-10"
                      />
                    </button>
                  );
                })}
              </div>
              {onCancelPromo && (
                <button
                  type="button"
                  onClick={onCancelPromo}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}

        {/* Paused Overlay */}
        {pausedOverlay && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/88 backdrop-blur-xs">
            <p className="font-display text-xl font-bold text-white tracking-wider uppercase">
              Game Paused
            </p>
          </div>
        )}
      </div>

      {/* Floating Drag Piece Ghost */}
      {dragState?.active && (
        <div
          style={{
            position: 'fixed',
            left: dragState.curX,
            top: dragState.curY,
            width: `${dragState.squarePx * 1.12}px`,
            height: `${dragState.squarePx * 1.12}px`,
            transform: 'translate(-50%, -50%)',
          }}
          className="pointer-events-none z-50 drop-shadow-[0_14px_20px_rgba(0,0,0,0.65)]"
        >
          <ChessPieceSvg
            color={dragState.piece.color}
            type={dragState.piece.type}
            pieceSet={config.pieceSet}
            className="w-full h-full"
          />
        </div>
      )}
    </div>

    {/* Restored Original BRAWL Purple Guidance Box — Strictly BELOW the 64-square board */}
    {interactive && !pausedOverlay && boardContext !== 'pvp_live' && (
      <BrawlPurpleBox
        boardFen={currentFen}
        boardTurn={gameState.turn}
        boardContext={boardContext}
        maxWidthClass="max-w-full"
      />
    )}
    </div>
  );
}
