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
  return (
    <div className='flex shrink-0 items-center gap-2' role='group' aria-label='源图数据操作'>
      <button
        type='button'
        className='destructive'
        title={source ? `移除「${source.relative}」及其全部裁切和打标` : '请先点击缩略图选择一张图片'}
        disabled={disabled || !source}
        onClick={() => source && v.deleteSource(source)}
      >
        删除数据
      </button>
      <UndoDeleteSourceButton disabled={disabled} />
    </div>
  );
}
