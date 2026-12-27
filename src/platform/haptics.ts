import { TUNING } from '../config/tuning.ts';

export type RumbleTrigger = (durationMs: number, weak: number, strong: number) => void;

/**
 * Platform-abstracted haptics + controller rumble adapter.
 * Uses the Web Vibration API on supported mobile browsers (with durations tuned
 * for linear resonant actuators like Samsung Galaxy phones) and routes dual-rumble
 * to active gamepads when connected. Structured cleanly for Capacitor Haptics later.
 */
export class HapticsEngine {
  private enabled = true;
  private rumbleFn: RumbleTrigger | null = null;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  setRumbleHandler(handler: RumbleTrigger | null): void {
    this.rumbleFn = handler;
  }

  isVibrationSupported(): boolean {
    return (
      typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
    );
  }

  private vibrate(pattern: number | readonly number[]): void {
    if (!this.enabled || !this.isVibrationSupported()) return;
    try {
      const vibrateArg: VibratePattern =
        typeof pattern === 'number' ? pattern : [...pattern];
      navigator.vibrate(vibrateArg);
    } catch {
      // Ignore browser gesture-policy / iframe sandbox restrictions on vibration
    }
  }

  private rumble(durationMs: number, weak: number, strong: number): void {
    if (!this.enabled || !this.rumbleFn) return;
    this.rumbleFn(durationMs, weak, strong);
  }

  /**
   * Direct-gesture tactile pulse (called inside a click/tap handler, e.g., enabling haptics).
   */
  testPulse(): void {
    this.vibrate(TUNING.haptics.testMs);
    this.rumble(80, 0.45, 0.25);
  }

  paddleTap(): void {
    this.vibrate(TUNING.haptics.paddleMs);
    const r = TUNING.rumble.paddle;
    this.rumble(r.durationMs, r.weak, r.strong);
  }

  recolorTap(): void {
    this.vibrate(TUNING.haptics.recolorMs);
    const r = TUNING.rumble.recolor;
    this.rumble(r.durationMs, r.weak, r.strong);
  }

  crackedBreak(): void {
    this.vibrate(TUNING.haptics.crackedMs);
    const r = TUNING.rumble.cracked;
    this.rumble(r.durationMs, r.weak, r.strong);
  }

  shatterPulse(groupSize: number): void {
    if (groupSize >= TUNING.effects.slowMoGroupThreshold) {
      this.vibrate(TUNING.haptics.shatterLargePattern);
      const r = TUNING.rumble.shatterLarge;
      this.rumble(r.durationMs, r.weak, r.strong);
    } else if (groupSize >= 5) {
      this.vibrate(TUNING.haptics.shatterMediumPattern);
      const r = TUNING.rumble.shatterMedium;
      this.rumble(r.durationMs, r.weak, r.strong);
    } else {
      this.vibrate(TUNING.haptics.shatterSmallMs);
      const r = TUNING.rumble.shatterSmall;
      this.rumble(r.durationMs, r.weak, r.strong);
    }
  }
}
