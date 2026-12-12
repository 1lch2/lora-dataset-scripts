import { useEffect, useRef } from 'react';
import { useReviewContext } from '../../../review/context';
import type { ExportDialogProps } from './types';
import styles from './styles.module.css';

export function ExportDialog({ state }: ExportDialogProps) {
  const v = useReviewContext();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current!.showModal();
  }, []);
  const { config } = state;
  const roles = new Set(v.sources.map((source) => source.group));
  const errors = v.sources.filter((s) => s.error).length;
  const missing = v.samples.filter((c) => !c.tag).length;
  const stale = v.untagged - missing;
  const previous = Object.keys(state.exports ?? {}).length;
  const extra = state.drop_tags_override ?? config.drop_tags;
  const ready = v.ready && v.samples.length > 0 && !v.untagged;
  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby='exportTitle' onCancel={v.closeExport}>
      <h2 id='exportTitle'>导出训练集</h2>
      <p>导出整个数据集，包含所有已接受样本，不受当前筛选或勾选影响。</p>
      <dl>
        <dt>数据集</dt>
        <dd>{config.input_dir}</dd>
        <dt>源图片</dt>
        <dd>
          {v.sources.length} 张 · {errors} 张异常
        </dd>
        <dt>训练样本</dt>
        <dd>
          {v.samples.length} 份 · 有效标签 {v.samples.length - v.untagged} 份
        </dd>
        <dt>导出检查</dt>
        <dd className={ready ? '' : 'bad'}>
          {ready
            ? '裁框审核完成，标签全部有效'
            : `待审裁框 ${v.pending} · 未打标 ${missing} · 标签过期 ${stale}`}
        </dd>
        <dt>首个标签</dt>
        <dd>
          {roles.size === 1 ? v.sources[0].group : '各自的角色名'} ({config.copyright})
        </dd>
        <dt>标签清理</dt>
        <dd>移除内容分级和词表中的角色标签，保留人工补充的触发词。额外清理：{extra.join('、') || '无'}</dd>
        <dt>输出目录</dt>
        <dd>{config.output_dir}</dd>
      </dl>
      <p>
        {state.export_pending ? '检测到未完成的导出，将重新写入结果。' : ''}
        {previous
          ? `已登记 ${previous} 个文件。同名文件会被覆盖（含外部修改），不再导出的旧文件会移除。`
          : '当前没有已登记的导出文件。'}
        导出时会校验源文件，发现未登记的输出文件将停止。
      </p>
      {ready ? (
        <details>
          <summary>
            查看导出清单 · {v.samples.length} 张图片 + {v.samples.length} 份 TXT
          </summary>
          {v.sources.map((s) => (
            <p key={s.id}>
              {s.relative} · {s.candidates.filter((c) => c.status === 'accepted').length} 份
            </p>
          ))}
        </details>
      ) : (
        <p className='bad'>请先检查源图、完成裁框审核和打标。</p>
      )}
      <footer>
        <button autoFocus onClick={v.closeExport}>
          取消
        </button>
        <button className='primary' disabled={!ready || v.processing} onClick={v.confirmExport}>
          开始导出
        </button>
      </footer>
    </dialog>
  );
}
