import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config/tuning.ts';
import {
  createBoard,
  findSameColorGroup,
  findStrandedBricks,
  getBrickAt,
} from '../src/core/board.ts';
import {
  advanceColorQueue,
  createColorQueue,
  peekUpcomingColors,
} from '../src/core/colorQueue.ts';
import {
  applyBallLost,
  applyBrickHit,
  applyPaddleHit,
  createGameSession,
  extractSessionCarryover,
  resolveBrickHit,
} from '../src/core/rules.ts';
import {
  calculateCrackedBrickScore,
  calculateShatterMultiplier,
  calculateShatterScore,
} from '../src/core/scoring.ts';

describe('scoring', () => {
  it('matches every required shatter scoring example (MIN_GROUP = 3)', () => {
    expect(calculateShatterScore(3)).toMatchObject({
      count: 3,
      multiplier: 1.0,
      basePoints: 300,
      colorMatch: false,
      bonusPoints: 0,
      points: 300,
    });
    expect(calculateShatterScore(4)).toMatchObject({
      count: 4,
      multiplier: 1.5,
      basePoints: 600,
      colorMatch: false,
      points: 600,
    });
    expect(calculateShatterScore(5)).toMatchObject({
      count: 5,
      multiplier: 2.0,
      basePoints: 1000,
      colorMatch: false,
      points: 1000,
    });
    expect(calculateShatterScore(8)).toMatchObject({
      count: 8,
      multiplier: 3.5,
      basePoints: 2800,
      colorMatch: false,
      points: 2800,
    });
  });

  it('awards a +50% color-match bonus when shattered with a same-colored ball', () => {
    expect(calculateShatterScore(3, 3, true)).toMatchObject({
      basePoints: 300,
      colorMatch: true,
      bonusPoints: 150,
      points: 450,
    });
    expect(calculateShatterScore(4, 3, true)).toMatchObject({
      basePoints: 600,
      colorMatch: true,
      bonusPoints: 300,
      points: 900,
    });
    expect(calculateShatterScore(5, 3, true)).toMatchObject({
      basePoints: 1000,
      colorMatch: true,
      bonusPoints: 500,
      points: 1500,
    });
    expect(calculateShatterScore(8, 3, true)).toMatchObject({
      basePoints: 2800,
      colorMatch: true,
      bonusPoints: 1400,
      points: 4200,
    });
  });

  it('computes cracked brick score as 100 base points', () => {
    expect(calculateCrackedBrickScore()).toBe(100);
  });

  it('throws if shatter count is smaller than MIN_GROUP', () => {
    expect(() => calculateShatterMultiplier(2)).toThrow(RangeError);
  });
});

describe('groups & flood fill', () => {
  it('recolors a group of 1 without shattering', () => {
    // 3-brick cluster so none are stranded: [0, 1, 2]
    const board = createBoard([[0, 1, 2]], 4);
    const result = resolveBrickHit(board, 0, 0, 2);

    expect(result.kind).toBe('recolor');
    if (result.kind === 'recolor') {
      expect(result.recolored).toHaveLength(1);
      expect(result.previousColor).toBe(0);
      expect(result.newColor).toBe(2);
      expect(result.wasSameColorCycle).toBe(false);
    }
    expect(getBrickAt(board, 0, 0)?.color).toBe(2);
    expect(board.bricks.size).toBe(3);
  });

  it('recolors a group of 2 without shattering', () => {
    // Two adjacent color-0 bricks next to a color-1 brick -> 3 total, so not stranded
    const board = createBoard([[0, 0, 1]], 4);
    const result = resolveBrickHit(board, 0, 0, 2);

    expect(result.kind).toBe('recolor');
    if (result.kind === 'recolor') {
      expect(result.recolored).toHaveLength(2);
      expect(result.newColor).toBe(2);
    }
    expect(getBrickAt(board, 0, 0)?.color).toBe(2);
    expect(getBrickAt(board, 0, 1)?.color).toBe(2);
    expect(getBrickAt(board, 0, 2)?.color).toBe(1);
    expect(board.bricks.size).toBe(3);
  });

  it('shatters a group of 3 regardless of ball color (and grants bonus on color match)', () => {
    const board = createBoard(
      [
        [1, 1, 1, 0],
        [null, null, null, null],
        [0, 2, 3, null],
      ],
      4,
    );
    // Ball color is 3 (different from brick color 1), still shatters for base 300!
    const result = resolveBrickHit(board, 0, 1, 3);

    expect(result.kind).toBe('shatter');
    if (result.kind === 'shatter') {
      expect(result.shattered).toHaveLength(3);
      expect(result.score).toMatchObject({
        count: 3,
        multiplier: 1,
        colorMatch: false,
        points: 300,
      });
      expect(result.strandedSwept).toHaveLength(0);
      expect(result.remainingBricks).toBe(4);
      expect(result.levelCleared).toBe(false);
    }
    expect(getBrickAt(board, 0, 0)).toBeUndefined();
    expect(getBrickAt(board, 0, 1)).toBeUndefined();
    expect(getBrickAt(board, 0, 2)).toBeUndefined();
    // Remaining isolated brick at (0,3) is now stranded/cracked (while row 2 remains live)
    expect(getBrickAt(board, 0, 3)?.cracked).toBe(true);

    // Same-colored ball (color 1) shattering a color-1 group of 3 awards +50% bonus (450)!
    const matchBoard = createBoard([[1, 1, 1]], 4);
    const matchRes = resolveBrickHit(matchBoard, 0, 0, 1);
    expect(matchRes.kind).toBe('shatter');
    if (matchRes.kind === 'shatter') {
      expect(matchRes.score).toMatchObject({
        count: 3,
        multiplier: 1,
        basePoints: 300,
        colorMatch: true,
        bonusPoints: 150,
        points: 450,
      });
    }
  });

  it('shatters a group of 8 for 2800 points (3.5x multiplier) and records BFS distances', () => {
    // 2x4 block of color 2 = 8 bricks
    const board = createBoard(
      [
        [2, 2, 2, 2],
        [2, 2, 2, 2],
      ],
      4,
    );
    const result = resolveBrickHit(board, 0, 0, 0);

    expect(result.kind).toBe('shatter');
    if (result.kind === 'shatter') {
      expect(result.shattered).toHaveLength(8);
      expect(result.score).toMatchObject({
        count: 8,
        multiplier: 3.5,
        colorMatch: false,
        points: 2800,
      });
      expect(result.levelCleared).toBe(true);
      expect(result.distances.get(result.struck.id)).toBe(0);
      // Farthest corner (1, 3) is Manhattan distance 4 from (0, 0)
      const maxDist = Math.max(...result.distances.values());
      expect(maxDist).toBe(4);
    }
  });

  it('does NOT count diagonal neighbors as part of a group', () => {
    // Color 0 forms a diagonal of 3, surrounded by other colors so cluster >= 3
    const board = createBoard(
      [
        [0, 1, 2],
        [1, 0, 1],
        [2, 1, 0],
      ],
      4,
    );
    const { bricks } = findSameColorGroup(board, 1, 1);
    expect(bricks).toHaveLength(1);
    expect(getBrickAt(board, 1, 1)?.primed).toBe(false);

    // Hitting center color-0 brick with color 3 recolors ONLY center (not diagonal 0s)
    const result = resolveBrickHit(board, 1, 1, 3);
    expect(result.kind).toBe('recolor');
    if (result.kind === 'recolor') {
      expect(result.recolored).toHaveLength(1);
    }
    expect(getBrickAt(board, 0, 0)?.color).toBe(0);
    expect(getBrickAt(board, 1, 1)?.color).toBe(3);
    expect(getBrickAt(board, 2, 2)?.color).toBe(0);
  });
});

describe('same-color hits and priming', () => {
  it('cycles to the next color in the palette when ball color equals brick color', () => {
    const board = createBoard([[2, 2, 0]], 4);
    // Hitting color-2 pair with a color-2 ball cycles them to color 3
    const first = resolveBrickHit(board, 0, 0, 2);
    expect(first.kind).toBe('recolor');
    if (first.kind === 'recolor') {
      expect(first.wasSameColorCycle).toBe(true);
      expect(first.newColor).toBe(3);
      expect(first.recolored).toHaveLength(2);
    }
    expect(getBrickAt(board, 0, 0)?.color).toBe(3);
    expect(getBrickAt(board, 0, 1)?.color).toBe(3);

    // Hitting color-3 pair with a color-3 ball wraps around to color 0 (merging with col 2!)
    const second = resolveBrickHit(board, 0, 0, 3);
    expect(second.kind).toBe('recolor');
    if (second.kind === 'recolor') {
      expect(second.wasSameColorCycle).toBe(true);
      expect(second.newColor).toBe(0);
      expect(second.remainingBricks).toBe(3); // never shatters on recolor
    }
    // Now all 3 are color 0 and PRIMED
    expect(getBrickAt(board, 0, 0)?.primed).toBe(true);
    expect(getBrickAt(board, 0, 1)?.primed).toBe(true);
    expect(getBrickAt(board, 0, 2)?.primed).toBe(true);
  });

  it('merging into a group of >= MIN_GROUP primes it without shattering, then next hit shatters it', () => {
    // [0, 1, 1] -> hit (0,0) with color 1 -> merges into [1, 1, 1] (primed, NOT shattered!)
    const board = createBoard([[0, 1, 1]], 4);
    expect(getBrickAt(board, 0, 0)?.primed).toBe(false);
    expect(getBrickAt(board, 0, 1)?.primed).toBe(false);

    const mergeHit = resolveBrickHit(board, 0, 0, 1);
    expect(mergeHit.kind).toBe('recolor');
    expect(board.bricks.size).toBe(3);
    if (mergeHit.kind === 'recolor') {
      expect(mergeHit.newlyPrimed).toHaveLength(3);
    }
    expect(getBrickAt(board, 0, 0)?.primed).toBe(true);
    expect(getBrickAt(board, 0, 1)?.primed).toBe(true);
    expect(getBrickAt(board, 0, 2)?.primed).toBe(true);

    // Next hit on ANY brick in the primed group shatters it, even with a mismatched ball color (3)
    const shatterHit = resolveBrickHit(board, 0, 2, 3);
    expect(shatterHit.kind).toBe('shatter');
    if (shatterHit.kind === 'shatter') {
      expect(shatterHit.shattered).toHaveLength(3);
      expect(shatterHit.score.points).toBe(300);
      expect(shatterHit.levelCleared).toBe(true);
    }
    expect(board.bricks.size).toBe(0);
  });
});

describe('stranded / cracked bricks', () => {
  it('marks any-color connected clusters smaller than MIN_GROUP as cracked', () => {
    // Cluster A (size 1): (0,0)
    // Cluster B (size 2, mixed colors): (0,2), (0,3)
    // Cluster C (size 3, mixed colors): (2,0), (2,1), (2,2) -> NOT stranded
    const board = createBoard(
      [
        [0, null, 1, 2],
        [null, null, null, null],
        [0, 1, 2, null],
      ],
      4,
    );

    const stranded = findStrandedBricks(board);
    expect(stranded).toHaveLength(3);
    expect(getBrickAt(board, 0, 0)?.cracked).toBe(true);
    expect(getBrickAt(board, 0, 2)?.cracked).toBe(true);
    expect(getBrickAt(board, 0, 3)?.cracked).toBe(true);

    expect(getBrickAt(board, 2, 0)?.cracked).toBe(false);
    expect(getBrickAt(board, 2, 1)?.cracked).toBe(false);
    expect(getBrickAt(board, 2, 2)?.cracked).toBe(false);
  });

  it('breaks each cracked brick in 1 hit for 100 points while live bricks remain', () => {
    // 2-brick stranded island [0, 0] plus a live 3-brick cluster [1, 2, 3] elsewhere
    const board = createBoard(
      [
        [0, 0, null, null, null],
        [null, null, 1, 2, 3],
      ],
      4,
    );
    expect(getBrickAt(board, 0, 0)?.cracked).toBe(true);
    expect(getBrickAt(board, 0, 1)?.cracked).toBe(true);
    expect(getBrickAt(board, 1, 2)?.cracked).toBe(false);

    const hit1 = resolveBrickHit(board, 0, 0, 2);
    expect(hit1.kind).toBe('cracked');
    if (hit1.kind === 'cracked') {
      expect(hit1.points).toBe(100);
      expect(hit1.strandedSwept).toHaveLength(0);
      expect(hit1.strandedPenalty).toBe(0);
      expect(hit1.remainingBricks).toBe(4);
      expect(hit1.levelCleared).toBe(false);
    }

    const hit2 = resolveBrickHit(board, 0, 1, 0);
    expect(hit2.kind).toBe('cracked');
    if (hit2.kind === 'cracked') {
      expect(hit2.points).toBe(100);
      expect(hit2.strandedSwept).toHaveLength(0);
      expect(hit2.strandedPenalty).toBe(0);
      expect(hit2.remainingBricks).toBe(3);
      expect(hit2.levelCleared).toBe(false);
    }
  });

  it('marks newly orphaned bricks as cracked while other live clusters remain', () => {
    // Shattering the three 0s strands [2] (size 1) and [1, 2] (size 2), while row 2 stays live
    const board = createBoard(
      [
        [2, 0, 0, 0, 1, 2],
        [null, null, null, null, null, null],
        [1, 2, 3, null, null, null],
      ],
      4,
    );
    expect(getBrickAt(board, 0, 0)?.cracked).toBe(false);
    expect(getBrickAt(board, 0, 4)?.cracked).toBe(false);
    expect(getBrickAt(board, 0, 5)?.cracked).toBe(false);

    const res = resolveBrickHit(board, 0, 2, 3);
    expect(res.kind).toBe('shatter');
    if (res.kind === 'shatter') {
      expect(res.newlyCracked).toHaveLength(3);
      expect(res.strandedSwept).toHaveLength(0);
      expect(res.strandedPenalty).toBe(0);
    }
    expect(getBrickAt(board, 0, 0)?.cracked).toBe(true);
    expect(getBrickAt(board, 0, 4)?.cracked).toBe(true);
    expect(getBrickAt(board, 0, 5)?.cracked).toBe(true);
  });

  it('auto-shatters all remaining bricks and deducts 500 pts each when ONLY cracked stranded blocks remain', () => {
    // [2, 0, 0, 0, 1, 2] -> shattering the three 0s leaves ONLY 3 cracked stranded bricks!
    const board = createBoard([[2, 0, 0, 0, 1, 2]], 4);
    const session = createGameSession(board, () => 0.1, [3, 1, 2], {
      lives: 2,
      runScore: 2_500,
      levelScore: 400,
    });

    // Shattering three 0s with color-3 ball yields +300, then sweeps 3 stranded bricks for -1500
    const { result, bonusBallsAwarded } = applyBrickHit(session, 0, 2);
    expect(result.kind).toBe('shatter');
    if (result.kind === 'shatter') {
      expect(result.score.points).toBe(300);
      expect(result.strandedSwept).toHaveLength(3);
      expect(result.strandedPenalty).toBe(1500);
      expect(result.remainingBricks).toBe(0);
      expect(result.levelCleared).toBe(true);
    }
    // runScore: 2500 + 300 - 1500 = 1300; level score clamped at 0 (400 + 300 - 1500 -> 0)
    expect(session.runScore).toBe(1300);
    expect(session.score).toBe(0);
    expect(session.status).toBe('won');
    // Level still clears and awards +1 free ball (2 -> 3)
    expect(bonusBallsAwarded).toBe(1);
    expect(session.lives).toBe(3);

    // Also verify epic slow-motion threshold is 7 blocks
    expect(TUNING.effects.megaShatterThreshold).toBe(7);
  });
});

describe('color queue & game session', () => {
  it('cycles ball color from queue on paddle hit and always previews next 2 colors', () => {
    const queue = createColorQueue(4, 2, () => 0.5, [0, 1, 2]);
    expect(queue.currentColor).toBe(0);
    expect(peekUpcomingColors(queue)).toEqual([1, 2]);

    const step1 = advanceColorQueue(queue, () => 0, 3);
    expect(step1.newColor).toBe(1);
    expect(step1.state.currentColor).toBe(1);
    expect(peekUpcomingColors(step1.state)).toEqual([2, 3]);

    const step2 = advanceColorQueue(step1.state, () => 0, 0);
    expect(step2.newColor).toBe(2);
    expect(peekUpcomingColors(step2.state)).toEqual([3, 0]);
  });

  it('tracks 3 lives, paddle color shifts, scoring, win, and game over', () => {
    const board = createBoard([[1, 1, 1]], 4);
    const session = createGameSession(board, () => 0.1, [0, 2, 3]);

    expect(session.lives).toBe(3);
    expect(session.colorQueue.currentColor).toBe(0);

    // Paddle hit takes next color (2)
    const nextColor = applyPaddleHit(session, () => 0.5);
    expect(nextColor).toBe(2);
    expect(session.colorQueue.currentColor).toBe(2);

    // Lose 2 lives -> still alive
    expect(applyBallLost(session)).toEqual({ livesRemaining: 2, gameOver: false });
    expect(applyBallLost(session)).toEqual({ livesRemaining: 1, gameOver: false });

    // Clear remaining primed group -> win!
    const { result: hit } = applyBrickHit(session, 0, 0);
    expect(hit.kind).toBe('shatter');
    expect(session.score).toBe(300);
    expect(session.status).toBe('won');

    // Losing last life in a fresh session triggers game over
    const session2 = createGameSession(createBoard([[0, 1, 2]], 4), () => 0.2);
    applyBallLost(session2);
    applyBallLost(session2);
    const finalMiss = applyBallLost(session2);
    expect(finalMiss).toEqual({ livesRemaining: 0, gameOver: true });
    expect(session2.status).toBe('lost');
  });

  it('persists balls across levels and awards +1 free ball per level cleared (max 3)', () => {
    const board1 = createBoard(
      [
        [1, 1, 1],
        [2, 2, 2],
      ],
      4,
    );
    const session1 = createGameSession(board1, () => 0.1, [0, 2, 3]);

    // Player loses 2 balls on level 1 (1 ball left)
    applyBallLost(session1);
    applyBallLost(session1);
    expect(session1.lives).toBe(1);

    // Mid-level shatter (even crossing 50,000 points) does NOT award a free ball anymore
    session1.runScore = 49_900;
    const midHit = applyBrickHit(session1, 0, 0);
    expect(midHit.result.levelCleared).toBe(false);
    expect(midHit.bonusBallsAwarded).toBe(0);
    expect(session1.lives).toBe(1);

    // Clearing the rest of level 1 awards +1 free ball (1 -> 2)
    const clear1 = applyBrickHit(session1, 1, 0);
    expect(clear1.result.levelCleared).toBe(true);
    expect(clear1.bonusBallsAwarded).toBe(1);
    expect(session1.lives).toBe(2);

    // Carry over to level 2: updated balls (2) and runScore persist!
    const carryover1 = extractSessionCarryover(session1, false);
    const board2 = createBoard([[2, 2, 2]], 4);
    const session2 = createGameSession(board2, () => 0.2, [0, 1, 3], carryover1);
    expect(session2.lives).toBe(2);
    expect(session2.score).toBe(0);
    expect(session2.runScore).toBe(session1.runScore);

    // Beating level 2 awards +1 free ball (2 -> 3)
    const clear2 = applyBrickHit(session2, 0, 0);
    expect(clear2.bonusBallsAwarded).toBe(1);
    expect(session2.lives).toBe(3);

    // Beating level 3 while already at 3 balls must NEVER exceed 3 balls!
    const board3 = createBoard([[0, 0, 0]], 4);
    const session3 = createGameSession(
      board3,
      () => 0.2,
      [1, 2, 3],
      extractSessionCarryover(session2, false),
    );
    const clear3 = applyBrickHit(session3, 0, 0);
    expect(clear3.result.levelCleared).toBe(true);
    expect(clear3.bonusBallsAwarded).toBe(0);
    expect(session3.lives).toBe(3);
  });
});
