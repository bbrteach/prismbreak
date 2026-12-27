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
 * Computes shatter score:
 *   basePoints = 100 * n * (1 + 0.5 * (n - MIN_GROUP))
 * Examples (MIN_GROUP = 3, non-matching ball):
 *   3 -> 300, 4 -> 600, 5 -> 1000, 8 -> 2800
 * When shattered by a ball matching the group's color (`colorMatch = true`),
 * applies the configured color-match bonus multiplier (default 1.5x, i.e. +50%):
 *   3 -> 450, 4 -> 900, 5 -> 1500, 8 -> 4200
 */
export function calculateShatterScore(
  count: number,
  minGroup: number = TUNING.rules.minGroup,
  colorMatch: boolean = false,
): ShatterScore {
  const multiplier = calculateShatterMultiplier(count, minGroup);
  const basePoints = Math.round(TUNING.scoring.baseBrickPoints * count * multiplier);
  const points = colorMatch
    ? Math.round(basePoints * TUNING.scoring.colorMatchShatterBonusMultiplier)
    : basePoints;
  const bonusPoints = points - basePoints;

  return {
    count,
    multiplier,
    basePoints,
    colorMatch,
    bonusPoints,
    points,
  };
}

/**
 * Base score for breaking a stranded/cracked brick.
 */
export function calculateCrackedBrickScore(): number {
  return TUNING.scoring.crackedBrickPoints;
}
