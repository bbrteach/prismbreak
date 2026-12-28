export type BrickSymbol = 'circle' | 'diamond' | 'triangle' | 'square' | 'star' | 'hex';

export interface ColorSwatch {
  readonly id: number;
  readonly name: string;
  readonly hex: number;
  readonly css: string;
  readonly darkHex: number;
  readonly glowHex: number;
  readonly glowCss: string;
  readonly symbol: BrickSymbol;
}

export interface PlayfieldProfile {
  readonly width: number;
  readonly height: number;
  readonly gridPaddingX: number;
  readonly gridTopOffset: number;
  readonly brickGap: number;
  readonly brickHeight: number;
  readonly paddleWidth: number;
  readonly paddleHeight: number;
  readonly paddleY: number;
  readonly paddleMarginX: number;
  readonly ballRadius: number;
  readonly ballServeOffsetY: number;
}

/**
 * Single centralized tuning configuration for Prismbreak.
 * All gameplay rules, physics, scoring, palette, visual juice, audio, haptics,
 * gamepad controls, and performance parameters live here.
 */
export const TUNING = {
  game: {
    title: 'Prismbreak',
  },

  rules: {
    minGroup: 3,
    startingLives: 3,
    maxLives: 3,
    levelClearBonusBalls: 1,
    campaignBonusBallEveryLevels: 3,
    endlessBonusBallScoreStep: 1_000_000,
    leaderboardSize: 5,
    queuePreviewCount: 2,
    initialColorCount: 4,
    maxColorCount: 6,
  },

  scoring: {
    baseBrickPoints: 1000,
    extraBrickMultiplierStep: 0.5,
    colorMatchShatterBonusMultiplier: 1.5,
    crackedBrickPoints: 1000,
    strandedSweepPenaltyPoints: 5000,
  },

  endless: {
    speedBoostPerWave: 16,
  },

  palette: [
    {
      id: 0,
      name: 'Cyan',
      hex: 0x1ee3ff,
      css: '#1ee3ff',
      darkHex: 0x0b5f86,
      glowHex: 0x8ef7ff,
      glowCss: '#8ef7ff',
      symbol: 'circle',
    },
    {
      id: 1,
      name: 'Magenta',
      hex: 0xff3b9a,
      css: '#ff3b9a',
      darkHex: 0x7e144b,
      glowHex: 0xff9ad0,
      glowCss: '#ff9ad0',
      symbol: 'diamond',
    },
    {
      id: 2,
      name: 'Amber',
      hex: 0xffb82e,
      css: '#ffb82e',
      darkHex: 0x8a5308,
      glowHex: 0xffe494,
      glowCss: '#ffe494',
      symbol: 'triangle',
    },
    {
      id: 3,
      name: 'Emerald',
      hex: 0x2cf28a,
      css: '#2cf28a',
      darkHex: 0x0f6e3e,
      glowHex: 0x94ffc7,
      glowCss: '#94ffc7',
      symbol: 'square',
    },
    {
      id: 4,
      name: 'Violet',
      hex: 0xa96bff,
      css: '#a96bff',
      darkHex: 0x4c258c,
      glowHex: 0xd7bbff,
      glowCss: '#d7bbff',
      symbol: 'star',
    },
    {
      id: 5,
      name: 'Coral',
      hex: 0xff5a36,
      css: '#ff5a36',
      darkHex: 0x8a2410,
      glowHex: 0xffab96,
      glowCss: '#ffab96',
      symbol: 'hex',
    },
  ] as readonly ColorSwatch[],

  // Primary (Landscape) logical playfield: wide 1.6:1 chamber that fills mobile landscape screens
  playfield: {
    width: 800,
    height: 500,
    brickCols: 10,
    brickRows: 8,
    gridPaddingX: 24,
    gridTopOffset: 34,
    brickGap: 6,
    brickHeight: 28,
    paddleWidth: 124,
    paddleHeight: 16,
    paddleY: 460,
    paddleMarginX: 16,
    ballRadius: 9.5,
    ballServeOffsetY: 3,
  },

  // Portrait logical playfield: tall vertical chamber so mobile portrait fills the screen generously
  playfieldPortrait: {
    width: 640,
    height: 780,
    gridPaddingX: 18,
    gridTopOffset: 38,
    brickGap: 6,
    brickHeight: 34,
    paddleWidth: 130,
    paddleHeight: 18,
    paddleY: 726,
    paddleMarginX: 14,
    ballRadius: 10.5,
    ballServeOffsetY: 4,
  } as PlayfieldProfile,

  physics: {
    fixedStepSec: 1 / 120,
    maxFrameDeltaSec: 0.05,
    maxSubstepsPerTick: 4,
    collisionEpsilon: 0.01,
    initialBallSpeed: 400,
    maxBallSpeed: 660,
    speedRampPerSecond: 3.0,
    speedRampPerBrickHit: 2.2,
    paddleMaxBounceAngleDeg: 64,
    minVerticalRatio: 0.28,
    maxConsecutiveWallBounces: 6,
    wallLoopNudgeDeg: 7,
    launchAngleMinDeg: -18,
    launchAngleMaxDeg: 18,
    keyboardPaddleSpeed: 860,
    gamepadPaddleSpeed: 960,
    touchDragSensitivity: 1.22,
    tapMaxMovePx: 14,
    tapMaxDurationMs: 280,
  },

  slowMo: {
    maxSeconds: 10.0,
    ballTimeScale: 0.38,
    refillPerShatteredBrickSec: 0.22,
    refillPerCrackedBrickSec: 0.15,
    refillColorMatchBonusSec: 0.25,
  },

  gamepad: {
    deadZone: 0.18,
    triggerDeadZone: 0.15,
    analogCurveExponent: 1.35,
    menuAxisThreshold: 0.55,
    menuRepeatInitialMs: 360,
    menuRepeatRateMs: 145,
  },

  effects: {
    recolorSquashScaleX: 1.16,
    recolorSquashScaleY: 0.82,
    recolorSpringMs: 210,
    recolorRippleStepMs: 38,
    recolorFlashMs: 140,

    primedPulseSpeedRad: 4.4,
    primedShimmerPeriodSec: 2.6,

    hitStopMinMs: 40,
    hitStopMaxMs: 80,
    shatterStaggerMs: 30,
    slowMoGroupThreshold: 7,
    slowMoScale: 0.42,
    slowMoDurationMs: 340,
    megaShatterThreshold: 7,
    megaSlowMoScale: 0.28,
    megaSlowMoDurationMs: 1100,
    megaTallyStepMs: 240,

    shakeBaseIntensity: 0.0032,
    shakePerExtraBrick: 0.0014,
    shakeMaxIntensity: 0.013,
    shakeBaseDurationMs: 130,
    shakeMaxDurationMs: 280,

    shardsPerBrickBase: 6,
    shardsPerBrickLargeBonus: 2,
    shardsCrackedCount: 5,
    shardGravity: 760,
    shardDrag: 0.985,
    shardSpeedMin: 110,
    shardSpeedMax: 320,
    shardLifeMinMs: 380,
    shardLifeMaxMs: 720,

    ballTrailLength: 18,
    ballTrailSampleIntervalSec: 0.008,

    nebulaOrbCount: 4,
    dustMoteCount: 24,
  },

  audio: {
    sfxVolume: 0.62,
    musicVolume: 0.16,
    shatterScaleHz: [
      523.25, // C5
      587.33, // D5
      659.25, // E5
      783.99, // G5
      880.0,  // A5
      987.77, // B5
      1046.5, // C6
      1174.66,// D6
      1318.51,// E6
      1567.98,// G6
      1760.0, // A6
      1975.53,// B6
      2093.0, // C7
    ] as readonly number[],
    recolorBaseHz: [440, 493.88, 523.25, 587.33, 659.25, 783.99] as readonly number[],
  },

  // Slightly longer tactile pulses so linear actuators on phones (e.g., Samsung Galaxy) register cleanly
  haptics: {
    paddleMs: 14,
    recolorMs: 20,
    crackedMs: 24,
    shatterSmallMs: 36,
    shatterMediumPattern: [30, 22, 48] as readonly number[],
    shatterLargePattern: [40, 24, 70] as readonly number[],
    testMs: 28,
  },

  rumble: {
    paddle: { durationMs: 45, weak: 0.25, strong: 0.08 },
    recolor: { durationMs: 65, weak: 0.42, strong: 0.16 },
    cracked: { durationMs: 85, weak: 0.55, strong: 0.28 },
    shatterSmall: { durationMs: 140, weak: 0.68, strong: 0.48 },
    shatterMedium: { durationMs: 210, weak: 0.85, strong: 0.72 },
    shatterLarge: { durationMs: 300, weak: 1.0, strong: 0.95 },
  },

  performance: {
    targetFps: 60,
    lowFpsThreshold: 48,
    shardPoolSize: 220,
    ringPoolSize: 20,
    flashPoolSize: 16,
  },

  colors: {
    bgDeep: 0x060913,
    playfieldBg: 0x0a0f20,
    playfieldBorder: 0x243662,
    paddleFill: 0xdce8ff,
    paddleCore: 0xffffff,
    hudBg: 0x0d1428,
    hudBorder: 0x263b69,
    crackedStroke: 0xecf4ff,
  },
} as const;

export function getSwatch(colorIndex: number): ColorSwatch {
  const len = TUNING.palette.length;
  const idx = ((colorIndex % len) + len) % len;
  return TUNING.palette[idx]!;
}

export function getPlayfieldProfile(orientation: 'landscape' | 'portrait'): PlayfieldProfile {
  return orientation === 'portrait' ? TUNING.playfieldPortrait : TUNING.playfield;
}
