import { useState } from 'react';
import { TagInput } from '../TagInput';
import { DisclosureSummary } from '../../../../components/DisclosureSummary';
import { useReviewContext } from '../../../../review/context';
import { CROP_NAMES, imageUrl } from '../../../../review/utils';

export function SingleEditor() {
  const v = useReviewContext();
  const [previewOpen, setPreviewOpen] = useState(false);
  return (
    <div
      id='singleToolPanel'
      role='tabpanel'
      aria-labelledby='singleToolTab'
      className='panelScroll'
      hidden={v.tool !== 'single'}
    >
      <h2>单图标签{v.singleDirty && ' · 未保存'}</h2>
      <p className='hint'>点击左侧缩略图选择图片。Ctrl + S 保存，Ctrl + Enter 保存并继续。</p>
      <p id='singleName'>
        {v.tags.focused ? `${v.tags.focused[0].relative} · ${CROP_NAMES[v.tags.focused[1].kind]}` : ''}
      </p>
      <details onToggle={(event) => setPreviewOpen(event.currentTarget.open)}>
        <DisclosureSummary>图片预览</DisclosureSummary>
        <img
          id='singlePreview'
          alt='当前编辑样本'
          hidden={!v.tags.focused}
          src={
            v.stage === 'tag' && v.tool === 'single' && previewOpen && v.tags.focused
              ? imageUrl(v.tags.focused[0], 'tag', v.state!.updated_at, v.tags.focused[1])
              : undefined
          }
        />
      </details>
      <p id='singleNotes' className='bad reviewTagFont'>
        {v.tags.focused
          ? [
              ...(!v.tags.focused[1].tag_current ? ['标签已过期，请重新打标后再编辑。'] : []),
              ...(v.tags.focused[1].tag.auto_removed.length
                ? [
                    `${v.tags.focused[1].tag.restore_raw ? '已恢复自动删除' : '自动删除'}：${v.tags.focused[1].tag.auto_removed.join(', ')}`,
                  ]
                : []),
              ...(v.tags.focused[1].tag.suggestions || []),
            ].join('\n')
          : ''}
      </p>
      <TagInput
        field='singleCaption'
        label='标签'
        disabled={v.processing || !v.tags.focused?.[1].tag_current}
        rows={8}
        placeholder='逗号分隔…'
        suggest
      />
      <div className='compactActions'>
        <button
          id='saveSingle'
          className='primary'
          disabled={v.processing || !v.singleDirty || !v.tags.focused?.[1].tag_current}
          onClick={() => v.handleAction('saveSingle')}
        >
          保存此图标签
        </button>
      </div>
    </div>
  );
}
