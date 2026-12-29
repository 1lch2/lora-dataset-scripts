import type { LoraToolsPageProps } from '../types';

export interface TagFrequency {
  name: string;
  count: number;
}

export interface TagExtractionPageProps {
  active: boolean;
  onToast: LoraToolsPageProps['onToast'];
}
