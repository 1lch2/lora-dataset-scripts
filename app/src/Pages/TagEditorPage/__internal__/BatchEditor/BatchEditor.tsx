import { useTagCategories } from '../../useTagCategories';
import { Fragment, useState } from 'react';
import styles from './styles.module.css';
import { DisclosureSummary } from '../../../../components/DisclosureSummary';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { Select } from '../../../../components/Select';
import { NavigationIcon } from '../../../../components/NavigationIcon';
import { TagAutocomplete } from '../../../../components/TagAutocomplete';
import { useReviewContext } from '../../../../review/context';
import { handleTabKeys, splitTags } from '../../../../review/utils';
import { TagChoices } from '../TagChoices';

export function BatchEditor() {
  const v = useReviewContext();
  const [typing, setTyping] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [cleanup, setCleanup] = useState(false);
  const terms = splitTags(v.fields[v.tagInput]);
  const categoryOf = useTagCategories([
    ...(v.mode === 'remove' && !expanded && !typing ? terms.slice(0, 4) : []),
    ...(v.preview?.examples.flatMap((row) => [...row.before, ...row.after]) ?? []),
  ]);
  function renderTags(tags: string[]) {
    return tags.map((tag, index) => (
      <Fragment key={index}>
        {index > 0 && ', '}
        <span data-tag-category={categoryOf(tag)}>{tag}</span>
      </Fragment>
    ));
  }
  function handleOperation(mode: string) {
    setCleanup(false);
    setExpanded(false);
    v.setField('tagOperation', mode);
  }
  const undo = v.state?.tag_edit_undo;
  return (
    <div
      id='batchToolPanel'
      role='tabpanel'
      aria-labelledby='batchToolTab'
      className={styles.panel}
      hidden={v.tool !== 'batch'}
    >
      <div className={styles.inputs}>
        <div className='batchDedupe'>
          <button
            id='dedupeTags'
            className='withIcon'
            title='对数据集内全部可编辑图片去重，不受筛选和勾选影响'
            disabled={v.processing || !v.tags.allTargets.length}
            onClick={() => v.handleAction('dedupeTags')}
          >
            <NavigationIcon name='dedupe' />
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
              已勾选 {v.tags.checkedImages.length} 张
            </button>
          </div>
          <small id='selectionHint'>
            {v.tags.targets.length ? `手动编辑 ${v.tags.editedCount} 张` : '没有可编辑目标'}
            {v.fields.editScope === 'selected' &&
              v.tags.outside.length > 0 &&
              ` · 筛选外 ${v.tags.outside.length} 张`}
          </small>
        </div>
        <div className={styles.operation} hidden={cleanup}>
          <span>操作模式</span>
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
              className='withIcon'
              aria-selected={v.mode === 'add'}
              disabled={v.busy}
              onClick={() => handleOperation('add')}
              tabIndex={v.mode === 'add' ? 0 : -1}
            >
              <NavigationIcon name='plus' />
              添加
            </button>
            <button
              role='tab'
              data-operation='match'
              className='withIcon'
              aria-selected={v.mode === 'match'}
              tabIndex={v.mode === 'match' ? 0 : -1}
              disabled={v.busy}
              onClick={() => handleOperation('match')}
            >
              <NavigationIcon name='replace' />
              搜索替换
            </button>
            <button
              role='tab'
              data-operation='remove'
              className='withIcon'
              aria-selected={v.mode === 'remove'}
              tabIndex={v.mode === 'remove' ? 0 : -1}
              disabled={v.busy}
              onClick={() => handleOperation('remove')}
            >
              <NavigationIcon name='trash' />
              批量删除
            </button>
          </div>
        </div>
        {!cleanup && ['add', 'remove'].includes(v.mode) && (
          <div className={styles.entry} id='tagInputGroup'>
            <label id='tagInputLabel' htmlFor='editTags'>
              {v.mode === 'remove' ? '待删标签' : '添加标签'}
            </label>
            {v.mode === 'remove' && !expanded && terms.length > 0 && !typing ? (
              <div className={styles.tokens} role='group' aria-labelledby='tagInputLabel'>
                {terms.slice(0, 4).map((tag) => (
                  <button
                    key={tag}
                    title={tag}
                    data-tag-category={categoryOf(tag)}
                    aria-label={`移除待删标签 ${tag}`}
                    onClick={() => v.setField('removalTags', terms.filter((t) => t !== tag).join(', '))}
                  >
                    {tag} ×
                  </button>
                ))}
                {terms.length > 4 && <small>另 {terms.length - 4} 个</small>}
              </div>
            ) : (
              <TagAutocomplete
                key={v.tagInput}
                id='editTags'
                date={v.state?.config.danbooru_date}
                enabled={v.mode === 'add'}
                aria-labelledby='tagInputLabel'
                onFocus={() => setTyping(true)}
                onBlur={() => setTyping(false)}
                name='editTags'
                rows={expanded ? 4 : 1}
                placeholder='例如 white shirt, blue skirt…'
                autoComplete='off'
                spellCheck='false'
                value={v.fields[v.tagInput]}
                onValueChange={(value) => v.handleField(v.tagInput, value)}
              />
            )}
            <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? '收起' : '展开输入'}
            </button>
            {v.mode === 'add' && (
              <label className='checkLabel'>
                <input
                  id='prependTags'
                  type='checkbox'
                  checked={v.checks.prependTags}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    v.setChecks((previous) => ({ ...previous, prependTags: checked }));
                  }}
                />
                前置
              </label>
            )}
          </div>
        )}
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
        <div id='matchInputs' hidden={cleanup || v.mode !== 'match'}>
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
            <TagAutocomplete
              as='input'
              id='matchReplacement'
              date={v.state?.config.danbooru_date}
              enabled={v.fields.matchMode === 'exact'}
              placeholder='留空则删除命中的整个标签'
              autoComplete='off'
              spellCheck='false'
              value={v.fields.matchReplacement}
              onValueChange={(value) => v.handleField('matchReplacement', value)}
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
      </div>
      <div className={styles.preview} id='batchPreview' hidden={!v.preview || cleanup} aria-live='polite'>
        {v.preview ? (
          <>
            <strong>{`${v.preview.total} 张目标中，${v.preview.changed} 张将改变（尚未保存）`}</strong>
            {v.preview.examples.map((row, i) => (
              <details key={i}>
                <DisclosureSummary>{row.name}</DisclosureSummary>
                <p>修改前：{renderTags(row.before)}</p>
                <p>修改后：{renderTags(row.after)}</p>
              </details>
            ))}
          </>
        ) : null}
      </div>
      <section
        hidden={!!v.preview || cleanup}
        className={styles.picker}
        aria-label={v.mode === 'remove' ? '选择待删除标签' : '标签列表与图片筛选'}
      >
        <div className={styles.search}>
          <label htmlFor='frequencySearch'>搜索标签</label>
          <input
            id='frequencySearch'
            type='search'
            placeholder='筛选可选标签'
            value={v.fields.frequencySearch}
            onChange={(event) => v.handleField('frequencySearch', event.target.value)}
          />
          <label htmlFor='frequencySearchMode'>匹配</label>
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
          <label htmlFor='frequencySort'>排序</label>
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
          <label htmlFor='frequencyOrder'>顺序</label>
          <Select
            id='frequencyOrder'
            value={v.fields.frequencyOrder}
            onChange={(value) => v.handleField('frequencyOrder', value)}
            options={[
              { value: 'asc', label: '升序' },
              { value: 'desc', label: '降序' },
            ]}
          />
        </div>
        <div className={styles.hints}>
          <small>
            {v.mode === 'remove' ? '点击切换待删除项，不影响图片筛选' : '点击标签筛选图片，点击 − 排除'}
          </small>
          <span id='commonTags' title={v.tags.commonTags.join(', ') || '无'}>
            共同标签：{v.tags.commonTags.length ? renderTags(v.tags.commonTags) : '无'}
          </span>
          <div id='removeSelectionActions' hidden={v.mode !== 'remove'}>
            <button
              id='chooseRemovalTags'
              disabled={v.busy}
              onClick={() => v.handleAction('chooseRemovalTags')}
            >
              选择显示标签
            </button>
            <button
              id='clearRemovalTags'
              disabled={v.busy}
              onClick={() => v.handleAction('clearRemovalTags')}
            >
              清空待删除标签
            </button>
          </div>
        </div>
        <p id='frequencySearchError' className='error' role='status'>
          {v.tags.frequencyError}
        </p>
        <div id='frequencies'>
          <TagChoices frequency />
          {!v.tags.frequencies.length && !v.tags.frequencyError && <span>没有匹配的标签</span>}
        </div>
      </section>
      <section className={styles.cleanup} hidden={!cleanup}>
        <h3>恢复与导出清理</h3>
        <p className='hint'>恢复会撤销当前操作范围内的人工标签修改及构图自动删除。</p>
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
      </section>
      <footer className={styles.footer}>
        <button
          hidden={!!v.preview && !cleanup}
          disabled={v.previewPending}
          aria-expanded={cleanup}
          onClick={() => setCleanup(!cleanup)}
        >
          {cleanup ? '返回选标' : '恢复与导出清理'}
        </button>
        <strong id='selectedCount'>
          {['add', 'remove'].includes(v.mode) && !cleanup ? `${terms.length} 个标签 · ` : ''}目标{' '}
          {v.tags.targets.length} 张
        </strong>
        {!cleanup && (
          <>
            <button
              id='previewTags'
              disabled={!v.preview && (v.applyDisabled || v.previewPending)}
              onClick={() => v.handleAction(v.preview ? 'closePreview' : 'previewTags')}
            >
              {v.preview ? '返回选标' : '预览修改'}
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
                    remove: `删除 ${terms.length} 个标签`,
                    replace: '应用替换',
                    match: '应用搜索替换',
                  } as Record<string, string>
                )[v.mode]
              }
              {' · '}
              {v.fields.editScope === 'selected' ? '已勾选' : '当前筛选'} {v.tags.targets.length} 张
            </button>
          </>
        )}
      </footer>
    </div>
  );
}
