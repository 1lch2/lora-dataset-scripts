import type { TaggingFilters } from '../../api/types';
import type { PreviewTag } from '../../components/TagResultList/types';
import type { TaggingSample } from './types';

export const DEFAULT_FILTERS: TaggingFilters = { wd: 0.3, pixai: 0.4, commonWd: 0.2, commonPixai: 0.2 };

export function previewSampleTags(
  { evidence, removed, tags: workingTags }: TaggingSample,
  filters: TaggingFilters,
) {
  if (!evidence) {
    const tags: PreviewTag[] = [...new Set(workingTags)].map((name) => ({ name, count: 1 }));
    return { tags, filtered: undefined };
  }
  const { wd, pixai } = evidence.scores;
  const names = new Set([...Object.keys(wd ?? {}), ...Object.keys(pixai ?? {})]);
  const tags: PreviewTag[] = [];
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
      tags.push({ name, count: 1, score: Math.max(wdScore ?? 0, pixaiScore ?? 0) });
    }
  }
  return { tags, filtered: names.size - tags.length };
}
