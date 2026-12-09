import type { TaggingFilters } from '../../api/types';
import type { ScoredSample, ScoredTag } from './types';

export const DEFAULT_FILTERS: TaggingFilters = { wd: 0.3, pixai: 0.4, commonWd: 0.2, commonPixai: 0.2 };

export function previewSampleTags({ evidence, removed }: ScoredSample, filters: TaggingFilters) {
  const { wd, pixai } = evidence.scores;
  const names = new Set([...Object.keys(wd ?? {}), ...Object.keys(pixai ?? {})]);
  const tags: ScoredTag[] = [];
  for (const name of names) {
    if (/^rating:[gsqe]$/i.test(name) || removed.includes(name)) continue;
    const wdScore = wd && Object.hasOwn(wd, name) ? wd[name] : undefined;
    const pixaiScore = pixai && Object.hasOwn(pixai, name) ? pixai[name] : undefined;
    const wdPasses = wdScore !== undefined && wdScore >= filters.wd;
    const pixaiPasses = pixaiScore !== undefined && pixaiScore >= filters.pixai;
    const bothPass =
      wdScore !== undefined &&
      pixaiScore !== undefined &&
      wdScore >= filters.commonWd &&
      pixaiScore >= filters.commonPixai;
    if (wdPasses || pixaiPasses || bothPass) {
      tags.push({ name, score: Math.max(wdScore ?? 0, pixaiScore ?? 0) });
    }
  }
  return { tags, filtered: names.size - tags.length };
}
