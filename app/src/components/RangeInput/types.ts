import type { InputHTMLAttributes } from 'react';

export interface RangeInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'min' | 'max' | 'value' | 'style' | 'className'
> {
  min: number;
  max: number;
  value: number;
}
