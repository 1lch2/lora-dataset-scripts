import type { PropsWithChildren } from 'react';
import styles from './styles.module.css';

export function DisclosureSummary({ children }: PropsWithChildren) {
  return (
    <summary className={styles.summary}>
      <span>{children}</span>
      <svg width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
        <path
          d='m4 6 4 4 4-4'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    </summary>
  );
}
