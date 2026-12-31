import type { RatingTag, TaggingEvidence } from '../../api/types';

export interface TaggingSample {
  key: string;
  source: string;
  candidate: string;
  name: string;
  tagged: boolean;
  hasExistingTag: boolean;
  tags: string[];
  evidence?: TaggingEvidence;
  ratingTags: RatingTag[];
  removed: string[];
  image: string;
  thumbnail: string;
}
