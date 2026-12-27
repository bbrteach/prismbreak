import { TUNING } from '../config/tuning.ts';
import type { BoardState, Brick, ColorIndex } from './types.ts';

const ORTHOGONAL_DIRS: readonly (readonly [number, number])[] = [
  [-1, 0], // up
  [1, 0],  // down
  [0, -1], // left
  [0, 1],  // right
];

export function coordKey(row: number, col: number): string {
  return `${row},${col}`;
}

export function getBrickAt(board: BoardState, row: number, col: number): Brick | undefined {
  return board.bricks.get(coordKey(row, col));
}

export function createBoard(
  layout: readonly (readonly (ColorIndex | null)[])[],
  colorCount: number,
  minGroup: number = TUNING.rules.minGroup,
): BoardState {
  if (colorCount < 1) {
    throw new RangeError(`colorCount must be >= 1, received ${colorCount}`);
  }

  const rows = layout.length;
  const cols = layout.reduce((max, row) => Math.max(max, row.length), 0);
  const bricks = new Map<string, Brick>();
  let nextBrickId = 1;

  for (let r = 0; r < rows; r++) {
    const rowArr = layout[r]!;
    for (let c = 0; c < rowArr.length; c++) {
      const cell = rowArr[c];
      if (cell !== null && cell !== undefined) {
        const normalizedColor = ((cell % colorCount) + colorCount) % colorCount;
        bricks.set(coordKey(r, c), {
          id: nextBrickId++,
          row: r,
          col: c,
          color: normalizedColor,
          primed: false,
          cracked: false,
        });
      }
    }
  }

  const board: BoardState = {
    rows,
    cols,
    colorCount,
    bricks,
    nextBrickId,
  };

  refreshBoardStates(board, minGroup);
  return board;
}

/**
 * 4-directional (orthogonal only, never diagonal) flood fill for all bricks
 * matching the color of the starting brick. Also returns BFS distances from
 * the starting brick for ripple / staggered shatter effects.
 */
export function findSameColorGroup(
  board: BoardState,
  startRow: number,
  startCol: number,
): { bricks: Brick[]; distances: Map<number, number> } {
  const start = getBrickAt(board, startRow, startCol);
  if (!start) {
    return { bricks: [], distances: new Map() };
  }

  const targetColor = start.color;
  const visited = new Set<string>([coordKey(start.row, start.col)]);
  const queue: Array<{ brick: Brick; dist: number }> = [{ brick: start, dist: 0 }];
  const result: Brick[] = [];
  const distances = new Map<number, number>();

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    result.push(current.brick);
    distances.set(current.brick.id, current.dist);

    for (const [dr, dc] of ORTHOGONAL_DIRS) {
      const nr = current.brick.row + dr;
      const nc = current.brick.col + dc;
      const key = coordKey(nr, nc);
      if (visited.has(key)) continue;

      const neighbor = board.bricks.get(key);
      if (neighbor && neighbor.color === targetColor) {
        visited.add(key);
        queue.push({ brick: neighbor, dist: current.dist + 1 });
      }
    }
  }

  return { bricks: result, distances };
}

/**
 * 4-directional flood fill regardless of brick color, used to identify
 * stranded clusters smaller than MIN_GROUP that can never form a match.
 */
export function findAnyColorCluster(
  board: BoardState,
  startRow: number,
  startCol: number,
): Brick[] {
  const start = getBrickAt(board, startRow, startCol);
  if (!start) return [];

  const visited = new Set<string>([coordKey(start.row, start.col)]);
  const queue: Brick[] = [start];
  const result: Brick[] = [];

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    result.push(current);

    for (const [dr, dc] of ORTHOGONAL_DIRS) {
      const nr = current.row + dr;
      const nc = current.col + dc;
      const key = coordKey(nr, nc);
      if (visited.has(key)) continue;

      const neighbor = board.bricks.get(key);
      if (neighbor) {
        visited.add(key);
        queue.push(neighbor);
      }
    }
  }

  return result;
}

/**
 * Finds all bricks belonging to any-color connected components with size < minGroup.
 */
export function findStrandedBricks(
  board: BoardState,
  minGroup: number = TUNING.rules.minGroup,
): Brick[] {
  const visited = new Set<string>();
  const stranded: Brick[] = [];

  for (const [key, brick] of board.bricks) {
    if (visited.has(key)) continue;
    const cluster = findAnyColorCluster(board, brick.row, brick.col);
    for (const b of cluster) {
      visited.add(coordKey(b.row, b.col));
    }
    if (cluster.length < minGroup) {
      stranded.push(...cluster);
    }
  }

  return stranded;
}

/**
 * Finds all same-color orthogonal groups with size >= minGroup.
 */
export function findPrimedGroups(
  board: BoardState,
  minGroup: number = TUNING.rules.minGroup,
): Brick[][] {
  const visited = new Set<string>();
  const primedGroups: Brick[][] = [];

  for (const [key, brick] of board.bricks) {
    if (visited.has(key)) continue;
    const { bricks } = findSameColorGroup(board, brick.row, brick.col);
    for (const b of bricks) {
      visited.add(coordKey(b.row, b.col));
    }
    if (bricks.length >= minGroup) {
      primedGroups.push(bricks);
    }
  }

  return primedGroups;
}

/**
 * Recomputes `cracked` and `primed` flags across the entire board.
 *
 * Explicit priming rule:
 * - A same-color group of size >= minGroup does NOT become primed automatically at
 *   board creation or just by existing. It becomes primed only if:
 *     (a) at least one brick in the group was ALREADY primed, OR
 *     (b) at least one brick in the group is in `activatedBrickIds` (just struck
 *         or just recolored to match this group).
 * - Any group smaller than `minGroup` (or cracked/stranded) is always unprimed.
 */
export function refreshBoardStates(
  board: BoardState,
  minGroup: number = TUNING.rules.minGroup,
  activatedBrickIds?: ReadonlySet<number>,
): {
  primedGroups: Brick[][];
  newlyPrimed: Brick[];
  newlyCracked: Brick[];
} {
  const strandedSet = new Set<number>(
    findStrandedBricks(board, minGroup).map((b) => b.id),
  );
  const matchingGroups = findPrimedGroups(board, minGroup);
  const activePrimedGroups: Brick[][] = [];
  const primedSet = new Set<number>();

  for (const group of matchingGroups) {
    const alreadyPrimed = group.some((b) => b.primed);
    const newlyActivated =
      activatedBrickIds !== undefined && group.some((b) => activatedBrickIds.has(b.id));
    if (alreadyPrimed || newlyActivated) {
      activePrimedGroups.push(group);
      for (const b of group) {
        primedSet.add(b.id);
      }
    }
  }

  const newlyPrimed: Brick[] = [];
  const newlyCracked: Brick[] = [];

  for (const brick of board.bricks.values()) {
    const nextCracked = strandedSet.has(brick.id);
    const nextPrimed = !nextCracked && primedSet.has(brick.id);

    if (nextCracked && !brick.cracked) {
      newlyCracked.push(brick);
    }
    if (nextPrimed && !brick.primed) {
      newlyPrimed.push(brick);
    }

    brick.cracked = nextCracked;
    brick.primed = nextPrimed;
  }

  return { primedGroups: activePrimedGroups, newlyPrimed, newlyCracked };
}
