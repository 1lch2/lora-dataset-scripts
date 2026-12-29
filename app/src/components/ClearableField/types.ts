import type { ReactNode } from 'react';

export interface ClearableFieldProps {
  inputId: string;
  label: string;
  externalLabel?: boolean;
  canClear: boolean;
  onClear: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  children: ReactNode;
}
