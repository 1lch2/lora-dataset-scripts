import formStyles from '../../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../../components/NavigationIcon';
import { TagAutocomplete } from '../../../../components/TagAutocomplete';
import { useReviewContext } from '../../../../review/context';
import styles from './styles.module.css';
import type { TagInputProps } from './types';

export function TagInput({
  field,
  label,
  externalLabel,
  id = field,
  search,
  rows,
  suggest,
  onFocus,
  onBlur,
  ...props
}: TagInputProps) {
  const { fields, handleField, state } = useReviewContext();
  const value = fields[field];
  const handleChange = (text: string) => handleField(field, text);
  const shared = { ...props, className: 'reviewTagFont', id, value, autoComplete: 'off', spellCheck: false };
  const Field = rows ? 'textarea' : 'input';
  const control = (
    <span
      className={styles.control}
      onFocus={onFocus}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onBlur?.();
      }}
    >
      {suggest !== undefined ? (
        <TagAutocomplete
          {...shared}
          as={Field}
          labelClassName='reviewTagFont'
          enabled={suggest}
          date={state?.config.danbooru_date}
          rows={rows}
          onValueChange={handleChange}
        />
      ) : (
        <Field
          {...shared}
          rows={rows}
          type={search ? 'search' : undefined}
          onChange={(event) => handleChange(event.currentTarget.value)}
        />
      )}
      {value && !props.disabled && (
        <button
          type='button'
          className={`${formStyles.customButton} ${styles.clear}`}
          aria-label={`清空${label}`}
          title={`清空${label}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            document.getElementById(id)?.focus();
            handleChange('');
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
      <label htmlFor={id}>{label}</label>
      {control}
    </div>
  );
}
