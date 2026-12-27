import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config/tuning.ts';
import {
  computeBrickRect,
  computePaddleBounceVelocity,
  createBallOnPaddle,
  createInitialPaddle,
  enforceMinVerticalAngle,
  launchBall,
  stepPhysics,
  sweepCircleVsRect,
} from '../src/core/physics.ts';
import type { BrickCollider } from '../src/core/types.ts';

describe('swept physics', () => {
  it('never tunnels through a thin brick even at extreme velocity', () => {
    const paddle = createInitialPaddle();
    const ball = createBallOnPaddle(paddle);
    ball.attachedToPaddle = false;
    ball.x = 200;
    ball.y = 300;
    ball.speed = 5000;
    ball.vx = 0;
    ball.vy = -5000;

    // A thin brick directly in the ball's path at y = 200..210
    const thinBrick: BrickCollider = {
      id: 1,
      row: 0,
      col: 0,
      rect: { x: 160, y: 200, width: 80, height: 10 },
    };

    const hits: number[] = [];
    const events = stepPhysics({
      dt: 0.05, // travels 250px in one tick — far thicker than the 10px brick!
      ball,
      paddle,
      getBricks: () => [thinBrick],
      onBrickHit: (b) => {
        hits.push(b.id);
      },
      enableSpeedRamp: false,
    });

    expect(hits).toEqual([1]);
    expect(events.some((e) => e.type === 'brick_hit')).toBe(true);
    // Ball must have bounced downward (vy > 0) instead of tunneling above y=200
    expect(ball.vy).toBeGreaterThan(0);
    expect(ball.y).toBeGreaterThanOrEqual(210 + ball.radius - 0.1);
  });

  it('resolves strictly one brick per collision on a seam hit', () => {
    const paddle = createInitialPaddle();
    const ball = createBallOnPaddle(paddle);
    ball.attachedToPaddle = false;

    const brickA: BrickCollider = {
      id: 1,
      row: 0,
      col: 0,
      rect: { x: 100, y: 100, width: 60, height: 28 },
    };
    const brickB: BrickCollider = {
      id: 2,
      row: 0,
      col: 1,
      rect: { x: 160, y: 100, width: 60, height: 28 },
    };

    // Aim directly at seam x = 160.2 (slightly closer to brickB center)
    ball.x = 160.2;
    ball.y = 140;
    ball.speed = 400;
    ball.vx = 0;
    ball.vy = -400;

    const hitIds: number[] = [];
    stepPhysics({
      dt: 1 / 60,
      ball,
      paddle,
      getBricks: () => [brickA, brickB],
      onBrickHit: (b) => {
        hitIds.push(b.id);
      },
      enableSpeedRamp: false,
    });

    expect(hitIds).toHaveLength(1);
    expect(hitIds[0]).toBe(2);

    // Exact seam tie at x = 160.0 must still resolve strictly one brick
    ball.x = 160.0;
    ball.y = 140;
    ball.vx = 0;
    ball.vy = -400;
    const exactTieHits: number[] = [];
    stepPhysics({
      dt: 1 / 60,
      ball,
      paddle,
      getBricks: () => [brickA, brickB],
      onBrickHit: (b) => {
        exactTieHits.push(b.id);
      },
      enableSpeedRamp: false,
    });
    expect(exactTieHits).toHaveLength(1);
  });

  it('maps paddle hit position to bounce angle and prevents near-horizontal angles', () => {
    const paddle = createInitialPaddle();
    const speed = 420;

    const centerBounce = computePaddleBounceVelocity(paddle.x, paddle, speed);
    expect(Math.abs(centerBounce.vx)).toBeLessThan(1e-6);
    expect(centerBounce.vy).toBeCloseTo(-speed, 4);

    const leftBounce = computePaddleBounceVelocity(
      paddle.x - paddle.width / 2,
      paddle,
      speed,
    );
    expect(leftBounce.vx).toBeLessThan(0);
    expect(leftBounce.vy).toBeLessThan(0);
    expect(Math.abs(leftBounce.vy) / speed).toBeGreaterThanOrEqual(
      TUNING.physics.minVerticalRatio - 1e-6,
    );

    const rightBounce = computePaddleBounceVelocity(
      paddle.x + paddle.width / 2,
      paddle,
      speed,
    );
    expect(rightBounce.vx).toBeGreaterThan(0);
    expect(rightBounce.vy).toBeLessThan(0);

    // Explicitly test enforceMinVerticalAngle on a nearly horizontal vector
    const clamped = enforceMinVerticalAngle(400, 1, 400);
    expect(Math.abs(clamped.vy) / 400).toBeGreaterThanOrEqual(
      TUNING.physics.minVerticalRatio - 1e-6,
    );
  });

  it('ramps ball speed gently during play up to maxBallSpeed cap', () => {
    const paddle = createInitialPaddle();
    const ball = createBallOnPaddle(paddle);
    launchBall(ball, 10);

    const startSpeed = ball.speed;
    for (let i = 0; i < 120; i++) {
      stepPhysics({
        dt: TUNING.physics.fixedStepSec,
        ball,
        paddle,
        getBricks: () => [],
        enableSpeedRamp: true,
      });
    }
    expect(ball.speed).toBeGreaterThan(startSpeed);
    expect(ball.speed).toBeLessThanOrEqual(TUNING.physics.maxBallSpeed);

    // Even after a huge duration, speed never exceeds cap
    ball.speed = TUNING.physics.maxBallSpeed - 1;
    stepPhysics({
      dt: 10,
      ball,
      paddle,
      getBricks: () => [],
      enableSpeedRamp: true,
    });
    expect(ball.speed).toBeLessThanOrEqual(TUNING.physics.maxBallSpeed);
  });

  it('emits ball_lost when the ball falls below the playfield', () => {
    const paddle = createInitialPaddle();
    const ball = createBallOnPaddle(paddle);
    ball.attachedToPaddle = false;
    ball.x = 50;
    ball.y = TUNING.playfield.height + ball.radius - 1;
    ball.vx = 0;
    ball.vy = 300;

    const events = stepPhysics({
      dt: 0.05,
      ball,
      paddle,
      getBricks: () => [],
      enableSpeedRamp: false,
    });

    expect(events.some((e) => e.type === 'ball_lost')).toBe(true);
  });

  it('computes brick rectangles cleanly inside playfield bounds and sweeps corners', () => {
    const rect = computeBrickRect(0, 0);
    expect(rect.x).toBeGreaterThan(0);
    expect(rect.width).toBeGreaterThan(0);

    // Diagonal approach hitting top-left corner of rect
    const hit = sweepCircleVsRect(90, 90, 8, 20, 20, {
      x: 100,
      y: 100,
      width: 40,
      height: 20,
    });
    expect(hit).not.toBeNull();
    expect(hit!.t).toBeGreaterThan(0);
    expect(hit!.t).toBeLessThan(1);
    expect(hit!.nx).toBeLessThan(0);
    expect(hit!.ny).toBeLessThan(0);
  });

  it('aborts remaining substeps when onBrickHit returns false so new-level bricks are never hit immediately', () => {
    const paddle = createInitialPaddle();
    const ball = createBallOnPaddle(paddle);
    ball.attachedToPaddle = false;
    ball.x = 200;
    ball.y = 145;
    ball.speed = 600;
    ball.vx = 0;
    ball.vy = -600;

    let bricks: BrickCollider[] = [
      { id: 1, row: 0, col: 0, rect: { x: 170, y: 100, width: 60, height: 28 } },
    ];
    const hitIds: number[] = [];

    stepPhysics({
      dt: 0.05,
      ball,
      paddle,
      getBricks: () => bricks,
      onBrickHit: (b) => {
        hitIds.push(b.id);
        // Simulate new level bricks appearing right where the old ball just bounced
        bricks = [
          { id: 99, row: 1, col: 0, rect: { x: 170, y: 132, width: 60, height: 28 } },
        ];
        return false;
      },
      enableSpeedRamp: false,
    });

    expect(hitIds).toEqual([1]);
  });
});
