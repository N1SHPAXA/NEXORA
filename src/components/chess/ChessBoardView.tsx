import { useEffect, useState } from 'react';
import {
  isInCheck,
  type ChessState,
  type Color,
  type Move,
  type PromoType,
} from '../../../shared/chessRules';
import type { ChessCustomizationConfig } from '../../types/chess';
import { resolveBoardFrameStyle, resolveBoardTheme } from './BoardThemes';
import { ChessPieceSvg } from './ChessPieceSvg';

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
  arrows?: BoardArrow[];
  pausedOverlay?: boolean;
  interactive?: boolean;
  captureFlashSquare?: [number, number] | null;
  maxWidthClass?: string;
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
  arrows = [],
  pausedOverlay = false,
  interactive = true,
  captureFlashSquare = null,
  maxWidthClass = 'max-w-[560px]',
}: Props) {
  const [capturePulseKey, setCapturePulseKey] = useState(0);

  useEffect(() => {
    if (captureFlashSquare && config.captureEffects) {
      setCapturePulseKey((k) => k + 1);
    }
  }, [captureFlashSquare?.[0], captureFlashSquare?.[1], config.captureEffects]);

  const theme = resolveBoardTheme(config);
  const frame = resolveBoardFrameStyle(config);
  const inCheck = config.checkHighlight && isInCheck(gameState.board, gameState.turn);

  const effectiveOrientation: Color =
    config.boardOrientation === 'white'
      ? 'w'
      : config.boardOrientation === 'black'
        ? 'b'
        : orientation;

  const rows = effectiveOrientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const cols = effectiveOrientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

  const coordToSvgPoint = (r: number, c: number) => {
    const xIdx = effectiveOrientation === 'w' ? c : 7 - c;
    const yIdx = effectiveOrientation === 'w' ? r : 7 - r;
    return { x: xIdx * 100 + 50, y: yIdx * 100 + 50 };
  };

  const outsideCoords = config.coordinates === 'outside';

  return (
    <div
      style={frame.style}
      className={`relative w-full ${maxWidthClass} mx-auto rounded-2xl border shadow-[0_24px_60px_-18px_rgba(0,0,0,0.85)] ${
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

      <div className="relative w-full aspect-square rounded-xl overflow-hidden border border-white/15 bg-black/30">
        <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
          {rows.map((r, rVisIdx) =>
            cols.map((c, cVisIdx) => {
              const isLight = (r + c) % 2 === 0;
              const piece = gameState.board[r][c];
              const isSel = selected?.[0] === r && selected?.[1] === c;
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

              const SquareTag = interactive ? 'button' : 'div';

              return (
                <SquareTag
                  key={`${r}-${c}`}
                  {...(interactive
                    ? {
                        type: 'button' as const,
                        onClick: () => onSquareClick?.(r, c),
                        'aria-label': `${FILES[c]}${8 - r}`,
                      }
                    : {})}
                  style={{
                    backgroundColor: bgColor,
                    backgroundImage: bgImage,
                    boxShadow: theme.squareBorder,
                  }}
                  className={`relative flex items-center justify-center select-none transition-colors ${
                    interactive ? 'cursor-pointer' : 'cursor-default'
                  }`}
                >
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
                        isSel ? 'scale-110 -translate-y-0.5' : ''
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
                </SquareTag>
              );
            })
          )}
        </div>

        {/* SVG Arrows Overlay (Engine Best Move / Analysis / Opening Lines) */}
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
    </div>
  );
}
