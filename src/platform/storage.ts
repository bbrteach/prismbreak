import {
  getTopLeaderboardScore,
  insertLeaderboardScore,
  sanitizeLeaderboardEntries,
  type LeaderboardEntry,
} from '../core/leaderboard.ts';
import {
  sanitizeSavedRunSnapshot,
  type SavedRunMode,
  type SavedRunSnapshot,
} from '../core/savedRun.ts';

const LEGACY_HIGH_SCORE_KEY = 'prismbreak:highScore:v1';
const PROGRESS_KEY = 'prismbreak:progress:v2';

export interface SavedProgress {
  bestOverallScore: number;
  levelScores: Record<number, number>;
  clearedLevels: number[];
  endlessBestScore: number;
  endlessBestWave: number;
  highestUnlockedLevel: number;
  campaignLeaderboard: LeaderboardEntry[];
  savedCampaignRun: SavedRunSnapshot | null;
  savedEndlessRun: SavedRunSnapshot | null;
}

function defaultProgress(): SavedProgress {
  let legacyBest = 0;
  try {
    const raw = window.localStorage.getItem(LEGACY_HIGH_SCORE_KEY);
    if (raw) {
      const parsed = Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        legacyBest = parsed;
      }
    }
  } catch {
    // Ignore storage errors
  }

  return {
    bestOverallScore: legacyBest,
    levelScores: legacyBest > 0 ? { 1: legacyBest } : {},
    clearedLevels: [],
    endlessBestScore: 0,
    endlessBestWave: 0,
    highestUnlockedLevel: 1,
    campaignLeaderboard: [],
    savedCampaignRun: null,
    savedEndlessRun: null,
  };
}

export function loadProgress(): SavedProgress {
  const fallback = defaultProgress();
  try {
    const raw = window.localStorage.getItem(PROGRESS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SavedProgress>;
    const campaignLeaderboard = sanitizeLeaderboardEntries(parsed.campaignLeaderboard);
    return {
      bestOverallScore: Math.max(
        fallback.bestOverallScore,
        getTopLeaderboardScore(campaignLeaderboard),
        typeof parsed.bestOverallScore === 'number' ? parsed.bestOverallScore : 0,
      ),
      levelScores:
        parsed.levelScores && typeof parsed.levelScores === 'object'
          ? { ...parsed.levelScores }
          : fallback.levelScores,
      clearedLevels: Array.isArray(parsed.clearedLevels)
        ? parsed.clearedLevels.filter((n): n is number => typeof n === 'number')
        : [],
      endlessBestScore:
        typeof parsed.endlessBestScore === 'number' ? parsed.endlessBestScore : 0,
      endlessBestWave:
        typeof parsed.endlessBestWave === 'number' ? parsed.endlessBestWave : 0,
      highestUnlockedLevel: Math.max(
        1,
        typeof parsed.highestUnlockedLevel === 'number'
          ? parsed.highestUnlockedLevel
          : 1,
      ),
      campaignLeaderboard,
      savedCampaignRun: sanitizeSavedRunSnapshot(parsed.savedCampaignRun, 'campaign'),
      savedEndlessRun: sanitizeSavedRunSnapshot(parsed.savedEndlessRun, 'endless'),
    };
  } catch {
    return fallback;
  }
}

export function saveProgress(progress: SavedProgress): void {
  try {
    window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
    window.localStorage.setItem(
      LEGACY_HIGH_SCORE_KEY,
      String(Math.floor(progress.bestOverallScore)),
    );
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function saveRunSnapshot(snapshot: SavedRunSnapshot): void {
  const sanitized = sanitizeSavedRunSnapshot(snapshot, snapshot.mode);
  if (!sanitized) return;
  const progress = loadProgress();
  if (sanitized.mode === 'campaign') {
    progress.savedCampaignRun = sanitized;
  } else {
    progress.savedEndlessRun = sanitized;
  }
  saveProgress(progress);
}

export function loadRunSnapshot(mode: SavedRunMode): SavedRunSnapshot | null {
  const progress = loadProgress();
  return mode === 'campaign' ? progress.savedCampaignRun : progress.savedEndlessRun;
}

export function clearRunSnapshot(mode: SavedRunMode): void {
  const progress = loadProgress();
  if (mode === 'campaign') {
    if (!progress.savedCampaignRun) return;
    progress.savedCampaignRun = null;
  } else {
    if (!progress.savedEndlessRun) return;
    progress.savedEndlessRun = null;
  }
  saveProgress(progress);
}

export function recordLevelScore(
  levelId: number,
  score: number,
  cleared: boolean,
  totalLevels: number,
): { progress: SavedProgress; isNewLevelBest: boolean } {
  const progress = loadProgress();
  const cleanScore = Math.max(0, Math.floor(score));
  const prevLevelBest = progress.levelScores[levelId] ?? 0;
  const isNewLevelBest = cleanScore > prevLevelBest;

  if (isNewLevelBest) {
    progress.levelScores[levelId] = cleanScore;
  }
  if (cleanScore > progress.bestOverallScore) {
    progress.bestOverallScore = cleanScore;
  }
  if (cleared) {
    if (!progress.clearedLevels.includes(levelId)) {
      progress.clearedLevels.push(levelId);
    }
    if (levelId < totalLevels) {
      progress.highestUnlockedLevel = Math.max(
        progress.highestUnlockedLevel,
        levelId + 1,
      );
    }
  }

  saveProgress(progress);
  return { progress, isNewLevelBest };
}

/**
 * Records a completed or ended campaign run's total cumulative score into the Top 5 Leaderboard.
 */
export function recordCampaignRun(
  runScore: number,
  levelReached: number,
  completed: boolean,
): {
  progress: SavedProgress;
  entries: readonly LeaderboardEntry[];
  rank: number | null;
  isNewRecord: boolean;
  entryId: string | null;
} {
  const progress = loadProgress();
  const cleanScore = Math.max(0, Math.floor(runScore));
  const inserted = insertLeaderboardScore(progress.campaignLeaderboard, {
    score: cleanScore,
    levelReached,
    completed,
  });

  progress.campaignLeaderboard = [...inserted.entries];
  if (cleanScore > progress.bestOverallScore) {
    progress.bestOverallScore = cleanScore;
  }

  saveProgress(progress);
  return {
    progress,
    entries: inserted.entries,
    rank: inserted.rank,
    isNewRecord: inserted.isNewRecord,
    entryId: inserted.entryId,
  };
}

export function loadCampaignLeaderboard(): readonly LeaderboardEntry[] {
  return loadProgress().campaignLeaderboard;
}

export function loadCampaignBestScore(): number {
  const progress = loadProgress();
  return getTopLeaderboardScore(progress.campaignLeaderboard);
}

export function recordEndlessScore(
  score: number,
  waveReached: number,
): { progress: SavedProgress; isNewBest: boolean } {
  const progress = loadProgress();
  const cleanScore = Math.max(0, Math.floor(score));
  const isNewBest = cleanScore > progress.endlessBestScore;

  if (isNewBest) {
    progress.endlessBestScore = cleanScore;
  }
  if (waveReached > progress.endlessBestWave) {
    progress.endlessBestWave = waveReached;
  }
  if (cleanScore > progress.bestOverallScore) {
    progress.bestOverallScore = cleanScore;
  }

  saveProgress(progress);
  return { progress, isNewBest };
}

export function loadHighScore(levelId?: number): number {
  const progress = loadProgress();
  if (levelId !== undefined) {
    return progress.levelScores[levelId] ?? 0;
  }
  return progress.bestOverallScore;
}
