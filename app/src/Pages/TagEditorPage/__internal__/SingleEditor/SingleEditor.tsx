import { DisclosureSummary } from '../../../../components/DisclosureSummary';
import { TagAutocomplete } from '../../../../components/TagAutocomplete';
import { useReviewContext } from '../../../../review/context';
import { CROP_NAMES, imageUrl } from '../../../../review/utils';

export function SingleEditor() {
  const v = useReviewContext();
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
      <details>
        <DisclosureSummary>图片预览</DisclosureSummary>
        <img
          id='singlePreview'
          alt='当前编辑样本'
          hidden={!v.tags.focused}
          src={
            v.tags.focused
              ? imageUrl(v.tags.focused[0], 'tag', v.state!.updated_at, v.tags.focused[1])
              : undefined
          }
        />
      </details>
      <p id='singleNotes' className='bad'>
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
      <label>
        标签
        <TagAutocomplete
          id='singleCaption'
          date={v.state?.config.danbooru_date}
          disabled={v.processing || !v.tags.focused?.[1].tag_current}
          rows={8}
          placeholder='逗号分隔…'
          spellCheck='false'
          value={v.fields.singleCaption}
          onValueChange={(value) => v.handleField('singleCaption', value)}
        />
      </label>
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
