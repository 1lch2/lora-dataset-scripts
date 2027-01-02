import { useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import { useReviewContext } from '../../review/context';
import type { SourceDataActionsProps } from './types';

export function UndoDeleteSourceButton({ disabled }: Pick<SourceDataActionsProps, 'disabled'>) {
  const v = useReviewContext();
  const undo = v.state?.source_delete_undo;
  if (!undo) return null;

  return (
    <button
      type='button'
      title={`恢复「${undo.relative}」及其全部裁切和打标`}
      disabled={disabled}
      onClick={() => v.undoDeleteSource()}
    >
      撤销删除
    </button>
  );
}

export function SourceDataActions({ source, disabled }: SourceDataActionsProps) {
  const v = useReviewContext();
  const [deleting, setDeleting] = useState(false);
  const previous = v.state?.source_delete_undo;
  return (
    <div className='flex shrink-0 items-center gap-2' role='group' aria-label='源图数据操作'>
      <button
        type='button'
        className='destructive'
        title={source ? `移除「${source.relative}」及其全部裁切和打标` : '请先点击缩略图选择一张图片'}
        disabled={disabled || !source}
        aria-haspopup='dialog'
        onClick={() => setDeleting(true)}
      >
        删除数据
      </button>
      <UndoDeleteSourceButton disabled={disabled} />
      {deleting && source && (
        <ConfirmDialog
          title='删除数据'
          confirmLabel='确认删除'
          confirmDisabled={disabled}
          onCancel={() => setDeleting(false)}
          onConfirm={() => {
            setDeleting(false);
            void v.deleteSource(source);
          }}
        >
          <p>
            将从当前数据集移除「<strong>{source.relative}</strong>」的完整图、
            {source.candidates.filter((c) => c.kind !== 'full').length}{' '}
            个裁切和全部关联打标。原始素材和已导出文件保留。
          </p>
          {v.dirty && <p>当前未保存的裁框也会丢失。</p>}
          <p>
            {previous ? `删除后将无法再撤销对「${previous.relative}」的删除。` : '只能撤销最近一次删除。'}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
