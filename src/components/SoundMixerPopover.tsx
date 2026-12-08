import { useState } from 'react';
import { SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';

export function SoundMixerPopover() {
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(arcadeAudio.muted);
  const [volume, setVolume] = useState(Math.round(arcadeAudio.volume * 100));
  const [uiSounds, setUiSounds] = useState(arcadeAudio.uiSoundsEnabled);
  const [hoverSounds, setHoverSounds] = useState(arcadeAudio.hoverSoundsEnabled);

  function toggleOpen() {
    const next = !open;
    if (next) arcadeAudio.playMenuOpen();
    else arcadeAudio.playMenuClose();
    setOpen(next);
  }

  function updateVolume(val: number) {
    setVolume(val);
    arcadeAudio.volume = val / 100;
    if (val > 0 && muted) {
      arcadeAudio.muted = false;
      setMuted(false);
    }
    arcadeAudio.savePrefs();
  }

  function toggleMute() {
    const next = !muted;
    arcadeAudio.muted = next;
    setMuted(next);
    arcadeAudio.savePrefs();
    if (!next) arcadeAudio.playNotification();
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={toggleOpen}
        aria-label="Sound settings"
        className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#121827] hover:bg-white/10 px-2.5 py-2 text-xs font-semibold text-slate-200"
      >
        {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-cyan-400" />}
        <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400 hidden sm:inline" />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-64 rounded-2xl border border-white/15 bg-[#121827] p-4 shadow-2xl z-50 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-display text-sm font-bold text-white">Sound System</span>
            <button
              type="button"
              onClick={toggleMute}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                muted ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'
              }`}
            >
              {muted ? 'Muted' : 'Active'}
            </button>
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Master Volume</span>
              <span className="font-mono tabular-nums">{volume}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={volume}
              onChange={(e) => updateVolume(Number(e.target.value))}
              className="w-full accent-cyan-400"
            />
          </div>

          <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
            <span>Platform UI Sounds</span>
            <input
              type="checkbox"
              checked={uiSounds}
              onChange={(e) => {
                setUiSounds(e.target.checked);
                arcadeAudio.uiSoundsEnabled = e.target.checked;
                arcadeAudio.savePrefs();
                if (e.target.checked) arcadeAudio.playClick();
              }}
              className="accent-cyan-400"
            />
          </label>

          <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
            <span>Hover Interaction Ticks</span>
            <input
              type="checkbox"
              checked={hoverSounds}
              onChange={(e) => {
                setHoverSounds(e.target.checked);
                arcadeAudio.hoverSoundsEnabled = e.target.checked;
                arcadeAudio.savePrefs();
              }}
              className="accent-cyan-400"
            />
          </label>
        </div>
      )}
    </div>
  );
}
