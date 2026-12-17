import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { selectDatasetDirectory, updateDatasetSettings } from '../../../../api/client';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { Select } from '../../../../components/Select';
import { getDanbooruInfo } from '../../../../danbooru/client';
import { useReviewContext } from '../../../../review/context';
import type { CopyrightDialogProps } from './types';
import styles from './styles.module.css';

export function CopyrightDialog({ dataset, dates, onClose }: CopyrightDialogProps) {
  const v = useReviewContext();
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(dataset.copyright);
  const [date, setDate] = useState(dataset.danbooru_date);
  const [directory, setDirectory] = useState(dataset.inputDir);
  const dictionary = useQuery({
    queryKey: ['danbooru', date],
    queryFn: () => getDanbooruInfo(date),
    retry: false,
    staleTime: 0,
  });
  const copyright = draft.trim();
  const inputDir = directory.trim();
  const sourceChanged = inputDir !== dataset.inputDir;
  const directoryPicker = useMutation({
    mutationFn: () => selectDatasetDirectory(v.session.token),
    onSuccess: (result) => {
      if (result.directory !== null) setDirectory(result.directory);
    },
  });
  const mutation = useMutation({
    mutationFn: () =>
      updateDatasetSettings(
        dataset.runDir,
        copyright,
        date,
        v.session.token,
        sourceChanged ? inputDir : undefined,
      ),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['datasets'] });
      if (v.state?.config.run_dir === dataset.runDir) {
        await client.invalidateQueries({ queryKey: ['run'] });
      }
      dialog.current?.close();
      v.showToast(
        sourceChanged ? '来源目录已更新，下次打开或同步时读取新目录。' : '数据集设置已保存。',
        'success',
      );
    },
  });
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const pending = mutation.isPending || directoryPicker.isPending;
  const disabled = pending || v.processing;
  const canSave =
    !disabled &&
    inputDir !== '' &&
    copyright !== '' &&
    (sourceChanged || copyright !== dataset.copyright || date !== dataset.danbooru_date);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby='copyrightTitle'
      onClose={onClose}
      onCancel={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      <form
        className={formStyles.controls}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) mutation.mutate();
        }}
      >
        <h2 id='copyrightTitle'>数据集设置</h2>
        <p>
          {dataset.name} · {dataset.cropMode === 'prepared' ? '图片 + TXT' : '原始素材'}
        </p>
        <label htmlFor='datasetSourceDirectory'>原始导入来源</label>
        <div className={styles.directoryRow}>
          <input
            id='datasetSourceDirectory'
            required
            value={directory}
            disabled={disabled}
            onChange={(event) => setDirectory(event.target.value)}
            autoComplete='off'
            aria-describedby='datasetSourceHint'
            title={directory}
          />
          <button type='button' disabled={disabled} onClick={() => directoryPicker.mutate()}>
            {directoryPicker.isPending ? '选择中…' : '选择目录'}
          </button>
        </div>
        <p id='datasetSourceHint'>
          目录移动后选择新的来源目录，保留原有子目录结构与文件名。保存不立即同步；下次打开或同步时读取新目录，内容未变化的图片保留已有裁框与标签。
        </p>
        {directoryPicker.error && (
          <p className='bad' role='alert'>
            {directoryPicker.error.message}
          </p>
        )}
        <label>
          作品名（版权名）
          <input
            autoFocus
            required
            pattern='[^,，]+'
            title='作品名不能包含逗号'
            value={draft}
            disabled={disabled}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <p>仅影响此数据集下次导出的首个标签，格式为“角色名 (作品名)”。</p>
        <label htmlFor='danbooruDate'>
          Danbooru 词表版本
          <Select
            id='danbooruDate'
            value={date}
            options={dates.map((value) => ({ value, label: value }))}
            onChange={setDate}
            disabled={disabled}
          />
        </label>
        {dictionary.isError ? (
          <p role='alert'>
            词表加载失败。{' '}
            <button type='button' disabled={disabled} onClick={() => void dictionary.refetch()}>
              重试
            </button>
          </p>
        ) : (
          <p role='status'>
            {dictionary.isPending
              ? '正在加载词表…'
              : `共 ${dictionary.data.count.toLocaleString()} 个标准标签。`}
            切换版本不会改写已有标签。
          </p>
        )}
        {mutation.error && (
          <p className='bad' role='alert'>
            {mutation.error.message}
          </p>
        )}
        <footer>
          <button type='button' disabled={pending} onClick={() => dialog.current?.close()}>
            取消
          </button>
          <button type='submit' className='primary' disabled={!canSave}>
            {mutation.isPending ? '保存中…' : '保存'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
