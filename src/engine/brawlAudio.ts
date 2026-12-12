import type { BrawlAudioSettings, BrawlVoiceHierarchy } from '../types/chess';
import { getBrawlCharacterIdentity } from '../data/brawlPersonalities';
import type { ChessBotProfile } from '../types/chess';

const DEFAULT_AUDIO_SETTINGS: BrawlAudioSettings = {
  masterVolume: 0.78,
  voicesVolume: 0.9,
  sfxVolume: 0.75,
  ambienceVolume: 0.42,
  muted: false,
  voicesEnabled: true,
  chatEnabled: true,
  subtitlesEnabled: true,
  liveCommentaryEnabled: true,
  ambienceEnabled: true,
  muteWhiteVoice: false,
  muteBlackVoice: false,
};

interface QueuedVoiceClip {
  audioUrl: string;
  speakerColor: 'w' | 'b';
  messageId: string;
  onStart?: () => void;
  onEnd?: () => void;
}

class BrawlAudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;

  private ambienceNodes: {
    osc1: OscillatorNode;
    osc2: OscillatorNode;
    sub: OscillatorNode;
    lfo: OscillatorNode;
    filter: BiquadFilterNode;
  } | null = null;

  private settings: BrawlAudioSettings = { ...DEFAULT_AUDIO_SETTINGS };

  private voiceQueue: QueuedVoiceClip[] = [];
  private currentAudioEl: HTMLAudioElement | null = null;
  private currentSourceNode: MediaElementAudioSourceNode | null = null;
  private isPlayingVoice = false;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem('nexus_brawl_audio_v1');
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<BrawlAudioSettings>;
          this.settings = { ...DEFAULT_AUDIO_SETTINGS, ...parsed };
        }
      } catch {
        // ignore storage errors
      }
    }
  }

  public getSettings(): BrawlAudioSettings {
    return { ...this.settings };
  }

  public updateSettings(patch: Partial<BrawlAudioSettings>): BrawlAudioSettings {
    this.settings = {
      ...this.settings,
      ...patch,
      masterVolume: Math.max(0, Math.min(1, patch.masterVolume ?? this.settings.masterVolume)),
      voicesVolume: Math.max(0, Math.min(1, patch.voicesVolume ?? this.settings.voicesVolume)),
      sfxVolume: Math.max(0, Math.min(1, patch.sfxVolume ?? this.settings.sfxVolume)),
      ambienceVolume: Math.max(0, Math.min(1, patch.ambienceVolume ?? this.settings.ambienceVolume)),
    };

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('nexus_brawl_audio_v1', JSON.stringify(this.settings));
      } catch {
        // ignore
      }
    }

    this.syncGains();
    if (!this.settings.ambienceEnabled || this.settings.muted) {
      this.stopAmbience();
    }
    if (!this.settings.voicesEnabled || this.settings.muted) {
      this.stopAllVoices();
    } else if (this.currentAudioEl && this.isPlayingVoice) {
      // Check if current speaker was individually muted
      this.syncCurrentVoiceMute();
    }
    return this.getSettings();
  }

  public unlockFromGesture() {
    this.ensureGraph();
  }

  private ensureGraph(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.ambienceGain = this.ctx.createGain();
      this.voiceGain = this.ctx.createGain();

      this.sfxGain.connect(this.masterGain);
      this.ambienceGain.connect(this.masterGain);
      this.voiceGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.syncGains();
    return this.ctx;
  }

  private syncGains() {
    if (!this.ctx || !this.masterGain || !this.sfxGain || !this.ambienceGain || !this.voiceGain) return;
    const now = this.ctx.currentTime;
    const master = this.settings.muted ? 0.0001 : Math.max(0.0001, this.settings.masterVolume);
    const sfx = Math.max(0.0001, this.settings.sfxVolume);
    const amb = this.settings.ambienceEnabled ? Math.max(0.0001, this.settings.ambienceVolume * 0.14) : 0.0001;
    const voice = this.settings.voicesEnabled ? Math.max(0.0001, this.settings.voicesVolume) : 0.0001;

    this.masterGain.gain.setTargetAtTime(master, now, 0.04);
    this.sfxGain.gain.setTargetAtTime(sfx, now, 0.04);
    this.ambienceGain.gain.setTargetAtTime(amb, now, 0.12);
    this.voiceGain.gain.setTargetAtTime(voice, now, 0.04);
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    level: number,
    delaySec = 0
  ) {
    if (this.settings.muted || this.settings.sfxVolume <= 0.01 || this.settings.masterVolume <= 0.01) return;
    const ctx = this.ensureGraph();
    if (!ctx || !this.sfxGain) return;

    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(32, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(32, freqEnd), now + durationSec);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.001, level * 0.3), now + Math.min(0.015, durationSec * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  private playNoise(durationSec: number, level: number, filterHz: number, delaySec = 0) {
    if (this.settings.muted || this.settings.sfxVolume <= 0.01 || this.settings.masterVolume <= 0.01) return;
    const ctx = this.ensureGraph();
    if (!ctx || !this.sfxGain) return;

    const count = Math.max(128, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, count, ctx.sampleRate);
    const ch = buffer.getChannelData(0);
    for (let i = 0; i < count; i++) {
      ch[i] = (Math.random() * 2 - 1) * (1 - i / count);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterHz;
    filter.Q.value = 1.2;

    const gain = ctx.createGain();
    const now = ctx.currentTime + delaySec;
    gain.gain.setValueAtTime(Math.max(0.001, level * 0.26), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
  }

  // ============== TIER-ADAPTIVE ARENA SFX ==============

  public playMove(hierarchy: BrawlVoiceHierarchy = 'intermediate') {
    if (hierarchy === 'infinit') {
      this.playTone(138, 72, 0.085, 'sine', 0.72);
      this.playNoise(0.028, 0.32, 540);
      return;
    }
    if (hierarchy === 'grandmaster') {
      this.playTone(165, 88, 0.075, 'triangle', 0.68);
      this.playNoise(0.032, 0.36, 620);
      return;
    }
    if (hierarchy === 'beginner') {
      this.playTone(290, 165, 0.055, 'triangle', 0.56);
      this.playNoise(0.03, 0.38, 960);
      return;
    }
    this.playTone(215, 118, 0.065, 'triangle', 0.64);
    this.playNoise(0.032, 0.42, 760);
  }

  public playCapture(hierarchy: BrawlVoiceHierarchy = 'intermediate') {
    if (hierarchy === 'infinit') {
      this.playTone(185, 58, 0.14, 'sawtooth', 0.75);
      this.playTone(370, 140, 0.11, 'sine', 0.45, 0.01);
      this.playNoise(0.065, 0.65, 880);
      return;
    }
    if (hierarchy === 'grandmaster') {
      this.playTone(240, 72, 0.12, 'sawtooth', 0.72);
      this.playNoise(0.06, 0.62, 1050);
      return;
    }
    this.playTone(340, 115, 0.09, 'sawtooth', 0.62);
    this.playNoise(0.05, 0.6, 1380);
  }

  public playCastle(hierarchy: BrawlVoiceHierarchy = 'intermediate') {
    this.playMove(hierarchy);
    this.playTone(hierarchy === 'infinit' ? 160 : 250, 120, 0.07, 'triangle', 0.55, 0.07);
  }

  public playCheck(hierarchy: BrawlVoiceHierarchy = 'intermediate') {
    if (hierarchy === 'infinit') {
      this.playTone(220, 146.83, 0.22, 'sawtooth', 0.52);
      this.playTone(440, 293.66, 0.24, 'sine', 0.48, 0.04);
      return;
    }
    this.playTone(740, 587.33, 0.13, 'triangle', 0.72);
    this.playTone(880, 698.46, 0.14, 'sine', 0.52, 0.07);
  }

  public playBattleStart(hasInfinit: boolean) {
    if (hasInfinit) {
      [73.42, 110, 146.83, 220].forEach((f, idx) => {
        this.playTone(f, f * 1.02, 0.28, idx === 0 ? 'sine' : 'triangle', 0.56, idx * 0.08);
      });
      return;
    }
    [220, 277.18, 329.63, 440].forEach((f, idx) => {
      this.playTone(f, f * 1.015, 0.14, 'triangle', 0.55, idx * 0.06);
    });
  }

  public playCheckmate(winnerHierarchy: BrawlVoiceHierarchy = 'grandmaster') {
    if (winnerHierarchy === 'infinit') {
      [73.42, 110, 146.83, 220, 293.66].forEach((f, idx) => {
        this.playTone(f, f, 0.38, idx < 2 ? 'sine' : 'triangle', 0.65, idx * 0.09);
      });
      return;
    }
    if (winnerHierarchy === 'grandmaster') {
      [146.83, 220, 293.66, 440].forEach((f, idx) => {
        this.playTone(f, f * 1.01, 0.26, 'triangle', 0.68, idx * 0.09);
      });
      return;
    }
    [392, 493.88, 587.33, 783.99].forEach((f, idx) => {
      this.playTone(f, f * 1.02, 0.2, 'triangle', 0.68, idx * 0.08);
    });
  }

  public playVictory() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      this.playTone(f, f * 1.02, 0.18, 'triangle', 0.66, idx * 0.08);
    });
  }

  public playDefeat() {
    this.playTone(293.66, 196, 0.22, 'triangle', 0.58);
    this.playTone(196, 130.81, 0.28, 'sine', 0.52, 0.14);
  }

  public playDraw() {
    this.playTone(392, 392, 0.16, 'sine', 0.48);
    this.playTone(349.23, 349.23, 0.2, 'sine', 0.44, 0.14);
  }

  public playTournamentAnnounce() {
    [261.63, 329.63, 392, 523.25].forEach((f, idx) => {
      this.playTone(f, f * 1.01, 0.2, 'triangle', 0.62, idx * 0.075);
    });
  }

  public playThinkingCue(bot: ChessBotProfile | null | undefined) {
    const id = getBrawlCharacterIdentity(bot);
    if (id.voiceHierarchy === 'infinit') {
      this.playTone(id.chimeBaseHz, id.chimeBaseHz * 1.5, 0.15, 'sine', 0.24);
      return;
    }
    this.playTone(id.chimeBaseHz, id.chimeBaseHz * 1.08, 0.065, id.chimeTimbre, 0.2);
  }

  // ============== THINKING AMBIENCE ==============

  public startAmbience(hasInfinit = false) {
    if (this.settings.muted || !this.settings.ambienceEnabled || this.ambienceNodes) return;
    const ctx = this.ensureGraph();
    if (!ctx || !this.ambienceGain) return;

    try {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();

      osc1.type = 'sine';
      osc1.frequency.value = hasInfinit ? 55 : 65.41;
      osc2.type = 'triangle';
      osc2.frequency.value = hasInfinit ? 82.41 : 98;
      sub.type = 'sine';
      sub.frequency.value = hasInfinit ? 36.71 : 49;

      filter.type = 'lowpass';
      filter.frequency.value = hasInfinit ? 185 : 230;
      filter.Q.value = 1.6;

      lfo.type = 'sine';
      lfo.frequency.value = 0.11;
      lfoGain.gain.value = 48;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      osc1.connect(filter);
      osc2.connect(filter);
      sub.connect(filter);
      filter.connect(this.ambienceGain);

      osc1.start();
      osc2.start();
      sub.start();
      lfo.start();

      this.ambienceNodes = { osc1, osc2, sub, lfo, filter };
    } catch {
      // ignore Web Audio creation failures
    }
  }

  public stopAmbience() {
    if (!this.ambienceNodes) return;
    const n = this.ambienceNodes;
    this.ambienceNodes = null;
    try {
      n.osc1.stop();
      n.osc2.stop();
      n.sub.stop();
      n.lfo.stop();
      n.osc1.disconnect();
      n.osc2.disconnect();
      n.sub.disconnect();
      n.lfo.disconnect();
      n.filter.disconnect();
    } catch {
      // ignore
    }
  }

  // ============== SEQUENTIAL VOICE QUEUE ==============

  private isSpeakerMuted(color: 'w' | 'b'): boolean {
    if (this.settings.muted || !this.settings.voicesEnabled) return true;
    if (color === 'w' && this.settings.muteWhiteVoice) return true;
    if (color === 'b' && this.settings.muteBlackVoice) return true;
    return false;
  }

  private currentSpeakerColor: 'w' | 'b' | null = null;

  private syncCurrentVoiceMute() {
    if (!this.currentAudioEl || !this.currentSpeakerColor) return;
    if (this.isSpeakerMuted(this.currentSpeakerColor)) {
      this.currentAudioEl.muted = true;
    } else {
      this.currentAudioEl.muted = false;
    }
  }

  public enqueueVoiceClip(clip: QueuedVoiceClip) {
    if (this.isSpeakerMuted(clip.speakerColor)) return;
    // Prevent backlog buildup: keep at most 2 queued lines
    if (this.voiceQueue.length >= 2) {
      this.voiceQueue.shift();
    }
    this.voiceQueue.push(clip);
    if (!this.isPlayingVoice) {
      void this.drainVoiceQueue();
    }
  }

  public playImmediateVoiceClip(clip: QueuedVoiceClip) {
    this.stopAllVoices();
    this.voiceQueue.push(clip);
    void this.drainVoiceQueue();
  }

  public stopAllVoices() {
    this.voiceQueue = [];
    this.isPlayingVoice = false;
    this.currentSpeakerColor = null;
    if (this.currentSourceNode) {
      try {
        this.currentSourceNode.disconnect();
      } catch {
        // ignore
      }
      this.currentSourceNode = null;
    }
    if (this.currentAudioEl) {
      try {
        this.currentAudioEl.pause();
        this.currentAudioEl.currentTime = 0;
        this.currentAudioEl.onended = null;
        this.currentAudioEl.onerror = null;
      } catch {
        // ignore
      }
      this.currentAudioEl = null;
    }
  }

  private async drainVoiceQueue() {
    if (this.isPlayingVoice) return;
    const next = this.voiceQueue.shift();
    if (!next) return;

    if (this.isSpeakerMuted(next.speakerColor)) {
      void this.drainVoiceQueue();
      return;
    }

    this.isPlayingVoice = true;
    this.currentSpeakerColor = next.speakerColor;
    next.onStart?.();

    const finishClip = () => {
      if (this.currentSourceNode) {
        try {
          this.currentSourceNode.disconnect();
        } catch {
          // ignore
        }
        this.currentSourceNode = null;
      }
      this.currentAudioEl = null;
      this.currentSpeakerColor = null;
      this.isPlayingVoice = false;
      next.onEnd?.();
      if (this.voiceQueue.length > 0) {
        void this.drainVoiceQueue();
      }
    };

    try {
      const audio = new Audio(next.audioUrl);
      this.currentAudioEl = audio;

      const ctx = this.ensureGraph();
      if (ctx && this.voiceGain) {
        try {
          const src = ctx.createMediaElementSource(audio);
          src.connect(this.voiceGain);
          this.currentSourceNode = src;
          audio.volume = 1;
        } catch {
          audio.volume = Math.max(
            0,
            Math.min(1, this.settings.masterVolume * this.settings.voicesVolume)
          );
        }
      } else {
        audio.volume = Math.max(
          0,
          Math.min(1, this.settings.masterVolume * this.settings.voicesVolume)
        );
      }

      audio.muted = this.isSpeakerMuted(next.speakerColor);
      audio.onended = finishClip;
      audio.onerror = finishClip;

      await audio.play();
    } catch {
      finishClip();
    }
  }
}

export const brawlAudio = new BrawlAudioManager();
