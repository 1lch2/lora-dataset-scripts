import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { updateDatasetCopyright } from '../../../../api/client';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { useReviewContext } from '../../../../review/context';
import type { CopyrightDialogProps } from './types';
import styles from './styles.module.css';

export function CopyrightDialog({ dataset, onClose }: CopyrightDialogProps) {
  const v = useReviewContext();
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(dataset.copyright);
  const copyright = draft.trim();
  const mutation = useMutation({
    mutationFn: () => updateDatasetCopyright(dataset.runDir, copyright, v.session.token),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['datasets'] });
      if (v.state?.config.run_dir === dataset.runDir) {
        await client.invalidateQueries({ queryKey: ['run'] });
      }
      dialog.current?.close();
      v.showToast('作品名已保存，下次导出时生效。', 'success');
    },
  });
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const disabled = mutation.isPending || v.processing;
  const canSave = !disabled && copyright !== '' && copyright !== dataset.copyright;

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby='copyrightTitle'
      onClose={onClose}
      onCancel={(event) => {
        if (mutation.isPending) event.preventDefault();
      }}
    >
      <form
        className={formStyles.controls}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) mutation.mutate();
        }}
      >
        <h2 id='copyrightTitle'>修改作品名</h2>
        <p>
          {dataset.name} · {dataset.cropMode === 'prepared' ? '图片 + TXT' : '原始素材'}
        </p>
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
        {mutation.error && (
          <p className='bad' role='alert'>
            {mutation.error.message}
          </p>
        )}
        <footer>
          <button type='button' disabled={mutation.isPending} onClick={() => dialog.current?.close()}>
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
