import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getDatasetThumbnailList,
  selectDatasetDirectory,
  updateDatasetSettings,
} from '../../../../api/client';
import type { DatasetThumbnailOption } from '../../../../api/types';
import { DatasetThumbnail } from '../DatasetThumbnail';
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
  const [picking, setPicking] = useState(false);
  const [choice, setChoice] = useState<DatasetThumbnailOption | null>();
  const thumbnailId = choice === undefined ? dataset.thumbnailChoice : choice?.id;
  const thumbnailChanged = (thumbnailId ?? '') !== (dataset.thumbnailChoice ?? '');
  const crops = useQuery({
    queryKey: ['datasetThumbnailOptions', dataset.runDir],
    queryFn: () => getDatasetThumbnailList(dataset.runDir),
    enabled: picking || choice === null,
    retry: false,
  });
  const savedUrl = dataset.thumbnail ? `/api/datasets/thumbnail?id=${dataset.thumbnail}` : undefined;
  const thumbnailUrl = choice === undefined ? savedUrl : (choice?.url ?? crops.data?.autoUrl ?? undefined);
  const unavailable =
    thumbnailId && crops.data && !crops.data.options.some((crop) => crop.id === thumbnailId);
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
        thumbnailChanged ? (thumbnailId ?? '') : undefined,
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
    (thumbnailChanged || sourceChanged || copyright !== dataset.copyright || date !== dataset.danbooru_date);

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
        <div className={styles.thumbnailRow}>
          <DatasetThumbnail url={thumbnailUrl} refreshedAt={crops.dataUpdatedAt} />
          <div>
            <strong>数据集缩略图</strong>
            <p>{unavailable ? '原裁片已失效' : thumbnailId ? '手动选择' : '自动选择'}</p>
          </div>
          <button
            type='button'
            disabled={disabled}
            aria-expanded={picking}
            onClick={() => setPicking(!picking)}
          >
            {picking ? '收起裁切图' : '选择裁切图'}
          </button>
          {thumbnailId && (
            <button
              type='button'
              disabled={disabled}
              onClick={() => {
                setChoice(null);
                setPicking(false);
              }}
            >
              恢复自动
            </button>
          )}
        </div>
        {picking && (
          <section aria-label='已接受的裁切图'>
            {crops.isPending && <p role='status'>正在读取裁切图…</p>}
            {crops.error && (
              <p role='alert'>
                {crops.error.message}{' '}
                <button type='button' onClick={() => void crops.refetch()}>
                  重试
                </button>
              </p>
            )}
            {crops.data?.options.length === 0 && <p>暂无可选裁切图，请先在裁切页保存并接受裁框。</p>}
            {!!crops.data?.options.length && (
              <div className={styles.crops}>
                {crops.data.options.map((crop) => (
                  <button
                    key={crop.id}
                    type='button'
                    className={formStyles.customButton}
                    disabled={disabled}
                    aria-pressed={thumbnailId === crop.id}
                    title={crop.name}
                    aria-label={crop.name}
                    onClick={() => {
                      setChoice(crop);
                      setPicking(false);
                    }}
                  >
                    <img src={crop.url} loading='lazy' alt={crop.name} />
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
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
