class ArcadeAudioEngine {
  private ctx: AudioContext | null = null;
  public muted = false;
  public uiSoundsEnabled = true;
  public hoverSoundsEnabled = true;
  public voidAmbienceEnabled = false;
  public volume = 0.34;
  private lastHoverAt = 0;
  private voidNodes: {
    osc1: OscillatorNode;
    osc2: OscillatorNode;
    lfo: OscillatorNode;
    master: GainNode;
  } | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem('nexus_sound_prefs');
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<{
            muted: boolean;
            uiSoundsEnabled: boolean;
            hoverSoundsEnabled: boolean;
            voidAmbienceEnabled: boolean;
            volume: number;
          }>;
          if (typeof parsed.muted === 'boolean') this.muted = parsed.muted;
          if (typeof parsed.uiSoundsEnabled === 'boolean')
            this.uiSoundsEnabled = parsed.uiSoundsEnabled;
          if (typeof parsed.hoverSoundsEnabled === 'boolean')
            this.hoverSoundsEnabled = parsed.hoverSoundsEnabled;
          if (typeof parsed.voidAmbienceEnabled === 'boolean')
            this.voidAmbienceEnabled = parsed.voidAmbienceEnabled;
          if (typeof parsed.volume === 'number')
            this.volume = Math.max(0, Math.min(1, parsed.volume));
        }
      } catch {
        // ignore storage errors
      }
    }
  }

  public savePrefs() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        'nexus_sound_prefs',
        JSON.stringify({
          muted: this.muted,
          uiSoundsEnabled: this.uiSoundsEnabled,
          hoverSoundsEnabled: this.hoverSoundsEnabled,
          voidAmbienceEnabled: this.voidAmbienceEnabled,
          volume: this.volume,
        })
      );
    } catch {
      // ignore
    }
    this.syncVoidAmbienceVolume();
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.volume <= 0.005 || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public syncVoidAmbienceVolume() {
    if (!this.ctx || !this.voidNodes) return;
    const target =
      this.muted || !this.voidAmbienceEnabled ? 0.0001 : Math.max(0.008, this.volume * 0.085);
    this.voidNodes.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
    if (!this.voidAmbienceEnabled || this.muted) {
      this.stopVoidAmbience();
    }
  }

  public startVoidAmbience() {
    if (this.muted || !this.voidAmbienceEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || this.voidNodes) return;

    try {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const master = ctx.createGain();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();

      osc1.type = 'sine';
      osc1.frequency.value = 55;
      osc2.type = 'triangle';
      osc2.frequency.value = 82.41;

      filter.type = 'lowpass';
      filter.frequency.value = 210;
      filter.Q.value = 1.4;

      lfo.type = 'sine';
      lfo.frequency.value = 0.14;
      lfoGain.gain.value = 45;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      const level = Math.max(0.008, this.volume * 0.085);
      master.gain.setValueAtTime(0.0001, ctx.currentTime);
      master.gain.linearRampToValueAtTime(level, ctx.currentTime + 0.6);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(master);
      master.connect(ctx.destination);

      osc1.start();
      osc2.start();
      lfo.start();
      this.voidNodes = { osc1, osc2, lfo, master };
    } catch {
      // ignore audio node errors
    }
  }

  public stopVoidAmbience() {
    if (!this.voidNodes) return;
    const nodes = this.voidNodes;
    this.voidNodes = null;
    try {
      nodes.osc1.stop();
      nodes.osc2.stop();
      nodes.lfo.stop();
      nodes.osc1.disconnect();
      nodes.osc2.disconnect();
      nodes.lfo.disconnect();
      nodes.master.disconnect();
    } catch {
      // ignore
    }
  }

  public setVoidAmbience(enabled: boolean) {
    this.voidAmbienceEnabled = enabled;
    this.savePrefs();
    if (enabled && !this.muted) {
      this.startVoidAmbience();
    } else {
      this.stopVoidAmbience();
    }
  }

  public tone(
    freqStart: number,
    freqEnd: number,
    duration = 0.1,
    type: OscillatorType = 'sine',
    gainScale = 1,
    delaySec = 0
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(30, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);

    const v = Math.max(0.0008, this.volume * 0.28 * gainScale);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(v, now + Math.min(0.012, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  public noiseBurst(duration = 0.08, gainScale = 0.5, filterFreq = 1200, delaySec = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const sampleCount = Math.max(128, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;

    const gain = ctx.createGain();
    const now = ctx.currentTime + delaySec;
    gain.gain.setValueAtTime(Math.max(0.001, this.volume * 0.22 * gainScale), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  // ================= PLATFORM SOUNDS =================

  public playClick() {
    if (!this.uiSoundsEnabled) return;
    this.tone(580, 760, 0.04, 'triangle', 0.42);
  }

  public playHover() {
    if (!this.uiSoundsEnabled || !this.hoverSoundsEnabled) return;
    const now = performance.now();
    if (now - this.lastHoverAt < 65) return;
    this.lastHoverAt = now;
    this.tone(860, 940, 0.025, 'sine', 0.16);
  }

  public playMenuOpen() {
    if (!this.uiSoundsEnabled) return;
    this.tone(392, 523.25, 0.08, 'triangle', 0.45);
    this.tone(523.25, 659.25, 0.09, 'sine', 0.42, 0.05);
  }

  public playMenuClose() {
    if (!this.uiSoundsEnabled) return;
    this.tone(587.33, 392, 0.08, 'triangle', 0.36);
  }

  public playGameLoad() {
    if (!this.uiSoundsEnabled) return;
    [330, 440, 554.37, 659.25].forEach((f, idx) => {
      this.tone(f, f * 1.04, 0.09, 'triangle', 0.5, idx * 0.045);
    });
  }

  public playMatchmakingStart() {
    if (!this.uiSoundsEnabled) return;
    this.tone(440, 587, 0.12, 'sine', 0.55);
    this.tone(660, 880, 0.14, 'sine', 0.4, 0.09);
  }

  public playPlayerFound() {
    if (!this.uiSoundsEnabled) return;
    this.tone(523.25, 523.25, 0.11, 'triangle', 0.7);
    this.tone(783.99, 1046.5, 0.2, 'triangle', 0.75, 0.09);
  }

  public playRoomJoined() {
    if (!this.uiSoundsEnabled) return;
    this.tone(493.88, 659.25, 0.09, 'sine', 0.6);
    this.tone(659.25, 783.99, 0.12, 'triangle', 0.55, 0.06);
  }

  public playFriendRequest() {
    if (!this.uiSoundsEnabled) return;
    this.tone(659.25, 783.99, 0.09, 'sine', 0.55);
    this.tone(987.77, 1174.66, 0.14, 'sine', 0.5, 0.08);
  }

  public playFriendAccepted() {
    if (!this.uiSoundsEnabled) return;
    [523.25, 659.25, 783.99].forEach((f, idx) => {
      this.tone(f, f * 1.02, 0.11, 'triangle', 0.6, idx * 0.065);
    });
  }

  public playNotification() {
    if (!this.uiSoundsEnabled) return;
    this.tone(880, 1046.5, 0.09, 'sine', 0.45);
  }

  public playAchievement() {
    if (!this.uiSoundsEnabled) return;
    [587.33, 739.99, 880, 1174.66].forEach((f, idx) => {
      this.tone(f, f * 1.02, 0.16, 'triangle', 0.72, idx * 0.075);
    });
  }

  public playWin() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      this.tone(freq, freq * 1.03, 0.18, 'triangle', 0.78, i * 0.085);
    });
  }

  public playGameOver() {
    this.tone(310, 145, 0.24, 'sawtooth', 0.62);
    this.tone(195, 82, 0.34, 'triangle', 0.58, 0.14);
  }

  // ================= GAMEPLAY SOUND LIBRARIES =================

  // Ping Pong
  public playPongPaddle(spinIntensity = 0) {
    const base = 480 + Math.min(260, Math.abs(spinIntensity) * 140);
    this.tone(base, base * 0.7, 0.055, 'triangle', 0.75);
    this.noiseBurst(0.03, 0.45, 2200);
  }

  public playPongWall() {
    this.tone(310, 220, 0.045, 'sine', 0.55);
  }

  public playPongPoint(wonPoint = true) {
    if (wonPoint) {
      this.tone(660, 990, 0.14, 'triangle', 0.75);
    } else {
      this.tone(280, 180, 0.16, 'sawtooth', 0.5);
    }
  }

  // Chess
  public playChessMove() {
    this.tone(210, 115, 0.06, 'triangle', 0.65);
    this.noiseBurst(0.035, 0.45, 750);
  }

  public playChessCapture() {
    this.tone(340, 110, 0.09, 'sawtooth', 0.65);
    this.noiseBurst(0.055, 0.75, 1400);
  }

  public playChessCastle() {
    this.playChessMove();
    this.tone(245, 130, 0.06, 'triangle', 0.6, 0.075);
  }

  public playChessCheck() {
    this.tone(740, 587, 0.12, 'triangle', 0.75);
    this.tone(880, 698, 0.13, 'sine', 0.55, 0.07);
  }

  // Generic Arcade / Sports / Racing helpers (also used by existing 13 games)
  public playBounce() {
    this.tone(360, 220, 0.06, 'triangle', 0.65);
  }

  public playHit() {
    this.tone(240, 90, 0.12, 'sawtooth', 0.65);
    this.noiseBurst(0.08, 0.5, 900);
  }

  public playScore() {
    this.tone(587, 880, 0.11, 'sine', 0.7);
  }

  public playCombo(step = 0) {
    const base = 440 * Math.pow(1.06, Math.min(12, step));
    this.tone(base, base * 1.25, 0.12, 'triangle', 0.75);
  }

  public playMove() {
    this.tone(320, 280, 0.04, 'sine', 0.4);
  }

  public playFlip() {
    this.tone(420, 620, 0.055, 'triangle', 0.45);
  }

  public playLaser() {
    this.tone(760, 210, 0.08, 'sawtooth', 0.38);
  }
}

export const arcadeAudio = new ArcadeAudioEngine();
