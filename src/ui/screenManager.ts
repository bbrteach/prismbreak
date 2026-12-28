import { getSwatch, TUNING } from '../config/tuning.ts';
import type { LeaderboardEntry } from '../core/leaderboard.ts';
import type { SavedRunMode } from '../core/savedRun.ts';
import type { InputMode, NavDirection } from '../input/gamepadManager.ts';
import { getPromptsForInputMode } from '../input/gamepadManager.ts';
import {
  getLevelRoster,
  getNextAvailableLevelId,
  getSamplePaletteIndices,
  TOTAL_CAMPAIGN_LEVELS,
} from '../levels/levelRoster.ts';
import type { UserSettings } from '../platform/settings.ts';
import {
  loadCampaignLeaderboard,
  loadEndlessLeaderboard,
  loadProgress,
  resetLeaderboards,
} from '../platform/storage.ts';
import { FireworksOverlay } from './fireworksOverlay.ts';
import { MenuNavigator } from './menuNavigator.ts';

export type ScreenId =
  | 'title'
  | 'levelSelect'
  | 'leaderboard'
  | 'playing'
  | 'pause'
  | 'results'
  | 'settings';

export type PauseReason = 'manual' | 'focus' | 'rotate' | 'controller';

export interface ResultsSummary {
  readonly won: boolean;
  readonly isEndless: boolean;
  readonly waveReached?: number;
  readonly levelId: number;
  readonly levelName: string;
  readonly score: number;
  readonly runScore?: number;
  readonly levelBest: number;
  readonly isNewBest: boolean;
  readonly livesRemaining: number;
  readonly bonusBallAwarded?: boolean;
  readonly levelsUntilNextBonusBall?: number;
  readonly campaignComplete?: boolean;
  readonly leaderboardRank?: number | null;
  readonly leaderboardEntryId?: string | null;
}

export interface ScreenManagerCallbacks {
  readonly onStartLevel: (levelId: number, continueRun?: boolean) => void;
  readonly onStartEndless: () => void;
  readonly onContinueSavedRun: (mode: SavedRunMode) => void;
  readonly onResumeGame: () => void;
  readonly onRestartLevel: () => void;
  readonly onPauseRequested: () => void;
  readonly onSaveAndQuit: () => void;
  readonly onQuitToMenu: () => void;
  readonly onSettingsChange: (next: UserSettings, toggledKey: keyof UserSettings) => void;
  readonly onUserGesture: () => void;
  readonly onRequestInstallPwa?: () => void;
  readonly onSlowMoHoldChange?: (held: boolean) => void;
  readonly onFireworkBurst?: (pan: number) => void;
}

interface ToggleSpec {
  readonly key: keyof UserSettings;
  readonly label: string;
  readonly hint: string;
}

const SETTINGS_TOGGLES: readonly ToggleSpec[] = [
  { key: 'sound', label: 'Sound Effects', hint: 'Recolor chimes, shatter scales & bass' },
  { key: 'music', label: 'Ambient Music', hint: 'Soft generative dark-synth bed' },
  { key: 'haptics', label: 'Haptics & Rumble', hint: 'Phone taps & controller vibration' },
  { key: 'screenShake', label: 'Screen Shake', hint: 'Camera impact punch on shatters' },
  { key: 'reducedMotion', label: 'Reduced Motion', hint: 'Calmer bursts, no shake or slow-mo' },
  { key: 'colorblindMode', label: 'Colorblind Symbols', hint: 'High-contrast bold brick icons' },
];

/**
 * Manages all 6 Prismbreak screens (Title, Level Select, Game HUD pause trigger,
 * Pause, Results, Settings) with full Touch, Keyboard, Mouse, and Gamepad navigation,
 * all 10 campaign levels, Endless Mode, and optional PWA install action.
 */
export class ScreenManager {
  private readonly mount: HTMLElement;
  private readonly callbacks: ScreenManagerCallbacks;
  private readonly navigator = new MenuNavigator();

  private screen: ScreenId = 'title';
  private settingsReturnScreen: 'title' | 'pause' | 'playing' = 'title';
  private settings: UserSettings;
  private inputMode: InputMode = 'touch';
  private currentLabel = 'Level 1';
  private pauseReason: PauseReason = 'manual';
  private lastResults: ResultsSummary | null = null;
  private lastTransitionAt = 0;
  private pwaInstallReady = false;
  private slowMoButtonHeld = false;
  private fireworks: FireworksOverlay | null = null;
  private leaderboardTab: 'campaign' | 'endless' = 'campaign';
  private confirmResetLeaderboards = false;

  private readonly overlayLayer: HTMLDivElement;
  private readonly hudSlowBtn: HTMLButtonElement;
  private readonly hudPauseBtn: HTMLButtonElement;

  constructor(
    mount: HTMLElement,
    initialSettings: UserSettings,
    initialInputMode: InputMode,
    callbacks: ScreenManagerCallbacks,
  ) {
    this.mount = mount;
    this.settings = { ...initialSettings };
    this.inputMode = initialInputMode;
    this.callbacks = callbacks;

    this.hudSlowBtn = document.createElement('button');
    this.hudSlowBtn.type = 'button';
    this.hudSlowBtn.className = 'pb-hud-slow-btn';
    this.hudSlowBtn.setAttribute('aria-label', 'Hold for slow motion');
    this.hudSlowBtn.title = 'Hold for slow motion (or Shift / LT / RT)';
    this.hudSlowBtn.innerHTML = `
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="13" r="8"></circle>
        <polyline points="12 9 12 13 15 15"></polyline>
        <line x1="9" y1="2" x2="15" y2="2"></line>
      </svg>
      <span>SLOW</span>
    `;
    const releaseSlowMo = () => {
      if (!this.slowMoButtonHeld) return;
      this.slowMoButtonHeld = false;
      this.hudSlowBtn.classList.remove('is-held');
      this.callbacks.onSlowMoHoldChange?.(false);
    };
    this.hudSlowBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.callbacks.onUserGesture();
      try {
        this.hudSlowBtn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture isn't supported for synthetic events
      }
      if (!this.slowMoButtonHeld) {
        this.slowMoButtonHeld = true;
        this.hudSlowBtn.classList.add('is-held');
        this.callbacks.onSlowMoHoldChange?.(true);
      }
    });
    this.hudSlowBtn.addEventListener('pointerup', (e) => {
      e.stopPropagation();
      releaseSlowMo();
    });
    this.hudSlowBtn.addEventListener('pointercancel', releaseSlowMo);
    this.hudSlowBtn.addEventListener('lostpointercapture', releaseSlowMo);
    this.hudSlowBtn.addEventListener('blur', releaseSlowMo);

    this.hudPauseBtn = document.createElement('button');
    this.hudPauseBtn.type = 'button';
    this.hudPauseBtn.className = 'pb-hud-pause-btn';
    this.hudPauseBtn.setAttribute('aria-label', 'Pause game');
    this.hudPauseBtn.title = 'Pause';
    this.hudPauseBtn.innerHTML = `
      <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
        <rect x="6" y="5" width="4" height="14" rx="1.5"></rect>
        <rect x="14" y="5" width="4" height="14" rx="1.5"></rect>
      </svg>
    `;
    this.hudPauseBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.hudPauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      releaseSlowMo();
      this.callbacks.onUserGesture();
      this.callbacks.onPauseRequested();
    });

    this.overlayLayer = document.createElement('div');
    this.overlayLayer.className = 'pb-screen-layer';
    this.overlayLayer.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.callbacks.onUserGesture();
    });

    this.mount.append(this.hudSlowBtn, this.hudPauseBtn, this.overlayLayer);
    this.showTitle();
  }

  private setPlayingHudVisible(visible: boolean): void {
    this.hudPauseBtn.hidden = !visible;
    this.hudSlowBtn.hidden = !visible;
    if (!visible && this.slowMoButtonHeld) {
      this.slowMoButtonHeld = false;
      this.hudSlowBtn.classList.remove('is-held');
      this.callbacks.onSlowMoHoldChange?.(false);
    }
  }

  get activeScreen(): ScreenId {
    return this.screen;
  }

  isMenuOpen(): boolean {
    return this.screen !== 'playing';
  }

  setPwaInstallReady(ready: boolean): void {
    this.pwaInstallReady = ready;
    if (this.screen === 'title') {
      this.renderCurrentScreen();
    }
  }

  setInputMode(mode: InputMode): void {
    if (this.inputMode === mode) return;
    this.inputMode = mode;
    const footer = this.overlayLayer.querySelector<HTMLElement>('.pb-prompt-footer');
    if (footer) {
      footer.textContent = getPromptsForInputMode(mode).menuHint;
    }
  }

  setCurrentContextLabel(label: string): void {
    this.currentLabel = label;
  }

  showTitle(): void {
    this.screen = 'title';
    this.setPlayingHudVisible(false);
    this.renderCurrentScreen();
  }

  showLevelSelect(): void {
    this.screen = 'levelSelect';
    this.setPlayingHudVisible(false);
    this.renderCurrentScreen();
  }

  private stopFireworks(): void {
    if (this.fireworks) {
      this.fireworks.destroy();
      this.fireworks = null;
    }
  }

  showPlaying(): void {
    this.stopFireworks();
    this.screen = 'playing';
    this.overlayLayer.hidden = true;
    this.overlayLayer.innerHTML = '';
    this.navigator.setContainer(null);
    this.setPlayingHudVisible(true);
  }

  showPause(reason: PauseReason): void {
    this.screen = 'pause';
    this.pauseReason = reason;
    this.setPlayingHudVisible(false);
    this.renderCurrentScreen();
  }

  showResults(summary: ResultsSummary): void {
    this.screen = 'results';
    this.lastResults = summary;
    this.setPlayingHudVisible(false);
    this.renderCurrentScreen();
  }

  showSettings(returnTo: 'title' | 'pause' | 'playing'): void {
    this.settingsReturnScreen = returnTo;
    this.screen = 'settings';
    this.setPlayingHudVisible(false);
    this.renderCurrentScreen();
  }

  showLeaderboard(tab?: 'campaign' | 'endless'): void {
    if (tab) {
      this.leaderboardTab = tab;
    }
    this.confirmResetLeaderboards = false;
    this.screen = 'leaderboard';
    this.setPlayingHudVisible(false);
    this.renderCurrentScreen();
  }

  handleNav(dir: NavDirection): void {
    if (!this.isMenuOpen()) return;
    this.navigator.move(dir);
  }

  handleConfirm(): void {
    if (!this.isMenuOpen()) return;
    if (performance.now() - this.lastTransitionAt < 120) return;
    this.navigator.confirm();
  }

  handleBack(): void {
    if (!this.isMenuOpen()) return;
    if (performance.now() - this.lastTransitionAt < 120) return;
    if (this.screen === 'levelSelect' || this.screen === 'leaderboard') {
      this.showTitle();
    } else if (this.screen === 'settings') {
      if (this.settingsReturnScreen === 'pause') {
        this.showPause(this.pauseReason);
      } else if (this.settingsReturnScreen === 'playing') {
        this.callbacks.onResumeGame();
      } else {
        this.showTitle();
      }
    } else if (this.screen === 'pause') {
      this.callbacks.onResumeGame();
    } else if (this.screen === 'results') {
      this.showTitle();
    }
  }

  private renderCurrentScreen(): void {
    this.stopFireworks();
    if (this.screen !== 'leaderboard') {
      this.confirmResetLeaderboards = false;
    }
    this.lastTransitionAt = performance.now();
    this.overlayLayer.hidden = false;
    this.overlayLayer.innerHTML = '';

    switch (this.screen) {
      case 'title':
        this.renderTitle();
        break;
      case 'levelSelect':
        this.renderLevelSelect();
        break;
      case 'leaderboard':
        this.renderLeaderboard();
        break;
      case 'pause':
        this.renderPause();
        break;
      case 'results':
        this.renderResults();
        break;
      case 'settings':
        this.renderSettings();
        break;
      case 'playing':
        this.showPlaying();
        return;
    }

    const items = this.navigator.getItems();
    for (const el of items) {
      el.addEventListener('pointerenter', () => {
        this.navigator.focusElement(el, false);
      });
    }
  }

  private createPromptFooter(): HTMLDivElement {
    const footer = document.createElement('div');
    footer.className = 'pb-prompt-footer';
    footer.textContent = getPromptsForInputMode(this.inputMode).menuHint;
    return footer;
  }

  private createLeaderboardList(
    entries: readonly LeaderboardEntry[],
    highlightEntryId: string | null = null,
    compact: boolean = false,
    mode: 'campaign' | 'endless' = 'campaign',
  ): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = compact ? 'pb-lb-list is-compact' : 'pb-lb-list';

    const maxSlots = TUNING.rules.leaderboardSize;
    for (let i = 0; i < maxSlots; i++) {
      const rank = i + 1;
      const entry = entries[i] ?? null;
      const row = document.createElement('div');
      const isCurrent = Boolean(entry && highlightEntryId && entry.id === highlightEntryId);
      row.className = [
        'pb-lb-row',
        `is-rank-${rank}`,
        entry ? '' : 'is-empty',
        isCurrent ? 'is-current' : '',
      ]
        .filter(Boolean)
        .join(' ');

      if (entry) {
        const stageText =
          mode === 'endless'
            ? `WAVE ${entry.levelReached}`
            : entry.completed
              ? '★ ALL 10'
              : `LVL ${entry.levelReached}`;
        const stageClass =
          mode === 'endless'
            ? 'pb-lb-stage is-endless-wave'
            : entry.completed
              ? 'pb-lb-stage is-cleared'
              : 'pb-lb-stage';
        const youTag = isCurrent ? '<span class="pb-lb-you">NEW</span>' : '';
        row.innerHTML = `
          <span class="pb-lb-rank">#${rank}</span>
          <span class="pb-lb-score">${entry.score.toLocaleString()}${youTag}</span>
          <span class="${stageClass}">${stageText}</span>
        `;
      } else {
        row.innerHTML = `
          <span class="pb-lb-rank">#${rank}</span>
          <span class="pb-lb-score">—</span>
          <span class="pb-lb-stage is-placeholder">OPEN</span>
        `;
      }
      wrap.appendChild(row);
    }

    return wrap;
  }

  private renderTitle(): void {
    const progress = loadProgress();
    const card = document.createElement('div');
    card.className = 'pb-screen-card pb-title-card';

    const emblem = document.createElement('div');
    emblem.className = 'pb-title-emblem';
    emblem.innerHTML = `
      <svg viewBox="0 0 64 64" width="46" height="46" aria-hidden="true">
        <defs>
          <linearGradient id="pbTitlePrism" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#1ee3ff" />
            <stop offset="50%" stop-color="#a96bff" />
            <stop offset="100%" stop-color="#ff3b9a" />
          </linearGradient>
        </defs>
        <polygon points="32,6 56,52 8,52" fill="url(#pbTitlePrism)" opacity="0.95" />
        <polygon points="32,14 48,47 16,47" fill="#ffffff" opacity="0.22" />
        <circle cx="32" cy="37" r="5" fill="#ffffff" />
      </svg>
    `;

    const heading = document.createElement('h1');
    heading.className = 'pb-title-logo';
    heading.textContent = TUNING.game.title.toUpperCase();

    const tagline = document.createElement('p');
    tagline.className = 'pb-title-tagline';
    tagline.textContent =
      'Prime matching groups · Chain hits for ×N combo · Match ball color for +50%';

    const topCampaign = progress.campaignLeaderboard[0]?.score ?? 0;
    const topEndless = Math.max(
      progress.endlessBestScore,
      progress.endlessLeaderboard[0]?.score ?? 0,
    );
    const bestPill = document.createElement('div');
    bestPill.className = 'pb-best-pill';
    bestPill.textContent =
      topCampaign > 0 && topEndless > 0
        ? `CAMPAIGN #1 · ${topCampaign.toLocaleString()}  |  ENDLESS #1 · ${topEndless.toLocaleString()}`
        : topCampaign > 0
          ? `CAMPAIGN #1 · ${topCampaign.toLocaleString()}`
          : topEndless > 0
            ? `ENDLESS #1 · ${topEndless.toLocaleString()}`
            : progress.bestOverallScore > 0
              ? `HIGH SCORE · ${progress.bestOverallScore.toLocaleString()}`
              : '10-LEVEL CAMPAIGN + ENDLESS MODE';

    const actions = document.createElement('div');
    actions.className = 'pb-menu-actions';

    const savedCampaign = progress.savedCampaignRun;
    const savedEndless = progress.savedEndlessRun;

    if (savedCampaign) {
      actions.append(
        this.makeButton(
          `Continue Campaign · Lvl ${savedCampaign.levelId}`,
          'pb-btn pb-btn-primary',
          () => {
            this.callbacks.onContinueSavedRun('campaign');
          },
        ),
        this.makeButton('New Campaign', 'pb-btn', () => {
          this.callbacks.onStartLevel(1, false);
        }),
      );
    } else {
      actions.append(
        this.makeButton('Play Campaign', 'pb-btn pb-btn-primary', () => {
          this.callbacks.onStartLevel(1, false);
        }),
      );
    }

    if (savedEndless) {
      actions.append(
        this.makeButton(
          `Continue Endless · W${savedEndless.endlessWave}`,
          'pb-btn pb-btn-continue-endless',
          () => {
            this.callbacks.onContinueSavedRun('endless');
          },
        ),
        this.makeButton('New Endless', 'pb-btn', () => {
          this.callbacks.onStartEndless();
        }),
      );
    } else {
      actions.append(
        this.makeButton('Endless Mode', 'pb-btn', () => {
          this.callbacks.onStartEndless();
        }),
      );
    }

    const levelsBtn = this.makeButton('Level Select', 'pb-btn', () => {
      this.showLevelSelect();
    });
    const leaderboardBtn = this.makeButton('Leaderboards', 'pb-btn', () => {
      this.showLeaderboard();
    });
    const settingsBtn = this.makeButton('Settings', 'pb-btn', () => {
      this.showSettings('title');
    });

    actions.append(levelsBtn, leaderboardBtn, settingsBtn);

    if (this.pwaInstallReady && this.callbacks.onRequestInstallPwa) {
      const installBtn = this.makeButton('Install App', 'pb-btn pb-btn-ghost', () => {
        this.callbacks.onRequestInstallPwa?.();
      });
      actions.append(installBtn);
    }

    card.append(emblem, heading, tagline, bestPill, actions, this.createPromptFooter());
    this.overlayLayer.appendChild(card);
    this.navigator.setContainer(card);
  }

  private renderLeaderboard(): void {
    const progress = loadProgress();
    const campaignEntries = progress.campaignLeaderboard;
    const endlessEntries = progress.endlessLeaderboard;
    const isEndlessTab = this.leaderboardTab === 'endless';
    const activeEntries = isEndlessTab ? endlessEntries : campaignEntries;
    const hasAnyScores =
      campaignEntries.length > 0 ||
      endlessEntries.length > 0 ||
      progress.endlessBestScore > 0 ||
      progress.bestOverallScore > 0;

    const card = document.createElement('div');
    card.className = 'pb-screen-card pb-leaderboard-card';

    const header = document.createElement('div');
    header.className = 'pb-modal-header';

    const title = document.createElement('h2');
    title.className = 'pb-modal-title';
    title.textContent = 'TOP 5 LEADERBOARDS';

    const backBtn = this.makeButton('Back', 'pb-btn-close', () => {
      this.showTitle();
    });
    header.append(title, backBtn);

    const tabs = document.createElement('div');
    tabs.className = 'pb-lb-tabs';
    tabs.setAttribute('role', 'tablist');

    const campaignTabBtn = this.makeButton(
      `Campaign (${campaignEntries.length})`,
      `pb-lb-tab ${!isEndlessTab ? 'is-active' : ''}`,
      () => {
        if (this.leaderboardTab !== 'campaign' || this.confirmResetLeaderboards) {
          this.leaderboardTab = 'campaign';
          this.confirmResetLeaderboards = false;
          this.renderCurrentScreen();
        }
      },
    );
    campaignTabBtn.setAttribute('role', 'tab');
    campaignTabBtn.setAttribute('aria-selected', String(!isEndlessTab));

    const endlessTabBtn = this.makeButton(
      `Endless (${endlessEntries.length})`,
      `pb-lb-tab ${isEndlessTab ? 'is-active is-endless' : ''}`,
      () => {
        if (this.leaderboardTab !== 'endless' || this.confirmResetLeaderboards) {
          this.leaderboardTab = 'endless';
          this.confirmResetLeaderboards = false;
          this.renderCurrentScreen();
        }
      },
    );
    endlessTabBtn.setAttribute('role', 'tab');
    endlessTabBtn.setAttribute('aria-selected', String(isEndlessTab));

    tabs.append(campaignTabBtn, endlessTabBtn);

    const sub = document.createElement('p');
    sub.className = 'pb-modal-sub';
    if (isEndlessTab) {
      sub.textContent =
        activeEntries.length > 0
          ? 'Top 5 scores across infinite Endless Mode waves'
          : 'No Endless runs recorded yet — play Endless Mode to claim #1!';
    } else {
      sub.textContent =
        activeEntries.length > 0
          ? 'Top 5 cumulative scores across the 10-level campaign'
          : 'No campaign runs recorded yet — play Campaign to claim #1!';
    }

    const list = this.createLeaderboardList(
      activeEntries,
      null,
      false,
      this.leaderboardTab,
    );

    const actions = document.createElement('div');
    actions.className = 'pb-menu-actions pb-lb-actions';

    const playBtn = isEndlessTab
      ? this.makeButton('Play Endless Mode', 'pb-btn pb-btn-primary', () => {
          this.callbacks.onStartEndless();
        })
      : this.makeButton('Play Campaign', 'pb-btn pb-btn-primary', () => {
          this.callbacks.onStartLevel(1, false);
        });

    const resetBtn = this.makeButton(
      !hasAnyScores
        ? 'Leaderboards Empty'
        : this.confirmResetLeaderboards
          ? 'Confirm Reset All?'
          : 'Reset Leaderboards',
      !hasAnyScores
        ? 'pb-btn pb-btn-danger is-disabled'
        : this.confirmResetLeaderboards
          ? 'pb-btn pb-btn-danger is-confirming'
          : 'pb-btn pb-btn-danger',
      () => {
        if (!hasAnyScores) return;
        if (!this.confirmResetLeaderboards) {
          this.confirmResetLeaderboards = true;
          this.renderCurrentScreen();
          return;
        }
        resetLeaderboards('all');
        this.confirmResetLeaderboards = false;
        this.renderCurrentScreen();
      },
    );
    if (!hasAnyScores) {
      resetBtn.disabled = true;
      resetBtn.removeAttribute('data-focusable');
    }

    actions.append(playBtn, resetBtn);

    card.append(header, tabs, sub, list, actions, this.createPromptFooter());
    this.overlayLayer.appendChild(card);
    this.navigator.setContainer(
      card,
      this.confirmResetLeaderboards ? '.pb-btn-danger' : '.pb-btn-primary',
    );
  }

  private renderLevelSelect(): void {
    const progress = loadProgress();
    const roster = getLevelRoster();

    const card = document.createElement('div');
    card.className = 'pb-screen-card pb-levels-card';

    const header = document.createElement('div');
    header.className = 'pb-modal-header';

    const title = document.createElement('h2');
    title.className = 'pb-modal-title';
    title.textContent = 'SELECT LEVEL';

    const backBtn = this.makeButton('Back', 'pb-btn-close', () => {
      this.showTitle();
    });
    header.append(title, backBtn);

    const grid = document.createElement('div');
    grid.className = 'pb-level-grid';

    for (const slot of roster) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const cleared = progress.clearedLevels.includes(slot.id);
      btn.className = cleared ? 'pb-level-tile is-cleared' : 'pb-level-tile';
      btn.setAttribute('data-focusable', 'true');
      btn.addEventListener('click', () => {
        if (performance.now() - this.lastTransitionAt < 50) return;
        this.callbacks.onUserGesture();
        this.callbacks.onStartLevel(slot.id, false);
      });

      const best = progress.levelScores[slot.id] ?? 0;
      const dotsHtml = getSamplePaletteIndices(slot.colorCount)
        .map(
          (c) =>
            `<span class="pb-color-dot" style="background:${getSwatch(c).css}"></span>`,
        )
        .join('');

      const metaLabel =
        best > 0
          ? `${cleared ? '★ ' : ''}BEST ${best.toLocaleString()}`
          : cleared
            ? '★ CLEARED'
            : `${slot.colorCount} COLORS`;

      btn.innerHTML = `
        <div class="pb-level-top">
          <span class="pb-level-num">${slot.id}</span>
          <span class="pb-level-dots">${dotsHtml}</span>
        </div>
        <div class="pb-level-name">${slot.name}</div>
        <div class="pb-level-meta">${metaLabel}</div>
      `;

      grid.appendChild(btn);
    }

    // Playable Endless Mode tile!
    const endlessTile = document.createElement('button');
    endlessTile.type = 'button';
    endlessTile.className = 'pb-level-tile pb-level-endless';
    endlessTile.setAttribute('data-focusable', 'true');
    endlessTile.addEventListener('click', () => {
      if (performance.now() - this.lastTransitionAt < 50) return;
      this.callbacks.onUserGesture();
      this.callbacks.onStartEndless();
    });
    const endlessMeta =
      progress.endlessBestScore > 0
        ? `W${progress.endlessBestWave} · ${progress.endlessBestScore.toLocaleString()}`
        : 'INFINITE WAVES';
    endlessTile.innerHTML = `
      <div class="pb-level-top">
        <span class="pb-level-num">∞</span>
        <span class="pb-level-meta">ENDLESS</span>
      </div>
      <div class="pb-level-name">Endless Mode</div>
      <div class="pb-level-meta">${endlessMeta}</div>
    `;
    grid.appendChild(endlessTile);

    card.append(header, grid, this.createPromptFooter());
    this.overlayLayer.appendChild(card);
    this.navigator.setContainer(card, '.pb-level-tile');
  }

  private renderPause(): void {
    const card = document.createElement('div');
    card.className = 'pb-screen-card pb-compact-card';

    const title = document.createElement('h2');
    title.className = 'pb-modal-title pb-center-title';
    title.textContent =
      this.pauseReason === 'rotate'
        ? 'ROTATED — PAUSED'
        : this.pauseReason === 'controller'
          ? 'CONTROLLER DISCONNECTED'
          : 'PAUSED';

    const sub = document.createElement('p');
    sub.className = 'pb-modal-sub';
    sub.textContent =
      this.pauseReason === 'rotate'
        ? 'Layout adjusted without losing progress.'
        : this.pauseReason === 'controller'
          ? 'Reconnect controller or continue with touch / keyboard.'
          : this.currentLabel;

    const actions = document.createElement('div');
    actions.className = 'pb-menu-actions';

    const restartLabel =
      this.currentLabel === 'Endless Mode' ? 'Restart Endless' : 'Restart Campaign (Lvl 1)';

    actions.append(
      this.makeButton('Resume', 'pb-btn pb-btn-primary', () => {
        this.callbacks.onResumeGame();
      }),
      this.makeButton('Save & Quit', 'pb-btn pb-btn-save', () => {
        this.callbacks.onSaveAndQuit();
        this.showTitle();
      }),
      this.makeButton(restartLabel, 'pb-btn', () => {
        this.callbacks.onRestartLevel();
      }),
      this.makeButton('Settings', 'pb-btn', () => {
        this.showSettings('pause');
      }),
      this.makeButton('Level Select', 'pb-btn', () => {
        this.callbacks.onSaveAndQuit();
        this.showLevelSelect();
      }),
    );

    card.append(title, sub, actions, this.createPromptFooter());
    this.overlayLayer.appendChild(card);
    this.navigator.setContainer(card);
  }

  private renderResults(): void {
    const res = this.lastResults;
    if (!res) {
      this.showTitle();
      return;
    }

    const isCampaignComplete =
      !res.isEndless &&
      res.won &&
      (res.campaignComplete === true || res.levelId >= TOTAL_CAMPAIGN_LEVELS);

    if (isCampaignComplete) {
      this.renderCampaignCompleteCelebration(res);
      return;
    }

    const isCampaignLoss = !res.isEndless && !res.won;
    const isCampaignWin = !res.isEndless && res.won;
    const showInlineLeaderboard = isCampaignLoss || res.isEndless;
    const runTotal = Math.max(res.score, res.runScore ?? res.score);

    const card = document.createElement('div');
    card.className = showInlineLeaderboard
      ? 'pb-screen-card pb-compact-card pb-results-with-lb'
      : 'pb-screen-card pb-compact-card';

    const heading = document.createElement('h2');
    heading.className = `pb-modal-title pb-center-title ${
      res.isEndless ? 'is-endless' : res.won ? 'is-win' : 'is-loss'
    }`;
    heading.textContent = res.isEndless
      ? 'ENDLESS COMPLETE'
      : res.won
        ? 'LEVEL CLEARED'
        : 'OUT OF LIVES';

    const sub = document.createElement('p');
    sub.className = 'pb-modal-sub';
    sub.textContent = res.isEndless
      ? `Reached Wave ${res.waveReached ?? 1}`
      : res.won
        ? `Level ${res.levelId} · ${res.levelName} · Progress Autosaved`
        : `Fell on Level ${res.levelId} · ${res.levelName} — Restarting at Level 1`;

    const badgePill = (() => {
      if (isCampaignWin) {
        const pill = document.createElement('div');
        pill.className = res.bonusBallAwarded
          ? 'pb-bonus-ball-pill'
          : 'pb-bonus-ball-pill is-max';
        if (res.bonusBallAwarded) {
          pill.textContent = `+1 FREE BALL EARNED · ${res.livesRemaining}/${TUNING.rules.maxLives} BALLS`;
        } else if (res.livesRemaining >= TUNING.rules.maxLives) {
          pill.textContent = `MAX BALLS · ${res.livesRemaining}/${TUNING.rules.maxLives}`;
        } else {
          const left = res.levelsUntilNextBonusBall ?? TUNING.rules.campaignBonusBallEveryLevels;
          pill.textContent = `${left} MORE ${left === 1 ? 'LEVEL' : 'LEVELS'} FOR FREE BALL · ${res.livesRemaining}/${TUNING.rules.maxLives} BALLS`;
        }
        return pill;
      }
      if (showInlineLeaderboard && res.leaderboardRank !== null && res.leaderboardRank !== undefined) {
        const pill = document.createElement('div');
        pill.className =
          res.leaderboardRank === 1
            ? 'pb-bonus-ball-pill is-gold'
            : 'pb-bonus-ball-pill';
        pill.textContent = res.isEndless
          ? res.leaderboardRank === 1
            ? '★ NEW #1 ENDLESS HIGH SCORE!'
            : `TOP 5 ENDLESS · RANK #${res.leaderboardRank}`
          : res.leaderboardRank === 1
            ? '★ NEW #1 CAMPAIGN HIGH SCORE!'
            : `TOP 5 LEADERBOARD · RANK #${res.leaderboardRank}`;
        return pill;
      }
      return null;
    })();

    const stats = document.createElement('div');
    stats.className = 'pb-results-stats';
    if (isCampaignWin) {
      stats.innerHTML = `
        <div class="pb-stat-box">
          <span class="pb-stat-label">TOTAL SCORE</span>
          <span class="pb-stat-value is-accent">${runTotal.toLocaleString()}</span>
        </div>
        <div class="pb-stat-box">
          <span class="pb-stat-label">LEVEL ${res.levelId} PTS</span>
          <span class="pb-stat-value">+${res.score.toLocaleString()}</span>
        </div>
      `;
    } else if (isCampaignLoss) {
      stats.innerHTML = `
        <div class="pb-stat-box">
          <span class="pb-stat-label">TOTAL SCORE</span>
          <span class="pb-stat-value">${runTotal.toLocaleString()}</span>
        </div>
        <div class="pb-stat-box">
          <span class="pb-stat-label">${res.isNewBest ? 'NEW #1 BEST!' : 'CAMPAIGN #1'}</span>
          <span class="pb-stat-value ${res.isNewBest ? 'is-accent' : ''}">${res.levelBest.toLocaleString()}</span>
        </div>
      `;
    } else {
      stats.innerHTML = `
        <div class="pb-stat-box">
          <span class="pb-stat-label">SCORE</span>
          <span class="pb-stat-value">${res.score.toLocaleString()}</span>
        </div>
        <div class="pb-stat-box">
          <span class="pb-stat-label">${res.isNewBest ? 'NEW #1 BEST!' : 'ENDLESS #1'}</span>
          <span class="pb-stat-value ${res.isNewBest ? 'is-accent' : ''}">${res.levelBest.toLocaleString()}</span>
        </div>
      `;
    }

    const actions = document.createElement('div');
    actions.className = 'pb-menu-actions';

    if (res.isEndless) {
      actions.append(
        this.makeButton('Play Endless Again', 'pb-btn pb-btn-primary', () => {
          this.callbacks.onStartEndless();
        }),
      );
    } else if (res.won) {
      const nextLevelId = getNextAvailableLevelId(res.levelId);
      if (nextLevelId !== null) {
        actions.append(
          this.makeButton(`Next Level (${nextLevelId})`, 'pb-btn pb-btn-primary', () => {
            this.callbacks.onStartLevel(nextLevelId, true);
          }),
        );
      }
    } else {
      // Campaign loss: player must restart at Level 1!
      actions.append(
        this.makeButton('Restart at Level 1', 'pb-btn pb-btn-primary', () => {
          this.callbacks.onStartLevel(1, false);
        }),
      );
    }

    actions.append(
      this.makeButton('Level Select', 'pb-btn', () => {
        this.showLevelSelect();
      }),
      this.makeButton('Title Screen', 'pb-btn pb-btn-ghost', () => {
        this.showTitle();
      }),
    );

    if (showInlineLeaderboard) {
      const lbSection = document.createElement('div');
      lbSection.className = 'pb-lb-section';
      const lbHeading = document.createElement('div');
      lbHeading.className = 'pb-lb-heading';
      lbHeading.textContent = res.isEndless
        ? 'TOP 5 ENDLESS SCORES'
        : 'TOP 5 CAMPAIGN SCORES';
      lbSection.append(
        lbHeading,
        this.createLeaderboardList(
          res.isEndless ? loadEndlessLeaderboard() : loadCampaignLeaderboard(),
          res.leaderboardEntryId ?? null,
          true,
          res.isEndless ? 'endless' : 'campaign',
        ),
      );

      const body = document.createElement('div');
      body.className = 'pb-results-body';
      const leftCol = document.createElement('div');
      leftCol.className = 'pb-results-col';
      leftCol.append(stats, actions);
      body.append(leftCol, lbSection);

      if (badgePill) {
        card.append(heading, sub, badgePill, body, this.createPromptFooter());
      } else {
        card.append(heading, sub, body, this.createPromptFooter());
      }
    } else if (badgePill) {
      card.append(heading, sub, badgePill, stats, actions, this.createPromptFooter());
    } else {
      card.append(heading, sub, stats, actions, this.createPromptFooter());
    }
    this.overlayLayer.appendChild(card);
    this.navigator.setContainer(card);
  }

  private renderCampaignCompleteCelebration(res: ResultsSummary): void {
    this.fireworks = new FireworksOverlay(this.overlayLayer, {
      reducedMotion: this.settings.reducedMotion,
      onBurst: (pan) => this.callbacks.onFireworkBurst?.(pan),
    });

    const card = document.createElement('div');
    card.className = 'pb-screen-card pb-victory-card pb-results-with-lb';

    const emblem = document.createElement('div');
    emblem.className = 'pb-victory-emblem';
    emblem.innerHTML = `
      <svg viewBox="0 0 64 64" width="50" height="50" aria-hidden="true">
        <defs>
          <linearGradient id="pbTrophyGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#9bf7ff" />
            <stop offset="50%" stop-color="#ffe885" />
            <stop offset="100%" stop-color="#ff6bb8" />
          </linearGradient>
        </defs>
        <polygon points="32,4 40,22 60,24 45,37 49,56 32,46 15,56 19,37 4,24 24,22" fill="url(#pbTrophyGrad)" />
        <polygon points="32,14 37,26 49,27 40,35 42,47 32,41 22,47 24,35 15,27 27,26" fill="#ffffff" opacity="0.32" />
      </svg>
    `;

    const heading = document.createElement('h2');
    heading.className = 'pb-victory-title';
    heading.textContent = 'CAMPAIGN COMPLETE!';

    const sub = document.createElement('p');
    sub.className = 'pb-modal-sub';
    sub.textContent = `All ${TOTAL_CAMPAIGN_LEVELS} Levels Cleared · Prismbreak Mastered`;

    const rankPill =
      res.leaderboardRank !== null && res.leaderboardRank !== undefined
        ? (() => {
            const pill = document.createElement('div');
            pill.className =
              res.leaderboardRank === 1
                ? 'pb-bonus-ball-pill is-gold'
                : 'pb-bonus-ball-pill';
            pill.textContent =
              res.leaderboardRank === 1
                ? '★ NEW #1 CAMPAIGN RECORD!'
                : `TOP 5 LEADERBOARD · RANK #${res.leaderboardRank}`;
            return pill;
          })()
        : null;

    const runTotal = Math.max(res.score, res.runScore ?? res.score);
    const stats = document.createElement('div');
    stats.className = 'pb-results-stats';
    stats.innerHTML = `
      <div class="pb-stat-box">
        <span class="pb-stat-label">TOTAL SCORE</span>
        <span class="pb-stat-value is-accent">${runTotal.toLocaleString()}</span>
      </div>
      <div class="pb-stat-box">
        <span class="pb-stat-label">LEVEL 10 PTS</span>
        <span class="pb-stat-value">+${res.score.toLocaleString()}</span>
      </div>
    `;

    const actions = document.createElement('div');
    actions.className = 'pb-menu-actions';
    actions.append(
      this.makeButton('Play Endless Mode', 'pb-btn pb-btn-primary', () => {
        this.callbacks.onStartEndless();
      }),
      this.makeButton('Play Campaign Again', 'pb-btn', () => {
        this.callbacks.onStartLevel(1, false);
      }),
      this.makeButton('Level Select', 'pb-btn', () => {
        this.showLevelSelect();
      }),
      this.makeButton('Title Screen', 'pb-btn pb-btn-ghost', () => {
        this.showTitle();
      }),
    );

    const lbSection = document.createElement('div');
    lbSection.className = 'pb-lb-section';
    const lbHeading = document.createElement('div');
    lbHeading.className = 'pb-lb-heading';
    lbHeading.textContent = 'TOP 5 CAMPAIGN SCORES';
    lbSection.append(
      lbHeading,
      this.createLeaderboardList(
        loadCampaignLeaderboard(),
        res.leaderboardEntryId ?? null,
        true,
      ),
    );

    const body = document.createElement('div');
    body.className = 'pb-results-body';
    const leftCol = document.createElement('div');
    leftCol.className = 'pb-results-col';
    leftCol.append(stats, actions);
    body.append(leftCol, lbSection);

    if (rankPill) {
      card.append(emblem, heading, sub, rankPill, body, this.createPromptFooter());
    } else {
      card.append(emblem, heading, sub, body, this.createPromptFooter());
    }
    this.overlayLayer.appendChild(card);
    this.navigator.setContainer(card);
  }

  private renderSettings(): void {
    const card = document.createElement('div');
    card.className = 'pb-screen-card pb-settings-card';

    const header = document.createElement('div');
    header.className = 'pb-modal-header';

    const title = document.createElement('h2');
    title.className = 'pb-modal-title';
    title.textContent = 'SETTINGS';

    const doneBtn = this.makeButton('Done', 'pb-btn-close', () => {
      this.handleBack();
    });
    header.append(title, doneBtn);

    const list = document.createElement('div');
    list.className = 'pb-toggle-list';

    for (const spec of SETTINGS_TOGGLES) {
      const row = document.createElement('div');
      row.className = 'pb-toggle-row';

      const info = document.createElement('div');
      info.className = 'pb-toggle-info';
      const label = document.createElement('div');
      label.className = 'pb-toggle-label';
      label.textContent = spec.label;
      const hint = document.createElement('div');
      hint.className = 'pb-toggle-hint';
      hint.textContent = spec.hint;
      info.append(label, hint);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pb-switch ${this.settings[spec.key] ? 'is-on' : ''}`;
      btn.setAttribute('data-focusable', 'true');
      btn.setAttribute('role', 'switch');
      btn.setAttribute('aria-checked', String(this.settings[spec.key]));
      btn.setAttribute('aria-label', spec.label);
      btn.textContent = this.settings[spec.key] ? 'ON' : 'OFF';

      btn.addEventListener('click', () => {
        if (performance.now() - this.lastTransitionAt < 50) return;
        this.settings = {
          ...this.settings,
          [spec.key]: !this.settings[spec.key],
        };
        const active = this.settings[spec.key];
        btn.classList.toggle('is-on', active);
        btn.setAttribute('aria-checked', String(active));
        btn.textContent = active ? 'ON' : 'OFF';
        this.callbacks.onSettingsChange({ ...this.settings }, spec.key);
      });

      row.append(info, btn);
      list.appendChild(row);
    }

    card.append(header, list, this.createPromptFooter());
    this.overlayLayer.appendChild(card);
    this.navigator.setContainer(card, '.pb-switch');
  }

  private makeButton(
    label: string,
    className: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.setAttribute('data-focusable', 'true');
    btn.textContent = label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (performance.now() - this.lastTransitionAt < 50) return;
      this.callbacks.onUserGesture();
      onClick();
    });
    return btn;
  }
}
