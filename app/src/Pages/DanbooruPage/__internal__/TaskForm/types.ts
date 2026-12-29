import type { TaskOptions } from '../../types';

export interface TaskFormProps {
  token: string;
  suggestedSubdirectory: string;
  selectedCount: number;
  excludedCount: number;
  mode: TaskOptions['mode'];
  onModeChange: (mode: TaskOptions['mode']) => void;
  canSubmit: boolean;
  pending: boolean;
  onSubmit: (options: TaskOptions) => void;
}
