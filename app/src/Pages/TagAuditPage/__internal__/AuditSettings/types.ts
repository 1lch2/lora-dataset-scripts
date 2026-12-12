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
  onSaveCostumeDescriptionModel: (
    options: TagAuditCostumeDescriptionModelOptions | null,
    externalFilter?: TagAuditExternalFilter,
    apiKey?: string,
  ) => void;
  onForbiddenChange: (value: string) => void;
  onUnloadForge: () => void;
}
