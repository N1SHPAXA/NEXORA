class NexusSoundEngine {
  private ctx: AudioContext | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  public muted = false;
  public volume = 0.35;

  private ensureContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainScale = 1
  ) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

    const v = Math.max(0.001, this.volume * 0.25 * gainScale);
    gain.gain.setValueAtTime(v, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  public setRainAmbience(intensity: number, windStrength = 0) {
    if (this.muted || (intensity <= 0.02 && windStrength <= 0.2)) {
      if (this.rainGain && this.ctx) {
        this.rainGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.25);
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    if (!this.rainSource) {
      const length = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        data[i] = (lastOut + 0.06 * white) / 1.06;
        lastOut = data[i];
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1100;
      filter.Q.value = 0.65;

      const gain = ctx.createGain();
      gain.gain.value = 0.0001;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start();

      this.rainSource = src;
      this.rainGain = gain;
    }

    if (this.rainGain) {
      const combined = Math.max(intensity, windStrength * 0.25);
      const targetGain = Math.min(0.14, combined * this.volume * 0.22);
      this.rainGain.gain.setTargetAtTime(Math.max(0.0001, targetGain), ctx.currentTime, 0.3);
    }
  }

  public stopAmbience() {
    if (this.rainSource) {
      try {
        this.rainSource.stop();
      } catch {
        // ignore
      }
      this.rainSource.disconnect();
      this.rainSource = null;
    }
    this.rainGain = null;
  }

  public playThunder() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const duration = 1.6;
    const len = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / (ctx.sampleRate * 0.55));
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = last * env * 2.5;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 190;
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0.01, this.volume * 0.65);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();
  }

  public playFootstep(wet = false, surface: 'grass' | 'asphalt' | 'grid' | 'sand' | 'sky_void' = 'grass') {
    if (wet) {
      this.tone(320, 150, 0.065, 'triangle', 0.24);
      return;
    }
    if (surface === 'sand') {
      this.tone(180, 95, 0.06, 'sine', 0.16);
    } else if (surface === 'asphalt' || surface === 'grid') {
      this.tone(160, 75, 0.045, 'triangle', 0.22);
    } else {
      this.tone(115, 58, 0.055, 'sine', 0.17);
    }
  }

  public playInteract() {
    this.tone(420, 680, 0.1, 'sine', 0.55);
  }

  public playJump() {
    this.tone(180, 420, 0.14, 'triangle', 0.8);
  }

  public playCollect() {
    this.tone(580, 960, 0.14, 'sine', 0.9);
  }

  public playCheckpoint() {
    this.tone(440, 880, 0.22, 'triangle', 1.0);
  }

  public playLaser() {
    this.tone(720, 180, 0.12, 'sawtooth', 0.6);
  }

  public playRespawn() {
    this.tone(300, 110, 0.25, 'sawtooth', 0.7);
  }

  public playVictory() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      window.setTimeout(() => this.tone(f, f * 1.02, 0.22, 'triangle', 0.9), idx * 95);
    });
  }
}

export const nexusSfx = new NexusSoundEngine();
