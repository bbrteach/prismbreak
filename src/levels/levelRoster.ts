import type { ColorIndex } from '../core/types.ts';
import { CAMPAIGN_LEVELS, type LevelDefinition } from './levels.ts';

export type { LevelDefinition };

export interface LevelSlotInfo {
  readonly id: number;
  readonly name: string;
  readonly colorCount: number;
  readonly available: boolean;
  readonly definition: LevelDefinition;
}

export const TOTAL_CAMPAIGN_LEVELS = CAMPAIGN_LEVELS.length;

export function getLevelRoster(): readonly LevelSlotInfo[] {
  return CAMPAIGN_LEVELS.map((def) => ({
    id: def.id,
    name: def.name,
    colorCount: def.colorCount,
    available: true,
    definition: def,
  }));
}

export function getLevelDefinition(levelId: number): LevelDefinition | undefined {
  return CAMPAIGN_LEVELS.find((l) => l.id === levelId);
}

export function getNextAvailableLevelId(currentLevelId: number): number | null {
  const next = CAMPAIGN_LEVELS.find((l) => l.id > currentLevelId);
  return next ? next.id : null;
}

export function getSamplePaletteIndices(colorCount: number): ColorIndex[] {
  return Array.from({ length: colorCount }, (_, i) => i);
}
