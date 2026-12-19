import type { TagAuditInfo, TagAuditCostumeDescriptionModelOptions } from '../../../../../api/types';

export interface TrainingTags {
  id: string;
  source: 'working' | 'directory';
  total: number;
  images: { path: string; tags: string[]; externalBlock: string }[];
  frequencies: { tag: string; count: number }[];
  audit: Pick<TagAuditInfo, 'options' | 'costumeDescriptionModel'>;
}

export interface TriggerPanelProps {
  token: string;
  scan: TrainingTags;
  visible: boolean;
}

export type Provider = 'local' | 'external';
export type Task = 'description' | 'triggers';
export interface TriggerGroups {
  appearance: string[];
  clothing: string[];
  accessories: string[];
}

export interface ModelRequest {
  provider: Provider;
  options: TagAuditCostumeDescriptionModelOptions;
  credential?: { endpoint: string; apiKey: string };
  externalConsent?: { endpoint: string; model: string; sfwConfirmed?: boolean; textConfirmed?: boolean };
}
