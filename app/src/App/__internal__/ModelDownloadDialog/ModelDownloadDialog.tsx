import { useEffect, useId, useRef } from 'react';
import styles from './styles.module.css';
import type { ModelDownloadDialogProps } from './types';

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function ModelDownloadDialog({
  info: { models, proxyEnabled },
  downloading,
  error,
  onDownload,
  onCancel,
}: ModelDownloadDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const summaryId = useId();
  const proxyId = useId();
  const total = models.reduce((sum, model) => sum + model.bytes, 0);
  const repairOnly = total === 0;
  const action = repairOnly ? '修复缓存' : '下载并继续';
  const retry = repairOnly ? '重试修复' : '重试下载';
  const pending = repairOnly ? '正在修复…' : '正在下载…';

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={`${summaryId} ${proxyId}`}
      onCancel={(event) => {
        if (downloading) event.preventDefault();
      }}
      onClose={onCancel}
    >
      <h2 id={titleId}>{repairOnly ? '修复模型缓存' : '下载检测模型'}</h2>
      <p id={summaryId}>
        {repairOnly
          ? '以下模型已保存在本地，仅需修复缓存索引，无需联网下载。'
          : `需要从 Hugging Face 下载缺少的模型文件，共约 ${formatSize(total)}。`}
      </p>
      <ul className={styles.models}>
        {models.map(({ name, source, url, bytes }) => (
          <li key={source}>
            <span>{name}</span>
            <a href={url} target='_blank' rel='noreferrer'>
              {source}
            </a>
            <span className='text-right tabular-nums'>{bytes ? formatSize(bytes) : '仅修复索引'}</span>
          </li>
        ))}
      </ul>
      <p id={proxyId}>
        <strong>{proxyEnabled ? '网络代理已开启。' : '网络代理未开启。'}</strong>
        {!repairOnly &&
          (proxyEnabled
            ? '下载将通过通用设置中的代理进行，请注意流量消耗。'
            : '如果无法直连 Hugging Face，下载可能失败。可在「通用设置 → 网络代理」中开启代理。')}
      </p>
      {downloading && (
        <p role='status'>{repairOnly ? '正在修复缓存索引，请稍候…' : '正在下载并校验模型，请稍候…'}</p>
      )}
      {!downloading && error && (
        <p className='bad' role='alert'>
          {error}
        </p>
      )}
      <div className='flex justify-end gap-2'>
        <button type='button' autoFocus disabled={downloading} onClick={onCancel}>
          取消
        </button>
        <button type='button' className='primary' disabled={downloading} onClick={onDownload}>
          {downloading ? pending : error ? retry : action}
        </button>
      </div>
    </dialog>
  );
}
