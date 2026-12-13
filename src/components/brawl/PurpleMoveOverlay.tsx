import type { Color, Move } from '../../../shared/chessRules';
import type {
  BrawlHighlightMode,
  BrawlOverlayConfig,
  BrawlScanPhase,
} from '../../types/brawl';

export interface SquareCoord {
  r: number;
  c: number;
}

export interface MoveTrajectory {
  origin: SquareCoord;
  intermediates: SquareCoord[];
  destination: SquareCoord;
  isKnightJump: boolean;
}

export function computeMoveTrajectory(move: Pick<Move, 'fr' | 'fc' | 'tr' | 'tc'>): MoveTrajectory {
  const dr = move.tr - move.fr;
  const dc = move.tc - move.fc;
  const absR = Math.abs(dr);
  const absC = Math.abs(dc);
  const intermediates: SquareCoord[] = [];
  const isKnightJump = (absR === 2 && absC === 1) || (absR === 1 && absC === 2);

  if (isKnightJump) {
    if (absR === 2) {
      const stepR = Math.sign(dr);
      intermediates.push({ r: move.fr + stepR, c: move.fc });
      intermediates.push({ r: move.tr, c: move.fc });
    } else {
      const stepC = Math.sign(dc);
      intermediates.push({ r: move.fr, c: move.fc + stepC });
      intermediates.push({ r: move.fr, c: move.tc });
    }
  } else if (dr === 0 || dc === 0 || absR === absC) {
    const steps = Math.max(absR, absC);
    const stepR = Math.sign(dr);
    const stepC = Math.sign(dc);
    for (let i = 1; i < steps; i++) {
      intermediates.push({ r: move.fr + stepR * i, c: move.fc + stepC * i });
    }
  }

  return {
    origin: { r: move.fr, c: move.fc },
    intermediates,
    destination: { r: move.tr, c: move.tc },
    isKnightJump,
  };
}

interface PurpleMoveOverlayProps {
  move: Move | null;
  orientation: Color;
  config: BrawlOverlayConfig;
  highlightMode?: BrawlHighlightMode;
}

export function PurpleMoveOverlay({
  move,
  orientation,
  config,
  highlightMode = 'best_move',
}: PurpleMoveOverlayProps) {
  if (!move || !config.enabled || highlightMode === 'none') return null;

  const trajectory = computeMoveTrajectory(move);
  const mapSq = (r: number, c: number) => ({
    x: (orientation === 'w' ? c : 7 - c) * 100,
    y: (orientation === 'w' ? r : 7 - r) * 100,
  });

  const originPos = mapSq(trajectory.origin.r, trajectory.origin.c);
  const destPos = mapSq(trajectory.destination.r, trajectory.destination.c);
  const originCenter = { x: originPos.x + 50, y: originPos.y + 50 };
  const destCenter = { x: destPos.x + 50, y: destPos.y + 50 };

  const dx = destCenter.x - originCenter.x;
  const dy = destCenter.y - originCenter.y;
  const len = Math.hypot(dx, dy) || 1;
  const arrowEndX = destCenter.x - (dx / len) * 20;
  const arrowEndY = destCenter.y - (dy / len) * 20;

  const intensity = config.purpleIntensity;
  const originFillAlpha =
    highlightMode === 'which_piece'
      ? Math.min(0.62, 0.42 * intensity)
      : highlightMode === 'hint'
        ? Math.min(0.45, 0.28 * intensity)
        : Math.min(0.42, 0.24 * intensity);
  const pathMaxAlpha = Math.min(0.38, 0.2 * intensity);
  const destFillAlpha = Math.min(0.65, 0.44 * intensity);
  const pulseDurationSec = Math.max(0.7, Math.min(3.4, 1.8 / config.animationSpeed));

  const showDestination = highlightMode === 'best_move' || highlightMode === 'analysis';
  const showPath = showDestination;

  return (
    <svg
      viewBox="0 0 800 800"
      aria-hidden="true"
      style={{
        opacity: config.opacity,
        filter: `brightness(${config.brightness})`,
      }}
      className="pointer-events-none absolute inset-0 z-20 h-full w-full select-none"
    >
      <defs>
        <radialGradient id="brawl-dest-glow" cx="50%" cy="50%" r="65%">
          <stop offset="0%" stopColor="#D8B4FE" stopOpacity={Math.min(0.88, destFillAlpha + 0.22)} />
          <stop offset="65%" stopColor="#9333EA" stopOpacity={destFillAlpha} />
          <stop offset="100%" stopColor="#6B21A8" stopOpacity={destFillAlpha * 0.58} />
        </radialGradient>
        <linearGradient id="brawl-arrow-grad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#C084FC" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#A855F7" stopOpacity="0.96" />
        </linearGradient>
        <marker
          id="brawl-arrow-head"
          markerWidth="4.4"
          markerHeight="4.4"
          refX="2.4"
          refY="2.2"
          orient="auto"
        >
          <path d="M0,0.4 L3.8,2.2 L0,4 Z" fill="#C084FC" />
        </marker>
      </defs>

      {/* Origin square highlight (always shown for Which Piece?, Hint, Best Move, Analysis) */}
      <rect
        x={originPos.x + 2}
        y={originPos.y + 2}
        width="96"
        height="96"
        rx="10"
        fill={`rgba(168, 85, 247, ${originFillAlpha})`}
        stroke={highlightMode === 'which_piece' || highlightMode === 'hint' ? '#E9D5FF' : 'rgba(192, 132, 252, 0.72)'}
        strokeWidth={highlightMode === 'which_piece' ? '4.5' : '3'}
      >
        {(highlightMode === 'which_piece' || highlightMode === 'hint') && (
          <animate
            attributeName="stroke-opacity"
            values="0.5;1;0.5"
            dur={`${pulseDurationSec}s`}
            repeatCount="indefinite"
          />
        )}
      </rect>

      {/* Hint focal hint on first intermediate or target direction */}
      {highlightMode === 'hint' && (
        <circle
          cx={originCenter.x}
          cy={originCenter.y}
          r="32"
          fill="none"
          stroke="rgba(233, 213, 255, 0.75)"
          strokeWidth="3"
          strokeDasharray="8 6"
        />
      )}

      {/* Intermediate path squares */}
      {showPath &&
        trajectory.intermediates.map((sq, idx) => {
          const pos = mapSq(sq.r, sq.c);
          const progress = (idx + 1) / (trajectory.intermediates.length + 1);
          const stepAlpha = Math.max(0.08, pathMaxAlpha * (0.45 + 0.55 * progress));
          const squareAlpha = trajectory.isKnightJump ? stepAlpha * 0.65 : stepAlpha;
          return (
            <g key={`path-${sq.r}-${sq.c}`}>
              <rect
                x={pos.x + 6}
                y={pos.y + 6}
                width="88"
                height="88"
                rx="12"
                fill={`rgba(192, 132, 252, ${squareAlpha})`}
                stroke={`rgba(216, 180, 254, ${squareAlpha * 0.85})`}
                strokeWidth="2"
              />
              <circle
                cx={pos.x + 50}
                cy={pos.y + 50}
                r={trajectory.isKnightJump ? '7' : '10'}
                fill={`rgba(233, 213, 255, ${Math.min(0.75, squareAlpha + 0.25)})`}
              />
            </g>
          );
        })}

      {/* Destination square highlight */}
      {showDestination && (
        <rect
          x={destPos.x + 2}
          y={destPos.y + 2}
          width="96"
          height="96"
          rx="10"
          fill="url(#brawl-dest-glow)"
          stroke="#E9D5FF"
          strokeWidth="4"
        >
          <animate
            attributeName="stroke-opacity"
            values="0.55;1;0.55"
            dur={`${pulseDurationSec}s`}
            repeatCount="indefinite"
          />
        </rect>
      )}

      {/* Directional arrow */}
      {showDestination && config.showArrow && (
        <line
          x1={originCenter.x}
          y1={originCenter.y}
          x2={arrowEndX}
          y2={arrowEndY}
          stroke="url(#brawl-arrow-grad)"
          strokeWidth="12"
          strokeLinecap="round"
          markerEnd="url(#brawl-arrow-head)"
        />
      )}
    </svg>
  );
}

interface FloatingDetectedBoardOverlayProps {
  rect: { left: number; top: number; width: number; height: number } | null;
  phase: BrawlScanPhase;
  move: Move | null;
  orientation: Color;
  config: BrawlOverlayConfig;
  highlightMode: BrawlHighlightMode;
  authorized: boolean;
}

export function FloatingDetectedBoardOverlay({
  rect,
  phase,
  move,
  orientation,
  config,
  highlightMode,
  authorized,
}: FloatingDetectedBoardOverlayProps) {
  if (!rect || !authorized || !config.enabled) return null;
  if (rect.width < 120 || rect.height < 120) return null;

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        zIndex: 42,
      }}
      className="pointer-events-none select-none"
    >
      {/* Discovery Frame: subtle corner brackets before user clicks "Yes, scan it." */}
      {phase === 'discovered' && (
        <svg viewBox="0 0 800 800" className="h-full w-full">
          <path
            d="M8 68 V8 H68 M732 8 H792 V68 M8 732 V792 H68 M732 792 H792 V732"
            fill="none"
            stroke="#C084FC"
            strokeWidth="8"
            strokeLinecap="round"
          >
            <animate attributeName="opacity" values="0.55;1;0.55" dur="1.4s" repeatCount="indefinite" />
          </path>
        </svg>
      )}

      {/* Visual Scanning Animation directly over the real board */}
      {phase === 'scanning' && (
        <svg viewBox="0 0 800 800" className="h-full w-full">
          <defs>
            <linearGradient id="brawl-scan-beam" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#A855F7" stopOpacity="0" />
              <stop offset="50%" stopColor="#D8B4FE" stopOpacity="0.6" />
              <stop offset="100%" stopColor="#A855F7" stopOpacity="0" />
            </linearGradient>
          </defs>
          <rect
            x="2"
            y="2"
            width="796"
            height="796"
            fill="rgba(139, 92, 246, 0.1)"
            stroke="#C084FC"
            strokeWidth="5"
          />
          {[1, 2, 3, 4, 5, 6, 7].map((idx) => (
            <g key={`grid-${idx}`}>
              <line
                x1={idx * 100}
                y1="0"
                x2={idx * 100}
                y2="800"
                stroke="rgba(192, 132, 252, 0.35)"
                strokeWidth="1.5"
              />
              <line
                x1="0"
                y1={idx * 100}
                x2="800"
                y2={idx * 100}
                stroke="rgba(192, 132, 252, 0.35)"
                strokeWidth="1.5"
              />
            </g>
          ))}
          <rect x="0" y="0" width="800" height="84" fill="url(#brawl-scan-beam)">
            <animate attributeName="y" values="-80;780;-80" dur="1.2s" repeatCount="indefinite" />
          </rect>
        </svg>
      )}

      {/* Ready State: transparent purple square highlights directly on the real squares */}
      {phase === 'ready' && move && (
        <PurpleMoveOverlay
          move={move}
          orientation={orientation}
          config={config}
          highlightMode={highlightMode}
        />
      )}
    </div>
  );
}
