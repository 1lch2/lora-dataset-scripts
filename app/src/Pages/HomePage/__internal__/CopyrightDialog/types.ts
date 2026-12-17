import type { DatasetInfo } from '../../../../api/types';

export interface CopyrightDialogProps {
  dataset: DatasetInfo;
  dates: string[];
  onClose: () => void;
}
