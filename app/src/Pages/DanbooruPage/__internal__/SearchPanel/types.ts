import type { DanbooruState } from '../../types';
import type { TaskFormProps } from '../TaskForm/types';

export interface SearchPanelProps extends Omit<TaskFormProps, 'canSubmit' | 'suggestedSubdirectory'> {
  state: DanbooruState;
  activeQuery?: string;
  onSearch: (query: string) => void;
  onTimeout: () => void;
}
