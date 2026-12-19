import type { SharedModels } from '../../../../../api/types';

export interface KeyEdit {
  endpoint: string;
  value: string;
  remove?: boolean;
}

export interface ModelSettingsProps {
  section: 'local' | 'external';
  value: SharedModels;
  onChange: (value: SharedModels) => void;
  keyEdit?: KeyEdit;
  onKeyEdit: (edit: KeyEdit) => void;
  disabled: boolean;
}
