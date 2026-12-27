import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config/tuning.ts';
import {
  createSlowMoState,
  refillSlowMoForSmash,
  stepSlowMo,
} from '../src/core/slowMo.ts';

describe('player slow-motion meter', () => {
  it('starts with 10 seconds and can be used continuously until empty', () => {
    const state = createSlowMoState();
    expect(state.maxSec).toBe(10);
    expect(state.remainingSec).toBe(10);
    expect(state.active).toBe(false);

    const first = stepSlowMo(state, 4.0, true, true);
    expect(first.active).toBe(true);
    expect(first.justActivated).toBe(true);
    expect(first.simTimeScale).toBe(TUNING.slowMo.ballTimeScale);
    expect(state.remainingSec).toBeCloseTo(6.0, 5);

    const deplete = stepSlowMo(state, 6.5, true, true);
    expect(state.remainingSec).toBe(0);
    expect(deplete.justDeactivated).toBe(true);

    // Once empty, holding the trigger returns normal 1.0x speed
    const afterEmpty = stepSlowMo(state, 0.1, true, true);
    expect(afterEmpty.active).toBe(false);
    expect(afterEmpty.simTimeScale).toBe(1);
  });

  it('can be conserved in short bursts and does not drain when paused or serving', () => {
    const state = createSlowMoState();

    // Short 0.5s burst
    stepSlowMo(state, 0.5, true, true);
    expect(state.remainingSec).toBeCloseTo(9.5, 5);

    // Release trigger -> conserves remaining 9.5s
    const released = stepSlowMo(state, 2.0, false, true);
    expect(released.active).toBe(false);
    expect(released.justDeactivated).toBe(true);
    expect(state.remainingSec).toBeCloseTo(9.5, 5);

    // Holding trigger while serving/paused (canRun = false) does not drain meter
    const blocked = stepSlowMo(state, 1.0, true, false);
    expect(blocked.active).toBe(false);
    expect(state.remainingSec).toBeCloseTo(9.5, 5);
  });

  it('refills a little at a time when smashing blocks, capped at 10 seconds', () => {
    const state = createSlowMoState(10.0, 5.0);

    // Shattering 3 bricks refills a bit
    const added3 = refillSlowMoForSmash(state, 3, 'shatter', false);
    expect(added3).toBeCloseTo(3 * TUNING.slowMo.refillPerShatteredBrickSec, 5);
    expect(state.remainingSec).toBeGreaterThan(5.0);
    expect(state.remainingSec).toBeLessThan(10.0);

    // Cracked brick refills a small amount too
    const beforeCracked = state.remainingSec;
    const addedCracked = refillSlowMoForSmash(state, 1, 'cracked', false);
    expect(addedCracked).toBeCloseTo(TUNING.slowMo.refillPerCrackedBrickSec, 5);
    expect(state.remainingSec).toBeCloseTo(beforeCracked + addedCracked, 5);

    // Massive shatter caps strictly at 10.0 seconds
    refillSlowMoForSmash(state, 50, 'shatter', true);
    expect(state.remainingSec).toBe(10.0);
  });
});
