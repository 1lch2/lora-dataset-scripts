import { useEffect, useId, useRef, useState } from 'react';
import type { IncrementalReference } from '../../../../api/types';
import { imageUrlById } from '../../../../review/utils';
import formStyles from '../../../../components/FormControls/styles.module.css';
import styles from '../../styles.module.css';
import type { IncrementalReferencesProps, ReferenceChoice } from './types';

function keyOf({ source, candidate, version }: ReferenceChoice) {
  return `${source}/${candidate}/${version}`;
}

function imageUrl(
  { source, candidate, version, imageVersion }: IncrementalReference,
  kind: 'thumbnail' | 'tag',
) {
  const imageKind = kind === 'thumbnail' && imageVersion ? 'tag_thumbnail' : kind;
  return imageUrlById(source, imageKind, imageVersion ?? version, candidate);
}

interface PickerProps {
  samples: IncrementalReference[];
  selected: IncrementalReference[];
  onClose: () => void;
  onConfirm: (choices: ReferenceChoice[]) => void;
}

function Picker({ samples, selected, onClose, onConfirm }: PickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [keys, setKeys] = useState(() => new Set(selected.map(keyOf)));
  const [preview, setPreview] = useState(selected[0] ?? samples[0]);
  const [query, setQuery] = useState('');
  const term = query.trim().replaceAll('_', ' ').toLowerCase();
  const visible = samples.filter(
    (sample) =>
      sample.name.toLowerCase().includes(query.trim().toLowerCase()) ||
      sample.tags.some((tag) => tag.toLowerCase().includes(term)),
  );

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  function handleToggle(sample: IncrementalReference) {
    setPreview(sample);
    const key = keyOf(sample);
    const next = new Set(keys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setKeys(next);
  }

  function handleConfirm() {
    const choices = samples
      .filter((sample) => keys.has(keyOf(sample)))
      .map(({ source, candidate, version }) => ({ source, candidate, version }));
    onConfirm(choices);
    dialog.current?.close();
  }

  return (
    <dialog ref={dialog} className={styles.picker} aria-labelledby={heading} onClose={onClose}>
      <div className={`${styles.dialogHeading} ${styles.toolbar}`}>
        <h2 id={heading}>选择原数据集参考图</h2>
        <input
          type='search'
          aria-label='搜索参考图文件名或工作标签'
          className='ml-auto'
          placeholder='搜索文件名或工作标签'
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </div>
      <div className={styles.pickerBody}>
        <section className={styles.pickerGallery} aria-label='原数据集已打标样本'>
          {!visible.length && <p>没有匹配的参考图。</p>}
          <div className={styles.referenceGrid}>
            {visible.map((sample) => {
              const key = keyOf(sample);
              const checked = keys.has(key);
              return (
                <button
                  key={key}
                  type='button'
                  className={`${styles.referenceTile} ${formStyles.customButton}`}
                  title={sample.name}
                  aria-pressed={checked}
                  onClick={() => handleToggle(sample)}
                  onFocus={() => setPreview(sample)}
                >
                  <img src={imageUrl(sample, 'thumbnail')} alt='' loading='lazy' />
                  <span>
                    {checked && '✓ '}
                    {sample.name}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
        <section className={styles.pickerTags} aria-label='参考图和工作标签'>
          <h3>工作标签 · {preview.tags.length}</h3>
          <p>{preview.name}</p>
          <img className={styles.referencePreview} src={imageUrl(preview, 'tag')} alt={preview.name} />
          <div className={styles.referenceTags}>
            {preview.tags.map((tag) => (
              <span className='tagChip' key={tag}>
                {tag}
              </span>
            ))}
          </div>
        </section>
      </div>
      <div className={styles.dialogActions}>
        <button type='button' className='mr-auto' disabled={!keys.size} onClick={() => setKeys(new Set())}>
          清空选择
        </button>
        <button type='button' onClick={() => dialog.current?.close()}>
          取消
        </button>
        <button type='button' className='primary' onClick={handleConfirm}>
          确认选择（{keys.size}）
        </button>
      </div>
    </dialog>
  );
}

export function IncrementalReferences({
  samples,
  choices,
  disabled,
  visual,
  onChange,
}: IncrementalReferencesProps) {
  const [picking, setPicking] = useState(false);
  const keys = new Set(choices.map(keyOf));
  const selected = samples.filter((sample) => keys.has(keyOf(sample)));
  const stale = selected.length !== choices.length;

  return (
    <section className={`${formStyles.fieldCard} ${styles.detail}`}>
      <div className={styles.toolbar}>
        <h3 className={formStyles.fieldTitle}>原数据集参考图</h3>
        <button
          className='ml-auto'
          type='button'
          disabled={disabled || !visual || !samples.length}
          onClick={() => setPicking(true)}
        >
          选择参考图（{selected.length}）
        </button>
        {!!choices.length && (
          <button type='button' disabled={disabled} onClick={() => onChange([])}>
            清空
          </button>
        )}
      </div>
      {!samples.length && <p>原数据集暂无可用的已打标样本。</p>}
      {stale && <p role='alert'>参考图或标签已变化，请重新选择或清空。</p>}
      {!visual && <p>启用视觉检查后可使用参考图。</p>}
      {visual && !!samples.length && (
        <p>
          整批共用所选图片和工作标签。选图后仅用本地模型，每份样本多做一次比对。请按目标图可见细节确认增删建议。
        </p>
      )}
      {!!selected.length && (
        <div className={styles.toolbar}>
          {selected.map((item) => (
            <button
              type='button'
              key={keyOf(item)}
              title={item.name}
              disabled={disabled || !visual}
              className={`${styles.reference} ${formStyles.customButton}`}
              onClick={() => setPicking(true)}
            >
              <img src={imageUrl(item, 'thumbnail')} alt={item.name} />
            </button>
          ))}
        </div>
      )}
      {picking && !!samples.length && (
        <Picker
          samples={samples}
          selected={selected}
          onClose={() => setPicking(false)}
          onConfirm={onChange}
        />
      )}
    </section>
  );
}
