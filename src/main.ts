import Phaser from 'phaser';
import { registerSW } from 'virtual:pwa-register';
import './style.css';
import { SoundEngine } from './audio/soundEngine.ts';
import { TUNING } from './config/tuning.ts';
import { PlayScene } from './game/PlayScene.ts';
import { GamepadManager } from './input/gamepadManager.ts';
import { HapticsEngine } from './platform/haptics.ts';
import { loadSettings, saveSettings, type UserSettings } from './platform/settings.ts';
import { ScreenManager } from './ui/screenManager.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function bootGame(): Phaser.Game {
  const appRoot = document.getElementById('app');
  const parent = document.getElementById('game-root');
  if (!appRoot || !parent) {
    throw new Error('Missing #app or #game-root container.');
  }

  // Register offline-capable PWA service worker (gracefully ignored in non-SW environments)
  if ('serviceWorker' in navigator) {
    try {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      registerSW({
        immediate: true,
        onRegisteredSW(_swUrl, registration) {
          void registration?.update().catch(() => {});
        },
        onRegisterError() {
          // Silently ignore SW registration errors on restricted preview origins
        },
      });
    } catch {
      // Ignore registration issues in non-HTTPS / Capacitor local origins
    }
  }

  let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  let settings: UserSettings = loadSettings();
  const sound = new SoundEngine();
  const haptics = new HapticsEngine();
  const gamepad = new GamepadManager();

  sound.setSettings(settings.sound, settings.music);
  haptics.setEnabled(settings.haptics);
  haptics.setRumbleHandler((durationMs, weak, strong) => {
    gamepad.rumble(durationMs, weak, strong);
  });

  let screenManager!: ScreenManager;

  const playScene = new PlayScene({
    sound,
    haptics,
    gamepad,
    getSettings: () => settings,
    isMenuOpen: () => screenManager.isMenuOpen(),
    onRequestPause: (reason) => {
      screenManager.showPause(reason);
    },
    onRequestResume: () => {
      screenManager.showPlaying();
      playScene.resumeMatch();
    },
    onLevelResults: (summary) => {
      screenManager.showResults(summary);
    },
    onMenuNav: (dir) => {
      screenManager.handleNav(dir);
    },
    onMenuConfirm: () => {
      screenManager.handleConfirm();
    },
    onMenuBack: () => {
      screenManager.handleBack();
    },
  });

  screenManager = new ScreenManager(appRoot, settings, gamepad.inputMode, {
    onStartLevel: (levelId, continueRun = false) => {
      sound.unlock();
      screenManager.setCurrentContextLabel(`Level ${levelId}`);
      screenManager.showPlaying();
      playScene.startLevel(levelId, continueRun);
    },
    onStartEndless: () => {
      sound.unlock();
      screenManager.setCurrentContextLabel('Endless Mode');
      screenManager.showPlaying();
      playScene.startEndless();
    },
    onContinueSavedRun: (mode) => {
      sound.unlock();
      const label = playScene.continueSavedRun(mode);
      if (label) {
        screenManager.setCurrentContextLabel(label);
        screenManager.showPlaying();
      } else if (mode === 'endless') {
        screenManager.setCurrentContextLabel('Endless Mode');
        screenManager.showPlaying();
        playScene.startEndless();
      } else {
        screenManager.setCurrentContextLabel('Level 1');
        screenManager.showPlaying();
        playScene.startLevel(1, false);
      }
    },
    onResumeGame: () => {
      sound.unlock();
      screenManager.showPlaying();
      playScene.resumeMatch();
    },
    onRestartLevel: () => {
      sound.unlock();
      if (!playScene.isEndlessMode) {
        screenManager.setCurrentContextLabel('Level 1');
      }
      screenManager.showPlaying();
      playScene.restartCurrentLevel();
    },
    onPauseRequested: () => {
      playScene.pauseMatch('manual');
    },
    onSaveAndQuit: () => {
      playScene.saveAndLeaveToMenu();
    },
    onQuitToMenu: () => {
      playScene.leaveMatchToMenu();
    },
    onSettingsChange: (next, toggledKey) => {
      settings = next;
      saveSettings(settings);
      sound.setSettings(settings.sound, settings.music);
      haptics.setEnabled(settings.haptics);
      playScene.applySettings(settings);

      if (toggledKey === 'haptics' && settings.haptics) {
        haptics.testPulse();
      }
    },
    onUserGesture: () => {
      sound.unlock();
    },
    onRequestInstallPwa: () => {
      if (!deferredInstallPrompt) return;
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null;
      screenManager.setPwaInstallReady(false);
      void promptEvent.prompt().catch(() => {});
    },
    onSlowMoHoldChange: (held) => {
      playScene.setTouchSlowMoHeld(held);
    },
    onFireworkBurst: (pan) => {
      sound.playFireworkBurst(pan);
    },
  });

  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferredInstallPrompt = ev as BeforeInstallPromptEvent;
    screenManager.setPwaInstallReady(true);
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    screenManager.setPwaInstallReady(false);
  });

  gamepad.onInputModeChange((mode) => {
    screenManager.setInputMode(mode);
    playScene.handleInputModeChanged(mode);
  });

  gamepad.onControllerDisconnected(() => {
    playScene.handleControllerDisconnected();
  });

  // Global keyboard navigation while any menu screen is open (capture phase prevents
  // native button Enter/Space activation from double-firing into newly focused screens)
  window.addEventListener(
    'keydown',
    (ev) => {
      gamepad.notifyKeyboardUsed();
      if (!screenManager.isMenuOpen()) return;

      switch (ev.key) {
        case 'ArrowUp':
        case 'w':
        case 'W':
          ev.preventDefault();
          ev.stopPropagation();
          screenManager.handleNav('up');
          break;
        case 'ArrowDown':
        case 's':
        case 'S':
          ev.preventDefault();
          ev.stopPropagation();
          screenManager.handleNav('down');
          break;
        case 'ArrowLeft':
        case 'a':
        case 'A':
          ev.preventDefault();
          ev.stopPropagation();
          screenManager.handleNav('left');
          break;
        case 'ArrowRight':
        case 'd':
        case 'D':
          ev.preventDefault();
          ev.stopPropagation();
          screenManager.handleNav('right');
          break;
        case 'Enter':
        case ' ':
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.repeat) return;
          sound.unlock();
          screenManager.handleConfirm();
          break;
        case 'Escape':
        case 'Backspace':
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.repeat) return;
          screenManager.handleBack();
          break;
      }
    },
    true,
  );

  window.addEventListener(
    'keypress',
    (ev) => {
      if (screenManager.isMenuOpen() && (ev.key === ' ' || ev.key === 'Enter')) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    },
    true,
  );

  window.addEventListener(
    'keyup',
    (ev) => {
      if (screenManager.isMenuOpen() && (ev.key === ' ' || ev.key === 'Enter')) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    },
    true,
  );

  window.addEventListener(
    'touchstart',
    () => {
      gamepad.notifyTouchUsed();
    },
    { passive: true },
  );

  const width = Math.max(320, parent.clientWidth || window.innerWidth);
  const height = Math.max(320, parent.clientHeight || window.innerHeight);

  const config: Phaser.Types.Core.GameConfig = {
    type: Phaser.AUTO,
    parent,
    width,
    height,
    backgroundColor: `#${TUNING.colors.bgDeep.toString(16).padStart(6, '0')}`,
    antialias: true,
    roundPixels: false,
    scale: {
      mode: Phaser.Scale.RESIZE,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: '100%',
      height: '100%',
    },
    render: {
      powerPreference: 'high-performance',
    },
    scene: [playScene],
  };

  return new Phaser.Game(config);
}

bootGame();
