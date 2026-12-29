import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTagCategories } from './useTagCategories';
import { RangeInput } from '../../components/RangeInput';
import { NavigationIcon } from '../../components/NavigationIcon';
import { CROP_NAMES, imageKey, imageUrl, handleTabKeys, splitTags } from '../../review/utils';
import styles from './styles.module.css';
import formStyles from '../../components/FormControls/styles.module.css';
import { useReviewContext } from '../../review/context';

import { TagFilters } from './__internal__/TagFilters';
import { BatchEditor } from './__internal__/BatchEditor';
import { SingleEditor } from './__internal__/SingleEditor';
import { ImageFilter } from './__internal__/ImageFilter';
import { TagCards } from './__internal__/TagCards';

export function TagEditorPage() {
  const v = useReviewContext();
  const categoryOf = useTagCategories(splitTags(v.fields.hasTag + ',' + v.fields.notTag));
  const [thumbnailSize, setThumbnailSize] = useState(110);
  const [selectionView, setSelectionView] = useState<'checked' | 'outside'>();
  const selectionDialog = useRef<HTMLDialogElement>(null);
  const { checkedImages, outside, filteredKeys } = v.tags;
  const selectionPreview = selectionView === 'outside' ? outside : checkedImages;
  useEffect(() => {
    if (selectionView) selectionDialog.current?.showModal();
  }, [selectionView]);
  return (
    <main id='tagView' role='tabpanel' aria-labelledby='tagTab'>
      <section
        className='tagGallery'
        aria-label='标签样本'
        style={{ '--tag-thumbnail-size': `${thumbnailSize}px` } as CSSProperties}
      >
        <div className={styles.heading}>
          <div className={styles.row}>
            <strong id='visibleCount' aria-live='polite'>
              全部 {v.tags.allImages.length} · 当前显示 {v.tags.visibleTags.length} · 已勾选{' '}
              {checkedImages.length}
            </strong>
            <button
              className='withIcon'
              id='resetTagView'
              disabled={v.busy}
              onClick={() => v.handleAction('resetTagView')}
              title='清空当前图片、勾选、标签筛选与搜索、图片过滤及待过滤列表'
            >
              <NavigationIcon name='reset' />
              全部复位
            </button>
          </div>
          <div className={styles.actions}>
            <button
              className='withIcon'
              id='selectOnlyVisible'
              disabled={v.busy || !filteredKeys.size}
              onClick={() => v.handleAction('selectOnlyVisible')}
            >
              <NavigationIcon name='squareCheck' />
              仅选择当前结果
            </button>
            <button
              className='withIcon'
              id='selectVisible'
              disabled={v.busy || !filteredKeys.size}
              onClick={() => v.handleAction('selectVisible')}
            >
              <NavigationIcon name='squarePlus' />
              追加选择当前结果
            </button>
            <button
              className='withIcon'
              id='clearSelection'
              disabled={v.busy || (!checkedImages.length && !v.tags.focused)}
              onClick={() => v.handleAction('clearSelection')}
            >
              <NavigationIcon name='squareX' />
              清空选择
            </button>
            <button
              className='withIcon'
              disabled={!checkedImages.length}
              onClick={() => setSelectionView('checked')}
            >
              <NavigationIcon name='eye' />
              仅看勾选
            </button>
          </div>
          {outside.length > 0 && (
            <div className={styles.row}>
              <span>
                已勾选 {checkedImages.length} 张，其中 {outside.length} 张不在当前筛选中
              </span>
              <button onClick={() => setSelectionView('outside')}>查看这 {outside.length} 张</button>
            </div>
          )}
          <div className={styles.search}>
            <div className={styles.conditions} aria-label='当前图片筛选'>
              {v.tags.imageFilter !== null && (
                <button disabled={v.busy} onClick={() => v.handleAction('resetImageFilter')}>
                  图片 {v.tags.filterCount} <NavigationIcon name='close' />
                </button>
              )}
              {(['hasTag', 'notTag'] as const).map((name) => {
                const terms = splitTags(v.fields[name]);
                if (!terms.length) return null;
                const include = name === 'hasTag';
                const logic = include ? v.fields.hasLogic : v.fields.notLogic;
                return terms.map((term, i) => (
                  <button
                    key={name + term}
                    data-tag-category={categoryOf(term)}
                    disabled={v.busy}
                    aria-label={`移除${include ? '包含' : '排除'}条件 ${term}`}
                    onClick={() => {
                      const next = terms.filter((t) => t !== term);
                      v.setField(name, next.join(', '));
                      if (include)
                        v.tags.setClickedTags(
                          (previous) => new Set([...previous].filter((t) => next.includes(t))),
                        );
                    }}
                  >
                    {i === 0 ? (include ? '包含 ' : '排除 ') : logic === 'all' ? '且 ' : '或 '}
                    <span className='reviewTagFont'>{term}</span> <NavigationIcon name='close' />
                  </button>
                ));
              })}
              {!splitTags(v.fields.hasTag + ',' + v.fields.notTag).length && v.tags.imageFilter === null && (
                <span>未设置筛选条件</span>
              )}
            </div>
            <label>
              缩略图大小
              <RangeInput
                min={80}
                max={200}
                step={10}
                value={thumbnailSize}
                onChange={(event) => setThumbnailSize(event.target.valueAsNumber)}
              />
            </label>
          </div>
        </div>
        <TagCards />
        {selectionView && (
          <dialog
            ref={selectionDialog}
            className={styles.preview}
            aria-labelledby='selectionTitle'
            onClose={() => setSelectionView(undefined)}
          >
            <div className={styles.row}>
              <h2 id='selectionTitle'>
                {selectionView === 'outside' ? '筛选外已勾选' : '已勾选'} · {selectionPreview.length} 张
              </h2>
              <button onClick={() => selectionDialog.current?.close()}>关闭</button>
            </div>
            <div className={styles.grid}>
              {selectionPreview.map(([source, candidate]) => {
                const url = imageUrl(source, 'tag', v.state!.updated_at, candidate);
                const label = source.relative + ' · ' + CROP_NAMES[candidate.kind];
                return (
                  <button
                    className='imageButton'
                    key={imageKey(source, candidate)}
                    title={label}
                    onClick={() =>
                      v.setPreviewImage(
                        url,
                        selectionPreview.map(([s, c]) => imageUrl(s, 'tag', v.state!.updated_at, c)),
                      )
                    }
                  >
                    <img src={url} alt={label} loading='lazy' />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </dialog>
        )}
      </section>
      <aside className={`tagTools ${formStyles.controls}`} aria-label='标签工具'>
        <div
          className={`tagToolTabs ${formStyles.segmented}`}
          role='tablist'
          aria-label='标签工具'
          onKeyDown={handleTabKeys}
        >
          <button
            id='filterToolTab'
            className='withIcon'
            role='tab'
            aria-controls='filterToolPanel'
            aria-selected={v.tool === 'filter'}
            disabled={v.busy}
            onClick={() => v.setTool('filter')}
            tabIndex={v.tool === 'filter' ? 0 : -1}
          >
            <NavigationIcon name='filter' />
            标签筛选
          </button>
          <button
            id='selectionToolTab'
            className='withIcon'
            role='tab'
            aria-controls='selectionToolPanel'
            aria-selected={v.tool === 'selection'}
            tabIndex={v.tool === 'selection' ? 0 : -1}
            disabled={v.busy}
            onClick={() => v.setTool('selection')}
          >
            <NavigationIcon name='image' />
            {v.tags.imageFilter === null ? '图片过滤' : `图片过滤 (${v.tags.filterCount})`}
          </button>
          <button
            id='batchToolTab'
            className='withIcon'
            role='tab'
            aria-controls='batchToolPanel'
            aria-selected={v.tool === 'batch'}
            tabIndex={v.tool === 'batch' ? 0 : -1}
            disabled={v.busy}
            onClick={() => v.setTool('batch')}
          >
            <NavigationIcon name='layers' />
            批量编辑
          </button>
          <button
            id='singleToolTab'
            className='withIcon'
            role='tab'
            aria-controls='singleToolPanel'
            aria-selected={v.tool === 'single'}
            tabIndex={v.tool === 'single' ? 0 : -1}
            disabled={v.busy}
            onClick={() => v.setTool('single')}
          >
            <NavigationIcon name='tag' />
            单图编辑
          </button>
        </div>
        <div
          id='filterToolPanel'
          role='tabpanel'
          aria-labelledby='filterToolTab'
          className='panelScroll'
          hidden={v.tool !== 'filter'}
        >
          <TagFilters />
        </div>
        <ImageFilter />
        <BatchEditor />
        <SingleEditor />
      </aside>
    </main>
  );
}
