import type { SwitchProps } from './types';
import styles from './styles.module.css';

export function Switch({ checked, onChange, children, ...props }: SwitchProps) {
  return (
    <label className={styles.switch}>
      {children}
      <input
        {...props}
        type='checkbox'
        role='switch'
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span className={styles.switchTrack} aria-hidden='true' />
    </label>
  );
}
