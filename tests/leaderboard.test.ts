import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard } from '../src/core/board.ts';
import {
  getTopLeaderboardScore,
  insertLeaderboardScore,
  sanitizeLeaderboardEntries,
  type LeaderboardEntry,
} from '../src/core/leaderboard.ts';
import {
  applyBrickHit,
  applyPaddleHit,
  createGameSession,
  extractSessionCarryover,
} from '../src/core/rules.ts';
import {
  loadCampaignLeaderboard,
  loadEndlessLeaderboard,
  loadProgress,
  recordCampaignRun,
  recordEndlessScore,
  resetLeaderboards,
} from '../src/platform/storage.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('Top 5 leaderboards (Campaign & Endless) & cumulative score', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const localStorage = createMemoryStorage();
    (globalThis as unknown as { window: { localStorage: Storage } }).window = {
      localStorage,
    };
  });

  afterEach(() => {
    (globalThis as unknown as { window: typeof originalWindow }).window = originalWindow;
  });

  it('keeps only the Top 5 scores sorted descending and reports exact rank', () => {
    let entries: readonly LeaderboardEntry[] = [];

    const scores = [12000, 48000, 31000, 95000, 22000, 64000, 9000];
    for (let i = 0; i < scores.length; i++) {
      const res = insertLeaderboardScore(entries, {
        id: `r${i}`,
        score: scores[i]!,
        levelReached: i + 1,
        completed: i === 3,
        timestamp: 1000 + i,
      });
      entries = res.entries;
      if (i === 3) {
        expect(res.rank).toBe(1);
        expect(res.isNewRecord).toBe(true);
      }
      if (i === 5) {
        // 64000 slots in at #2 behind 95000
        expect(res.rank).toBe(2);
        expect(res.isNewRecord).toBe(false);
      }
      if (i === 6) {
        // 9000 fails to beat #5 (22000)
        expect(res.rank).toBeNull();
        expect(res.isNewRecord).toBe(false);
        expect(res.entryId).toBeNull();
      }
    }

    expect(entries).toHaveLength(5);
    expect(entries.map((e) => e.score)).toEqual([95000, 64000, 48000, 31000, 22000]);
    expect(getTopLeaderboardScore(entries)).toBe(95000);
    expect(entries[0]?.completed).toBe(true);
  });

  it('ignores zero or negative scores and sanitizes corrupted persisted entries', () => {
    const emptyRes = insertLeaderboardScore([], {
      score: 0,
      levelReached: 1,
      completed: false,
    });
    expect(emptyRes.entries).toEqual([]);
    expect(emptyRes.rank).toBeNull();

    const cleaned = sanitizeLeaderboardEntries([
      null,
      { score: -50, levelReached: 2 },
      { score: 'bad' },
      { id: 'a', score: 30000, levelReached: 4, completed: false, timestamp: 10 },
      { id: 'b', score: 30000, levelReached: 10, completed: true, timestamp: 20 },
    ]);
    expect(cleaned).toHaveLength(2);
    // Completed run wins tie-break at equal score
    expect(cleaned[0]?.id).toBe('b');
    expect(cleaned[1]?.id).toBe('a');
  });

  it('persists cumulative campaign total score across multiple consecutive levels', () => {
    // Level 1: prime (hit 1 -> 2x), bounce paddle (-> 1x), shatter 3 non-matching bricks -> 3,000 pts
    const s1 = createGameSession(createBoard([[1, 1, 1]], 4), () => 0.1, [0, 0, 3]);
    applyBrickHit(s1, 0, 0);
    applyPaddleHit(s1, () => 0.1);
    applyBrickHit(s1, 0, 0);
    expect(s1.score).toBe(3000);
    expect(s1.runScore).toBe(3000);

    // Level 2 carryover: level score resets to 0 while total runScore persists at 3,000
    const s2 = createGameSession(
      createBoard([[2, 2, 2, 2]], 4),
      () => 0.1,
      [2, 2, 1],
      extractSessionCarryover(s1, false),
    );
    expect(s2.score).toBe(0);
    expect(s2.runScore).toBe(3000);

    // Prime then paddle bounce then shatter 4 matching bricks -> 6,000 * 1.5 = 9,000 pts -> total = 12,000
    applyBrickHit(s2, 0, 0);
    applyPaddleHit(s2, () => 0.1);
    applyBrickHit(s2, 0, 0);
    expect(s2.score).toBe(9000);
    expect(s2.runScore).toBe(12000);

    // Level 3 carryover: total runScore carries 12,000 forward; prime+shatter without paddle bounce -> 2x (6,000)
    const s3 = createGameSession(
      createBoard([[0, 0, 0]], 4),
      () => 0.1,
      [1, 2, 3],
      extractSessionCarryover(s2, false),
    );
    expect(s3.runScore).toBe(12000);
    applyBrickHit(s3, 0, 0);
    applyBrickHit(s3, 0, 0);
    expect(s3.runScore).toBe(18000);
  });

  it('records Top 5 Endless leaderboard scores and resets Campaign & Endless leaderboards cleanly', () => {
    recordCampaignRun(45000, 6, false);
    recordCampaignRun(120000, 10, true);

    const e1 = recordEndlessScore(32000, 3);
    expect(e1.rank).toBe(1);
    expect(e1.isNewRecord).toBe(true);

    const e2 = recordEndlessScore(88000, 7);
    expect(e2.rank).toBe(1);
    expect(e2.isNewRecord).toBe(true);

    const e3 = recordEndlessScore(51000, 5);
    expect(e3.rank).toBe(2);

    const endlessList = loadEndlessLeaderboard();
    expect(endlessList).toHaveLength(3);
    expect(endlessList.map((e) => e.score)).toEqual([88000, 51000, 32000]);
    expect(endlessList[0]?.levelReached).toBe(7);

    // Resetting all clears both Campaign and Endless leaderboards and cached bests
    resetLeaderboards('all');
    expect(loadCampaignLeaderboard()).toEqual([]);
    expect(loadEndlessLeaderboard()).toEqual([]);
    const afterReset = loadProgress();
    expect(afterReset.endlessBestScore).toBe(0);
    expect(afterReset.endlessBestWave).toBe(0);
    expect(afterReset.bestOverallScore).toBe(0);
  });
});
