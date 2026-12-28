import Phaser from 'phaser';
import type { SoundEngine } from '../audio/soundEngine.ts';
import { getSwatch, TUNING, type BrickSymbol } from '../config/tuning.ts';
import { coordKey, createBoard } from '../core/board.ts';
import { peekUpcomingColors } from '../core/colorQueue.ts';
import {
  clampPaddleX,
  computeBrickRect,
  createBallOnPaddle,
  createInitialPaddle,
  launchBall,
  remapPhysicsAcrossProfiles,
  stepPhysics,
  syncBallToPaddle,
} from '../core/physics.ts';
import {
  applyBallLost,
  applyBrickHit,
  applyPaddleHit,
  createGameSession,
  extractSessionCarryover,
  getCampaignLevelsUntilBonusBall,
  type SessionCarryover,
} from '../core/rules.ts';
import {
  rebuildBoardFromSnapshot,
  serializeBoardBricks,
  type SavedRunMode,
  type SavedRunSnapshot,
} from '../core/savedRun.ts';
import {
  createSlowMoState,
  refillSlowMoForSmash,
  stepSlowMo,
  type SlowMoState,
} from '../core/slowMo.ts';
import type {
  BallState,
  Brick,
  BrickCollider,
  ColorIndex,
  GameSessionState,
  HitResult,
  ImpactInfo,
  PaddleState,
  ShatterScore,
} from '../core/types.ts';
import type { GamepadManager, InputMode } from '../input/gamepadManager.ts';
import { generateEndlessWave, getEndlessWaveSpeed } from '../levels/endless.ts';
import {
  getLevelDefinition,
  TOTAL_CAMPAIGN_LEVELS,
  type LevelDefinition,
} from '../levels/levelRoster.ts';
import { CAMPAIGN_LEVELS } from '../levels/levels.ts';
import type { HapticsEngine } from '../platform/haptics.ts';
import type { UserSettings } from '../platform/settings.ts';
import {
  clearRunSnapshot,
  loadCampaignBestScore,
  loadEndlessBestScore,
  loadRunSnapshot,
  recordCampaignRun,
  recordEndlessScore,
  recordLevelScore,
  saveRunSnapshot,
} from '../platform/storage.ts';
import type { PauseReason, ResultsSummary } from '../ui/screenManager.ts';
import { AmbientBackground } from './ambientBg.ts';
import { computeViewportLayout, type ViewportLayout } from './layout.ts';
import { AdaptiveQualityMonitor } from './performanceMonitor.ts';
import { brickTextureKey, ensureGameTextures } from './textures.ts';
import { VfxPool } from './vfxPool.ts';

export interface PlaySceneServices {
  readonly sound: SoundEngine;
  readonly haptics: HapticsEngine;
  readonly gamepad: GamepadManager;
  readonly getSettings: () => UserSettings;
  readonly isMenuOpen: () => boolean;
  readonly onRequestPause: (reason: PauseReason) => void;
  readonly onRequestResume: () => void;
  readonly onLevelResults: (summary: ResultsSummary) => void;
  readonly onMenuNav: (dir: 'up' | 'down' | 'left' | 'right') => void;
  readonly onMenuConfirm: () => void;
  readonly onMenuBack: () => void;
}

interface ScorePopup {
  text: Phaser.GameObjects.Text;
  elapsed: number;
  duration: number;
  logicalX: number;
  logicalY: number;
}

interface BrickVisual {
  readonly id: number;
  readonly row: number;
  readonly col: number;
  displayColor: ColorIndex;
  pendingColor: ColorIndex | null;
  rippleDelaySec: number;
  squashElapsedSec: number;
  squashActive: boolean;
  flashAlpha: number;
  readonly glow: Phaser.GameObjects.Image;
  readonly body: Phaser.GameObjects.Image;
  readonly primedFrame: Phaser.GameObjects.Image;
  readonly shimmer: Phaser.GameObjects.Image;
  readonly cracked: Phaser.GameObjects.Image;
}

interface PendingShatter {
  readonly visual: BrickVisual;
  readonly brickColor: ColorIndex;
  readonly stepIndex: number;
  readonly totalCount: number;
  readonly impactX: number;
  readonly impactY: number;
  readonly delaySec: number;
  readonly isStrandedPenalty?: boolean;
  elapsedSec: number;
}

interface TrailSample {
  x: number;
  y: number;
  colorHex: number;
  glowHex: number;
}

interface MegaTallyStep {
  readonly triggerAtSec: number;
  readonly title: string;
  readonly detail: string;
  readonly colorCss: string;
  readonly isFinal: boolean;
  readonly isMatch: boolean;
  fired: boolean;
}

interface MegaTallyState {
  elapsedSec: number;
  endSec: number;
  popTimerSec: number;
  accentHex: number;
  steps: MegaTallyStep[];
}

type TutorialStage = 'recolor' | 'prime' | 'bonus' | 'done';

export class PlayScene extends Phaser.Scene {
  private readonly services: PlaySceneServices;
  private readonly qualityMonitor = new AdaptiveQualityMonitor();

  private currentLevel: LevelDefinition = CAMPAIGN_LEVELS[0]!;
  private isEndless = false;
  private endlessWave = 1;
  private campaignCarryover: SessionCarryover | null = null;

  private session!: GameSessionState;
  private paddle!: PaddleState;
  private ball!: BallState;
  private displayedBestScore = 0;

  private layout!: ViewportLayout;
  private inActiveMatch = false;
  private paused = false;
  private accumulatorSec = 0;
  private pulseTimeSec = 0;

  // Impact juice & slow-motion timers
  private hitStopRemainingSec = 0;
  private slowMoRemainingSec = 0;
  private slowMoTotalSec = 0;
  private slowMoTargetScale: number = TUNING.effects.slowMoScale;
  private playerSlowMo: SlowMoState = createSlowMoState();
  private slowMoRefillFlashSec = 0;
  private touchSlowMoHeld = false;
  private paddlePulseSec = 0;
  private pendingWaveOrWin = false;
  private levelClearDelaySec = 0;
  private serveLockRemainingSec = 0;
  private lastClearBonusBallAwarded = false;
  private megaTally: MegaTallyState | null = null;

  // Minimal Level 1 onboarding cue & bonus toast state
  private tutorialStage: TutorialStage = 'done';
  private tutorialBonusTimerSec = 0;
  private waveBannerTimerSec = 0;
  private waveBannerLabel = '';

  // Visual layers
  private ambientBg!: AmbientBackground;
  private vfx!: VfxPool;
  private playfieldGfx!: Phaser.GameObjects.Graphics;
  private primedBridgesGfx!: Phaser.GameObjects.Graphics;
  private trailGfx!: Phaser.GameObjects.Graphics;
  private actorsGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;
  private megaTallyBgGfx!: Phaser.GameObjects.Graphics;

  private ballGlowSprite!: Phaser.GameObjects.Image;
  private ballCoreSprite!: Phaser.GameObjects.Image;
  private paddleGlowSprite!: Phaser.GameObjects.Image;
  private trailNodes: Phaser.GameObjects.Image[] = [];
  private trailSamples: TrailSample[] = [];
  private trailSampleAccumSec = 0;

  private brickVisuals = new Map<number, BrickVisual>();
  private pendingShatters: PendingShatter[] = [];

  // HUD & callout text elements
  private titleText!: Phaser.GameObjects.Text;
  private levelTagText!: Phaser.GameObjects.Text;
  private scoreLabelText!: Phaser.GameObjects.Text;
  private scoreValueText!: Phaser.GameObjects.Text;
  private bestValueText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private livesLabelText!: Phaser.GameObjects.Text;
  private queueLabelText!: Phaser.GameObjects.Text;
  private slowMoLabelText!: Phaser.GameObjects.Text;
  private slowMoValueText!: Phaser.GameObjects.Text;
  private statusBannerText!: Phaser.GameObjects.Text;
  private statusSubText!: Phaser.GameObjects.Text;
  private coachHintText!: Phaser.GameObjects.Text;
  private megaTallyTitleText!: Phaser.GameObjects.Text;
  private megaTallyDetailText!: Phaser.GameObjects.Text;

  private popups: ScorePopup[] = [];

  // Pointer drag/tap tracking
  private activePointerId: number | null = null;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private pointerLastX = 0;
  private pointerStartTime = 0;
  private pointerMovedBeyondTap = false;

  private keys!: {
    left: Phaser.Input.Keyboard.Key;
    right: Phaser.Input.Keyboard.Key;
    a: Phaser.Input.Keyboard.Key;
    d: Phaser.Input.Keyboard.Key;
    shift: Phaser.Input.Keyboard.Key;
    space: Phaser.Input.Keyboard.Key;
    enter: Phaser.Input.Keyboard.Key;
    r: Phaser.Input.Keyboard.Key;
    p: Phaser.Input.Keyboard.Key;
    esc: Phaser.Input.Keyboard.Key;
  };

  private readonly handleVisibilityChange = () => {
    if (document.hidden) {
      this.services.sound.setMusicPaused(true);
      if (this.canAutoPause()) {
        this.paused = true;
        this.services.onRequestPause('focus');
      }
    } else {
      this.services.sound.setMusicPaused(this.paused || this.services.isMenuOpen());
    }
  };

  private readonly handleWindowBlur = () => {
    this.services.sound.setMusicPaused(true);
    if (this.canAutoPause()) {
      this.paused = true;
      this.services.onRequestPause('focus');
    }
  };

  private readonly handleWindowFocus = () => {
    if (!document.hidden) {
      this.services.sound.setMusicPaused(this.paused || this.services.isMenuOpen());
    }
  };

  constructor(services: PlaySceneServices) {
    super('PlayScene');
    this.services = services;
  }

  create(): void {
    ensureGameTextures(this);

    this.layout = computeViewportLayout(this.scale.width, this.scale.height);

    this.ambientBg = new AmbientBackground(this, -10);
    this.playfieldGfx = this.add.graphics().setDepth(0);
    this.primedBridgesGfx = this.add.graphics().setDepth(2.5);
    this.trailGfx = this.add.graphics().setDepth(6);
    this.actorsGfx = this.add.graphics().setDepth(8);

    this.paddleGlowSprite = this.add
      .image(0, 0, 'glow-pill')
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(7)
      .setAlpha(0.5);

    for (let i = 0; i < TUNING.effects.ballTrailLength; i++) {
      const node = this.add
        .image(0, 0, 'glow-soft')
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(7)
        .setVisible(false);
      this.trailNodes.push(node);
    }

    this.ballGlowSprite = this.add
      .image(0, 0, 'glow-soft')
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(9);

    this.ballCoreSprite = this.add
      .image(0, 0, 'ball-core')
      .setDepth(10);

    this.vfx = new VfxPool(this, 12);
    this.hudGfx = this.add.graphics().setDepth(16);
    this.megaTallyBgGfx = this.add.graphics().setDepth(23).setVisible(false);

    const fontFamily = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

    this.titleText = this.add
      .text(0, 0, TUNING.game.title.toUpperCase(), {
        fontFamily,
        fontSize: '15px',
        fontStyle: 'bold',
        color: '#edf4ff',
        letterSpacing: 1.8,
      })
      .setDepth(17);

    this.levelTagText = this.add
      .text(0, 0, 'LV 1', {
        fontFamily,
        fontSize: '11px',
        fontStyle: 'bold',
        color: '#88dfff',
      })
      .setDepth(17);

    this.scoreLabelText = this.add
      .text(0, 0, 'SCORE', {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#7d95c4',
      })
      .setDepth(17);

    this.scoreValueText = this.add
      .text(0, 0, '0', {
        fontFamily,
        fontSize: '22px',
        fontStyle: 'bold',
        color: '#ffffff',
      })
      .setDepth(17);

    this.bestValueText = this.add
      .text(0, 0, 'BEST 0', {
        fontFamily,
        fontSize: '11px',
        color: '#8ba4d6',
      })
      .setDepth(17);

    this.comboText = this.add
      .text(0, 0, '', {
        fontFamily,
        fontSize: '12px',
        fontStyle: 'bold',
        color: '#ffe885',
        stroke: '#060913',
        strokeThickness: 3,
      })
      .setDepth(17)
      .setVisible(false);

    this.livesLabelText = this.add
      .text(0, 0, 'BALLS', {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#7d95c4',
      })
      .setDepth(17);

    this.queueLabelText = this.add
      .text(0, 0, 'NEXT', {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#7d95c4',
      })
      .setDepth(17);

    this.slowMoLabelText = this.add
      .text(0, 0, 'SLOW-MO', {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#7d95c4',
      })
      .setDepth(17);

    this.slowMoValueText = this.add
      .text(0, 0, '5.0s', {
        fontFamily,
        fontSize: '10px',
        fontStyle: 'bold',
        color: '#9bf7ff',
      })
      .setOrigin(1, 0)
      .setDepth(17);

    this.statusBannerText = this.add
      .text(0, 0, '', {
        fontFamily,
        fontSize: '22px',
        fontStyle: 'bold',
        color: '#ffffff',
        align: 'center',
        stroke: '#060913',
        strokeThickness: 5,
      })
      .setOrigin(0.5)
      .setDepth(22);

    this.statusSubText = this.add
      .text(0, 0, '', {
        fontFamily,
        fontSize: '13px',
        color: '#c2d3f4',
        align: 'center',
        stroke: '#060913',
        strokeThickness: 3,
      })
      .setOrigin(0.5)
      .setDepth(22);

    this.coachHintText = this.add
      .text(0, 0, '', {
        fontFamily,
        fontSize: '13px',
        fontStyle: 'bold',
        color: '#9bf7ff',
        align: 'center',
        stroke: '#060913',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(21)
      .setVisible(false);

    this.megaTallyTitleText = this.add
      .text(0, 0, '', {
        fontFamily,
        fontSize: '22px',
        fontStyle: 'bold',
        color: '#ffe89c',
        align: 'center',
        stroke: '#060913',
        strokeThickness: 5,
      })
      .setOrigin(0.5)
      .setDepth(24)
      .setVisible(false);

    this.megaTallyDetailText = this.add
      .text(0, 0, '', {
        fontFamily,
        fontSize: '14px',
        fontStyle: 'bold',
        color: '#ffffff',
        align: 'center',
        stroke: '#060913',
        strokeThickness: 3,
      })
      .setOrigin(0.5)
      .setDepth(24)
      .setVisible(false);

    this.setupInputs();

    this.loadLevelState(CAMPAIGN_LEVELS[0]!, false, false, 1, null);
    this.positionHudText();
    this.setGameplayVisible(false);

    this.scale.on('resize', this.handleResize, this);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('focus', this.handleWindowFocus);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.scale.off('resize', this.handleResize, this);
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      window.removeEventListener('blur', this.handleWindowBlur);
      window.removeEventListener('focus', this.handleWindowFocus);
      this.ambientBg.destroy();
      this.vfx.destroy();
    });
  }

  get isEndlessMode(): boolean {
    return this.isEndless;
  }

  /**
   * Starts a campaign level. When `continueRun` is true (advancing to Next Level
   * after a win), remaining balls, slow-mo meter, and cumulative campaign score persist!
   */
  startLevel(levelId: number, continueRun: boolean = false): void {
    const def = getLevelDefinition(levelId) ?? CAMPAIGN_LEVELS[0]!;
    const carryover = continueRun ? this.campaignCarryover : null;
    if (!continueRun) {
      this.campaignCarryover = null;
      clearRunSnapshot('campaign');
    }
    this.loadLevelState(def, true, false, 1, carryover);
    this.setGameplayVisible(true);
    this.positionHudText();
    this.services.sound.setMusicPaused(false);
  }

  startEndless(): void {
    this.campaignCarryover = null;
    clearRunSnapshot('endless');
    const wave1 = generateEndlessWave(1);
    this.loadLevelState(wave1, true, true, 1, null);
    this.setGameplayVisible(true);
    this.positionHudText();
    this.services.sound.setMusicPaused(false);
  }

  /**
   * Resumes a previously saved (autosaved or manually saved) Campaign or Endless run.
   * Returns a human-readable context label if restored, or null if no valid save exists.
   */
  continueSavedRun(mode: SavedRunMode): string | null {
    const snap = loadRunSnapshot(mode);
    if (!snap) return null;

    this.campaignCarryover = null;
    this.clearBoardVisuals();

    const isEndless = mode === 'endless';
    const baseDef = isEndless
      ? generateEndlessWave(snap.endlessWave)
      : (getLevelDefinition(snap.levelId) ?? CAMPAIGN_LEVELS[0]!);

    this.currentLevel = {
      ...baseDef,
      name: snap.levelName || baseDef.name,
      colorCount: snap.colorCount,
    };
    this.isEndless = isEndless;
    this.endlessWave = isEndless ? snap.endlessWave : 1;
    this.displayedBestScore = isEndless
      ? Math.max(loadEndlessBestScore(), snap.score)
      : Math.max(loadCampaignBestScore(), snap.runScore);

    const restoredBoard =
      rebuildBoardFromSnapshot(snap) ?? createBoard(baseDef.grid, baseDef.colorCount);

    this.session = createGameSession(
      restoredBoard,
      Math.random,
      baseDef.initialBallColors,
      {
        mode: isEndless ? 'endless' : 'campaign',
        lives: snap.lives,
        runScore: snap.runScore,
        levelScore: snap.score,
        levelsClearedInRun: snap.levelsClearedInRun,
        nextEndlessBonusBallScore: snap.nextEndlessBonusBallScore,
      },
      isEndless ? 'endless' : 'campaign',
    );
    if (snap.colorQueue) {
      this.session.colorQueue = {
        currentColor: snap.colorQueue.currentColor,
        upcoming: [...snap.colorQueue.upcoming],
        colorCount: restoredBoard.colorCount,
      };
    }
    this.session.elapsedSec = snap.elapsedSec;

    this.paddle = createInitialPaddle(this.layout.profile);
    this.ball = createBallOnPaddle(this.paddle, this.layout.profile);
    this.ball.speed = snap.ballSpeed;

    this.inActiveMatch = true;
    this.paused = false;
    this.accumulatorSec = 0;
    this.hitStopRemainingSec = 0;
    this.slowMoRemainingSec = 0;
    this.slowMoTotalSec = 0;
    this.slowMoTargetScale = TUNING.effects.slowMoScale;
    this.playerSlowMo = createSlowMoState(
      TUNING.slowMo.maxSeconds,
      snap.slowMoRemainingSec,
    );
    this.slowMoRefillFlashSec = 0;
    this.touchSlowMoHeld = false;
    this.paddlePulseSec = 0;
    this.pendingWaveOrWin = false;
    this.levelClearDelaySec = 0;
    this.serveLockRemainingSec = 0.18;
    this.lastClearBonusBallAwarded = false;
    this.activePointerId = null;

    this.tutorialStage = 'done';
    this.tutorialBonusTimerSec = 0;
    this.waveBannerLabel = isEndless
      ? `RESUMED · WAVE ${this.endlessWave}`
      : `RESUMED · LEVEL ${this.currentLevel.id}`;
    this.waveBannerTimerSec = 2.0;

    for (const brick of this.session.board.bricks.values()) {
      this.brickVisuals.set(brick.id, this.createBrickVisual(brick));
    }

    this.setGameplayVisible(true);
    this.positionHudText();
    this.updateHudTexts();
    this.updateStatusBanner();
    this.updateCoachHint();
    this.services.sound.setMusicPaused(false);

    return isEndless ? 'Endless Mode' : `Level ${this.currentLevel.id}`;
  }

  restartCurrentLevel(): void {
    if (this.isEndless) {
      this.startEndless();
      return;
    }
    // Campaign restart resets cleanly to Level 1
    this.startLevel(1, false);
  }

  resumeMatch(): void {
    this.paused = false;
    this.activePointerId = null;
    this.services.sound.setMusicPaused(false);
    this.updateStatusBanner();
  }

  pauseMatch(reason: PauseReason): void {
    if (!this.inActiveMatch || this.paused) return;
    this.paused = true;
    this.activePointerId = null;
    this.touchSlowMoHeld = false;
    this.playerSlowMo = { ...this.playerSlowMo, active: false };
    this.services.sound.setMusicPaused(true);
    this.updateStatusBanner();
    this.services.onRequestPause(reason);
  }

  saveAndLeaveToMenu(): void {
    this.autosaveCurrentState(false);
    this.leaveMatchToMenu();
  }

  leaveMatchToMenu(): void {
    this.inActiveMatch = false;
    this.paused = true;
    this.activePointerId = null;
    this.touchSlowMoHeld = false;
    this.playerSlowMo = { ...this.playerSlowMo, active: false };
    this.pendingWaveOrWin = false;
    this.clearMegaTally();
    this.setGameplayVisible(false);
    this.services.sound.setMusicPaused(true);
  }

  private autosaveCurrentState(showToast: boolean = false): void {
    if (
      !this.inActiveMatch ||
      !this.session ||
      this.session.lives <= 0 ||
      this.session.board.bricks.size === 0
    ) {
      return;
    }

    const snapshot: SavedRunSnapshot = {
      version: 1,
      mode: this.isEndless ? 'endless' : 'campaign',
      savedAt: Date.now(),
      levelId: this.isEndless ? 0 : this.currentLevel.id,
      levelName: this.currentLevel.name,
      endlessWave: this.isEndless ? this.endlessWave : 1,
      colorCount: this.session.board.colorCount,
      rows: this.session.board.rows,
      cols: this.session.board.cols,
      bricks: serializeBoardBricks(this.session.board),
      colorQueue: {
        currentColor: this.session.colorQueue.currentColor,
        upcoming: [...this.session.colorQueue.upcoming],
        colorCount: this.session.board.colorCount,
      },
      lives: this.session.lives,
      score: this.session.score,
      runScore: this.session.runScore,
      levelsClearedInRun: this.session.levelsClearedInRun,
      nextEndlessBonusBallScore: this.session.nextEndlessBonusBallScore,
      slowMoRemainingSec: this.playerSlowMo.remainingSec,
      ballSpeed: this.ball.speed,
      elapsedSec: this.session.elapsedSec,
    };

    saveRunSnapshot(snapshot);
    if (showToast && this.waveBannerTimerSec <= 0) {
      this.waveBannerLabel = 'PROGRESS AUTOSAVED';
      this.waveBannerTimerSec = 1.6;
      this.updateCoachHint();
    }
  }

  private autosaveNextCampaignLevel(nextLevelId: number): void {
    const nextDef = getLevelDefinition(nextLevelId);
    if (!nextDef || this.session.lives <= 0) return;

    const snapshot: SavedRunSnapshot = {
      version: 1,
      mode: 'campaign',
      savedAt: Date.now(),
      levelId: nextDef.id,
      levelName: nextDef.name,
      endlessWave: 1,
      colorCount: nextDef.colorCount,
      rows: nextDef.grid.length,
      cols: nextDef.grid[0]?.length ?? TUNING.playfield.brickCols,
      bricks: null,
      colorQueue: null,
      lives: this.session.lives,
      score: 0,
      runScore: this.session.runScore,
      levelsClearedInRun: this.session.levelsClearedInRun,
      nextEndlessBonusBallScore: this.session.nextEndlessBonusBallScore,
      slowMoRemainingSec: this.playerSlowMo.remainingSec,
      ballSpeed: TUNING.physics.initialBallSpeed,
      elapsedSec: 0,
    };
    saveRunSnapshot(snapshot);
  }

  setTouchSlowMoHeld(held: boolean): void {
    this.touchSlowMoHeld = held;
  }

  handleInputModeChanged(_mode: InputMode): void {
    this.updateStatusBanner();
  }

  handleControllerDisconnected(): void {
    if (this.canAutoPause()) {
      this.pauseMatch('controller');
    }
  }

  applySettings(settings: UserSettings): void {
    for (const vis of this.brickVisuals.values()) {
      vis.body.setTexture(brickTextureKey(vis.displayColor, settings.colorblindMode));
    }
    for (const pending of this.pendingShatters) {
      pending.visual.body.setTexture(
        brickTextureKey(pending.visual.displayColor, settings.colorblindMode),
      );
    }
    if (settings.reducedMotion) {
      this.hitStopRemainingSec = 0;
      this.slowMoRemainingSec = 0;
    }
  }

  private canAutoPause(): boolean {
    return (
      this.inActiveMatch &&
      !this.paused &&
      !this.services.isMenuOpen() &&
      this.session?.status === 'playing'
    );
  }

  private setGameplayVisible(visible: boolean): void {
    this.playfieldGfx.setVisible(visible);
    this.primedBridgesGfx.setVisible(visible);
    this.trailGfx.setVisible(visible);
    this.actorsGfx.setVisible(visible);
    this.hudGfx.setVisible(visible);
    this.ballGlowSprite.setVisible(visible);
    this.ballCoreSprite.setVisible(visible);
    this.paddleGlowSprite.setVisible(visible);

    for (const vis of this.brickVisuals.values()) {
      vis.glow.setVisible(visible);
      vis.body.setVisible(visible);
      vis.primedFrame.setVisible(visible);
      vis.shimmer.setVisible(visible);
      vis.cracked.setVisible(visible);
    }

    if (!visible) {
      for (const node of this.trailNodes) node.setVisible(false);
      this.titleText.setVisible(false);
      this.levelTagText.setVisible(false);
      this.scoreLabelText.setVisible(false);
      this.scoreValueText.setVisible(false);
      this.bestValueText.setVisible(false);
      this.comboText.setVisible(false);
      this.livesLabelText.setVisible(false);
      this.queueLabelText.setVisible(false);
      this.slowMoLabelText.setVisible(false);
      this.slowMoValueText.setVisible(false);
      this.statusBannerText.setVisible(false);
      this.statusSubText.setVisible(false);
      this.coachHintText.setVisible(false);
      this.clearMegaTally();
    } else {
      this.scoreLabelText.setVisible(true);
      this.scoreValueText.setVisible(true);
      this.bestValueText.setVisible(true);
      this.livesLabelText.setVisible(true);
      this.queueLabelText.setVisible(true);
      this.positionHudText();
      this.updateStatusBanner();
    }
  }

  private setupInputs(): void {
    const kb = this.input.keyboard;
    if (kb) {
      this.keys = {
        left: kb.addKey(Phaser.Input.Keyboard.KeyCodes.LEFT),
        right: kb.addKey(Phaser.Input.Keyboard.KeyCodes.RIGHT),
        a: kb.addKey(Phaser.Input.Keyboard.KeyCodes.A),
        d: kb.addKey(Phaser.Input.Keyboard.KeyCodes.D),
        shift: kb.addKey(Phaser.Input.Keyboard.KeyCodes.SHIFT),
        space: kb.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE),
        enter: kb.addKey(Phaser.Input.Keyboard.KeyCodes.ENTER),
        r: kb.addKey(Phaser.Input.Keyboard.KeyCodes.R),
        p: kb.addKey(Phaser.Input.Keyboard.KeyCodes.P),
        esc: kb.addKey(Phaser.Input.Keyboard.KeyCodes.ESC),
      };
    }

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      this.services.sound.unlock();
      if (pointer.wasTouch) {
        this.services.gamepad.notifyTouchUsed();
      }
      if (!this.inActiveMatch || this.paused || this.services.isMenuOpen()) return;
      if (this.activePointerId !== null) return;
      this.activePointerId = pointer.id;
      this.pointerStartX = pointer.x;
      this.pointerStartY = pointer.y;
      this.pointerLastX = pointer.x;
      this.pointerStartTime = this.time.now;
      this.pointerMovedBeyondTap = false;
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (this.activePointerId !== pointer.id) return;
      if (!this.inActiveMatch || this.paused || this.services.isMenuOpen()) return;

      const totalMove = Math.hypot(
        pointer.x - this.pointerStartX,
        pointer.y - this.pointerStartY,
      );
      if (totalMove > TUNING.physics.tapMaxMovePx) {
        this.pointerMovedBeyondTap = true;
      }

      if (this.session.status === 'serving' || this.session.status === 'playing') {
        const deltaScreenX = pointer.x - this.pointerLastX;
        const deltaLogicalX =
          (deltaScreenX / this.layout.scale) * TUNING.physics.touchDragSensitivity;
        this.paddle.x = clampPaddleX(
          this.paddle.x + deltaLogicalX,
          this.paddle.width,
          this.layout.profile,
        );
        if (this.ball.attachedToPaddle) {
          syncBallToPaddle(this.ball, this.paddle, this.layout.profile);
        }
      }

      this.pointerLastX = pointer.x;
    });

    const releasePointer = (pointer: Phaser.Input.Pointer) => {
      if (this.activePointerId !== pointer.id) return;
      const elapsedMs = this.time.now - this.pointerStartTime;
      const isTap =
        !this.pointerMovedBeyondTap && elapsedMs <= TUNING.physics.tapMaxDurationMs;

      this.activePointerId = null;

      if (isTap && this.inActiveMatch && !this.paused && !this.services.isMenuOpen()) {
        this.tryLaunchBall();
      }
    };

    this.input.on('pointerup', releasePointer);
    this.input.on('pointerupoutside', releasePointer);
  }

  private tryLaunchBall(): void {
    this.services.sound.unlock();
    if (this.serveLockRemainingSec > 0) return;
    if (this.session.status === 'serving' && this.ball.attachedToPaddle) {
      const { launchAngleMinDeg, launchAngleMaxDeg } = TUNING.physics;
      const angle =
        launchAngleMinDeg + Math.random() * (launchAngleMaxDeg - launchAngleMinDeg);
      const safeAngle = Math.abs(angle) < 6 ? (angle >= 0 ? 10 : -10) : angle;
      launchBall(this.ball, safeAngle);
      this.session.status = 'playing';
      this.services.sound.playPaddleBounce(0);
      this.services.haptics.paddleTap();
      this.paddlePulseSec = 0.22;
      this.updateStatusBanner();
    }
  }

  private destroyBrickVisual(vis: BrickVisual): void {
    vis.glow.destroy();
    vis.body.destroy();
    vis.primedFrame.destroy();
    vis.shimmer.destroy();
    vis.cracked.destroy();
  }

  private createBrickVisual(brick: Brick): BrickVisual {
    const colorblind = this.services.getSettings().colorblindMode;
    const swatch = getSwatch(brick.color);

    const glow = this.add
      .image(0, 0, 'glow-pill')
      .setTint(swatch.hex)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(2)
      .setAlpha(0.14);

    const body = this.add
      .image(0, 0, brickTextureKey(brick.color, colorblind))
      .setDepth(3);

    const primedFrame = this.add
      .image(0, 0, 'brick-primed-frame')
      .setTint(swatch.glowHex)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(4)
      .setVisible(brick.primed && !brick.cracked);

    const shimmer = this.add
      .image(0, 0, 'brick-shimmer')
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(4.5)
      .setAlpha(0);

    const cracked = this.add
      .image(0, 0, 'brick-cracked-overlay')
      .setDepth(5)
      .setVisible(brick.cracked);

    return {
      id: brick.id,
      row: brick.row,
      col: brick.col,
      displayColor: brick.color,
      pendingColor: null,
      rippleDelaySec: 0,
      squashElapsedSec: 0,
      squashActive: false,
      flashAlpha: 0,
      glow,
      body,
      primedFrame,
      shimmer,
      cracked,
    };
  }

  private clearMegaTally(): void {
    this.megaTally = null;
    this.megaTallyBgGfx?.setVisible(false).clear();
    this.megaTallyTitleText?.setVisible(false);
    this.megaTallyDetailText?.setVisible(false);
  }

  private clearBoardVisuals(): void {
    for (const vis of this.brickVisuals.values()) {
      this.destroyBrickVisual(vis);
    }
    this.brickVisuals.clear();

    for (const pending of this.pendingShatters) {
      this.destroyBrickVisual(pending.visual);
    }
    this.pendingShatters = [];

    this.vfx.clear();
    this.clearMegaTally();

    for (const p of this.popups) {
      p.text.destroy();
    }
    this.popups = [];

    this.trailSamples = [];
    for (const node of this.trailNodes) {
      node.setVisible(false);
    }
  }

  private loadLevelState(
    level: LevelDefinition,
    active: boolean,
    endless: boolean,
    waveNumber: number,
    carryover: SessionCarryover | null,
  ): void {
    this.clearBoardVisuals();

    this.currentLevel = level;
    this.isEndless = endless;
    this.endlessWave = waveNumber;
    this.displayedBestScore = endless
      ? loadEndlessBestScore()
      : Math.max(loadCampaignBestScore(), carryover?.runScore ?? 0);

    const board = createBoard(level.grid, level.colorCount);
    this.session = createGameSession(
      board,
      Math.random,
      level.initialBallColors,
      carryover ?? undefined,
      endless ? 'endless' : 'campaign',
    );
    this.paddle = createInitialPaddle(this.layout.profile);
    this.ball = createBallOnPaddle(this.paddle, this.layout.profile);
    if (endless) {
      this.ball.speed = getEndlessWaveSpeed(waveNumber);
    }

    this.inActiveMatch = active;
    this.paused = !active;
    this.accumulatorSec = 0;
    this.hitStopRemainingSec = 0;
    this.slowMoRemainingSec = 0;
    this.slowMoTotalSec = 0;
    this.slowMoTargetScale = TUNING.effects.slowMoScale;
    if (!carryover) {
      this.playerSlowMo = createSlowMoState();
    } else {
      this.playerSlowMo.active = false;
    }
    this.slowMoRefillFlashSec = 0;
    this.touchSlowMoHeld = false;
    this.paddlePulseSec = 0;
    this.pendingWaveOrWin = false;
    this.levelClearDelaySec = 0;
    this.serveLockRemainingSec = active ? 0.18 : 0;
    this.lastClearBonusBallAwarded = false;
    this.activePointerId = null;

    this.tutorialStage = !endless && level.isTutorial ? 'recolor' : 'done';
    this.tutorialBonusTimerSec = 0;
    this.waveBannerTimerSec = endless && waveNumber > 1 ? 2.2 : 0;
    this.waveBannerLabel = endless && waveNumber > 1 ? `WAVE ${waveNumber}` : '';

    for (const brick of this.session.board.bricks.values()) {
      this.brickVisuals.set(brick.id, this.createBrickVisual(brick));
    }

    this.updateHudTexts();
    this.updateStatusBanner();
    this.updateCoachHint();
  }

  private advanceEndlessWave(): void {
    // Persist remaining balls, cumulative score, and next 1,000,000-pt free ball threshold
    const earnedFreeBall = this.lastClearBonusBallAwarded;
    const carryover = extractSessionCarryover(this.session, true);
    const nextWave = this.endlessWave + 1;
    const nextDef = generateEndlessWave(nextWave);

    this.loadLevelState(nextDef, true, true, nextWave, carryover);
    this.displayedBestScore = Math.max(this.displayedBestScore, this.session.score);
    this.waveBannerLabel = earnedFreeBall
      ? `WAVE ${nextWave} · +1 FREE BALL!`
      : `WAVE ${nextWave}`;
    this.waveBannerTimerSec = 2.6;

    // Autosave the new wave state immediately after clearing the previous wave
    this.autosaveCurrentState(false);

    this.services.sound.playLevelWin();
    this.setGameplayVisible(true);
    this.updateHudTexts();
    this.updateStatusBanner();
    this.updateCoachHint();
  }

  private startMegaTally(score: ShatterScore, swatchHex: number, glowCss: string): void {
    const stepSec = TUNING.effects.megaTallyStepMs / 1000;
    const rawBase = score.count * TUNING.scoring.baseBrickPoints;
    const preCombo = score.basePoints + score.bonusPoints;
    const steps: MegaTallyStep[] = [
      {
        triggerAtSec: 0.04,
        title: `${score.count} BRICK MEGA SHATTER!`,
        detail: `BASE  ${score.count} × ${TUNING.scoring.baseBrickPoints.toLocaleString()} = ${rawBase.toLocaleString()}`,
        colorCss: glowCss,
        isFinal: false,
        isMatch: false,
        fired: false,
      },
      {
        triggerAtSec: 0.04 + stepSec,
        title: `GROUP BONUS ×${score.multiplier.toFixed(1)}`,
        detail: `${rawBase.toLocaleString()} × ${score.multiplier.toFixed(1)} = ${score.basePoints.toLocaleString()}`,
        colorCss: '#9bf7ff',
        isFinal: false,
        isMatch: false,
        fired: false,
      },
    ];

    let nextT = 0.04 + stepSec * 2;
    if (score.colorMatch) {
      steps.push({
        triggerAtSec: nextT,
        title: 'COLOR MATCH ×1.5!',
        detail: `${score.basePoints.toLocaleString()} + ${score.bonusPoints.toLocaleString()} = ${preCombo.toLocaleString()}`,
        colorCss: '#ffe89c',
        isFinal: false,
        isMatch: true,
        fired: false,
      });
      nextT += stepSec;
    }

    if (score.hitMultiplier > 1) {
      steps.push({
        triggerAtSec: nextT,
        title: `HIT COMBO ×${score.hitMultiplier}!`,
        detail: `${preCombo.toLocaleString()} × ${score.hitMultiplier} = ${score.points.toLocaleString()}`,
        colorCss: '#7affba',
        isFinal: false,
        isMatch: false,
        fired: false,
      });
      nextT += stepSec;
    }

    steps.push({
      triggerAtSec: nextT,
      title: `+${score.points.toLocaleString()}!`,
      detail: score.colorMatch
        ? score.hitMultiplier > 1
          ? `MEGA MATCH ×${score.hitMultiplier} COMBO`
          : 'MEGA COLOR MATCH SHATTER'
        : score.hitMultiplier > 1
          ? `MEGA ×${score.hitMultiplier} COMBO TOTAL`
          : 'MEGA SHATTER TOTAL',
      colorCss: '#ffe89c',
      isFinal: true,
      isMatch: score.colorMatch,
      fired: false,
    });

    this.megaTally = {
      elapsedSec: 0,
      endSec: nextT + 0.72,
      popTimerSec: 0,
      accentHex: score.colorMatch ? 0xffe494 : swatchHex,
      steps,
    };
  }

  private updateMegaTally(dt: number, settings: UserSettings): void {
    if (!this.megaTally) return;
    const tally = this.megaTally;
    tally.elapsedSec += dt;
    if (tally.popTimerSec > 0) {
      tally.popTimerSec = Math.max(0, tally.popTimerSec - dt);
    }

    const pf = this.layout.playfield;
    const cx = pf.x + pf.width / 2;
    const cy = pf.y + pf.height * 0.6;

    for (let i = 0; i < tally.steps.length; i++) {
      const step = tally.steps[i]!;
      if (!step.fired && tally.elapsedSec >= step.triggerAtSec) {
        step.fired = true;
        tally.popTimerSec = 0.2;

        this.megaTallyTitleText
          .setText(step.title)
          .setColor(step.colorCss)
          .setVisible(true);
        this.megaTallyDetailText.setText(step.detail).setVisible(true);

        if (step.isFinal) {
          this.services.sound.playTallyFinalSlam();
          this.services.haptics.shatterPulse(10);
          if (!settings.reducedMotion) {
            this.vfx.spawnShockwave(
              this.layout.profile.width / 2,
              this.layout.profile.height * 0.56,
              0xffe494,
              24,
              240,
              0.52,
              0.7,
            );
            this.vfx.spawnLightFlash(
              this.layout.profile.width / 2,
              this.layout.profile.height * 0.56,
              0xffe494,
              130,
              0.28,
              0.55,
            );
            if (settings.screenShake) {
              this.cameras.main.shake(200, 0.01);
            }
          }
        } else {
          this.services.sound.playTallyStep(i);
          if (step.isMatch) {
            this.services.sound.playColorMatchSparkle(0);
          }
          if (!settings.reducedMotion) {
            this.vfx.spawnShockwave(
              this.layout.profile.width / 2,
              this.layout.profile.height * 0.56,
              tally.accentHex,
              14,
              130 + i * 32,
              0.32,
              0.48,
            );
          }
        }
      }
    }

    const fadeOut =
      tally.elapsedSec > tally.endSec - 0.25
        ? Math.max(0, (tally.endSec - tally.elapsedSec) / 0.25)
        : 1;
    const popScale =
      settings.reducedMotion ? 1 : 1 + (tally.popTimerSec / 0.2) * 0.18;

    const titlePx = Math.max(17, Math.min(26, Math.round(24 * this.layout.scale)));
    const detailPx = Math.max(12, Math.min(16, Math.round(14 * this.layout.scale)));

    this.megaTallyTitleText
      .setPosition(cx, cy - detailPx * 0.85)
      .setFontSize(titlePx)
      .setScale(popScale)
      .setAlpha(fadeOut);
    this.megaTallyDetailText
      .setPosition(cx, cy + titlePx * 0.72)
      .setFontSize(detailPx)
      .setAlpha(fadeOut);

    const pillW = Math.min(pf.width - 28, Math.max(240, pf.width * 0.68));
    const pillH = titlePx + detailPx + 30;
    this.megaTallyBgGfx
      .setVisible(true)
      .clear()
      .fillStyle(0x070d1f, 0.84 * fadeOut)
      .fillRoundedRect(cx - pillW / 2, cy - pillH / 2, pillW, pillH, 14)
      .lineStyle(2, tally.accentHex, 0.9 * fadeOut)
      .strokeRoundedRect(cx - pillW / 2, cy - pillH / 2, pillW, pillH, 14);

    if (tally.elapsedSec >= tally.endSec) {
      this.clearMegaTally();
    }
  }

  private handleResize(gameSize: Phaser.Structs.Size): void {
    const prevLayout = this.layout;
    const nextLayout = computeViewportLayout(gameSize.width, gameSize.height);
    this.layout = nextLayout;

    if (prevLayout.orientation !== nextLayout.orientation) {
      remapPhysicsAcrossProfiles(
        this.paddle,
        this.ball,
        prevLayout.profile,
        nextLayout.profile,
      );
      this.trailSamples.length = 0;
      this.vfx.clear();

      if (this.canAutoPause()) {
        this.pauseMatch('rotate');
      }
    }

    this.positionHudText();
    this.updateStatusBanner();
    this.updateCoachHint();
  }

  update(_time: number, deltaMs: number): void {
    const realDt = Math.min(TUNING.physics.maxFrameDeltaSec, deltaMs / 1000);
    const settings = this.services.getSettings();

    if (this.inActiveMatch && !this.paused && !this.services.isMenuOpen()) {
      this.qualityMonitor.sampleFrame(deltaMs);
    }
    const qualityBudget = this.qualityMonitor.getBudget();

    this.ambientBg.update(
      realDt,
      this.layout.width,
      this.layout.height,
      settings.reducedMotion,
      qualityBudget,
    );

    const padState = this.services.gamepad.poll(deltaMs);

    if (this.services.isMenuOpen()) {
      if (padState.navDirection) {
        this.services.onMenuNav(padState.navDirection);
      }
      if (padState.confirmPressed) {
        this.services.sound.unlock();
        this.services.onMenuConfirm();
      } else if (padState.backPressed) {
        this.services.onMenuBack();
      } else if (padState.pausePressed && this.inActiveMatch && this.paused) {
        this.services.onRequestResume();
      }

      if (this.inActiveMatch) {
        this.renderFrame(settings, qualityBudget);
      }
      return;
    }

    if (!this.inActiveMatch) return;

    this.handleGameplayInputs(realDt, padState);

    if (!this.paused) {
      this.pulseTimeSec += realDt;
      if (this.paddlePulseSec > 0) {
        this.paddlePulseSec = Math.max(0, this.paddlePulseSec - realDt);
      }
      if (this.slowMoRefillFlashSec > 0) {
        this.slowMoRefillFlashSec = Math.max(0, this.slowMoRefillFlashSec - realDt);
      }
      if (this.serveLockRemainingSec > 0) {
        this.serveLockRemainingSec = Math.max(0, this.serveLockRemainingSec - realDt);
      }
      if (this.levelClearDelaySec > 0) {
        this.levelClearDelaySec = Math.max(0, this.levelClearDelaySec - realDt);
      }
      if (this.tutorialBonusTimerSec > 0) {
        this.tutorialBonusTimerSec = Math.max(0, this.tutorialBonusTimerSec - realDt);
        if (this.tutorialBonusTimerSec === 0 && this.tutorialStage === 'bonus') {
          this.tutorialStage = 'done';
          this.updateCoachHint();
        }
      }
      if (this.waveBannerTimerSec > 0) {
        this.waveBannerTimerSec = Math.max(0, this.waveBannerTimerSec - realDt);
        if (this.waveBannerTimerSec === 0) {
          this.updateCoachHint();
        }
      }

      const playerSlowRequested =
        padState.slowMoHeld ||
        Boolean(this.keys?.shift.isDown) ||
        this.touchSlowMoHeld;
      const canUsePlayerSlow =
        this.session.status === 'playing' && this.hitStopRemainingSec <= 0;
      const playerSlow = stepSlowMo(
        this.playerSlowMo,
        realDt,
        playerSlowRequested,
        canUsePlayerSlow,
      );
      if (playerSlow.justActivated) {
        this.services.sound.playSlowMoEngage();
      } else if (playerSlow.justDeactivated) {
        this.services.sound.playSlowMoRelease();
      }

      let autoTimeScale = 1;
      if (this.hitStopRemainingSec > 0) {
        this.hitStopRemainingSec = Math.max(0, this.hitStopRemainingSec - realDt);
        autoTimeScale = 0;
      } else if (this.slowMoRemainingSec > 0) {
        this.slowMoRemainingSec = Math.max(0, this.slowMoRemainingSec - realDt);
        const progress =
          1 - this.slowMoRemainingSec / Math.max(0.01, this.slowMoTotalSec);
        // Hold dramatic slow-motion cleanly during first 65%, then smoothly ease back to 1.0
        const ramp = progress < 0.65 ? 0 : (progress - 0.65) / 0.35;
        const ease = ramp * ramp;
        autoTimeScale =
          this.slowMoTargetScale + (1 - this.slowMoTargetScale) * ease;
      }

      const simTimeScale =
        autoTimeScale === 0 ? 0 : Math.min(autoTimeScale, playerSlow.simTimeScale);
      const simDt = realDt * simTimeScale;

      if (this.session.status === 'playing' && simDt > 0) {
        this.accumulatorSec += simDt;
        const fixedStep = TUNING.physics.fixedStepSec;

        while (this.accumulatorSec >= fixedStep) {
          this.stepSimulation(fixedStep);
          this.accumulatorSec -= fixedStep;
          if (this.session.status !== 'playing' || this.hitStopRemainingSec > 0) {
            this.accumulatorSec = 0;
            break;
          }
        }

        this.trailSampleAccumSec += simDt;
        if (this.trailSampleAccumSec >= TUNING.effects.ballTrailSampleIntervalSec) {
          this.trailSampleAccumSec = 0;
          const bSwatch = getSwatch(this.session.colorQueue.currentColor);
          this.trailSamples.unshift({
            x: this.ball.x,
            y: this.ball.y,
            colorHex: bSwatch.hex,
            glowHex: bSwatch.glowHex,
          });
          if (this.trailSamples.length > qualityBudget.maxTrailNodes) {
            this.trailSamples.length = qualityBudget.maxTrailNodes;
          }
        }
      } else if (this.ball.attachedToPaddle) {
        syncBallToPaddle(this.ball, this.paddle, this.layout.profile);
        this.trailSamples.length = 0;
      }

      this.updateBrickVisualTimers(realDt, settings);
      this.updatePendingShatters(realDt, settings, qualityBudget.shardScale);
      this.updateMegaTally(realDt, settings);
      this.vfx.update(simDt > 0 ? simDt : realDt * 0.2, this.layout);
      this.updatePopups(realDt);
    }

    this.renderFrame(settings, qualityBudget);
  }

  private handleGameplayInputs(
    dt: number,
    padState: ReturnType<GamepadManager['poll']>,
  ): void {
    if (padState.pausePressed) {
      this.pauseMatch('manual');
      return;
    }

    if (this.keys) {
      if (
        Phaser.Input.Keyboard.JustDown(this.keys.esc) ||
        Phaser.Input.Keyboard.JustDown(this.keys.p)
      ) {
        this.services.gamepad.notifyKeyboardUsed();
        this.pauseMatch('manual');
        return;
      }

      if (Phaser.Input.Keyboard.JustDown(this.keys.r)) {
        this.services.gamepad.notifyKeyboardUsed();
        this.services.sound.unlock();
        this.restartCurrentLevel();
        return;
      }

      if (
        Phaser.Input.Keyboard.JustDown(this.keys.space) ||
        Phaser.Input.Keyboard.JustDown(this.keys.enter)
      ) {
        this.services.gamepad.notifyKeyboardUsed();
        this.tryLaunchBall();
        return;
      }
    }

    if (padState.confirmPressed) {
      this.tryLaunchBall();
      return;
    }

    if (
      this.paused ||
      (this.session.status !== 'serving' && this.session.status !== 'playing')
    ) {
      return;
    }

    let kbDir = 0;
    if (this.keys) {
      if (this.keys.left.isDown || this.keys.a.isDown) kbDir -= 1;
      if (this.keys.right.isDown || this.keys.d.isDown) kbDir += 1;
    }

    if (kbDir !== 0) {
      this.services.gamepad.notifyKeyboardUsed();
      this.services.sound.unlock();
      this.paddle.x = clampPaddleX(
        this.paddle.x + kbDir * TUNING.physics.keyboardPaddleSpeed * dt,
        this.paddle.width,
        this.layout.profile,
      );
      if (this.ball.attachedToPaddle) {
        syncBallToPaddle(this.ball, this.paddle, this.layout.profile);
      }
    } else if (Math.abs(padState.moveX) > 0.01) {
      this.services.sound.unlock();
      this.paddle.x = clampPaddleX(
        this.paddle.x + padState.moveX * TUNING.physics.gamepadPaddleSpeed * dt,
        this.paddle.width,
        this.layout.profile,
      );
      if (this.ball.attachedToPaddle) {
        syncBallToPaddle(this.ball, this.paddle, this.layout.profile);
      }
    }
  }

  private getActiveBrickColliders(): BrickCollider[] {
    const colliders: BrickCollider[] = [];
    for (const brick of this.session.board.bricks.values()) {
      colliders.push({
        id: brick.id,
        row: brick.row,
        col: brick.col,
        rect: computeBrickRect(
          brick.row,
          brick.col,
          this.session.board.cols,
          this.layout.profile,
        ),
      });
    }
    return colliders;
  }

  private logicalXToPan(logicalX: number): number {
    return (logicalX / this.layout.profile.width) * 2 - 1;
  }

  private stepSimulation(fixedDt: number): void {
    this.session.elapsedSec += fixedDt;

    const events = stepPhysics({
      dt: fixedDt,
      ball: this.ball,
      paddle: this.paddle,
      profile: this.layout.profile,
      getBricks: () => this.getActiveBrickColliders(),
      onBrickHit: (collider, impact) => {
        const { result, bonusBallsAwarded, nextHitMultiplier } = applyBrickHit(
          this.session,
          collider.row,
          collider.col,
        );
        this.onBrickResolved(result, impact, bonusBallsAwarded, nextHitMultiplier);
        if (result.levelCleared) {
          // Immediately halt remaining physics substeps and freeze old ball
          this.ball.vx = 0;
          this.ball.vy = 0;
          return false;
        }
        return true;
      },
    });

    if (this.session.status !== 'playing') {
      return;
    }

    const settings = this.services.getSettings();

    for (const evt of events) {
      if (evt.type === 'wall_hit') {
        this.services.sound.playWallBounce(this.logicalXToPan(evt.impact.x));
        if (!settings.reducedMotion) {
          this.vfx.spawnLightFlash(
            evt.impact.x,
            evt.impact.y,
            getSwatch(this.session.colorQueue.currentColor).glowHex,
            24,
            0.12,
            0.35,
          );
        }
      } else if (evt.type === 'paddle_hit') {
        const newColor = applyPaddleHit(this.session);
        const swatch = getSwatch(newColor);
        this.paddlePulseSec = 0.24;
        this.updateHudTexts();
        this.services.sound.playPaddleBounce(evt.hitOffset);
        this.services.haptics.paddleTap();
        if (!settings.reducedMotion) {
          this.vfx.spawnLightFlash(evt.impact.x, evt.impact.y, swatch.glowHex, 44, 0.18, 0.6);
          this.vfx.spawnShockwave(evt.impact.x, evt.impact.y, swatch.hex, 8, 48, 0.22, 0.55);
        }
      } else if (evt.type === 'ball_lost') {
        this.services.sound.playBallLost();
        this.trailSamples.length = 0;
        const outcome = applyBallLost(this.session);
        if (!outcome.gameOver) {
          this.ball = createBallOnPaddle(this.paddle, this.layout.profile);
          if (this.isEndless) {
            this.ball.speed = getEndlessWaveSpeed(this.endlessWave);
          }
          this.updateHudTexts();
          this.updateStatusBanner();
          // Autosave exact board, lives, score & slow-mo when a ball is lost
          this.autosaveCurrentState(true);
        } else {
          this.finishMatch(false);
        }
      }
    }
  }

  private finishMatch(won: boolean): void {
    if (this.isEndless) {
      clearRunSnapshot('endless');
      const recorded = recordEndlessScore(this.session.score, this.endlessWave);
      const endlessBest = Math.max(
        recorded.progress.endlessBestScore,
        recorded.entries[0]?.score ?? this.session.score,
      );
      this.displayedBestScore = endlessBest;
      this.updateHudTexts();
      this.paused = true;
      this.services.onLevelResults({
        won: false,
        isEndless: true,
        waveReached: this.endlessWave,
        levelId: 0,
        levelName: `Wave ${this.endlessWave}`,
        score: this.session.score,
        runScore: this.session.runScore,
        levelBest: endlessBest,
        isNewBest: (recorded.isNewRecord || recorded.isNewBest) && this.session.score > 0,
        livesRemaining: 0,
        bonusBallAwarded: false,
        campaignComplete: false,
        leaderboardRank: recorded.rank,
        leaderboardEntryId: recorded.entryId,
      });
      return;
    }

    const campaignComplete = won && this.currentLevel.id >= TOTAL_CAMPAIGN_LEVELS;
    const campaignRunEnded = !won || campaignComplete;

    if (won && !campaignComplete) {
      // Save remaining balls (with +1 free ball capped at 3) and cumulative campaign total score
      this.campaignCarryover = extractSessionCarryover(this.session, false);
      // Autosave campaign progress ready to continue on the next level
      this.autosaveNextCampaignLevel(this.currentLevel.id + 1);
    } else {
      // Either lost all lives (must restart at Level 1) or beat all 10 levels
      this.campaignCarryover = null;
      clearRunSnapshot('campaign');
    }

    const { progress, isNewLevelBest } = recordLevelScore(
      this.currentLevel.id,
      this.session.score,
      won,
      TOTAL_CAMPAIGN_LEVELS,
    );

    let leaderboardRank: number | null = null;
    let leaderboardEntryId: string | null = null;
    let isNewCampaignRecord = false;
    let campaignBest = loadCampaignBestScore();

    if (campaignRunEnded) {
      const recorded = recordCampaignRun(
        this.session.runScore,
        this.currentLevel.id,
        campaignComplete,
      );
      leaderboardRank = recorded.rank;
      leaderboardEntryId = recorded.entryId;
      isNewCampaignRecord = recorded.isNewRecord;
      campaignBest = recorded.entries[0]?.score ?? this.session.runScore;
    }

    const levelBest = progress.levelScores[this.currentLevel.id] ?? this.session.score;
    this.displayedBestScore = Math.max(campaignBest, this.session.runScore);
    this.updateHudTexts();

    if (campaignComplete) {
      this.services.sound.playCampaignVictoryFanfare();
    } else if (won) {
      this.services.sound.playLevelWin();
    }

    this.paused = true;
    this.services.onLevelResults({
      won,
      isEndless: false,
      levelId: this.currentLevel.id,
      levelName: this.currentLevel.name,
      score: this.session.score,
      runScore: this.session.runScore,
      levelBest: campaignRunEnded ? campaignBest : levelBest,
      isNewBest: campaignRunEnded
        ? isNewCampaignRecord && this.session.runScore > 0
        : isNewLevelBest && this.session.score > 0,
      livesRemaining: this.session.lives,
      bonusBallAwarded: won && this.lastClearBonusBallAwarded,
      levelsUntilNextBonusBall: won
        ? getCampaignLevelsUntilBonusBall(this.session.levelsClearedInRun)
        : undefined,
      campaignComplete,
      leaderboardRank,
      leaderboardEntryId,
    });
  }

  private onBrickResolved(
    result: HitResult,
    impact: ImpactInfo,
    bonusBallsAwarded: number,
    nextHitMultiplier: number,
  ): void {
    const settings = this.services.getSettings();
    const pan = this.logicalXToPan(impact.x);
    const shardScale = this.qualityMonitor.getBudget().shardScale;

    if (bonusBallsAwarded > 0) {
      if (result.levelCleared) {
        this.lastClearBonusBallAwarded = true;
      }
      this.services.sound.playBonusBallFanfare();
      this.waveBannerLabel = this.isEndless
        ? '+1 FREE BALL! · 1M MILESTONE'
        : '+1 FREE BALL!';
      this.waveBannerTimerSec = 2.8;
      this.updateCoachHint();
    }

    if (result.kind === 'prime') {
      const swatch = getSwatch(result.color);
      const centroid = this.computeBricksCentroid(result.primed);

      for (const brick of result.primed) {
        const vis = this.brickVisuals.get(brick.id);
        if (!vis) continue;
        const dist = result.distances.get(brick.id) ?? 0;
        if (settings.reducedMotion || dist === 0) {
          vis.flashAlpha = 0.85;
          if (!settings.reducedMotion) {
            vis.squashActive = true;
            vis.squashElapsedSec = 0;
          }
        } else {
          vis.pendingColor = result.color;
          vis.rippleDelaySec = (dist * TUNING.effects.recolorRippleStepMs) / 1000;
        }
      }

      if (!settings.reducedMotion) {
        this.vfx.spawnLightFlash(impact.x, impact.y, swatch.glowHex, 56, 0.2, 0.7);
        this.vfx.spawnShockwave(
          impact.x,
          impact.y,
          swatch.glowHex,
          12,
          70 + result.primed.length * 14,
          0.3,
          0.65,
        );
      }

      this.services.sound.playRecolorChime(
        result.color,
        result.primed.length,
        true,
        pan,
      );
      this.services.haptics.recolorTap();

      const comboTag = nextHitMultiplier > 1 ? ` · ×${nextHitMultiplier}` : '';
      this.spawnScorePopup(centroid.x, centroid.y, `PRIMED!${comboTag}`, swatch.glowCss, 16);

      if (this.tutorialStage === 'recolor') {
        this.tutorialStage = 'prime';
        this.updateCoachHint();
      }
    } else if (result.kind === 'recolor') {
      const swatch = getSwatch(result.newColor);

      for (const brick of result.recolored) {
        const vis = this.brickVisuals.get(brick.id);
        if (!vis) continue;
        const dist = result.distances.get(brick.id) ?? 0;
        if (settings.reducedMotion || dist === 0) {
          vis.displayColor = result.newColor;
          vis.pendingColor = null;
          vis.rippleDelaySec = 0;
          vis.body.setTexture(brickTextureKey(result.newColor, settings.colorblindMode));
          vis.glow.setTint(swatch.hex);
          vis.primedFrame.setTint(swatch.glowHex);
          vis.flashAlpha = 0.72;
          if (!settings.reducedMotion) {
            vis.squashActive = true;
            vis.squashElapsedSec = 0;
          }
        } else {
          vis.pendingColor = result.newColor;
          vis.rippleDelaySec = (dist * TUNING.effects.recolorRippleStepMs) / 1000;
        }
      }

      for (const primedBrick of result.newlyPrimed) {
        const vis = this.brickVisuals.get(primedBrick.id);
        if (vis) {
          vis.flashAlpha = Math.max(vis.flashAlpha, 0.75);
        }
      }

      if (!settings.reducedMotion) {
        this.vfx.spawnLightFlash(impact.x, impact.y, swatch.glowHex, 46, 0.16, 0.55);
        this.vfx.spawnShockwave(
          impact.x,
          impact.y,
          swatch.hex,
          10,
          56 + result.recolored.length * 16,
          0.26,
          0.55,
        );
      }

      this.services.sound.playRecolorChime(
        result.newColor,
        result.recolored.length,
        result.newlyPrimed.length > 0,
        pan,
      );
      this.services.haptics.recolorTap();

      if (result.newlyPrimed.length > 0) {
        const primedCentroid = this.computeBricksCentroid(result.newlyPrimed);
        const comboTag = nextHitMultiplier > 1 ? ` · ×${nextHitMultiplier}` : '';
        this.spawnScorePopup(
          primedCentroid.x,
          primedCentroid.y,
          `PRIMED!${comboTag}`,
          swatch.glowCss,
          15,
        );
      } else if (nextHitMultiplier >= 2) {
        this.spawnScorePopup(
          impact.x,
          impact.y - 8,
          `×${nextHitMultiplier}`,
          '#ffe885',
          13,
        );
      }

      if (this.tutorialStage === 'recolor') {
        this.tutorialStage = 'prime';
        this.updateCoachHint();
      }
    } else if (result.kind === 'cracked') {
      const vis = this.brickVisuals.get(result.struck.id);
      const rect = computeBrickRect(
        result.struck.row,
        result.struck.col,
        this.session.board.cols,
        this.layout.profile,
      );
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const swatch = getSwatch(result.struck.color);

      if (vis) {
        this.destroyBrickVisual(vis);
        this.brickVisuals.delete(result.struck.id);
      }

      if (!settings.reducedMotion) {
        const count = Math.max(2, Math.round(TUNING.effects.shardsCrackedCount * shardScale));
        this.vfx.spawnGlassShards(
          cx,
          cy,
          rect.width,
          rect.height,
          swatch.hex,
          0xffffff,
          count,
          impact.x,
          impact.y,
          0.85,
        );
        this.vfx.spawnLightFlash(cx, cy, 0xffffff, 48, 0.16, 0.6);
      }

      this.services.sound.playCrackedBreak(pan);
      this.services.haptics.crackedBreak();
      if (refillSlowMoForSmash(this.playerSlowMo, 1, 'cracked', false) > 0) {
        this.slowMoRefillFlashSec = 0.25;
      }
      const comboSuffix = result.hitMultiplier > 1 ? ` ×${result.hitMultiplier}` : '';
      this.spawnScorePopup(
        cx,
        cy,
        `+${result.points.toLocaleString()}${comboSuffix}`,
        result.hitMultiplier > 1 ? '#ffe885' : '#f0f6ff',
        15,
      );
    } else if (result.kind === 'shatter') {
      const count = result.shattered.length;
      const swatch = getSwatch(result.struck.color);
      const centroid = this.computeBricksCentroid(result.shattered);
      const scaleNorm = Math.min(1, Math.max(0, (count - TUNING.rules.minGroup) / 5));
      const isColorMatch = result.score.colorMatch;
      const isMega = count >= TUNING.effects.megaShatterThreshold;

      if (refillSlowMoForSmash(this.playerSlowMo, count, 'shatter', isColorMatch) > 0) {
        this.slowMoRefillFlashSec = 0.38;
      }

      const hitStopMs = settings.reducedMotion
        ? 0
        : TUNING.effects.hitStopMinMs +
          scaleNorm * (TUNING.effects.hitStopMaxMs - TUNING.effects.hitStopMinMs);
      const hitStopSec = hitStopMs / 1000;
      this.hitStopRemainingSec = Math.max(this.hitStopRemainingSec, hitStopSec);

      // Slow motion: 7+ epic clears get deep slow-mo + explosive glass burst + bonus tally!
      if (!settings.reducedMotion) {
        if (isMega) {
          this.slowMoTargetScale = TUNING.effects.megaSlowMoScale;
          this.slowMoTotalSec = TUNING.effects.megaSlowMoDurationMs / 1000;
          this.slowMoRemainingSec = this.slowMoTotalSec;
        } else if (count >= TUNING.effects.slowMoGroupThreshold) {
          this.slowMoTargetScale = TUNING.effects.slowMoScale;
          this.slowMoTotalSec = TUNING.effects.slowMoDurationMs / 1000;
          this.slowMoRemainingSec = this.slowMoTotalSec;
        }
      }

      if (isMega) {
        this.services.sound.playEpicGlassExplosion(count, pan);
      } else {
        this.services.sound.playShatterBassThump(count, pan);
      }
      if (isColorMatch && !isMega) {
        this.services.sound.playColorMatchSparkle(pan);
      }
      this.services.haptics.shatterPulse(count);

      if (isMega) {
        this.startMegaTally(result.score, swatch.hex, swatch.glowCss);
      }

      if (!settings.reducedMotion) {
        const flashRadius = 72 + count * 12 + (isColorMatch ? 24 : 0);
        this.vfx.spawnLightFlash(impact.x, impact.y, swatch.glowHex, flashRadius, 0.24, 0.8);
        this.vfx.spawnShockwave(
          impact.x,
          impact.y,
          swatch.glowHex,
          12,
          96 + count * 18,
          0.34 + scaleNorm * 0.14,
          0.76,
        );

        if (count >= 6 || isColorMatch) {
          this.vfx.spawnShockwave(
            centroid.x,
            centroid.y,
            isColorMatch ? 0xffe494 : 0xffffff,
            16,
            145 + count * 20,
            0.46,
            0.62,
          );
        }

        if (settings.screenShake) {
          const shakeIntensity = Math.min(
            TUNING.effects.shakeMaxIntensity,
            TUNING.effects.shakeBaseIntensity +
              (count - TUNING.rules.minGroup) * TUNING.effects.shakePerExtraBrick +
              (isColorMatch ? 0.0016 : 0),
          );
          const shakeDuration =
            TUNING.effects.shakeBaseDurationMs +
            scaleNorm *
              (TUNING.effects.shakeMaxDurationMs - TUNING.effects.shakeBaseDurationMs);
          this.cameras.main.shake(shakeDuration, shakeIntensity);
        }
      }

      const ordered = [...result.shattered].sort((a, b) => {
        const da = result.distances.get(a.id) ?? 0;
        const db = result.distances.get(b.id) ?? 0;
        if (da !== db) return da - db;
        const ra = computeBrickRect(
          a.row,
          a.col,
          this.session.board.cols,
          this.layout.profile,
        );
        const rb = computeBrickRect(
          b.row,
          b.col,
          this.session.board.cols,
          this.layout.profile,
        );
        const distA = Math.hypot(ra.x + ra.width / 2 - impact.x, ra.y + ra.height / 2 - impact.y);
        const distB = Math.hypot(rb.x + rb.width / 2 - impact.x, rb.y + rb.height / 2 - impact.y);
        return distA - distB;
      });

      const staggerSec = settings.reducedMotion
        ? 0.015
        : TUNING.effects.shatterStaggerMs / 1000;

      ordered.forEach((brick, idx) => {
        const vis = this.brickVisuals.get(brick.id);
        if (!vis) return;
        this.brickVisuals.delete(brick.id);
        vis.flashAlpha = 1;
        this.pendingShatters.push({
          visual: vis,
          brickColor: brick.color,
          stepIndex: idx,
          totalCount: count,
          impactX: impact.x,
          impactY: impact.y,
          delaySec: hitStopSec + idx * staggerSec,
          elapsedSec: 0,
        });
      });

      if (!isMega) {
        const multLabel =
          result.score.multiplier > 1 ? ` ×${result.score.multiplier.toFixed(1)}` : '';
        const matchTag = isColorMatch ? ' MATCH!' : '';
        const comboTag =
          result.score.hitMultiplier > 1 ? ` · ×${result.score.hitMultiplier}` : '';
        const popupSize =
          count >= 7 || result.score.hitMultiplier >= 3
            ? 22
            : isColorMatch || count >= 5
              ? 19
              : 16;
        const popupColor =
          isColorMatch || result.score.hitMultiplier > 1 ? '#ffe89c' : swatch.glowCss;
        this.spawnScorePopup(
          centroid.x,
          centroid.y,
          `+${result.score.points.toLocaleString()}${multLabel}${matchTag}${comboTag}`,
          popupColor,
          popupSize,
        );
      }

      if (this.tutorialStage === 'recolor' || this.tutorialStage === 'prime') {
        this.tutorialStage = 'bonus';
        this.tutorialBonusTimerSec = 3.8;
        this.updateCoachHint();
      }
    }

    if ('newlyCracked' in result) {
      for (const b of result.newlyCracked) {
        const vis = this.brickVisuals.get(b.id);
        if (vis) {
          vis.cracked.setVisible(true);
        }
      }
    }

    // If only cracked, stranded blocks remained, auto-shatter them all with -500 each!
    const hasStrandedSweep =
      'strandedSwept' in result && result.strandedSwept.length > 0;
    if (hasStrandedSweep) {
      const baseDelaySec =
        result.kind === 'shatter'
          ? (settings.reducedMotion ? 0.08 : 0.16) +
            result.shattered.length *
              (settings.reducedMotion ? 0.015 : TUNING.effects.shatterStaggerMs / 1000)
          : 0.1;

      result.strandedSwept.forEach((brick, idx) => {
        const vis = this.brickVisuals.get(brick.id);
        if (!vis) return;
        this.brickVisuals.delete(brick.id);
        vis.cracked.setVisible(true);
        vis.flashAlpha = 0.9;
        this.pendingShatters.push({
          visual: vis,
          brickColor: brick.color,
          stepIndex: idx,
          totalCount: result.strandedSwept.length,
          impactX: impact.x,
          impactY: impact.y,
          delaySec: baseDelaySec + idx * 0.07,
          isStrandedPenalty: true,
          elapsedSec: 0,
        });
      });

      this.waveBannerLabel = `STRANDED ×${result.strandedSwept.length} · -${result.strandedPenalty.toLocaleString()} PTS`;
      this.waveBannerTimerSec = 2.4;
      this.updateCoachHint();
    }

    const liveScore = this.isEndless ? this.session.score : this.session.runScore;
    if (liveScore > this.displayedBestScore) {
      this.displayedBestScore = liveScore;
    }

    this.updateHudTexts();

    if (result.levelCleared) {
      // Never load the next level/wave synchronously inside stepPhysics; freeze the old
      // ball immediately and let the post-physics update transition cleanly after effects settle.
      this.ball.vx = 0;
      this.ball.vy = 0;
      this.trailSamples.length = 0;
      this.pendingWaveOrWin = true;
      this.levelClearDelaySec = hasStrandedSweep ? 0.65 : 0.22;
    }
  }

  private updateBrickVisualTimers(dt: number, settings: UserSettings): void {
    const springDurSec = TUNING.effects.recolorSpringMs / 1000;

    for (const vis of this.brickVisuals.values()) {
      if (vis.pendingColor !== null) {
        vis.rippleDelaySec -= dt;
        if (vis.rippleDelaySec <= 0) {
          vis.displayColor = vis.pendingColor;
          vis.pendingColor = null;
          vis.rippleDelaySec = 0;
          const swatch = getSwatch(vis.displayColor);
          vis.body.setTexture(brickTextureKey(vis.displayColor, settings.colorblindMode));
          vis.glow.setTint(swatch.hex);
          vis.primedFrame.setTint(swatch.glowHex);
          vis.flashAlpha = 0.72;
          if (!settings.reducedMotion) {
            vis.squashActive = true;
            vis.squashElapsedSec = 0;
          }
        }
      }

      if (vis.squashActive) {
        vis.squashElapsedSec += dt;
        if (vis.squashElapsedSec >= springDurSec) {
          vis.squashActive = false;
          vis.squashElapsedSec = 0;
        }
      }

      if (vis.flashAlpha > 0) {
        vis.flashAlpha = Math.max(
          0,
          vis.flashAlpha - dt / (TUNING.effects.recolorFlashMs / 1000),
        );
      }
    }
  }

  private updatePendingShatters(
    dt: number,
    settings: UserSettings,
    shardScale: number,
  ): void {
    for (let i = this.pendingShatters.length - 1; i >= 0; i--) {
      const item = this.pendingShatters[i]!;
      item.elapsedSec += dt;

      if (item.elapsedSec >= item.delaySec) {
        const rect = computeBrickRect(
          item.visual.row,
          item.visual.col,
          this.session.board.cols,
          this.layout.profile,
        );
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        const swatch = getSwatch(item.brickColor);

        if (item.isStrandedPenalty) {
          this.services.sound.playStrandedPenalty(this.logicalXToPan(cx));
          this.spawnScorePopup(
            cx,
            cy,
            `-${TUNING.scoring.strandedSweepPenaltyPoints.toLocaleString()}`,
            '#ff8ba7',
            18,
          );
          if (!settings.reducedMotion) {
            const shardCount = Math.max(
              2,
              Math.round(TUNING.effects.shardsCrackedCount * shardScale),
            );
            this.vfx.spawnGlassShards(
              cx,
              cy,
              rect.width,
              rect.height,
              0xff8ba7,
              0xffffff,
              shardCount,
              cx,
              cy,
              1.05,
            );
            this.vfx.spawnLightFlash(cx, cy, 0xff8ba7, 46, 0.18, 0.62);
          }
        } else {
          this.services.sound.playShatterNote(
            item.stepIndex,
            item.totalCount,
            this.logicalXToPan(cx),
          );

          if (!settings.reducedMotion) {
            const bonus = item.totalCount >= 6 ? TUNING.effects.shardsPerBrickLargeBonus : 0;
            const shardCount = Math.max(
              2,
              Math.round((TUNING.effects.shardsPerBrickBase + bonus) * shardScale),
            );
            const energy = 0.95 + Math.min(0.65, (item.totalCount - 3) * 0.11);

            this.vfx.spawnGlassShards(
              cx,
              cy,
              rect.width,
              rect.height,
              swatch.hex,
              swatch.glowHex,
              shardCount,
              item.impactX,
              item.impactY,
              energy,
            );
            this.vfx.spawnLightFlash(cx, cy, swatch.glowHex, 40, 0.14, 0.52);
          }
        }

        this.destroyBrickVisual(item.visual);
        this.pendingShatters.splice(i, 1);
      }
    }

    if (
      this.pendingWaveOrWin &&
      this.pendingShatters.length === 0 &&
      this.megaTally === null &&
      this.levelClearDelaySec <= 0
    ) {
      this.pendingWaveOrWin = false;
      this.accumulatorSec = 0;
      if (this.isEndless) {
        this.advanceEndlessWave();
      } else {
        this.finishMatch(true);
      }
    }
  }

  private computeBricksCentroid(bricks: readonly Brick[]): { x: number; y: number } {
    let sx = 0;
    let sy = 0;
    for (const b of bricks) {
      const r = computeBrickRect(
        b.row,
        b.col,
        this.session.board.cols,
        this.layout.profile,
      );
      sx += r.x + r.width / 2;
      sy += r.y + r.height / 2;
    }
    const count = Math.max(1, bricks.length);
    return { x: sx / count, y: sy / count };
  }

  private spawnScorePopup(
    logicalX: number,
    logicalY: number,
    label: string,
    colorCss: string,
    baseFontSize: number = 16,
  ): void {
    const sx = this.layout.playfield.x + logicalX * this.layout.scale;
    const sy = this.layout.playfield.y + logicalY * this.layout.scale;
    const text = this.add
      .text(sx, sy, label, {
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        fontSize: `${Math.max(13, Math.round(baseFontSize * this.layout.scale))}px`,
        fontStyle: 'bold',
        color: colorCss,
        stroke: '#060913',
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(21);

    this.popups.push({
      text,
      elapsed: 0,
      duration: 0.9,
      logicalX,
      logicalY,
    });
  }

  private updatePopups(dt: number): void {
    const pf = this.layout.playfield;
    const s = this.layout.scale;

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i]!;
      p.elapsed += dt;
      const t = Math.min(1, p.elapsed / p.duration);
      const popScale =
        t < 0.18 ? 0.85 + (t / 0.18) * 0.3 : 1.15 - ((t - 0.18) / 0.82) * 0.15;

      p.text.setPosition(pf.x + p.logicalX * s, pf.y + (p.logicalY - t * 44) * s);
      p.text.setScale(popScale);
      p.text.setAlpha(1 - t * t);

      if (t >= 1) {
        p.text.destroy();
        this.popups.splice(i, 1);
      }
    }
  }

  private updateHudTexts(): void {
    const tag = this.isEndless
      ? `ENDLESS · WAVE ${this.endlessWave}`
      : `LV ${this.currentLevel.id} · ${this.currentLevel.name.toUpperCase()}`;
    this.levelTagText.setText(tag);
    const liveScore = this.isEndless ? this.session.score : this.session.runScore;
    this.scoreValueText.setText(liveScore.toLocaleString());
    this.bestValueText.setText(`BEST ${this.displayedBestScore.toLocaleString()}`);

    const mult = this.session.hitMultiplier;
    if (this.inActiveMatch && mult > 1) {
      this.comboText
        .setText(`COMBO ×${mult}`)
        .setColor(mult >= 5 ? '#ff9ad0' : mult >= 3 ? '#7affba' : '#ffe885')
        .setVisible(true);
    } else {
      this.comboText.setVisible(false);
    }
  }

  private updateCoachHint(): void {
    if (!this.inActiveMatch || this.paused || this.services.isMenuOpen()) {
      this.coachHintText.setVisible(false);
      return;
    }

    const pf = this.layout.playfield;
    const cx = pf.x + pf.width / 2;
    const cy = pf.y + pf.height * 0.84;
    const fontSize = Math.max(11, Math.min(14, Math.round(13 * this.layout.scale)));
    this.coachHintText
      .setPosition(cx, cy)
      .setFontSize(fontSize)
      .setWordWrapWidth(Math.max(180, pf.width - 32));

    if (this.waveBannerTimerSec > 0 && this.waveBannerLabel) {
      this.coachHintText
        .setText(this.waveBannerLabel)
        .setColor('#ffe89c')
        .setVisible(true);
      return;
    }

    if (this.tutorialStage === 'recolor') {
      this.coachHintText
        .setText('Hit bricks to recolor or prime matching groups of 3+')
        .setColor('#9bf7ff')
        .setVisible(true);
    } else if (this.tutorialStage === 'prime') {
      this.coachHintText
        .setText('Linked glowing clusters are PRIMED — hit again to shatter!')
        .setColor('#7affba')
        .setVisible(true);
    } else if (this.tutorialStage === 'bonus') {
      this.coachHintText
        .setText('Tip: Chain brick hits for combo ×N · Match ball color for +50%!')
        .setColor('#ffe89c')
        .setVisible(true);
    } else {
      this.coachHintText.setVisible(false);
    }
  }

  private updateStatusBanner(): void {
    if (!this.inActiveMatch || this.paused || this.services.isMenuOpen()) {
      this.statusBannerText.setVisible(false);
      this.statusSubText.setVisible(false);
      this.coachHintText.setVisible(false);
      return;
    }

    const pf = this.layout.playfield;
    const cx = pf.x + pf.width / 2;
    const cy = pf.y + pf.height * 0.68;

    const wrapWidth = Math.max(180, pf.width - 36);
    const titleSize = Math.max(16, Math.min(24, Math.round(23 * this.layout.scale)));
    const subSize = Math.max(11, Math.min(14, Math.round(13.5 * this.layout.scale)));

    this.statusBannerText
      .setPosition(cx, cy)
      .setFontSize(titleSize)
      .setWordWrapWidth(wrapWidth);
    this.statusSubText
      .setPosition(cx, cy + titleSize + 10)
      .setFontSize(subSize)
      .setWordWrapWidth(wrapWidth);

    if (this.session.status === 'serving') {
      const prompts = this.services.gamepad.getPrompts();
      this.statusBannerText.setText(prompts.launchBanner).setVisible(true);
      this.statusSubText.setText(prompts.launchSub).setVisible(true);
    } else {
      this.statusBannerText.setVisible(false);
      this.statusSubText.setVisible(false);
    }

    this.updateCoachHint();
  }

  private positionHudText(): void {
    if (!this.inActiveMatch) return;
    const { hud, orientation } = this.layout;

    if (orientation === 'landscape') {
      const x = hud.x + 12;
      this.titleText.setPosition(x, hud.y + 10).setFontSize(13).setVisible(true);
      this.levelTagText
        .setPosition(x, hud.y + 28)
        .setFontSize(10)
        .setWordWrapWidth(hud.width - 20)
        .setVisible(true);
      this.scoreLabelText.setPosition(x, hud.y + 58);
      this.comboText
        .setOrigin(1, 0)
        .setPosition(hud.x + hud.width - 12, hud.y + 56)
        .setFontSize(11);
      this.scoreValueText.setPosition(x, hud.y + 72).setFontSize(20);
      this.bestValueText.setPosition(x, hud.y + 98);
      this.livesLabelText.setPosition(x, hud.y + 126);
      this.queueLabelText.setPosition(x, hud.y + 172);
      this.slowMoLabelText.setPosition(x, hud.y + 272).setVisible(true);
      this.slowMoValueText
        .setPosition(hud.x + hud.width - 12, hud.y + 272)
        .setVisible(true);
    } else {
      this.titleText.setVisible(false);
      this.levelTagText.setVisible(false);
      this.slowMoLabelText.setVisible(false);
      this.slowMoValueText.setVisible(false);
      this.scoreLabelText.setPosition(hud.x + 10, hud.y + 7);
      this.scoreValueText.setPosition(hud.x + 10, hud.y + 19).setFontSize(19);
      this.bestValueText.setPosition(hud.x + 10, hud.y + 43);

      const livesX = hud.x + hud.width * 0.42;
      this.livesLabelText.setPosition(livesX, hud.y + 7);
      this.comboText
        .setOrigin(0, 0)
        .setPosition(livesX, hud.y + 42)
        .setFontSize(11);

      const queueX = hud.x + hud.width - 96;
      this.queueLabelText.setPosition(queueX, hud.y + 7);
    }
  }

  private positionBrickVisual(
    vis: BrickVisual,
    primed: boolean,
    cracked: boolean,
    isAnticipatingShatter: boolean,
    settings: UserSettings,
    brickGlowEnabled: boolean,
  ): void {
    const { playfield: pf, scale, profile } = this.layout;
    const rect = computeBrickRect(vis.row, vis.col, this.session.board.cols, profile);
    const cx = pf.x + (rect.x + rect.width / 2) * scale;
    const cy = pf.y + (rect.y + rect.height / 2) * scale;
    const w = rect.width * scale;
    const h = rect.height * scale;

    let sx = 1;
    let sy = 1;
    if (vis.squashActive && !settings.reducedMotion) {
      const t = vis.squashElapsedSec / (TUNING.effects.recolorSpringMs / 1000);
      const decay = Math.exp(-5.2 * t);
      const osc = Math.cos(t * Math.PI * 2.5) * decay;
      sx = 1 + (TUNING.effects.recolorSquashScaleX - 1) * osc;
      sy = 1 + (TUNING.effects.recolorSquashScaleY - 1) * osc;
    }

    const pulse = 0.5 + 0.5 * Math.sin(this.pulseTimeSec * TUNING.effects.primedPulseSpeedRad);
    if (primed && !settings.reducedMotion) {
      const pScale = 1.015 + 0.032 * pulse;
      sx *= pScale;
      sy *= pScale;
    }
    if (isAnticipatingShatter && !settings.reducedMotion) {
      sx *= 1.08;
      sy *= 1.08;
    }

    const dispW = w * sx;
    const dispH = h * sy;

    // Dramatic visual contrast: non-primed bricks stay calm translucent glass;
    // primed bricks blaze with vivid breathing bloom & glowing energy rims!
    if (brickGlowEnabled || primed || isAnticipatingShatter) {
      const glowScaleW = primed ? 1.66 + 0.2 * pulse : 1.16;
      const glowScaleH = primed ? 2.05 + 0.24 * pulse : 1.28;
      const baseGlowAlpha = cracked
        ? 0.06
        : isAnticipatingShatter
          ? 0.92
          : primed
            ? 0.44 + 0.36 * pulse
            : 0.1;

      vis.glow
        .setVisible(true)
        .setPosition(cx, cy)
        .setDisplaySize(dispW * glowScaleW, dispH * glowScaleH)
        .setAlpha(Math.min(1, baseGlowAlpha + vis.flashAlpha * 0.45));
    } else {
      vis.glow.setVisible(false);
    }

    // Translucent calm body for non-primed; full luminous charge for primed!
    const bodyAlpha = cracked ? 0.58 : primed || isAnticipatingShatter ? 1.0 : 0.86;
    vis.body
      .setPosition(cx, cy)
      .setDisplaySize(dispW, dispH)
      .setAlpha(bodyAlpha);

    if (isAnticipatingShatter || vis.flashAlpha > 0.25) {
      vis.body.setTintFill(0xffffff);
    } else {
      vis.body.clearTint();
    }

    // Unmistakable bright glowing crystalline frame on primed bricks ONLY
    if ((primed || isAnticipatingShatter) && !cracked) {
      vis.primedFrame
        .setVisible(true)
        .setPosition(cx, cy)
        .setDisplaySize(dispW * 1.07, dispH * 1.12)
        .setAlpha(isAnticipatingShatter ? 1 : 0.65 + 0.35 * pulse);
    } else {
      vis.primedFrame.setVisible(false);
    }

    if (primed && !cracked) {
      const period = TUNING.effects.primedShimmerPeriodSec;
      const diagPhase =
        ((this.pulseTimeSec / period + (vis.col * 0.045 + vis.row * 0.06)) % 1 + 1) % 1;
      const shimmerPeak = Math.max(0, 1 - Math.abs(diagPhase - 0.25) * 6.0);
      const shimmerAlpha = settings.reducedMotion
        ? 0.22 + 0.16 * pulse
        : 0.16 + 0.28 * pulse + shimmerPeak * 0.55;
      vis.shimmer
        .setVisible(true)
        .setPosition(cx, cy)
        .setDisplaySize(dispW, dispH)
        .setAlpha(shimmerAlpha);
    } else if (vis.flashAlpha > 0.05) {
      vis.shimmer
        .setVisible(true)
        .setPosition(cx, cy)
        .setDisplaySize(dispW, dispH)
        .setAlpha(vis.flashAlpha * 0.65);
    } else {
      vis.shimmer.setVisible(false);
    }

    vis.cracked
      .setVisible(cracked)
      .setPosition(cx, cy)
      .setDisplaySize(dispW, dispH);
  }

  /**
   * Draws glowing luminous energy bridges across the gaps between orthogonally
   * adjacent bricks in the same PRIMED group so primed clusters visually fuse together!
   */
  private renderPrimedBridges(pulse: number): void {
    const { playfield: pf, scale, profile } = this.layout;
    this.primedBridgesGfx.clear();

    const cols = this.session.board.cols;
    for (const brick of this.session.board.bricks.values()) {
      if (!brick.primed || brick.cracked) continue;
      const swatch = getSwatch(brick.color);
      const r1 = computeBrickRect(brick.row, brick.col, cols, profile);

      // Right neighbor
      const right = this.session.board.bricks.get(coordKey(brick.row, brick.col + 1));
      if (right && right.primed && !right.cracked && right.color === brick.color) {
        const r2 = computeBrickRect(right.row, right.col, cols, profile);
        const bx = pf.x + (r1.x + r1.width - 2) * scale;
        const bw = (r2.x - (r1.x + r1.width) + 4) * scale;
        const by = pf.y + (r1.y + r1.height * 0.24) * scale;
        const bh = r1.height * 0.52 * scale;

        this.primedBridgesGfx.fillStyle(swatch.hex, 0.45 + 0.35 * pulse);
        this.primedBridgesGfx.fillRoundedRect(bx, by, bw, bh, 3);
        this.primedBridgesGfx.fillStyle(0xffffff, 0.55 + 0.35 * pulse);
        this.primedBridgesGfx.fillRect(bx, by + bh * 0.32, bw, bh * 0.36);
      }

      // Bottom neighbor
      const down = this.session.board.bricks.get(coordKey(brick.row + 1, brick.col));
      if (down && down.primed && !down.cracked && down.color === brick.color) {
        const r2 = computeBrickRect(down.row, down.col, cols, profile);
        const bx = pf.x + (r1.x + r1.width * 0.26) * scale;
        const bw = r1.width * 0.48 * scale;
        const by = pf.y + (r1.y + r1.height - 2) * scale;
        const bh = (r2.y - (r1.y + r1.height) + 4) * scale;

        this.primedBridgesGfx.fillStyle(swatch.hex, 0.45 + 0.35 * pulse);
        this.primedBridgesGfx.fillRoundedRect(bx, by, bw, bh, 3);
        this.primedBridgesGfx.fillStyle(0xffffff, 0.55 + 0.35 * pulse);
        this.primedBridgesGfx.fillRect(bx + bw * 0.32, by, bw * 0.36, bh);
      }
    }
  }

  private renderFrame(
    settings: UserSettings,
    budget: ReturnType<AdaptiveQualityMonitor['getBudget']>,
  ): void {
    const { playfield: pf, hud, scale, orientation } = this.layout;
    const ballSwatch = getSwatch(this.session.colorQueue.currentColor);
    // Paddle ALWAYS shows the color it will change the ball to on the next hit!
    const nextBallColor =
      this.session.colorQueue.upcoming[0] ?? this.session.colorQueue.currentColor;
    const paddleSwatch = getSwatch(nextBallColor);
    const pulse = 0.5 + 0.5 * Math.sin(this.pulseTimeSec * TUNING.effects.primedPulseSpeedRad);

    const slowActive = this.playerSlowMo.active;
    const slowRatio = this.playerSlowMo.remainingSec / this.playerSlowMo.maxSec;

    this.playfieldGfx.clear();
    this.playfieldGfx.fillStyle(
      slowActive ? 0x0b1630 : TUNING.colors.playfieldBg,
      0.8,
    );
    this.playfieldGfx.fillRoundedRect(pf.x, pf.y, pf.width, pf.height, 12);
    this.playfieldGfx.lineStyle(1, slowActive ? 0x9bf7ff : 0x8bb6ff, slowActive ? 0.36 : 0.18);
    this.playfieldGfx.lineBetween(pf.x + 14, pf.y + 1.5, pf.x + pf.width - 14, pf.y + 1.5);
    if (slowActive && !settings.reducedMotion) {
      this.playfieldGfx.lineStyle(5, 0x22e4ff, 0.22 + 0.12 * pulse);
      this.playfieldGfx.strokeRoundedRect(pf.x - 1, pf.y - 1, pf.width + 2, pf.height + 2, 13);
    }
    this.playfieldGfx.lineStyle(
      slowActive ? 2.4 : 2,
      slowActive ? 0x5ef0ff : TUNING.colors.playfieldBorder,
      0.95,
    );
    this.playfieldGfx.strokeRoundedRect(pf.x, pf.y, pf.width, pf.height, 12);

    this.renderPrimedBridges(pulse);

    for (const brick of this.session.board.bricks.values()) {
      const vis = this.brickVisuals.get(brick.id);
      if (vis) {
        this.positionBrickVisual(
          vis,
          brick.primed,
          brick.cracked,
          false,
          settings,
          budget.brickGlowEnabled,
        );
      }
    }
    for (const pending of this.pendingShatters) {
      this.positionBrickVisual(pending.visual, true, false, true, settings, true);
    }

    this.trailGfx.clear();
    const trailLen = Math.min(this.trailSamples.length, budget.maxTrailNodes);
    for (let i = 0; i < this.trailNodes.length; i++) {
      const node = this.trailNodes[i]!;
      if (i >= trailLen || settings.reducedMotion) {
        node.setVisible(false);
        continue;
      }
      const sample = this.trailSamples[i]!;
      const ratio = 1 - i / trailLen;
      const sx = pf.x + sample.x * scale;
      const sy = pf.y + sample.y * scale;
      const diameter = this.ball.radius * scale * (1.2 + 1.6 * ratio);

      node
        .setVisible(true)
        .setPosition(sx, sy)
        .setDisplaySize(diameter, diameter)
        .setTint(sample.colorHex)
        .setAlpha(ratio * ratio * 0.42);
    }

    if (trailLen >= 2 && !settings.reducedMotion) {
      for (let i = 0; i < trailLen - 1; i++) {
        const a = this.trailSamples[i]!;
        const b = this.trailSamples[i + 1]!;
        const ratio = 1 - i / trailLen;
        this.trailGfx.lineStyle(
          Math.max(1.5, this.ball.radius * 1.15 * scale * ratio),
          a.glowHex,
          ratio * ratio * 0.45,
        );
        this.trailGfx.lineBetween(
          pf.x + a.x * scale,
          pf.y + a.y * scale,
          pf.x + b.x * scale,
          pf.y + b.y * scale,
        );
      }
    }

    // Glossy translucent Paddle colored to the NEXT ball color!
    this.actorsGfx.clear();
    const padW = this.paddle.width * scale;
    const padH = this.paddle.height * scale;
    const padX = pf.x + (this.paddle.x - this.paddle.width / 2) * scale;
    const padY = pf.y + this.paddle.y * scale;
    const padPulse = this.paddlePulseSec > 0 ? this.paddlePulseSec / 0.24 : 0;
    const slowGlow = settings.reducedMotion ? 0 : slowActive ? 0.65 : 0;

    this.paddleGlowSprite
      .setPosition(padX + padW / 2, padY + padH / 2)
      .setDisplaySize(
        padW * (1.42 + padPulse * 0.28 + slowGlow * 0.2),
        padH * (3.4 + padPulse * 1.5 + slowGlow * 0.8),
      )
      .setTint(paddleSwatch.hex)
      .setAlpha(Math.min(1, 0.4 + padPulse * 0.42 + slowGlow * 0.25));

    // Saturated colored glass body of the paddle
    this.actorsGfx.fillStyle(paddleSwatch.darkHex, 0.88);
    this.actorsGfx.fillRoundedRect(padX, padY, padW, padH, padH / 2);
    this.actorsGfx.fillStyle(paddleSwatch.hex, 0.72);
    this.actorsGfx.fillRoundedRect(padX + 2, padY + 2, padW - 4, padH - 4, (padH - 4) / 2);

    // Bright glossy top reflection on paddle
    this.actorsGfx.fillStyle(0xffffff, 0.56);
    this.actorsGfx.fillRoundedRect(
      padX + padH * 0.45,
      padY + 2,
      padW - padH * 0.9,
      Math.max(2, padH * 0.3),
      padH * 0.16,
    );

    // Luminous glowing energy core strip in next-ball color
    this.actorsGfx.fillStyle(paddleSwatch.glowHex, 0.8 + padPulse * 0.2);
    this.actorsGfx.fillRoundedRect(
      padX + padW * 0.2,
      padY + padH * 0.42,
      padW * 0.6,
      Math.max(2, padH * 0.22),
      padH * 0.12,
    );

    // Sharp bright rim border
    this.actorsGfx.lineStyle(2, paddleSwatch.glowHex, 0.96);
    this.actorsGfx.strokeRoundedRect(padX, padY, padW, padH, padH / 2);

    // Subtle color symbol on paddle center (high-contrast in colorblind mode!)
    this.drawHudSymbol(
      this.actorsGfx,
      paddleSwatch.symbol,
      padX + padW / 2,
      padY + padH / 2,
      Math.max(3.5, padH * 0.34),
      settings.colorblindMode,
    );

    // Ball in current active color
    const bx = pf.x + this.ball.x * scale;
    const by = pf.y + this.ball.y * scale;
    const br = this.ball.radius * scale;

    this.ballGlowSprite
      .setPosition(bx, by)
      .setDisplaySize(br * 5.2, br * 5.2)
      .setTint(ballSwatch.hex)
      .setAlpha(0.55);

    this.ballCoreSprite
      .setPosition(bx, by)
      .setDisplaySize(br * 2.15, br * 2.15)
      .setTint(ballSwatch.glowHex);

    this.actorsGfx.lineStyle(Math.max(1.8, 2.2 * scale), ballSwatch.hex, 0.95);
    this.actorsGfx.strokeCircle(bx, by, br * 0.92);

    // HUD panel
    this.hudGfx.clear();
    this.hudGfx.fillStyle(TUNING.colors.hudBg, 0.88);
    this.hudGfx.fillRoundedRect(hud.x, hud.y, hud.width, hud.height, 11);
    this.hudGfx.lineStyle(1.5, TUNING.colors.hudBorder, 0.95);
    this.hudGfx.strokeRoundedRect(hud.x, hud.y, hud.width, hud.height, 11);

    const upcoming = peekUpcomingColors(this.session.colorQueue, TUNING.rules.queuePreviewCount);
    const cbMode = settings.colorblindMode;

    if (orientation === 'landscape') {
      const lifeY = hud.y + 150;
      for (let i = 0; i < TUNING.rules.maxLives; i++) {
        const lx = hud.x + 22 + i * 22;
        const alive = i < this.session.lives;
        if (alive) {
          this.hudGfx.fillStyle(0x22e4ff, 0.24);
          this.hudGfx.fillCircle(lx, lifeY, 9);
        }
        this.hudGfx.fillStyle(alive ? 0x6ce8ff : 0x1b2742, alive ? 1 : 0.8);
        this.hudGfx.fillCircle(lx, lifeY, 6);
        this.hudGfx.lineStyle(1.3, 0xb8d4ff, alive ? 0.9 : 0.28);
        this.hudGfx.strokeCircle(lx, lifeY, 6);
      }

      const qStartY = hud.y + 202;
      const swatchW = hud.width - 24;
      upcoming.forEach((cIdx, idx) => {
        const sw = getSwatch(cIdx);
        const y = qStartY + idx * 40;
        const radius = idx === 0 ? 10 : 8;
        const alpha = idx === 0 ? 1 : 0.82;

        this.hudGfx.fillStyle(0x111a33, 0.94);
        this.hudGfx.fillRoundedRect(hud.x + 12, y - 15, swatchW, 30, 8);
        this.hudGfx.lineStyle(idx === 0 ? 1.8 : 1.2, sw.hex, alpha * 0.88);
        this.hudGfx.strokeRoundedRect(hud.x + 12, y - 15, swatchW, 30, 8);

        this.hudGfx.fillStyle(sw.glowHex, 0.24 * alpha);
        this.hudGfx.fillCircle(hud.x + 32, y, radius + 4.5);
        this.hudGfx.fillStyle(sw.hex, alpha);
        this.hudGfx.fillCircle(hud.x + 32, y, radius);
        this.drawHudSymbol(
          this.hudGfx,
          sw.symbol,
          hud.x + 32,
          y,
          radius * (cbMode ? 0.62 : 0.52),
          cbMode,
        );
      });

      // Landscape 5-second SLOW-MO meter bar
      const barX = hud.x + 12;
      const barY = hud.y + 290;
      const barW = hud.width - 24;
      const barH = 10;
      const refillFlash = this.slowMoRefillFlashSec > 0 ? this.slowMoRefillFlashSec / 0.38 : 0;

      this.slowMoValueText
        .setText(`${this.playerSlowMo.remainingSec.toFixed(1)}s`)
        .setColor(slowActive ? '#ffffff' : refillFlash > 0 ? '#ffe89c' : '#9bf7ff');

      this.hudGfx.fillStyle(0x111a33, 0.96);
      this.hudGfx.fillRoundedRect(barX, barY, barW, barH, 5);
      if (slowRatio > 0.005) {
        const fillW = Math.max(6, barW * slowRatio);
        const fillColor = refillFlash > 0.2 ? 0xffe494 : slowActive ? 0x7ef6ff : 0x22e4ff;
        this.hudGfx.fillStyle(fillColor, slowActive ? 0.96 : 0.86);
        this.hudGfx.fillRoundedRect(barX, barY, fillW, barH, 5);
        this.hudGfx.fillStyle(0xffffff, slowActive ? 0.45 : 0.24);
        this.hudGfx.fillRoundedRect(barX + 2, barY + 1.5, Math.max(2, fillW - 4), 3, 2);
      }
      this.hudGfx.lineStyle(
        slowActive ? 1.5 : 1,
        slowActive ? 0x9bf7ff : 0x355084,
        0.95,
      );
      this.hudGfx.strokeRoundedRect(barX, barY, barW, barH, 5);
    } else {
      const livesBaseX = hud.x + hud.width * 0.42 + 8;
      const livesY = hud.y + 30;
      for (let i = 0; i < TUNING.rules.maxLives; i++) {
        const lx = livesBaseX + i * 19;
        const alive = i < this.session.lives;
        if (alive) {
          this.hudGfx.fillStyle(0x22e4ff, 0.22);
          this.hudGfx.fillCircle(lx, livesY, 8.5);
        }
        this.hudGfx.fillStyle(alive ? 0x6ce8ff : 0x1b2742, alive ? 1 : 0.8);
        this.hudGfx.fillCircle(lx, livesY, 5.5);
      }

      const queueBaseX = hud.x + hud.width - 78;
      const queueY = hud.y + 32;
      upcoming.forEach((cIdx, idx) => {
        const sw = getSwatch(cIdx);
        const cx = queueBaseX + idx * 36;
        const r = idx === 0 ? 11.5 : 9;
        this.hudGfx.fillStyle(sw.glowHex, 0.26);
        this.hudGfx.fillCircle(cx, queueY, r + 4);
        this.hudGfx.fillStyle(sw.hex, idx === 0 ? 1 : 0.85);
        this.hudGfx.fillCircle(cx, queueY, r);
        this.drawHudSymbol(
          this.hudGfx,
          sw.symbol,
          cx,
          queueY,
          r * (cbMode ? 0.62 : 0.52),
          cbMode,
        );
      });

      // Portrait compact 5-second SLOW-MO bar along bottom edge of top HUD strip
      const pBarX = hud.x + 10;
      const pBarW = hud.width - 20;
      const pBarH = 5;
      const pBarY = hud.y + hud.height - 9;
      const refillFlash = this.slowMoRefillFlashSec > 0 ? this.slowMoRefillFlashSec / 0.38 : 0;

      this.hudGfx.fillStyle(0x111a33, 0.96);
      this.hudGfx.fillRoundedRect(pBarX, pBarY, pBarW, pBarH, 3);
      if (slowRatio > 0.005) {
        const fillW = Math.max(4, pBarW * slowRatio);
        const fillColor = refillFlash > 0.2 ? 0xffe494 : slowActive ? 0x7ef6ff : 0x22e4ff;
        this.hudGfx.fillStyle(fillColor, 0.92);
        this.hudGfx.fillRoundedRect(pBarX, pBarY, fillW, pBarH, 3);
      }
    }
  }

  private drawHudSymbol(
    gfx: Phaser.GameObjects.Graphics,
    symbol: BrickSymbol,
    cx: number,
    cy: number,
    r: number,
    highContrast: boolean,
  ): void {
    const drawShape = (lineWidth: number, color: number, alpha: number) => {
      gfx.lineStyle(lineWidth, color, alpha);
      switch (symbol) {
        case 'circle':
          gfx.strokeCircle(cx, cy, r);
          break;
        case 'diamond':
          gfx.beginPath();
          gfx.moveTo(cx, cy - r);
          gfx.lineTo(cx + r, cy);
          gfx.lineTo(cx, cy + r);
          gfx.lineTo(cx - r, cy);
          gfx.closePath();
          gfx.strokePath();
          break;
        case 'triangle':
          gfx.beginPath();
          gfx.moveTo(cx, cy - r);
          gfx.lineTo(cx + r, cy + r * 0.85);
          gfx.lineTo(cx - r, cy + r * 0.85);
          gfx.closePath();
          gfx.strokePath();
          break;
        case 'square':
          gfx.strokeRect(cx - r * 0.85, cy - r * 0.85, r * 1.7, r * 1.7);
          break;
        case 'star':
          gfx.beginPath();
          gfx.moveTo(cx - r, cy);
          gfx.lineTo(cx + r, cy);
          gfx.moveTo(cx, cy - r);
          gfx.lineTo(cx, cy + r);
          gfx.strokePath();
          break;
        case 'hex':
          gfx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = (Math.PI / 3) * i - Math.PI / 6;
            const px = cx + Math.cos(a) * r;
            const py = cy + Math.sin(a) * r;
            if (i === 0) gfx.moveTo(px, py);
            else gfx.lineTo(px, py);
          }
          gfx.closePath();
          gfx.strokePath();
          break;
      }
    };

    if (highContrast) {
      drawShape(3.4, 0x060913, 0.92);
      drawShape(1.9, 0xffffff, 1);
    } else {
      drawShape(1.5, 0xffffff, 0.88);
    }
  }
}
