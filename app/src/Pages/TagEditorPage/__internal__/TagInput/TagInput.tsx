import { ClearableField } from '../../../../components/ClearableField';
import { TagAutocomplete } from '../../../../components/TagAutocomplete';
import { useReviewContext } from '../../../../review/context';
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
  return (
    <ClearableField
      inputId={id}
      label={label}
      externalLabel={externalLabel}
      canClear={!!value && !props.disabled}
      onClear={() => handleChange('')}
      onFocus={onFocus}
      onBlur={onBlur}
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
    </ClearableField>
  );
}
