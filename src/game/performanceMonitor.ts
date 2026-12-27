import { TUNING } from '../config/tuning.ts';

export type QualityTier = 'high' | 'medium' | 'low';

export interface QualityBudget {
  readonly tier: QualityTier;
  readonly shardScale: number;
  readonly maxTrailNodes: number;
  readonly maxDustMotes: number;
  readonly brickGlowEnabled: boolean;
  readonly nebulaEnabled: boolean;
}

const BUDGETS: Record<QualityTier, QualityBudget> = {
  high: {
    tier: 'high',
    shardScale: 1.0,
    maxTrailNodes: TUNING.effects.ballTrailLength,
    maxDustMotes: TUNING.effects.dustMoteCount,
    brickGlowEnabled: true,
    nebulaEnabled: true,
  },
  medium: {
    tier: 'medium',
    shardScale: 0.65,
    maxTrailNodes: 10,
    maxDustMotes: 10,
    brickGlowEnabled: true,
    nebulaEnabled: true,
  },
  low: {
    tier: 'low',
    shardScale: 0.4,
    maxTrailNodes: 6,
    maxDustMotes: 0,
    brickGlowEnabled: false,
    nebulaEnabled: false,
  },
};

/**
 * Rolling FPS monitor that automatically steps down visual effect intensity
 * if frame rate dips on mid-range mobile devices, while running smoothly at
 * 60, 90, or 120+ Hz on high-refresh screens.
 */
export class AdaptiveQualityMonitor {
  private tier: QualityTier = 'high';
  private emaFrameMs = 1000 / TUNING.performance.targetFps;
  private lowDurationSec = 0;
  private recoverDurationSec = 0;

  get currentTier(): QualityTier {
    return this.tier;
  }

  getBudget(): QualityBudget {
    return BUDGETS[this.tier];
  }

  /**
   * Feed raw frame delta in milliseconds. Ignores paused frames and huge tab-switch spikes.
   */
  sampleFrame(deltaMs: number): QualityTier {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0 || deltaMs > 250) {
      return this.tier;
    }

    // Exponential moving average of frame time (~0.35s time constant at 60fps)
    this.emaFrameMs = this.emaFrameMs * 0.92 + deltaMs * 0.08;
    const fps = 1000 / Math.max(1, this.emaFrameMs);
    const dtSec = deltaMs / 1000;

    if (fps < TUNING.performance.lowFpsThreshold) {
      this.lowDurationSec += dtSec;
      this.recoverDurationSec = 0;

      if (this.lowDurationSec >= 1.5) {
        this.lowDurationSec = 0;
        if (this.tier === 'high') this.tier = 'medium';
        else if (this.tier === 'medium') this.tier = 'low';
      }
    } else if (fps >= TUNING.performance.targetFps - 3) {
      this.recoverDurationSec += dtSec;
      this.lowDurationSec = Math.max(0, this.lowDurationSec - dtSec * 0.5);

      if (this.recoverDurationSec >= 4.0) {
        this.recoverDurationSec = 0;
        if (this.tier === 'low') this.tier = 'medium';
        else if (this.tier === 'medium') this.tier = 'high';
      }
    } else {
      this.lowDurationSec = Math.max(0, this.lowDurationSec - dtSec * 0.25);
      this.recoverDurationSec = 0;
    }

    return this.tier;
  }

  reset(): void {
    this.tier = 'high';
    this.emaFrameMs = 1000 / TUNING.performance.targetFps;
    this.lowDurationSec = 0;
    this.recoverDurationSec = 0;
  }
}
