import type { CleaningImage } from '../../types';

export interface ComparisonProps {
  jobId: string;
  left: CleaningImage;
  right: CleaningImage;
}

export interface Difference {
  image: string;
  x: number;
  y: number;
  mean: number;
  peak: number;
}
