import { useState } from 'react';
import {
  Crown,
  FlaskConical,
  Infinity as InfinityIcon,
  Palette,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { arcadeAudio } from '../../engine/arcadeAudio';
import { NexusChess } from '../../games/NexusChess';
import { saveChessPreferences, useChessPreferences } from '../../services/chessPreferences';
import type { ChessBotProfile, InfinitMatchConfig } from '../../types/chess';
import { BOARD_THEME_LIST } from './BoardThemes';

interface Props {
  isAuthed: boolean;
  selectedBot: ChessBotProfile | null;
  playerColor: 'w' | 'b';
  defaultPlayMode?: 'ai' | 'local';
  timeControlId: string;
  initialFen?: string | null;
  isExperimental?: boolean;
  customSetupLabel?: string | null;
  infinitConfig?: InfinitMatchConfig | null;
  onOpenCustomize: () => void;
  onOpenBots: () => void;
  onOpenCustomBoard: () => void;
  onAnalyzePgn: (pgn: string, title?: string) => void;
  onOpenInfinitAnalysis?: (pgnOrFen: string, title?: string) => void;
  onOpenChessModal?: (section?: 'overview' | 'infinit') => void;
  matchLaunchNonce?: number;
  onSelectBot?: (bot: ChessBotProfile | null) => void;
}

export function ChessVoidView({
  isAuthed,
  selectedBot,
  playerColor,
  defaultPlayMode,
  timeControlId,
  initialFen = null,
  isExperimental = false,
  customSetupLabel = null,
  infinitConfig = null,
  onOpenCustomize,
  onOpenBots,
  onOpenCustomBoard,
  onAnalyzePgn,
  onOpenInfinitAnalysis,
  onOpenChessModal,
  matchLaunchNonce = 0,
  onSelectBot,
}: Props) {
  const prefs = useChessPreferences();
  const [ambienceOn, setAmbienceOn] = useState(() => arcadeAudio.voidAmbienceEnabled);

  function toggleVoidAmbience() {
    const next = !ambienceOn;
    arcadeAudio.setVoidAmbience(next);
    setAmbienceOn(next);
  }

  return (
    <div className="animate-panel-enter relative overflow-hidden rounded-3xl border border-violet-400/25 bg-[#05070E] p-4 sm:p-6 shadow-[0_32px_80px_-24px_rgba(109,40,217,0.45)] space-y-5">
      {/* Atmospheric Void Glow Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_65%_50%_at_18%_12%,rgba(124,58,237,0.22),transparent_65%),radial-gradient(ellipse_60%_50%_at_85%_85%,rgba(6,182,212,0.16),transparent_65%)]"
      />

      {/* Void Arena Quick Bar */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0B0E1A]/90 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-400/35 bg-violet-500/15 text-violet-300">
            <Crown className="h-4 w-4" />
          </div>
          <div>
            <h1 className="font-display text-base sm:text-lg font-extrabold tracking-wide text-white">
              CHESS VOID ARENA
            </h1>
            <p className="text-[11px] text-slate-400">
              Distraction-free focus dimension · unlimited takebacks &amp; instant theme switching
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quick Board Theme Selector */}
          <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#070910] px-2.5 py-1.5 text-xs text-slate-300">
            <Palette className="h-3.5 w-3.5 text-violet-300" />
            <select
              value={prefs.boardTheme}
              onChange={(e) => {
                void saveChessPreferences(
                  { ...prefs, boardTheme: e.target.value as typeof prefs.boardTheme },
                  isAuthed
                );
              }}
              aria-label="Board theme"
              className="bg-transparent text-xs font-semibold text-white focus:outline-none"
            >
              {BOARD_THEME_LIST.map((t) => (
                <option key={t.id} value={t.id} className="bg-[#0B0E1A]">
                  {t.name}
                </option>
              ))}
            </select>
          </label>

          {/* Visual Effects Toggle */}
          <button
            type="button"
            onClick={() => {
              const nextEffects = !prefs.captureEffects;
              void saveChessPreferences(
                { ...prefs, captureEffects: nextEffects, moveAnimations: nextEffects },
                isAuthed
              );
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
              prefs.captureEffects
                ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
                : 'border-white/10 bg-[#070910] text-slate-400'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>FX {prefs.captureEffects ? 'On' : 'Off'}</span>
          </button>

          {/* Void Ambience Toggle */}
          <button
            type="button"
            onClick={toggleVoidAmbience}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
              ambienceOn
                ? 'border-violet-400/45 bg-violet-500/20 text-violet-200'
                : 'border-white/10 bg-[#070910] text-slate-400'
            }`}
          >
            {ambienceOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span>Void Audio {ambienceOn ? 'On' : 'Off'}</span>
          </button>

          {onOpenChessModal && (
            <button
              type="button"
              onClick={() => onOpenChessModal('infinit')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400/45 bg-[#05050A] hover:border-violet-300 px-3 py-1.5 text-xs font-bold text-violet-200"
            >
              <InfinityIcon className="h-3.5 w-3.5 text-violet-300" />
              <span>∞ INFINIT / AI Modal</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenCustomBoard}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#070910] hover:border-white/25 px-3 py-1.5 text-xs font-semibold text-slate-200"
          >
            <FlaskConical className="h-3.5 w-3.5 text-cyan-300" />
            <span>Custom Board</span>
          </button>
        </div>
      </div>

      {/* Live Void Chess Match */}
      <div className="relative z-10">
        <NexusChess
          key={`void-${matchLaunchNonce}-${playerColor}-${initialFen || 'std'}`}
          isAuthed={isAuthed}
          selectedBot={selectedBot}
          defaultPlayerColor={playerColor}
          defaultPlayMode={defaultPlayMode}
          defaultTimeControlId={timeControlId}
          autoStartBot={Boolean(selectedBot || initialFen)}
          initialFen={initialFen}
          isExperimental={isExperimental}
          customSetupLabel={customSetupLabel}
          voidFocusMode
          infinitConfig={infinitConfig}
          onOpenCustomize={onOpenCustomize}
          onOpenBots={onOpenBots}
          onOpenCustomBoard={onOpenCustomBoard}
          onAnalyzePgn={onAnalyzePgn}
          onOpenInfinitAnalysis={onOpenInfinitAnalysis}
          onSelectBot={onSelectBot}
        />
      </div>
    </div>
  );
}
