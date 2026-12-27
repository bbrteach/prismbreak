import { TUNING, type PlayfieldProfile } from '../config/tuning.ts';
import type {
  BallState,
  BrickCollider,
  ImpactInfo,
  PaddleState,
  PhysicsEvent,
  Rect,
} from './types.ts';

export interface PlayfieldBounds {
  readonly width: number;
  readonly height: number;
}

export interface SweepHit {
  readonly t: number; // normalized [0, 1] along movement vector
  readonly nx: number;
  readonly ny: number;
  readonly x: number;
  readonly y: number;
}

const EPS = 1e-6;

/**
 * Computes the logical playfield rectangle for a brick at (row, col) under the
 * active playfield profile (landscape or portrait).
 */
export function computeBrickRect(
  row: number,
  col: number,
  cols: number = TUNING.playfield.brickCols,
  profile: PlayfieldProfile = TUNING.playfield,
): Rect {
  const { width, gridPaddingX, gridTopOffset, brickGap, brickHeight } = profile;
  const usableWidth = width - gridPaddingX * 2 - brickGap * (cols - 1);
  const brickWidth = usableWidth / cols;

  return {
    x: gridPaddingX + col * (brickWidth + brickGap),
    y: gridTopOffset + row * (brickHeight + brickGap),
    width: brickWidth,
    height: brickHeight,
  };
}

export function createInitialPaddle(profile: PlayfieldProfile = TUNING.playfield): PaddleState {
  return {
    x: profile.width / 2,
    y: profile.paddleY,
    width: profile.paddleWidth,
    height: profile.paddleHeight,
  };
}

export function clampPaddleX(
  x: number,
  paddleWidth: number = TUNING.playfield.paddleWidth,
  profile: PlayfieldProfile = TUNING.playfield,
): number {
  const half = paddleWidth / 2;
  const minX = profile.paddleMarginX + half;
  const maxX = profile.width - profile.paddleMarginX - half;
  return Math.max(minX, Math.min(maxX, x));
}

export function createBallOnPaddle(
  paddle: PaddleState,
  profile: PlayfieldProfile = TUNING.playfield,
): BallState {
  const radius = profile.ballRadius;
  return {
    x: paddle.x,
    y: paddle.y - radius - profile.ballServeOffsetY,
    vx: 0,
    vy: 0,
    radius,
    speed: TUNING.physics.initialBallSpeed,
    attachedToPaddle: true,
    consecutiveWallBounces: 0,
  };
}

export function syncBallToPaddle(
  ball: BallState,
  paddle: PaddleState,
  profile: PlayfieldProfile = TUNING.playfield,
): void {
  if (!ball.attachedToPaddle) return;
  ball.x = paddle.x;
  ball.y = paddle.y - ball.radius - profile.ballServeOffsetY;
}

/**
 * Remaps paddle and ball state smoothly when rotating between landscape and
 * portrait playfield profiles without losing progress, velocity, or position ratios.
 */
export function remapPhysicsAcrossProfiles(
  paddle: PaddleState,
  ball: BallState,
  fromProfile: PlayfieldProfile,
  toProfile: PlayfieldProfile,
): void {
  const normPaddleX = fromProfile.width > 0 ? paddle.x / fromProfile.width : 0.5;
  paddle.width = toProfile.paddleWidth;
  paddle.height = toProfile.paddleHeight;
  paddle.y = toProfile.paddleY;
  paddle.x = clampPaddleX(normPaddleX * toProfile.width, paddle.width, toProfile);

  ball.radius = toProfile.ballRadius;
  if (ball.attachedToPaddle) {
    syncBallToPaddle(ball, paddle, toProfile);
    return;
  }

  const normBallX = fromProfile.width > 0 ? ball.x / fromProfile.width : 0.5;
  const normBallY = fromProfile.height > 0 ? ball.y / fromProfile.height : 0.6;
  ball.x = Math.max(
    ball.radius + 2,
    Math.min(toProfile.width - ball.radius - 2, normBallX * toProfile.width),
  );
  ball.y = Math.max(
    ball.radius + 2,
    Math.min(toProfile.paddleY - ball.radius - 6, normBallY * toProfile.height),
  );
}

export function launchBall(ball: BallState, angleDeg: number = 12): void {
  if (!ball.attachedToPaddle) return;
  const clampedDeg = Math.max(
    -TUNING.physics.paddleMaxBounceAngleDeg,
    Math.min(TUNING.physics.paddleMaxBounceAngleDeg, angleDeg),
  );
  const rad = (clampedDeg * Math.PI) / 180;
  ball.attachedToPaddle = false;
  ball.vx = Math.sin(rad) * ball.speed;
  ball.vy = -Math.cos(rad) * ball.speed;
  ball.consecutiveWallBounces = 0;
}

/**
 * Normalizes velocity to match `speed` and guarantees |vy| / speed >= minVerticalRatio
 * so the ball can never get trapped in near-horizontal endless loops.
 */
export function enforceMinVerticalAngle(
  vx: number,
  vy: number,
  speed: number,
  minVerticalRatio: number = TUNING.physics.minVerticalRatio,
): { vx: number; vy: number } {
  const mag = Math.hypot(vx, vy);
  if (mag < EPS) {
    return { vx: 0, vy: -speed };
  }

  let ux = vx / mag;
  let uy = vy / mag;

  if (Math.abs(uy) < minVerticalRatio) {
    const signY = uy === 0 ? -1 : Math.sign(uy);
    const signX = ux === 0 ? 1 : Math.sign(ux);
    uy = signY * minVerticalRatio;
    ux = signX * Math.sqrt(Math.max(0, 1 - uy * uy));
  }

  return { vx: ux * speed, vy: uy * speed };
}

/**
 * Computes ball bounce velocity off the paddle based on landing offset [-1, 1].
 * Center bounces straight up; edges bounce up to +/- paddleMaxBounceAngleDeg.
 */
export function computePaddleBounceVelocity(
  ballX: number,
  paddle: PaddleState,
  speed: number,
): { vx: number; vy: number; hitOffset: number } {
  const halfWidth = paddle.width / 2;
  const rawOffset = (ballX - paddle.x) / halfWidth;
  const hitOffset = Math.max(-1, Math.min(1, rawOffset));
  const maxRad = (TUNING.physics.paddleMaxBounceAngleDeg * Math.PI) / 180;
  const angle = hitOffset * maxRad;

  const vx = Math.sin(angle) * speed;
  const vy = -Math.cos(angle) * speed;
  const safe = enforceMinVerticalAngle(vx, vy, speed);
  return { ...safe, hitOffset };
}

function sweepRayVsCircle(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  cx: number,
  cy: number,
  radius: number,
): SweepHit | null {
  const fx = ox - cx;
  const fy = oy - cy;
  const a = dx * dx + dy * dy;
  if (a < EPS) return null;

  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - radius * radius;

  if (c <= 0) {
    const dist = Math.hypot(fx, fy);
    const nx = dist > EPS ? fx / dist : 0;
    const ny = dist > EPS ? fy / dist : -1;
    if (dx * nx + dy * ny < 0) {
      return { t: 0, nx, ny, x: ox, y: oy };
    }
    return null;
  }

  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;

  const sqrtDisc = Math.sqrt(disc);
  const t = (-b - sqrtDisc) / (2 * a);
  if (t < 0 || t > 1) return null;

  const hx = ox + dx * t;
  const hy = oy + dy * t;
  const nx = (hx - cx) / radius;
  const ny = (hy - cy) / radius;
  if (dx * nx + dy * ny >= 0) return null;

  return { t, nx, ny, x: hx, y: hy };
}

/**
 * Exact continuous swept circle vs axis-aligned rectangle (Minkowski rounded rect).
 * Returns the earliest impact fraction t in [0, 1] and outward surface normal,
 * or null if no collision occurs along (dx, dy).
 */
export function sweepCircleVsRect(
  cx: number,
  cy: number,
  radius: number,
  dx: number,
  dy: number,
  rect: Rect,
): SweepHit | null {
  const minX = rect.x;
  const maxX = rect.x + rect.width;
  const minY = rect.y;
  const maxY = rect.y + rect.height;

  const closestX = Math.max(minX, Math.min(cx, maxX));
  const closestY = Math.max(minY, Math.min(cy, maxY));
  const sepX = cx - closestX;
  const sepY = cy - closestY;
  const distSq = sepX * sepX + sepY * sepY;

  if (distSq < radius * radius - EPS) {
    let nx = 0;
    let ny = -1;
    if (distSq > EPS) {
      const dist = Math.sqrt(distSq);
      nx = sepX / dist;
      ny = sepY / dist;
    } else {
      const leftPen = cx - minX;
      const rightPen = maxX - cx;
      const topPen = cy - minY;
      const bottomPen = maxY - cy;
      const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
      if (minPen === topPen) {
        nx = 0;
        ny = -1;
      } else if (minPen === bottomPen) {
        nx = 0;
        ny = 1;
      } else if (minPen === leftPen) {
        nx = -1;
        ny = 0;
      } else {
        nx = 1;
        ny = 0;
      }
    }

    if (dx * nx + dy * ny < 0) {
      return { t: 0, nx, ny, x: cx, y: cy };
    }
    return null;
  }

  let best: SweepHit | null = null;

  const consider = (candidate: SweepHit | null) => {
    if (!candidate) return;
    if (best === null || candidate.t < best.t) {
      best = candidate;
    }
  };

  if (dx > EPS) {
    const t = (minX - radius - cx) / dx;
    if (t >= 0 && t <= 1) {
      const y = cy + dy * t;
      if (y >= minY && y <= maxY) {
        consider({ t, nx: -1, ny: 0, x: minX - radius, y });
      }
    }
  }
  if (dx < -EPS) {
    const t = (maxX + radius - cx) / dx;
    if (t >= 0 && t <= 1) {
      const y = cy + dy * t;
      if (y >= minY && y <= maxY) {
        consider({ t, nx: 1, ny: 0, x: maxX + radius, y });
      }
    }
  }
  if (dy > EPS) {
    const t = (minY - radius - cy) / dy;
    if (t >= 0 && t <= 1) {
      const x = cx + dx * t;
      if (x >= minX && x <= maxX) {
        consider({ t, nx: 0, ny: -1, x, y: minY - radius });
      }
    }
  }
  if (dy < -EPS) {
    const t = (maxY + radius - cy) / dy;
    if (t >= 0 && t <= 1) {
      const x = cx + dx * t;
      if (x >= minX && x <= maxX) {
        consider({ t, nx: 0, ny: 1, x, y: maxY + radius });
      }
    }
  }

  consider(sweepRayVsCircle(cx, cy, dx, dy, minX, minY, radius));
  consider(sweepRayVsCircle(cx, cy, dx, dy, maxX, minY, radius));
  consider(sweepRayVsCircle(cx, cy, dx, dy, minX, maxY, radius));
  consider(sweepRayVsCircle(cx, cy, dx, dy, maxX, maxY, radius));

  return best;
}

function sweepBallVsWalls(
  ball: BallState,
  dx: number,
  dy: number,
  bounds: PlayfieldBounds,
): SweepHit | null {
  let best: SweepHit | null = null;
  const consider = (candidate: SweepHit) => {
    if (best === null || candidate.t < best.t) {
      best = candidate;
    }
  };

  if (dx < -EPS) {
    const t = (ball.radius - ball.x) / dx;
    if (t >= 0 && t <= 1) {
      consider({ t, nx: 1, ny: 0, x: ball.radius, y: ball.y + dy * t });
    }
  }
  if (dx > EPS) {
    const t = (bounds.width - ball.radius - ball.x) / dx;
    if (t >= 0 && t <= 1) {
      consider({
        t,
        nx: -1,
        ny: 0,
        x: bounds.width - ball.radius,
        y: ball.y + dy * t,
      });
    }
  }
  if (dy < -EPS) {
    const t = (ball.radius - ball.y) / dy;
    if (t >= 0 && t <= 1) {
      consider({ t, nx: 0, ny: 1, x: ball.x + dx * t, y: ball.radius });
    }
  }

  return best;
}

function rotateVelocity(vx: number, vy: number, deg: number): { vx: number; vy: number } {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    vx: vx * cos - vy * sin,
    vy: vx * sin + vy * cos,
  };
}

export interface StepPhysicsOptions {
  readonly dt: number;
  readonly ball: BallState;
  readonly paddle: PaddleState;
  readonly getBricks: () => readonly BrickCollider[];
  readonly bounds?: PlayfieldBounds;
  readonly profile?: PlayfieldProfile;
  /**
   * Invoked when a brick is struck. Return `false` to halt remaining substeps
   * immediately (for example, when the hit clears the level).
   */
  readonly onBrickHit?: (brick: BrickCollider, impact: ImpactInfo) => boolean | void;
  readonly enableSpeedRamp?: boolean;
}

/**
 * Advances ball physics by one fixed timestep `dt` using continuous swept
 * collision detection. Strictly resolves at most one brick per collision impact.
 */
export function stepPhysics(options: StepPhysicsOptions): PhysicsEvent[] {
  const {
    dt,
    ball,
    paddle,
    getBricks,
    profile = TUNING.playfield,
    bounds = { width: profile.width, height: profile.height },
    onBrickHit,
    enableSpeedRamp = true,
  } = options;

  const events: PhysicsEvent[] = [];

  if (ball.attachedToPaddle) {
    syncBallToPaddle(ball, paddle, profile);
    return events;
  }

  if (enableSpeedRamp && ball.speed < TUNING.physics.maxBallSpeed) {
    ball.speed = Math.min(
      TUNING.physics.maxBallSpeed,
      ball.speed + TUNING.physics.speedRampPerSecond * dt,
    );
    const scaled = enforceMinVerticalAngle(ball.vx, ball.vy, ball.speed);
    ball.vx = scaled.vx;
    ball.vy = scaled.vy;
  }

  let remainingDt = dt;
  const paddleRect: Rect = {
    x: paddle.x - paddle.width / 2,
    y: paddle.y,
    width: paddle.width,
    height: paddle.height,
  };

  for (let substep = 0; substep < TUNING.physics.maxSubstepsPerTick; substep++) {
    if (remainingDt <= EPS) break;

    const dx = ball.vx * remainingDt;
    const dy = ball.vy * remainingDt;

    type Candidate =
      | { kind: 'wall'; hit: SweepHit }
      | { kind: 'paddle'; hit: SweepHit }
      | { kind: 'brick'; hit: SweepHit; brick: BrickCollider; centerDistSq: number };

    let earliest: Candidate | null = null;

    const wallHit = sweepBallVsWalls(ball, dx, dy, bounds);
    if (wallHit) {
      earliest = { kind: 'wall', hit: wallHit };
    }

    if (ball.vy > 0) {
      const paddleHit = sweepCircleVsRect(
        ball.x,
        ball.y,
        ball.radius,
        dx,
        dy,
        paddleRect,
      );
      if (paddleHit && (earliest === null || paddleHit.t < earliest.hit.t)) {
        earliest = { kind: 'paddle', hit: paddleHit };
      }
    }

    const bricks = getBricks();
    for (let i = 0; i < bricks.length; i++) {
      const brick = bricks[i]!;
      const hit = sweepCircleVsRect(
        ball.x,
        ball.y,
        ball.radius,
        dx,
        dy,
        brick.rect,
      );
      if (!hit) continue;

      const bcx = brick.rect.x + brick.rect.width / 2;
      const bcy = brick.rect.y + brick.rect.height / 2;
      const centerDistSq = (hit.x - bcx) ** 2 + (hit.y - bcy) ** 2;

      if (earliest === null || hit.t < earliest.hit.t - 1e-5) {
        earliest = { kind: 'brick', hit, brick, centerDistSq };
      } else if (
        earliest.kind === 'brick' &&
        Math.abs(hit.t - earliest.hit.t) <= 1e-5 &&
        centerDistSq < earliest.centerDistSq
      ) {
        earliest = { kind: 'brick', hit, brick, centerDistSq };
      }
    }

    if (!earliest) {
      ball.x += dx;
      ball.y += dy;
      break;
    }

    const { hit } = earliest;
    const sep = TUNING.physics.collisionEpsilon;
    ball.x = hit.x + hit.nx * sep;
    ball.y = hit.y + hit.ny * sep;
    remainingDt *= Math.max(0, 1 - hit.t);

    const impact: ImpactInfo = {
      x: hit.x,
      y: hit.y,
      nx: hit.nx,
      ny: hit.ny,
    };

    if (earliest.kind === 'wall') {
      const dot = ball.vx * hit.nx + ball.vy * hit.ny;
      let nextVx = ball.vx - 2 * dot * hit.nx;
      let nextVy = ball.vy - 2 * dot * hit.ny;

      ball.consecutiveWallBounces += 1;
      if (ball.consecutiveWallBounces >= TUNING.physics.maxConsecutiveWallBounces) {
        const nudgeDir = nextVy >= 0 ? 1 : -1;
        const nudged = rotateVelocity(
          nextVx,
          nextVy,
          nudgeDir * TUNING.physics.wallLoopNudgeDeg,
        );
        nextVx = nudged.vx;
        nextVy = nudged.vy;
        ball.consecutiveWallBounces = 0;
      }

      const safe = enforceMinVerticalAngle(nextVx, nextVy, ball.speed);
      ball.vx = safe.vx;
      ball.vy = safe.vy;
      events.push({ type: 'wall_hit', impact });
    } else if (earliest.kind === 'paddle') {
      const bounce = computePaddleBounceVelocity(hit.x, paddle, ball.speed);
      ball.vx = bounce.vx;
      ball.vy = bounce.vy;
      ball.y = Math.min(ball.y, paddle.y - ball.radius - sep);
      ball.consecutiveWallBounces = 0;
      events.push({ type: 'paddle_hit', impact, hitOffset: bounce.hitOffset });
    } else {
      const dot = ball.vx * hit.nx + ball.vy * hit.ny;
      const refVx = ball.vx - 2 * dot * hit.nx;
      const refVy = ball.vy - 2 * dot * hit.ny;

      if (enableSpeedRamp) {
        ball.speed = Math.min(
          TUNING.physics.maxBallSpeed,
          ball.speed + TUNING.physics.speedRampPerBrickHit,
        );
      }

      const safe = enforceMinVerticalAngle(refVx, refVy, ball.speed);
      ball.vx = safe.vx;
      ball.vy = safe.vy;
      ball.consecutiveWallBounces = 0;

      events.push({ type: 'brick_hit', brick: earliest.brick, impact });
      const keepStepping = onBrickHit?.(earliest.brick, impact);
      if (keepStepping === false || ball.attachedToPaddle) {
        break;
      }
    }

    ball.x = Math.max(ball.radius, Math.min(bounds.width - ball.radius, ball.x));
    ball.y = Math.max(ball.radius, ball.y);
  }

  if (!ball.attachedToPaddle && ball.y - ball.radius > bounds.height) {
    events.push({ type: 'ball_lost' });
  }

  return events;
}
