import type { ShotResultKind } from './types';

class CourtAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private windNode: AudioBufferSourceNode | null = null;
  private windGain: GainNode | null = null;
  private muted = false;
  private unlocked = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.82, this.ctx.currentTime, 0.03);
    }
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.82;
        this.masterGain.connect(this.ctx.destination);
        this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
        this.startWindBed();
      } catch {
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.unlocked = true;
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.04 * white) / 1.04;
      data[i] = white * 0.6 + lastOut * 0.9;
    }
    return buffer;
  }

  private startWindBed(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.windNode) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.7;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.022;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start();

    this.windNode = src;
    this.windGain = gain;
  }

  public setWindPaused(paused: boolean): void {
    if (!this.ctx || !this.windGain) return;
    this.windGain.gain.setTargetAtTime(paused ? 0 : 0.022, this.ctx.currentTime, 0.08);
  }

  public playWhoosh(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer || !this.unlocked) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(1150, now + 0.11);
    filter.Q.value = 1.6;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.16);
  }

  public playBounce(impactSpeed: number): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const amp = Math.min(1, Math.max(0.08, impactSpeed / 9.5));

    // Low leather-on-concrete thump
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const baseFreq = 98 + amp * 42 + (Math.random() - 0.5) * 8;
    osc.frequency.setValueAtTime(baseFreq * 1.45, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(46, baseFreq * 0.52), now + 0.11);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp * 0.42, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);

    // Subtle crisp slap transient
    if (this.noiseBuffer) {
      const slap = this.ctx.createBufferSource();
      slap.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 720 + amp * 300;
      bp.Q.value = 1.8;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.14, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      slap.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      slap.start(now);
      slap.stop(now + 0.05);
    }
  }

  public playDribbleBounce(intensity = 0.55): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const amp = Math.min(0.45, Math.max(0.12, intensity * 0.34));

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const base = 104 + (Math.random() - 0.5) * 10;
    osc.frequency.setValueAtTime(base * 1.38, now);
    osc.frequency.exponentialRampToValueAtTime(54, now + 0.085);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp * 0.38, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.10);
  }

  public playShoeSqueak(intensity = 0.6): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const amp = Math.min(0.2, Math.max(0.04, intensity * 0.09));

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const startF = 1850 + Math.random() * 480;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(startF * 1.18, now + 0.035);
    osc.frequency.exponentialRampToValueAtTime(startF * 0.92, now + 0.07);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(amp, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  public playJumpTakeoff(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer || !this.unlocked) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(240, now);
    lp.frequency.exponentialRampToValueAtTime(620, now + 0.09);
    lp.Q.value = 1.1;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.12);
  }

  public playRimClang(impactSpeed: number): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const amp = Math.min(1, Math.max(0.14, impactSpeed / 8.5));
    const jitter = 0.94 + Math.random() * 0.12;

    const partials = [
      { freq: 318 * jitter, type: 'triangle' as OscillatorType, level: 0.24, dur: 0.22 },
      { freq: 695 * jitter, type: 'sine' as OscillatorType, level: 0.14, dur: 0.16 },
      { freq: 1180 * jitter, type: 'sine' as OscillatorType, level: 0.06, dur: 0.09 },
    ];

    for (const p of partials) {
      const osc = this.ctx.createOscillator();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.freq * 1.04, now);
      osc.frequency.exponentialRampToValueAtTime(p.freq, now + 0.06);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(amp * p.level, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + p.dur);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + p.dur + 0.02);
    }
  }

  public playBackboardHit(impactSpeed: number): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const amp = Math.min(1, Math.max(0.12, impactSpeed / 8.5));

    // Acrylic glass thump
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(168, now);
    osc.frequency.exponentialRampToValueAtTime(78, now + 0.09);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(amp * 0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.12);

    if (this.noiseBuffer) {
      const click = this.ctx.createBufferSource();
      click.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 1450;
      hp.Q.value = 2.0;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(amp * 0.16, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
      click.connect(hp);
      hp.connect(ng);
      ng.connect(this.masterGain);
      click.start(now);
      click.stop(now + 0.045);
    }
  }

  public playSwish(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer || !this.unlocked) return;
    const now = this.ctx.currentTime;

    // Bandpass-swept nylon mesh rustle
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(680, now + 0.21);
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.035);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.23);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.25);
  }

  public playScore(streak: number, result: ShotResultKind, becameOnFire: boolean): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;

    // Pentatonic scale ascending with streak
    const scaleSemitones = [0, 2, 4, 7, 9, 12, 14, 16];
    const idx = Math.min(scaleSemitones.length - 1, Math.max(0, streak - 1));
    const baseHz = 523.25 * Math.pow(2, scaleSemitones[idx] / 12); // C5 upward

    const notes =
      result === 'swish'
        ? [baseHz, baseHz * 1.25, baseHz * 1.5]
        : [baseHz, baseHz * 1.25];

    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + i * 0.055;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.30);
    });

    if (becameOnFire) {
      // Rich warm power chord when entering В ОГНЕ!
      const chord = [261.63, 329.63, 392.0, 523.25];
      chord.forEach((freq, idxChord) => {
        if (!this.ctx || !this.masterGain) return;
        const t = now + 0.08 + idxChord * 0.025;
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, t);

        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1900, t);
        lp.frequency.exponentialRampToValueAtTime(650, t + 0.55);

        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.085, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.58);

        osc.connect(lp);
        lp.connect(g);
        g.connect(this.masterGain);
        osc.start(t);
        osc.stop(t + 0.60);
      });
    }
  }

  public playBuzzer(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;

    for (const freq of [138, 207]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 780;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.16, now + 0.03);
      g.gain.setValueAtTime(0.16, now + 0.42);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.65);

      osc.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.68);
    }
  }

  public playGreenRelease(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;

    [880, 1318.5].forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.045;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.13, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.26);
    });
  }

  public playDunkSlam(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;

    // Sub-bass punch
    const bass = this.ctx.createOscillator();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(145, now);
    bass.frequency.exponentialRampToValueAtTime(38, now + 0.22);

    const bassG = this.ctx.createGain();
    bassG.gain.setValueAtTime(0.45, now);
    bassG.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    bass.connect(bassG);
    bassG.connect(this.masterGain);
    bass.start(now);
    bass.stop(now + 0.3);

    // Metallic rim crunch + backboard vibration
    this.playRimClang(8.2);
    this.playBackboardHit(6.5);
  }

  public playDunkLand(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(108, now);
    osc.frequency.exponentialRampToValueAtTime(44, now + 0.11);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.26, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.14);

    this.playShoeSqueak(0.85);
  }

  public playBlock(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;

    // Punchy low impact + crisp palm leather slap
    const thud = this.ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(165, now);
    thud.frequency.exponentialRampToValueAtTime(52, now + 0.14);

    const thudG = this.ctx.createGain();
    thudG.gain.setValueAtTime(0.46, now);
    thudG.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thud.connect(thudG);
    thudG.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.17);

    if (this.noiseBuffer) {
      const slap = this.ctx.createBufferSource();
      slap.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, now);
      bp.frequency.exponentialRampToValueAtTime(780, now + 0.08);
      bp.Q.value = 1.4;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.36, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      slap.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      slap.start(now);
      slap.stop(now + 0.1);
    }
  }

  public playSteal(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.08);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);

    if (this.noiseBuffer) {
      const snap = this.ctx.createBufferSource();
      snap.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1950;
      bp.Q.value = 1.8;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.24, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      snap.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      snap.start(now);
      snap.stop(now + 0.065);
    }
  }

  public playCrowdReaction(intensity: 'normal' | 'hype' = 'normal'): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const dur = intensity === 'hype' ? 1.15 : 0.78;
    const peak = intensity === 'hype' ? 0.28 : 0.17;

    // Formant-swept streetball crowd "ОУУУУ!" swell
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const formantA = this.ctx.createBiquadFilter();
    formantA.type = 'bandpass';
    formantA.frequency.setValueAtTime(360, now);
    formantA.frequency.exponentialRampToValueAtTime(640, now + dur * 0.35);
    formantA.frequency.exponentialRampToValueAtTime(410, now + dur);
    formantA.Q.value = 2.4;

    const formantB = this.ctx.createBiquadFilter();
    formantB.type = 'bandpass';
    formantB.frequency.setValueAtTime(920, now);
    formantB.frequency.exponentialRampToValueAtTime(1250, now + dur * 0.3);
    formantB.frequency.exponentialRampToValueAtTime(760, now + dur);
    formantB.Q.value = 2.2;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.14);
    g.gain.setValueAtTime(peak * 0.85, now + dur * 0.45);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(formantA);
    src.connect(formantB);
    formantA.connect(g);
    formantB.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + dur + 0.04);
  }

  public playClockTick(urgent = false): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(urgent ? 980 : 760, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(urgent ? 0.12 : 0.075, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playWhistle(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2480, now);
    osc.frequency.setValueAtTime(2620, now + 0.045);
    osc.frequency.setValueAtTime(2440, now + 0.09);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.08, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playChallengeUnlock(): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.unlocked) return;
    const now = this.ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.065;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  public dispose(): void {
    try {
      this.windNode?.stop();
    } catch {
      // ignore
    }
    this.windNode = null;
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export function triggerHaptic(pattern: number | number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore blocked vibration calls
    }
  }
}

export const courtAudio = new CourtAudioEngine();
