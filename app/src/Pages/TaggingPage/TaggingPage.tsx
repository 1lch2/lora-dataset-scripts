import { revealReviewImage, useReviewKeys } from '../../review/useReviewKeys';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useIsFetching, useMutation, useQueryClient } from '@tanstack/react-query';
import formStyles from '../../components/FormControls/styles.module.css';
import { RangeInput } from '../../components/RangeInput';
import { Select } from '../../components/Select';
import { getRunInfo, updateReview } from '../../api/client';
import type { EditRequest, RatingTag, TaggingFilters, TaggingMode } from '../../api/types';
import { useReviewContext } from '../../review/context';
import { imageKey, imageUrl } from '../../review/utils';
import { DEFAULT_FILTERS, previewSampleTags } from './taggingUtils';
import type { TaggingSample, PreviewTag, TagSort, TagSorting } from './types';
import styles from './styles.module.css';

const SCORE_TICKS = [0, 0.2, 0.4, 0.6, 0.8, 1];
const ALL_SORTING: TagSorting = { sort: 'count', order: 'desc' };
const SAMPLE_SORTING: TagSorting = { sort: 'alpha', order: 'asc' };
type RatingFilter = RatingTag | 'all' | 'unrated';
const RATING_OPTIONS = [
  { value: 'all', label: '全部分级' },
  { value: 'rating:g', label: 'rating:g · 一般' },
  { value: 'rating:s', label: 'rating:s · 敏感' },
  { value: 'rating:q', label: 'rating:q · 可疑' },
  { value: 'rating:e', label: 'rating:e · 露骨' },
  { value: 'unrated', label: '未分级' },
] as const;

function matchesRating(tags: RatingTag[], filter: RatingFilter) {
  if (filter === 'all') return true;
  return filter === 'unrated' ? !tags.length : tags.includes(filter);
}

function scoreStyle(score: number): CSSProperties {
  return { '--score-tint': `${score * 100}%` } as CSSProperties;
}

interface ThresholdControlProps {
  label: string;
  value: number;
  disabled: boolean;
  onChange: (value: number) => void;
}

function ThresholdControl({ label, value, disabled, onChange }: ThresholdControlProps) {
  return (
    <label className={styles.slider}>
      <span>
        {label}
        <span className={formStyles.valueBadge} aria-hidden='true'>
          {value.toFixed(2)}
        </span>
      </span>
      <RangeInput
        aria-label={label}
        min={0.01}
        max={1}
        step={0.01}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

export function TaggingPage() {
  const v = useReviewContext();
  const client = useQueryClient();
  const retagDialog = useRef<HTMLDialogElement>(null);
  const retagTitle = useId();
  const retagDescription = useId();
  const thresholdsTitle = useId();
  const refreshing = useIsFetching({ queryKey: ['run'], exact: true }) > 0;
  const [loadedJobId, setLoadedJobId] = useState(v.job.status === 'running' ? undefined : v.job.id);
  const [resultLoadError, setResultLoadError] = useState('');
  const tagging = v.job.status === 'running' && v.job.action === 'start_tag';
  const awaitingResults = v.job.action === 'start_tag' && v.job.id !== loadedJobId;
  const handleLoadResults = useCallback(async () => {
    setResultLoadError('');
    try {
      await client.fetchQuery({ queryKey: ['run'], queryFn: getRunInfo });
      setLoadedJobId(v.job.id);
    } catch (error) {
      setResultLoadError((error as Error).message);
    }
  }, [client, v.job.id]);
  useEffect(() => {
    if (awaitingResults && !tagging) void handleLoadResults();
  }, [awaitingResults, tagging, handleLoadResults]);
  const [mode, setMode] = useState<TaggingMode>(v.state?.tagging_options?.mode || 'wd');
  const [filters, setFilters] = useState<TaggingFilters>(
    v.state?.tagging_options?.filters || DEFAULT_FILTERS,
  );
  const [sampleKey, setSampleKey] = useState<string>();
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');
  const [allSorting, setAllSorting] = useState(ALL_SORTING);
  const [sampleSorting, setSampleSorting] = useState(SAMPLE_SORTING);
  const samples = useMemo<TaggingSample[]>(
    () =>
      v.sources.flatMap((source) =>
        source.candidates.flatMap((candidate) => {
          if (candidate.status !== 'accepted' || !candidate.tag_current || !candidate.tag) return [];
          return [
            {
              key: imageKey(source, candidate),
              source: source.id,
              candidate: candidate.id,
              name: `${source.relative} · ${candidate.id}`,
              tags: candidate.tag.tags,
              evidence: candidate.tag.evidence,
              ratingTags: candidate.tag.ratingTags ?? [],
              removed: candidate.tag.auto_removed,
              image: imageUrl(source, 'tag', v.state?.updated_at || '', candidate),
            },
          ];
        }),
      ),
    [v.sources, v.state?.updated_at],
  );
  const [scope, setScope] = useState<'current' | 'filtered' | 'all'>('all');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [beforeAdjust, setBeforeAdjust] = useState(filters);
  const [lastSample, setLastSample] = useState<string>();
  const scored = samples.filter((sample) => sample.evidence);
  const visibleSamples = samples.filter((sample) => matchesRating(sample.ratingTags, ratingFilter));
  const selectedSample = visibleSamples.find((sample) => sample.key === sampleKey);
  const current = visibleSamples.find((sample) => sample.key === lastSample) ?? visibleSamples[0];
  const selected = useMemo(() => (selectedSample ? [selectedSample] : samples), [samples, selectedSample]);
  const hasScores = selectedSample ? !!selectedSample.evidence : scored.length > 0;
  const sorting = selectedSample ? sampleSorting : allSorting;
  const setSorting = selectedSample ? setSampleSorting : setAllSorting;
  const defaultSorting = selectedSample ? SAMPLE_SORTING : ALL_SORTING;
  const { sort: tagSort, order: tagOrder } =
    sorting.sort === 'confidence' && !hasScores ? defaultSorting : sorting;
  const filteredScored = visibleSamples.filter((sample) => sample.evidence);
  const ranges = {
    current: selectedSample?.evidence ? [selectedSample] : [],
    filtered: filteredScored,
    all: scored,
  };
  const targets = ranges[scope];
  const scopeLabel = { current: '当前图片', filtered: '当前筛选', all: '全部有效样本' }[scope];
  function handleSample(key?: string) {
    setSampleKey(key);
    if (key) {
      setLastSample(key);
      if (adjusting && !scored.some((sample) => sample.key === key)) handleCancelAdjust();
    }
    setScope(key ? 'current' : ratingFilter === 'all' ? 'all' : 'filtered');
  }
  function handleRating(value: RatingFilter) {
    setRatingFilter(value);
    if (selectedSample && !matchesRating(selectedSample.ratingTags, value)) {
      setSampleKey(undefined);
      setScope('filtered');
      v.showToast('当前图片已被筛选隐藏，已返回全部结果。写入范围为当前筛选。', 'info');
    } else if (!selectedSample) setScope(value === 'all' ? 'all' : 'filtered');
    else setScope('current');
  }
  useEffect(() => {
    if (sampleKey && !selectedSample && !awaitingResults && !tagging) {
      setSampleKey(undefined);
      setScope('filtered');
    }
  }, [sampleKey, selectedSample, awaitingResults, tagging]);
  function handleAdjust() {
    setBeforeAdjust(filters);
    setSettingsOpen(false);
    setAdjusting(true);
  }
  const preview = useMemo(() => {
    if (selectedSample) return previewSampleTags(selectedSample, filters);

    const tagsByName = new Map<string, PreviewTag>();
    for (const sample of selected) {
      for (const tag of previewSampleTags(sample, filters).tags) {
        const existing = tagsByName.get(tag.name);
        if (!existing) {
          tagsByName.set(tag.name, tag);
          continue;
        }
        existing.count++;
        if (tag.score !== undefined && (existing.score === undefined || tag.score > existing.score))
          existing.score = tag.score;
      }
    }
    return { tags: [...tagsByName.values()], filtered: undefined };
  }, [selected, selectedSample, filters]);
  const sortedTags = useMemo(
    () =>
      [...preview.tags].sort((a, b) => {
        const alphabetical = a.name.localeCompare(b.name, 'en');
        let difference = tagSort === 'count' ? a.count - b.count : alphabetical;
        if (tagSort === 'confidence' && a.score !== b.score) {
          if (a.score === undefined) return 1;
          if (b.score === undefined) return -1;
          difference = a.score - b.score;
        }
        return (tagOrder === 'desc' ? -difference : difference) || alphabetical;
      }),
    [preview.tags, tagOrder, tagSort],
  );

  function handleTagSort(sort: TagSort) {
    setSorting({ sort, order: sort === 'alpha' ? 'asc' : 'desc' });
  }

  function handleFilter(key: keyof TaggingFilters, value: number) {
    setFilters((previous) => ({ ...previous, [key]: value }));
  }

  const mutation = useMutation({
    mutationFn: (data: EditRequest) => updateReview(data, v.session.token),
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: async (_result, data) => {
      if (data.action === 'restore_captions') {
        setSettingsOpen(false);
        setRatingFilter('all');
        if (adjusting) handleCancelAdjust();
      }
      if (data.action === 'filter_tagging') setAdjusting(false);
      if (data.action === 'start_tag') {
        setSettingsOpen(false);
        setAdjusting(false);
        client.setQueryData(['job'], {
          ...v.job,
          status: 'running',
          action: 'start_tag',
          total: v.samples.length,
          done: 0,
        });
        v.showToast('打标任务已开始。', 'info');
      } else
        v.showToast(
          data.action === 'restore_captions' ? '已重新导入源 TXT。' : '已应用阈值并更新工作标签。',
          'success',
        );
      await Promise.all([
        client.invalidateQueries({ queryKey: ['run'] }),
        client.invalidateQueries({ queryKey: ['job'] }),
      ]);
    },
    onError: (error: Error, data) => {
      if (data.action === 'start_tag') v.showFailure({ title: '打标启动失败', errors: [error.message] });
      else v.showToast(error.message, 'error');
    },
    onSettled: () => v.setDatasetSwitching(false),
  });
  const disabled = v.processing || mutation.isPending || awaitingResults;
  function handleCancelAdjust() {
    setFilters(beforeAdjust);
    setAdjusting(false);
  }
  function handlePreviewSample() {
    if (selectedSample)
      v.setPreviewImage(
        selectedSample.image,
        visibleSamples.map((sample) => sample.image),
      );
  }
  const selectedRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    revealReviewImage(selectedRef.current);
  }, [sampleKey]);
  useReviewKeys(v.stage === 'tagging' && !disabled, {
    step: (direction) => {
      const index = selectedSample
        ? visibleSamples.indexOf(selectedSample)
        : direction > 0
          ? -1
          : visibleSamples.length;
      const next = visibleSamples[index + direction];
      if (next) handleSample(next.key);
    },
    preview: selectedSample ? handlePreviewSample : undefined,
    cancel: () => {
      if (adjusting) handleCancelAdjust();
      else if (settingsOpen) setSettingsOpen(false);
      else if (selectedSample) handleSample();
    },
  });
  const canApplyFilters =
    !disabled &&
    targets.some(({ evidence }) => {
      if (!evidence) return false;
      const saved = evidence.filters;
      return (
        filters.wd !== saved.wd ||
        filters.pixai !== saved.pixai ||
        filters.commonWd !== saved.commonWd ||
        filters.commonPixai !== saved.commonPixai
      );
    });
  const prepared = v.state?.config.crop_mode === 'prepared';
  const hasResults = samples.length > 0 && !tagging && !awaitingResults;
  const hasExistingTags = v.samples.some((candidate) => candidate.tag);
  const canStart = !disabled && v.ready && v.samples.length > 0;

  function handleStart(replaceConfirmed: boolean) {
    if (!canStart) return;
    if (v.box && (!v.candidate?.box || v.box.some((value, index) => value !== v.candidate?.box?.[index]))) {
      v.showToast('当前裁框尚未保存，请返回裁切页保存或取消修改。', 'error');
      return;
    }
    if (hasExistingTags && !replaceConfirmed) {
      retagDialog.current?.showModal();
      return;
    }
    mutation.mutate({ action: 'start_tag', tagging: { mode, filters }, replaceConfirmed });
  }
  function handleApply() {
    if (!canApplyFilters) return;
    if (
      !window.confirm(
        `将当前阈值应用到「${scopeLabel}」${targets.length} 份样本，并替换工作标签（包括人工编辑和已应用的检查修订）。原始模型分数保留，可调低阈值恢复。`,
      )
    )
      return;
    mutation.mutate({
      action: 'filter_tagging',
      filters,
      selections: targets.map(({ source, candidate }) => ({ source, candidate })),
    });
  }
  function handleRestore() {
    if (
      !window.confirm(
        '重新读取导入来源中的同名 TXT，替换当前完整图的工作标签？\n源文件不变；裁片标签不受影响。',
      )
    )
      return;
    mutation.mutate({ action: 'restore_captions', replaceConfirmed: true });
  }
  const mixed = mode === 'mixed' || scored.some((sample) => sample.evidence?.mode === 'mixed');
  const showWd = mixed || mode === 'wd' || scored.some((sample) => sample.evidence?.mode === 'wd');
  const showPixai = mixed || mode === 'pixai' || scored.some((sample) => sample.evidence?.mode === 'pixai');
  const thresholds = (
    <fieldset
      className={`${formStyles.fieldCard} ${styles.thresholds}`}
      aria-labelledby={thresholdsTitle}
      disabled={disabled}
    >
      <h3 id={thresholdsTitle} className={formStyles.fieldTitle}>
        标签保留下限
      </h3>
      <div className={styles.thresholdGrid}>
        {showWd ? (
          <ThresholdControl
            label='WD 独立下限'
            value={filters.wd}
            disabled={disabled}
            onChange={(value) => handleFilter('wd', value)}
          />
        ) : null}
        {showPixai ? (
          <ThresholdControl
            label='PixAI 独立下限'
            value={filters.pixai}
            disabled={disabled}
            onChange={(value) => handleFilter('pixai', value)}
          />
        ) : null}
        {mixed ? (
          <>
            <ThresholdControl
              label='共同支持 · WD 下限'
              value={filters.commonWd}
              disabled={disabled}
              onChange={(value) => handleFilter('commonWd', value)}
            />
            <ThresholdControl
              label='共同支持 · PixAI 下限'
              value={filters.commonPixai}
              disabled={disabled}
              onChange={(value) => handleFilter('commonPixai', value)}
            />
          </>
        ) : null}
      </div>
      {mixed ? <p>任一独立下限达标，或两项共同下限同时达标，即可合并保留。</p> : null}
    </fieldset>
  );
  const settings = (
    <section className={`${styles.controls} ${formStyles.controls}`} aria-label='打标设置'>
      {!hasResults && <h2>打标设置</h2>}
      <div className={styles.toolbar}>
        <label>
          打标模型
          <Select
            value={mode}
            disabled={disabled}
            onChange={setMode}
            options={[
              { value: 'wd', label: 'WD EVA02 Large v3' },
              { value: 'pixai', label: 'PixAI v1.0' },
              { value: 'mixed', label: '混合 · WD + PixAI' },
            ]}
          />
        </label>
        <button
          type='button'
          className='primary'
          disabled={!canStart}
          aria-haspopup={hasExistingTags ? 'dialog' : undefined}
          onClick={() => handleStart(false)}
        >
          {tagging ? '正在打标…' : hasExistingTags ? '重新打标' : '开始打标'}
        </button>
        {prepared ? (
          <button type='button' disabled={disabled} onClick={handleRestore}>
            重新导入源 TXT
          </button>
        ) : null}
      </div>
      {hasExistingTags ? (
        <dialog
          ref={retagDialog}
          className={styles.retagDialog}
          aria-labelledby={retagTitle}
          aria-describedby={retagDescription}
          onClose={({ currentTarget }) => {
            const confirmed = currentTarget.returnValue === 'confirm';
            currentTarget.returnValue = '';
            if (confirmed) handleStart(true);
          }}
        >
          <h1 id={retagTitle}>确认重新打标</h1>
          <p id={retagDescription}>
            将重新打标当前数据集全部 {v.samples.length} 份已接受样本，并<strong>覆盖工作标签</strong>
            ，包括「标签编辑」中已保存的修改和「标签检查」中已应用的修订。
          </p>
          <p className={styles.retagDirectory}>{v.state?.config.run_dir}</p>
          {prepared ? <p>可通过「重新导入源 TXT」恢复完整图的导入标签。</p> : null}
          <form className={styles.retagActions} method='dialog'>
            <button type='submit' value='cancel' autoFocus>
              取消
            </button>
            <button type='submit' className='primary' value='confirm' disabled={!canStart}>
              确认重新打标
            </button>
          </form>
        </dialog>
      ) : null}
      <p>打标范围为当前数据集全部 {v.samples.length} 份 已接受样本。</p>
      {tagging ? (
        <p role='status'>
          已处理 {v.job.done} / {v.job.total} 份。
        </p>
      ) : null}
      {awaitingResults && !tagging && !resultLoadError ? <p role='status'>正在读取打标结果…</p> : null}
      {resultLoadError ? (
        <div className={styles.toolbar}>
          <p role='alert'>{resultLoadError}</p>
          <button type='button' disabled={refreshing} onClick={handleLoadResults}>
            重新读取结果
          </button>
        </div>
      ) : null}
      {!v.ready ? <p role='status'>{v.stageStatus}</p> : null}
    </section>
  );
  if (!hasResults) {
    return (
      <main id='taggingView' role='tabpanel' aria-labelledby='taggingTab' className={styles.setup}>
        <div className={styles.setupContent}>
          {settings}
          {thresholds}
        </div>
      </main>
    );
  }

  return (
    <main id='taggingView' role='tabpanel' aria-labelledby='taggingTab' className={styles.page}>
      <section className={styles.gallery} aria-label='打标样本'>
        <div className={styles.galleryHeading}>
          <strong>
            {visibleSamples.length} / {samples.length} 份打标样本
          </strong>
          <Select<RatingFilter>
            aria-label='打标图片分级'
            labelClassName='reviewTagFont'
            value={ratingFilter}
            options={RATING_OPTIONS}
            onChange={handleRating}
            disabled={disabled}
          />
        </div>
        <div className={styles.thumbnails}>
          {!visibleSamples.length && (
            <p className='emptyState'>
              当前分级没有样本。<button onClick={() => handleRating('all')}>清除分级筛选</button>
            </p>
          )}
          {visibleSamples.map((sample) => (
            <button
              key={sample.key}
              type='button'
              className={styles.thumbnail}
              ref={selectedSample === sample ? selectedRef : undefined}
              data-review-image=''
              title={sample.name}
              aria-label={`查看 ${sample.name} 的标签${sample.ratingTags.length ? ` · ${sample.ratingTags.join(' · ')}` : ''}`}
              aria-pressed={selectedSample === sample}
              disabled={disabled}
              onClick={() => handleSample(sample.key)}
            >
              <img src={sample.image} alt='' loading='lazy' width={140} height={140} />
              <span>{sample.name}</span>
              {sample.ratingTags.length ? (
                <span className='reviewTagFont'>{sample.ratingTags.join(' · ')}</span>
              ) : null}
            </button>
          ))}
        </div>
      </section>
      <section className={styles.results} aria-label='打标工作区'>
        <section className={styles.filterPanel} aria-label='打标结果与设置'>
          <div className={styles.toolbar}>
            <div className={formStyles.segmented} role='group' aria-label='浏览范围'>
              <button aria-pressed={!selectedSample} onClick={() => handleSample()}>
                全部结果
              </button>
              <button
                aria-pressed={!!selectedSample}
                disabled={!current}
                onClick={() => handleSample(current?.key)}
              >
                当前图片
              </button>
            </div>
            <button
              className={styles.previewButton}
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen(!settingsOpen)}
            >
              打标设置 {settingsOpen ? '▴' : '▾'}
            </button>
          </div>
          {settingsOpen && settings}
          {settingsOpen && !scored.length && thresholds}
          <div className={styles.toolbar}>
            <p>
              {selectedSample ? '当前图片' : `全部 ${samples.length} 份有效结果`} ·{' '}
              {hasScores ? (
                <>
                  {(selectedSample?.evidence?.mode ?? v.state?.tagging_options?.mode) === 'mixed' &&
                    '混合模型 · '}
                  {showWd && `WD ${filters.wd.toFixed(2)} `}
                  {showPixai && `PixAI ${filters.pixai.toFixed(2)} `}
                  {mixed && `· 共同支持 ${filters.commonWd.toFixed(2)} / ${filters.commonPixai.toFixed(2)}`}
                </>
              ) : (
                '工作标签'
              )}
            </p>
            {hasScores && !adjusting && (
              <button onClick={handleAdjust} disabled={disabled}>
                调整阈值
              </button>
            )}
          </div>
        </section>
        <section className={styles.tagPreview} aria-label={selectedSample ? '样本标签预览' : '全部标签预览'}>
          {selected.length ? (
            <>
              {selectedSample && (
                <div className={styles.sampleInfo}>
                  <h2 className={styles.sampleName} title={selectedSample.name}>
                    {selectedSample.name}
                  </h2>
                  <p>
                    内容分级 ·{' '}
                    <span className='reviewTagFont'>{selectedSample.ratingTags.join(' · ') || '未分级'}</span>
                  </p>
                </div>
              )}
              <div className={`${styles.toolbar} ${formStyles.controls}`}>
                <strong className={styles.kept}>
                  {hasScores ? '保留标签' : '工作标签'} {sortedTags.length}
                  {preview.filtered !== undefined && ` · 过滤 ${preview.filtered}`}
                </strong>
                {(hasScores || !selectedSample) && (
                  <label htmlFor='taggingTagSort'>
                    排序
                    <Select<TagSort>
                      id='taggingTagSort'
                      value={tagSort}
                      onChange={handleTagSort}
                      options={[
                        ...(hasScores ? [{ value: 'confidence' as const, label: '置信度' }] : []),
                        { value: 'alpha', label: '字母顺序' },
                        ...(!selectedSample ? [{ value: 'count' as const, label: '数量' }] : []),
                      ]}
                    />
                  </label>
                )}
                <label htmlFor='taggingTagOrder'>
                  {selectedSample && !hasScores ? '字母顺序' : '顺序'}
                  <Select
                    id='taggingTagOrder'
                    value={tagOrder}
                    onChange={(order) => setSorting({ sort: tagSort, order })}
                    options={[
                      { value: 'desc', label: '降序' },
                      { value: 'asc', label: '升序' },
                    ]}
                  />
                </label>
                {selectedSample ? (
                  <button className={styles.previewButton} type='button' onClick={handlePreviewSample}>
                    查看大图
                  </button>
                ) : null}
              </div>
              <div
                className={styles.tagScroll}
                key={JSON.stringify([selectedSample?.key, tagSort, tagOrder])}
              >
                {sortedTags.length ? (
                  <ul className={styles.chips} role='list' aria-label='预览标签'>
                    {sortedTags.map(({ name, score, count }) => (
                      <li
                        className={styles.result}
                        key={name}
                        data-scored={score !== undefined}
                        style={score !== undefined ? scoreStyle(score) : undefined}
                      >
                        <span>
                          <span className='reviewTagFont'>{name}</span>
                          {!selectedSample && <span className={styles.chipScore}> [{count}]</span>}
                        </span>
                        {score !== undefined && (
                          <span className={styles.chipScore}>
                            <span className='sr-only'>置信度 </span>
                            {score.toFixed(2)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>{hasScores ? '当前阈值下没有保留标签。' : '暂无工作标签。'}</p>
                )}
              </div>
            </>
          ) : null}
        </section>
        {adjusting && hasScores && (
          <section className={`${styles.adjust} ${formStyles.controls}`} aria-label='调整阈值'>
            {thresholds}
            <div className={styles.toolbar}>
              <div className={styles.scopes} role='radiogroup' aria-label='写入范围'>
                <strong>写入范围</strong>
                {(['current', 'filtered', 'all'] as const).map((value) => (
                  <label key={value}>
                    <input
                      type='radio'
                      name='writeScope'
                      value={value}
                      disabled={
                        disabled ||
                        (value === 'current' && !selectedSample?.evidence) ||
                        (value === 'filtered' && !filteredScored.length)
                      }
                      checked={scope === value}
                      onChange={() => setScope(value)}
                    />
                    {value === 'current'
                      ? '当前图'
                      : value === 'all'
                        ? `全部 ${scored.length}`
                        : `筛选 ${filteredScored.length}`}
                  </label>
                ))}
              </div>
              <button disabled={disabled} onClick={handleCancelAdjust}>
                取消
              </button>
              <button type='button' className='primary' disabled={!canApplyFilters} onClick={handleApply}>
                应用至 {targets.length} 张
              </button>
            </div>
          </section>
        )}
        {hasScores && !adjusting && (
          <footer className={styles.legend}>
            <p>原始置信度 · {selectedSample ? '双模型取较高分' : '同名标签取最高分'}</p>
            <ul className={styles.legendScale} role='list' aria-label='置信度色阶'>
              {SCORE_TICKS.map((score) => (
                <li key={score}>
                  <span className={styles.scoreColor} style={scoreStyle(score)} aria-hidden='true' />
                  {String(score)}
                </li>
              ))}
            </ul>
          </footer>
        )}
      </section>
    </main>
  );
}
