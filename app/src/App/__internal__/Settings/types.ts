import type { ReactNode } from 'react';
import type { SharedModels } from '../../../api/types';

export type SettingsSection = 'forge' | 'images' | 'tags' | 'local' | 'external' | 'proxy';

export interface SettingsProps {
  icon: ReactNode;
}

export interface SettingsValues {
  model_settings: SharedModels | null;
  forge_dir: string;
  forge_url: string;
  llm_proxy_enabled: boolean;
  llm_proxy_url: string;
  upscaler_1: string;
  upscaler_2: string;
  blend: number;
  tag_threshold: number;
  target_area: number;
  min_area: number;
  duplicate_iou: number;
  drop_tags: string[];
}

export interface SettingsInfo {
  values: SettingsValues;
  configured: boolean;
  taggerRepository: string;
  taggerModel: string;
  tagsCsv: string;
}
