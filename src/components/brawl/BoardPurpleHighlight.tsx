import { useId, useMemo } from 'react';
import type { Color, PieceType } from '../../../shared/chessRules';
import {
  computePurpleMoveVisual,
  doesSuggestionMatchBoardFen,
  logicalToSvgCenter,
  logicalToVisualSquare,
  type PurpleMoveVisual,
} from '../../../shared/purpleMoveVisualizer';
import { useBrawlLiveState } from '../../services/brawlLiveStore';
import { useBrawlSettings } from '../../services/brawlPreferences';
import type { BrawlBoardContext } from '../../types/brawl';

interface BoardPurpleHighlightProps {
  /** Authoritative FEN of the board position */
  fen: string;
  /** Exact UCI move recommended by the BRAWL engine */
  uci: string;
  /** Board orientation ('w' = White at bottom, 'b' = Black at bottom) */
  orientation: Color;
  /** Optional engine-provided moving piece type */
  piece?: PieceType | null;
  /** Optional engine-provided captured piece type */
  capturedPiece?: PieceType | null;
  /** Visual opacity multiplier (0.25..1.0) */
  opacity?: number;
  /**
   * 'underlay': mounted inside ChessBoardView below pieces (pieces stay 100% unobstructed).
   * 'combined': mounted over external DOM boards (balanced transparency keeps external pieces visible).
   */
  layer?: 'underlay' | 'combined';
}

function buildConnectorPathD(
  visual: PurpleMoveVisual,
  orientation: Color
): string {
  const fromPt = logicalToSvgCenter(visual.from.row, visual.from.col, orientation);
  const toPt = logicalToSvgCenter(visual.to.row, visual.to.col, orientation);

  if (visual.isKnightJump && visual.knightKnee) {
    const kneePt = logicalToSvgCenter(visual.knightKnee.row, visual.knightKnee.col, orientation);
    const r = 20;
    const v1x = fromPt.x - kneePt.x;
    const v1y = fromPt.y - kneePt.y;
    const len1 = Math.hypot(v1x, v1y) || 1;
    const p1x = kneePt.x + (v1x / len1) * r;
    const p1y = kneePt.y + (v1y / len1) * r;

    const v2x = toPt.x - kneePt.x;
    const v2y = toPt.y - kneePt.y;
    const len2 = Math.hypot(v2x, v2y) || 1;
    const p2x = kneePt.x + (v2x / len2) * r;
    const p2y = kneePt.y + (v2y / len2) * r;

    return `M ${fromPt.x} ${fromPt.y} L ${p1x} ${p1y} Q ${kneePt.x} ${kneePt.y} ${p2x} ${p2y} L ${toPt.x} ${toPt.y}`;
  }

  return `M ${fromPt.x} ${fromPt.y} L ${toPt.x} ${toPt.y}`;
}

/**
 * Reusable, zero-dependency-on-board-component 3-state purple move visualizer:
 *   1. Source piece (from)     → Bright electric purple animated glow
 *   2. Traversed squares       → Soft light purple highlight (never fills knight-jumped squares)
 *   3. Destination square (to) → Rich darker purple highlight with crisp border
 */
export function BoardPurpleHighlight({
  fen,
  uci,
  orientation,
  piece = null,
  capturedPiece = null,
  opacity = 1,
  layer = 'underlay',
}: BoardPurpleHighlightProps) {
  const uid = useId().replace(/:/g, '');
  const visual = useMemo(
    () =>
      computePurpleMoveVisual({
        fen,
        uci,
        piece,
        capturedPiece,
      }),
    [fen, uci, piece, capturedPiece]
  );

  if (!visual) return null;

  const isOverlay = layer === 'combined';
  const clampedOpacity = Math.max(0.25, Math.min(1, opacity));

  const fromVis = logicalToVisualSquare(visual.from.row, visual.from.col, orientation);
  const toVis = logicalToVisualSquare(visual.to.row, visual.to.col, orientation);
  const fx = fromVis.visCol * 100;
  const fy = fromVis.visRow * 100;
  const tx = toVis.visCol * 100;
  const ty = toVis.visRow * 100;

  const connectorD = buildConnectorPathD(visual, orientation);

  // Adaptive opacities so pieces remain crystal-clear in both underlay & external overlay modes
  const traversedFillOpacity = isOverlay ? 0.28 : 0.42;
  const traversedStrokeOpacity = isOverlay ? 0.52 : 0.62;
  const destFillOpacity = isOverlay ? 0.56 : 0.82;
  const connectorOpacity = isOverlay ? 0.58 : 0.46;

  // Castling rook route squares (skip any that already match king from/to/traversed)
  const occupiedKeys = new Set<string>([
    visual.from.name,
    visual.to.name,
    ...visual.traversed.map((s) => s.name),
  ]);
  const rookExtraSquares = visual.castlingRook
    ? [
        visual.castlingRook.from,
        ...visual.castlingRook.traversed,
        visual.castlingRook.to,
      ].filter((sq) => !occupiedKeys.has(sq.name))
    : [];

  return (
    <svg
      viewBox="0 0 800 800"
      preserveAspectRatio="none"
      data-brawl-purple-highlight="true"
      data-brawl-internal="true"
      data-move-uci={visual.uci}
      data-move-piece={visual.piece}
      data-move-from={visual.from.name}
      data-move-to={visual.to.name}
      data-move-traversed={visual.traversed.map((s) => s.name).join(',')}
      aria-hidden="true"
      style={{ opacity: clampedOpacity }}
      className={`pointer-events-none absolute inset-0 h-full w-full select-none ${
        isOverlay ? 'z-[21]' : 'z-[5]'
      }`}
    >
      <defs>
        {/* Bright electric-purple glow for the source piece */}
        <radialGradient id={`bph-src-${uid}`} cx="50%" cy="50%" r="54%">
          <stop offset="0%" stopColor="#F5F3FF" stopOpacity={isOverlay ? 0.34 : 0.85} />
          <stop offset="44%" stopColor="#C084FC" stopOpacity={isOverlay ? 0.46 : 0.78} />
          <stop offset="78%" stopColor="#9333EA" stopOpacity={isOverlay ? 0.36 : 0.62} />
          <stop offset="100%" stopColor="#7C3AED" stopOpacity={isOverlay ? 0.14 : 0.28} />
        </radialGradient>

        {/* Rich darker purple fill for the exact destination square */}
        <radialGradient id={`bph-dst-${uid}`} cx="50%" cy="50%" r="64%">
          <stop offset="0%" stopColor="#581C87" stopOpacity={destFillOpacity} />
          <stop offset="68%" stopColor="#3B0764" stopOpacity={Math.min(0.95, destFillOpacity + 0.08)} />
          <stop offset="100%" stopColor="#2E1065" stopOpacity={Math.min(0.96, destFillOpacity + 0.1)} />
        </radialGradient>

        {/* Soft glow filter for the source perimeter */}
        <filter id={`bph-glow-${uid}`} x="-25%" y="-25%" width="150%" height="150%">
          <feGaussianBlur stdDeviation="4.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* 1. TRAVERSED SQUARES — Soft Light Purple (never highlights knight-jumped squares) */}
      {visual.traversed.map((sq) => {
        const v = logicalToVisualSquare(sq.row, sq.col, orientation);
        return (
          <g key={`tr-${sq.name}`} data-highlight-role="traversed" data-square={sq.name}>
            <rect
              x={v.visCol * 100 + 2}
              y={v.visRow * 100 + 2}
              width="96"
              height="96"
              rx="6"
              fill="#D8B4FE"
              fillOpacity={traversedFillOpacity}
              stroke="#E9D5FF"
              strokeOpacity={traversedStrokeOpacity}
              strokeWidth="2.5"
            />
          </g>
        );
      })}

      {/* 1b. Optional Castling Rook Route (soft light purple outline, clearly secondary to king) */}
      {rookExtraSquares.map((sq) => {
        const v = logicalToVisualSquare(sq.row, sq.col, orientation);
        return (
          <g key={`rk-${sq.name}`} data-highlight-role="castling-rook" data-square={sq.name}>
            <rect
              x={v.visCol * 100 + 4}
              y={v.visRow * 100 + 4}
              width="92"
              height="92"
              rx="6"
              fill="#E9D5FF"
              fillOpacity={isOverlay ? 0.16 : 0.24}
              stroke="#D8B4FE"
              strokeOpacity={0.55}
              strokeWidth="2"
              strokeDasharray="8 6"
            />
          </g>
        );
      })}

      {/* 2. Subtle connected path geometry (L-shaped for knights, direct ray for sliding/pawn/king) */}
      {(visual.isKnightJump || visual.traversed.length > 0) && (
        <path
          d={connectorD}
          fill="none"
          stroke={visual.isKnightJump ? '#E9D5FF' : '#D8B4FE'}
          strokeWidth={visual.isKnightJump ? 7 : 6}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={visual.isKnightJump ? '12 9' : undefined}
          opacity={connectorOpacity}
        />
      )}

      {/* 3. DESTINATION SQUARE — Darker Rich Purple */}
      <g
        className="brawl-dest-pulse"
        data-highlight-role="destination"
        data-square={visual.to.name}
      >
        <rect
          x={tx + 1.5}
          y={ty + 1.5}
          width="97"
          height="97"
          rx="8"
          fill={`url(#bph-dst-${uid})`}
          stroke="#A855F7"
          strokeWidth="5"
        />
        <rect
          x={tx + 6}
          y={ty + 6}
          width="88"
          height="88"
          rx="6"
          fill="none"
          stroke="#E9D5FF"
          strokeOpacity="0.6"
          strokeWidth="1.8"
        />
      </g>

      {/* 4. SOURCE PIECE — Bright Electric Purple Glow (piece itself remains 100% visible) */}
      <g
        className="brawl-source-glow"
        data-highlight-role="source"
        data-square={visual.from.name}
      >
        <rect
          x={fx + 1.5}
          y={fy + 1.5}
          width="97"
          height="97"
          rx="10"
          fill={`url(#bph-src-${uid})`}
        />
        <rect
          x={fx + 3}
          y={fy + 3}
          width="94"
          height="94"
          rx="9"
          fill="none"
          stroke="#F3E8FF"
          strokeWidth="4.5"
          filter={`url(#bph-glow-${uid})`}
        />
      </g>
    </svg>
  );
}

interface NexusBoardPurpleHighlightProps {
  boardFen: string;
  boardTurn: Color;
  orientation: Color;
  boardContext?: BrawlBoardContext;
  layer?: 'underlay' | 'combined';
}

/**
 * Auto-connected wrapper for all NEXORA boards (ChessBoardView).
 * Strictly validates that BRAWL's live suggestion matches this exact board's FEN + turn
 * so stale highlights clear immediately after any move, undo, restart, or bot change.
 */
export function NexusBoardPurpleHighlight({
  boardFen,
  boardTurn,
  orientation,
  boardContext = 'practice',
  layer = 'underlay',
}: NexusBoardPurpleHighlightProps) {
  const settings = useBrawlSettings();
  const live = useBrawlLiveState();

  if (boardContext === 'pvp_live') return null;
  if (!settings.active || !settings.scanningEnabled || !settings.overlay.enabled) return null;
  if (!live.suggestion || live.phase === 'locked_pvp') return null;
  if (!doesSuggestionMatchBoardFen(live.suggestion.fen, boardFen, boardTurn)) return null;

  return (
    <BoardPurpleHighlight
      fen={boardFen}
      uci={live.suggestion.uci}
      orientation={orientation}
      piece={live.suggestion.movedPiece}
      capturedPiece={live.suggestion.capturedPiece}
      opacity={settings.overlay.opacity}
      layer={layer}
    />
  );
}
