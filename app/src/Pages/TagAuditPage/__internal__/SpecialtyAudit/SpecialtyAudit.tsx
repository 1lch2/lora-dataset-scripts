import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { updateReview } from '../../../../api/client';
import type {
  EditRequest,
  TagAuditModelOptions,
  TagAuditReference,
  TagAuditSpecialtySample,
  TagAuditSpecialtyState,
  TagImage,
} from '../../../../api/types';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { Select } from '../../../../components/Select';
import { useReviewContext } from '../../../../review/context';
import { imageKey, imageUrl } from '../../../../review/utils';
import { matchesExternalFilter } from '../../externalFilter';
import { confirmedExternalRequest } from '../../costumeDescriptionKey';
import styles from '../../styles.module.css';
import { AuditUploadDialog } from '../AuditUploadDialog';
import { AuditProgress } from '../AuditProgress';
import type { SpecialtyAuditProps, SpecialtyFilter, SpecialtyObservationProps } from './types';

const PAGE_SIZE = 30;
const STATE_LABELS: Record<TagAuditSpecialtyState, string> = {
  worn: '正常穿着',
  partly_removed: '部分脱下',
  not_worn: '明确未穿',
  unknown: '无法判断',
};
const STATE_OPTIONS = Object.entries(STATE_LABELS).map(([value, label]) => ({
  value: value as TagAuditSpecialtyState,
  label,
}));

const referenceKey = (reference?: TagAuditReference) =>
  reference ? `${reference.source}/${reference.candidate}` : undefined;

function filterSample(sample: TagAuditSpecialtySample | undefined, filter: SpecialtyFilter) {
  if (filter === 'all') return true;
  if (!sample) return filter === 'unchecked';
  const { local, external, review } = sample;
  if (filter === 'conflict') {
    if (review && !review.stale) return false;
    if (!local?.state || !external?.state || local.stale || external.stale) return false;
    if (local.status === 'failed' || external.status === 'failed') return false;
    return local.state !== 'unknown' && external.state !== 'unknown' && local.state !== external.state;
  }
  if (filter === 'stale') return !!(local?.stale || external?.stale || review?.stale);
  if (filter === 'failed')
    return [local, external].some((result) => result?.status === 'failed' && !result.stale);
  if (filter === 'reviewed') return !!review && !review.stale;
  if (filter === 'unchecked') return false;
  return [review, external, local].find((result) => result?.state && !result.stale)?.state === filter;
}

function SpecialtyObservation({ label, result }: SpecialtyObservationProps) {
  return (
    <div>
      <strong>
        {label} · {result.state ? STATE_LABELS[result.state] : '失败'}
        {result.stale ? '（已过期）' : ''}
      </strong>
      <p>
        {result.error ?? `${result.observable ? '相关区域可观察' : '相关区域不可观察'} · ${result.reason}`}
      </p>
    </div>
  );
}

export function SpecialtyAudit({
  options,
  disabled,
  onBatch,
  onOpenCostumeReference,
  stopButton,
}: SpecialtyAuditProps) {
  const v = useReviewContext();
  const client = useQueryClient();
  const audit = v.state?.tag_audit;
  const [outerwearEdit, setOuterwearEdit] = useState<{
    description: string;
    runId?: string;
    costumeId?: string;
  }>();
  const [filter, setFilter] = useState<SpecialtyFilter>('all');
  const [page, setPage] = useState(0);
  const [upload, setUpload] = useState<{
    scopeId: string;
    target: TagImage;
    reference: TagImage;
    model: TagAuditModelOptions;
  }>();
  const scope = audit?.specialtyRuns?.outerwear;
  const costume = audit?.costumeReference ?? audit?.costumeRun?.reference;
  const referenceError = audit?.costumeReference
    ? audit.costumeReferenceError
    : audit?.costumeRun?.referenceError;
  const referenceId = referenceKey(costume);
  const eligible = v.tags.allImages.filter(([, candidate]) => candidate.tag_current);
  const referenceImage = eligible.find(([source, candidate]) => imageKey(source, candidate) === referenceId);
  const referenceBlocked = !!(
    referenceImage &&
    audit?.externalFilter &&
    !matchesExternalFilter(referenceImage[1].tag, audit.externalFilter)
  );
  const costumeId = costume && `${costume.source}/${costume.candidate}/${costume.description}`;
  const draft =
    outerwearEdit?.runId === scope?.id && outerwearEdit?.costumeId === costumeId
      ? (outerwearEdit?.description ?? scope?.description ?? '')
      : (scope?.description ?? '');
  const ready = !!scope && !scope.referenceError;
  const model = audit?.costumeDescriptionModel;
  const samples = new Map(scope?.samples.map((sample) => [referenceKey(sample), sample]));
  const targets = eligible.filter(([source, candidate]) => imageKey(source, candidate) !== referenceId);
  const conflicts = targets.filter(([source, candidate]) =>
    filterSample(samples.get(imageKey(source, candidate)), 'conflict'),
  ).length;
  const visible = scope
    ? targets.filter(([source, candidate]) => filterSample(samples.get(imageKey(source, candidate)), filter))
    : [];
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const running = v.job.status === 'running' && v.job.auditSpecialty === scope?.id && !!scope;
  const mutation = useMutation({
    mutationFn: async (data: EditRequest) => {
      const runDir = v.state?.config.run_dir;
      if (data.action === 'start_specialty_audit' && options.sam3Enabled && runDir) {
        if (!(await v.ensureModels({ scope: 'audit', runDir }))) return;
      }
      return updateReview({ ...data, runDir }, v.session.token, v.state);
    },
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: async (response, data) => {
      if (!response) return;
      if (data.action === 'start_specialty_audit') {
        await client.invalidateQueries({ queryKey: ['job'] });
      } else {
        await client.invalidateQueries({ queryKey: ['run'] });
      }
    },
    onError: (error: Error) => v.showToast(error.message, 'error'),
    onSettled: () => v.setDatasetSwitching(false),
  });
  const busy = disabled || mutation.isPending;
  const updatedAt = v.state?.updated_at ?? '';

  function handleStart(retry?: true, target?: TagAuditReference) {
    if (!scope) return;
    mutation.mutate({
      action: 'start_specialty_audit',
      auditRunId: scope.id,
      audit: options,
      retryStatus: retry ? 'failed' : undefined,
      specialtyTarget: target,
    });
  }

  function handleUploadClose(confirmed: boolean, local = false) {
    setUpload(undefined);
    if (!confirmed || !upload || busy) return;
    const [source, candidate] = upload.target;
    mutation.mutate({
      action: 'start_specialty_audit',
      auditRunId: upload.scopeId,
      specialtyTarget: { source: source.id, candidate: candidate.id },
      audit: options,
      ...(!local && confirmedExternalRequest(upload.model)),
    });
  }

  function handleFilter(value: SpecialtyFilter) {
    setFilter(value);
    setPage(0);
  }

  function imageInfo(sample: TagImage, label: string) {
    const [source, candidate] = sample;
    return {
      source: source.id,
      candidate: candidate.id,
      name: `${label} · ${source.relative} · ${candidate.id}`,
      url: imageUrl(source, 'tag_thumbnail', updatedAt, candidate),
    };
  }

  return (
    <>
      {upload ? (
        <AuditUploadDialog
          model={upload.model}
          images={[imageInfo(upload.reference, '参考图'), imageInfo(upload.target, '目标图')]}
          onLocal={() => handleUploadClose(true, true)}
          onClose={handleUploadClose}
        />
      ) : null}
      <section className={`tagGallery ${styles.results}`} aria-label='专项结果'>
        <div className={styles.toolbar}>
          <h2>外套穿着检查</h2>
          <span>模型判断冲突 {conflicts} 张</span>
          <Select<SpecialtyFilter>
            aria-label='专项状态'
            value={filter}
            onChange={handleFilter}
            options={[
              { value: 'all', label: '全部状态' },
              { value: 'conflict', label: `模型判断冲突（${conflicts}）` },
              ...STATE_OPTIONS,
              { value: 'unchecked', label: '未检查' },
              { value: 'reviewed', label: '已人工确认' },
              { value: 'failed', label: '失败' },
              { value: 'stale', label: '已过期' },
            ]}
          />
          {filter === 'failed' &&
          targets.some(
            ([source, candidate]) => samples.get(imageKey(source, candidate))?.local?.status === 'failed',
          ) ? (
            <button type='button' disabled={busy || !ready} onClick={() => handleStart(true)}>
              重试本地失败项
            </button>
          ) : null}
        </div>
        {v.job.auditSpecialty === scope?.id && v.job.status === 'failed' ? (
          <p role='alert'>{v.job.errors.join('；')}</p>
        ) : null}
        {!scope ? <p>确认检查对象后可运行专项。</p> : null}
        {scope && !visible.length ? (
          <div className={styles.empty}>
            <p>{targets.length ? '当前筛选没有匹配项' : '没有参考图以外的可检查样本'}</p>
            {filter !== 'all' && targets.length > 0 && (
              <button onClick={() => handleFilter('all')}>清除筛选</button>
            )}
          </div>
        ) : null}
        {visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((target) => {
          const [source, candidate] = target;
          const key = imageKey(source, candidate);
          const sample = samples.get(key);
          const externalBlocked =
            referenceBlocked ||
            !!(audit?.externalFilter && !matchesExternalFilter(candidate.tag, audit.externalFilter));
          const selection = { source: source.id, candidate: candidate.id };
          return (
            <article key={key} className={styles.finding}>
              <button
                type='button'
                className={`${styles.imageButton} ${formStyles.customButton}`}
                onClick={() =>
                  v.setPreviewImage(
                    imageUrl(source, 'tag', updatedAt, candidate),
                    visible.map(([s, c]) => imageUrl(s, 'tag', updatedAt, c)),
                  )
                }
              >
                <img
                  src={imageUrl(source, 'tag_thumbnail', updatedAt, candidate)}
                  alt={`查看 ${source.relative} · ${candidate.id}`}
                  loading='lazy'
                />
              </button>
              <div className={styles.detail}>
                {filterSample(sample, 'conflict') && (
                  <strong className={styles.conflict}>模型判断冲突 · 待人工复核</strong>
                )}
                {scope && !sample ? <strong>未检查</strong> : null}
                {sample?.review ? (
                  <strong>
                    人工结论 · {STATE_LABELS[sample.review.state]}
                    {sample.review.stale ? '（已过期）' : ''}
                  </strong>
                ) : null}
                {sample?.local ? <SpecialtyObservation label='本地观察' result={sample.local} /> : null}
                {sample?.external ? <SpecialtyObservation label='外部观察' result={sample.external} /> : null}
                <small className={styles.file} title={source.relative}>
                  {source.relative} · {candidate.id}
                </small>
                {sample && (
                  <details className={styles.evidence}>
                    <summary>原始判断</summary>
                    {sample.local && <p>本地模型　{sample.local.model}</p>}
                    {sample.external && <p>外部模型　{sample.external.model}</p>}
                    <p>当前标签　{candidate.tag.tags.join(', ')}</p>
                  </details>
                )}
                {scope ? (
                  <div className={styles.toolbar}>
                    <Select<TagAuditSpecialtyState | ''>
                      aria-label={`保存 ${source.relative} 的人工结论`}
                      disabled={busy || !ready}
                      value={sample?.review?.stale ? '' : (sample?.review?.state ?? '')}
                      options={[{ value: '', label: '保存人工结论…' }, ...STATE_OPTIONS]}
                      onChange={(state) => {
                        if (state)
                          mutation.mutate({
                            action: 'save_specialty_review',
                            auditRunId: scope.id,
                            specialtyTarget: selection,
                            specialtyState: state,
                          });
                      }}
                    />
                    {sample?.local?.status === 'failed' ? (
                      <button
                        type='button'
                        disabled={busy || !ready}
                        onClick={() => handleStart(true, selection)}
                      >
                        本地重试
                      </button>
                    ) : null}
                    {model && referenceImage ? (
                      <button
                        type='button'
                        disabled={busy || !ready || externalBlocked}
                        title={externalBlocked ? '参考图或目标图不符合外部检查条件' : undefined}
                        onClick={() =>
                          setUpload({ scopeId: scope.id, target, reference: referenceImage, model })
                        }
                      >
                        {sample?.external?.status === 'failed'
                          ? '外部重试'
                          : sample?.local?.state || sample?.external?.state
                            ? '外部复核'
                            : '外部检查'}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </article>
          );
        })}
        {pageCount > 1 ? (
          <div className={styles.toolbar}>
            <button type='button' disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
              上一页
            </button>
            <span>
              {visible.length} 项 · {currentPage + 1} / {pageCount} 页
            </span>
            <button
              type='button'
              disabled={currentPage + 1 === pageCount}
              onClick={() => setPage(currentPage + 1)}
            >
              下一页
            </button>
          </div>
        ) : null}
      </section>
      <aside className={`tagTools ${styles.controls}`} aria-label='专项设置'>
        {running && <AuditProgress job={v.job} task='正在检查外套' stopButton={stopButton} />}
        <div className={`panelScroll ${styles.controlsBody} ${styles.detail}`}>
          <h3>基准服装</h3>
          <button type='button' disabled={busy} onClick={onOpenCostumeReference}>
            {referenceImage ? '修改共用参考图与描述' : '选择参考图与描述'}
          </button>
          {!costume?.description ? <p>先保存基准服装，再填写原设外套特征。</p> : null}
          {referenceImage ? (
            <button
              type='button'
              className={`${styles.reference} ${formStyles.customButton}`}
              onClick={() =>
                v.setPreviewImage(imageUrl(referenceImage[0], 'tag', updatedAt, referenceImage[1]))
              }
            >
              <img
                alt={imageInfo(referenceImage, '参考图').name}
                src={imageInfo(referenceImage, '参考图').url}
              />
            </button>
          ) : null}
          {referenceError || scope?.referenceError ? (
            <p role='status'>{referenceError || scope?.referenceError}</p>
          ) : null}
          {costume?.description ? (
            <label>
              原设外套描述
              <textarea
                rows={3}
                maxLength={2000}
                value={draft}
                disabled={busy || !!referenceError}
                placeholder='填写这件外套的类型、剪裁和识别细节'
                onChange={(event) =>
                  setOuterwearEdit({ description: event.target.value, runId: scope?.id, costumeId })
                }
              />
            </label>
          ) : null}
          {referenceImage ? (
            <button
              type='button'
              disabled={busy || !!referenceError || !draft.trim() || !costume?.description}
              onClick={() =>
                mutation.mutate({
                  action: 'save_specialty_scope',
                  specialtyKind: 'outerwear',
                  description: draft,
                  hasOuterwear: true,
                })
              }
            >
              确认原设有外套并保存
            </button>
          ) : null}
          {scope ? (
            <>
              <p>已保存对象 · {scope.name}</p>
              <p>{scope.description}</p>
              <p>本地模型 · {options.model}</p>
              {!running && (
                <>
                  <button
                    type='button'
                    className='primary'
                    disabled={busy || !ready || !targets.length || draft.trim() !== scope.description}
                    onClick={() => handleStart()}
                  >
                    全部本地检查
                  </button>
                  {model && audit?.externalFilter && (
                    <button
                      type='button'
                      disabled={busy || !ready || !targets.length || draft.trim() !== scope.description}
                      onClick={() => onBatch(scope.id)}
                    >
                      {audit.externalFilter.all ? '全部外部检查' : '按筛选条件检查'}
                    </button>
                  )}
                </>
              )}
              {model ? <p>外部模型 · {model.model}。在结果列表选择一张训练图，逐次确认发送范围。</p> : null}
            </>
          ) : null}
        </div>
      </aside>
    </>
  );
}
