import type { InputHTMLAttributes, ReactNode } from 'react';

export interface SwitchProps extends Pick<
  InputHTMLAttributes<HTMLInputElement>,
  'disabled' | 'name' | 'aria-describedby'
> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}
