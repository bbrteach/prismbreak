import { TUNING } from '../config/tuning.ts';
import { createBoard, getBrickAt, refreshBoardStates } from './board.ts';
import { computeNextEndlessBonusScore } from './rules.ts';
import type { BoardState, ColorIndex, ColorQueueState } from './types.ts';

export type SavedRunMode = 'campaign' | 'endless';

export interface SavedBrickCell {
  readonly row: number;
  readonly col: number;
  readonly color: ColorIndex;
  readonly primed?: boolean;
}

export interface SavedRunSnapshot {
  readonly version: 1;
  readonly mode: SavedRunMode;
  readonly savedAt: number;
  readonly levelId: number;
  readonly levelName: string;
  readonly endlessWave: number;
  readonly colorCount: number;
  readonly rows: number;
  readonly cols: number;
  /** Exact remaining bricks when saved mid-level/mid-wave, or null for fresh level start */
  readonly bricks: readonly SavedBrickCell[] | null;
  readonly colorQueue: ColorQueueState | null;
  readonly lives: number;
  readonly score: number;
  readonly runScore: number;
  readonly levelsClearedInRun?: number;
  readonly nextEndlessBonusBallScore?: number;
  readonly slowMoRemainingSec: number;
  readonly ballSpeed: number;
  readonly elapsedSec: number;
}

/**
 * Serializes all remaining bricks on a board into a compact array for persistence.
 */
export function serializeBoardBricks(board: BoardState): SavedBrickCell[] {
  const cells: SavedBrickCell[] = [];
  for (const brick of board.bricks.values()) {
    cells.push(
      brick.primed
        ? { row: brick.row, col: brick.col, color: brick.color, primed: true }
        : { row: brick.row, col: brick.col, color: brick.color },
    );
  }
  cells.sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col));
  return cells;
}

/**
 * Reconstructs a full BoardState (with preserved primed groups and recomputed cracked states)
 * from a saved snapshot. Returns null if `bricks === null`.
 */
export function rebuildBoardFromSnapshot(snapshot: SavedRunSnapshot): BoardState | null {
  if (!snapshot.bricks || snapshot.bricks.length === 0) return null;

  const grid: (ColorIndex | null)[][] = Array.from({ length: snapshot.rows }, () =>
    Array.from({ length: snapshot.cols }, () => null),
  );

  for (const cell of snapshot.bricks) {
    if (
      cell.row >= 0 &&
      cell.row < snapshot.rows &&
      cell.col >= 0 &&
      cell.col < snapshot.cols
    ) {
      grid[cell.row]![cell.col] = ((cell.color % snapshot.colorCount) + snapshot.colorCount) % snapshot.colorCount;
    }
  }

  const board = createBoard(grid, snapshot.colorCount);
  if (board.bricks.size === 0) return null;

  // Re-activate any bricks that were explicitly primed when saved
  const primedIds = new Set<number>();
  for (const cell of snapshot.bricks) {
    if (cell.primed) {
      const b = getBrickAt(board, cell.row, cell.col);
      if (b) primedIds.add(b.id);
    }
  }
  if (primedIds.size > 0) {
    refreshBoardStates(board, TUNING.rules.minGroup, primedIds);
  }

  return board;
}

/**
 * Validates and sanitizes an untrusted JSON object into a clean SavedRunSnapshot, or null if invalid.
 */
export function sanitizeSavedRunSnapshot(
  raw: unknown,
  expectedMode?: SavedRunMode,
): SavedRunSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;

  if (rec.version !== 1) return null;
  if (rec.mode !== 'campaign' && rec.mode !== 'endless') return null;
  if (expectedMode && rec.mode !== expectedMode) return null;

  const lives =
    typeof rec.lives === 'number' && Number.isFinite(rec.lives)
      ? Math.floor(rec.lives)
      : 0;
  if (lives < 1) return null;

  const colorCount =
    typeof rec.colorCount === 'number' && Number.isFinite(rec.colorCount)
      ? Math.max(2, Math.min(TUNING.rules.maxColorCount, Math.floor(rec.colorCount)))
      : TUNING.rules.initialColorCount;
  const rows =
    typeof rec.rows === 'number' && Number.isFinite(rec.rows)
      ? Math.max(1, Math.min(16, Math.floor(rec.rows)))
      : 8;
  const cols =
    typeof rec.cols === 'number' && Number.isFinite(rec.cols)
      ? Math.max(1, Math.min(16, Math.floor(rec.cols)))
      : 10;

  let bricks: SavedBrickCell[] | null = null;
  if (rec.bricks !== null && rec.bricks !== undefined) {
    if (!Array.isArray(rec.bricks)) return null;
    const parsed: SavedBrickCell[] = [];
    for (const item of rec.bricks) {
      if (!item || typeof item !== 'object') continue;
      const cell = item as Record<string, unknown>;
      const r = typeof cell.row === 'number' && Number.isFinite(cell.row) ? Math.floor(cell.row) : -1;
      const c = typeof cell.col === 'number' && Number.isFinite(cell.col) ? Math.floor(cell.col) : -1;
      const col = typeof cell.color === 'number' && Number.isFinite(cell.color) ? Math.floor(cell.color) : -1;
      if (r >= 0 && r < rows && c >= 0 && c < cols && col >= 0 && col < colorCount) {
        parsed.push(
          cell.primed === true
            ? { row: r, col: c, color: col, primed: true }
            : { row: r, col: c, color: col },
        );
      }
    }
    if (parsed.length === 0) return null;
    bricks = parsed;
  }

  let colorQueue: ColorQueueState | null = null;
  if (rec.colorQueue && typeof rec.colorQueue === 'object') {
    const q = rec.colorQueue as Record<string, unknown>;
    const cur =
      typeof q.currentColor === 'number' && Number.isFinite(q.currentColor)
        ? Math.floor(q.currentColor)
        : -1;
    const up = Array.isArray(q.upcoming)
      ? q.upcoming
          .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
          .map((n) => ((Math.floor(n) % colorCount) + colorCount) % colorCount)
      : [];
    if (cur >= 0 && cur < colorCount && up.length >= TUNING.rules.queuePreviewCount) {
      colorQueue = {
        currentColor: cur,
        upcoming: up.slice(0, TUNING.rules.queuePreviewCount),
        colorCount,
      };
    }
  }

  const levelId =
    typeof rec.levelId === 'number' && Number.isFinite(rec.levelId)
      ? Math.max(0, Math.floor(rec.levelId))
      : rec.mode === 'campaign'
        ? 1
        : 0;
  const endlessWave =
    typeof rec.endlessWave === 'number' && Number.isFinite(rec.endlessWave)
      ? Math.max(1, Math.floor(rec.endlessWave))
      : 1;
  const levelName =
    typeof rec.levelName === 'string' && rec.levelName.length > 0
      ? rec.levelName
      : rec.mode === 'endless'
        ? `Endless Wave ${endlessWave}`
        : `Level ${levelId}`;

  const score =
    typeof rec.score === 'number' && Number.isFinite(rec.score)
      ? Math.max(0, Math.floor(rec.score))
      : 0;
  const runScore =
    typeof rec.runScore === 'number' && Number.isFinite(rec.runScore)
      ? Math.max(score, Math.floor(rec.runScore))
      : score;

  const levelsClearedInRun =
    typeof rec.levelsClearedInRun === 'number' && Number.isFinite(rec.levelsClearedInRun)
      ? Math.max(0, Math.floor(rec.levelsClearedInRun))
      : rec.mode === 'campaign'
        ? Math.max(0, levelId - 1)
        : 0;

  const nextEndlessBonusBallScore =
    typeof rec.nextEndlessBonusBallScore === 'number' &&
    Number.isFinite(rec.nextEndlessBonusBallScore)
      ? Math.max(
          TUNING.rules.endlessBonusBallScoreStep,
          Math.floor(rec.nextEndlessBonusBallScore),
        )
      : computeNextEndlessBonusScore(runScore);

  const slowMoRemainingSec =
    typeof rec.slowMoRemainingSec === 'number' && Number.isFinite(rec.slowMoRemainingSec)
      ? Math.max(0, Math.min(TUNING.slowMo.maxSeconds, rec.slowMoRemainingSec))
      : TUNING.slowMo.maxSeconds;

  const ballSpeed =
    typeof rec.ballSpeed === 'number' && Number.isFinite(rec.ballSpeed)
      ? Math.max(
          TUNING.physics.initialBallSpeed,
          Math.min(TUNING.physics.maxBallSpeed, rec.ballSpeed),
        )
      : TUNING.physics.initialBallSpeed;

  const elapsedSec =
    typeof rec.elapsedSec === 'number' && Number.isFinite(rec.elapsedSec)
      ? Math.max(0, rec.elapsedSec)
      : 0;
  const savedAt =
    typeof rec.savedAt === 'number' && Number.isFinite(rec.savedAt)
      ? Math.floor(rec.savedAt)
      : Date.now();

  return {
    version: 1,
    mode: rec.mode,
    savedAt,
    levelId,
    levelName,
    endlessWave,
    colorCount,
    rows,
    cols,
    bricks,
    colorQueue,
    lives: Math.min(TUNING.rules.maxLives, lives),
    score,
    runScore,
    levelsClearedInRun,
    nextEndlessBonusBallScore,
    slowMoRemainingSec,
    ballSpeed,
    elapsedSec,
  };
}
