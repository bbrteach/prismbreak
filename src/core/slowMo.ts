import { TUNING } from '../config/tuning.ts';

export interface SlowMoState {
  remainingSec: number;
  readonly maxSec: number;
  active: boolean;
}

export interface SlowMoStepResult {
  readonly active: boolean;
  readonly simTimeScale: number;
  readonly justActivated: boolean;
  readonly justDeactivated: boolean;
}

export function createSlowMoState(
  maxSec: number = TUNING.slowMo.maxSeconds,
  initialSec: number = maxSec,
): SlowMoState {
  const clampedMax = Math.max(0.1, maxSec);
  return {
    remainingSec: Math.max(0, Math.min(clampedMax, initialSec)),
    maxSec: clampedMax,
    active: false,
  };
}

/**
 * Advances the player-controlled slow-motion meter by real-time `dtSec`.
 * - Drains while requested during active play (up to 10 seconds continuous or in short bursts).
 * - Does not drain while paused, serving, or during hit-stop (`canRun === false`).
 */
export function stepSlowMo(
  state: SlowMoState,
  dtSec: number,
  requested: boolean,
  canRun: boolean,
): SlowMoStepResult {
  const wasActive = state.active;

  if (requested && canRun && state.remainingSec > 0) {
    state.remainingSec = Math.max(0, state.remainingSec - Math.max(0, dtSec));
    state.active = state.remainingSec > 0;
    return {
      active: true,
      simTimeScale: TUNING.slowMo.ballTimeScale,
      justActivated: !wasActive,
      justDeactivated: !state.active,
    };
  }

  state.active = false;
  return {
    active: false,
    simTimeScale: 1,
    justActivated: false,
    justDeactivated: wasActive,
  };
}

/**
 * Refills the slow-motion meter a little at a time when smashing blocks,
 * capped strictly at `state.maxSec` (default 10 seconds).
 */
export function refillSlowMoForSmash(
  state: SlowMoState,
  bricksSmashed: number,
  kind: 'shatter' | 'cracked',
  colorMatch: boolean = false,
): number {
  if (bricksSmashed <= 0) return 0;

  let gain =
    kind === 'shatter'
      ? bricksSmashed * TUNING.slowMo.refillPerShatteredBrickSec
      : bricksSmashed * TUNING.slowMo.refillPerCrackedBrickSec;

  if (kind === 'shatter' && colorMatch) {
    gain += TUNING.slowMo.refillColorMatchBonusSec;
  }

  const before = state.remainingSec;
  state.remainingSec = Math.min(state.maxSec, state.remainingSec + gain);
  return state.remainingSec - before;
}
