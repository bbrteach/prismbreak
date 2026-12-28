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
  GameMode,
  GameSessionState,
  HitResult,
} from './types.ts';

export interface SessionCarryover {
  readonly mode?: GameMode;
  readonly lives: number;
  readonly runScore: number;
  readonly levelScore?: number;
  readonly levelsClearedInRun?: number;
  readonly nextEndlessBonusBallScore?: number;
}

/**
 * If every remaining brick on the board is cracked/stranded (so no valid groups
 * remain anywhere in the level), automatically shatter them all and apply a
 * penalty per swept brick.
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
 * 1. If the struck brick is stranded/cracked, it breaks immediately for base points.
 * 2. Otherwise, BEFORE changing any color, find the 4-way same-color group from the struck brick:
 *    - If group size >= MIN_GROUP and NOT primed yet: prime the whole group without shattering.
 *    - If group size >= MIN_GROUP and already primed: the entire group shatters, regardless of
 *      ball color. Matching the ball color grants the +50% color-match bonus.
 *    - Otherwise: every brick in the group changes to the ball's color (or the next
 *      palette color if it already matches the ball's color). Recoloring never shatters
 *      bricks by itself; any newly formed group of >= MIN_GROUP becomes primed.
 * 3. Recompute primed and stranded/cracked states for all remaining bricks.
 * 4. If only cracked, stranded bricks remain in the level, auto-shatter them all
 *    for the stranded penalty each and clear the level.
 */
export function resolveBrickHit(
  board: BoardState,
  row: number,
  col: number,
  ballColor: ColorIndex,
  minGroup: number = TUNING.rules.minGroup,
  hitMultiplier: number = 1,
): HitResult {
  const struck = getBrickAt(board, row, col);
  if (!struck) {
    throw new Error(`No brick exists at (${row}, ${col}).`);
  }

  const safeHitMult = Math.max(1, Math.floor(hitMultiplier));

  // Rule 6: Stranded/cracked bricks break in one hit for base points * hitMultiplier.
  if (struck.cracked) {
    board.bricks.delete(coordKey(row, col));
    const { newlyCracked, newlyPrimed } = refreshBoardStates(board, minGroup);
    const { swept: strandedSwept, penalty: strandedPenalty } =
      sweepIfOnlyStrandedRemain(board);
    const remainingBricks = board.bricks.size;
    return {
      kind: 'cracked',
      struck,
      points: calculateCrackedBrickScore(safeHitMult),
      hitMultiplier: safeHitMult,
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
    // Explicit priming rule: 3+ consecutive same-color blocks do NOT shatter until primed
    // (either by hitting the group once or by an adjacent block changing to the same color).
    if (!struck.primed) {
      refreshBoardStates(board, minGroup, new Set([struck.id]));
      return {
        kind: 'prime',
        struck,
        primed: group,
        distances,
        color: struck.color,
        remainingBricks: board.bricks.size,
        levelCleared: false,
      };
    }

    for (const brick of group) {
      board.bricks.delete(coordKey(brick.row, brick.col));
    }
    const colorMatch = ballColor === struck.color;
    const score = calculateShatterScore(group.length, minGroup, colorMatch, safeHitMult);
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

  const activatedIds = new Set<number>();
  for (const brick of group) {
    brick.color = targetColor;
    activatedIds.add(brick.id);
  }

  // Rule 4: Recoloring never shatters; merging into >= MIN_GROUP primes the group
  // (including priming any adjacent unprimed 3+ group of targetColor).
  const { primedGroups, newlyPrimed } = refreshBoardStates(board, minGroup, activatedIds);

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
 * Computes the next Endless bonus-ball score milestone above `currentScore`.
 */
export function computeNextEndlessBonusScore(currentScore: number): number {
  const step = TUNING.rules.endlessBonusBallScoreStep;
  const clean = Math.max(0, Math.floor(currentScore));
  return (Math.floor(clean / step) + 1) * step;
}

/**
 * Creates a pure game session combining board, color queue, score, lives, hit combo
 * multiplier, mode-specific free ball tracking, and optional carryover across levels.
 */
export function createGameSession(
  board: BoardState,
  rng: Rng = Math.random,
  initialColors?: readonly ColorIndex[],
  carryover?: SessionCarryover,
  mode: GameMode = carryover?.mode ?? 'campaign',
): GameSessionState {
  const maxLives = TUNING.rules.maxLives;
  const startingLives = carryover
    ? Math.max(1, Math.min(maxLives, carryover.lives))
    : TUNING.rules.startingLives;
  const runScore = carryover ? Math.max(0, carryover.runScore) : 0;
  const levelsClearedInRun = carryover
    ? Math.max(0, Math.floor(carryover.levelsClearedInRun ?? 0))
    : 0;
  const nextEndlessBonusBallScore =
    carryover?.nextEndlessBonusBallScore !== undefined
      ? Math.max(
          TUNING.rules.endlessBonusBallScoreStep,
          Math.floor(carryover.nextEndlessBonusBallScore),
        )
      : computeNextEndlessBonusScore(runScore);

  return {
    mode,
    board,
    colorQueue: createColorQueue(
      board.colorCount,
      TUNING.rules.queuePreviewCount,
      rng,
      initialColors,
    ),
    score: carryover?.levelScore ?? 0,
    runScore,
    hitMultiplier: 1,
    levelsClearedInRun,
    nextEndlessBonusBallScore,
    lives: startingLives,
    status: board.bricks.size === 0 ? 'won' : 'serving',
    elapsedSec: 0,
  };
}

/**
 * Extracts carryover state to persist remaining balls, cumulative run score,
 * and free-ball progression into the next level or endless wave.
 */
export function extractSessionCarryover(
  session: GameSessionState,
  carryLevelScore: boolean = false,
): SessionCarryover {
  return {
    mode: session.mode,
    lives: session.lives,
    runScore: session.runScore,
    levelScore: carryLevelScore ? session.score : 0,
    levelsClearedInRun: session.levelsClearedInRun,
    nextEndlessBonusBallScore: session.nextEndlessBonusBallScore,
  };
}

/**
 * Rule 1: Each time the ball hits the paddle, it takes the next color from the queue
 * and resets the brick-hit combo multiplier back to 1.
 */
export function applyPaddleHit(
  session: GameSessionState,
  rng: Rng = Math.random,
): ColorIndex {
  const { state, newColor } = advanceColorQueue(session.colorQueue, rng);
  session.colorQueue = state;
  session.hitMultiplier = 1;
  return newColor;
}

/**
 * Awards bonus ball(s) up to maxLives (3). Returns how many were actually added.
 */
export function awardBonusBalls(
  session: GameSessionState,
  count: number = TUNING.rules.levelClearBonusBalls,
): number {
  const maxLives = TUNING.rules.maxLives;
  const before = session.lives;
  const next = Math.min(maxLives, before + Math.max(0, Math.floor(count)));
  session.lives = next;
  return next - before;
}

/**
 * Returns how many additional campaign levels must be cleared to earn the next free ball.
 */
export function getCampaignLevelsUntilBonusBall(levelsClearedInRun: number): number {
  const interval = TUNING.rules.campaignBonusBallEveryLevels;
  const rem = Math.max(0, Math.floor(levelsClearedInRun)) % interval;
  return interval - rem;
}

/**
 * Applies a brick hit inside a session:
 * - Scores points using the active `hitMultiplier` (starts at 1)
 * - Increments `hitMultiplier` by +1 on every brick hit
 * - Deducts stranded-sweep penalties (clamped at 0)
 * - Endless mode: awards +1 free ball (capped at 3) each time score crosses a 1,000,000 milestone
 * - Campaign mode: awards +1 free ball (capped at 3) every 3 levels cleared
 */
export function applyBrickHit(
  session: GameSessionState,
  row: number,
  col: number,
  minGroup: number = TUNING.rules.minGroup,
): {
  result: HitResult;
  bonusBallsAwarded: number;
  hitMultiplierUsed: number;
  nextHitMultiplier: number;
} {
  const hitMultiplierUsed = Math.max(1, Math.floor(session.hitMultiplier));
  const result = resolveBrickHit(
    session.board,
    row,
    col,
    session.colorQueue.currentColor,
    minGroup,
    hitMultiplierUsed,
  );

  // Every brick hit increases the combo multiplier by 1 until paddle hit or ball loss.
  session.hitMultiplier = hitMultiplierUsed + 1;

  let gained = 0;
  let penalty = 0;
  if (result.kind === 'shatter') {
    gained = result.score.points;
    penalty = result.strandedPenalty;
  } else if (result.kind === 'cracked') {
    gained = result.points;
    penalty = result.strandedPenalty;
  }

  let bonusBallsAwarded = 0;

  if (gained > 0) {
    session.score += gained;
    session.runScore += gained;

    if (session.mode === 'endless') {
      const step = TUNING.rules.endlessBonusBallScoreStep;
      while (session.runScore >= session.nextEndlessBonusBallScore) {
        session.nextEndlessBonusBallScore += step;
        bonusBallsAwarded += awardBonusBalls(session, TUNING.rules.levelClearBonusBalls);
      }
    }
  }

  if (penalty > 0) {
    session.score = Math.max(0, session.score - penalty);
    session.runScore = Math.max(0, session.runScore - penalty);
  }

  if (result.levelCleared) {
    session.status = 'won';
    if (session.mode === 'campaign') {
      session.levelsClearedInRun += 1;
      if (session.levelsClearedInRun % TUNING.rules.campaignBonusBallEveryLevels === 0) {
        bonusBallsAwarded += awardBonusBalls(session, TUNING.rules.levelClearBonusBalls);
      }
    }
  }

  return {
    result,
    bonusBallsAwarded,
    hitMultiplierUsed,
    nextHitMultiplier: session.hitMultiplier,
  };
}

/**
 * Rule 7: Player starts with 3 lives and loses one when the ball falls past the paddle.
 * Resets the brick-hit combo multiplier back to 1.
 */
export function applyBallLost(session: GameSessionState): {
  livesRemaining: number;
  gameOver: boolean;
} {
  session.hitMultiplier = 1;
  session.lives = Math.max(0, session.lives - 1);
  if (session.lives === 0) {
    session.status = 'lost';
    return { livesRemaining: 0, gameOver: true };
  }
  session.status = 'serving';
  return { livesRemaining: session.lives, gameOver: false };
}
