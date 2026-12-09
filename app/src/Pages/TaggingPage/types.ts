import type { RatingTag, TaggingEvidence } from '../../api/types';

export type TagSort = 'confidence' | 'alpha';
export type TagSortOrder = 'desc' | 'asc';

export interface ScoredTag {
  name: string;
  score: number;
}

export interface ScoredSample {
  key: string;
  source: string;
  candidate: string;
  name: string;
  evidence: TaggingEvidence;
  ratingTags: RatingTag[];
  removed: string[];
  image: string;
}
