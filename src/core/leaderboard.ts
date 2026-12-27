import { TUNING } from '../config/tuning.ts';

export interface LeaderboardEntry {
  readonly id: string;
  readonly score: number;
  readonly levelReached: number;
  readonly completed: boolean;
  readonly timestamp: number;
}

export interface LeaderboardCandidate {
  readonly score: number;
  readonly levelReached: number;
  readonly completed: boolean;
  readonly timestamp?: number;
  readonly id?: string;
}

export interface LeaderboardInsertResult {
  readonly entries: readonly LeaderboardEntry[];
  readonly rank: number | null;
  readonly isNewRecord: boolean;
  readonly entryId: string | null;
}

function compareEntries(a: LeaderboardEntry, b: LeaderboardEntry): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.completed !== b.completed) return a.completed ? -1 : 1;
  if (b.levelReached !== a.levelReached) return b.levelReached - a.levelReached;
  return a.timestamp - b.timestamp;
}

/**
 * Validates, sorts, and trims persisted leaderboard entries to the Top N (default 5).
 */
export function sanitizeLeaderboardEntries(
  raw: unknown,
  maxEntries: number = TUNING.rules.leaderboardSize,
): LeaderboardEntry[] {
  if (!Array.isArray(raw)) return [];
  const limit = Math.max(1, Math.floor(maxEntries));
  const valid: LeaderboardEntry[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const score = typeof rec.score === 'number' && Number.isFinite(rec.score) ? Math.floor(rec.score) : 0;
    if (score <= 0) continue;

    const levelReached =
      typeof rec.levelReached === 'number' && Number.isFinite(rec.levelReached)
        ? Math.max(1, Math.floor(rec.levelReached))
        : 1;
    const completed = Boolean(rec.completed);
    const timestamp =
      typeof rec.timestamp === 'number' && Number.isFinite(rec.timestamp)
        ? Math.floor(rec.timestamp)
        : i;
    const id =
      typeof rec.id === 'string' && rec.id.length > 0
        ? rec.id
        : `run-${timestamp}-${score}-${i}`;

    valid.push({ id, score, levelReached, completed, timestamp });
  }

  return valid.sort(compareEntries).slice(0, limit);
}

/**
 * Inserts a finished campaign run into the Top N leaderboard (default 5).
 * Runs with score <= 0 do not qualify.
 * Returns the updated sorted list, 1-based rank if placed (or null), and whether it's #1.
 */
export function insertLeaderboardScore(
  current: readonly LeaderboardEntry[],
  candidate: LeaderboardCandidate,
  maxEntries: number = TUNING.rules.leaderboardSize,
): LeaderboardInsertResult {
  const limit = Math.max(1, Math.floor(maxEntries));
  const cleanScore = Math.max(0, Math.floor(candidate.score));
  const existing = sanitizeLeaderboardEntries(current, limit);

  if (cleanScore <= 0) {
    return {
      entries: existing,
      rank: null,
      isNewRecord: false,
      entryId: null,
    };
  }

  const timestamp =
    candidate.timestamp !== undefined && Number.isFinite(candidate.timestamp)
      ? Math.floor(candidate.timestamp)
      : Date.now();
  const id =
    candidate.id ??
    `run-${timestamp}-${cleanScore}-${Math.random().toString(36).slice(2, 7)}`;

  const entry: LeaderboardEntry = {
    id,
    score: cleanScore,
    levelReached: Math.max(1, Math.floor(candidate.levelReached)),
    completed: Boolean(candidate.completed),
    timestamp,
  };

  const merged = [...existing, entry].sort(compareEntries).slice(0, limit);
  const index = merged.findIndex((e) => e.id === entry.id);
  const rank = index >= 0 ? index + 1 : null;

  return {
    entries: merged,
    rank,
    isNewRecord: rank === 1,
    entryId: rank !== null ? entry.id : null,
  };
}

/**
 * Returns the #1 leaderboard score, or 0 if no runs are recorded yet.
 */
export function getTopLeaderboardScore(entries: readonly LeaderboardEntry[]): number {
  return entries.length > 0 ? (entries[0]?.score ?? 0) : 0;
}
