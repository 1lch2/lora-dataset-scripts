import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { updateReview } from '../../../../api/client';
import type { TagAuditReference } from '../../../../api/types';
import { ConfirmDialog } from '../../../../components/ConfirmDialog';
import { useReviewContext } from '../../../../review/context';
import styles from '../../styles.module.css';
import type { AuditUploadDialogProps } from './types';

const imageKey = ({ source, candidate }: TagAuditReference) => `${source}/${candidate}`;

export function AuditUploadDialog({
  model,
  images,
  preview,
  onPreview,
  onLocal,
  onClose,
}: AuditUploadDialogProps) {
  const v = useReviewContext();
  const client = useQueryClient();
  const [excluded, setExcluded] = useState<TagAuditReference[]>([]);
  const permanent = new Set(v.state?.tag_audit?.localOnly?.map(imageKey));
  const temporary = new Set(excluded.map(imageKey));
  const blocked = images.some((image) => permanent.has(imageKey(image)) || temporary.has(imageKey(image)));
  const uploads = new Set((preview?.images ?? (blocked ? [] : images)).map(imageKey));
  const change = useMutation({
    mutationFn: async ({ image, persist }: { image: TagAuditReference; persist: boolean }) => {
      const key = imageKey(image);
      const next = excluded.filter((item) => imageKey(item) !== key);
      if (persist) {
        await updateReview(
          { action: 'save_local_only', runDir: v.state?.config.run_dir, image, enabled: !permanent.has(key) },
          v.session.token,
          v.state,
        );
        await client.invalidateQueries({ queryKey: ['run'] });
      } else if (!temporary.has(key)) {
        next.push(image);
      }
      await onPreview?.(next);
      return next;
    },
    onSuccess: setExcluded,
  });
  const sending = uploads.size > 0;

  return (
    <ConfirmDialog
      title={sending ? '确认发送给外部模型' : '仅在本地检查'}
      className={styles.uploadDialog}
      cancelDisabled={change.isPending}
      confirmDisabled={change.isPending || (sending && change.isError)}
      confirmLabel={sending ? '确认均为 SFW 并发送' : '全部用本地模型'}
      onCancel={() => onClose(false)}
      onConfirm={sending ? () => onClose(true) : onLocal}
      extraAction={
        sending && (
          <button type='button' disabled={change.isPending} onClick={onLocal}>
            全部用本地模型
          </button>
        )
      }
    >
      <div>
        <p className='break-all'>
          {model.model} · {model.endpoint}
        </p>
        <p role='status'>
          外发 {uploads.size} 张图片 · 本地检查 {preview?.localCount ?? (blocked ? 1 : 0)} 张 · 预计{' '}
          {preview?.requestCount ?? (blocked ? 0 : 1)} 次外部请求
        </p>
        {images.length === 0 && !preview?.referenceBlocked && <p>没有符合外部检查条件的目标图。</p>}
        {preview?.referenceBlocked && <p>参考图不允许外发，所有目标图均在本地检查。</p>}
        {sending && <p>请核对标为「外发」的图片及检查所需文字，确认均为 SFW 且可上传。</p>}
        <p>「始终仅本地处理」立即保存到当前数据集，取消本次检查也会保留。</p>
        {change.error && <p role='alert'>{change.error.message}</p>}
      </div>
      <div className={styles.referenceGrid}>
        {images.map(({ source, candidate, name, url }) => {
          const image = { source, candidate };
          const key = imageKey(image);
          return (
            <figure key={key} className={styles.uploadTile}>
              <img loading='lazy' className={styles.referencePreview} src={url} alt={name} />
              <figcaption className='break-all'>
                <strong>{uploads.has(key) ? '外发' : '本地'}</strong> · {name}
              </figcaption>
              <label className='checkLabel'>
                <input
                  type='checkbox'
                  checked={temporary.has(key)}
                  disabled={change.isPending || permanent.has(key)}
                  onChange={() => change.mutate({ image, persist: false })}
                />{' '}
                本次仅本地处理
              </label>
              <label className='checkLabel'>
                <input
                  type='checkbox'
                  checked={permanent.has(key)}
                  disabled={change.isPending}
                  onChange={() => change.mutate({ image, persist: true })}
                />{' '}
                始终仅本地处理
              </label>
            </figure>
          );
        })}
      </div>
    </ConfirmDialog>
  );
}
