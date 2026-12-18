import type { RatingTag, TaggingEvidence } from '../../api/types';

export type TagSort = 'confidence' | 'alpha' | 'count';
export type TagSortOrder = 'desc' | 'asc';

export interface TagSorting {
  sort: TagSort;
  order: TagSortOrder;
}

export interface PreviewTag {
  name: string;
  score?: number;
  count: number;
}

export interface TaggingSample {
  key: string;
  source: string;
  candidate: string;
  name: string;
  tags: string[];
  evidence?: TaggingEvidence;
  ratingTags: RatingTag[];
  removed: string[];
  image: string;
}
