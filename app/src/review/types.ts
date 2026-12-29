import type { TagAuditReference } from '../api/types';
import type { ModelDownloadInfo } from '../App/__internal__/ModelDownloadDialog';

export type ModelCheck =
  | { scope: 'detect' }
  | { scope: 'pose'; model_cache: string }
  | { scope: 'audit'; runDir: string; retryStatus?: string; retrySample?: TagAuditReference };

export interface ModelPrompt {
  check: ModelCheck;
  info: ModelDownloadInfo;
  resolve: (ready: boolean) => void;
}

export interface TaskFailure {
  title: string;
  errors: string[];
  hint?: string;
}

export interface ReviewFields {
  search: string;
  cropStatus: string;
  hasTag: string;
  notTag: string;
  hasLogic: string;
  notLogic: string;
  tagSearch: string;
  tagSearchMode: string;
  tagSort: string;
  tagOrder: string;
  editScope: string;
  tagOperation: string;
  editTags: string;
  removalTags: string;
  oldTag: string;
  newTag: string;
  matchSearch: string;
  matchReplacement: string;
  matchMode: string;
  frequencySearch: string;
  frequencySearchMode: string;
  frequencySort: string;
  frequencyOrder: string;
  singleCaption: string;
  dropTags: string;
  scale: string;
  person: string;
}

export type FieldName = keyof ReviewFields;
export type ReviewStage = 'home' | 'crop' | 'tagging' | 'tag' | 'audit' | 'tools' | 'lora' | 'danbooru';

export interface PendingChange {
  proceed: () => void;
  allowSave: boolean;
  discardLabel?: string;
}
