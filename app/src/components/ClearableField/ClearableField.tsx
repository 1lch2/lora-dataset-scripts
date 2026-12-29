import formStyles from '../FormControls/styles.module.css';
import { NavigationIcon } from '../NavigationIcon';
import type { ClearableFieldProps } from './types';
import styles from './styles.module.css';

export function ClearableField({
  inputId,
  label,
  externalLabel,
  canClear,
  onClear,
  onFocus,
  onBlur,
  children,
}: ClearableFieldProps) {
  const control = (
    <span
      className={styles.control}
      onFocus={onFocus}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onBlur?.();
      }}
    >
      {children}
      {canClear && (
        <button
          type='button'
          className={`${formStyles.customButton} ${styles.clear}`}
          aria-label={`清空${label}`}
          title={`清空${label}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            document.getElementById(inputId)?.focus();
            onClear();
          }}
        >
          <NavigationIcon name='close' />
        </button>
      )}
    </span>
  );
  if (externalLabel) return control;
  return (
    <div className={styles.field}>
      <label htmlFor={inputId}>{label}</label>
      {control}
    </div>
  );
}
