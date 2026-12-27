import { TUNING } from '../config/tuning.ts';
import {
  coordKey,
  findSameColorGroup,
  getBrickAt,
  refreshBoardStates,
} from './board.ts';
import { advanceColorQueue, createColorQueue, type Rng } from './colorQueue.ts';
import { calculateCrackedBrickScore, calculateShatterScore } from './scoring.ts';
import type {
  BoardState,
  Brick,
  ColorIndex,
  GameSessionState,
  HitResult,
} from './types.ts';

export interface SessionCarryover {
  readonly lives: number;
  readonly runScore: number;
  readonly levelScore?: number;
}

/**
 * If every remaining brick on the board is cracked/stranded (so no valid groups
 * remain anywhere in the level), automatically shatter them all and apply a
 * 500-point penalty per swept brick.
 */
function sweepIfOnlyStrandedRemain(board: BoardState): {
  swept: Brick[];
  penalty: number;
} {
  if (board.bricks.size === 0) {
    return { swept: [], penalty: 0 };
  }
  for (const brick of board.bricks.values()) {
    if (!brick.cracked) {
      return { swept: [], penalty: 0 };
    }
  }
  const swept = Array.from(board.bricks.values());
  board.bricks.clear();
  return {
    swept,
    penalty: swept.length * TUNING.scoring.strandedSweepPenaltyPoints,
  };
}

/**
 * Computes the next palette color for Rule 3's same-color guarantee:
 * if a brick already matches the ball color, advance to the next color in the palette.
 */
export function getRecolorTarget(
  brickColor: ColorIndex,
  ballColor: ColorIndex,
  colorCount: number,
): { targetColor: ColorIndex; wasSameColorCycle: boolean } {
  if (brickColor === ballColor) {
    return {
      targetColor: (ballColor + 1) % colorCount,
      wasSameColorCycle: true,
    };
  }
  return {
    targetColor: ballColor,
    wasSameColorCycle: false,
  };
}

/**
 * Resolves a single brick hit according to the exact Prismbreak core rules:
 * 1. If the struck brick is stranded/cracked, it breaks immediately for base points (100).
 * 2. Otherwise, BEFORE changing any color, find the 4-way same-color group from the struck brick:
 *    - If group size >= MIN_GROUP: the entire group shatters, regardless of ball color.
 *      If the ball color matches the group color, awards the +50% color-match bonus.
 *    - Otherwise: every brick in the group changes to the ball's color (or the next
 *      palette color if it already matches the ball's color). Recoloring never shatters
 *      bricks by itself; any newly formed group of >= MIN_GROUP becomes primed.
 * 3. Recompute primed and stranded/cracked states for all remaining bricks.
 * 4. If only cracked, stranded bricks remain in the level, auto-shatter them all
 *    for -500 points each and clear the level.
 */
export function resolveBrickHit(
  board: BoardState,
  row: number,
  col: number,
  ballColor: ColorIndex,
  minGroup: number = TUNING.rules.minGroup,
): HitResult {
  const struck = getBrickAt(board, row, col);
  if (!struck) {
    throw new Error(`No brick exists at (${row}, ${col}).`);
  }

  // Rule 6: Stranded/cracked bricks break in one hit for base points.
  if (struck.cracked) {
    board.bricks.delete(coordKey(row, col));
    const { newlyCracked, newlyPrimed } = refreshBoardStates(board, minGroup);
    const { swept: strandedSwept, penalty: strandedPenalty } =
      sweepIfOnlyStrandedRemain(board);
    const remainingBricks = board.bricks.size;
    return {
      kind: 'cracked',
      struck,
      points: calculateCrackedBrickScore(),
      remainingBricks,
      levelCleared: remainingBricks === 0,
      newlyCracked,
      newlyPrimed,
      strandedSwept,
      strandedPenalty,
    };
  }

  // Rule 2 & 3: Check same-color group BEFORE changing any color.
  const { bricks: group, distances } = findSameColorGroup(board, row, col);

  if (group.length >= minGroup) {
    for (const brick of group) {
      board.bricks.delete(coordKey(brick.row, brick.col));
    }
    const colorMatch = ballColor === struck.color;
    const score = calculateShatterScore(group.length, minGroup, colorMatch);
    const { newlyCracked, newlyPrimed } = refreshBoardStates(board, minGroup);
    const { swept: strandedSwept, penalty: strandedPenalty } =
      sweepIfOnlyStrandedRemain(board);
    const remainingBricks = board.bricks.size;

    return {
      kind: 'shatter',
      struck,
      shattered: group,
      distances,
      score,
      remainingBricks,
      levelCleared: remainingBricks === 0,
      newlyCracked,
      newlyPrimed,
      strandedSwept,
      strandedPenalty,
    };
  }

  // Smaller group: recolor every brick in the group (never shatters by itself).
  const previousColor = struck.color;
  const { targetColor, wasSameColorCycle } = getRecolorTarget(
    previousColor,
    ballColor,
    board.colorCount,
  );

  for (const brick of group) {
    brick.color = targetColor;
  }

  // Rule 4: Recoloring never shatters; merging into >= MIN_GROUP makes the group primed.
  const { primedGroups, newlyPrimed } = refreshBoardStates(board, minGroup);

  return {
    kind: 'recolor',
    struck,
    recolored: group,
    distances,
    previousColor,
    newColor: targetColor,
    wasSameColorCycle,
    primedGroups,
    newlyPrimed,
    remainingBricks: board.bricks.size,
    levelCleared: false,
  };
}

/**
 * Creates a pure game session combining board, color queue, score, lives, and
 * optional carryover (so remaining balls and cumulative campaign run score persist across levels).
 */
export function createGameSession(
  board: BoardState,
  rng: Rng = Math.random,
  initialColors?: readonly ColorIndex[],
  carryover?: SessionCarryover,
): GameSessionState {
  const maxLives = TUNING.rules.maxLives;
  const startingLives = carryover
    ? Math.max(1, Math.min(maxLives, carryover.lives))
    : TUNING.rules.startingLives;
  const runScore = carryover ? Math.max(0, carryover.runScore) : 0;

  return {
    board,
    colorQueue: createColorQueue(
      board.colorCount,
      TUNING.rules.queuePreviewCount,
      rng,
      initialColors,
    ),
    score: carryover?.levelScore ?? 0,
    runScore,
    lives: startingLives,
    status: board.bricks.size === 0 ? 'won' : 'serving',
    elapsedSec: 0,
  };
}

/**
 * Extracts carryover state to persist remaining balls and cumulative run score
 * into the next level or endless wave.
 */
export function extractSessionCarryover(
  session: GameSessionState,
  carryLevelScore: boolean = false,
): SessionCarryover {
  return {
    lives: session.lives,
    runScore: session.runScore,
    levelScore: carryLevelScore ? session.score : 0,
  };
}

/**
 * Rule 1: Each time the ball hits the paddle, it takes the next color from the queue.
 */
export function applyPaddleHit(
  session: GameSessionState,
  rng: Rng = Math.random,
): ColorIndex {
  const { state, newColor } = advanceColorQueue(session.colorQueue, rng);
  session.colorQueue = state;
  return newColor;
}

/**
 * Awards +1 free ball when beating a level, strictly capped at maxLives (3).
 * Returns how many bonus balls were actually added to lives on this call.
 */
export function awardLevelClearBonusBall(session: GameSessionState): number {
  const maxLives = TUNING.rules.maxLives;
  const before = session.lives;
  const next = Math.min(maxLives, before + TUNING.rules.levelClearBonusBalls);
  session.lives = next;
  return next - before;
}

/**
 * Applies a brick hit inside a session, updating score, win status,
 * and awarding +1 free ball (capped at 3) when the level is cleared.
 */
export function applyBrickHit(
  session: GameSessionState,
  row: number,
  col: number,
  minGroup: number = TUNING.rules.minGroup,
): { result: HitResult; bonusBallsAwarded: number } {
  const result = resolveBrickHit(
    session.board,
    row,
    col,
    session.colorQueue.currentColor,
    minGroup,
  );

  let gained = 0;
  let penalty = 0;
  if (result.kind === 'shatter') {
    gained = result.score.points;
    penalty = result.strandedPenalty;
  } else if (result.kind === 'cracked') {
    gained = result.points;
    penalty = result.strandedPenalty;
  }

  if (gained > 0) {
    session.score += gained;
    session.runScore += gained;
  }

  if (penalty > 0) {
    session.score = Math.max(0, session.score - penalty);
    session.runScore = Math.max(0, session.runScore - penalty);
  }

  let bonusBallsAwarded = 0;
  if (result.levelCleared) {
    session.status = 'won';
    bonusBallsAwarded = awardLevelClearBonusBall(session);
  }

  return { result, bonusBallsAwarded };
}

/**
 * Rule 7: Player starts with 3 lives and loses one when the ball falls past the paddle.
 */
export function applyBallLost(session: GameSessionState): {
  livesRemaining: number;
  gameOver: boolean;
} {
  session.lives = Math.max(0, session.lives - 1);
  if (session.lives === 0) {
    session.status = 'lost';
    return { livesRemaining: 0, gameOver: true };
  }
  session.status = 'serving';
  return { livesRemaining: session.lives, gameOver: false };
}
