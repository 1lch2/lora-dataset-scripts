import { useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import formStyles from '../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../components/NavigationIcon';
import { Select } from '../../../components/Select';
import { TagResultList } from '../../../components/TagResultList';
import { sortTags } from '../../../components/TagResultList/tagResults';
import type { TagSorting } from '../../../components/TagResultList/types';
import pageStyles from '../styles.module.css';
import { readTagFrequencies } from './readTagFrequencies';
import type { TagExtractionPageProps } from './types';
import styles from './styles.module.css';

const DEFAULT_SORTING: TagSorting = { sort: 'count', order: 'desc' };

export function TagExtractionPage({ active, onToast }: TagExtractionPageProps) {
  const picker = useRef<HTMLInputElement>(null);
  const extraction = useMutation({ mutationFn: readTagFrequencies, networkMode: 'always' });
  const [customMinimum, setCustomMinimum] = useState<string>();
  const [{ sort, order }, setSorting] = useState(DEFAULT_SORTING);
  const [manualCopy, setManualCopy] = useState(false);
  const maxCount = useMemo(
    () => extraction.data?.reduce((max, { count }) => Math.max(max, count), 0) ?? 0,
    [extraction.data],
  );
  const minimum = customMinimum ?? String(Math.ceil(maxCount / 3));
  const threshold = Number(minimum);
  const valid = Number.isSafeInteger(threshold) && threshold > 0;
  const sorted = useMemo(() => sortTags(extraction.data ?? [], sort, order), [extraction.data, sort, order]);
  const matches = valid ? sorted.filter(({ count }) => count >= threshold) : [];
  const tagText = matches.map(({ name }) => name).join(', ');

  function handleFile(file?: File) {
    if (!file || extraction.isPending) return;
    setCustomMinimum(undefined);
    setSorting(DEFAULT_SORTING);
    setManualCopy(false);
    extraction.mutate(file);
  }

  async function handleCopy() {
    if (!tagText) return;
    try {
      await navigator.clipboard.writeText(tagText);
      setManualCopy(false);
      onToast(`已复制 ${matches.length} 个标签`, 'success');
    } catch {
      setManualCopy(true);
      onToast('复制失败，请在文本框中手动复制', 'error');
    }
  }

  return (
    <section
      id='loraTagsView'
      role='tabpanel'
      aria-labelledby='loraTagsTab'
      hidden={!active}
      className={`${pageStyles.page} ${formStyles.controls}`}
    >
      <header>
        <h2>提取触发词</h2>
        <p>从 LoRA 元数据中汇总各训练分组的标签频次。高频标签可作为候选触发词，无需原始数据集。</p>
      </header>
      <div
        className={`${pageStyles.panel} ${styles.filePanel}`}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          handleFile(event.dataTransfer.files[0]);
        }}
      >
        <input
          hidden
          ref={picker}
          type='file'
          accept='.safetensors,.json'
          aria-label='选择 LoRA 文件或元数据 JSON'
          onChange={(event) => {
            handleFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <button
          className='withIcon'
          type='button'
          disabled={extraction.isPending}
          onClick={() => picker.current?.click()}
        >
          <NavigationIcon name='folderOpen' />
          {extraction.variables ? '更换文件' : '选择文件'}
        </button>
        {extraction.variables && (
          <strong className={styles.filename} title={extraction.variables.name}>
            {extraction.variables.name}
          </strong>
        )}
        <p>可拖入 .safetensors 文件或元数据 .json 文件</p>
      </div>
      {extraction.isPending && <p role='status'>正在读取元数据…</p>}
      {extraction.error && (
        <p className={pageStyles.error} role='alert'>
          {extraction.error.message}
        </p>
      )}
      {extraction.isSuccess && !sorted.length && <p role='status'>元数据中没有可提取的标签。</p>}
      {sorted.length > 0 && (
        <section className={`${pageStyles.panel} ${styles.results}`}>
          <div className={styles.toolbar}>
            <h3>
              标签频次 · {matches.length} / {sorted.length}
            </h3>
            <label>
              排序
              <Select
                aria-label='排序'
                value={sort}
                onChange={(value) => setSorting({ sort: value, order: value === 'alpha' ? 'asc' : 'desc' })}
                options={[
                  { value: 'count', label: '频次' },
                  { value: 'alpha', label: '字母顺序' },
                ]}
              />
            </label>
            <label>
              顺序
              <Select
                aria-label='顺序'
                value={order}
                onChange={(value) => setSorting({ sort, order: value })}
                options={[
                  { value: 'desc', label: '降序' },
                  { value: 'asc', label: '升序' },
                ]}
              />
            </label>
            <label className={styles.minimum}>
              最低频次
              <input
                type='number'
                min='1'
                step='1'
                value={minimum}
                aria-invalid={!valid}
                onChange={(event) => setCustomMinimum(event.target.value)}
              />
            </label>
            <button className='primary' type='button' disabled={!tagText} onClick={handleCopy}>
              复制 {matches.length} 个标签
            </button>
          </div>
          {manualCopy && tagText && (
            <textarea
              readOnly
              aria-label='手动复制标签'
              value={tagText}
              autoFocus
              onFocus={(event) => event.target.select()}
            />
          )}
          {!valid && <p role='alert'>最低频次请填写正整数。</p>}
          {valid && !matches.length && <p role='status'>没有达到最低频次的标签。</p>}
          {matches.length > 0 && (
            <div className={styles.tagScroll} key={`${sort}-${order}-${threshold}`}>
              <TagResultList tags={matches} showCount maxCount={maxCount} />
            </div>
          )}
        </section>
      )}
    </section>
  );
}
