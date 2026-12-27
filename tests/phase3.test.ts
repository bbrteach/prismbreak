import { describe, expect, it } from 'vitest';
import { getPlayfieldProfile } from '../src/config/tuning.ts';
import {
  createBallOnPaddle,
  createInitialPaddle,
  remapPhysicsAcrossProfiles,
} from '../src/core/physics.ts';
import { computeViewportLayout } from '../src/game/layout.ts';
import {
  detectGamepadBrand,
  getPromptsForInputMode,
  isTriggerSlowMoHeld,
  shapeAnalogAxis,
} from '../src/input/gamepadManager.ts';

describe('dual-orientation layout and rotation remapping', () => {
  it('maximizes playfield size in both mobile landscape and portrait', () => {
    const landscape = computeViewportLayout(844, 390);
    expect(landscape.orientation).toBe('landscape');
    expect(landscape.playfield.height).toBeGreaterThan(360);
    expect(landscape.playfield.width).toBeGreaterThan(560);

    const portrait = computeViewportLayout(390, 844);
    expect(portrait.orientation).toBe('portrait');
    expect(portrait.playfield.width).toBeGreaterThan(370);
    expect(portrait.playfield.height).toBeGreaterThan(450);
  });

  it('preserves paddle and ball normalized coordinates across orientation rotation', () => {
    const landProfile = getPlayfieldProfile('landscape');
    const portProfile = getPlayfieldProfile('portrait');

    const paddle = createInitialPaddle(landProfile);
    paddle.x = landProfile.width * 0.75;
    const ball = createBallOnPaddle(paddle, landProfile);
    ball.attachedToPaddle = false;
    ball.x = landProfile.width * 0.25;
    ball.y = landProfile.height * 0.5;
    ball.vx = 200;
    ball.vy = -300;

    remapPhysicsAcrossProfiles(paddle, ball, landProfile, portProfile);

    expect(paddle.y).toBe(portProfile.paddleY);
    expect(paddle.x).toBeCloseTo(portProfile.width * 0.75, 1);
    expect(ball.x).toBeCloseTo(portProfile.width * 0.25, 1);
    expect(ball.y).toBeCloseTo(portProfile.height * 0.5, 1);
    expect(ball.vx).toBe(200);
    expect(ball.vy).toBe(-300);
  });
});

describe('gamepad detection, dead zone, and dynamic prompts', () => {
  it('detects Xbox, PlayStation, and generic Bluetooth controllers', () => {
    expect(detectGamepadBrand('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e)')).toBe(
      'xbox',
    );
    expect(detectGamepadBrand('DualSense Wireless Controller (Vendor: 054c)')).toBe(
      'playstation',
    );
    expect(detectGamepadBrand('8BitDo Pro 2 Bluetooth Controller')).toBe('generic');
  });

  it('applies dead zone and smooth analog response curve', () => {
    expect(shapeAnalogAxis(0.1)).toBe(0);
    expect(shapeAnalogAxis(-0.17)).toBe(0);
    expect(shapeAnalogAxis(1)).toBeCloseTo(1, 5);
    expect(shapeAnalogAxis(-1)).toBeCloseTo(-1, 5);
    const mid = shapeAnalogAxis(0.6);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(0.6);
  });

  it('switches prompts to match active input device including trigger slow-mo hints', () => {
    expect(getPromptsForInputMode('xbox').confirm).toBe('A');
    expect(getPromptsForInputMode('xbox').launchSub).toContain('LT/RT slow-mo');
    expect(getPromptsForInputMode('playstation').confirm).toBe('✕');
    expect(getPromptsForInputMode('playstation').launchSub).toContain('L2/R2 slow-mo');
    expect(getPromptsForInputMode('keyboard').confirm).toBe('Space');
    expect(getPromptsForInputMode('keyboard').launchSub).toContain('Shift slow-mo');
    expect(getPromptsForInputMode('touch').launchBanner).toContain('TAP');
  });

  it('engages slow-motion when either trigger exceeds dead zone', () => {
    expect(isTriggerSlowMoHeld(0, 0)).toBe(false);
    expect(isTriggerSlowMoHeld(0.1, 0.12)).toBe(false);
    expect(isTriggerSlowMoHeld(0.4, 0)).toBe(true);
    expect(isTriggerSlowMoHeld(0, 1)).toBe(true);
  });
});
