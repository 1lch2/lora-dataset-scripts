import type { CSSProperties } from 'react';
import type { RangeInputProps } from './types';
import styles from './styles.module.css';

export function RangeInput({ min, max, value, ...props }: RangeInputProps) {
  return (
    <input
      {...props}
      type='range'
      min={min}
      max={max}
      value={value}
      className={styles.range}
      style={{ '--range-fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
    />
  );
}
