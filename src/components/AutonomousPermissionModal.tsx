import { useEffect, useState } from 'react';
import { Bot, ShieldAlert, X } from 'lucide-react';
import {
  respondToControlPermission,
  useAutonomousBoardControl,
  type ControlledSide,
  type SessionRememberPreference,
} from '../services/autonomousBoardController';

const SIDE_OPTIONS: ReadonlyArray<{
  id: ControlledSide;
  title: string;
  description: string;
  swatchClass: string;
}> = [
  {
    id: 'white',
    title: 'Play White',
    description: 'System controls White only. Black stays under user or opponent control.',
    swatchClass: 'bg-slate-100 border-white/70',
  },
  {
    id: 'black',
    title: 'Play Black',
    description: 'System controls Black only. White stays under user or opponent control.',
    swatchClass: 'bg-slate-900 border-white/40',
  },
  {
    id: 'both',
    title: 'Play Both',
    description: 'System controls both sides and plays the entire match autonomously.',
    swatchClass: 'bg-gradient-to-r from-slate-100 to-slate-900 border-violet-300/70',
  },
];

export function AutonomousPermissionModal() {
  const ctrl = useAutonomousBoardControl();
  const [selectedPref, setSelectedPref] = useState<SessionRememberPreference>(ctrl.sessionPreference);
  const [selectedSide, setSelectedSide] = useState<ControlledSide | null>(
    ctrl.pendingPromptRequestedSide ?? null
  );

  useEffect(() => {
    setSelectedPref(ctrl.sessionPreference);
    setSelectedSide(ctrl.pendingPromptRequestedSide ?? null);
  }, [ctrl.sessionPreference, ctrl.pendingPromptBoardId, ctrl.pendingPromptRequestedSide]);

  if (!ctrl.pendingPromptBoardId) return null;

  const isBrawlBoard = ctrl.pendingPromptBoardId === 'nexus-brawl';
  const sideQuestion = isBrawlBoard
    ? 'Which side should the system play?'
    : 'Which side should the system control?';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="nexus-autonomous-perm-title"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-md rounded-2xl border border-violet-400/35 bg-[#0C0F1C] p-5 shadow-[0_28px_80px_-16px_rgba(124,58,237,0.55)] space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-500/15 text-amber-300 shrink-0">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="nexus-autonomous-perm-title"
                className="font-display text-base font-extrabold text-white"
              >
                May I take over the board?
              </h2>
              <p className="text-[11px] text-slate-400">
                {ctrl.pendingPromptBoardLabel || 'NEXORA Board'} · Autonomous System Control
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Not now"
            onClick={() => respondToControlPermission('not_now', selectedPref, null)}
            className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Strict Explicit Side Selection (Never pre-selected automatically) */}
        <div className="space-y-2" role="radiogroup" aria-label={sideQuestion}>
          <div className="text-xs font-bold text-slate-200">{sideQuestion}</div>
          {SIDE_OPTIONS.map((opt) => {
            const active = selectedSide === opt.id;
            const brawlTitle =
              opt.id === 'white'
                ? 'WHITE — System plays White only.'
                : opt.id === 'black'
                  ? 'BLACK — System plays Black only.'
                  : 'BOTH — System plays both sides.';
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-autonomous-side={opt.id}
                onClick={() => setSelectedSide(opt.id)}
                className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors flex items-start gap-2.5 ${
                  active
                    ? 'border-emerald-400 bg-emerald-500/15 text-white shadow-[0_0_20px_-8px_rgba(16,185,129,0.65)]'
                    : 'border-white/10 bg-[#070910] text-slate-200 hover:border-violet-400/50'
                }`}
              >
                <span className={`mt-1 h-3.5 w-3.5 rounded-full border shrink-0 ${opt.swatchClass}`} />
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-white">
                    {isBrawlBoard ? brawlTitle : opt.title}
                  </div>
                  {!isBrawlBoard && (
                    <div className="text-[11px] text-slate-400 leading-snug">{opt.description}</div>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <div className="rounded-xl border border-white/10 bg-[#070910] p-3 text-xs text-slate-300 space-y-1 leading-relaxed">
          <p className="flex items-center gap-1.5 font-semibold text-white">
            <Bot className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
            <span>Autonomous Engine Isolation</span>
          </p>
          <p className="text-[11px] text-slate-400">
            The system calculates and plays only the authorized side internally without revealing unsolicited best moves. Use <strong className="text-slate-200">Pause</strong> or <strong className="text-slate-200">Take Back Control</strong> anytime.
          </p>
        </div>

        <div className="space-y-1.5">
          <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Session Permission Preference
          </span>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'this_session', label: 'This Session' },
                { id: 'ask_each_time', label: 'Ask Each Time' },
                { id: 'persistent', label: 'Remember Always' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedPref(opt.id)}
                className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  selectedPref === opt.id
                    ? 'border-violet-400 bg-violet-500/20 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-400 hover:border-white/25 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={!selectedSide}
            onClick={() => respondToControlPermission('grant', selectedPref, selectedSide)}
            className="flex-1 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-emerald-500/25 disabled:text-slate-400 disabled:cursor-not-allowed py-2 px-3 text-xs font-extrabold text-slate-950 whitespace-nowrap transition-colors"
          >
            {selectedSide ? `Grant Control` : 'Select a Side First'}
          </button>
          <button
            type="button"
            onClick={() => respondToControlPermission('deny', selectedPref, null)}
            className="rounded-xl border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 py-2 px-3 text-xs font-bold text-rose-200 whitespace-nowrap"
          >
            Deny
          </button>
          <button
            type="button"
            onClick={() => respondToControlPermission('not_now', selectedPref, null)}
            className="rounded-xl border border-white/15 bg-[#101320] hover:bg-white/10 py-2 px-3 text-xs font-semibold text-slate-200 whitespace-nowrap"
          >
            Not Now
          </button>
        </div>
      </div>
    </div>
  );
}
