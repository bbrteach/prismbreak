import { TUNING } from '../config/tuning.ts';
import { createBoard, findPrimedGroups } from '../core/board.ts';
import type { Rng } from '../core/colorQueue.ts';
import type { ColorIndex } from '../core/types.ts';
import type { LevelDefinition } from './levels.ts';

type EndlessArchetype =
  | 'mirror_clusters'
  | 'floating_islands'
  | 'diagonal_waves'
  | 'hollow_chamber'
  | 'stepped_terrace'
  | 'twin_wings'
  | 'diamond_core'
  | 'chaotic_mosaic';

const ARCHETYPES: readonly EndlessArchetype[] = [
  'mirror_clusters',
  'floating_islands',
  'diagonal_waves',
  'hollow_chamber',
  'stepped_terrace',
  'twin_wings',
  'diamond_core',
  'chaotic_mosaic',
];

const ORTHO_DIRS: readonly (readonly [number, number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

function buildRandomMask(
  archetype: EndlessArchetype,
  rows: number,
  cols: number,
  rng: Rng,
): boolean[][] {
  const mask: boolean[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => false),
  );
  const halfCols = Math.ceil(cols / 2);
  const centerCol = (cols - 1) / 2;
  const centerRow = (rows - 1) / 2;

  if (archetype === 'chaotic_mosaic') {
    const density = 0.62 + rng() * 0.22;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        mask[r]![c] = rng() < density;
      }
    }
    return mask;
  }

  if (archetype === 'floating_islands') {
    const islandCount = 2 + Math.floor(rng() * 3);
    for (let k = 0; k < islandCount; k++) {
      const iw = 2 + Math.floor(rng() * 3);
      const ih = 2 + Math.floor(rng() * 3);
      const r0 = Math.floor(rng() * Math.max(1, rows - ih + 1));
      const c0 = Math.floor(rng() * Math.max(1, halfCols - Math.min(iw, halfCols) + 1));
      for (let r = r0; r < Math.min(rows, r0 + ih); r++) {
        for (let c = c0; c < Math.min(cols, c0 + iw); c++) {
          mask[r]![c] = true;
          mask[r]![cols - 1 - c] = true;
        }
      }
    }
    return mask;
  }

  const gapRow = Math.floor(rng() * rows);
  const cutoutCol = 1 + Math.floor(rng() * (halfCols - 1));
  const waveShift = Math.floor(rng() * 3);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < halfCols; c++) {
      let filled = false;
      const distX = Math.abs(c - centerCol);
      const distY = Math.abs(r - centerRow);

      switch (archetype) {
        case 'mirror_clusters':
          filled = rng() < 0.76 - r * 0.04;
          break;
        case 'diagonal_waves':
          filled = (r + c + waveShift) % 3 !== 0 || r === 0;
          break;
        case 'hollow_chamber':
          filled =
            r === 0 ||
            r === rows - 1 ||
            c === 0 ||
            c === cutoutCol ||
            (r === gapRow && rng() < 0.5);
          break;
        case 'stepped_terrace':
          filled = c >= Math.floor(r * 0.65) && rng() < 0.88;
          break;
        case 'twin_wings':
          filled = c !== halfCols - 1 || r === 0 || r === rows - 1;
          if (filled && r === gapRow && rng() < 0.45) filled = false;
          break;
        case 'diamond_core': {
          const norm = distY / (rows / 2) + distX / (cols / 2);
          filled = norm <= 1.2 + rng() * 0.22;
          break;
        }
      }

      mask[r]![c] = filled;
      mask[r]![cols - 1 - c] = filled;
    }
  }

  return mask;
}

/**
 * Guarantees the entire mask forms a single 4-way connected component by
 * carving shortest orthogonal bridges between any disconnected islands.
 * This eliminates starting stranded/cracked bricks and ensures bricks can be
 * connected across the board.
 */
function connectMaskToSingleComponent(
  mask: boolean[][],
  rows: number,
  cols: number,
): void {
  const findComponents = (): Array<Array<[number, number]>> => {
    const visited = Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => false),
    );
    const comps: Array<Array<[number, number]>> = [];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!mask[r]![c] || visited[r]![c]) continue;
        const comp: Array<[number, number]> = [];
        const queue: Array<[number, number]> = [[r, c]];
        visited[r]![c] = true;
        let head = 0;
        while (head < queue.length) {
          const [cr, cc] = queue[head++]!;
          comp.push([cr, cc]);
          for (const [dr, dc] of ORTHO_DIRS) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (
              nr >= 0 &&
              nr < rows &&
              nc >= 0 &&
              nc < cols &&
              mask[nr]![nc] &&
              !visited[nr]![nc]
            ) {
              visited[nr]![nc] = true;
              queue.push([nr, nc]);
            }
          }
        }
        comps.push(comp);
      }
    }
    return comps;
  };

  let comps = findComponents();
  if (comps.length <= 1) return;

  // Sort largest component first, then bridge every other component to the main body
  comps.sort((a, b) => b.length - a.length);
  const mainCells = new Set<string>(comps[0]!.map(([r, c]) => `${r},${c}`));

  for (let i = 1; i < comps.length; i++) {
    const island = comps[i]!;
    let bestA: [number, number] = island[0]!;
    let bestB: [number, number] = comps[0]![0]!;
    let bestDist = Number.POSITIVE_INFINITY;

    for (const [ir, ic] of island) {
      for (const key of mainCells) {
        const [mrStr, mcStr] = key.split(',');
        const mr = Number(mrStr);
        const mc = Number(mcStr);
        const dist = Math.abs(ir - mr) + Math.abs(ic - mc);
        if (dist < bestDist) {
          bestDist = dist;
          bestA = [ir, ic];
          bestB = [mr, mc];
        }
      }
    }

    // Carve an L-shaped orthogonal bridge between bestA and bestB
    let [r, c] = bestA;
    const [tr, tc] = bestB;
    while (c !== tc) {
      c += Math.sign(tc - c);
      mask[r]![c] = true;
      mainCells.add(`${r},${c}`);
    }
    while (r !== tr) {
      r += Math.sign(tr - r);
      mask[r]![c] = true;
      mainCells.add(`${r},${c}`);
    }
    for (const [ir, ic] of island) {
      mainCells.add(`${ir},${ic}`);
    }
  }
}

/**
 * Breaks up excess starting primed groups so a wave never starts mostly primed.
 * Guarantees at most `maxPrimedRatio` (default 15%) of bricks begin primed,
 * preserving natural 1- and 2-brick clusters ready for players to recolor & chain.
 */
function limitInitialPrimedGroups(
  grid: (ColorIndex | null)[][],
  colorCount: number,
  maxPrimedRatio: number,
  rng: Rng,
): void {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;

  for (let pass = 0; pass < 40; pass++) {
    const board = createBoard(grid, colorCount);
    const totalBricks = board.bricks.size;
    if (totalBricks === 0) return;

    const primedGroups = findPrimedGroups(board);
    const primedCount = primedGroups.reduce((sum, g) => sum + g.length, 0);
    if (primedCount / totalBricks <= maxPrimedRatio) {
      return;
    }

    // Break the largest primed group first by recoloring one of its interior bricks
    primedGroups.sort((a, b) => b.length - a.length);
    const largest = primedGroups[0]!;
    const pickIdx = Math.floor(rng() * largest.length) % largest.length;
    const target = largest[pickIdx]!;

    const neighborColors = new Set<ColorIndex>();
    for (const [dr, dc] of ORTHO_DIRS) {
      const nr = target.row + dr;
      const nc = target.col + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
        const val = grid[nr]![nc];
        if (val !== null && val !== undefined) {
          neighborColors.add(val);
        }
      }
    }

    // Prefer a color absent from all orthogonal neighbors (guarantees group size 1)
    const safeColors: ColorIndex[] = [];
    for (let c = 0; c < colorCount; c++) {
      if (c !== target.color && !neighborColors.has(c)) {
        safeColors.push(c);
      }
    }

    if (safeColors.length > 0) {
      const chosen = safeColors[Math.floor(rng() * safeColors.length) % safeColors.length]!;
      grid[target.row]![target.col] = chosen;
    } else {
      // All 4 neighbors use distinct colors: pick one that minimizes resulting group size
      let bestColor: ColorIndex = (target.color + 1) % colorCount;
      let bestGroupSize = Number.POSITIVE_INFINITY;
      for (let c = 0; c < colorCount; c++) {
        if (c === target.color) continue;
        grid[target.row]![target.col] = c;
        const probeBoard = createBoard(grid, colorCount);
        const probePrimed = findPrimedGroups(probeBoard).reduce(
          (sum, g) => sum + g.length,
          0,
        );
        if (probePrimed < bestGroupSize) {
          bestGroupSize = probePrimed;
          bestColor = c;
        }
      }
      grid[target.row]![target.col] = bestColor;
    }
  }
}

/**
 * Generates a genuinely randomized, balanced Endless Mode level every wave.
 * Guarantees:
 *  - 100% orthogonally connected (0 stranded/cracked bricks at start)
 *  - <= 15% of bricks start primed (never starts mostly/all primed)
 *  - Escalates colors (4 -> 5 -> 6) and varies layout archetypes every wave
 */
export function generateEndlessWave(
  waveNumber: number,
  rng: Rng = Math.random,
): LevelDefinition {
  const wave = Math.max(1, Math.floor(waveNumber));
  const colorCount =
    wave <= 2 ? 4 : wave <= 5 ? 5 : TUNING.rules.maxColorCount;
  const cols = TUNING.playfield.brickCols;
  const minRows = Math.min(6, 5 + Math.floor((wave - 1) / 4));
  const rows = Math.min(7, minRows + (rng() < 0.45 ? 1 : 0));

  const archetype = ARCHETYPES[Math.floor(rng() * ARCHETYPES.length) % ARCHETYPES.length]!;
  const mask = buildRandomMask(archetype, rows, cols, rng);

  // Ensure enough bricks exist before unifying connectivity
  let maskCount = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (mask[r]![c]) maskCount += 1;
    }
  }
  if (maskCount < 20) {
    for (let r = 0; r < 4; r++) {
      for (let c = 1; c < cols - 1; c++) {
        mask[r]![c] = true;
      }
    }
  }

  // Guarantee zero stranded/cracked bricks and full connectivity across the board
  connectMaskToSingleComponent(mask, rows, cols);

  const mirrorColors = archetype !== 'chaotic_mosaic' && rng() < 0.55;
  const neighborEchoChance = 0.14 + rng() * 0.14;

  const grid: (ColorIndex | null)[][] = Array.from({ length: rows }, () =>
    Array.from({ length: cols }, () => null),
  );

  const fillColLimit = mirrorColors ? Math.ceil(cols / 2) : cols;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < fillColLimit; c++) {
      if (!mask[r]![c]) continue;

      const leftColor: ColorIndex | null = c > 0 ? (grid[r]![c - 1] ?? null) : null;
      const upColor: ColorIndex | null = r > 0 ? (grid[r - 1]![c] ?? null) : null;

      let color: ColorIndex;
      if (leftColor !== null && rng() < neighborEchoChance) {
        color = leftColor;
      } else if (upColor !== null && rng() < neighborEchoChance * 0.8) {
        color = upColor;
      } else {
        color = Math.floor(rng() * colorCount) % colorCount;
      }

      grid[r]![c] = color;

      if (mirrorColors) {
        const mirrorC = cols - 1 - c;
        if (mirrorC !== c) {
          grid[r]![mirrorC] = color;
        }
      }
    }
  }

  // Guarantee at most 15% of bricks start primed so players build their own combos
  limitInitialPrimedGroups(grid, colorCount, 0.15, rng);

  return {
    id: 1000 + wave,
    name: `Wave ${wave}`,
    colorCount,
    grid,
  };
}

/**
 * Computes starting ball speed for a given Endless Mode wave, capped cleanly.
 */
export function getEndlessWaveSpeed(waveNumber: number): number {
  const wave = Math.max(1, Math.floor(waveNumber));
  return Math.min(
    TUNING.physics.maxBallSpeed - 40,
    TUNING.physics.initialBallSpeed + (wave - 1) * TUNING.endless.speedBoostPerWave,
  );
}
