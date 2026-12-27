import { TUNING } from '../config/tuning.ts';

export type InputMode = 'touch' | 'keyboard' | 'xbox' | 'playstation' | 'generic';

export type GamepadBrand = 'xbox' | 'playstation' | 'generic';

export type NavDirection = 'up' | 'down' | 'left' | 'right';

export interface GamepadFrameState {
  readonly connected: boolean;
  readonly brand: GamepadBrand | null;
  readonly moveX: number; // [-1, 1] after deadzone + analog curve, or D-pad
  readonly slowMoHeld: boolean; // LT/RT (L2/R2) trigger held for player slow-motion mode
  readonly confirmPressed: boolean; // bottom face button (A / Cross) just pressed
  readonly backPressed: boolean; // right face button (B / Circle) just pressed
  readonly pausePressed: boolean; // Start / Options just pressed
  readonly navDirection: NavDirection | null; // discrete menu navigation step (with repeat)
}

export interface InputPrompts {
  readonly confirm: string;
  readonly back: string;
  readonly pause: string;
  readonly move: string;
  readonly launchBanner: string;
  readonly launchSub: string;
  readonly menuHint: string;
}

interface ButtonSnapshot {
  confirm: boolean;
  back: boolean;
  pause: boolean;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

export function detectGamepadBrand(id: string): GamepadBrand {
  const lower = id.toLowerCase();
  if (
    lower.includes('xbox') ||
    lower.includes('xinput') ||
    lower.includes('microsoft') ||
    lower.includes('045e')
  ) {
    return 'xbox';
  }
  if (
    lower.includes('dualsense') ||
    lower.includes('dualshock') ||
    lower.includes('playstation') ||
    lower.includes('sony') ||
    lower.includes('054c') ||
    lower.includes('wireless controller')
  ) {
    return 'playstation';
  }
  return 'generic';
}

/**
 * Applies radial/axis dead zone and smooth power curve to analog stick input.
 */
export function shapeAnalogAxis(
  raw: number,
  deadZone: number = TUNING.gamepad.deadZone,
  exponent: number = TUNING.gamepad.analogCurveExponent,
): number {
  const mag = Math.abs(raw);
  if (mag <= deadZone) return 0;
  const normalized = Math.min(1, (mag - deadZone) / (1 - deadZone));
  return Math.sign(raw) * Math.pow(normalized, exponent);
}

/**
 * Returns true when either controller trigger (LT/RT or L2/R2) is pulled past
 * the trigger dead zone to engage player slow-motion mode.
 */
export function isTriggerSlowMoHeld(
  leftTrigger: number,
  rightTrigger: number,
  deadZone: number = TUNING.gamepad.triggerDeadZone,
): boolean {
  return Math.max(leftTrigger, rightTrigger) > deadZone;
}

export function getPromptsForInputMode(mode: InputMode): InputPrompts {
  switch (mode) {
    case 'xbox':
      return {
        confirm: 'A',
        back: 'B',
        pause: 'Menu',
        move: 'Left Stick / D-Pad',
        launchBanner: 'PRESS A TO LAUNCH',
        launchSub: 'Stick / D-Pad move · Hold LT/RT slow-mo · Menu pause',
        menuHint: 'D-Pad / Stick Navigate · A Select · B Back',
      };
    case 'playstation':
      return {
        confirm: '✕',
        back: '○',
        pause: 'Options',
        move: 'Left Stick / D-Pad',
        launchBanner: 'PRESS ✕ TO LAUNCH',
        launchSub: 'Stick / D-Pad move · Hold L2/R2 slow-mo · Options pause',
        menuHint: 'D-Pad / Stick Navigate · ✕ Select · ○ Back',
      };
    case 'generic':
      return {
        confirm: 'A',
        back: 'B',
        pause: 'Start',
        move: 'Stick / D-Pad',
        launchBanner: 'PRESS A TO LAUNCH',
        launchSub: 'Stick / D-Pad move · Hold Triggers slow-mo · Start pause',
        menuHint: 'D-Pad / Stick Navigate · A Select · B Back',
      };
    case 'keyboard':
      return {
        confirm: 'Space',
        back: 'Esc',
        pause: 'Esc / P',
        move: '← → or A/D',
        launchBanner: 'PRESS SPACE TO LAUNCH',
        launchSub: '← → or A/D move · Hold Shift slow-mo · Esc pause',
        menuHint: 'Arrows Navigate · Enter / Space Select · Esc Back',
      };
    case 'touch':
    default:
      return {
        confirm: 'Tap',
        back: 'Back',
        pause: 'Pause',
        move: 'Drag anywhere',
        launchBanner: 'TAP TO LAUNCH',
        launchSub: 'Drag anywhere to move · Hold SLOW button for bullet-time',
        menuHint: 'Tap to select',
      };
  }
}

/**
 * Full Gamepad API manager supporting Xbox, PlayStation, and generic Bluetooth
 * controllers with hot-plugging, disconnect pause notification, last-used input
 * mode tracking, analog dead zone, menu repeat navigation, and dual-rumble.
 */
export class GamepadManager {
  private activePadIndex: number | null = null;
  private activeBrand: GamepadBrand | null = null;
  private lastInputMode: InputMode = 'touch';

  private prevButtons: ButtonSnapshot = {
    confirm: false,
    back: false,
    pause: false,
    up: false,
    down: false,
    left: false,
    right: false,
  };

  private heldNavDir: NavDirection | null = null;
  private navRepeatTimerMs = 0;

  private readonly inputListeners = new Set<(mode: InputMode) => void>();
  private readonly disconnectListeners = new Set<() => void>();

  private readonly handleConnected = (ev: GamepadEvent) => {
    const pad = ev.gamepad;
    this.activePadIndex = pad.index;
    this.activeBrand = detectGamepadBrand(pad.id);
    this.setInputMode(this.activeBrand);
  };

  private readonly handleDisconnected = (ev: GamepadEvent) => {
    if (this.activePadIndex === ev.gamepad.index) {
      this.activePadIndex = null;
      this.activeBrand = null;
      this.resetPrevButtons();
      for (const cb of this.disconnectListeners) {
        cb();
      }
    }
  };

  constructor() {
    if (typeof window !== 'undefined') {
      // Default to keyboard on non-touch desktop viewports until touch or gamepad happens
      const coarse =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      this.lastInputMode = coarse ? 'touch' : 'keyboard';

      window.addEventListener('gamepadconnected', this.handleConnected);
      window.addEventListener('gamepaddisconnected', this.handleDisconnected);
    }
  }

  destroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepadconnected', this.handleConnected);
      window.removeEventListener('gamepaddisconnected', this.handleDisconnected);
    }
    this.inputListeners.clear();
    this.disconnectListeners.clear();
  }

  get inputMode(): InputMode {
    return this.lastInputMode;
  }

  getPrompts(): InputPrompts {
    return getPromptsForInputMode(this.lastInputMode);
  }

  notifyTouchUsed(): void {
    this.setInputMode('touch');
  }

  notifyKeyboardUsed(): void {
    this.setInputMode('keyboard');
  }

  onInputModeChange(listener: (mode: InputMode) => void): () => void {
    this.inputListeners.add(listener);
    return () => this.inputListeners.delete(listener);
  }

  onControllerDisconnected(listener: () => void): () => void {
    this.disconnectListeners.add(listener);
    return () => this.disconnectListeners.delete(listener);
  }

  private setInputMode(mode: InputMode): void {
    if (this.lastInputMode === mode) return;
    this.lastInputMode = mode;
    for (const cb of this.inputListeners) {
      cb(mode);
    }
  }

  private resetPrevButtons(): void {
    this.prevButtons = {
      confirm: false,
      back: false,
      pause: false,
      up: false,
      down: false,
      left: false,
      right: false,
    };
    this.heldNavDir = null;
    this.navRepeatTimerMs = 0;
  }

  private getActiveGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }

    let pads: (Gamepad | null)[];
    try {
      pads = navigator.getGamepads();
    } catch {
      return null;
    }

    if (this.activePadIndex !== null) {
      const current = pads[this.activePadIndex];
      if (current && current.connected) {
        return current;
      }
      // Hot-unplug detected via polling fallback
      this.activePadIndex = null;
      this.activeBrand = null;
      this.resetPrevButtons();
      for (const cb of this.disconnectListeners) {
        cb();
      }
    }

    // Look for any connected standard/generic controller
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (pad && pad.connected) {
        this.activePadIndex = pad.index;
        this.activeBrand = detectGamepadBrand(pad.id);
        return pad;
      }
    }

    return null;
  }

  poll(deltaMs: number): GamepadFrameState {
    const pad = this.getActiveGamepad();
    if (!pad) {
      return {
        connected: false,
        brand: null,
        moveX: 0,
        slowMoHeld: false,
        confirmPressed: false,
        backPressed: false,
        pausePressed: false,
        navDirection: null,
      };
    }

    const brand = this.activeBrand ?? detectGamepadBrand(pad.id);
    const btn = (i: number) => Boolean(pad.buttons[i]?.pressed);
    const triggerVal = (i: number): number => {
      const b = pad.buttons[i];
      if (!b) return 0;
      if (typeof b.value === 'number' && b.value > 0) return b.value;
      return b.pressed ? 1 : 0;
    };

    const axisX = pad.axes[0] ?? 0;
    const axisY = pad.axes[1] ?? 0;

    const dpadUp = btn(12);
    const dpadDown = btn(13);
    const dpadLeft = btn(14);
    const dpadRight = btn(15);

    const shapedX = shapeAnalogAxis(axisX);
    let moveX = shapedX;
    if (dpadLeft && !dpadRight) moveX = -1;
    else if (dpadRight && !dpadLeft) moveX = 1;

    // Standard Gamepad API triggers: buttons[6] = LT/L2, buttons[7] = RT/R2
    const leftTrigger = triggerVal(6);
    const rightTrigger = triggerVal(7);
    const slowMoHeld = isTriggerSlowMoHeld(leftTrigger, rightTrigger);

    const confirmDown = btn(0); // A / Cross
    const backDown = btn(1); // B / Circle
    const pauseDown = btn(9); // Start / Options

    const thresh = TUNING.gamepad.menuAxisThreshold;
    const upDown = dpadUp || axisY < -thresh;
    const downDown = dpadDown || axisY > thresh;
    const leftDown = dpadLeft || axisX < -thresh;
    const rightDown = dpadRight || axisX > thresh;

    const anyActivity =
      Math.abs(moveX) > 0.05 ||
      slowMoHeld ||
      confirmDown ||
      backDown ||
      pauseDown ||
      upDown ||
      downDown ||
      leftDown ||
      rightDown;

    if (anyActivity) {
      this.setInputMode(brand);
    }

    const confirmPressed = confirmDown && !this.prevButtons.confirm;
    const backPressed = backDown && !this.prevButtons.back;
    const pausePressed = pauseDown && !this.prevButtons.pause;

    // Determine discrete menu navigation direction with hold-to-repeat
    let currentDir: NavDirection | null = null;
    if (upDown) currentDir = 'up';
    else if (downDown) currentDir = 'down';
    else if (leftDown) currentDir = 'left';
    else if (rightDown) currentDir = 'right';

    let navDirection: NavDirection | null = null;
    if (currentDir === null) {
      this.heldNavDir = null;
      this.navRepeatTimerMs = 0;
    } else if (currentDir !== this.heldNavDir) {
      this.heldNavDir = currentDir;
      this.navRepeatTimerMs = TUNING.gamepad.menuRepeatInitialMs;
      navDirection = currentDir;
    } else {
      this.navRepeatTimerMs -= deltaMs;
      if (this.navRepeatTimerMs <= 0) {
        this.navRepeatTimerMs = TUNING.gamepad.menuRepeatRateMs;
        navDirection = currentDir;
      }
    }

    this.prevButtons = {
      confirm: confirmDown,
      back: backDown,
      pause: pauseDown,
      up: upDown,
      down: downDown,
      left: leftDown,
      right: rightDown,
    };

    return {
      connected: true,
      brand,
      moveX,
      slowMoHeld,
      confirmPressed,
      backPressed,
      pausePressed,
      navDirection,
    };
  }

  /**
   * Triggers dual-rumble on the active gamepad if supported by the browser/device.
   */
  rumble(durationMs: number, weakMagnitude: number, strongMagnitude: number): void {
    const pad = this.getActiveGamepad();
    if (!pad) return;

    const actuator = (
      pad as Gamepad & {
        vibrationActuator?: {
          playEffect?: (
            type: string,
            params: {
              duration: number;
              strongMagnitude: number;
              weakMagnitude: number;
            },
          ) => Promise<unknown>;
        };
      }
    ).vibrationActuator;

    if (actuator && typeof actuator.playEffect === 'function') {
      void actuator
        .playEffect('dual-rumble', {
          duration: durationMs,
          strongMagnitude: Math.max(0, Math.min(1, strongMagnitude)),
          weakMagnitude: Math.max(0, Math.min(1, weakMagnitude)),
        })
        .catch(() => {});
    }
  }
}
