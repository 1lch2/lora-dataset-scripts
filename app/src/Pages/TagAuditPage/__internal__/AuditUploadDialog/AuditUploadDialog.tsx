import { useEffect, useId, useRef } from 'react';
import styles from '../../styles.module.css';
import type { AuditUploadDialogProps } from './types';

export function AuditUploadDialog({ model, images, onClose }: AuditUploadDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function handleClose(element: HTMLDialogElement) {
    const confirmed = element.returnValue === 'send';
    element.returnValue = '';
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
        <h2 id={headingId}>确认发送给外部模型</h2>
      </div>
      <div className={styles.confirmationBody}>
        <p>
          {model.model} · {model.endpoint}
        </p>
        <p>本次会发送以下 {images.length} 张图片及检查所需文字。请逐张核对，确认均为 SFW 且可上传。</p>
        <div className={styles.referenceGrid}>
          {images.map(({ name, url }) => (
            <figure key={url}>
              <img className={styles.referencePreview} src={url} alt={name} />
              <figcaption className='break-all'>{name}</figcaption>
            </figure>
          ))}
        </div>
      </div>
      <form method='dialog' className={styles.dialogActions}>
        <button type='submit' value='cancel' autoFocus>
          取消
        </button>
        <button type='submit' className='primary' value='send'>
          确认均为 SFW 并发送
        </button>
      </form>
    </dialog>
  );
}
