import type { CleaningResult, CleaningSave } from '../../types';

export interface ReviewProps {
  result: CleaningResult;
  disabled: boolean;
  onSave: (selection: CleaningSave) => void;
}
