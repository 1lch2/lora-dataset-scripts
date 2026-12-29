import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { selectDatasetDirectory } from '../../../../api/client';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../../components/NavigationIcon';
import { useReviewContext } from '../../../../review/context';
import styles from './styles.module.css';
import type { IncrementalDialogProps } from './types';

/**
 * 仅收集增量素材来源，角色与作品信息沿用所选数据集。
 */
export function IncrementalDialog({ dataset, pending, error, onAdd, onClose }: IncrementalDialogProps) {
  const v = useReviewContext();
  const dialog = useRef<HTMLDialogElement>(null);
  const [directory, setDirectory] = useState('');
  const [recursive, setRecursive] = useState(false);
  const picker = useMutation({
    mutationFn: () => selectDatasetDirectory(v.session.token),
    onSuccess: (result) => {
      if (result.directory !== null) setDirectory(result.directory);
    },
  });
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const busy = pending || picker.isPending;
  const disabled = busy || v.processing;
  const canAdd = !disabled && !!directory.trim();
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby='incrementalTitle'
      onClose={onClose}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
    >
      <form
        className={formStyles.controls}
        onSubmit={(event) => {
          event.preventDefault();
          if (canAdd) onAdd({ runDir: dataset.runDir, directory: directory.trim(), recursive });
        }}
      >
        <div>
          <h2 id='incrementalTitle'>新增数据</h2>
          <p title={dataset.inputDir}>
            {dataset.name} · {dataset.copyright}
          </p>
        </div>
        <div className={`${formStyles.directoryRow} ${styles.directoryRow}`}>
          <label>
            新增图片目录
            <input
              autoFocus
              required
              autoComplete='off'
              disabled={disabled}
              value={directory}
              title={directory}
              placeholder='选择目录或粘贴本地目录的完整路径'
              aria-describedby='incrementalHint'
              onChange={(event) => setDirectory(event.target.value)}
            />
          </label>
          <button type='button' className='withIcon' disabled={disabled} onClick={() => picker.mutate()}>
            <NavigationIcon name='folderOpen' />
            {picker.isPending ? '选择中…' : '选择目录'}
          </button>
          <label>
            <input
              type='checkbox'
              checked={recursive}
              disabled={disabled}
              onChange={(event) => setRecursive(event.target.checked)}
            />
            包含子目录
          </label>
        </div>
        <p id='incrementalHint'>
          只复制图片，跳过内容相同的文件，忽略同名 TXT。裁切和打标仅处理本批图片，更新成功后并入原数据集。
        </p>
        {dataset.lastIncremental && (
          <p>
            <strong>导入成功后将替换上批 {dataset.lastIncremental.count} 张图片的重做入口。</strong>
            已合并的图片和标签会保留。
          </p>
        )}
        {(picker.error || error) && (
          <p className='bad' role='alert'>
            {picker.error?.message ?? error}
          </p>
        )}
        <footer>
          <button type='button' disabled={busy} onClick={() => dialog.current?.close()}>
            取消
          </button>
          <button type='submit' className='primary' disabled={!canAdd}>
            {pending ? '正在导入…' : '新增并打开'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
