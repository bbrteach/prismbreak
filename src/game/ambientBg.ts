import Phaser from 'phaser';
import { TUNING } from '../config/tuning.ts';
import type { QualityBudget } from './performanceMonitor.ts';

interface NebulaOrb {
  sprite: Phaser.GameObjects.Image;
  baseX: number;
  baseY: number;
  ampX: number;
  ampY: number;
  freqX: number;
  freqY: number;
  phase: number;
  sizeRatio: number;
  baseAlpha: number;
}

interface DustMote {
  sprite: Phaser.GameObjects.Image;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  sizePx: number;
  alpha: number;
}

/**
 * Deep, dark, slowly drifting luminous background layered behind the playfield.
 * Automatically scales fill-rate with AdaptiveQualityMonitor on mid-range devices.
 */
export class AmbientBackground {
  private readonly orbs: NebulaOrb[] = [];
  private readonly motes: DustMote[] = [];
  private elapsedSec = 0;

  constructor(scene: Phaser.Scene, depth: number = -10) {
    const orbConfigs = [
      { x: 0.22, y: 0.28, color: 0x164a8a, size: 0.62, alpha: 0.14, fx: 0.11, fy: 0.08 },
      { x: 0.78, y: 0.24, color: 0x4b1d78, size: 0.58, alpha: 0.13, fx: 0.09, fy: 0.12 },
      { x: 0.56, y: 0.78, color: 0x0d5c6b, size: 0.66, alpha: 0.12, fx: 0.07, fy: 0.1 },
      { x: 0.25, y: 0.82, color: 0x6b1b52, size: 0.5, alpha: 0.09, fx: 0.13, fy: 0.07 },
    ];

    orbConfigs.forEach((cfg, idx) => {
      const sprite = scene.add
        .image(0, 0, 'glow-soft')
        .setTint(cfg.color)
        .setAlpha(cfg.alpha)
        .setDepth(depth)
        .setBlendMode(Phaser.BlendModes.ADD);

      this.orbs.push({
        sprite,
        baseX: cfg.x,
        baseY: cfg.y,
        ampX: 0.08,
        ampY: 0.07,
        freqX: cfg.fx,
        freqY: cfg.fy,
        phase: idx * 1.7,
        sizeRatio: cfg.size,
        baseAlpha: cfg.alpha,
      });
    });

    for (let i = 0; i < TUNING.effects.dustMoteCount; i++) {
      const sprite = scene.add
        .image(0, 0, 'glow-soft')
        .setTint(i % 3 === 0 ? 0x8ef7ff : i % 3 === 1 ? 0xd7bbff : 0xffffff)
        .setDepth(depth + 1)
        .setBlendMode(Phaser.BlendModes.ADD);

      this.motes.push({
        sprite,
        x: Math.random(),
        y: Math.random(),
        vx: (Math.random() - 0.5) * 0.008,
        vy: -0.004 - Math.random() * 0.008,
        phase: Math.random() * Math.PI * 2,
        sizePx: 3 + Math.random() * 5,
        alpha: 0.08 + Math.random() * 0.14,
      });
    }
  }

  update(
    dt: number,
    width: number,
    height: number,
    reducedMotion: boolean,
    budget?: QualityBudget,
  ): void {
    if (!reducedMotion) {
      this.elapsedSec += dt;
    }

    const diag = Math.max(width, height);
    const t = this.elapsedSec;
    const showNebula = budget ? budget.nebulaEnabled : true;
    const maxDust = budget ? budget.maxDustMotes : this.motes.length;

    for (const orb of this.orbs) {
      orb.sprite.setVisible(showNebula);
      if (!showNebula) continue;

      const nx = orb.baseX + Math.sin(t * orb.freqX + orb.phase) * orb.ampX;
      const ny = orb.baseY + Math.cos(t * orb.freqY + orb.phase * 0.8) * orb.ampY;
      const diameter = diag * orb.sizeRatio;

      orb.sprite.setPosition(nx * width, ny * height);
      orb.sprite.setDisplaySize(diameter, diameter);
      const breathe = reducedMotion ? 1 : 0.88 + 0.12 * Math.sin(t * 0.35 + orb.phase);
      orb.sprite.setAlpha(orb.baseAlpha * breathe);
    }

    for (let i = 0; i < this.motes.length; i++) {
      const m = this.motes[i]!;
      const visible = i < maxDust;
      m.sprite.setVisible(visible);
      if (!visible) continue;

      if (!reducedMotion) {
        m.x = (m.x + m.vx * dt + 1) % 1;
        m.y = (m.y + m.vy * dt + 1) % 1;
      }
      const twinkle = reducedMotion ? 0.7 : 0.55 + 0.45 * Math.sin(t * 1.4 + m.phase);
      m.sprite.setPosition(m.x * width, m.y * height);
      m.sprite.setDisplaySize(m.sizePx, m.sizePx);
      m.sprite.setAlpha(m.alpha * twinkle);
    }
  }

  destroy(): void {
    for (const orb of this.orbs) orb.sprite.destroy();
    for (const m of this.motes) m.sprite.destroy();
  }
}
