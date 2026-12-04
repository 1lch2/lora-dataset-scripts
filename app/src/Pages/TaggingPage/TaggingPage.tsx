import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useIsFetching, useMutation, useQueryClient } from '@tanstack/react-query';
import { getRunInfo, updateReview } from '../../api/client';
import type { EditRequest, TaggingFilters, TaggingMode } from '../../api/types';
import { useReviewContext } from '../../review/context';
import { imageKey, imageUrl } from '../../review/utils';
import { DEFAULT_FILTERS, previewSampleTags } from './taggingUtils';
import type { ScoredSample, ScoredTag, TagSort, TagSortOrder } from './types';
import styles from './styles.module.css';

const SCORE_TICKS = [0, 0.2, 0.4, 0.6, 0.8, 1];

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
        <span aria-hidden='true'>{value.toFixed(2)}</span>
      </span>
      <input
        aria-label={label}
        type='range'
        min='0.01'
        max='1'
        step='0.01'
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
  const [tagSort, setTagSort] = useState<TagSort>('confidence');
  const [tagOrder, setTagOrder] = useState<TagSortOrder>('desc');
  const scored = useMemo<ScoredSample[]>(
    () =>
      v.sources.flatMap((source) =>
        source.candidates.flatMap((candidate) => {
          if (candidate.status !== 'accepted' || !candidate.tag_current || !candidate.tag?.evidence)
            return [];
          return [
            {
              key: imageKey(source, candidate),
              source: source.id,
              candidate: candidate.id,
              name: `${source.relative} · ${candidate.id}`,
              evidence: candidate.tag.evidence,
              removed: candidate.tag.auto_removed,
              image: imageUrl(source, 'tag', v.state?.updated_at || '', candidate),
            },
          ];
        }),
      ),
    [v.sources, v.state?.updated_at],
  );
  const selectedSample = scored.find((sample) => sample.key === sampleKey);
  const selected = useMemo(() => {
    if (selectedSample) return [selectedSample];
    return sampleKey ? [] : scored;
  }, [sampleKey, scored, selectedSample]);
  const preview = useMemo(() => {
    let kept = 0;
    let filtered = 0;
    let tags: ScoredTag[] = [];
    for (const sample of selected) {
      const result = previewSampleTags(sample, filters);
      kept += result.tags.length;
      filtered += result.filtered;
      if (selectedSample) tags = result.tags;
    }
    return { tags, kept, filtered };
  }, [selected, selectedSample, filters]);
  const sortedTags = useMemo(
    () =>
      [...preview.tags].sort((a, b) => {
        const alphabetical = a.name.localeCompare(b.name, 'en');
        const difference = tagSort === 'confidence' ? a.score - b.score : alphabetical;
        return (tagOrder === 'desc' ? -difference : difference) || alphabetical;
      }),
    [preview.tags, tagOrder, tagSort],
  );

  function handleTagSort(sort: TagSort) {
    setTagSort(sort);
    setTagOrder(sort === 'confidence' ? 'desc' : 'asc');
  }

  function handleFilter(key: keyof TaggingFilters, value: number) {
    setFilters((previous) => ({ ...previous, [key]: value }));
  }

  const mutation = useMutation({
    mutationFn: (data: EditRequest) => updateReview(data, v.session.token),
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: async (_result, data) => {
      if (data.action === 'start_tag') {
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
    onError: (error: Error) => v.showToast(error.message, 'error'),
    onSettled: () => v.setDatasetSwitching(false),
  });
  const disabled = v.processing || mutation.isPending || awaitingResults;
  const prepared = v.state?.config.crop_mode === 'prepared';
  const hasResults = scored.length > 0 && !tagging && !awaitingResults;
  const hasTags = v.samples.some((candidate) => candidate.tag?.tags.length);

  function handleStart() {
    if (disabled || !v.ready) return;
    if (v.box && (!v.candidate?.box || v.box.some((value, index) => value !== v.candidate?.box?.[index]))) {
      v.showToast('当前裁框尚未保存，请返回裁切页保存或取消修改。', 'error');
      return;
    }
    if (
      hasTags &&
      !window.confirm(
        `将重新打标全部 ${v.samples.length} 份已接受样本，替换工作目录内的原有标签、人工编辑和已应用的核心特征补标。\n\n${v.state?.config.run_dir}\n\n导入来源不变。${prepared ? '可通过“重新导入源 TXT”安全恢复完整图的原始标签。' : '原始素材不会被修改。'}`,
      )
    )
      return;
    mutation.mutate({ action: 'start_tag', tagging: { mode, filters }, replaceConfirmed: true });
  }
  function handleApply() {
    if (!selected.length || disabled) return;
    if (
      !window.confirm(
        `将当前阈值应用到所选 ${selected.length} 份样本，并替换工作标签（包括人工编辑和已应用的核心特征补标）。原始模型分数保留，可调低阈值恢复。`,
      )
    )
      return;
    mutation.mutate({
      action: 'filter_tagging',
      filters,
      selections: selected.map(({ source, candidate }) => ({ source, candidate })),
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
  const mixed = mode === 'mixed' || scored.some((sample) => sample.evidence.mode === 'mixed');
  const showWd = mixed || mode === 'wd' || scored.some((sample) => sample.evidence.mode === 'wd');
  const showPixai = mixed || mode === 'pixai' || scored.some((sample) => sample.evidence.mode === 'pixai');
  const thresholds = (
    <fieldset className={styles.thresholds} disabled={disabled}>
      <legend>标签保留下限</legend>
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
    <section className={styles.controls} aria-label='打标设置'>
      <h2>打标设置</h2>
      <div className={styles.toolbar}>
        <label>
          打标模型
          <select
            value={mode}
            disabled={disabled}
            onChange={(event) => setMode(event.target.value as TaggingMode)}
          >
            <option value='wd'>WD EVA02 Large v3</option>
            <option value='pixai'>PixAI v1.0</option>
            <option value='mixed'>混合 · WD + PixAI</option>
          </select>
        </label>
        <button
          type='button'
          className='primary'
          disabled={disabled || !v.ready || !v.samples.length}
          onClick={handleStart}
        >
          {tagging ? '正在打标…' : hasTags ? '重新打标' : '开始打标'}
        </button>
        {prepared ? (
          <button type='button' disabled={disabled} onClick={handleRestore}>
            重新导入源 TXT
          </button>
        ) : null}
      </div>
      <p>打标范围为当前数据集全部 {v.samples.length} 份已接受样本。</p>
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
          <strong>{scored.length} 份打标样本</strong>
          <button
            type='button'
            aria-pressed={!sampleKey}
            disabled={disabled}
            onClick={() => setSampleKey(undefined)}
          >
            全部结果
          </button>
        </div>
        <div className={styles.thumbnails}>
          {scored.map((sample) => (
            <button
              key={sample.key}
              type='button'
              className={styles.thumbnail}
              title={sample.name}
              aria-label={`查看 ${sample.name} 的标签`}
              aria-pressed={selectedSample === sample}
              disabled={disabled}
              onClick={() => setSampleKey(sample.key)}
            >
              <img src={sample.image} alt='' loading='lazy' width={140} height={140} />
              <span>{sample.name}</span>
            </button>
          ))}
        </div>
      </section>
      <section className={styles.results} aria-label='打标工作区'>
        {settings}
        <section className={styles.filterPanel} aria-label='阈值合并与过滤'>
          {thresholds}
          <div className={styles.toolbar}>
            {selected.length ? (
              <p>
                {selectedSample ? '当前样本' : `全部 ${scored.length} 份有效样本`}
                {' · '}预览保留 {preview.kept} 项，过滤 {preview.filtered} 项
              </p>
            ) : (
              <p>该样本的打标结果已失效，请重新选择样本。</p>
            )}
            <button type='button' disabled={disabled || !selected.length} onClick={handleApply}>
              应用阈值
            </button>
          </div>
        </section>
        <section className={styles.tagPreview} aria-label='样本标签预览'>
          {selectedSample ? (
            <>
              <h2 className={styles.sampleName} title={selectedSample.name}>
                {selectedSample.name}
              </h2>
              <div className={styles.toolbar}>
                <label htmlFor='taggingTagSort'>
                  排序
                  <select
                    id='taggingTagSort'
                    value={tagSort}
                    onChange={(event) => handleTagSort(event.target.value as TagSort)}
                  >
                    <option value='confidence'>置信度</option>
                    <option value='alpha'>字母顺序</option>
                  </select>
                </label>
                <label htmlFor='taggingTagOrder'>
                  顺序
                  <select
                    id='taggingTagOrder'
                    value={tagOrder}
                    onChange={(event) => setTagOrder(event.target.value as TagSortOrder)}
                  >
                    <option value='desc'>降序</option>
                    <option value='asc'>升序</option>
                  </select>
                </label>
                <button
                  className={styles.previewButton}
                  type='button'
                  onClick={() => v.setPreviewImage(selectedSample.image)}
                >
                  查看大图
                </button>
              </div>
              <div className={styles.tagScroll} key={selectedSample.key}>
                {sortedTags.length ? (
                  <ul className={styles.chips} role='list' aria-label='预览标签'>
                    {sortedTags.map(({ name, score }) => (
                      <li className={`tagChip ${styles.scoreColor}`} key={name} style={scoreStyle(score)}>
                        <span className='tagText'>{name}</span>
                        <span className={`tagCount ${styles.chipScore}`}>
                          <span className='sr-only'>置信度 </span>[{score.toFixed(2)}]
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>当前阈值下没有保留标签。</p>
                )}
              </div>
            </>
          ) : (
            <p>选择左侧缩略图查看该样本的标签。</p>
          )}
        </section>
        <footer className={styles.legend}>
          <p>原始置信度 · 双模型取较高分</p>
          <ul className={styles.legendScale} role='list' aria-label='置信度色阶'>
            {SCORE_TICKS.map((score) => (
              <li key={score}>
                <span className={styles.scoreColor} style={scoreStyle(score)} aria-hidden='true' />
                {String(score)}
              </li>
            ))}
          </ul>
        </footer>
      </section>
    </main>
  );
}
