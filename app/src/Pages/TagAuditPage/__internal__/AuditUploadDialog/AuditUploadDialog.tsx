import { useEffect, useId, useRef } from 'react';
import styles from '../../styles.module.css';
import type { AuditUploadDialogProps } from './types';

export function AuditUploadDialog({
  model,
  images,
  localCount,
  requestCount,
  referenceBlocked,
  onLocal,
  onClose,
}: AuditUploadDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function handleClose(element: HTMLDialogElement) {
    const confirmed = element.returnValue === 'send';
    const local = element.returnValue === 'local';
    element.returnValue = '';
    if (local && onLocal) {
      onLocal();
      return;
    }
    onClose(confirmed);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      className={styles.confirmation}
      onClose={(event) => handleClose(event.currentTarget)}
    >
      <div className={styles.dialogHeading}>
        <h2 id={headingId}>{images.length ? '确认发送给外部模型' : '仅在本地检查'}</h2>
      </div>
      <div className={styles.confirmationBody}>
        <p>
          {model.model} · {model.endpoint}
        </p>
        {images.length ? (
          <p>本次会发送以下 {images.length} 张图片及检查所需文字。请逐张核对，确认均为 SFW 且可上传。</p>
        ) : (
          <p>{referenceBlocked ? '参考图不符合外部检查条件。' : '没有符合外部检查条件的目标图。'}</p>
        )}
        {localCount !== undefined && (
          <p>
            本地检查 {localCount} 张目标图，预计发起 {requestCount} 次外部请求。
          </p>
        )}
        <div className={styles.referenceGrid}>
          {images.map(({ name, url }) => (
            <figure key={url}>
              <img loading='lazy' className={styles.referencePreview} src={url} alt={name} />
              <figcaption className='break-all'>{name}</figcaption>
            </figure>
          ))}
        </div>
      </div>
      <form method='dialog' className={styles.dialogActions}>
        <button type='submit' value='cancel' autoFocus>
          取消
        </button>
        {onLocal && (
          <button type='submit' value='local'>
            全部用本地模型
          </button>
        )}
        {images.length > 0 && (
          <button type='submit' className='primary' value='send'>
            确认均为 SFW 并发送
          </button>
        )}
      </form>
    </dialog>
  );
}
