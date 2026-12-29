import formStyles from '../../../../components/FormControls/styles.module.css';
import { useReviewContext } from '../../../../review/context';
import { splitTags } from '../../../../review/utils';
import { useTagCategories } from '../../useTagCategories';
import type { TagChoicesProps } from './types';

export function TagChoices({ frequency = false }: TagChoicesProps) {
  const v = useReviewContext();
  const categoryOf = useTagCategories();
  const rows = frequency ? v.tags.frequencies : v.tags.vocabulary;
  const removing = frequency && v.mode === 'remove';
  const negative = splitTags(v.fields.notTag),
    removals = splitTags(v.fields.removalTags);
  return (
    <>
      {rows.map(([tag, count]) => {
        const marked = removing ? removals.includes(tag) : negative.includes(tag);
        const selected = removing ? marked : v.tags.clickedTags.has(tag);
        function handleToggleRemoval() {
          v.setField(
            'removalTags',
            (removals.includes(tag) ? removals.filter((t) => t !== tag) : [...removals, tag]).join(', '),
          );
        }
        return (
          <div className={`tagChoice ${formStyles.compactItems}`} key={tag}>
            <button
              className={`tagChip${selected ? ' active' : ''}`}
              data-tag-category={categoryOf(tag)}
              data-tag={frequency ? tag : undefined}
              aria-pressed={selected}
              disabled={v.busy}
              onClick={removing ? handleToggleRemoval : () => v.tags.handleToggleFilter('hasTag', tag)}
            >
              <span className='tagText reviewTagFont'>{tag}</span>
              <span className='tagCount'>[{count}]</span>
            </button>
            {!removing && (
              <button
                type='button'
                className={marked ? 'active' : ''}
                aria-label={`排除 ${tag}`}
                aria-pressed={marked}
                disabled={v.busy}
                onClick={() => v.tags.handleToggleFilter('notTag', tag)}
              >
                −
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}
