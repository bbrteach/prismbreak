import Phaser from 'phaser';
import { TUNING } from '../config/tuning.ts';
import type { ViewportLayout } from './layout.ts';

interface ShardParticle {
  active: boolean;
  sprite: Phaser.GameObjects.Image;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  baseScale: number;
  age: number;
  life: number;
}

interface ShockwaveRing {
  active: boolean;
  sprite: Phaser.GameObjects.Image;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  startAlpha: number;
  age: number;
  duration: number;
}

interface LightFlash {
  active: boolean;
  sprite: Phaser.GameObjects.Image;
  x: number;
  y: number;
  radius: number;
  startAlpha: number;
  age: number;
  duration: number;
}

/**
 * Pre-allocated WebGL sprite pool for glass shards (with gravity), expanding
 * shockwave rings, and impact light flashes — zero per-frame allocations.
 */
export class VfxPool {
  private readonly shards: ShardParticle[] = [];
  private readonly rings: ShockwaveRing[] = [];
  private readonly flashes: LightFlash[] = [];
  private shardCursor = 0;

  constructor(scene: Phaser.Scene, baseDepth: number = 12) {
    for (let i = 0; i < TUNING.performance.shardPoolSize; i++) {
      const key = `shard-${i % 3}`;
      const sprite = scene.add
        .image(0, 0, key)
        .setVisible(false)
        .setActive(false)
        .setDepth(baseDepth + 1)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.shards.push({
        active: false,
        sprite,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        rot: 0,
        vRot: 0,
        baseScale: 0.5,
        age: 0,
        life: 0.5,
      });
    }

    for (let i = 0; i < TUNING.performance.ringPoolSize; i++) {
      const sprite = scene.add
        .image(0, 0, 'shockwave-ring')
        .setVisible(false)
        .setActive(false)
        .setDepth(baseDepth)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.rings.push({
        active: false,
        sprite,
        x: 0,
        y: 0,
        startRadius: 10,
        endRadius: 80,
        startAlpha: 0.7,
        age: 0,
        duration: 0.3,
      });
    }

    for (let i = 0; i < TUNING.performance.flashPoolSize; i++) {
      const sprite = scene.add
        .image(0, 0, 'glow-soft')
        .setVisible(false)
        .setActive(false)
        .setDepth(baseDepth + 2)
        .setBlendMode(Phaser.BlendModes.ADD);
      this.flashes.push({
        active: false,
        sprite,
        x: 0,
        y: 0,
        radius: 60,
        startAlpha: 0.7,
        age: 0,
        duration: 0.2,
      });
    }
  }

  spawnGlassShards(
    logicalX: number,
    logicalY: number,
    width: number,
    height: number,
    colorHex: number,
    glowHex: number,
    count: number,
    impactX: number,
    impactY: number,
    energyScale: number = 1,
  ): void {
    const dirX = logicalX - impactX;
    const dirY = logicalY - impactY;
    const dirLen = Math.hypot(dirX, dirY);
    const outX = dirLen > 1 ? dirX / dirLen : 0;
    const outY = dirLen > 1 ? dirY / dirLen : -0.4;

    for (let i = 0; i < count; i++) {
      const p = this.acquireShard();
      if (!p) break;

      const angle = Math.random() * Math.PI * 2;
      const speed =
        (TUNING.effects.shardSpeedMin +
          Math.random() * (TUNING.effects.shardSpeedMax - TUNING.effects.shardSpeedMin)) *
        energyScale;

      const offsetX = (Math.random() - 0.5) * width * 0.75;
      const offsetY = (Math.random() - 0.5) * height * 0.75;

      p.active = true;
      p.x = logicalX + offsetX;
      p.y = logicalY + offsetY;
      p.vx = Math.cos(angle) * speed * 0.75 + outX * speed * 0.55;
      p.vy = Math.sin(angle) * speed * 0.65 + outY * speed * 0.45 - 65 * energyScale;
      p.rot = Math.random() * Math.PI * 2;
      p.vRot = (Math.random() - 0.5) * 14;
      p.baseScale = 0.28 + Math.random() * 0.36;
      p.age = 0;
      p.life =
        (TUNING.effects.shardLifeMinMs +
          Math.random() * (TUNING.effects.shardLifeMaxMs - TUNING.effects.shardLifeMinMs)) /
        1000;

      p.sprite.setTint(i % 3 === 0 ? glowHex : colorHex);
      p.sprite.setVisible(true).setActive(true);
    }
  }

  spawnShockwave(
    logicalX: number,
    logicalY: number,
    colorHex: number,
    startRadius: number,
    endRadius: number,
    durationSec: number,
    startAlpha: number = 0.72,
  ): void {
    const ring = this.rings.find((r) => !r.active) ?? this.rings[0];
    if (!ring) return;
    ring.active = true;
    ring.x = logicalX;
    ring.y = logicalY;
    ring.startRadius = startRadius;
    ring.endRadius = endRadius;
    ring.startAlpha = startAlpha;
    ring.age = 0;
    ring.duration = durationSec;
    ring.sprite.setTint(colorHex).setVisible(true).setActive(true);
  }

  spawnLightFlash(
    logicalX: number,
    logicalY: number,
    colorHex: number,
    radius: number,
    durationSec: number,
    startAlpha: number = 0.68,
  ): void {
    const flash = this.flashes.find((f) => !f.active) ?? this.flashes[0];
    if (!flash) return;
    flash.active = true;
    flash.x = logicalX;
    flash.y = logicalY;
    flash.radius = radius;
    flash.startAlpha = startAlpha;
    flash.age = 0;
    flash.duration = durationSec;
    flash.sprite.setTint(colorHex).setVisible(true).setActive(true);
  }

  update(dt: number, layout: ViewportLayout): void {
    const pf = layout.playfield;
    const s = layout.scale;
    const gravity = TUNING.effects.shardGravity;
    const dragPow = Math.pow(TUNING.effects.shardDrag, dt * 60);

    for (let i = 0; i < this.shards.length; i++) {
      const p = this.shards[i]!;
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.setVisible(false).setActive(false);
        continue;
      }

      p.vx *= dragPow;
      p.vy = p.vy * dragPow + gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;

      const t = p.age / p.life;
      const alpha = Math.max(0, 1 - t * t);
      const scale = p.baseScale * s * (1 - t * 0.35);

      p.sprite.setPosition(pf.x + p.x * s, pf.y + p.y * s);
      p.sprite.setRotation(p.rot);
      p.sprite.setScale(scale);
      p.sprite.setAlpha(alpha);
    }

    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i]!;
      if (!r.active) continue;

      r.age += dt;
      if (r.age >= r.duration) {
        r.active = false;
        r.sprite.setVisible(false).setActive(false);
        continue;
      }

      const t = r.age / r.duration;
      const easeOut = 1 - (1 - t) * (1 - t) * (1 - t);
      const radius = r.startRadius + (r.endRadius - r.startRadius) * easeOut;
      const diameterPx = radius * 2 * s;

      r.sprite.setPosition(pf.x + r.x * s, pf.y + r.y * s);
      r.sprite.setDisplaySize(diameterPx, diameterPx);
      r.sprite.setAlpha(r.startAlpha * (1 - t) * (1 - t));
    }

    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i]!;
      if (!f.active) continue;

      f.age += dt;
      if (f.age >= f.duration) {
        f.active = false;
        f.sprite.setVisible(false).setActive(false);
        continue;
      }

      const t = f.age / f.duration;
      const easeOut = 1 - (1 - t) * (1 - t);
      const diameterPx = f.radius * 2 * s * (0.7 + 0.55 * easeOut);

      f.sprite.setPosition(pf.x + f.x * s, pf.y + f.y * s);
      f.sprite.setDisplaySize(diameterPx, diameterPx);
      f.sprite.setAlpha(f.startAlpha * (1 - t));
    }
  }

  clear(): void {
    for (const p of this.shards) {
      p.active = false;
      p.sprite.setVisible(false).setActive(false);
    }
    for (const r of this.rings) {
      r.active = false;
      r.sprite.setVisible(false).setActive(false);
    }
    for (const f of this.flashes) {
      f.active = false;
      f.sprite.setVisible(false).setActive(false);
    }
  }

  destroy(): void {
    for (const p of this.shards) p.sprite.destroy();
    for (const r of this.rings) r.sprite.destroy();
    for (const f of this.flashes) f.sprite.destroy();
  }

  private acquireShard(): ShardParticle | null {
    const len = this.shards.length;
    for (let i = 0; i < len; i++) {
      const idx = (this.shardCursor + i) % len;
      const candidate = this.shards[idx]!;
      if (!candidate.active) {
        this.shardCursor = (idx + 1) % len;
        return candidate;
      }
    }
    // Pool full: recycle oldest round-robin slot so we never allocate mid-frame
    const recycled = this.shards[this.shardCursor]!;
    this.shardCursor = (this.shardCursor + 1) % len;
    return recycled;
  }
}
