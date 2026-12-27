import { TUNING } from '../config/tuning.ts';

/**
 * Zero-dependency Web Audio procedural synthesizer for Prismbreak.
 * Generates luminous glass chimes, ascending musical shatter scales over
 * resonant sub-bass thumps, paddle/wall plucks, and a subtle ambient music bed.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private soundEnabled = true;
  private musicEnabled = true;
  private musicPaused = false;
  private musicTimerId: number | null = null;
  private musicChordStep = 0;

  private readonly ambientChords: readonly (readonly number[])[] = [
    [130.81, 196.0, 246.94, 329.63], // Cmaj7
    [110.0, 164.81, 220.0, 261.63],  // Am7
    [174.61, 220.0, 261.63, 329.63], // Fmaj7
    [146.83, 220.0, 261.63, 329.63], // Dm9
  ];

  setSettings(sound: boolean, music: boolean): void {
    this.soundEnabled = sound;
    this.musicEnabled = music;
    this.syncGains();
    if (this.musicEnabled && !this.musicPaused && this.ctx?.state === 'running') {
      this.startAmbientLoop();
    } else {
      this.stopAmbientLoop();
    }
  }

  setMusicPaused(paused: boolean): void {
    this.musicPaused = paused;
    this.syncGains();
    if (paused) {
      this.stopAmbientLoop();
    } else if (this.musicEnabled && this.ctx?.state === 'running') {
      this.startAmbientLoop();
    }
  }

  /**
   * Unlocks / resumes the Web Audio context cleanly on first user interaction.
   */
  unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
        const compressor = this.ctx.createDynamicsCompressor();
        compressor.threshold.value = -14;
        compressor.knee.value = 18;
        compressor.ratio.value = 4;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.16;
        compressor.connect(this.ctx.destination);

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.connect(compressor);

        this.musicGain = this.ctx.createGain();
        this.musicGain.connect(compressor);

        this.noiseBuffer = this.createNoiseBuffer(this.ctx);
        this.syncGains();
      } catch {
        this.ctx = null;
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => {
        if (this.musicEnabled && !this.musicPaused) {
          this.startAmbientLoop();
        }
      });
    } else if (this.musicEnabled && !this.musicPaused) {
      this.startAmbientLoop();
    }
  }

  destroy(): void {
    this.stopAmbientLoop();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  private syncGains(): void {
    if (!this.ctx || !this.sfxGain || !this.musicGain) return;
    const now = this.ctx.currentTime;
    this.sfxGain.gain.setTargetAtTime(
      this.soundEnabled ? TUNING.audio.sfxVolume : 0,
      now,
      0.015,
    );
    const targetMusic =
      this.musicEnabled && !this.musicPaused ? TUNING.audio.musicVolume : 0;
    this.musicGain.gain.setTargetAtTime(targetMusic, now, 0.08);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.25);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.35));
    }
    return buffer;
  }

  private ready(): boolean {
    return Boolean(this.soundEnabled && this.ctx && this.sfxGain && this.ctx.state === 'running');
  }

  private createPanner(pan: number): AudioNode {
    const ctx = this.ctx!;
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.7, Math.min(0.7, pan));
      p.connect(this.sfxGain!);
      return p;
    }
    return this.sfxGain!;
  }

  /**
   * Soft crystalline chime on recolor hit, with an extra luminous shimmer if it
   * newly primes a matching group.
   */
  playRecolorChime(
    colorIndex: number,
    groupSize: number,
    createdPrimed: boolean,
    pan: number = 0,
  ): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dest = this.createPanner(pan);

    const table = TUNING.audio.recolorBaseHz;
    const baseFreq = table[colorIndex % table.length] ?? 523.25;
    const pitchBoost = groupSize >= 2 ? 1.122 : 1.0;
    const freq = baseFreq * pitchBoost;

    // Warm glass body (triangle) + bright bell overtone (sine at 2x)
    this.triggerBellVoice(ctx, dest, freq, now, 0.22, 0.19, 'triangle');
    this.triggerBellVoice(ctx, dest, freq * 2.0, now, 0.16, 0.07, 'sine');

    if (createdPrimed) {
      // Uplifting luminous fifth + octave sparkle to signal "PRIMED!"
      this.triggerBellVoice(ctx, dest, freq * 1.498, now + 0.045, 0.3, 0.12, 'sine');
      this.triggerBellVoice(ctx, dest, freq * 2.0, now + 0.09, 0.34, 0.1, 'sine');
    }
  }

  /**
   * Deep resonant bass thump + crisp glass fracture crack when a matching group begins to shatter.
   * Scales deeper and fuller with group size.
   */
  playShatterBassThump(groupSize: number, pan: number = 0): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dest = this.createPanner(pan);
    const scaleFactor = Math.min(1, (groupSize - 2) / 5);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const startHz = 116 - scaleFactor * 20;
    const endHz = 40 - scaleFactor * 8;
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(endHz, now + 0.2);

    const peak = 0.34 + scaleFactor * 0.24;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.007);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.24 + scaleFactor * 0.14);

    osc.connect(gain);
    gain.connect(this.sfxGain!);
    osc.start(now);
    osc.stop(now + 0.4);

    // Crisp initial glass fracture crack (high-pass transient + resonant ping cluster)
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3800 + scaleFactor * 900;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.16 + scaleFactor * 0.1, now);
      nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.075 + scaleFactor * 0.04);
      noise.connect(hp);
      hp.connect(nGain);
      nGain.connect(dest);
      noise.start(now);
    }

    // Rapid micro-fracture glass splinters right at impact
    const crackPings = [3180, 4420, 5690];
    crackPings.forEach((hz, idx) => {
      const jitter = 0.94 + Math.random() * 0.12;
      this.triggerGlassShardPing(
        ctx,
        dest,
        hz * jitter,
        now + idx * 0.009,
        0.055 + idx * 0.012,
        0.055 + scaleFactor * 0.03,
      );
    });
  }

  /**
   * Musical ascending glass note layered with realistic crystalline tinkling shards
   * played for each individual brick bursting in a shatter.
   */
  playShatterNote(stepIndex: number, totalCount: number, pan: number = 0): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dest = this.createPanner(pan);

    const scale = TUNING.audio.shatterScaleHz;
    const clampedIdx = Math.min(stepIndex, scale.length - 1);
    const freq = scale[clampedIdx] ?? 1046.5;
    const richness = Math.min(1, totalCount / 7);

    // Musical crystal core + glassy metallic upper partial (inharmonic ~2.76x evokes thin glass)
    this.triggerBellVoice(ctx, dest, freq, now, 0.25 + richness * 0.1, 0.13, 'sine');
    this.triggerBellVoice(ctx, dest, freq * 2.756, now, 0.12, 0.055, 'sine');

    // 3–4 delicate scattered glass-tinkle pings (high inharmonic frequencies with tiny random offsets)
    const tinkleCount = totalCount >= 5 ? 4 : 3;
    for (let i = 0; i < tinkleCount; i++) {
      const offsetSec = i * 0.014 + Math.random() * 0.022;
      const shardHz = 2900 + Math.random() * 4800;
      const durSec = 0.04 + Math.random() * 0.065;
      const amp = (0.048 + richness * 0.024) * (1 - i * 0.14);
      const shardPan = Math.max(-0.9, Math.min(0.9, pan + (Math.random() - 0.5) * 0.35));
      const shardDest = this.createPanner(shardPan);
      this.triggerGlassShardPing(ctx, shardDest, shardHz, now + offsetSec, durSec, amp);
    }

    // Crisp crystalline tinkle hiss (bright high-pass filtered burst)
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 5200 + Math.random() * 1600;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.065 + richness * 0.03, now);
      ng.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);
      noise.connect(hp);
      hp.connect(ng);
      ng.connect(dest);
      noise.start(now);
    }
  }

  /**
   * Satisfying multi-layered explosion of shattering glass for 7+ epic bonus smashes:
   * sub-bass shockwave + dramatic pane rupture + wide stereo cascading shower of glass shards!
   */
  playEpicGlassExplosion(groupSize: number, pan: number = 0): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const intensity = Math.min(1, Math.max(0.5, (groupSize - 5) / 6));

    // 1. Massive resonant sub-bass rupture boom
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(132, now);
    sub.frequency.exponentialRampToValueAtTime(30, now + 0.34);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.46 + intensity * 0.14, now + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.42);
    sub.connect(subGain);
    subGain.connect(this.sfxGain!);
    sub.start(now);
    sub.stop(now + 0.45);

    // 2. Dramatic initial glass-pane explosion burst (wide stereo bright crack + shimmer tail)
    if (this.noiseBuffer) {
      const blast = ctx.createBufferSource();
      blast.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400, now);
      bp.frequency.exponentialRampToValueAtTime(7200, now + 0.18);
      bp.Q.value = 0.7;
      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.001, now);
      bGain.gain.linearRampToValueAtTime(0.28 + intensity * 0.1, now + 0.006);
      bGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.32);
      blast.connect(bp);
      bp.connect(bGain);
      bGain.connect(this.sfxGain!);
      blast.start(now);

      // Secondary high crystalline dust shimmer tail
      const shimmer = ctx.createBufferSource();
      shimmer.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6400;
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.001, now + 0.04);
      sGain.gain.linearRampToValueAtTime(0.14, now + 0.11);
      sGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.68);
      shimmer.connect(hp);
      hp.connect(sGain);
      sGain.connect(this.sfxGain!);
      shimmer.start(now + 0.04);
    }

    // 3. Cascading stereo shower of 18 sparkling shattered glass shards raining down
    const shardCount = Math.min(22, 14 + groupSize);
    for (let i = 0; i < shardCount; i++) {
      const progress = i / shardCount;
      // Front-loaded burst followed by sparkling falling debris tinkles
      const delaySec =
        progress < 0.35
          ? progress * 0.18 + Math.random() * 0.025
          : 0.06 + Math.pow(progress, 1.5) * 0.56 + Math.random() * 0.05;
      const shardHz = 2300 + Math.random() * 6400;
      const durSec = 0.045 + Math.random() * 0.095;
      const amp = (0.085 - progress * 0.042) * (0.85 + Math.random() * 0.3);
      const spreadPan = Math.max(
        -0.92,
        Math.min(0.92, pan * 0.4 + (Math.random() * 2 - 1) * 0.85),
      );
      const shardDest = this.createPanner(spreadPan);
      this.triggerGlassShardPing(ctx, shardDest, shardHz, now + delaySec, durSec, amp);
    }
  }

  /**
   * Frosted downward glass-crumble penalty cue when only stranded blocks remain (-500 each).
   */
  playStrandedPenalty(pan: number = 0): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dest = this.createPanner(pan);

    this.triggerBellVoice(ctx, dest, 415.3, now, 0.22, 0.14, 'triangle');
    this.triggerBellVoice(ctx, dest, 311.13, now + 0.07, 0.28, 0.15, 'triangle');
    this.triggerGlassShardPing(ctx, dest, 3450, now, 0.07, 0.06);
    this.triggerGlassShardPing(ctx, dest, 4820, now + 0.04, 0.06, 0.05);
  }

  /**
   * Bright harmonic shimmer chord played on same-color ball shatter bonus (+50%).
   */
  playColorMatchSparkle(pan: number = 0): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dest = this.createPanner(pan);
    const notes = [1046.5, 1318.51, 1567.98, 2093.0];
    notes.forEach((hz, idx) => {
      this.triggerBellVoice(ctx, dest, hz, now + idx * 0.032, 0.34, 0.11, 'sine');
    });
  }

  /**
   * Escalating crystalline chime played as each bonus stacks up during a 7+ epic-shatter tally.
   */
  playTallyStep(stepIndex: number): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const ladder = [587.33, 783.99, 1046.5, 1318.51];
    const hz = ladder[Math.min(stepIndex, ladder.length - 1)] ?? 1046.5;
    this.triggerBellVoice(ctx, this.sfxGain!, hz, now, 0.28, 0.19, 'triangle');
    this.triggerBellVoice(ctx, this.sfxGain!, hz * 1.5, now + 0.025, 0.26, 0.12, 'sine');
    this.triggerBellVoice(ctx, this.sfxGain!, hz * 2.0, now + 0.05, 0.22, 0.08, 'sine');
    this.triggerGlassShardPing(ctx, this.sfxGain!, 3800 + stepIndex * 750, now + 0.015, 0.07, 0.05);
  }

  /**
   * Triumphant bass + crystal chord slam + glass-sparkle cascade when a 7+ epic bonus tally locks in!
   */
  playTallyFinalSlam(): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // Deep resonant impact boom
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(114, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.3);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.45, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    sub.connect(subGain);
    subGain.connect(this.sfxGain!);
    sub.start(now);
    sub.stop(now + 0.4);

    // Sparkling Lydian crystal chord
    const chord = [523.25, 659.25, 783.99, 987.77, 1318.51, 1567.98];
    chord.forEach((hz, idx) => {
      this.triggerBellVoice(ctx, this.sfxGain!, hz, now + idx * 0.024, 0.55, 0.13, 'sine');
    });

    // Celebratory crystalline glass shower accents on lock-in
    for (let i = 0; i < 8; i++) {
      const shardPan = (i / 7) * 1.5 - 0.75;
      this.triggerGlassShardPing(
        ctx,
        this.createPanner(shardPan),
        3400 + Math.random() * 5200,
        now + 0.02 + i * 0.032,
        0.07 + Math.random() * 0.05,
        0.055,
      );
    }
  }

  /**
   * Uplifting 1-UP crystalline arpeggio when earning a bonus ball at 50,000 points.
   */
  playBonusBallFanfare(): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const notes = [659.25, 783.99, 1046.5, 1318.51, 1567.98];
    notes.forEach((hz, idx) => {
      this.triggerBellVoice(ctx, this.sfxGain!, hz, now + idx * 0.06, 0.36, 0.16, 'triangle');
      this.triggerBellVoice(ctx, this.sfxGain!, hz * 2, now + idx * 0.06, 0.22, 0.07, 'sine');
    });
  }

  /**
   * Subtle descending glassy time-dilation swell when player engages slow-motion.
   */
  playSlowMoEngage(): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(165, now + 0.16);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);
    osc.connect(gain);
    gain.connect(this.sfxGain!);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  /**
   * Subtle upward glassy release chime when returning to normal speed.
   */
  playSlowMoRelease(): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.1);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);
    osc.connect(gain);
    gain.connect(this.sfxGain!);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /**
   * Crisp frosty snap for breaking a stranded/cracked brick.
   */
  playCrackedBreak(pan: number = 0): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dest = this.createPanner(pan);

    this.triggerBellVoice(ctx, dest, 740, now, 0.16, 0.14, 'triangle');
    this.triggerBellVoice(ctx, dest, 1480, now + 0.015, 0.14, 0.08, 'sine');

    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2800;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.11, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      noise.connect(bp);
      bp.connect(ng);
      ng.connect(dest);
      noise.start(now);
    }
  }

  playPaddleBounce(hitOffset: number): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dest = this.createPanner(hitOffset * 0.45);
    const freq = 260 + Math.abs(hitOffset) * 70;
    this.triggerBellVoice(ctx, dest, freq, now, 0.12, 0.16, 'triangle');
    this.triggerBellVoice(ctx, dest, freq * 1.5, now, 0.08, 0.06, 'sine');
  }

  playWallBounce(pan: number = 0): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dest = this.createPanner(pan);
    this.triggerBellVoice(ctx, dest, 195, now, 0.065, 0.07, 'sine');
  }

  playBallLost(): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    this.triggerBellVoice(ctx, this.sfxGain!, 293.66, now, 0.24, 0.16, 'triangle');
    this.triggerBellVoice(ctx, this.sfxGain!, 220.0, now + 0.12, 0.34, 0.16, 'triangle');
  }

  playLevelWin(): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((hz, idx) => {
      this.triggerBellVoice(ctx, this.sfxGain!, hz, now + idx * 0.075, 0.45, 0.16, 'sine');
      this.triggerBellVoice(ctx, this.sfxGain!, hz * 2, now + idx * 0.075, 0.24, 0.05, 'triangle');
    });
  }

  /**
   * Grand celebratory prismatic fanfare played upon beating all 10 campaign levels.
   */
  playCampaignVictoryFanfare(): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const fanfare = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98, 2093.0];
    fanfare.forEach((hz, idx) => {
      const t = now + idx * 0.085;
      this.triggerBellVoice(ctx, this.sfxGain!, hz, t, 0.65, 0.18, 'triangle');
      this.triggerBellVoice(ctx, this.sfxGain!, hz * 2, t + 0.015, 0.42, 0.07, 'sine');
    });
  }

  /**
   * Soft stereo firework burst pop + shimmering sparkle for the victory screen.
   */
  playFireworkBurst(pan: number = 0): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dest = this.createPanner(pan);

    // Mellow hollow pop
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145 + Math.random() * 40, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.18);

    // Soft filtered crackle tail
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2400 + Math.random() * 1400;
      bp.Q.value = 1.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.08, now + 0.01);
      ng.gain.exponentialRampToValueAtTime(0.0008, now + 0.24);
      noise.connect(bp);
      bp.connect(ng);
      ng.connect(dest);
      noise.start(now + 0.01);
    }

    // Subtle crystalline sparkle note
    const scale = TUNING.audio.shatterScaleHz;
    const hz = scale[Math.floor(Math.random() * scale.length)] ?? 1046.5;
    this.triggerBellVoice(ctx, dest, hz, now + 0.025, 0.26, 0.055, 'sine');
  }

  private triggerBellVoice(
    ctx: AudioContext,
    dest: AudioNode,
    freq: number,
    startTime: number,
    durationSec: number,
    peakGain: number,
    type: OscillatorType,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0005, startTime + durationSec);

    osc.connect(gain);
    gain.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.02);
  }

  /**
   * Short, bright, ultra-fast-attack inharmonic glass shard ping evoking tinkling crystal.
   */
  private triggerGlassShardPing(
    ctx: AudioContext,
    dest: AudioNode,
    freq: number,
    startTime: number,
    durationSec: number,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();
    const overGain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);
    // Tiny downward pitch settle as a tiny glass sliver bounces
    osc.frequency.exponentialRampToValueAtTime(freq * 0.96, startTime + durationSec);

    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 1.618, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.0018);
    gain.gain.exponentialRampToValueAtTime(0.0004, startTime + durationSec);

    overGain.gain.setValueAtTime(0.0001, startTime);
    overGain.gain.linearRampToValueAtTime(peakGain * 0.35, startTime + 0.0015);
    overGain.gain.exponentialRampToValueAtTime(0.0004, startTime + durationSec * 0.55);

    osc.connect(gain);
    overtone.connect(overGain);
    gain.connect(dest);
    overGain.connect(dest);

    osc.start(startTime);
    overtone.start(startTime);
    osc.stop(startTime + durationSec + 0.015);
    overtone.stop(startTime + durationSec * 0.6 + 0.015);
  }

  private startAmbientLoop(): void {
    if (this.musicTimerId !== null || !this.musicEnabled || this.musicPaused) return;
    this.playAmbientChord();
    this.musicTimerId = window.setInterval(() => {
      this.playAmbientChord();
    }, 3800);
  }

  private stopAmbientLoop(): void {
    if (this.musicTimerId !== null) {
      window.clearInterval(this.musicTimerId);
      this.musicTimerId = null;
    }
  }

  private playAmbientChord(): void {
    if (!this.ctx || !this.musicGain || this.ctx.state !== 'running') return;
    if (!this.musicEnabled || this.musicPaused) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const chord =
      this.ambientChords[this.musicChordStep % this.ambientChords.length]!;
    this.musicChordStep += 1;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.linearRampToValueAtTime(780, now + 1.8);
    filter.frequency.linearRampToValueAtTime(420, now + 3.8);
    filter.connect(this.musicGain);

    for (let i = 0; i < chord.length; i++) {
      const hz = chord[i]!;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(hz, now);
      osc.detune.setValueAtTime((i % 2 === 0 ? -1 : 1) * 4, now);

      const amp = i === 0 ? 0.24 : 0.13;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(amp, now + 1.1);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 3.9);

      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      osc.stop(now + 4.0);
    }
  }
}
