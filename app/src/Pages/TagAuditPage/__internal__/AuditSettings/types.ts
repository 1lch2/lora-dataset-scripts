import type {
  TagAuditExternalFilter,
  TagImage,
  TagAuditCostumeDescriptionModelOptions,
  TagAuditOptions,
} from '../../../../api/types';

export interface AuditSettingsProps {
  options: TagAuditOptions;
  costumeDescriptionModel?: TagAuditCostumeDescriptionModelOptions | null;
  externalFilter?: TagAuditExternalFilter;
  samples: TagImage[];
  forbidden: string;
  disabled: boolean;
  unloadingForge: boolean;
  onOptionsChange: (options: TagAuditOptions) => void;
  onConcurrencyChange: (field: 'concurrency' | 'externalConcurrency', value: number) => void;
  onSaveFilter: (rules?: TagAuditExternalFilter) => void;
  onForbiddenChange: (value: string) => void;
  onUnloadForge: () => void;
}
