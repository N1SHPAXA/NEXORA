import {
  Captions,
  MessageSquare,
  Mic,
  MicOff,
  Radio,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { BrawlAudioSettings } from '../../types/chess';

interface Props {
  settings: BrawlAudioSettings;
  whiteName: string;
  blackName: string;
  onChange: (patch: Partial<BrawlAudioSettings>) => void;
}

export function BrawlAudioMixer({ settings, whiteName, blackName, onChange }: Props) {
  const sliders: Array<{
    key: 'masterVolume' | 'voicesVolume' | 'sfxVolume' | 'ambienceVolume';
    label: string;
    value: number;
    disabled?: boolean;
  }> = [
    { key: 'masterVolume', label: 'Overall Volume', value: settings.masterVolume, disabled: settings.muted },
    {
      key: 'voicesVolume',
      label: 'Character Voices',
      value: settings.voicesVolume,
      disabled: settings.muted || !settings.voicesEnabled,
    },
    { key: 'sfxVolume', label: 'Chess Sound FX', value: settings.sfxVolume, disabled: settings.muted },
    {
      key: 'ambienceVolume',
      label: 'Arena Ambience',
      value: settings.ambienceVolume,
      disabled: settings.muted || !settings.ambienceEnabled,
    },
  ];

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0B0E18] p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-white">
          <Volume2 className="h-4 w-4 text-violet-400" />
          <span>Arena Audio &amp; Voice Controls</span>
        </div>
        <button
          type="button"
          onClick={() => onChange({ muted: !settings.muted })}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors ${
            settings.muted
              ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
              : 'border-white/15 bg-[#121728] text-slate-200 hover:border-white/30'
          }`}
        >
          {settings.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          <span>{settings.muted ? 'All Muted' : 'Mute All'}</span>
        </button>
      </div>

      {/* 4 Independent Volume Sliders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {sliders.map((s) => (
          <label
            key={s.key}
            className={`rounded-xl border border-white/10 bg-[#070910] px-3 py-2.5 space-y-1.5 ${
              s.disabled ? 'opacity-50' : ''
            }`}
          >
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-300">{s.label}</span>
              <span className="font-mono font-bold text-violet-300 tabular-nums">
                {Math.round(s.value * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(s.value * 100)}
              onChange={(e) => onChange({ [s.key]: Number(e.target.value) / 100 })}
              className="w-full accent-violet-500 cursor-pointer"
            />
          </label>
        ))}
      </div>

      {/* Feature & Per-Character Toggles */}
      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="button"
          onClick={() => onChange({ voicesEnabled: !settings.voicesEnabled })}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            settings.voicesEnabled
              ? 'border-violet-400/50 bg-violet-500/20 text-white'
              : 'border-white/10 bg-[#070910] text-slate-400'
          }`}
        >
          {settings.voicesEnabled ? <Mic className="h-3.5 w-3.5 text-violet-300" /> : <MicOff className="h-3.5 w-3.5" />}
          <span>Voices {settings.voicesEnabled ? 'On' : 'Off'}</span>
        </button>

        <button
          type="button"
          onClick={() => onChange({ chatEnabled: !settings.chatEnabled })}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            settings.chatEnabled
              ? 'border-cyan-400/50 bg-cyan-500/15 text-white'
              : 'border-white/10 bg-[#070910] text-slate-400'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5 text-cyan-300" />
          <span>AI Chat {settings.chatEnabled ? 'On' : 'Off'}</span>
        </button>

        <button
          type="button"
          onClick={() => onChange({ liveCommentaryEnabled: !settings.liveCommentaryEnabled })}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            settings.liveCommentaryEnabled
              ? 'border-amber-400/50 bg-amber-500/15 text-white'
              : 'border-white/10 bg-[#070910] text-slate-400'
          }`}
        >
          <Radio className="h-3.5 w-3.5 text-amber-300" />
          <span>Commentary {settings.liveCommentaryEnabled ? 'On' : 'Off'}</span>
        </button>

        <button
          type="button"
          onClick={() => onChange({ subtitlesEnabled: !settings.subtitlesEnabled })}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            settings.subtitlesEnabled
              ? 'border-emerald-400/50 bg-emerald-500/15 text-white'
              : 'border-white/10 bg-[#070910] text-slate-400'
          }`}
        >
          <Captions className="h-3.5 w-3.5 text-emerald-300" />
          <span>Subtitles {settings.subtitlesEnabled ? 'On' : 'Off'}</span>
        </button>

        <button
          type="button"
          onClick={() => onChange({ ambienceEnabled: !settings.ambienceEnabled })}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            settings.ambienceEnabled
              ? 'border-indigo-400/50 bg-indigo-500/15 text-white'
              : 'border-white/10 bg-[#070910] text-slate-400'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5 text-indigo-300" />
          <span>Ambience {settings.ambienceEnabled ? 'On' : 'Off'}</span>
        </button>
      </div>

      {/* Individual Character Mute */}
      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/10 text-[11px]">
        <span className="text-slate-400 font-semibold">Character Voice Channels:</span>
        <button
          type="button"
          onClick={() => onChange({ muteWhiteVoice: !settings.muteWhiteVoice })}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold whitespace-nowrap ${
            settings.muteWhiteVoice
              ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
              : 'border-white/15 bg-[#070910] text-slate-200'
          }`}
        >
          {settings.muteWhiteVoice ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3 text-slate-200" />}
          <span>{whiteName} (White) {settings.muteWhiteVoice ? 'Muted' : 'Active'}</span>
        </button>
        <button
          type="button"
          onClick={() => onChange({ muteBlackVoice: !settings.muteBlackVoice })}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold whitespace-nowrap ${
            settings.muteBlackVoice
              ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
              : 'border-white/15 bg-[#070910] text-slate-200'
          }`}
        >
          {settings.muteBlackVoice ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3 text-slate-200" />}
          <span>{blackName} (Black) {settings.muteBlackVoice ? 'Muted' : 'Active'}</span>
        </button>
      </div>
    </div>
  );
}
