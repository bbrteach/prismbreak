import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config/tuning.ts';
import {
  createBoard,
  findAnyColorCluster,
  findPrimedGroups,
  findStrandedBricks,
} from '../src/core/board.ts';
import { AdaptiveQualityMonitor } from '../src/game/performanceMonitor.ts';
import { generateEndlessWave, getEndlessWaveSpeed } from '../src/levels/endless.ts';
import { CAMPAIGN_LEVELS } from '../src/levels/levels.ts';

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function assertStartingBoardQuality(
  grid: readonly (readonly (number | null)[])[],
  colorCount: number,
  maxPrimedRatio: number = 0.15,
): void {
  const board = createBoard(grid, colorCount);
  const total = board.bricks.size;
  expect(total).toBeGreaterThanOrEqual(18);

  // 1. Never start with stranded/cracked bricks
  expect(findStrandedBricks(board)).toHaveLength(0);

  // 2. All bricks form a single connected component so bricks can be linked into matching colors
  const firstBrick = board.bricks.values().next().value;
  expect(firstBrick).toBeDefined();
  const mainCluster = findAnyColorCluster(board, firstBrick!.row, firstBrick!.col);
  expect(mainCluster.length).toBe(total);

  // 3. Never start with all or most bricks already primed (cap <= 15%)
  const primedCount = findPrimedGroups(board).reduce((sum, g) => sum + g.length, 0);
  expect(primedCount / total).toBeLessThanOrEqual(maxPrimedRatio);
}

describe('campaign levels (1-10)', () => {
  it('starts with 4 colors, ramps to 6, has zero starting cracked bricks, full connectivity, and low initial priming', () => {
    expect(CAMPAIGN_LEVELS).toHaveLength(10);
    // Levels 1-3: 4 colors
    expect(CAMPAIGN_LEVELS[0]!.colorCount).toBe(4);
    expect(CAMPAIGN_LEVELS[1]!.colorCount).toBe(4);
    expect(CAMPAIGN_LEVELS[2]!.colorCount).toBe(4);
    expect(CAMPAIGN_LEVELS[0]!.isTutorial).toBe(true);
    // Levels 4-6: 5 colors
    expect(CAMPAIGN_LEVELS[3]!.colorCount).toBe(5);
    expect(CAMPAIGN_LEVELS[4]!.colorCount).toBe(5);
    expect(CAMPAIGN_LEVELS[5]!.colorCount).toBe(5);
    // Levels 7-10: 6 colors
    expect(CAMPAIGN_LEVELS[6]!.colorCount).toBe(6);
    expect(CAMPAIGN_LEVELS[9]!.colorCount).toBe(6);

    const names = new Set<string>();
    for (const lvl of CAMPAIGN_LEVELS) {
      names.add(lvl.name);
      const board = createBoard(lvl.grid, lvl.colorCount);
      expect(board.cols).toBe(TUNING.playfield.brickCols);
      for (const brick of board.bricks.values()) {
        expect(brick.color).toBeGreaterThanOrEqual(0);
        expect(brick.color).toBeLessThan(lvl.colorCount);
      }
      assertStartingBoardQuality(lvl.grid, lvl.colorCount, 0.15);
    }
    expect(names.size).toBe(10);
  });
});

describe('endless mode random generator', () => {
  it('creates varied connected waves with zero starting cracked bricks and <= 15% starting primed bricks across 50 runs', () => {
    const w1a = generateEndlessWave(1, makeSeededRng(101));
    const w1b = generateEndlessWave(1, makeSeededRng(202));
    const w3 = generateEndlessWave(3, makeSeededRng(303));
    const w8 = generateEndlessWave(8, makeSeededRng(404));

    expect(w1a.colorCount).toBe(4);
    expect(w3.colorCount).toBe(5);
    expect(w8.colorCount).toBe(6);

    // Different seeds must produce distinct random layouts for Wave 1
    expect(JSON.stringify(w1a.grid)).not.toBe(JSON.stringify(w1b.grid));

    // Stress-test 50 randomized waves across waves 1..15
    for (let i = 0; i < 50; i++) {
      const waveNum = (i % 15) + 1;
      const wave = generateEndlessWave(waveNum, makeSeededRng(1000 + i * 7919));
      assertStartingBoardQuality(wave.grid, wave.colorCount, 0.15);
    }

    expect(getEndlessWaveSpeed(1)).toBe(TUNING.physics.initialBallSpeed);
    expect(getEndlessWaveSpeed(5)).toBeGreaterThan(getEndlessWaveSpeed(1));
    expect(getEndlessWaveSpeed(100)).toBeLessThan(TUNING.physics.maxBallSpeed);
  });
});

describe('adaptive quality performance monitor', () => {
  it('steps down quality when frames drop below threshold and recovers on smooth 60fps', () => {
    const monitor = new AdaptiveQualityMonitor();
    expect(monitor.currentTier).toBe('high');

    for (let i = 0; i < 80; i++) {
      monitor.sampleFrame(30);
    }
    expect(monitor.currentTier).toBe('medium');
    expect(monitor.getBudget().shardScale).toBeLessThan(1);

    for (let i = 0; i < 80; i++) {
      monitor.sampleFrame(32);
    }
    expect(monitor.currentTier).toBe('low');
    expect(monitor.getBudget().brickGlowEnabled).toBe(false);

    for (let i = 0; i < 600; i++) {
      monitor.sampleFrame(8.33);
    }
    expect(monitor.currentTier).toBe('medium');
  });
});
