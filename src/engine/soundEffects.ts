import * as THREE from 'three';

export type SurfaceMaterialType =
  | 'grass'
  | 'asphalt'
  | 'grid'
  | 'sand'
  | 'wood'
  | 'metal'
  | 'sky_void';

class NexusSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private outdoorFilter: BiquadFilterNode | null = null;
  private indoorWetGain: GainNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private fountainSource: AudioBufferSourceNode | null = null;
  private fountainGain: GainNode | null = null;
  private fountainPanner: StereoPannerNode | null = null;

  private isIndoor = false;
  private birdCooldown = 3.5;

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

      // Master bus with indoor/outdoor acoustic lowpass + light early-reflection delay
      const master = this.ctx.createGain();
      master.gain.value = 1.0;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 16000;
      filter.Q.value = 0.6;

      const delay = this.ctx.createDelay(0.25);
      delay.delayTime.value = 0.055;
      const fb = this.ctx.createGain();
      fb.gain.value = 0.22;
      const wet = this.ctx.createGain();
      wet.gain.value = 0.0;

      filter.connect(master);
      filter.connect(delay);
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(wet);
      wet.connect(master);
      master.connect(this.ctx.destination);

      this.masterGain = master;
      this.outdoorFilter = filter;
      this.indoorWetGain = wet;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public setIndoorAcoustic(indoor: boolean) {
    if (this.isIndoor === indoor) return;
    this.isIndoor = indoor;
    if (!this.ctx || !this.outdoorFilter || !this.indoorWetGain) return;
    const now = this.ctx.currentTime;
    this.outdoorFilter.frequency.setTargetAtTime(indoor ? 2600 : 16000, now, 0.18);
    this.indoorWetGain.gain.setTargetAtTime(indoor ? 0.24 : 0.03, now, 0.2);
    if (this.rainFilter) {
      this.rainFilter.frequency.setTargetAtTime(indoor ? 460 : 1150, now, 0.22);
    }
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainScale = 1,
    pan = 0,
    bypassFilter = false
  ) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.outdoorFilter) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(THREE.MathUtils.clamp(pan, -1, 1), now);

    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

    const v = Math.max(0.001, this.volume * 0.25 * gainScale);
    gain.gain.setValueAtTime(v, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(panner);
    panner.connect(bypassFilter ? this.masterGain : this.outdoorFilter);
    osc.start(now);
    osc.stop(now + duration);
  }

  private computeSpatialPanAndAtten(
    sourcePos: THREE.Vector3,
    listenerPos: THREE.Vector3,
    listenerYaw: number,
    maxDist = 40
  ): { pan: number; atten: number } {
    const dx = sourcePos.x - listenerPos.x;
    const dy = sourcePos.y - listenerPos.y;
    const dz = sourcePos.z - listenerPos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= maxDist) return { pan: 0, atten: 0 };
    const atten = Math.pow(1 - dist / maxDist, 1.5);
    const rightX = Math.cos(listenerYaw);
    const rightZ = -Math.sin(listenerYaw);
    const pan = dist > 0.1 ? THREE.MathUtils.clamp((dx * rightX + dz * rightZ) / dist, -1, 1) : 0;
    return { pan, atten };
  }

  public playSpatialTone(
    sourcePos: THREE.Vector3,
    listenerPos: THREE.Vector3,
    listenerYaw: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainScale = 1,
    maxDist = 38
  ) {
    const { pan, atten } = this.computeSpatialPanAndAtten(
      sourcePos,
      listenerPos,
      listenerYaw,
      maxDist
    );
    if (atten <= 0.02) return;
    this.tone(freqStart, freqEnd, duration, type, gainScale * atten, pan);
  }

  public setRainAmbience(intensity: number, windStrength = 0) {
    if (this.muted || (intensity <= 0.02 && windStrength <= 0.18)) {
      if (this.rainGain && this.ctx) {
        this.rainGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.25);
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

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
      filter.frequency.value = this.isIndoor ? 460 : 1150;
      filter.Q.value = 0.65;

      const gain = ctx.createGain();
      gain.gain.value = 0.0001;

      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      src.start();

      this.rainSource = src;
      this.rainFilter = filter;
      this.rainGain = gain;
    }

    if (this.rainGain) {
      const combined = Math.max(intensity, windStrength * 0.24);
      const indoorAtten = this.isIndoor ? 0.35 : 1.0;
      const targetGain = Math.min(0.14, combined * this.volume * 0.22 * indoorAtten);
      this.rainGain.gain.setTargetAtTime(Math.max(0.0001, targetGain), ctx.currentTime, 0.3);
    }
  }

  public tickAmbience(
    dt: number,
    params: {
      isNight: boolean;
      isRaining: boolean;
      windStrength: number;
      playerPos: THREE.Vector3;
      playerYaw: number;
      fountainPos?: THREE.Vector3;
    }
  ) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;

    // Spatial Plaza Fountain stream shimmer (attenuated by distance + indoor occlusion)
    if (params.fountainPos && this.masterGain) {
      const { pan, atten } = this.computeSpatialPanAndAtten(
        params.fountainPos,
        params.playerPos,
        params.playerYaw,
        24
      );
      if (atten > 0.04) {
        if (!this.fountainSource) {
          const length = this.ctx.sampleRate * 2;
          const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
          const data = buffer.getChannelData(0);
          let last = 0;
          for (let i = 0; i < length; i++) {
            const white = Math.random() * 2 - 1;
            last = (last + 0.14 * white) / 1.14;
            data[i] = last * 0.85;
          }
          const src = this.ctx.createBufferSource();
          src.buffer = buffer;
          src.loop = true;
          const filter = this.ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = 1850;
          filter.Q.value = 0.9;
          const gain = this.ctx.createGain();
          gain.gain.value = 0.0001;
          const panner = this.ctx.createStereoPanner();
          src.connect(filter);
          filter.connect(gain);
          gain.connect(panner);
          panner.connect(this.masterGain);
          src.start();
          this.fountainSource = src;
          this.fountainGain = gain;
          this.fountainPanner = panner;
        }
        if (this.fountainGain && this.fountainPanner) {
          const occl = this.isIndoor ? 0.22 : 1.0;
          this.fountainPanner.pan.setTargetAtTime(pan, this.ctx.currentTime, 0.12);
          this.fountainGain.gain.setTargetAtTime(
            Math.max(0.0001, atten * occl * this.volume * 0.09),
            this.ctx.currentTime,
            0.18
          );
        }
      } else if (this.fountainGain) {
        this.fountainGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.25);
      }
    }

    // Non-repetitive daytime birdsong chirps when outdoors and calm
    if (!params.isNight && !params.isRaining && !this.isIndoor) {
      this.birdCooldown -= dt;
      if (this.birdCooldown <= 0) {
        this.birdCooldown = 3.2 + Math.random() * 5.8;
        const pan = (Math.random() - 0.5) * 1.5;
        const baseF = 1650 + Math.random() * 900;
        this.tone(baseF, baseF * 1.32, 0.08, 'sine', 0.14, pan);
        window.setTimeout(() => {
          if (!this.muted) {
            this.tone(baseF * 1.15, baseF * 0.92, 0.09, 'sine', 0.12, pan);
          }
        }, 95);
      }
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
    if (this.fountainSource) {
      try {
        this.fountainSource.stop();
      } catch {
        // ignore
      }
      this.fountainSource.disconnect();
      this.fountainSource = null;
    }
    this.rainGain = null;
    this.rainFilter = null;
    this.fountainGain = null;
    this.fountainPanner = null;
  }

  public playThunder(azimuthPan = 0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const duration = 1.75;
    const len = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / (ctx.sampleRate * 0.6));
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = last * env * 2.6;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = this.isIndoor ? 110 : 195;
    const panner = ctx.createStereoPanner();
    panner.pan.value = THREE.MathUtils.clamp(azimuthPan, -0.9, 0.9);
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0.01, this.volume * (this.isIndoor ? 0.35 : 0.65));
    src.connect(filter);
    filter.connect(panner);
    panner.connect(gain);
    gain.connect(this.masterGain);
    src.start();
  }

  public playFootstep(wet = false, surface: SurfaceMaterialType = 'grass') {
    const jitter = 0.91 + Math.random() * 0.18;
    if (wet) {
      this.tone(320 * jitter, 140 * jitter, 0.068, 'triangle', 0.26);
      return;
    }
    if (surface === 'wood') {
      this.tone(145 * jitter, 68 * jitter, 0.055, 'triangle', 0.24);
      this.tone(240 * jitter, 110, 0.03, 'sine', 0.12);
    } else if (surface === 'metal') {
      this.tone(420 * jitter, 240 * jitter, 0.05, 'square', 0.1);
    } else if (surface === 'sand') {
      this.tone(185 * jitter, 92 * jitter, 0.062, 'sine', 0.16);
    } else if (surface === 'asphalt' || surface === 'grid') {
      this.tone(165 * jitter, 76 * jitter, 0.046, 'triangle', 0.22);
    } else {
      this.tone(116 * jitter, 58 * jitter, 0.056, 'sine', 0.17);
    }
  }

  public playWaterSplash() {
    this.tone(360, 140, 0.14, 'triangle', 0.32);
    this.tone(540, 220, 0.1, 'sine', 0.18);
  }

  public playDoorCreak(opening: boolean) {
    if (opening) {
      this.tone(160, 290, 0.18, 'triangle', 0.42);
    } else {
      this.tone(240, 120, 0.15, 'triangle', 0.45);
    }
  }

  public playSwitchClick(on: boolean) {
    this.tone(on ? 520 : 380, on ? 740 : 280, 0.065, 'square', 0.26, 0, true);
  }

  public playElevatorHum() {
    this.tone(180, 320, 0.35, 'sine', 0.35);
  }

  public playNpcGreet() {
    this.tone(440, 560, 0.09, 'sine', 0.32);
    window.setTimeout(() => this.tone(587, 659, 0.11, 'sine', 0.28), 75);
  }

  public playEventChime() {
    [440, 554.37, 659.25, 880].forEach((f, idx) => {
      window.setTimeout(() => this.tone(f, f * 1.03, 0.2, 'sine', 0.55, 0, true), idx * 70);
    });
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
      window.setTimeout(() => this.tone(f, f * 1.02, 0.22, 'triangle', 0.9, 0, true), idx * 95);
    });
  }
}

export const nexusSfx = new NexusSoundEngine();
