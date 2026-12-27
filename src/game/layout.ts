import { getPlayfieldProfile, type PlayfieldProfile } from '../config/tuning.ts';
import type { Rect } from '../core/types.ts';

export type Orientation = 'landscape' | 'portrait';

export interface ViewportLayout {
  readonly width: number;
  readonly height: number;
  readonly orientation: Orientation;
  readonly profile: PlayfieldProfile;
  readonly playfield: Rect;
  readonly hud: Rect;
  readonly scale: number;
}

/**
 * Computes maximized playfield + sleek HUD rectangles for both landscape (primary)
 * and portrait mobile viewports. Uses orientation-tuned logical playfield proportions
 * so the playing field fills mobile screens generously in either orientation.
 */
export function computeViewportLayout(
  viewportWidth: number,
  viewportHeight: number,
): ViewportLayout {
  const w = Math.max(240, viewportWidth);
  const h = Math.max(240, viewportHeight);
  const orientation: Orientation = w >= h ? 'landscape' : 'portrait';
  const profile = getPlayfieldProfile(orientation);

  const logicalW = profile.width;
  const logicalH = profile.height;

  if (orientation === 'landscape') {
    const margin = 6;
    const gap = 8;
    const hudWidth = Math.max(134, Math.min(180, Math.round(w * 0.175)));
    const availW = Math.max(120, w - margin * 2 - hudWidth - gap);
    const availH = Math.max(120, h - margin * 2);

    const scale = Math.min(availW / logicalW, availH / logicalH);
    const pfW = logicalW * scale;
    const pfH = logicalH * scale;

    const totalW = pfW + gap + hudWidth;
    const startX = Math.max(margin, (w - totalW) / 2);
    const pfY = (h - pfH) / 2;

    return {
      width: w,
      height: h,
      orientation,
      profile,
      playfield: { x: startX, y: pfY, width: pfW, height: pfH },
      hud: { x: startX + pfW + gap, y: pfY, width: hudWidth, height: pfH },
      scale,
    };
  }

  // Portrait layout: slim top HUD bar + tall maximized playfield + comfortable bottom thumb deck
  const margin = 5;
  const gap = 6;
  const hudHeight = Math.max(60, Math.min(72, Math.round(h * 0.08)));
  const bottomThumbReserve = Math.max(88, Math.min(168, Math.round(h * 0.17)));
  const availW = Math.max(120, w - margin * 2);
  const availH = Math.max(120, h - margin * 2 - hudHeight - gap - bottomThumbReserve);

  const scale = Math.min(availW / logicalW, availH / logicalH);
  const pfW = logicalW * scale;
  const pfH = logicalH * scale;

  const pfX = (w - pfW) / 2;
  const hudY = margin;
  const pfY = hudY + hudHeight + gap;

  return {
    width: w,
    height: h,
    orientation,
    profile,
    playfield: { x: pfX, y: pfY, width: pfW, height: pfH },
    hud: { x: pfX, y: hudY, width: pfW, height: hudHeight },
    scale,
  };
}
