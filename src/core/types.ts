export type ColorIndex = number;

export interface GridCoord {
  readonly row: number;
  readonly col: number;
}

export interface Brick {
  readonly id: number;
  readonly row: number;
  readonly col: number;
  color: ColorIndex;
  primed: boolean;
  cracked: boolean;
}

export interface BoardState {
  readonly rows: number;
  readonly cols: number;
  readonly colorCount: number;
  readonly bricks: Map<string, Brick>;
  nextBrickId: number;
}

export interface ShatterScore {
  readonly count: number;
  readonly multiplier: number;
  readonly basePoints: number;
  readonly colorMatch: boolean;
  readonly bonusPoints: number;
  readonly hitMultiplier: number;
  readonly points: number;
}

export interface CrackedHitResult {
  readonly kind: 'cracked';
  readonly struck: Brick;
  readonly points: number;
  readonly hitMultiplier: number;
  readonly remainingBricks: number;
  readonly levelCleared: boolean;
  readonly newlyCracked: readonly Brick[];
  readonly newlyPrimed: readonly Brick[];
  readonly strandedSwept: readonly Brick[];
  readonly strandedPenalty: number;
}

export interface ShatterHitResult {
  readonly kind: 'shatter';
  readonly struck: Brick;
  readonly shattered: readonly Brick[];
  readonly distances: ReadonlyMap<number, number>;
  readonly score: ShatterScore;
  readonly remainingBricks: number;
  readonly levelCleared: boolean;
  readonly newlyCracked: readonly Brick[];
  readonly newlyPrimed: readonly Brick[];
  readonly strandedSwept: readonly Brick[];
  readonly strandedPenalty: number;
}

export interface PrimeHitResult {
  readonly kind: 'prime';
  readonly struck: Brick;
  readonly primed: readonly Brick[];
  readonly distances: ReadonlyMap<number, number>;
  readonly color: ColorIndex;
  readonly remainingBricks: number;
  readonly levelCleared: false;
}

export interface RecolorHitResult {
  readonly kind: 'recolor';
  readonly struck: Brick;
  readonly recolored: readonly Brick[];
  readonly distances: ReadonlyMap<number, number>;
  readonly previousColor: ColorIndex;
  readonly newColor: ColorIndex;
  readonly wasSameColorCycle: boolean;
  readonly primedGroups: readonly (readonly Brick[])[];
  readonly newlyPrimed: readonly Brick[];
  readonly remainingBricks: number;
  readonly levelCleared: false;
}

export type HitResult =
  | CrackedHitResult
  | ShatterHitResult
  | PrimeHitResult
  | RecolorHitResult;

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BrickCollider {
  readonly id: number;
  readonly row: number;
  readonly col: number;
  readonly rect: Rect;
}

export interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  speed: number;
  attachedToPaddle: boolean;
  consecutiveWallBounces: number;
}

export interface PaddleState {
  x: number; // center X in logical playfield coordinates
  y: number; // top Y in logical playfield coordinates
  width: number;
  height: number;
}

export interface ImpactInfo {
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
}

export type PhysicsEvent =
  | { readonly type: 'wall_hit'; readonly impact: ImpactInfo }
  | { readonly type: 'paddle_hit'; readonly impact: ImpactInfo; readonly hitOffset: number }
  | { readonly type: 'brick_hit'; readonly brick: BrickCollider; readonly impact: ImpactInfo }
  | { readonly type: 'ball_lost' };

export interface ColorQueueState {
  readonly currentColor: ColorIndex;
  readonly upcoming: readonly ColorIndex[];
  readonly colorCount: number;
}

export type SessionStatus = 'serving' | 'playing' | 'won' | 'lost';

export type GameMode = 'campaign' | 'endless';

export interface GameSessionState {
  mode: GameMode;
  board: BoardState;
  colorQueue: ColorQueueState;
  score: number; // score earned in current level (or current endless run)
  runScore: number; // cumulative score across levels in the current run
  hitMultiplier: number; // starts at 1, +1 per brick hit, resets on paddle hit or ball lost
  levelsClearedInRun: number; // levels cleared in current campaign run (free ball every 3)
  nextEndlessBonusBallScore: number; // next score milestone for +1 free ball in endless (every 1,000,000)
  lives: number;
  status: SessionStatus;
  elapsedSec: number;
}
