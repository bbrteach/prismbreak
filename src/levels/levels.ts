import type { ColorIndex } from '../core/types.ts';

export interface LevelDefinition {
  readonly id: number;
  readonly name: string;
  readonly colorCount: number;
  readonly grid: readonly (readonly (ColorIndex | null)[])[];
  readonly initialBallColors?: readonly ColorIndex[];
  readonly isTutorial?: boolean;
}

/**
 * 10 handcrafted Prismbreak campaign levels:
 * - Every level starts 100% orthogonally connected (0 stranded/cracked bricks at start),
 *   so players can always chain and connect bricks into matching colors.
 * - Levels start with at most 0-12% primed bricks (rich in 1- and 2-brick clusters)
 *   so the player builds their own primed combos and mega-shatters.
 * - Levels 1-3: 4 colors | Levels 4-6: 5 colors | Levels 7-10: 6 colors.
 */
export const CAMPAIGN_LEVELS: readonly LevelDefinition[] = [
  // Level 1: First Light (4 colors — teaches recolor -> primed -> shatter)
  // Includes one clear 3-brick center primed cluster + pairs everywhere else ready to merge.
  {
    id: 1,
    name: 'First Light',
    colorCount: 4,
    initialBallColors: [0, 1, 2],
    isTutorial: true,
    grid: [
      [null, 0, 0, 2, 3, 1, 2, 0, 0, null],
      [null, 1, 3, 1, 0, 2, 3, 1, 2, null],
      [null, 2, 0, 3, 0, 0, 0, 3, 1, null],
      [null, null, 3, 1, 2, 3, 2, 0, null, null],
      [null, null, null, 0, 1, 1, 0, null, null, null],
    ],
  },

  // Level 2: Twin Prisms (4 colors — mirrored crystal towers linked by a lower bridge)
  {
    id: 2,
    name: 'Twin Prisms',
    colorCount: 4,
    initialBallColors: [1, 2, 0],
    grid: [
      [0, 0, 1, 2, null, null, 2, 1, 0, 0],
      [1, 3, 2, 0, null, null, 0, 2, 3, 1],
      [3, 2, 0, 1, null, null, 1, 0, 2, 3],
      [1, 0, 3, 2, 1, 0, 2, 3, 0, 1],
      [null, 2, 1, 0, 3, 2, 0, 1, 2, null],
    ],
  },

  // Level 3: Prism Gate (4 colors — three columns linked by top span with bank-shot lanes)
  {
    id: 3,
    name: 'Prism Gate',
    colorCount: 4,
    initialBallColors: [2, 0, 3],
    grid: [
      [0, 1, 3, 0, 2, 1, 0, 3, 1, 0],
      [2, 3, null, 1, 3, 0, 2, null, 3, 2],
      [1, 0, null, 2, 1, 3, 1, null, 0, 1],
      [3, 2, null, 0, 2, 0, 3, null, 2, 3],
      [0, 1, null, 3, 1, 2, 0, null, 1, 0],
      [null, 2, null, null, 0, 3, null, null, 2, null],
    ],
  },

  // Level 4: Refraction Arch (5 colors — introduces Violet!)
  {
    id: 4,
    name: 'Refraction Arch',
    colorCount: 5,
    initialBallColors: [4, 0, 2],
    grid: [
      [null, 4, 4, 0, 1, 2, 0, 4, 4, null],
      [4, 2, 1, 3, 4, 3, 1, 2, 0, 4],
      [2, 0, 3, null, null, null, null, 3, 1, 2],
      [3, 1, 4, null, 4, 2, null, 4, 0, 3],
      [1, 3, 0, 2, 1, 4, 3, 0, 2, 1],
    ],
  },

  // Level 5: Facet Lattice (5 colors — woven lattice ideal for 10+ mega-shatter bridges)
  {
    id: 5,
    name: 'Facet Lattice',
    colorCount: 5,
    initialBallColors: [0, 3, 4],
    grid: [
      [0, 1, 0, 2, 4, 3, 2, 0, 1, 0],
      [1, 0, 2, 4, 3, 4, 1, 2, 0, 1],
      [0, 2, 4, 3, 0, 1, 3, 4, 2, 0],
      [2, 4, 3, 0, 1, 2, 0, 3, 4, 2],
      [null, 3, 0, 1, 2, 4, 1, 0, 3, null],
      [null, null, 1, 2, 4, 3, 2, 1, null, null],
    ],
  },

  // Level 6: Spectrum Well (5 colors — fully connected concentric U-well with flanking ribs)
  {
    id: 6,
    name: 'Spectrum Well',
    colorCount: 5,
    initialBallColors: [3, 1, 0],
    grid: [
      [1, 2, 0, 4, 1, 0, 4, 2, 1, 3],
      [2, 4, 3, 1, 2, 3, 1, 4, 0, 2],
      [null, 3, 0, 2, 4, 1, 2, 0, 3, null],
      [null, 1, 4, 0, null, null, 0, 4, 1, null],
      [0, 4, 1, 3, null, null, 3, 1, 4, 0],
      [3, 2, 0, 4, 2, 1, 4, 0, 2, 3],
    ],
  },

  // Level 7: Crystal Bridge (6 colors — introduces Coral!)
  {
    id: 7,
    name: 'Crystal Bridge',
    colorCount: 6,
    initialBallColors: [5, 0, 4],
    grid: [
      [5, 0, 1, null, 4, 2, null, 1, 0, 5],
      [3, 1, 0, 2, 5, 4, 2, 0, 1, 3],
      [null, 4, 2, 3, 1, 0, 3, 2, 4, null],
      [null, null, 5, 4, 0, 3, 4, 5, null, null],
      [4, 2, 1, 5, 3, 1, 5, 1, 2, 4],
      [2, 3, 0, 1, 5, 4, 1, 0, 3, 2],
    ],
  },

  // Level 8: Chroma Vault (6 colors — armored outer frame with dense inner jewel chamber)
  {
    id: 8,
    name: 'Chroma Vault',
    colorCount: 6,
    initialBallColors: [4, 5, 2],
    grid: [
      [0, 1, 5, 4, 2, 3, 4, 5, 1, 0],
      [2, null, 1, 2, 3, 5, 2, 1, null, 2],
      [4, null, 2, 3, 5, 0, 3, 2, null, 4],
      [3, null, 3, 1, 0, 4, 1, 3, null, 3],
      [5, null, 1, 4, 2, 5, 4, 1, null, 5],
      [1, 2, 0, 5, 1, 3, 5, 0, 2, 1],
    ],
  },

  // Level 9: Shatter Spire (6 colors — inverted pyramid tapering toward the paddle)
  {
    id: 9,
    name: 'Shatter Spire',
    colorCount: 6,
    initialBallColors: [1, 5, 3],
    grid: [
      [0, 1, 2, 3, 4, 5, 3, 2, 1, 0],
      [5, 0, 1, 2, 5, 4, 2, 1, 0, 5],
      [null, 5, 4, 1, 3, 2, 1, 4, 5, null],
      [null, null, 4, 0, 2, 3, 0, 4, null, null],
      [null, null, 2, 5, 1, 4, 5, 2, null, null],
      [null, null, null, 3, 0, 1, 3, null, null, null],
      [null, null, null, null, 5, 2, null, null, null, null],
    ],
  },

  // Level 10: Grand Kaleidoscope (6 colors — full 7-row stained-glass rose finale)
  {
    id: 10,
    name: 'Grand Kaleidoscope',
    colorCount: 6,
    initialBallColors: [0, 5, 4],
    grid: [
      [5, 4, 0, 1, 2, 3, 1, 0, 4, 5],
      [4, 5, 3, 0, 1, 2, 0, 3, 5, 4],
      [0, 3, 2, 5, 4, 1, 5, 2, 3, 0],
      [1, 0, 5, 4, 3, 2, 4, 5, 0, 1],
      [null, 2, 4, 3, 0, 1, 3, 4, 2, null],
      [null, 1, 3, 2, 5, 4, 2, 3, 1, null],
      [null, null, 0, 1, 4, 3, 1, 0, null, null],
    ],
  },
];
