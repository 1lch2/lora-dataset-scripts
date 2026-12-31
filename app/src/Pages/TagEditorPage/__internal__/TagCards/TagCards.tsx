import { useState, useEffect, useRef } from 'react';
import styles from './styles.module.css';
import { useReviewContext } from '../../../../review/context';
import { revealReviewImage, useReviewKeys } from '../../../../review/useReviewKeys';
import { CROP_NAMES, imageKey, imageUrl } from '../../../../review/utils';

export function TagCards() {
  const v = useReviewContext();
  const [expanded, setExpanded] = useState<string>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const current = v.tags.visibleTags.find((pair) => imageKey(...pair) === expanded);
  useEffect(() => {
    if (!current) setExpanded(undefined);
  }, [current]);
  function handleClose() {
    setExpanded(undefined);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  const gallery = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!expanded) revealReviewImage(gallery.current?.querySelector('.focused .imageButton'));
  }, [v.tags.singleKey, expanded]);
  const active = current ?? v.tags.focused;
  function handlePreview() {
    if (active)
      v.setPreviewImage(
        imageUrl(active[0], 'tag', v.state!.updated_at, active[1]),
        v.tags.visibleTags.map(([s, c]) => imageUrl(s, 'tag', v.state!.updated_at, c)),
      );
  }
  useReviewKeys(v.stage === 'tag' && !v.busy, {
    preview: active ? handlePreview : undefined,
    undo:
      v.tool === 'batch' && !v.processing && v.state?.tag_edit_undo
        ? () => v.handleAction('undoTagEdit')
        : undefined,
    save:
      v.tool === 'single'
        ? (advance) => {
            if (!v.tags.focused?.[1].tag_current || v.processing) return;
            if (advance) {
              if (current) handleClose();
              v.handleAction('saveSingleNext');
            } else if (v.singleDirty) v.handleAction('saveSingle');
          }
        : undefined,
    step: (direction) => {
      const list = v.tags.visibleTags;
      const index = active ? list.indexOf(active) : direction > 0 ? -1 : list.length;
      const next = list[index + direction];
      if (!next) return;
      if (current) setExpanded(imageKey(...next));
      else v.guardDraft(() => v.tags.handleFocus(next));
    },
    cancel: () => {
      if (current) handleClose();
      else if (v.tool === 'batch' && v.preview) v.handleAction('closePreview');
      else if (v.tags.focused) v.guardDraft(() => v.tags.handleFocus());
    },
  });
  return (
    <div className={styles.gallery}>
      <div ref={gallery} inert={!!current} id='tagCards' tabIndex={0} aria-label='可选择的样本列表'>
        {v.tags.visibleTags.map((pair) => {
          const [s, c] = pair,
            k = imageKey(s, c),
            selected = c.tag_current && v.tags.selected.has(k),
            focused = v.tags.singleKey === k;
          const label = `${s.relative} ${CROP_NAMES[c.kind]}`;
          return (
            <article
              key={k}
              className={`card${selected ? ' selected' : ''}${focused ? ' focused' : ''}`}
              title={`${s.relative} · ${CROP_NAMES[c.kind]} · ${c.tag_current ? '标签已生成' : '标签已过期，请重新打标后再编辑或批量选择'}`}
            >
              <button
                className='imageButton'
                data-review-image=''
                aria-label={`选择 ${label}`}
                aria-pressed={focused}
                disabled={v.busy}
                onClick={() => v.guardDraft(() => v.tags.handleFocus(focused ? undefined : pair))}
              >
                <img
                  src={imageUrl(s, 'tag_thumbnail', v.state!.updated_at, c)}
                  alt={label}
                  loading='lazy'
                  width={140}
                  height={140}
                />
              </button>
              <button
                type='button'
                className={styles.zoom}
                title='在列表区放大'
                aria-label={`放大 ${label}`}
                onClick={(e) => {
                  trigger.current = e.currentTarget;
                  setExpanded(k);
                }}
              >
                <svg
                  width='17'
                  height='17'
                  viewBox='0 0 24 24'
                  fill='none'
                  stroke='currentColor'
                  strokeWidth='2'
                  aria-hidden='true'
                >
                  <circle cx='10' cy='10' r='7' />
                  <path d='M15 15l6 6M6 10h8M10 6v8' />
                </svg>
              </button>
              <input
                type='checkbox'
                checked={selected}
                disabled={!c.tag_current}
                data-selection={k}
                aria-label={`批量选择 ${label}`}
                onChange={(event) => {
                  const checked = event.target.checked;
                  v.tags.setSelected((previous) => {
                    const next = new Set(previous);
                    if (checked) next.add(k);
                    else next.delete(k);
                    return next;
                  });
                }}
              />
              {!c.tag_current && <span className={styles.expired}>过期</span>}
            </article>
          );
        })}
        {!v.tags.visibleTags.length ? (
          <p className='emptyState'>暂无匹配样本。可切换到“标签筛选”调整条件，或在裁切审核完成后开始打标。</p>
        ) : null}
      </div>
      {current && (
        <div className={styles.large}>
          <button className='imageButton' data-review-image='' aria-label='查看大图' onClick={handlePreview}>
            <img
              alt={current[0].relative}
              src={
                v.stage === 'tag' ? imageUrl(current[0], 'tag', v.state!.updated_at, current[1]) : undefined
              }
            />
          </button>
          {v.tool === 'single' && expanded !== v.tags.singleKey && (
            <button
              className={styles.edit}
              disabled={v.busy}
              onClick={() => v.guardDraft(() => v.tags.handleFocus(current))}
            >
              仅预览 · 切换编辑此图
            </button>
          )}
          <button
            autoFocus
            data-review-image=''
            className={styles.zoom}
            aria-label='缩小并返回图片列表'
            title='缩小并返回图片列表'
            onClick={handleClose}
          >
            <svg
              width='17'
              height='17'
              viewBox='0 0 24 24'
              fill='none'
              stroke='currentColor'
              strokeWidth='2'
              aria-hidden='true'
            >
              <circle cx='10' cy='10' r='7' />
              <path d='M15 15l6 6M6 10h8' />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
