import { TUNING } from '../config/tuning.ts';
import type { ShatterScore } from './types.ts';

/**
 * Computes the base shatter multiplier:
 *   multiplier = 1 + 0.5 * (n - MIN_GROUP)
 */
export function calculateShatterMultiplier(
  count: number,
  minGroup: number = TUNING.rules.minGroup,
): number {
  if (count < minGroup) {
    throw new RangeError(`Shatter count (${count}) must be at least minGroup (${minGroup}).`);
  }
  return 1 + TUNING.scoring.extraBrickMultiplierStep * (count - minGroup);
}

/**
 * Computes shatter score (with 10x point scale and brick-hit combo multiplier):
 *   basePoints = 1000 * n * (1 + 0.5 * (n - MIN_GROUP))
 * Examples (MIN_GROUP = 3, non-matching ball, hitMultiplier = 1):
 *   3 -> 3,000, 4 -> 6,000, 5 -> 10,000, 8 -> 28,000
 * When shattered by a ball matching the group's color (`colorMatch = true`),
 * applies the configured color-match bonus multiplier (default 1.5x, i.e. +50%):
 *   3 -> 4,500, 4 -> 9,000, 5 -> 15,000, 8 -> 42,000
 * Then multiplies by `hitMultiplier` (starts at 1, +1 per brick hit, resets on paddle/ball loss).
 */
export function calculateShatterScore(
  count: number,
  minGroup: number = TUNING.rules.minGroup,
  colorMatch: boolean = false,
  hitMultiplier: number = 1,
): ShatterScore {
  const safeHitMult = Math.max(1, Math.floor(hitMultiplier));
  const multiplier = calculateShatterMultiplier(count, minGroup);
  const basePoints = Math.round(TUNING.scoring.baseBrickPoints * count * multiplier);
  const colorAdjusted = colorMatch
    ? Math.round(basePoints * TUNING.scoring.colorMatchShatterBonusMultiplier)
    : basePoints;
  const bonusPoints = colorAdjusted - basePoints;
  const points = Math.round(colorAdjusted * safeHitMult);

  return {
    count,
    multiplier,
    basePoints,
    colorMatch,
    bonusPoints,
    hitMultiplier: safeHitMult,
    points,
  };
}

/**
 * Score for breaking a stranded/cracked brick, scaled by the active hit combo multiplier.
 */
export function calculateCrackedBrickScore(hitMultiplier: number = 1): number {
  const safeHitMult = Math.max(1, Math.floor(hitMultiplier));
  return TUNING.scoring.crackedBrickPoints * safeHitMult;
}
