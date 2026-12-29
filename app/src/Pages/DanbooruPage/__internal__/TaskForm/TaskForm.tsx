import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { selectDatasetDirectory } from '../../../../api/client';
import formStyles from '../../../../components/FormControls/styles.module.css';
import type { TaskFormProps } from './types';
import styles from './styles.module.css';

const MODES = [
  { value: 'all', label: '全部结果' },
  { value: 'count', label: '指定数量' },
  { value: 'selected', label: '手动勾选' },
] as const;

export function TaskForm({
  token,
  suggestedSubdirectory,
  selectedCount,
  excludedCount,
  mode,
  canSubmit,
  pending,
  onModeChange,
  onSubmit,
}: TaskFormProps) {
  const [limit, setLimit] = useState('100');
  const [directory, setDirectory] = useState('');
  const [useSubdirectory, setUseSubdirectory] = useState(false);
  const [custom, setCustom] = useState({ suggestion: '', name: '' });
  const name = custom.suggestion === suggestedSubdirectory ? custom.name : suggestedSubdirectory;
  const [saveTags, setSaveTags] = useState(false);
  const [saveJson, setSaveJson] = useState(false);
  const picker = useMutation({
    mutationFn: () => selectDatasetDirectory(token),
    onSuccess: (result) => {
      if (result.directory) setDirectory(result.directory);
    },
  });
  const count = mode === 'count' ? Number(limit) : 0;
  const invalidCount = mode === 'count' && (!Number.isSafeInteger(count) || count < 1);
  const busy = pending || picker.isPending;
  const disabled =
    busy ||
    !canSubmit ||
    !directory.trim() ||
    (useSubdirectory && !name.trim()) ||
    invalidCount ||
    (mode === 'selected' && !selectedCount);

  return (
    <section className={`${styles.form} ${formStyles.controls}`} aria-label='下载任务'>
      <h3 className={formStyles.fieldTitle}>下载任务</h3>
      <div className={formStyles.segmented} role='group' aria-label='下载范围'>
        {MODES.map(({ value, label }) => (
          <button
            type='button'
            key={value}
            disabled={busy}
            aria-pressed={mode === value}
            onClick={() => onModeChange(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'count' && (
        <label className={styles.limit}>
          下载前
          <input
            type='number'
            min={1}
            step={1}
            aria-label='下载数量'
            aria-invalid={invalidCount}
            disabled={busy}
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
          />
          {invalidCount ? '请输入正整数' : '张匹配的图片'}
        </label>
      )}
      {mode === 'all' && (
        <p>
          执行时重新搜索所有页，
          {excludedCount ? `排除已取消的 ${excludedCount} 张原图。` : '下载所有匹配的原图。'}
        </p>
      )}
      {mode === 'selected' && <p>仅下载勾选的 {selectedCount} 张原图。</p>}
      <div className={formStyles.directoryRow}>
        <input
          aria-label='保存目录'
          placeholder='输入原图保存目录'
          title={directory}
          value={directory}
          disabled={busy}
          onChange={(event) => {
            setDirectory(event.target.value);
            picker.reset();
          }}
        />
        <button type='button' disabled={busy} onClick={() => picker.mutate()}>
          {picker.isPending ? '选择中…' : '选择目录'}
        </button>
      </div>
      {picker.error && <strong role='alert'>{picker.error.message}</strong>}
      <div className={styles.extras}>
        <label className='checkLabel'>
          <input
            type='checkbox'
            checked={useSubdirectory}
            disabled={busy}
            onChange={(event) => setUseSubdirectory(event.target.checked)}
          />
          新建子目录
        </label>
        <label className='checkLabel'>
          <input
            type='checkbox'
            checked={saveTags}
            disabled={busy}
            onChange={(event) => setSaveTags(event.target.checked)}
          />
          标签 TXT
        </label>
        <label className='checkLabel'>
          <input
            type='checkbox'
            checked={saveJson}
            disabled={busy}
            onChange={(event) => setSaveJson(event.target.checked)}
          />
          元数据 JSON
        </label>
      </div>
      {useSubdirectory && (
        <label className={styles.subdirectory}>
          子目录名
          <input
            value={name}
            title={name}
            placeholder={suggestedSubdirectory}
            disabled={busy}
            onChange={(event) => setCustom({ suggestion: suggestedSubdirectory, name: event.target.value })}
          />
        </label>
      )}
      <button
        type='button'
        className='primary'
        disabled={disabled}
        onClick={() =>
          onSubmit({
            mode,
            count,
            directory: directory.trim(),
            subdirectory: useSubdirectory ? name.trim() : undefined,
            saveTags,
            saveJson,
          })
        }
      >
        {pending ? '提交中…' : '提交任务'}
      </button>
    </section>
  );
}
