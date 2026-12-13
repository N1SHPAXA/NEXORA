import { ArrowLeftRight, Bot, Hand, Pause, Play, ShieldCheck, ShieldOff, Timer } from 'lucide-react';
import {
  formatControlledSideLabel,
  pauseAutonomousControl,
  requestBoardControl,
  requestSideChange,
  resumeAutonomousControl,
  revokeAutonomousControlPermission,
  takeBackBoardControl,
  useAutonomousBoardControl,
  type ControlState,
} from '../services/autonomousBoardController';

interface AutonomousControlBarProps {
  boardId: string;
  boardLabel: string;
  speedLabel: string;
  speedOptions?: ReadonlyArray<{ label: string; ms: number; active: boolean; onSelect: () => void }>;
  disabledReason?: string | null;
  compact?: boolean;
}

const STATE_META: Record<
  ControlState,
  { label: string; border: string; bg: string; text: string }
> = {
  USER_CONTROL: {
    label: 'USER CONTROL',
    border: 'border-white/15',
    bg: 'bg-[#070910]',
    text: 'text-slate-200',
  },
  SYSTEM_CONTROL: {
    label: 'SYSTEM CONTROL',
    border: 'border-emerald-400/45',
    bg: 'bg-emerald-500/12',
    text: 'text-emerald-200',
  },
  PAUSED: {
    label: 'PAUSED',
    border: 'border-amber-400/45',
    bg: 'bg-amber-500/12',
    text: 'text-amber-200',
  },
};

export function AutonomousControlBar({
  boardId,
  boardLabel,
  speedLabel,
  speedOptions,
  disabledReason = null,
  compact = false,
}: AutonomousControlBarProps) {
  const ctrl = useAutonomousBoardControl();

  const isThisBoardActive = ctrl.activeBoardId === boardId;
  const effectiveState: ControlState = isThisBoardActive ? ctrl.controlState : 'USER_CONTROL';
  const meta = STATE_META[effectiveState];
  const sideLabel = isThisBoardActive
    ? formatControlledSideLabel(ctrl.controlledSide)
    : 'Not Selected';

  const permissionLabel =
    ctrl.permission === 'granted'
      ? 'Granted'
      : ctrl.permission === 'denied'
        ? 'Denied'
        : 'Not Requested';

  function handleToggleControl() {
    if (disabledReason) return;
    if (effectiveState === 'SYSTEM_CONTROL' || effectiveState === 'PAUSED') {
      takeBackBoardControl(boardId);
      return;
    }
    requestBoardControl(boardId, boardLabel);
  }

  return (
    <div
      className={`rounded-xl border ${meta.border} ${meta.bg} ${
        compact ? 'p-2.5 space-y-2' : 'p-3 space-y-2.5'
      }`}
    >
      {/* Top Row: Controller State + Authorized Side + Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {effectiveState === 'SYSTEM_CONTROL' ? (
            <Bot className="h-4 w-4 text-emerald-300 shrink-0" />
          ) : effectiveState === 'PAUSED' ? (
            <Pause className="h-4 w-4 text-amber-300 shrink-0" />
          ) : (
            <Hand className="h-4 w-4 text-slate-300 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`font-mono text-[11px] font-extrabold tracking-wide ${meta.text}`}>
                {meta.label}
              </span>
              <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap">
                · {sideLabel} · Perm: {permissionLabel}
              </span>
            </div>
            <div className="text-[11px] text-slate-300 truncate">
              {disabledReason
                ? disabledReason
                : isThisBoardActive
                  ? ctrl.activityStatus
                  : 'User in manual control'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-cyan-300 tabular-nums px-1.5 py-0.5 rounded border border-white/10 bg-[#070910]">
            <Timer className="h-3 w-3" />
            <span>{speedLabel}</span>
          </span>

          <button
            type="button"
            disabled={Boolean(disabledReason)}
            onClick={handleToggleControl}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap transition-colors disabled:opacity-45 ${
              effectiveState === 'SYSTEM_CONTROL'
                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30'
                : effectiveState === 'PAUSED'
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                  : 'border-violet-400/45 bg-violet-500/20 text-white hover:bg-violet-500/30'
            }`}
          >
            {effectiveState === 'USER_CONTROL' ? 'Autonomous: Off' : 'Autonomous: On'}
          </button>
        </div>
      </div>

      {/* Optional Speed Strip */}
      {speedOptions && speedOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold mr-1">
            Speed
          </span>
          {speedOptions.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={opt.onSelect}
              className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums transition-colors ${
                opt.active
                  ? 'border-cyan-400 bg-cyan-500/20 text-white'
                  : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {/* Action Controls: Pause/Resume, Change Side, Take Back Control, Revoke */}
      {(effectiveState !== 'USER_CONTROL' || ctrl.permission !== 'unset') && (
        <div className="flex flex-wrap items-center gap-1.5">
          {effectiveState === 'SYSTEM_CONTROL' && (
            <button
              type="button"
              onClick={() => pauseAutonomousControl(boardId)}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1 text-[11px] font-bold text-amber-100 whitespace-nowrap"
            >
              <Pause className="h-3 w-3" />
              <span>Pause</span>
            </button>
          )}
          {effectiveState === 'PAUSED' && (
            <button
              type="button"
              onClick={() => resumeAutonomousControl(boardId, boardLabel)}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1 text-[11px] font-bold text-emerald-100 whitespace-nowrap"
            >
              <Play className="h-3 w-3 fill-emerald-200" />
              <span>Resume</span>
            </button>
          )}
          {effectiveState !== 'USER_CONTROL' && (
            <>
              <button
                type="button"
                disabled={Boolean(disabledReason)}
                onClick={() => requestSideChange(boardId, boardLabel)}
                className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-2.5 py-1 text-[11px] font-bold text-cyan-100 whitespace-nowrap disabled:opacity-45"
              >
                <ArrowLeftRight className="h-3 w-3" />
                <span>Change Side</span>
              </button>
              <button
                type="button"
                onClick={() => takeBackBoardControl(boardId)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-400/45 bg-rose-500/20 hover:bg-rose-500/30 px-2.5 py-1 text-[11px] font-bold text-rose-100 whitespace-nowrap"
              >
                <Hand className="h-3 w-3" />
                <span>Take Back Control</span>
              </button>
            </>
          )}
          {ctrl.permission === 'granted' && (
            <button
              type="button"
              onClick={() => revokeAutonomousControlPermission()}
              className="ml-auto inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#070910] hover:border-rose-400/40 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:text-rose-200 whitespace-nowrap"
            >
              <ShieldOff className="h-3 w-3" />
              <span>Revoke Permission</span>
            </button>
          )}
          {ctrl.permission === 'denied' && (
            <button
              type="button"
              onClick={() => {
                revokeAutonomousControlPermission();
                if (!disabledReason) requestBoardControl(boardId, boardLabel);
              }}
              className="ml-auto inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#070910] hover:border-violet-400/45 px-2 py-1 text-[10px] font-semibold text-slate-300 hover:text-white whitespace-nowrap"
            >
              <ShieldCheck className="h-3 w-3 text-violet-300" />
              <span>Ask Again</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
