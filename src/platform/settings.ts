export interface UserSettings {
  sound: boolean;
  music: boolean;
  haptics: boolean;
  screenShake: boolean;
  reducedMotion: boolean;
  colorblindMode: boolean;
}

const SETTINGS_KEY = 'prismbreak:settings:v1';

function detectSystemReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

export function getDefaultSettings(): UserSettings {
  return {
    sound: true,
    music: true,
    haptics: true,
    screenShake: true,
    reducedMotion: detectSystemReducedMotion(),
    colorblindMode: false,
  };
}

export function loadSettings(): UserSettings {
  const defaults = getDefaultSettings();
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return {
      sound: typeof parsed.sound === 'boolean' ? parsed.sound : defaults.sound,
      music: typeof parsed.music === 'boolean' ? parsed.music : defaults.music,
      haptics: typeof parsed.haptics === 'boolean' ? parsed.haptics : defaults.haptics,
      screenShake:
        typeof parsed.screenShake === 'boolean' ? parsed.screenShake : defaults.screenShake,
      reducedMotion:
        typeof parsed.reducedMotion === 'boolean'
          ? parsed.reducedMotion
          : defaults.reducedMotion,
      colorblindMode:
        typeof parsed.colorblindMode === 'boolean'
          ? parsed.colorblindMode
          : defaults.colorblindMode,
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private mode failures
  }
}
