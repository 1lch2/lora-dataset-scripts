import { revealReviewImage, useReviewKeys } from '../../review/useReviewKeys';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useIsFetching, useMutation, useQueryClient } from '@tanstack/react-query';
import formStyles from '../../components/FormControls/styles.module.css';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { RangeInput } from '../../components/RangeInput';
import { Select } from '../../components/Select';
import { SourceDataActions, UndoDeleteSourceButton } from '../../components/SourceDataActions';
import { TagResultList } from '../../components/TagResultList';
import { scoreStyle, sortTags } from '../../components/TagResultList/tagResults';
import type { PreviewTag, TagSort, TagSorting } from '../../components/TagResultList/types';
import { getRunInfo, updateReview } from '../../api/client';
import type { EditRequest, TaggingFilters, TaggingMode } from '../../api/types';
import { useReviewContext } from '../../review/context';
import { imageKey, imageUrl } from '../../review/utils';
import { DEFAULT_FILTERS, previewSampleTags } from './taggingUtils';
import type { TaggingSample } from './types';
import styles from './styles.module.css';

const SCORE_TICKS = [0, 0.2, 0.4, 0.6, 0.8, 1];
const ALL_SORTING: TagSorting = { sort: 'count', order: 'desc' };
const SAMPLE_SORTING: TagSorting = { sort: 'alpha', order: 'asc' };
const RATING_OPTIONS = [
  { value: 'all', label: '全部分级' },
  { value: 'rating:g', label: 'rating:g · 一般' },
  { value: 'rating:s', label: 'rating:s · 敏感' },
  { value: 'rating:q', label: 'rating:q · 可疑' },
  { value: 'rating:e', label: 'rating:e · 露骨' },
  { value: 'unrated', label: '未分级' },
] as const;
type RatingFilter = (typeof RATING_OPTIONS)[number]['value'];
type SampleFilter = RatingFilter | 'untagged';

function matchesFilter({ tagged, ratingTags }: TaggingSample, filter: SampleFilter) {
  if (filter === 'all') return true;
  if (filter === 'untagged') return !tagged;
  return tagged && (filter === 'unrated' ? !ratingTags.length : ratingTags.includes(filter));
}

function taggingRange(
  visible: TaggingSample[],
  filter: SampleFilter,
  checked: Set<string>,
  current?: TaggingSample,
) {
  const selected = visible.filter((sample) => checked.has(sample.key));
  if (selected.length) return { scope: '已勾选', targets: selected };
  if (current) return { scope: '当前图片', targets: [current] };
  if (filter === 'all') return { scope: '全部', targets: visible, all: true };
  return { scope: filter === 'untagged' ? '未打标' : '当前筛选', targets: visible };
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
  const [confirmation, setConfirmation] = useState<'retag' | 'apply' | 'restore'>();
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
  const [sampleFilter, setSampleFilter] = useState<SampleFilter>('all');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [allSorting, setAllSorting] = useState(ALL_SORTING);
  const [sampleSorting, setSampleSorting] = useState(SAMPLE_SORTING);
  const samples = useMemo<TaggingSample[]>(
    () =>
      v.sources.flatMap((source) =>
        source.candidates.flatMap((candidate) => {
          if (candidate.status !== 'accepted') return [];
          const tag = candidate.tag_current ? candidate.tag : undefined;
          const updated = v.state?.updated_at || '';
          const imageKind = tag ? 'tag' : candidate.box ? 'crop' : 'original';
          return [
            {
              key: imageKey(source, candidate),
              source: source.id,
              candidate: candidate.id,
              name: `${source.relative} · ${candidate.id}`,
              tagged: !!tag,
              hasExistingTag: !!candidate.tag,
              tags: tag?.tags ?? [],
              evidence: tag?.evidence,
              ratingTags: tag?.ratingTags ?? [],
              removed: tag?.auto_removed ?? [],
              image: imageUrl(source, imageKind, updated, candidate),
              thumbnail: imageUrl(source, 'thumbnail', updated, candidate),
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
  const results = useMemo(() => samples.filter((sample) => sample.tagged), [samples]);
  const untaggedOnly = sampleFilter === 'untagged';
  const scored = results.filter((sample) => sample.evidence);
  const visibleSamples = samples.filter((sample) => matchesFilter(sample, sampleFilter));
  const selectedSample = visibleSamples.find((sample) => sample.key === sampleKey);
  const current = visibleSamples.find((sample) => sample.key === lastSample) ?? visibleSamples[0];
  const {
    scope: taggingScope,
    targets: taggingTargets,
    all: tagAll,
  } = taggingRange(visibleSamples, sampleFilter, checked, selectedSample);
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
    setScope(key ? 'current' : sampleFilter === 'all' ? 'all' : 'filtered');
  }
  function handleSampleFilter(value: SampleFilter) {
    setSampleFilter(value);
    setChecked(new Set());
    if (value === 'untagged') {
      if (adjusting) handleCancelAdjust();
      setSampleKey(undefined);
      setScope('filtered');
      return;
    }
    if (selectedSample && !matchesFilter(selectedSample, value)) {
      setSampleKey(undefined);
      setScope('filtered');
      v.showToast('当前图片已被筛选隐藏，已返回全部结果。写入范围为当前筛选。', 'info');
    } else if (!selectedSample) setScope(value === 'all' ? 'all' : 'filtered');
    else setScope('current');
  }
  function handleCheck(key: string, value: boolean) {
    setChecked((previous) => {
      const next = new Set(previous);
      if (value) next.add(key);
      else next.delete(key);
      return next;
    });
  }
  useEffect(() => {
    setChecked(new Set());
  }, [v.state?.updated_at]);
  useEffect(() => {
    if (adjusting && !hasScores) {
      setFilters(beforeAdjust);
      setAdjusting(false);
    }
  }, [adjusting, hasScores, beforeAdjust]);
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
    for (const sample of results) {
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
  }, [results, selectedSample, filters]);
  const sortedTags = useMemo(
    () => sortTags(preview.tags, tagSort, tagOrder),
    [preview.tags, tagOrder, tagSort],
  );

  function handleTagSort(sort: TagSort) {
    setSorting({ sort, order: sort === 'alpha' ? 'asc' : 'desc' });
  }

  function handleFilter(key: keyof TaggingFilters, value: number) {
    setFilters((previous) => ({ ...previous, [key]: value }));
  }

  const mutation = useMutation({
    mutationFn: (data: EditRequest) => updateReview(data, v.session.token, v.state),
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: async (_result, data) => {
      if (data.action === 'restore_captions') {
        setSettingsOpen(false);
        setSampleFilter('all');
        if (adjusting) handleCancelAdjust();
      }
      if (data.action === 'filter_tagging') setAdjusting(false);
      if (data.action === 'start_tag') {
        setSettingsOpen(false);
        setAdjusting(false);
        setChecked(new Set());
        client.setQueryData(['job'], {
          ...v.job,
          status: 'running',
          action: 'start_tag',
          total: Array.isArray(data.selections) ? data.selections.length : samples.length,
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
  const datasetScope = v.state?.incremental ? '本批增量数据' : '当前数据集';
  const showGallery = samples.length > 0 && !tagging && !awaitingResults;
  const hasExistingTags = taggingTargets.some((sample) => sample.hasExistingTag);
  const needsForge = v.settings.data?.configured === false;
  const showSettings = settingsOpen || !results.length || needsForge;
  const hasPreview = selectedSample?.tagged ?? !!results.length;
  const canStart = !disabled && !needsForge && v.ready && taggingTargets.length > 0;
  const taggingLabel = `${taggingScope} · ${taggingTargets.length} 张`;

  function handleStart(replaceConfirmed: boolean) {
    if (!canStart) return;
    if (v.box && (!v.candidate?.box || v.box.some((value, index) => value !== v.candidate?.box?.[index]))) {
      v.showToast('当前裁框尚未保存，请返回裁切页保存或取消修改。', 'error');
      return;
    }
    if (hasExistingTags && !replaceConfirmed) {
      setConfirmation('retag');
      return;
    }
    mutation.mutate({
      action: 'start_tag',
      tagging: { mode, filters },
      replaceConfirmed,
      selections: tagAll ? undefined : taggingTargets.map(({ source, candidate }) => ({ source, candidate })),
    });
  }
  function handleConfirm() {
    setConfirmation(undefined);
    if (confirmation === 'retag') return handleStart(true);
    if (confirmation === 'restore') {
      mutation.mutate({ action: 'restore_captions', replaceConfirmed: true });
      return;
    }
    if (!canApplyFilters) return;
    mutation.mutate({
      action: 'filter_tagging',
      filters,
      selections: targets.map(({ source, candidate }) => ({ source, candidate })),
    });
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
  const startButton = (
    <button
      type='button'
      className='primary'
      disabled={!canStart}
      aria-haspopup={hasExistingTags ? 'dialog' : undefined}
      onClick={() => handleStart(false)}
    >
      {hasExistingTags ? '重新打标' : '开始打标'}（{taggingLabel}）
    </button>
  );
  const settings = (
    <section className={`${styles.controls} ${formStyles.controls}`} aria-label='打标设置'>
      {!showGallery && <h2>{tagging ? '正在打标…' : '打标设置'}</h2>}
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
        {prepared ? (
          <button
            type='button'
            disabled={disabled}
            aria-haspopup='dialog'
            onClick={() => setConfirmation('restore')}
          >
            重新导入源 TXT
          </button>
        ) : null}
      </div>
      {needsForge && (
        <div className='flex items-center gap-2'>
          <p>打标前请安装并启用 WD14 Tagger 插件，填写 Forge Neo 目录。</p>
          <button type='button' onClick={() => v.openSettings('forge')}>
            设置 Forge
          </button>
        </div>
      )}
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
  const confirmOptions = {
    retag: { title: '确认重新打标', confirmLabel: '确认重新打标', confirmDisabled: !canStart },
    apply: { title: '应用打标阈值', confirmLabel: '应用并替换标签', confirmDisabled: !canApplyFilters },
    restore: { title: '重新导入源 TXT', confirmLabel: '重新导入并替换', confirmDisabled: disabled },
  };
  const confirmDialog = confirmation && (
    <ConfirmDialog
      {...confirmOptions[confirmation]}
      onCancel={() => setConfirmation(undefined)}
      onConfirm={handleConfirm}
    >
      {confirmation === 'retag' && (
        <>
          <p>
            将重新打标{datasetScope}中的「{taggingLabel}」，并<strong>覆盖这些图片的工作标签</strong>
            ，包括「标签编辑」中已保存的修改和「标签检查」中已应用的修订。
          </p>
          {taggingTargets.length === 1 && <p>{taggingTargets[0].name}</p>}
          <p>{v.state?.config.run_dir}</p>
          {prepared && <p>「重新导入源 TXT」仅可恢复原始导入目录中有同名 TXT 的完整图标签。</p>}
        </>
      )}
      {confirmation === 'apply' && (
        <p>
          将当前阈值应用到「{scopeLabel}」{targets.length} 份样本，并<strong>替换工作标签</strong>
          ，包括人工编辑和已应用的检查修订。原始模型分数保留，可调低阈值恢复。
        </p>
      )}
      {confirmation === 'restore' && (
        <p>
          将重新读取原始导入目录中的同名
          TXT，替换对应完整图的工作标签。源文件、裁片和已合并的增量图片不受影响。
        </p>
      )}
    </ConfirmDialog>
  );
  if (!showGallery) {
    return (
      <main id='taggingView' role='tabpanel' aria-labelledby='taggingTab' className={styles.setup}>
        {confirmDialog}
        <div className={styles.setupContent}>
          <UndoDeleteSourceButton disabled={disabled} />
          {settings}
          {thresholds}
        </div>
      </main>
    );
  }

  return (
    <main id='taggingView' role='tabpanel' aria-labelledby='taggingTab' className={styles.page}>
      {confirmDialog}
      <section className={styles.gallery} aria-label='打标样本'>
        <div className={styles.galleryHeading}>
          <strong>
            {visibleSamples.length} / {samples.length} 份样本
          </strong>
          <button
            type='button'
            aria-pressed={untaggedOnly}
            disabled={disabled}
            onClick={() => handleSampleFilter(untaggedOnly ? 'all' : 'untagged')}
          >
            未打标 {v.untagged}
          </button>
          <Select<RatingFilter>
            aria-label='打标图片分级'
            labelClassName='reviewTagFont'
            value={untaggedOnly ? 'all' : sampleFilter}
            options={RATING_OPTIONS}
            onChange={handleSampleFilter}
            disabled={disabled || untaggedOnly}
          />
          <button
            type='button'
            disabled={disabled || adjusting || !visibleSamples.length}
            onClick={() => setChecked(new Set(visibleSamples.map((sample) => sample.key)))}
          >
            全选当前筛选
          </button>
          <button type='button' disabled={disabled || !checked.size} onClick={() => setChecked(new Set())}>
            取消勾选 {checked.size}
          </button>
        </div>
        <div className={styles.thumbnails}>
          {!visibleSamples.length && (
            <p className='emptyState'>
              {untaggedOnly ? '没有未打标的样本。' : '当前分级没有样本。'}
              <button onClick={() => handleSampleFilter('all')}>清除筛选</button>
            </p>
          )}
          {visibleSamples.map((sample) => (
            <div key={sample.key} className={styles.sampleCard}>
              <button
                type='button'
                className={styles.thumbnail}
                ref={selectedSample === sample ? selectedRef : undefined}
                data-review-image=''
                title={sample.name}
                aria-label={`查看 ${sample.name} · ${sample.tagged ? sample.ratingTags.join(' · ') || '未分级' : '未打标'}`}
                aria-pressed={selectedSample === sample}
                disabled={disabled}
                onClick={() => handleSample(sample.key)}
              >
                <img src={sample.thumbnail} alt='' loading='lazy' width={140} height={140} />
                <span>{sample.name}</span>
                {!sample.tagged && <span className={styles.untagged}>未打标</span>}
                {sample.ratingTags.length ? (
                  <span className='reviewTagFont'>{sample.ratingTags.join(' · ')}</span>
                ) : null}
              </button>
              <input
                type='checkbox'
                aria-label={`勾选 ${sample.name}`}
                checked={checked.has(sample.key)}
                disabled={disabled || adjusting}
                onChange={(event) => handleCheck(sample.key, event.target.checked)}
              />
            </div>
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
            <SourceDataActions
              source={selectedSample ? v.state?.sources[selectedSample.source] : undefined}
              disabled={disabled || adjusting}
            />
            {!!results.length && !needsForge && (
              <button
                className={styles.previewButton}
                aria-expanded={settingsOpen}
                onClick={() => {
                  if (adjusting) handleCancelAdjust();
                  setSettingsOpen(!settingsOpen);
                }}
              >
                打标设置 {settingsOpen ? '▴' : '▾'}
              </button>
            )}
            {!adjusting && (
              <>
                <span className='ml-auto'>
                  {mode === 'mixed' ? 'WD + PixAI' : mode === 'wd' ? 'WD' : 'PixAI'}
                </span>
                {startButton}
              </>
            )}
          </div>
          {showSettings && settings}
          {!showSettings && !v.ready && <p role='status'>{v.stageStatus}</p>}
          {showSettings && !scored.length && thresholds}
          {hasPreview && (
            <div className={styles.toolbar}>
              <p>
                {selectedSample ? '当前图片' : `全部 ${results.length} 份有效结果`} ·{' '}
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
              {hasScores && !adjusting && !untaggedOnly && !checked.size && (
                <button onClick={handleAdjust} disabled={disabled}>
                  调整阈值
                </button>
              )}
            </div>
          )}
        </section>
        <section className={styles.tagPreview} aria-label={selectedSample ? '样本标签预览' : '全部标签预览'}>
          {hasPreview ? (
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
                  <TagResultList tags={sortedTags} showCount={!selectedSample} />
                ) : (
                  <p>{hasScores ? '当前阈值下没有保留标签。' : '暂无工作标签。'}</p>
                )}
              </div>
            </>
          ) : (
            <div className={styles.toolbar}>
              <p>
                {selectedSample
                  ? `${selectedSample.name} · 未打标`
                  : '尚无打标结果。点击缩略图可单独打标，勾选多张可批量打标。'}
              </p>
              {selectedSample && (
                <button type='button' onClick={handlePreviewSample}>
                  查看大图
                </button>
              )}
            </div>
          )}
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
              <button
                type='button'
                className='primary'
                disabled={!canApplyFilters}
                aria-haspopup='dialog'
                onClick={() => setConfirmation('apply')}
              >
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
