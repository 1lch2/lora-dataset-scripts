import { useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ConfirmDialogProps } from './types';
import styles from './styles.module.css';

/**
 * 由调用方决定何时卸载，下载、重试等操作可以在确认后继续显示进度。
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel = '取消',
  extraAction,
  confirmDisabled,
  cancelDisabled,
  onConfirm,
  onCancel,
  className,
}: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => element.close();
  }, []);

  return createPortal(
    <dialog
      ref={dialog}
      className={`${styles.dialog} ${className ?? styles.standard}`}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!cancelDisabled) onCancel();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      <div id={descriptionId} className={styles.body}>
        {children}
      </div>
      <div className='toolbar justify-end'>
        <button type='button' ref={cancel} className='withIcon' disabled={cancelDisabled} onClick={onCancel}>
          {cancelLabel}
        </button>
        {extraAction}
        <button type='button' className='primary withIcon' disabled={confirmDisabled} onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
