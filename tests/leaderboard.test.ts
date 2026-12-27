import { describe, expect, it } from 'vitest';
import { createBoard } from '../src/core/board.ts';
import {
  getTopLeaderboardScore,
  insertLeaderboardScore,
  sanitizeLeaderboardEntries,
  type LeaderboardEntry,
} from '../src/core/leaderboard.ts';
import {
  applyBrickHit,
  createGameSession,
  extractSessionCarryover,
} from '../src/core/rules.ts';

describe('Top 5 campaign leaderboard & cumulative campaign score', () => {
  it('keeps only the Top 5 scores sorted descending and reports exact rank', () => {
    let entries: readonly LeaderboardEntry[] = [];

    const scores = [1200, 4800, 3100, 9500, 2200, 6400, 900];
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
        // 6400 slots in at #2 behind 9500
        expect(res.rank).toBe(2);
        expect(res.isNewRecord).toBe(false);
      }
      if (i === 6) {
        // 900 fails to beat #5 (2200)
        expect(res.rank).toBeNull();
        expect(res.isNewRecord).toBe(false);
        expect(res.entryId).toBeNull();
      }
    }

    expect(entries).toHaveLength(5);
    expect(entries.map((e) => e.score)).toEqual([9500, 6400, 4800, 3100, 2200]);
    expect(getTopLeaderboardScore(entries)).toBe(9500);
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
      { id: 'a', score: 3000, levelReached: 4, completed: false, timestamp: 10 },
      { id: 'b', score: 3000, levelReached: 10, completed: true, timestamp: 20 },
    ]);
    expect(cleaned).toHaveLength(2);
    // Completed run wins tie-break at equal score
    expect(cleaned[0]?.id).toBe('b');
    expect(cleaned[1]?.id).toBe('a');
  });

  it('persists cumulative campaign total score across multiple consecutive levels', () => {
    // Level 1: shatter 3 non-matching bricks -> 300 pts
    const s1 = createGameSession(createBoard([[1, 1, 1]], 4), () => 0.1, [0, 2, 3]);
    applyBrickHit(s1, 0, 0);
    expect(s1.score).toBe(300);
    expect(s1.runScore).toBe(300);

    // Level 2 carryover: level score resets to 0 while total runScore persists at 300
    const s2 = createGameSession(
      createBoard([[2, 2, 2, 2]], 4),
      () => 0.1,
      [2, 0, 1],
      extractSessionCarryover(s1, false),
    );
    expect(s2.score).toBe(0);
    expect(s2.runScore).toBe(300);

    // Shatter 4 matching bricks -> 600 * 1.5 = 900 pts -> cumulative total = 1200
    applyBrickHit(s2, 0, 0);
    expect(s2.score).toBe(900);
    expect(s2.runScore).toBe(1200);

    // Level 3 carryover: total runScore carries 1200 forward
    const s3 = createGameSession(
      createBoard([[0, 0, 0]], 4),
      () => 0.1,
      [1, 2, 3],
      extractSessionCarryover(s2, false),
    );
    expect(s3.runScore).toBe(1200);
    applyBrickHit(s3, 0, 0);
    expect(s3.runScore).toBe(1500);
  });
});
