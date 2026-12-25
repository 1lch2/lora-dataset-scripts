import type {
  TagAuditExternalFilter,
  TagImage,
  TagAuditCostumeDescriptionModelOptions,
  TagAuditOptions,
} from '../../../../api/types';

type CheckSettings = Required<
  Pick<
    TagAuditOptions,
    | 'visual'
    | 'sam3Enabled'
    | 'actionAudit'
    | 'sam3BatchSize'
    | 'manageLmStudio'
    | 'concurrency'
    | 'externalConcurrency'
  >
>;

export interface AuditSettingsProps {
  options: TagAuditOptions & CheckSettings;
  costumeDescriptionModel?: TagAuditCostumeDescriptionModelOptions | null;
  externalFilter?: TagAuditExternalFilter;
  samples: TagImage[];
  forbidden: string;
  disabled: boolean;
  unloadingForge: boolean;
  onOptionsChange: (changes: Partial<CheckSettings>) => void;
  onSaveFilter: (rules?: TagAuditExternalFilter) => void;
  onForbiddenChange: (value: string) => void;
  onUnloadForge: () => void;
}
