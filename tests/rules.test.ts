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
  it('matches every 10x shatter scoring example (MIN_GROUP = 3, hitMultiplier = 1)', () => {
    expect(calculateShatterScore(3)).toMatchObject({
      count: 3,
      multiplier: 1.0,
      basePoints: 3000,
      colorMatch: false,
      bonusPoints: 0,
      hitMultiplier: 1,
      points: 3000,
    });
    expect(calculateShatterScore(4)).toMatchObject({
      count: 4,
      multiplier: 1.5,
      basePoints: 6000,
      colorMatch: false,
      hitMultiplier: 1,
      points: 6000,
    });
    expect(calculateShatterScore(5)).toMatchObject({
      count: 5,
      multiplier: 2.0,
      basePoints: 10000,
      colorMatch: false,
      hitMultiplier: 1,
      points: 10000,
    });
    expect(calculateShatterScore(8)).toMatchObject({
      count: 8,
      multiplier: 3.5,
      basePoints: 28000,
      colorMatch: false,
      hitMultiplier: 1,
      points: 28000,
    });
  });

  it('awards a +50% color-match bonus and applies brick-hit combo multiplier', () => {
    expect(calculateShatterScore(3, 3, true)).toMatchObject({
      basePoints: 3000,
      colorMatch: true,
      bonusPoints: 1500,
      hitMultiplier: 1,
      points: 4500,
    });
    expect(calculateShatterScore(4, 3, true)).toMatchObject({
      basePoints: 6000,
      colorMatch: true,
      bonusPoints: 3000,
      hitMultiplier: 1,
      points: 9000,
    });
    expect(calculateShatterScore(5, 3, true)).toMatchObject({
      basePoints: 10000,
      colorMatch: true,
      bonusPoints: 5000,
      hitMultiplier: 1,
      points: 15000,
    });
    expect(calculateShatterScore(8, 3, true)).toMatchObject({
      basePoints: 28000,
      colorMatch: true,
      bonusPoints: 14000,
      hitMultiplier: 1,
      points: 42000,
    });
    // Combo multiplier multiplies the post-color-match total cleanly
    expect(calculateShatterScore(3, 3, true, 4)).toMatchObject({
      basePoints: 3000,
      bonusPoints: 1500,
      hitMultiplier: 4,
      points: 18000,
    });
  });

  it('computes cracked brick score as 1,000 base points scaled by combo multiplier', () => {
    expect(calculateCrackedBrickScore()).toBe(1000);
    expect(calculateCrackedBrickScore(3)).toBe(3000);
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

  it('requires 3+ same-color bricks to be hit once to prime before shattering on next hit', () => {
    const board = createBoard(
      [
        [1, 1, 1, 0],
        [null, null, null, null],
        [0, 2, 3, null],
      ],
      4,
    );
    // 3 consecutive color-1 bricks start UNPRIMED until hit or merged!
    expect(getBrickAt(board, 0, 0)?.primed).toBe(false);
    expect(getBrickAt(board, 0, 1)?.primed).toBe(false);
    expect(getBrickAt(board, 0, 2)?.primed).toBe(false);

    // 1st hit primes the group without shattering or recoloring
    const primeRes = resolveBrickHit(board, 0, 1, 3);
    expect(primeRes.kind).toBe('prime');
    if (primeRes.kind === 'prime') {
      expect(primeRes.primed).toHaveLength(3);
      expect(primeRes.color).toBe(1);
      expect(primeRes.remainingBricks).toBe(7);
      expect(primeRes.levelCleared).toBe(false);
    }
    expect(getBrickAt(board, 0, 0)?.primed).toBe(true);
    expect(getBrickAt(board, 0, 1)?.primed).toBe(true);
    expect(getBrickAt(board, 0, 2)?.primed).toBe(true);

    // 2nd hit shatters regardless of ball color (color 3 != 1 -> base 3,000)
    const result = resolveBrickHit(board, 0, 1, 3);
    expect(result.kind).toBe('shatter');
    if (result.kind === 'shatter') {
      expect(result.shattered).toHaveLength(3);
      expect(result.score).toMatchObject({
        count: 3,
        multiplier: 1,
        colorMatch: false,
        points: 3000,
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

    // Same-colored ball (color 1) shattering a primed color-1 group of 3 awards +50% bonus (4,500)!
    const matchBoard = createBoard([[1, 1, 1]], 4);
    expect(resolveBrickHit(matchBoard, 0, 0, 2).kind).toBe('prime');
    const matchRes = resolveBrickHit(matchBoard, 0, 0, 1);
    expect(matchRes.kind).toBe('shatter');
    if (matchRes.kind === 'shatter') {
      expect(matchRes.score).toMatchObject({
        count: 3,
        multiplier: 1,
        basePoints: 3000,
        colorMatch: true,
        bonusPoints: 1500,
        points: 4500,
      });
    }
  });

  it('shatters a primed group of 8 for 28,000 points (3.5x multiplier) and records BFS distances', () => {
    // 2x4 block of color 2 = 8 bricks (starts unprimed -> 1st hit primes -> 2nd hit shatters)
    const board = createBoard(
      [
        [2, 2, 2, 2],
        [2, 2, 2, 2],
      ],
      4,
    );
    expect(getBrickAt(board, 0, 0)?.primed).toBe(false);
    const first = resolveBrickHit(board, 0, 0, 0);
    expect(first.kind).toBe('prime');
    expect(getBrickAt(board, 1, 3)?.primed).toBe(true);

    const result = resolveBrickHit(board, 0, 0, 0);
    expect(result.kind).toBe('shatter');
    if (result.kind === 'shatter') {
      expect(result.shattered).toHaveLength(8);
      expect(result.score).toMatchObject({
        count: 8,
        multiplier: 3.5,
        colorMatch: false,
        points: 28000,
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

  it('merging into an unprimed group of >= MIN_GROUP primes the entire merged group without shattering', () => {
    // [0, 1, 1, 1] -> the three 1s start unprimed; changing (0,0) to color 1 merges & primes all 4!
    const board = createBoard([[0, 1, 1, 1]], 4);
    expect(getBrickAt(board, 0, 0)?.primed).toBe(false);
    expect(getBrickAt(board, 0, 1)?.primed).toBe(false);
    expect(getBrickAt(board, 0, 2)?.primed).toBe(false);
    expect(getBrickAt(board, 0, 3)?.primed).toBe(false);

    const mergeHit = resolveBrickHit(board, 0, 0, 1);
    expect(mergeHit.kind).toBe('recolor');
    expect(board.bricks.size).toBe(4);
    if (mergeHit.kind === 'recolor') {
      expect(mergeHit.newlyPrimed).toHaveLength(4);
    }
    for (let c = 0; c < 4; c++) {
      expect(getBrickAt(board, 0, c)?.primed).toBe(true);
    }

    // Next hit on ANY brick in the primed group shatters all 4 for 6,000 pts!
    const shatterHit = resolveBrickHit(board, 0, 3, 3);
    expect(shatterHit.kind).toBe('shatter');
    if (shatterHit.kind === 'shatter') {
      expect(shatterHit.shattered).toHaveLength(4);
      expect(shatterHit.score.points).toBe(6000);
      expect(shatterHit.levelCleared).toBe(true);
    }
    expect(board.bricks.size).toBe(0);
  });
});

describe('stranded / cracked bricks', () => {
  it('marks any-color connected clusters smaller than MIN_GROUP as cracked', () => {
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

  it('breaks each cracked brick in 1 hit for 1,000 base points while live bricks remain', () => {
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
      expect(hit1.points).toBe(1000);
      expect(hit1.strandedSwept).toHaveLength(0);
      expect(hit1.strandedPenalty).toBe(0);
      expect(hit1.remainingBricks).toBe(4);
      expect(hit1.levelCleared).toBe(false);
    }

    const hit2 = resolveBrickHit(board, 0, 1, 0);
    expect(hit2.kind).toBe('cracked');
    if (hit2.kind === 'cracked') {
      expect(hit2.points).toBe(1000);
      expect(hit2.strandedSwept).toHaveLength(0);
      expect(hit2.strandedPenalty).toBe(0);
      expect(hit2.remainingBricks).toBe(3);
      expect(hit2.levelCleared).toBe(false);
    }
  });

  it('marks newly orphaned bricks as cracked while other live clusters remain', () => {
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

    // First hit primes the three 0s, second hit shatters them
    expect(resolveBrickHit(board, 0, 2, 3).kind).toBe('prime');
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

  it('auto-shatters all remaining bricks and deducts 5,000 pts each when ONLY cracked stranded blocks remain', () => {
    // [2, 0, 0, 0, 1, 2] -> priming then shattering the three 0s leaves ONLY 3 cracked stranded bricks!
    const board = createBoard([[2, 0, 0, 0, 1, 2]], 4);
    const session = createGameSession(board, () => 0.1, [3, 3, 2], {
      lives: 2,
      runScore: 25_000,
      levelScore: 4_000,
      levelsClearedInRun: 2, // clearing this 3rd level earns +1 free ball
    });

    // Hit 1 primes the three 0s; paddle bounce resets combo back to 1x
    expect(applyBrickHit(session, 0, 2).result.kind).toBe('prime');
    applyPaddleHit(session, () => 0.1);
    expect(session.hitMultiplier).toBe(1);

    // Hit 2 shatters three 0s with color-3 ball for +3,000, then sweeps 3 stranded bricks for -15,000
    const { result, bonusBallsAwarded } = applyBrickHit(session, 0, 2);
    expect(result.kind).toBe('shatter');
    if (result.kind === 'shatter') {
      expect(result.score.points).toBe(3000);
      expect(result.strandedSwept).toHaveLength(3);
      expect(result.strandedPenalty).toBe(15000);
      expect(result.remainingBricks).toBe(0);
      expect(result.levelCleared).toBe(true);
    }
    // runScore: 25,000 + 3,000 - 15,000 = 13,000; level score clamped at 0 (4,000 + 3,000 - 15,000 -> 0)
    expect(session.runScore).toBe(13000);
    expect(session.score).toBe(0);
    expect(session.status).toBe('won');
    expect(bonusBallsAwarded).toBe(1);
    expect(session.lives).toBe(3);

    // Also verify epic slow-motion threshold is 7 blocks
    expect(TUNING.effects.megaShatterThreshold).toBe(7);
  });
});

describe('color queue, combo multiplier & game session', () => {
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

  it('increments multiplier by 1 on every brick hit and resets on paddle hit or ball loss', () => {
    const board = createBoard(
      [
        [1, 1, 1, null, 2, 2, 2],
        [null, null, null, null, 0, 3, 0],
      ],
      4,
    );
    const session = createGameSession(board, () => 0.1, [0, 3, 1]);
    expect(session.hitMultiplier).toBe(1);

    // Hit 1: prime the three 1s -> uses 1x, bumps to 2x
    const h1 = applyBrickHit(session, 0, 0);
    expect(h1.result.kind).toBe('prime');
    expect(h1.hitMultiplierUsed).toBe(1);
    expect(h1.nextHitMultiplier).toBe(2);
    expect(session.hitMultiplier).toBe(2);

    // Hit 2: shatter the three 1s -> uses 2x (3,000 * 2 = 6,000), bumps to 3x
    const h2 = applyBrickHit(session, 0, 0);
    expect(h2.result.kind).toBe('shatter');
    if (h2.result.kind === 'shatter') {
      expect(h2.result.score.hitMultiplier).toBe(2);
      expect(h2.result.score.points).toBe(6000);
    }
    expect(session.hitMultiplier).toBe(3);

    // Hit 3: recolor a single brick -> uses 3x, bumps to 4x
    const h3 = applyBrickHit(session, 1, 4);
    expect(h3.result.kind).toBe('recolor');
    expect(session.hitMultiplier).toBe(4);

    // Paddle hit resets multiplier back to 1
    applyPaddleHit(session, () => 0.5);
    expect(session.hitMultiplier).toBe(1);

    // Build up multiplier again, then lose ball -> resets back to 1
    applyBrickHit(session, 0, 4); // primes three 2s -> 2x
    expect(session.hitMultiplier).toBe(2);
    applyBallLost(session);
    expect(session.hitMultiplier).toBe(1);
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

    // Hit 1 primes the group (combo 1 -> 2), Hit 2 shatters at 2x (3,000 * 2 = 6,000) -> win!
    expect(applyBrickHit(session, 0, 0).result.kind).toBe('prime');
    const { result: hit } = applyBrickHit(session, 0, 0);
    expect(hit.kind).toBe('shatter');
    expect(session.score).toBe(6000);
    expect(session.status).toBe('won');

    // Losing last life in a fresh session triggers game over
    const session2 = createGameSession(createBoard([[0, 1, 2]], 4), () => 0.2);
    applyBallLost(session2);
    applyBallLost(session2);
    const finalMiss = applyBallLost(session2);
    expect(finalMiss).toEqual({ livesRemaining: 0, gameOver: true });
    expect(session2.status).toBe('lost');
  });

  it('in Campaign, awards +1 free ball every 3 levels cleared (never exceeding 3 balls)', () => {
    // Helper to create & clear one campaign level carrying over state
    let carryover = undefined as ReturnType<typeof extractSessionCarryover> | undefined;
    const clearOneCampaignLevel = (dropLivesTo1First = false, jumpScore = 0) => {
      const board = createBoard(
        [
          [1, 1, 1],
          [2, 2, 2],
        ],
        4,
      );
      const session = createGameSession(board, () => 0.1, [0, 2, 3], carryover, 'campaign');
      if (dropLivesTo1First) {
        applyBallLost(session);
        applyBallLost(session);
      }
      if (jumpScore > 0) {
        session.runScore = jumpScore;
      }
      // Mid-level shatter should NEVER award a free ball in campaign (even crossing 1M pts!)
      applyBrickHit(session, 0, 0);
      const mid = applyBrickHit(session, 0, 0);
      expect(mid.bonusBallsAwarded).toBe(0);

      // Clear remaining bricks
      applyBrickHit(session, 1, 0);
      const clear = applyBrickHit(session, 1, 0);
      expect(clear.result.levelCleared).toBe(true);
      carryover = extractSessionCarryover(session, false);
      return { session, bonusBallsAwarded: clear.bonusBallsAwarded };
    };

    // Level 1 (down to 1 ball, score > 1M): no free ball yet
    const l1 = clearOneCampaignLevel(true, 999_000);
    expect(l1.bonusBallsAwarded).toBe(0);
    expect(l1.session.lives).toBe(1);
    expect(l1.session.levelsClearedInRun).toBe(1);

    // Level 2: still no free ball
    const l2 = clearOneCampaignLevel();
    expect(l2.bonusBallsAwarded).toBe(0);
    expect(l2.session.lives).toBe(1);
    expect(l2.session.levelsClearedInRun).toBe(2);

    // Level 3: awards +1 free ball (1 -> 2)!
    const l3 = clearOneCampaignLevel();
    expect(l3.bonusBallsAwarded).toBe(1);
    expect(l3.session.lives).toBe(2);
    expect(l3.session.levelsClearedInRun).toBe(3);

    // Levels 4 & 5: no free ball
    expect(clearOneCampaignLevel().bonusBallsAwarded).toBe(0);
    expect(clearOneCampaignLevel().bonusBallsAwarded).toBe(0);

    // Level 6: awards +1 free ball (2 -> 3)!
    const l6 = clearOneCampaignLevel();
    expect(l6.bonusBallsAwarded).toBe(1);
    expect(l6.session.lives).toBe(3);
    expect(l6.session.levelsClearedInRun).toBe(6);

    // Levels 7, 8, 9 while already at 3 balls -> NEVER exceeds 3 balls!
    clearOneCampaignLevel();
    clearOneCampaignLevel();
    const l9 = clearOneCampaignLevel();
    expect(l9.bonusBallsAwarded).toBe(0);
    expect(l9.session.lives).toBe(3);
    expect(l9.session.levelsClearedInRun).toBe(9);
  });

  it('in Endless, awards +1 free ball every 1,000,000 points (max 3) and NOT on wave clear', () => {
    const board1 = createBoard(
      [
        [1, 1, 1],
        [2, 2, 2],
      ],
      4,
    );
    const session = createGameSession(board1, () => 0.1, [0, 3, 2], undefined, 'endless');
    expect(session.mode).toBe('endless');
    expect(session.nextEndlessBonusBallScore).toBe(1_000_000);

    // Lose 2 balls -> 1 ball left
    applyBallLost(session);
    applyBallLost(session);
    expect(session.lives).toBe(1);

    // Clearing a wave below 1,000,000 does NOT award a free ball
    applyBrickHit(session, 0, 0);
    applyBrickHit(session, 0, 0);
    applyBrickHit(session, 1, 0);
    const wave1Clear = applyBrickHit(session, 1, 0);
    expect(wave1Clear.result.levelCleared).toBe(true);
    expect(wave1Clear.bonusBallsAwarded).toBe(0);
    expect(session.lives).toBe(1);

    // Carry over into Wave 2 near 1,000,000 points
    const carryover = extractSessionCarryover(session, true);
    const wave2 = createGameSession(
      createBoard(
        [
          [1, 1, 1],
          [2, 2, 2],
        ],
        4,
      ),
      () => 0.1,
      [0, 3, 2],
      carryover,
      'endless',
    );
    wave2.score = 998_000;
    wave2.runScore = 998_000;

    // Crossing 1,000,000 mid-wave immediately awards +1 free ball (1 -> 2) and advances threshold to 2,000,000
    applyBrickHit(wave2, 0, 0); // prime -> combo 2x
    const cross1M = applyBrickHit(wave2, 0, 0); // +6,000 -> 1,004,000
    expect(cross1M.result.levelCleared).toBe(false);
    expect(cross1M.bonusBallsAwarded).toBe(1);
    expect(wave2.lives).toBe(2);
    expect(wave2.nextEndlessBonusBallScore).toBe(2_000_000);

    // Crossing 2,000,000 awards +1 free ball (2 -> 3), and crossing 3,000,000 stays capped at 3!
    wave2.score = 1_999_000;
    wave2.runScore = 1_999_000;
    applyBrickHit(wave2, 1, 0); // prime
    const cross2M = applyBrickHit(wave2, 1, 0);
    expect(cross2M.bonusBallsAwarded).toBe(1);
    expect(wave2.lives).toBe(3);
    expect(wave2.nextEndlessBonusBallScore).toBe(3_000_000);

    const wave3 = createGameSession(
      createBoard([[0, 0, 0]], 4),
      () => 0.1,
      [1, 2, 3],
      extractSessionCarryover(wave2, true),
      'endless',
    );
    wave3.score = 2_999_000;
    wave3.runScore = 2_999_000;
    applyBrickHit(wave3, 0, 0); // prime
    const cross3M = applyBrickHit(wave3, 0, 0);
    expect(cross3M.bonusBallsAwarded).toBe(0);
    expect(wave3.lives).toBe(3);
    expect(wave3.nextEndlessBonusBallScore).toBe(4_000_000);
  });
});
