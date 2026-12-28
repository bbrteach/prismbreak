import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config/tuning.ts';
import { createBoard, getBrickAt } from '../src/core/board.ts';
import { resolveBrickHit } from '../src/core/rules.ts';
import {
  rebuildBoardFromSnapshot,
  sanitizeSavedRunSnapshot,
  serializeBoardBricks,
  type SavedRunSnapshot,
} from '../src/core/savedRun.ts';

describe('saved run snapshots (save & continue)', () => {
  it('serializes remaining bricks and rebuilds board with accurate primed & cracked states', () => {
    const board = createBoard(
      [
        [0, 0, 0, null, 1],
        [null, 2, null, null, null],
      ],
      4,
    );
    // Unprimed initially; hit once to explicitly prime the three 0s
    expect(getBrickAt(board, 0, 0)?.primed).toBe(false);
    expect(resolveBrickHit(board, 0, 0, 3).kind).toBe('prime');
    expect(getBrickAt(board, 0, 0)?.primed).toBe(true);

    const cells = serializeBoardBricks(board);
    expect(cells).toHaveLength(5);

    const snapshot: SavedRunSnapshot = {
      version: 1,
      mode: 'campaign',
      savedAt: 1700000000,
      levelId: 4,
      levelName: 'Twin Prisms',
      endlessWave: 1,
      colorCount: 4,
      rows: 2,
      cols: 5,
      bricks: cells,
      colorQueue: { currentColor: 2, upcoming: [3, 0], colorCount: 4 },
      lives: 2,
      score: 6000,
      runScore: 42000,
      slowMoRemainingSec: 7.4,
      ballSpeed: 460,
      elapsedSec: 32,
    };

    const sanitized = sanitizeSavedRunSnapshot(snapshot, 'campaign');
    expect(sanitized).not.toBeNull();
    expect(sanitized!.lives).toBe(2);
    expect(sanitized!.runScore).toBe(42000);
    expect(sanitized!.slowMoRemainingSec).toBeCloseTo(7.4, 5);

    const rebuilt = rebuildBoardFromSnapshot(sanitized!);
    expect(rebuilt).not.toBeNull();
    expect(rebuilt!.bricks.size).toBe(5);
    // Explicitly primed three 0s stay primed; isolated brick (0,4) is cracked
    expect(getBrickAt(rebuilt!, 0, 0)?.primed).toBe(true);
    expect(getBrickAt(rebuilt!, 0, 4)?.cracked).toBe(true);
  });

  it('supports between-level campaign autosaves (bricks: null) and Endless wave snapshots', () => {
    const betweenLevels = sanitizeSavedRunSnapshot(
      {
        version: 1,
        mode: 'campaign',
        savedAt: 1700000001,
        levelId: 5,
        levelName: 'Chroma Vault',
        endlessWave: 1,
        colorCount: 5,
        rows: 7,
        cols: 10,
        bricks: null,
        colorQueue: null,
        lives: 3,
        score: 0,
        runScore: 11200,
        slowMoRemainingSec: 9.2,
        ballSpeed: TUNING.physics.initialBallSpeed,
        elapsedSec: 0,
      },
      'campaign',
    );
    expect(betweenLevels).not.toBeNull();
    expect(betweenLevels!.bricks).toBeNull();
    expect(betweenLevels!.levelsClearedInRun).toBe(4);
    expect(rebuildBoardFromSnapshot(betweenLevels!)).toBeNull();

    const endlessSnap = sanitizeSavedRunSnapshot(
      {
        version: 1,
        mode: 'endless',
        savedAt: 1700000002,
        levelId: 0,
        levelName: 'Wave 6',
        endlessWave: 6,
        colorCount: 6,
        rows: 6,
        cols: 10,
        bricks: [{ row: 0, col: 0, color: 5 }],
        colorQueue: { currentColor: 5, upcoming: [1, 4], colorCount: 6 },
        lives: 2,
        score: 1_250_000,
        runScore: 1_250_000,
        nextEndlessBonusBallScore: 2_000_000,
        slowMoRemainingSec: 4.1,
        ballSpeed: 520,
        elapsedSec: 120,
      },
      'endless',
    );
    expect(endlessSnap).not.toBeNull();
    expect(endlessSnap!.endlessWave).toBe(6);
    expect(endlessSnap!.mode).toBe('endless');
    expect(endlessSnap!.nextEndlessBonusBallScore).toBe(2_000_000);
  });

  it('rejects dead (0 lives), wrong-mode, or corrupted snapshots', () => {
    expect(sanitizeSavedRunSnapshot(null)).toBeNull();
    expect(sanitizeSavedRunSnapshot({ version: 2, mode: 'campaign', lives: 3 })).toBeNull();
    expect(
      sanitizeSavedRunSnapshot({ version: 1, mode: 'campaign', lives: 0, bricks: null }),
    ).toBeNull();
    expect(
      sanitizeSavedRunSnapshot(
        { version: 1, mode: 'endless', lives: 2, bricks: null },
        'campaign',
      ),
    ).toBeNull();
  });
});
