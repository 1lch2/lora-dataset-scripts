import type { RatingTag, TaggingEvidence } from '../../api/types';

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
