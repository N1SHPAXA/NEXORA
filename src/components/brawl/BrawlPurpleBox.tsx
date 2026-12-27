import { AlertTriangle, Loader2 } from 'lucide-react';
import { formatBotRating, getBotById } from '../../data/chessBots';
import { useBrawlLiveState } from '../../services/brawlLiveStore';
import { useBrawlSettings } from '../../services/brawlPreferences';
import type { BrawlBoardContext, BrawlSuggestion } from '../../types/brawl';
import type { PieceType, PromoType } from '../../../shared/chessRules';

const PIECE_NAMES: Record<PieceType, string> = {
  p: 'Pawn',
  n: 'Knight',
  b: 'Bishop',
  r: 'Rook',
  q: 'Queen',
  k: 'King',
};

const PROMO_NAMES: Record<PromoType, string> = {
  q: 'Queen',
  r: 'Rook',
  b: 'Bishop',
  n: 'Knight',
};

export function formatBrawlPieceName(piece: string | null | undefined): string {
  if (!piece) return 'Piece';
  const key = piece.trim().toLowerCase() as PieceType;
  return PIECE_NAMES[key] || 'Piece';
}

interface BrawlPurpleBoxProps {
  /** Authoritative FEN of the board directly above this box */
  boardFen: string;
  boardTurn: 'w' | 'b';
  boardContext?: BrawlBoardContext;
  maxWidthClass?: string;
  /** Optional explicit suggestion (used when embedded inside BrawlCompactPanel) */
  explicitSuggestion?: BrawlSuggestion | null;
  explicitAnalyzing?: boolean;
  explicitUnavailable?: boolean;
  explicitUnavailableReason?: string | null;
  compact?: boolean;
}

/**
 * Restored original NEXORA BRAWL purple guidance box.
 * Always positioned BELOW the 64-square chessboard, outside pieces, squares, and coordinates.
 * Displays strictly ONE best move from the selected AI bot engine:
 *   PIECE TO MOVE · Piece Name · FROM: SQ · TO: SQ · Notation (SAN)
 */
export function BrawlPurpleBox({
  boardFen,
  boardTurn,
  boardContext = 'practice',
  maxWidthClass = 'max-w-[560px]',
  explicitSuggestion,
  explicitAnalyzing,
  explicitUnavailable,
  explicitUnavailableReason,
  compact = false,
}: BrawlPurpleBoxProps) {
  const settings = useBrawlSettings();
  const live = useBrawlLiveState();

  const isExplicit = explicitSuggestion !== undefined || explicitAnalyzing !== undefined;

  // Never show suggestions in live competitive PvP
  if (!isExplicit && boardContext === 'pvp_live') return null;

  // When rendered below a board, show strictly when BRAWL is active, scanning, permitted, and confident
  if (
    !isExplicit &&
    (!settings.active ||
      !settings.scanningEnabled ||
      live.phase === 'locked_pvp' ||
      live.phase === 'uncertain')
  ) {
    return null;
  }

  const activeBot = getBotById(settings.selectedBotId) || getBotById('bot_strategist_1800')!;
  const boardPlacement = (boardFen || '').trim().split(/\s+/)[0] || '';
  const rawSuggestion = isExplicit ? explicitSuggestion ?? null : live.suggestion;
  const suggestionMatchesBoard =
    Boolean(rawSuggestion) &&
    (isExplicit ||
      ((rawSuggestion!.fen || '').trim().split(/\s+/)[0] === boardPlacement &&
        rawSuggestion!.fen.trim().split(/\s+/)[1] === boardTurn));
  const suggestion = suggestionMatchesBoard ? rawSuggestion : null;

  const isAnalyzing = isExplicit ? Boolean(explicitAnalyzing) : live.analyzing;
  const isUnavailable = isExplicit
    ? Boolean(explicitUnavailable)
    : Boolean(live.engineUnavailable);
  const unavailableReason = isExplicit
    ? explicitUnavailableReason || null
    : live.unavailableReason || null;
  const waitingForTurn = !isExplicit && boardTurn !== settings.whichPlay && !suggestion;

  return (
    <div
      data-brawl-purple-box="true"
      data-brawl-internal="true"
      role="status"
      aria-live="polite"
      className={
        compact
          ? 'w-full rounded-xl border border-purple-400/50 bg-[linear-gradient(155deg,rgba(67,20,122,0.55)_0%,rgba(24,10,48,0.92)_55%,rgba(12,7,26,0.96)_100%)] p-2.5 shadow-[inset_0_1px_0_rgba(233,213,255,0.2),0_0_24px_-10px_rgba(168,85,247,0.8)] transition-all duration-200'
          : `mx-auto mt-3 w-full ${maxWidthClass} rounded-2xl border border-purple-400/55 bg-[linear-gradient(155deg,rgba(76,29,149,0.52)_0%,rgba(27,12,56,0.95)_52%,rgba(11,7,24,0.98)_100%)] px-4 py-3 shadow-[inset_0_1px_0_rgba(233,213,255,0.24),0_12px_34px_-12px_rgba(124,58,237,0.82)] transition-all duration-200`
      }
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] font-extrabold uppercase tracking-[0.18em] text-purple-200">
          PIECE TO MOVE
        </span>
        <span className="truncate font-mono text-[10px] font-semibold text-purple-300/90 tabular-nums">
          {activeBot.name} · {formatBotRating(activeBot)}
        </span>
      </div>

      {isUnavailable && !suggestion ? (
        <div className="flex items-center gap-2 text-xs font-medium text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
          <span>{unavailableReason || 'Engine unavailable. Please try again.'}</span>
        </div>
      ) : waitingForTurn ? (
        <div className="text-xs font-medium text-purple-200/85">
          Waiting for {settings.whichPlay === 'w' ? 'White' : 'Black'}&apos;s turn
        </div>
      ) : isAnalyzing && !suggestion ? (
        <div className="flex items-center gap-2 text-xs font-semibold text-purple-100">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-300" />
          <span>Calculating best move...</span>
        </div>
      ) : suggestion ? (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <div className="flex min-w-0 items-baseline gap-2">
              <span
                data-brawl-piece-name="true"
                className={
                  compact
                    ? 'font-display text-base font-extrabold tracking-tight text-white'
                    : 'font-display text-xl font-extrabold tracking-tight text-white'
                }
              >
                {formatBrawlPieceName(suggestion.movedPiece)}
              </span>
              <span
                data-brawl-move-san="true"
                className="font-mono text-sm font-bold text-purple-200"
              >
                {suggestion.san}
              </span>
              {suggestion.promo && (
                <span className="font-mono text-[11px] font-semibold text-amber-200">
                  = {PROMO_NAMES[suggestion.promo]}
                </span>
              )}
            </div>
            <span className="shrink-0 font-mono text-xs font-bold text-sky-300 tabular-nums">
              {suggestion.evalLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-purple-300/35 bg-purple-950/65 px-2.5 py-1.5">
              <div className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-purple-300/85">
                FROM
              </div>
              <div
                data-brawl-from-sq="true"
                className="font-mono text-sm font-black uppercase tracking-wider text-white"
              >
                {suggestion.fromSquare.toUpperCase()}
              </div>
            </div>
            <div className="rounded-lg border border-purple-300/45 bg-violet-900/65 px-2.5 py-1.5">
              <div className="font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-purple-200/90">
                TO
              </div>
              <div
                data-brawl-to-sq="true"
                className="font-mono text-sm font-black uppercase tracking-wider text-white"
              >
                {suggestion.toSquare.toUpperCase()}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="text-xs text-purple-200/75">
          Ready · Analyzing current position
        </div>
      )}
    </div>
  );
}
