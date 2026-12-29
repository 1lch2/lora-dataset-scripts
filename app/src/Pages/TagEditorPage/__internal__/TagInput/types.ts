import type { FieldName } from '../../../../review/types';

export interface TagInputProps {
  field: FieldName;
  label: string;
  externalLabel?: boolean;
  id?: string;
  name?: string;
  placeholder?: string;
  search?: boolean;
  rows?: number;
  disabled?: boolean;
  suggest?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
}
