import type { CSSProperties } from 'react';
import type { PreviewTag, TagSort, TagSortOrder } from './types';

export function scoreStyle(score: number): CSSProperties {
  return { '--score-tint': `${score * 100}%` } as CSSProperties;
}

export function sortTags(tags: PreviewTag[], sort: TagSort, order: TagSortOrder) {
  return [...tags].sort((a, b) => {
    const alphabetical = a.name.localeCompare(b.name, 'en');
    let difference = sort === 'count' ? a.count - b.count : alphabetical;
    if (sort === 'confidence' && a.score !== b.score) {
      if (a.score === undefined) return 1;
      if (b.score === undefined) return -1;
      difference = a.score - b.score;
    }
    return (order === 'desc' ? -difference : difference) || alphabetical;
  });
}
