import Phaser from 'phaser';
import { TUNING, type BrickSymbol, type ColorSwatch } from '../config/tuning.ts';

function hexToRgb(hex: number): { r: number; g: number; b: number } {
  return {
    r: (hex >> 16) & 0xff,
    g: (hex >> 8) & 0xff,
    b: hex & 0xff,
  };
}

function rgba(hex: number, a: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function traceSymbolPath(
  ctx: CanvasRenderingContext2D,
  symbol: BrickSymbol,
  cx: number,
  cy: number,
  r: number,
): void {
  ctx.beginPath();
  switch (symbol) {
    case 'circle':
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      break;
    case 'diamond':
      ctx.moveTo(cx, cy - r * 1.08);
      ctx.lineTo(cx + r * 1.08, cy);
      ctx.lineTo(cx, cy + r * 1.08);
      ctx.lineTo(cx - r * 1.08, cy);
      ctx.closePath();
      break;
    case 'triangle':
      ctx.moveTo(cx, cy - r * 1.06);
      ctx.lineTo(cx + r * 1.08, cy + r * 0.88);
      ctx.lineTo(cx - r * 1.08, cy + r * 0.88);
      ctx.closePath();
      break;
    case 'square':
      ctx.rect(cx - r * 0.88, cy - r * 0.88, r * 1.76, r * 1.76);
      break;
    case 'star': {
      const spikes = 4;
      const outer = r * 1.15;
      const inner = r * 0.44;
      for (let i = 0; i < spikes * 2; i++) {
        const rad = i % 2 === 0 ? outer : inner;
        const a = (i * Math.PI) / spikes - Math.PI / 2;
        const px = cx + Math.cos(a) * rad;
        const py = cy + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case 'hex':
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        const px = cx + Math.cos(a) * r * 1.06;
        const py = cy + Math.sin(a) * r * 1.06;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
  }
}

/**
 * Generates a high-DPI glossy, slightly translucent cut-glass brick texture.
 * Transparent crystal interior lets the deep background shimmer subtly through,
 * framed by Fresnel colored thickness, a curved liquid-glass gloss dome, corner
 * specular sparkle, and bottom caustic light bounce.
 */
function generateGlassBrickTexture(
  scene: Phaser.Scene,
  key: string,
  swatch: ColorSwatch,
  colorblind: boolean,
): void {
  if (scene.textures.exists(key)) return;
  const w = 128;
  const h = 60;
  const canvasTex = scene.textures.createCanvas(key, w, h);
  if (!canvasTex) return;
  const ctx = canvasTex.getContext();

  const pad = 3;
  const bw = w - pad * 2;
  const bh = h - pad * 2;
  const radius = 12;

  ctx.clearRect(0, 0, w, h);

  // 1. Translucent jewel glass base (semi-transparent center, richer edges)
  roundedRectPath(ctx, pad, pad, bw, bh, radius);
  const bodyGrad = ctx.createLinearGradient(0, pad, 0, pad + bh);
  bodyGrad.addColorStop(0, rgba(swatch.glowHex, 0.72));
  bodyGrad.addColorStop(0.28, rgba(swatch.hex, 0.56));
  bodyGrad.addColorStop(0.72, rgba(swatch.hex, 0.48));
  bodyGrad.addColorStop(1, rgba(swatch.darkHex, 0.8));
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // Clip interior optical layers
  ctx.save();
  roundedRectPath(ctx, pad, pad, bw, bh, radius);
  ctx.clip();

  // 2. Fresnel edge glass thickness (saturated rim refraction around transparent center)
  const edgeGrad = ctx.createRadialGradient(
    w * 0.5,
    h * 0.5,
    bh * 0.22,
    w * 0.5,
    h * 0.5,
    bw * 0.62,
  );
  edgeGrad.addColorStop(0, 'rgba(255, 255, 255, 0.04)');
  edgeGrad.addColorStop(0.62, rgba(swatch.hex, 0.22));
  edgeGrad.addColorStop(1, rgba(swatch.darkHex, 0.64));
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(pad, pad, bw, bh);

  // 3. Curved glossy glass dome reflection across upper half (liquid-glass sheen)
  ctx.beginPath();
  ctx.moveTo(pad + 2, pad + 2);
  ctx.lineTo(pad + bw - 2, pad + 2);
  ctx.lineTo(pad + bw - 2, pad + bh * 0.36);
  ctx.bezierCurveTo(
    pad + bw * 0.72,
    pad + bh * 0.56,
    pad + bw * 0.28,
    pad + bh * 0.56,
    pad + 2,
    pad + bh * 0.36,
  );
  ctx.closePath();

  const glossGrad = ctx.createLinearGradient(0, pad + 2, 0, pad + bh * 0.54);
  glossGrad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
  glossGrad.addColorStop(0.42, 'rgba(255, 255, 255, 0.26)');
  glossGrad.addColorStop(0.88, 'rgba(255, 255, 255, 0.08)');
  glossGrad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = glossGrad;
  ctx.fill();

  // 4. Diagonal prism light streak
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.moveTo(w * 0.16, 0);
  ctx.lineTo(w * 0.34, 0);
  ctx.lineTo(w * 0.16, h);
  ctx.lineTo(w * 0.02, h);
  ctx.closePath();
  ctx.fill();

  // 5. Crisp upper-left glass glint highlight bead
  const glintGrad = ctx.createRadialGradient(pad + 18, pad + 10, 0, pad + 18, pad + 10, 14);
  glintGrad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
  glintGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.22)');
  glintGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glintGrad;
  ctx.fillRect(pad, pad, 42, 26);

  // 6. Luminous bottom caustic bounce light (trapped refraction inside glass)
  const bottomCaustic = ctx.createLinearGradient(0, pad + bh * 0.68, 0, pad + bh);
  bottomCaustic.addColorStop(0, 'rgba(255, 255, 255, 0)');
  bottomCaustic.addColorStop(0.65, rgba(swatch.glowHex, 0.34));
  bottomCaustic.addColorStop(1, rgba(swatch.glowHex, 0.72));
  ctx.fillStyle = bottomCaustic;
  ctx.fillRect(pad + 6, pad + bh * 0.68, bw - 12, bh * 0.32);

  // 7. Inner bright hairline bevel
  roundedRectPath(ctx, pad + 3, pad + 3, bw - 6, bh - 6, radius - 2.5);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.restore();

  // 8. Sharp glossy outer glass rim
  roundedRectPath(ctx, pad + 0.8, pad + 0.8, bw - 1.6, bh - 1.6, radius);
  const rimGrad = ctx.createLinearGradient(0, pad, 0, pad + bh);
  rimGrad.addColorStop(0, 'rgba(255, 255, 255, 0.94)');
  rimGrad.addColorStop(0.35, rgba(swatch.glowHex, 0.78));
  rimGrad.addColorStop(0.75, rgba(swatch.hex, 0.65));
  rimGrad.addColorStop(1, rgba(swatch.glowHex, 0.85));
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // 9. Geometric symbol (frosted glass etching in normal mode, high-contrast in colorblind mode)
  const cx = w / 2;
  const cy = h / 2 + 1;
  const r = colorblind ? 13.5 : 10.5;

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (colorblind) {
    traceSymbolPath(ctx, swatch.symbol, cx, cy, r);
    ctx.strokeStyle = 'rgba(6, 9, 19, 0.9)';
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.fill();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.6;
    ctx.stroke();
  } else {
    traceSymbolPath(ctx, swatch.symbol, cx, cy, r);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.lineWidth = 2.1;
    ctx.stroke();
  }
  ctx.restore();

  canvasTex.refresh();
}

/**
 * Generates an unmistakable luminous crystalline frame overlay for PRIMED bricks:
 * glowing outer neon rim + crisp white inner energy border + bright corner facets.
 */
function generatePrimedFrameTexture(scene: Phaser.Scene): void {
  const key = 'brick-primed-frame';
  if (scene.textures.exists(key)) return;
  const w = 136;
  const h = 68;
  const canvasTex = scene.textures.createCanvas(key, w, h);
  if (!canvasTex) return;
  const ctx = canvasTex.getContext();

  const pad = 5;
  const bw = w - pad * 2;
  const bh = h - pad * 2;
  const radius = 13;

  // Soft outer luminous halo ring
  roundedRectPath(ctx, pad, pad, bw, bh, radius);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 7;
  ctx.stroke();

  // Sharp bright neon inner core rim
  roundedRectPath(ctx, pad + 1.5, pad + 1.5, bw - 3, bh - 3, radius - 1);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.lineWidth = 2.8;
  ctx.stroke();

  // Luminous inner charge core tint so primed bricks feel visibly energized
  roundedRectPath(ctx, pad + 4, pad + 4, bw - 8, bh - 8, radius - 3);
  const chargeGrad = ctx.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, bw * 0.52);
  chargeGrad.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
  chargeGrad.addColorStop(0.7, 'rgba(255, 255, 255, 0.08)');
  chargeGrad.addColorStop(1, 'rgba(255, 255, 255, 0.24)');
  ctx.fillStyle = chargeGrad;
  ctx.fill();

  // Bright diamond corner spark accents
  const corners: readonly (readonly [number, number])[] = [
    [pad + 10, pad + 10],
    [w - pad - 10, pad + 10],
    [pad + 10, h - pad - 10],
    [w - pad - 10, h - pad - 10],
  ];
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  canvasTex.refresh();
}

function generateCrackedOverlayTexture(scene: Phaser.Scene): void {
  const key = 'brick-cracked-overlay';
  if (scene.textures.exists(key)) return;
  const w = 128;
  const h = 60;
  const canvasTex = scene.textures.createCanvas(key, w, h);
  if (!canvasTex) return;
  const ctx = canvasTex.getContext();

  roundedRectPath(ctx, 4, 4, w - 8, h - 8, 11);
  ctx.fillStyle = 'rgba(8, 12, 24, 0.36)';
  ctx.fill();

  const drawCracks = (stroke: string, width: number, offsetY: number) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(28, 5 + offsetY);
    ctx.lineTo(54, 29 + offsetY);
    ctx.lineTo(44, 55 + offsetY);
    ctx.moveTo(54, 29 + offsetY);
    ctx.lineTo(86, 21 + offsetY);
    ctx.lineTo(106, 44 + offsetY);
    ctx.moveTo(74, 24 + offsetY);
    ctx.lineTo(79, 54 + offsetY);
    ctx.stroke();
  };

  drawCracks('rgba(4, 7, 16, 0.75)', 4.2, 1.5);
  drawCracks('rgba(240, 248, 255, 0.96)', 2.3, 0);

  canvasTex.refresh();
}

function generateGlowTexture(scene: Phaser.Scene, key: string, w: number, h: number): void {
  if (scene.textures.exists(key)) return;
  const canvasTex = scene.textures.createCanvas(key, w, h);
  if (!canvasTex) return;
  const ctx = canvasTex.getContext();
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(1, h / w);
  const r = w / 2;
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.55)');
  grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.14)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  canvasTex.refresh();
}

function generateShimmerBandTexture(scene: Phaser.Scene): void {
  const key = 'brick-shimmer';
  if (scene.textures.exists(key)) return;
  const w = 128;
  const h = 60;
  const canvasTex = scene.textures.createCanvas(key, w, h);
  if (!canvasTex) return;
  const ctx = canvasTex.getContext();

  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.65, 'rgba(255,255,255,0)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(w * 0.15, 0);
  ctx.lineTo(w * 0.95, 0);
  ctx.lineTo(w * 0.85, h);
  ctx.lineTo(w * 0.05, h);
  ctx.closePath();
  ctx.fill();

  canvasTex.refresh();
}

function generateShockwaveTexture(scene: Phaser.Scene): void {
  const key = 'shockwave-ring';
  if (scene.textures.exists(key)) return;
  const size = 128;
  const canvasTex = scene.textures.createCanvas(key, size, size);
  if (!canvasTex) return;
  const ctx = canvasTex.getContext();
  const c = size / 2;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(c, c, c - 10, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.arc(c, c, c - 10, 0, Math.PI * 2);
  ctx.stroke();

  canvasTex.refresh();
}

function generateShardTextures(scene: Phaser.Scene): void {
  const shapes: ReadonlyArray<{ key: string; pts: readonly (readonly [number, number])[] }> = [
    {
      key: 'shard-0',
      pts: [
        [14, 2],
        [26, 22],
        [5, 24],
      ],
    },
    {
      key: 'shard-1',
      pts: [
        [14, 2],
        [24, 14],
        [13, 26],
        [4, 13],
      ],
    },
    {
      key: 'shard-2',
      pts: [
        [6, 4],
        [24, 9],
        [20, 25],
        [9, 19],
      ],
    },
  ];

  for (const shape of shapes) {
    if (scene.textures.exists(shape.key)) continue;
    const canvasTex = scene.textures.createCanvas(shape.key, 28, 28);
    if (!canvasTex) continue;
    const ctx = canvasTex.getContext();

    const grad = ctx.createLinearGradient(0, 0, 28, 28);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.72)');
    grad.addColorStop(1, 'rgba(210, 235, 255, 0.35)');

    ctx.beginPath();
    shape.pts.forEach(([px, py], i) => {
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    canvasTex.refresh();
  }
}

function generateBallTexture(scene: Phaser.Scene): void {
  const key = 'ball-core';
  if (scene.textures.exists(key)) return;
  const size = 64;
  const canvasTex = scene.textures.createCanvas(key, size, size);
  if (!canvasTex) return;
  const ctx = canvasTex.getContext();
  const c = size / 2;

  const grad = ctx.createRadialGradient(c - 7, c - 7, 3, c, c, c - 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.82, 'rgba(235, 245, 255, 0.85)');
  grad.addColorStop(1, 'rgba(180, 210, 255, 0.15)');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, c - 2, 0, Math.PI * 2);
  ctx.fill();

  canvasTex.refresh();
}

export function brickTextureKey(colorIndex: number, colorblind: boolean): string {
  const idx = ((colorIndex % TUNING.palette.length) + TUNING.palette.length) % TUNING.palette.length;
  return colorblind ? `brick-${idx}-cb` : `brick-${idx}-normal`;
}

/**
 * Generates all procedural glossy translucent glass brick, primed frame, glow,
 * shard, shockwave, and ball textures once.
 */
export function ensureGameTextures(scene: Phaser.Scene): void {
  for (const swatch of TUNING.palette) {
    generateGlassBrickTexture(scene, `brick-${swatch.id}-normal`, swatch, false);
    generateGlassBrickTexture(scene, `brick-${swatch.id}-cb`, swatch, true);
  }
  generatePrimedFrameTexture(scene);
  generateCrackedOverlayTexture(scene);
  generateGlowTexture(scene, 'glow-soft', 128, 128);
  generateGlowTexture(scene, 'glow-pill', 160, 96);
  generateShimmerBandTexture(scene);
  generateShockwaveTexture(scene);
  generateShardTextures(scene);
  generateBallTexture(scene);
}
