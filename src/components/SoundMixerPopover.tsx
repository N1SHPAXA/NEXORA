import { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, Volume2, VolumeX } from 'lucide-react';
import { arcadeAudio } from '../engine/arcadeAudio';

export function SoundMixerPopover() {
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(arcadeAudio.muted);
  const [volume, setVolume] = useState(Math.round(arcadeAudio.volume * 100));
  const [uiSounds, setUiSounds] = useState(arcadeAudio.uiSoundsEnabled);
  const [hoverSounds, setHoverSounds] = useState(arcadeAudio.hoverSoundsEnabled);
  const [voidAmbience, setVoidAmbience] = useState(arcadeAudio.voidAmbienceEnabled);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        arcadeAudio.playMenuClose();
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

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
    if (!next) {
      arcadeAudio.playNotification();
      if (arcadeAudio.voidAmbienceEnabled) arcadeAudio.startVoidAmbience();
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-label="Sound settings"
        className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
          open
            ? 'border-violet-400/50 bg-violet-500/15 text-white'
            : 'border-white/10 bg-[#101320] text-slate-200 hover:border-white/25 hover:bg-white/10'
        }`}
      >
        {muted ? (
          <VolumeX className="h-4 w-4 text-rose-400" />
        ) : (
          <Volume2 className="h-4 w-4 text-indigo-400" />
        )}
        <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400 hidden sm:inline" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Sound settings"
          className="animate-modal-enter absolute right-0 mt-2 w-64 rounded-2xl border border-violet-400/20 bg-[#101320]/95 backdrop-blur-xl p-4 shadow-[0_20px_45px_-12px_rgba(0,0,0,0.8)] z-50 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="font-display text-sm font-bold text-white">Sound System</span>
            <button
              type="button"
              onClick={toggleMute}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                muted
                  ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                  : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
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
              className="w-full accent-violet-500 cursor-pointer"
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
              className="accent-violet-500"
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
              className="accent-violet-500"
            />
          </label>

          <label className="flex items-center justify-between text-xs text-violet-200 cursor-pointer">
            <span>Chess Void Ambience</span>
            <input
              type="checkbox"
              checked={voidAmbience}
              onChange={(e) => {
                setVoidAmbience(e.target.checked);
                arcadeAudio.setVoidAmbience(e.target.checked);
              }}
              className="accent-violet-500"
            />
          </label>
        </div>
      )}
    </div>
  );
}

