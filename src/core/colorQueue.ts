import { TUNING } from '../config/tuning.ts';
import type { ColorIndex, ColorQueueState } from './types.ts';

export type Rng = () => number;

function pickNextColor(
  colorCount: number,
  recentColors: readonly ColorIndex[],
  rng: Rng,
): ColorIndex {
  if (colorCount <= 1) return 0;

  // Avoid generating three identical colors in a row when palette has >= 2 colors.
  const len = recentColors.length;
  const avoidColor =
    len >= 2 && recentColors[len - 1] === recentColors[len - 2]
      ? recentColors[len - 1]
      : undefined;

  if (avoidColor === undefined) {
    return Math.floor(rng() * colorCount) % colorCount;
  }

  const raw = Math.floor(rng() * (colorCount - 1)) % (colorCount - 1);
  return raw >= avoidColor ? raw + 1 : raw;
}

/**
 * Creates a ball color queue with an active ball color and `previewCount`
 * upcoming colors (default 2) shown in the HUD.
 */
export function createColorQueue(
  colorCount: number,
  previewCount: number = TUNING.rules.queuePreviewCount,
  rng: Rng = Math.random,
  initialColors?: readonly ColorIndex[],
): ColorQueueState {
  if (colorCount < 1) {
    throw new RangeError(`colorCount must be >= 1, received ${colorCount}`);
  }
  if (previewCount < 1) {
    throw new RangeError(`previewCount must be >= 1, received ${previewCount}`);
  }

  const totalNeeded = 1 + previewCount;
  const generated: ColorIndex[] = [];

  for (let i = 0; i < totalNeeded; i++) {
    const provided = initialColors?.[i];
    if (provided !== undefined) {
      generated.push(((provided % colorCount) + colorCount) % colorCount);
    } else {
      generated.push(pickNextColor(colorCount, generated, rng));
    }
  }

  return {
    currentColor: generated[0]!,
    upcoming: generated.slice(1),
    colorCount,
  };
}

/**
 * Advances the color queue on paddle hit:
 * ball adopts upcoming[0], and a fresh color is appended to the tail.
 */
export function advanceColorQueue(
  state: ColorQueueState,
  rng: Rng = Math.random,
  forcedNextTail?: ColorIndex,
): { state: ColorQueueState; newColor: ColorIndex } {
  const [nextBallColor, ...rest] = state.upcoming;
  if (nextBallColor === undefined) {
    throw new Error('ColorQueue upcoming array must never be empty.');
  }

  const history = [state.currentColor, ...state.upcoming];
  const tailColor =
    forcedNextTail !== undefined
      ? ((forcedNextTail % state.colorCount) + state.colorCount) % state.colorCount
      : pickNextColor(state.colorCount, history, rng);

  const nextState: ColorQueueState = {
    currentColor: nextBallColor,
    upcoming: [...rest, tailColor],
    colorCount: state.colorCount,
  };

  return { state: nextState, newColor: nextBallColor };
}

/**
 * Returns the upcoming preview colors for the HUD (default 2).
 */
export function peekUpcomingColors(
  state: ColorQueueState,
  count: number = TUNING.rules.queuePreviewCount,
): readonly ColorIndex[] {
  return state.upcoming.slice(0, count);
}
