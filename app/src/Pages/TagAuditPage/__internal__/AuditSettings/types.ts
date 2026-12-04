import type { TagAuditModelOptions, TagAuditOptions } from '../../../../api/types';

export interface AuditSettingsProps {
  options: TagAuditOptions;
  costumeDescriptionModel?: TagAuditModelOptions | null;
  forbidden: string;
  disabled: boolean;
  unloadingForge: boolean;
  onOptionsChange: (options: TagAuditOptions) => void;
  onSaveCostumeDescriptionModel: (options: TagAuditModelOptions | null) => void;
  onForbiddenChange: (value: string) => void;
  onUnloadForge: () => void;
}
