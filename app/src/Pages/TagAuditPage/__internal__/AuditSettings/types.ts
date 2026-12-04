import type { TagAuditCostumeDescriptionModelOptions, TagAuditOptions } from '../../../../api/types';

export interface AuditSettingsProps {
  options: TagAuditOptions;
  costumeDescriptionModel?: TagAuditCostumeDescriptionModelOptions | null;
  forbidden: string;
  disabled: boolean;
  unloadingForge: boolean;
  onOptionsChange: (options: TagAuditOptions) => void;
  onSaveCostumeDescriptionModel: (
    options: TagAuditCostumeDescriptionModelOptions | null,
    apiKey?: string,
  ) => void;
  onForbiddenChange: (value: string) => void;
  onUnloadForge: () => void;
}
