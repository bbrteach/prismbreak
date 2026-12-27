import { TUNING } from '../config/tuning.ts';

interface Rocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetY: number;
  color: string;
  glow: string;
  trail: Array<{ x: number; y: number }>;
}

interface Spark {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  drag: number;
  gravity: number;
  twinkle: boolean;
}

interface ShockRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface FireworksOverlayOptions {
  readonly reducedMotion: boolean;
  readonly onBurst?: (pan: number) => void;
}

const CELEBRATION_COLORS: readonly { color: string; glow: string }[] = [
  ...TUNING.palette.map((s) => ({ color: s.css, glow: s.glowCss })),
  { color: '#ffe885', glow: '#fff8d6' },
];

/**
 * Full-viewport canvas fireworks celebration displayed behind the Level 10
 * Campaign Complete victory card. Supports landscape & portrait viewports,
 * reduced-motion mode, and stereo burst audio callbacks.
 */
export class FireworksOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly options: FireworksOverlayOptions;

  private rockets: Rocket[] = [];
  private sparks: Spark[] = [];
  private rings: ShockRing[] = [];
  private width = 1;
  private height = 1;
  private dpr = 1;
  private rafId: number | null = null;
  private lastTimeMs = 0;
  private nextLaunchInSec = 0.12;
  private elapsedSec = 0;
  private destroyed = false;

  private readonly handleResize = () => {
    this.resize();
  };

  constructor(mount: HTMLElement, options: FireworksOverlayOptions) {
    this.options = options;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pb-fireworks-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    mount.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    this.resize();
    window.addEventListener('resize', this.handleResize);

    if (this.options.reducedMotion) {
      this.renderReducedMotionBackdrop();
    } else {
      // Opening celebratory salvo right away so victory feels electric immediately
      this.triggerSalvoBurst(0.2, 0.28);
      this.triggerSalvoBurst(0.8, 0.25);
      this.launchRocket(0.5);
      this.lastTimeMs = performance.now();
      this.rafId = requestAnimationFrame(this.tick);
    }
  }

  private resize(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    this.width = Math.max(1, Math.round(rect?.width ?? window.innerWidth));
    this.height = Math.max(1, Math.round(rect?.height ?? window.innerHeight));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    if (this.ctx) {
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    if (this.options.reducedMotion) {
      this.renderReducedMotionBackdrop();
    }
  }

  private pickSwatch(): { color: string; glow: string } {
    const idx = Math.floor(Math.random() * CELEBRATION_COLORS.length);
    return CELEBRATION_COLORS[idx] ?? CELEBRATION_COLORS[0]!;
  }

  private launchRocket(preferredNormX?: number): void {
    const swatch = this.pickSwatch();
    // Bias launches slightly toward left/right/upper sky so bursts frame the victory card
    let normX = preferredNormX;
    if (normX === undefined) {
      const sideRoll = Math.random();
      if (sideRoll < 0.38) {
        normX = 0.08 + Math.random() * 0.22;
      } else if (sideRoll < 0.76) {
        normX = 0.7 + Math.random() * 0.22;
      } else {
        normX = 0.3 + Math.random() * 0.4;
      }
    }

    const startX = normX * this.width;
    const targetY = (0.14 + Math.random() * 0.36) * this.height;
    const travelY = Math.max(120, this.height - targetY);
    const flightSec = 0.55 + Math.random() * 0.28;
    const gravity = 280;
    const vy = -(travelY / flightSec + 0.5 * gravity * flightSec);
    const vx = (Math.random() - 0.5) * 70;

    this.rockets.push({
      x: startX,
      y: this.height + 6,
      vx,
      vy,
      targetY,
      color: swatch.color,
      glow: swatch.glow,
      trail: [],
    });
  }

  private triggerSalvoBurst(normX: number, normY: number): void {
    const swatch = this.pickSwatch();
    this.explode(normX * this.width, normY * this.height, swatch.color, swatch.glow);
  }

  private explode(x: number, y: number, primaryColor: string, glowColor: string): void {
    const pan = Math.max(-0.85, Math.min(0.85, (x / Math.max(1, this.width)) * 2 - 1));
    this.options.onBurst?.(pan);

    const secondary = this.pickSwatch();
    const styleRoll = Math.random();

    // Luminous expanding shockwave ring
    this.rings.push({
      x,
      y,
      radius: 4,
      maxRadius: 58 + Math.random() * 48,
      life: 0,
      maxLife: 0.48,
      color: glowColor,
    });

    if (styleRoll < 0.34) {
      // Double concentric prism ring burst
      const outerCount = 34;
      const innerCount = 20;
      const outerSpeed = 145 + Math.random() * 65;
      const innerSpeed = outerSpeed * 0.58;
      for (let i = 0; i < outerCount; i++) {
        const angle = (Math.PI * 2 * i) / outerCount + (Math.random() - 0.5) * 0.05;
        const spd = outerSpeed * (0.92 + Math.random() * 0.16);
        this.pushSpark(x, y, Math.cos(angle) * spd, Math.sin(angle) * spd, primaryColor, 1.15, 2.5, 0.965, 165, true);
      }
      for (let i = 0; i < innerCount; i++) {
        const angle = (Math.PI * 2 * i) / innerCount;
        const spd = innerSpeed * (0.92 + Math.random() * 0.14);
        this.pushSpark(x, y, Math.cos(angle) * spd, Math.sin(angle) * spd, secondary.glow, 0.95, 2.2, 0.96, 150, false);
      }
    } else if (styleRoll < 0.68) {
      // Shimmering willow cascade
      const count = 42;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const spd = 65 + Math.random() * 165;
        const col = i % 3 === 0 ? glowColor : primaryColor;
        this.pushSpark(x, y, Math.cos(angle) * spd, Math.sin(angle) * spd, col, 1.35 + Math.random() * 0.45, 2.2, 0.945, 210, true);
      }
    } else {
      // Classic chrysanthemum starburst with bright white core sparks
      const count = 48;
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.12;
        const spd = 80 + Math.random() * 160;
        const col = i % 5 === 0 ? '#ffffff' : i % 2 === 0 ? primaryColor : secondary.color;
        this.pushSpark(x, y, Math.cos(angle) * spd, Math.sin(angle) * spd, col, 0.95 + Math.random() * 0.45, 2.4, 0.96, 175, i % 4 === 0);
      }
    }
  }

  private pushSpark(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color: string,
    maxLife: number,
    size: number,
    drag: number,
    gravity: number,
    twinkle: boolean,
  ): void {
    // Keep total active sparks bounded for smooth mobile 60fps
    if (this.sparks.length > 420) {
      this.sparks.shift();
    }
    this.sparks.push({
      x,
      y,
      prevX: x,
      prevY: y,
      vx,
      vy,
      life: 0,
      maxLife,
      size,
      color,
      drag,
      gravity,
      twinkle,
    });
  }

  private readonly tick = (nowMs: number) => {
    if (this.destroyed) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = nowMs;
    this.elapsedSec += dt;

    this.step(dt);
    this.render();
    this.rafId = requestAnimationFrame(this.tick);
  };

  private step(dt: number): void {
    this.nextLaunchInSec -= dt;
    if (this.nextLaunchInSec <= 0) {
      this.launchRocket();
      // Occasional twin salvo
      if (Math.random() < 0.35) {
        this.launchRocket();
      }
      this.nextLaunchInSec = 0.42 + Math.random() * 0.45;
    }

    // Update rising rockets
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i]!;
      r.trail.push({ x: r.x, y: r.y });
      if (r.trail.length > 9) r.trail.shift();

      r.vy += 280 * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;

      if (r.y <= r.targetY || r.vy >= -25) {
        this.explode(r.x, r.y, r.color, r.glow);
        this.rockets.splice(i, 1);
      }
    }

    // Update burst sparks
    const frameDragPow = dt * 60;
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i]!;
      s.life += dt;
      if (s.life >= s.maxLife) {
        this.sparks.splice(i, 1);
        continue;
      }
      s.prevX = s.x;
      s.prevY = s.y;
      const damp = Math.pow(s.drag, frameDragPow);
      s.vx *= damp;
      s.vy = s.vy * damp + s.gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }

    // Update shockwave rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i]!;
      ring.life += dt;
      if (ring.life >= ring.maxLife) {
        this.rings.splice(i, 1);
        continue;
      }
      const p = ring.life / ring.maxLife;
      const eased = 1 - Math.pow(1 - p, 3);
      ring.radius = 4 + (ring.maxRadius - 4) * eased;
    }
  }

  private render(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    // Gentle fade-out so trails glow smoothly while letting the backdrop breathe
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.globalCompositeOperation = 'lighter';

    // Shockwave rings
    for (const ring of this.rings) {
      const alpha = Math.max(0, (1 - ring.life / ring.maxLife) * 0.42);
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
      ctx.strokeStyle = ring.color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Rising rockets + trails
    for (const r of this.rockets) {
      if (r.trail.length > 1) {
        ctx.beginPath();
        ctx.moveTo(r.trail[0]!.x, r.trail[0]!.y);
        for (let i = 1; i < r.trail.length; i++) {
          ctx.lineTo(r.trail[i]!.x, r.trail[i]!.y);
        }
        ctx.lineTo(r.x, r.y);
        ctx.strokeStyle = r.glow;
        ctx.globalAlpha = 0.65;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(r.x, r.y, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.95;
      ctx.fill();
    }

    // Burst sparks
    ctx.lineCap = 'round';
    for (const s of this.sparks) {
      const t = s.life / s.maxLife;
      let alpha = Math.max(0, 1 - t * t);
      if (s.twinkle && t > 0.45) {
        alpha *= 0.45 + 0.55 * Math.abs(Math.sin(this.elapsedSec * 24 + s.x));
      }
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(1, s.size * (1 - t * 0.45));
      ctx.beginPath();
      ctx.moveTo(s.prevX, s.prevY);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();

      // Bright glowing tip
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = alpha * 0.65;
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(0.8, s.size * 0.52), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private renderReducedMotionBackdrop(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.width, this.height);
    const bursts = [
      { x: 0.16, y: 0.24, c: '#1ee3ff' },
      { x: 0.84, y: 0.22, c: '#ff3b9a' },
      { x: 0.2, y: 0.78, c: '#ffb82e' },
      { x: 0.82, y: 0.76, c: '#2cf28a' },
    ];
    for (const b of bursts) {
      const cx = b.x * this.width;
      const cy = b.y * this.height;
      const rad = 36;
      ctx.strokeStyle = b.c;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2;
      for (let i = 0; i < 12; i++) {
        const a = (Math.PI * 2 * i) / 12;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 8, cy + Math.sin(a) * 8);
        ctx.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleResize);
    this.rockets = [];
    this.sparks = [];
    this.rings = [];
    this.canvas.remove();
  }
}
