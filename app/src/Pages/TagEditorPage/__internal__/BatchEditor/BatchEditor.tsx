import { DisclosureSummary } from '../../../../components/DisclosureSummary';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { Select } from '../../../../components/Select';
import { useReviewContext } from '../../../../review/context';
import { handleTabKeys } from '../../../../review/utils';
import { TagChoices } from '../TagChoices';

export function BatchEditor() {
  const v = useReviewContext();
  const undo = v.state?.tag_edit_undo;
  return (
    <div
      id='batchToolPanel'
      role='tabpanel'
      aria-labelledby='batchToolTab'
      className='panelScroll'
      hidden={v.tool !== 'batch'}
    >
      <div className='batchDedupe'>
        <button
          id='dedupeTags'
          title='对数据集内全部可编辑图片去重，不受筛选和勾选影响'
          disabled={v.processing || !v.tags.allTargets.length}
          onClick={() => v.handleAction('dedupeTags')}
        >
          标签去重 · 全部 {v.tags.allTargets.length} 张
        </button>
        {undo && (
          <button
            id='undoTagEdit'
            disabled={v.processing}
            title='仅撤销上一次实际修改标签的删除或替换，保留之后的添加和去重'
            onClick={() => v.handleAction('undoTagEdit')}
          >
            撤销上次{undo.mode === 'remove' ? '批量删除' : '批量替换'} · {undo.count} 张
          </button>
        )}
      </div>
      <div className='batchScope'>
        <span>操作范围</span>
        <div className={formStyles.segmented} id='editScope' role='group' aria-label='操作范围'>
          <button
            type='button'
            aria-pressed={v.fields.editScope === 'filtered'}
            onClick={() => v.handleField('editScope', 'filtered')}
          >
            当前筛选 {v.tags.filteredKeys.size} 张
          </button>
          <button
            type='button'
            aria-pressed={v.fields.editScope === 'selected'}
            onClick={() => v.handleField('editScope', 'selected')}
          >
            已勾选 {v.tags.selections.length} 张
          </button>
        </div>
        <strong id='selectedCount'>{`目标 ${v.tags.targets.length} 张`}</strong>
      </div>
      <p id='selectionHint' className='hint'>
        {v.tags.targets.length
          ? `将应用到${v.fields.editScope === 'filtered' ? '筛选中可编辑的' : '勾选的'} ${v.tags.targets.length} 张，其中 ${v.tags.editedCount} 张有手动编辑记录。${v.fields.editScope === 'selected' && v.tags.outside.length ? `包含筛选外的 ${v.tags.outside.length} 张。` : ''}`
          : '没有可编辑目标。请勾选图片或切换操作范围；过期标签须重新打标。'}
      </p>
      <div
        id='batchTabs'
        className={formStyles.segmented}
        role='tablist'
        aria-label='批量操作'
        onKeyDown={handleTabKeys}
      >
        <button
          role='tab'
          data-operation='add'
          aria-selected={v.mode === 'add'}
          disabled={v.busy}
          onClick={() => v.setField('tagOperation', 'add')}
          tabIndex={v.mode === 'add' ? 0 : -1}
        >
          添加
        </button>
        <button
          role='tab'
          data-operation='match'
          aria-selected={v.mode === 'match'}
          tabIndex={v.mode === 'match' ? 0 : -1}
          disabled={v.busy}
          onClick={() => v.setField('tagOperation', 'match')}
        >
          搜索替换
        </button>
        <button
          role='tab'
          data-operation='remove'
          aria-selected={v.mode === 'remove'}
          tabIndex={v.mode === 'remove' ? 0 : -1}
          disabled={v.busy}
          onClick={() => v.setField('tagOperation', 'remove')}
        >
          批量删除
        </button>
      </div>
      <label hidden={true}>
        操作
        <Select
          id='tagOperation'
          value={v.fields.tagOperation}
          onChange={(value) => v.handleField('tagOperation', value)}
          options={[
            { value: 'add', label: '添加标签／触发词' },
            { value: 'remove', label: '删除标签' },
            { value: 'replace', label: '替换标签' },
            { value: 'match', label: '匹配替换／删除' },
          ]}
        />
      </label>
      <label id='tagInputGroup' hidden={!['add', 'remove'].includes(v.mode)}>
        <span id='tagInputLabel'>{v.mode === 'remove' ? '待删除标签' : '添加标签／触发词'}</span>
        <textarea
          key={v.tagInput}
          id='editTags'
          name='editTags'
          rows={2}
          placeholder='例如 white shirt, blue skirt…'
          autoComplete='off'
          spellCheck='false'
          value={v.fields[v.tagInput]}
          onChange={(event) => v.handleField(v.tagInput, event.target.value)}
        ></textarea>
      </label>
      <div id='replaceInputs' hidden={v.mode !== 'replace'}>
        <label>
          原标签
          <input
            id='oldTag'
            name='oldTag'
            autoComplete='off'
            spellCheck='false'
            value={v.fields.oldTag}
            onChange={(event) => v.handleField('oldTag', event.target.value)}
          />
        </label>
        <label>
          新标签
          <input
            id='newTag'
            name='newTag'
            autoComplete='off'
            spellCheck='false'
            value={v.fields.newTag}
            onChange={(event) => v.handleField('newTag', event.target.value)}
          />
        </label>
      </div>
      <label id='prependGroup' className='checkLabel' hidden={v.mode !== 'add'}>
        <input
          id='prependTags'
          type='checkbox'
          checked={v.checks.prependTags}
          onChange={(event) => {
            const checked = event.target.checked;
            v.setChecks((previous) => ({ ...previous, prependTags: checked }));
          }}
        />
        添加到最前面
      </label>
      <div id='matchInputs' hidden={v.mode !== 'match'}>
        <label>
          原标签／查找文本
          <input
            id='matchSearch'
            autoComplete='off'
            spellCheck='false'
            value={v.fields.matchSearch}
            onChange={(event) => v.handleField('matchSearch', event.target.value)}
          />
        </label>
        <label>
          编辑标签／替换为
          <input
            id='matchReplacement'
            placeholder='留空则删除命中的整个标签'
            autoComplete='off'
            spellCheck='false'
            value={v.fields.matchReplacement}
            onChange={(event) => v.handleField('matchReplacement', event.target.value)}
          />
        </label>
        <div className='fieldRow'>
          <label>
            匹配方式
            <Select
              id='matchMode'
              value={v.fields.matchMode}
              onChange={(value) => v.handleField('matchMode', value)}
              options={[
                { value: 'exact', label: '完整标签' },
                { value: 'contains', label: '包含文本' },
                { value: 'prefix', label: '前缀' },
                { value: 'suffix', label: '后缀' },
                { value: 'regex', label: '正则表达式' },
              ]}
            />
          </label>
          <label id='matchCaseGroup' className='checkLabel'>
            <input
              id='matchCase'
              type='checkbox'
              checked={v.checks.matchCase}
              onChange={(event) => {
                const checked = event.target.checked;
                v.setChecks((previous) => ({ ...previous, matchCase: checked }));
              }}
            />
            区分大小写
          </label>
        </div>
        <p className='hint'>替换匹配文本；留空删除命中的标签。正则支持 \g&lt;1&gt;，逗号生成多个标签。</p>
      </div>
      <div className='batchApply'>
        <button
          id='previewTags'
          disabled={v.applyDisabled || v.previewPending}
          onClick={() => v.handleAction('previewTags')}
        >
          预览修改
        </button>
        <button
          id='applyTags'
          data-mode={v.mode}
          className='primary'
          disabled={v.applyDisabled}
          onClick={() => v.handleAction('applyTags')}
        >
          {
            (
              {
                add: '应用添加',
                remove: '删除选中标签',
                replace: '应用替换',
                match: '应用搜索替换',
              } as Record<string, string>
            )[v.mode]
          }
          {' · '}
          {v.fields.editScope === 'selected' ? '已勾选' : '当前筛选'} {v.tags.targets.length} 张
        </button>
      </div>
      <div id='batchPreview' hidden={!v.preview} aria-live='polite'>
        {v.preview ? (
          <>
            <strong>{`${v.preview.total} 张目标中，${v.preview.changed} 张将改变（尚未保存）`}</strong>
            {v.preview.examples.map((row, i) => (
              <details key={i}>
                <DisclosureSummary>{row.name}</DisclosureSummary>
                <p>修改前：{row.before.join(', ')}</p>
                <p>修改后：{row.after.join(', ')}</p>
              </details>
            ))}
          </>
        ) : null}
      </div>
      <section
        className='batchTagPicker'
        aria-label={v.mode === 'remove' ? '选择待删除标签' : '标签列表与图片筛选'}
      >
        <h3>{v.mode === 'remove' ? '选择待删除标签' : '标签列表与图片筛选'}</h3>
        <p id='batchTagHint' className='hint'>
          {v.mode === 'remove'
            ? '点击标签或 − 切换待删除项，不改变图片筛选和勾选。'
            : '点击标签筛选左侧图片；点击 − 排除包含该标签的图片。'}
        </p>
        <p id='commonTags' className='hint'>{`共同标签：${v.tags.commonTags}`}</p>
        <div className='fieldRow'>
          <label>
            搜索标签
            <input
              id='frequencySearch'
              type='search'
              placeholder='筛选可选标签'
              value={v.fields.frequencySearch}
              onChange={(event) => v.handleField('frequencySearch', event.target.value)}
            />
          </label>
          <label>
            匹配
            <Select
              id='frequencySearchMode'
              value={v.fields.frequencySearchMode}
              onChange={(value) => v.handleField('frequencySearchMode', value)}
              options={[
                { value: 'contains', label: '包含' },
                { value: 'prefix', label: '前缀' },
                { value: 'suffix', label: '后缀' },
                { value: 'exact', label: '完整' },
                { value: 'regex', label: '正则' },
              ]}
            />
          </label>
        </div>
        <div className='fieldRow'>
          <label>
            排序
            <Select
              id='frequencySort'
              value={v.fields.frequencySort}
              onChange={(value) => v.handleField('frequencySort', value)}
              options={[
                { value: 'alpha', label: '字母顺序' },
                { value: 'frequency', label: '出现频率' },
                { value: 'length', label: '标签长度' },
              ]}
            />
          </label>
          <label>
            顺序
            <Select
              id='frequencyOrder'
              value={v.fields.frequencyOrder}
              onChange={(value) => v.handleField('frequencyOrder', value)}
              options={[
                { value: 'asc', label: '升序' },
                { value: 'desc', label: '降序' },
              ]}
            />
          </label>
        </div>
        <p id='frequencySearchError' className='error' role='status'>
          {v.tags.frequencyError}
        </p>
        <div id='removeSelectionActions' className='compactActions' hidden={v.mode !== 'remove'}>
          <button
            id='chooseRemovalTags'
            disabled={v.busy}
            onClick={() => v.handleAction('chooseRemovalTags')}
          >
            选择显示标签
          </button>
          <button id='clearRemovalTags' disabled={v.busy} onClick={() => v.handleAction('clearRemovalTags')}>
            清空待删除标签
          </button>
        </div>
        <div id='frequencies'>
          <TagChoices frequency />
        </div>
      </section>
      <details>
        <DisclosureSummary>恢复与导出清理</DisclosureSummary>
        <p className='hint'>恢复会撤销选中图片的人工标签修改及构图自动删除。</p>
        <button
          data-mode='restore'
          disabled={v.processing || !v.tags.targets.length}
          onClick={() => v.handleAction('restore')}
        >
          恢复原始打标 · {v.tags.targets.length} 张
        </button>
        <label>
          导出时额外删除
          <textarea
            id='dropTags'
            name='dropTags'
            rows={3}
            placeholder='服装变体名称，精确匹配…'
            spellCheck='false'
            value={v.fields.dropTags}
            onChange={(event) => v.handleField('dropTags', event.target.value)}
          ></textarea>
        </label>
        <button id='saveDrop' disabled={v.processing} onClick={() => v.handleAction('saveDrop')}>
          保存清理列表
        </button>
      </details>
    </div>
  );
}
