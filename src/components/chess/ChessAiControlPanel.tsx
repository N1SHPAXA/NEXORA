import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Timer,
  Zap,
} from 'lucide-react';
import { CHESS_BOTS, INFINIT_ENTITY, isInfinitBot } from '../../data/chessBots';
import {
  resolveSnipeeBot,
  sampleResponseBudget,
  type PhaseMetrics,
} from '../../engine/snipeePhaseEngine';
import type { ChessState } from '../../engine/chessEngine';
import {
  RESPONSE_TIME_PRESETS,
  resetChessAiControlSettings,
  updateChessAiControlSettings,
  useChessAiControlSettings,
  type PlayAsOption,
  type ResponsePresetSec,
  type SnipeeStageKey,
} from '../../services/chessAiControlSettings';
import {
  formatControlledSideLabel,
  pauseAutonomousControl,
  requestBoardControl,
  requestSideChange,
  resumeAutonomousControl,
  setAutonomousSpeedMs,
  takeBackBoardControl,
  useAutonomousBoardControl,
} from '../../services/autonomousBoardController';
import { AutonomousControlBar } from '../AutonomousControlBar';
import type { ChessBotProfile } from '../../types/chess';

export interface AiMoveTelemetry {
  san: string;
  uci?: string;
  elapsedMs: number;
  targetMs: number;
  maxMs: number;
  isRange: boolean;
  phase: SnipeeStageKey;
  botName: string;
  botRating: number;
  isInfinit: boolean;
  snipeeOverride: boolean;
  timedOut?: boolean;
  verified?: boolean;
}

export interface ActiveAiSearchInfo {
  targetMs: number;
  maxMs: number;
  isRange: boolean;
  phase: SnipeeStageKey;
  botName: string;
  stageLabel?: string;
}

interface ChessAiControlPanelProps {
  gameState: ChessState;
  plyCount: number;
  fallbackBot: ChessBotProfile;
  aiThinking: boolean;
  activeSearchInfo: ActiveAiSearchInfo | null;
  lastAiMove: AiMoveTelemetry | null;
  started: boolean;
  gameOver: boolean;
  isTurnAiSelected: boolean;
  onRequestManualAiStep: () => void;
  onTakeManualControl: () => void;
  onPauseAutoPlay?: () => void;
  boardId?: string;
  boardLabel?: string;
  defaultExpanded?: boolean;
}

const ALL_BOTS_FOR_SNIPEE: ChessBotProfile[] = [...CHESS_BOTS, INFINIT_ENTITY];

const PHASE_LABELS: Record<SnipeeStageKey, string> = {
  opening: 'Opening',
  middlegame: 'Middlegame',
  endgame: 'Endgame',
};

function formatMs(ms: number): string {
  if (ms < 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function ChessAiControlPanel({
  gameState,
  plyCount,
  fallbackBot,
  aiThinking,
  activeSearchInfo,
  lastAiMove,
  started,
  gameOver,
  isTurnAiSelected,
  onRequestManualAiStep,
  onTakeManualControl,
  onPauseAutoPlay,
  boardId = 'nexus-chess',
  boardLabel = 'NEXORA Chess',
  defaultExpanded = false,
}: ChessAiControlPanelProps) {
  const settings = useChessAiControlSettings();
  const autoCtrl = useAutonomousBoardControl();
  const [expanded, setExpanded] = useState(defaultExpanded);

  const isBoardAutoActive =
    autoCtrl.permission === 'granted' &&
    autoCtrl.activeBoardId === boardId &&
    (autoCtrl.controlState === 'SYSTEM_CONTROL' || autoCtrl.controlState === 'PAUSED');
  const isBoardAutoPaused = isBoardAutoActive && autoCtrl.controlState === 'PAUSED';

  const phaseResolution = useMemo(
    () => resolveSnipeeBot(gameState, plyCount, settings.snipee, fallbackBot),
    [gameState, plyCount, settings.snipee, fallbackBot]
  );

  const phaseMetrics: PhaseMetrics = phaseResolution.metrics;
  const previewBudget = useMemo(
    () => sampleResponseBudget(settings.responseTime, () => 0.5),
    [settings.responseTime]
  );

  const responseSummary =
    settings.responseTime.mode === 'custom_range'
      ? `${settings.responseTime.rangeMinSec}–${settings.responseTime.rangeMaxSec}s`
      : `${settings.responseTime.presetSec}s`;

  const effectivePlayAs = isBoardAutoActive
    ? autoCtrl.controlledSide || settings.playAs
    : settings.playAs;

  const playAsLabel = isBoardAutoActive
    ? formatControlledSideLabel(autoCtrl.controlledSide)
    : effectivePlayAs === 'white'
      ? 'White'
      : effectivePlayAs === 'black'
        ? 'Black'
        : 'Both';

  function handleSetPlayAs(playAs: PlayAsOption) {
    if (isBoardAutoActive) {
      if (autoCtrl.controlledSide === playAs) return;
      onPauseAutoPlay?.();
      requestSideChange(boardId, boardLabel);
      return;
    }
    updateChessAiControlSettings((prev) => ({
      ...prev,
      playAs,
    }));
  }

  function handleSelectPresetTime(sec: ResponsePresetSec) {
    const updated = updateChessAiControlSettings((prev) => ({
      ...prev,
      responseTime: {
        ...prev.responseTime,
        mode: 'preset',
        presetSec: sec,
      },
    }));
    setAutonomousSpeedMs(sampleResponseBudget(updated.responseTime, () => 0.5).targetMs);
  }

  function handleSelectCustomRangeMode() {
    const updated = updateChessAiControlSettings((prev) => ({
      ...prev,
      responseTime: {
        ...prev.responseTime,
        mode: 'custom_range',
      },
    }));
    setAutonomousSpeedMs(sampleResponseBudget(updated.responseTime, () => 0.5).targetMs);
  }

  function handleToggleAutoPlay() {
    if (isBoardAutoActive) {
      onTakeManualControl();
      takeBackBoardControl(boardId);
      return;
    }
    requestBoardControl(boardId, boardLabel);
  }

  function handlePauseResumeAutoPlay() {
    if (!isBoardAutoActive) return;
    if (!isBoardAutoPaused) {
      onPauseAutoPlay?.();
      pauseAutonomousControl(boardId);
    } else {
      resumeAutonomousControl(boardId, boardLabel);
    }
  }

  function handleStopAutoPlay() {
    onTakeManualControl();
    takeBackBoardControl(boardId);
  }

  function renderStageRow(stage: SnipeeStageKey) {
    const cfg = settings.snipee[stage];
    const isCurrentPhase = phaseMetrics.phase === stage;
    const pickedBot = ALL_BOTS_FOR_SNIPEE.find((b) => b.id === cfg.botId) || fallbackBot;

    return (
      <div
        key={stage}
        className={`rounded-lg border px-2.5 py-2 space-y-1.5 transition-colors ${
          settings.snipee.enabled && cfg.enabled && isCurrentPhase
            ? 'border-violet-400/50 bg-violet-500/12'
            : 'border-white/10 bg-[#070910]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) =>
                updateChessAiControlSettings((prev) => ({
                  ...prev,
                  snipee: {
                    ...prev.snipee,
                    [stage]: {
                      ...prev.snipee[stage],
                      enabled: e.target.checked,
                    },
                  },
                }))
              }
              aria-label={`Enable ${PHASE_LABELS[stage]} stage`}
              className="h-3.5 w-3.5 rounded border-white/25 bg-[#101320] accent-violet-500 shrink-0"
            />
            <span className="text-[11px] font-bold text-white whitespace-nowrap">
              {PHASE_LABELS[stage]}
            </span>
            {isCurrentPhase && (
              <span className="text-[10px] font-mono font-semibold text-cyan-300 whitespace-nowrap">
                · ACTIVE
              </span>
            )}
          </div>
          <span className="font-mono text-[10px] text-slate-400 tabular-nums whitespace-nowrap">
            {isInfinitBot(pickedBot) ? '∞ Unrated' : `~${pickedBot.rating}`}
          </span>
        </div>

        <select
          value={cfg.botId}
          disabled={!cfg.enabled}
          onChange={(e) =>
            updateChessAiControlSettings((prev) => ({
              ...prev,
              snipee: {
                ...prev.snipee,
                [stage]: {
                  ...prev.snipee[stage],
                  botId: e.target.value,
                },
              },
            }))
          }
          aria-label={`${PHASE_LABELS[stage]} engine selection`}
          className="w-full rounded-md border border-white/10 bg-[#101320] px-2 py-1 text-[11px] font-medium text-slate-100 focus:border-violet-400 focus:outline-none disabled:opacity-45"
        >
          {ALL_BOTS_FOR_SNIPEE.map((bot) => (
            <option key={bot.id} value={bot.id} className="bg-[#0B0E1A]">
              {bot.name} ({isInfinitBot(bot) ? '∞ Unrated' : `${bot.rating} · ${bot.tier}`})
            </option>
          ))}
        </select>

        {stage === 'opening' && (
          <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-slate-400">
            <span>Active moves</span>
            <div className="flex items-center gap-1 font-mono tabular-nums">
              <input
                type="number"
                min={1}
                max={20}
                value={settings.snipee.openingStartMove}
                onChange={(e) => {
                  const v = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                  updateChessAiControlSettings((prev) => ({
                    ...prev,
                    snipee: {
                      ...prev.snipee,
                      openingStartMove: v,
                      openingEndMove: Math.max(v, prev.snipee.openingEndMove),
                    },
                  }));
                }}
                aria-label="Opening start move"
                className="w-11 rounded border border-white/10 bg-[#101320] px-1.5 py-0.5 text-center text-white focus:border-violet-400 focus:outline-none"
              />
              <span>–</span>
              <input
                type="number"
                min={settings.snipee.openingStartMove}
                max={30}
                value={settings.snipee.openingEndMove}
                onChange={(e) => {
                  const v = Math.max(
                    settings.snipee.openingStartMove,
                    Math.min(30, Number(e.target.value) || settings.snipee.openingStartMove)
                  );
                  updateChessAiControlSettings((prev) => ({
                    ...prev,
                    snipee: {
                      ...prev.snipee,
                      openingEndMove: v,
                    },
                  }));
                }}
                aria-label="Opening end move"
                className="w-11 rounded border border-white/10 bg-[#101320] px-1.5 py-0.5 text-center text-white focus:border-violet-400 focus:outline-none"
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-violet-400/25 bg-[#0A0D17] p-3 space-y-2.5">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 min-w-0 text-left group"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-violet-300 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-extrabold tracking-wide text-white flex items-center gap-1.5">
              <span>CHESS AI CONTROL</span>
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              )}
            </div>
            <div className="text-[11px] text-slate-400 truncate font-mono tabular-nums">
              {playAsLabel} · {responseSummary} · SNIPEE {settings.snipee.enabled ? 'On' : 'Off'}
              {isBoardAutoActive
                ? isBoardAutoPaused
                  ? ' · Paused'
                  : ' · System Control'
                : ''}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {isBoardAutoActive ? (
            <>
              <button
                type="button"
                onClick={handlePauseResumeAutoPlay}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-1 text-[11px] font-bold text-amber-200 whitespace-nowrap"
              >
                {isBoardAutoPaused ? (
                  <>
                    <Play className="h-3 w-3 fill-amber-200" />
                    <span>Resume</span>
                  </>
                ) : (
                  <>
                    <Pause className="h-3 w-3" />
                    <span>Pause</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleStopAutoPlay}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/15 hover:bg-rose-500/25 px-2 py-1 text-[11px] font-bold text-rose-200 whitespace-nowrap"
                title="Take Back Control"
              >
                <Square className="h-3 w-3 fill-rose-300" />
                <span>Stop</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleToggleAutoPlay}
              className="inline-flex items-center gap-1 rounded-lg border border-violet-400/40 bg-violet-500/15 hover:bg-violet-500/25 px-2.5 py-1 text-[11px] font-bold text-violet-100 whitespace-nowrap"
            >
              <Zap className="h-3 w-3 text-cyan-300" />
              <span>Autonomous</span>
            </button>
          )}
        </div>
      </div>

      {/* Live AI Search / Last Move Actual Timing Strip */}
      {(aiThinking || lastAiMove) && (
        <div className="rounded-lg border border-white/10 bg-[#070910] px-2.5 py-1.5 text-[11px] space-y-0.5">
          {aiThinking && activeSearchInfo ? (
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-cyan-200 truncate">
                {activeSearchInfo.stageLabel || `${activeSearchInfo.botName} (${PHASE_LABELS[activeSearchInfo.phase]})`}
              </span>
              <span className="font-mono text-violet-300 tabular-nums whitespace-nowrap">
                Delay {(activeSearchInfo.targetMs / 1000).toFixed(2)}s
              </span>
            </div>
          ) : lastAiMove ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-200 truncate">
                Executed <strong className="font-mono text-white">{lastAiMove.san}</strong> ·{' '}
                <span className="text-slate-400">{lastAiMove.botName}</span>
              </span>
              <span className="font-mono text-emerald-300 tabular-nums whitespace-nowrap">
                {formatMs(lastAiMove.elapsedMs)} / {(lastAiMove.targetMs / 1000).toFixed(2)}s
                {lastAiMove.verified ? ' ✓' : ''}
              </span>
            </div>
          ) : null}
          {lastAiMove && !aiThinking && (
            <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono tabular-nums">
              <span>
                Phase: {PHASE_LABELS[lastAiMove.phase]}
                {lastAiMove.snipeeOverride ? ' (SNIPEE)' : ''}
              </span>
              <span>
                {lastAiMove.isInfinit ? '∞ UNRATED' : `${lastAiMove.botRating} ELO`}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Step AI Move button when Autonomous Control is paused or off */}
      {started &&
        !gameOver &&
        isTurnAiSelected &&
        !aiThinking &&
        (!isBoardAutoActive || isBoardAutoPaused) && (
          <button
            type="button"
            onClick={onRequestManualAiStep}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/25 py-1.5 text-[11px] font-bold text-cyan-100"
          >
            <Cpu className="h-3.5 w-3.5" />
            <span>Play AI Move Now ({phaseResolution.effectiveBot.name})</span>
          </button>
        )}

      {/* Expanded Compact Settings Body */}
      {expanded && (
        <div className="space-y-3 pt-1 border-t border-white/10">
          {/* 1. Play As */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold uppercase tracking-wider text-slate-400">Play As (AI Side)</span>
              <span className="text-slate-400 text-[10px]">
                {effectivePlayAs === 'white'
                  ? 'AI moves White only'
                  : effectivePlayAs === 'black'
                    ? 'AI moves Black only'
                    : 'AI can move both sides'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'white', label: 'White', dot: 'bg-slate-100' },
                  { id: 'black', label: 'Black', dot: 'bg-slate-800' },
                  { id: 'both', label: 'Both', dot: 'bg-gradient-to-r from-slate-100 to-slate-800' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSetPlayAs(opt.id)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg border py-1.5 px-2 text-[11px] font-bold transition-colors whitespace-nowrap ${
                    effectivePlayAs === opt.id
                      ? 'border-violet-400 bg-violet-500/20 text-white'
                      : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                  }`}
                >
                  <span className={`h-2.5 w-2.5 rounded-full ring-1 ring-white/40 ${opt.dot}`} />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 2. Response Time */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 font-bold uppercase tracking-wider text-slate-400">
                <Timer className="h-3 w-3 text-cyan-300" />
                <span>Response Time</span>
              </span>
              <span className="font-mono text-[10px] text-cyan-300 tabular-nums">
                Target {settings.responseTime.mode === 'custom_range'
                  ? `${settings.responseTime.rangeMinSec}–${settings.responseTime.rangeMaxSec}s`
                  : previewBudget.label}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {RESPONSE_TIME_PRESETS.map((sec) => {
                const active =
                  settings.responseTime.mode === 'preset' && settings.responseTime.presetSec === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => handleSelectPresetTime(sec)}
                    className={`rounded-lg border py-1 text-[11px] font-mono font-bold tabular-nums transition-colors ${
                      active
                        ? 'border-cyan-400 bg-cyan-500/20 text-white'
                        : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    {sec}s
                  </button>
                );
              })}
              <button
                type="button"
                onClick={handleSelectCustomRangeMode}
                className={`col-span-2 rounded-lg border py-1 text-[11px] font-bold transition-colors whitespace-nowrap ${
                  settings.responseTime.mode === 'custom_range'
                    ? 'border-cyan-400 bg-cyan-500/20 text-white'
                    : 'border-white/10 bg-[#070910] text-slate-300 hover:border-white/25'
                }`}
              >
                Custom Range
              </button>
            </div>

            {settings.responseTime.mode === 'custom_range' && (
              <div className="rounded-lg border border-white/10 bg-[#070910] p-2 space-y-1.5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-0.5 text-[10px] text-slate-400">
                    <span>Min (sec)</span>
                    <input
                      type="number"
                      min={0.25}
                      max={60}
                      step={0.25}
                      value={settings.responseTime.rangeMinSec}
                      onChange={(e) => {
                        const nextMin = Math.max(0.25, Math.min(60, Number(e.target.value) || 0.25));
                        const updated = updateChessAiControlSettings((prev) => ({
                          ...prev,
                          responseTime: {
                            ...prev.responseTime,
                            mode: 'custom_range',
                            rangeMinSec: nextMin,
                            rangeMaxSec: Math.max(nextMin, prev.responseTime.rangeMaxSec),
                          },
                        }));
                        setAutonomousSpeedMs(sampleResponseBudget(updated.responseTime, () => 0.5).targetMs);
                      }}
                      className="w-full rounded border border-white/15 bg-[#101320] px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                    />
                  </label>
                  <label className="block space-y-0.5 text-[10px] text-slate-400">
                    <span>Max (sec)</span>
                    <input
                      type="number"
                      min={settings.responseTime.rangeMinSec}
                      max={60}
                      step={0.25}
                      value={settings.responseTime.rangeMaxSec}
                      onChange={(e) => {
                        const nextMax = Math.max(
                          settings.responseTime.rangeMinSec,
                          Math.min(60, Number(e.target.value) || settings.responseTime.rangeMinSec)
                        );
                        const updated = updateChessAiControlSettings((prev) => ({
                          ...prev,
                          responseTime: {
                            ...prev.responseTime,
                            mode: 'custom_range',
                            rangeMaxSec: nextMax,
                          },
                        }));
                        setAutonomousSpeedMs(sampleResponseBudget(updated.responseTime, () => 0.5).targetMs);
                      }}
                      className="w-full rounded border border-white/15 bg-[#101320] px-2 py-1 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                    />
                  </label>
                </div>
                <p className="text-[10px] text-slate-400">
                  Random target per move inside {settings.responseTime.rangeMinSec}–
                  {settings.responseTime.rangeMaxSec}s. Best provisional move plays at deadline.
                </p>
              </div>
            )}
          </div>

          {/* 3. SNIPEE – Game Phase Engine Selection */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-violet-300" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-white">
                  SNIPEE Phase Engines
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  updateChessAiControlSettings((prev) => ({
                    ...prev,
                    snipee: {
                      ...prev.snipee,
                      enabled: !prev.snipee.enabled,
                    },
                  }))
                }
                className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider transition-colors ${
                  settings.snipee.enabled
                    ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                    : 'border-white/15 bg-[#070910] text-slate-400'
                }`}
              >
                {settings.snipee.enabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            <div className="flex items-center justify-between text-[10px] text-slate-400 px-0.5">
              <span>
                Detected: <strong className="text-slate-200">{PHASE_LABELS[phaseMetrics.phase]}</strong>{' '}
                (Move {phaseMetrics.fullMoveNumber})
              </span>
              <span className="truncate max-w-[150px] text-violet-300 font-semibold">
                {phaseResolution.effectiveBot.name}
              </span>
            </div>

            <div className="space-y-1.5">
              {renderStageRow('opening')}
              {renderStageRow('middlegame')}
              {renderStageRow('endgame')}
            </div>

            <p className="text-[10px] text-slate-500 leading-snug">
              Ratings are illustrative presets. Stages transition smoothly mid-match without resetting.
            </p>
          </div>

          {/* 4. Autonomous Board Control + Reset Controls */}
          <div className="pt-2 border-t border-white/10 space-y-2">
            <AutonomousControlBar
              boardId={boardId}
              boardLabel={boardLabel}
              speedLabel={responseSummary}
              disabledReason={gameOver ? 'Match finished' : null}
              compact
            />

            {isBoardAutoActive && (
              <button
                type="button"
                onClick={() => {
                  onPauseAutoPlay?.();
                  requestSideChange(boardId, boardLabel);
                }}
                className="w-full rounded-lg border border-cyan-400/35 bg-cyan-500/12 hover:bg-cyan-500/20 py-1.5 px-2 text-[11px] font-bold text-cyan-100"
              >
                Change Controlled Side ({formatControlledSideLabel(autoCtrl.controlledSide)})
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                const fresh = resetChessAiControlSettings();
                setAutonomousSpeedMs(sampleResponseBudget(fresh.responseTime, () => 0.5).targetMs);
                takeBackBoardControl(boardId);
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#070910] hover:border-white/25 py-1.5 text-[11px] font-semibold text-slate-300"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset AI Settings</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
