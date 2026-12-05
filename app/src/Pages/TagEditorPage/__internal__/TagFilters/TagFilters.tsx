import { Select } from '../../../../components/Select';
import { useReviewContext } from '../../../../review/context';
import { CROP_NAMES, imageUrl } from '../../../../review/utils';
import { TagChoices } from '../TagChoices';

export function TagFilters() {
  const v = useReviewContext();
  return (
    <section id='tagFilters' className='panelScroll' hidden={v.stage !== 'tag'}>
      <div className='sampleFilterToolbar'>
        <label>
          裁切类型
          <Select
            id='kind'
            value={v.fields.kind}
            onChange={(value) => v.handleField('kind', value)}
            options={[
              { value: '', label: '全部' },
              { value: 'full', label: '完整图' },
              { value: 'head', label: '头部' },
              { value: 'upper', label: '腰上' },
              { value: 'knees', label: '膝盖以上' },
              { value: 'eyes_calf', label: '眼睛到小腿' },
              { value: 'lower', label: '下半身' },
              { value: 'manual', label: '手动' },
            ]}
          />
        </label>
        <button id='resetTagFilters' disabled={v.busy} onClick={() => v.handleAction('resetTagFilters')}>
          清除筛选
        </button>
      </div>
      <div className='tagConditionGrid'>
        <div className='fieldRow filterCondition'>
          <label>
            包含标签
            <input
              id='hasTag'
              name='hasTag'
              placeholder='例如 white shirt, skirt…'
              autoComplete='off'
              spellCheck='false'
              value={v.fields.hasTag}
              onChange={(event) => v.handleField('hasTag', event.target.value)}
            />
          </label>
          <label>
            包含逻辑
            <Select
              id='hasLogic'
              value={v.fields.hasLogic}
              onChange={(value) => v.handleField('hasLogic', value)}
              options={[
                { value: 'all', label: 'AND · 同时' },
                { value: 'any', label: 'OR · 任意' },
              ]}
            />
          </label>
        </div>
        <div className='fieldRow filterCondition'>
          <label>
            排除标签
            <input
              id='notTag'
              name='notTag'
              placeholder='例如 full body…'
              autoComplete='off'
              spellCheck='false'
              value={v.fields.notTag}
              onChange={(event) => v.handleField('notTag', event.target.value)}
            />
          </label>
          <label>
            排除逻辑
            <Select
              id='notLogic'
              value={v.fields.notLogic}
              onChange={(value) => v.handleField('notLogic', value)}
              options={[
                { value: 'any', label: 'OR · 排除任意' },
                { value: 'all', label: 'AND · 排除全部' },
              ]}
            />
          </label>
        </div>
      </div>
      <hr />
      <div className='tagListHeading'>
        <h3>
          标签列表{' '}
          <small id='vocabularyCount'>{`${v.tags.vocabulary.length} / ${v.tags.vocabularyTotal}`}</small>
        </h3>
        <div className='tagFocus'>
          <span id='tagFocusName'>
            {v.tags.focused
              ? `${v.tags.focused[0].relative} · ${CROP_NAMES[v.tags.focused[1].kind]}`
              : '全部图片的标签'}
          </span>
          <button
            id='viewFocusedImage'
            hidden={!v.tags.focused}
            disabled={v.busy}
            onClick={() => {
              if (v.tags.focused)
                v.setPreviewImage(imageUrl(v.tags.focused[0], 'tag', v.state!.updated_at, v.tags.focused[1]));
            }}
          >
            查看大图
          </button>
          <button
            id='showAllTags'
            hidden={!v.tags.focused}
            disabled={v.busy}
            onClick={() => v.handleAction('showAllTags')}
          >
            显示全部标签
          </button>
        </div>
      </div>
      <div className='tagSearchToolbar'>
        <label>
          搜索标签
          <input
            id='tagSearch'
            type='search'
            placeholder='搜索标签名称…'
            value={v.fields.tagSearch}
            onChange={(event) => v.handleField('tagSearch', event.target.value)}
          />
        </label>
        <label>
          匹配
          <Select
            id='tagSearchMode'
            value={v.fields.tagSearchMode}
            onChange={(value) => v.handleField('tagSearchMode', value)}
            options={[
              { value: 'contains', label: '包含' },
              { value: 'prefix', label: '前缀' },
              { value: 'suffix', label: '后缀' },
              { value: 'exact', label: '完整标签' },
              { value: 'regex', label: '正则表达式' },
            ]}
          />
        </label>
        <label>
          排序
          <Select
            id='tagSort'
            value={v.fields.tagSort}
            onChange={(value) => v.handleField('tagSort', value)}
            options={[
              { value: 'frequency', label: '出现频率' },
              { value: 'alpha', label: '字母顺序' },
            ]}
          />
        </label>
        <label>
          顺序
          <Select
            id='tagOrder'
            value={v.fields.tagOrder}
            onChange={(value) => v.handleField('tagOrder', value)}
            options={[
              { value: 'desc', label: '降序' },
              { value: 'asc', label: '升序' },
            ]}
          />
        </label>
      </div>
      <p id='tagSearchError' className='error' role='status'>
        {v.tags.vocabularyError}
      </p>
      <p className='hint'>点击标签加入包含条件；点击 − 加入排除条件。数字为基础筛选中含此标签的图片数。</p>
      <div id='tagVocabulary' className='tagVocabulary'>
        <TagChoices />
      </div>
    </section>
  );
}
