import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getJobInfo, getRunInfo, request, updateReview } from '../api/client';
import type { SettingsInfo, SettingsSection } from '../App/__internal__/Settings/types';
import type { CleaningStatus } from '../Pages/DatasetToolsPage/CleaningPage/types';
import type { CompletedExport, DatasetToolSection } from '../Pages/DatasetToolsPage/types';
import type {
  Box,
  EditRequest,
  ExportSettings,
  JobInfo,
  PreviewInfo,
  RunInfo,
  SessionInfo,
  SharedModels,
  Source,
} from '../api/types';
import type { ToastMessage, ToastVariant } from '../components/Toast';
import { CROP_NAMES, imageKey, splitTags, tagFilterKey } from './utils';
import { matchesCropFilter, useTags } from './useTags';
import { useDetectionModels } from './useDetectionModels';
import { INITIAL_FIELDS } from './constants';
import type { FieldName, PendingChange, ReviewStage, TaskFailure } from './types';

const DATASET_STAGES: ReviewStage[] = ['crop', 'tagging', 'tag', 'audit'];

export function useReview(session: SessionInfo, startInCleaning: boolean) {
  const client = useQueryClient();
  const { ensureModels, checkingModels, modelDialog } = useDetectionModels(session.token);
  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => request<SettingsInfo>('/api/settings'),
    enabled: session.settingsEnabled,
  });
  const [settingsPanel, setSettingsPanel] = useState<{ section: SettingsSection; seed?: SharedModels }>();
  const [stage, setStage] = useState<ReviewStage>(startInCleaning ? 'tools' : 'home');
  const [datasetSection, setDatasetSection] = useState<DatasetToolSection>(
    startInCleaning ? 'cleaning' : 'training',
  );
  const [completedExport, setCompletedExport] = useState<CompletedExport>();
  const [reviewStarted, setReviewStarted] = useState(!startInCleaning);
  const [focusCrop, setFocusCrop] = useState(false);
  const [fields, setFields] = useState(INITIAL_FIELDS);
  const [checks, setChecks] = useState({ matchCase: true, prependTags: false });
  const [tool, setTool] = useState('filter');
  const [sourceId, setSourceId] = useState<string>();
  const [candidateId, setCandidateId] = useState<string | null>();
  const [box, setBox] = useState<Box | null>(null);
  const [subjectBox, setSubjectBox] = useState<Box | null>(null);
  const [pendingChange, setPendingChange] = useState<PendingChange>();
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [jobStatus, setJobStatus] = useState('');
  const [cropComplete, setCropComplete] = useState(false);
  const [failure, setFailure] = useState<TaskFailure>();
  const [failureOpen, setFailureOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewInfo>();
  const [previewImages, setPreviewImages] = useState<string[]>([]);
  const [previewImage, setPreviewUrl] = useState('');
  function setPreviewImage(url: string, images: string[] = []) {
    const list = images.includes(url) ? [...new Set(images)] : [url];
    setPreviewImages(url ? list : []);
    setPreviewUrl(url);
  }
  const [exportOpen, setExportOpen] = useState(false);
  const [reviewAdvance, setReviewAdvance] = useState(0);
  const [datasetSwitching, setDatasetSwitching] = useState(false);
  const [lastCleaningId, setLastCleaningId] = useState('');
  const handledJob = useRef<string | undefined>(undefined);
  const runningAudit = useRef<string | undefined>(undefined);
  const lastReviewStage = useRef<ReviewStage | undefined>(undefined);
  const mutation = useMutation({
    mutationFn: (data: EditRequest) => updateReview(data, session.token, state),
    onSuccess: async (_result, data) => {
      if (['export', 'sync_sources', 'start_upscale', 'start_detect'].includes(data.action)) return;
      await client.fetchQuery({ queryKey: ['run'], queryFn: getRunInfo });
    },
  });
  const previewMutation = useMutation({
    mutationFn: (data: EditRequest) => updateReview(data, session.token, state),
  });
  const runQuery = useQuery({ queryKey: ['run'], queryFn: getRunInfo, enabled: reviewStarted });
  const jobQuery = useQuery({
    queryKey: ['job'],
    queryFn: getJobInfo,
    enabled: reviewStarted && !!runQuery.data,
    refetchInterval: 2000,
    refetchIntervalInBackground: true,
  });
  const state = runQuery.data;
  const job: JobInfo = jobQuery.data || { status: 'idle', total: 0, done: 0, errors: [] };
  const busy = mutation.isPending || datasetSwitching || checkingModels;
  const processing = busy || job.status === 'running';
  const showToast = useCallback((text: string, variant: ToastVariant, persistent = variant === 'error') => {
    setToast({ text, variant, persistent });
  }, []);
  const dismissToast = useCallback((message: ToastMessage) => {
    setToast((current) => (current === message ? null : current));
  }, []);
  const stopCrop = useMutation({
    mutationFn: (jobId: string) => updateReview({ action: 'stop_crop', jobId }, session.token, state),
    onError: (error: Error) => showToast(error.message, 'error'),
    onSettled: () => client.invalidateQueries({ queryKey: ['job'] }),
  });
  const activeCropAction =
    job.status === 'running' &&
    !job.singleSource &&
    (job.action === 'start_upscale' || job.action === 'start_detect')
      ? job.action
      : undefined;
  const stoppingCrop = !!activeCropAction && (stopCrop.isPending || !!job.stopping);
  function handleStopCrop() {
    if (activeCropAction && job.id && !stoppingCrop) stopCrop.mutate(job.id);
  }
  function setField(name: FieldName, value: string) {
    setFields((previous) => {
      const next = { ...previous, [name]: value };
      if (name !== 'hasTag' && name !== 'notTag') return next;
      const opposite = name === 'hasTag' ? 'notTag' : 'hasTag';
      const keys = new Set(splitTags(value).map(tagFilterKey));
      const terms = splitTags(previous[opposite]);
      const remaining = terms.filter((term) => !keys.has(tagFilterKey(term)));
      if (remaining.length !== terms.length) next[opposite] = remaining.join(', ');
      return next;
    });
    setPreview(undefined);
  }
  const sources = useMemo(
    () => Object.values(state?.sources || {}).filter((s) => s.active),
    [state?.sources],
  );
  const tags = useTags(sources, fields, setField, stage === 'tag' ? tool : undefined);
  const source = tags.filteredSources.find((s) => s.id === sourceId) || tags.filteredSources[0];
  // 筛选结果为空时，编辑器和退出专注按钮会一起隐藏。
  useEffect(() => {
    if (!source) setFocusCrop(false);
  }, [source]);
  // 筛选使当前图片移出列表时，下一张图应优先打开自己的待审框。
  const selectedCandidateId = source?.id === sourceId ? candidateId : undefined;
  const candidate =
    selectedCandidateId === null
      ? undefined
      : source?.candidates.find((c) => c.id === selectedCandidateId) ||
        source?.candidates.find((c) => c.status === 'pending') ||
        source?.candidates.find((c) => c.box) ||
        source?.candidates.find((c) => c.id === 'full');
  const sourceSignature = JSON.stringify([source?.id, candidate?.id, candidate?.box]);
  useEffect(() => {
    setSourceId(source?.id);
    if (candidate) setCandidateId(candidate.id);
    setBox(candidate?.box ? [...candidate.box] : null);
  }, [sourceSignature]);
  useEffect(() => {
    const scale = String(source?.scale || 1);
    const person = String(source?.person_index ?? (source?.detection?.persons.length ? 0 : ''));
    setFields((previous) =>
      previous.scale === scale && previous.person === person ? previous : { ...previous, scale, person },
    );
  }, [sourceSignature, state?.updated_at]);
  useEffect(() => {
    if (!state) return;
    const dropTags = (state.drop_tags_override || state.config.drop_tags).join(', ');
    setFields((previous) => (previous.dropTags === dropTags ? previous : { ...previous, dropTags }));
  }, [state]);
  useEffect(() => {
    if (runQuery.error) showToast(runQuery.error.message, 'error');
  }, [runQuery.error, showToast]);
  useEffect(() => {
    if (!tags.singleKey || tags.focused) return;
    tags.handleFocus();
  }, [tags.singleKey, !!tags.focused]);
  /**
   * 保留最近一次任务的错误，关闭弹窗后仍可从状态栏查看。
   */
  function showFailure(details: TaskFailure) {
    setFailure(details);
    setFailureOpen(true);
    setToast(null);
  }
  useEffect(() => {
    if (job.status === 'running') {
      setFailure(undefined);
      if (job.action === 'start_audit') runningAudit.current = job.id;
    }
    if (job.action === 'denoise' || job.action === 'denoise_models' || job.action === 'scunet') return;
    if (
      !job.id ||
      job.id === handledJob.current ||
      !['complete', 'failed', 'stopped'].includes(job.status) ||
      busy
    )
      return;
    const jobId = job.id;
    handledJob.current = jobId;
    if (job.status === 'stopped' && job.action === 'start_audit') {
      const failures = job.failedCount ? `（其中失败 ${job.failedCount} 份）` : '';
      const message = `标签检查任务已终止，已完成 ${job.done} 份${failures}，未完成 ${job.total - job.done} 份。`;
      setJobStatus(message);
      if (runningAudit.current === job.id) showToast(message, 'info');
      void client.invalidateQueries({ queryKey: ['run'] });
      return;
    }
    if (job.status === 'stopped' && (job.action === 'start_upscale' || job.action === 'start_detect')) {
      const name = job.action === 'start_upscale' ? '按尺寸超分' : '主体识别';
      const failures = job.errors.length ? `，其中失败 ${job.errors.length} 张` : '';
      const message = `${name}已停止，已处理 ${job.done} 张${failures}，未处理 ${job.total - job.done} 张。`;
      setJobStatus(message);
      setFailure(job.errors.length ? { title: message, errors: job.errors } : undefined);
      void client.invalidateQueries({ queryKey: ['run'] });
      void client.invalidateQueries({ queryKey: ['datasets'] });
      return;
    }
    if (job.status === 'failed') {
      const taggingFailed = job.action === 'start_tag';
      showFailure({
        title: taggingFailed ? '打标未完成' : '任务未完成',
        errors: job.errors,
        hint: taggingFailed ? '成功项已保存，可在打标页查看结果或重试。' : undefined,
      });
    } else setFailure(undefined);
    if (['start_tag', 'sync_sources', 'start_upscale', 'start_detect', 'export'].includes(job.action ?? ''))
      void client.invalidateQueries({ queryKey: ['datasets'] });
    client
      .fetchQuery({ queryKey: ['run'], queryFn: getRunInfo })
      .then((data) => {
        // 刷新页面也会读到上一次完成的任务，只为当前弹窗的导出切换页面。
        if (exportOpen && job.action === 'export' && job.status === 'complete') {
          setExportOpen(false);
          if (job.incremental) resetReviewSelection();
          showToast(
            `${job.incremental ? '数据集更新' : '导出'}完成，共 ${job.count} 组图片和标签。`,
            'success',
          );
          setCompletedExport({ jobId, runDir: data.config.run_dir, outputDir: data.export_dir });
          setDatasetSection('exports');
          switchStage('tools');
        }
        setJobStatus(
          job.status === 'failed'
            ? ''
            : job.action === 'start_audit'
              ? `标签检查完成，共 ${job.total} 份样本。请在标签检查中查看结果。工作 TXT 未修改。`
              : job.action === 'start_tag'
                ? `打标完成，共 ${job.total} 份样本。可在打标页预览合并结果、调整置信度范围。`
                : job.action === 'sync_sources'
                  ? `数据集已导入，共 ${Object.values(data.sources).filter((s) => s.active).length} 张图片。${data.config.crop_mode === 'prepared' ? '已接入 TXT 标签，可编辑并导出。' : '未执行图片处理，可手动选择超分、识别或打标。'}`
                  : job.action === 'start_upscale'
                    ? `按尺寸超分完成，共 ${job.total} 张图片。可继续识别并生成裁切候选。`
                    : job.action === 'start_detect'
                      ? `识别完成，共 ${job.total} 张图片。请审核生成的裁切候选。`
                      : `已${job.incremental ? '更新' : '导出'} ${job.count} 组图片和标签至 ${data.export_dir}`,
        );
        if (job.status === 'complete' && job.action === 'start_tag')
          setStage((previous) =>
            ['home', 'lora', 'tools', 'danbooru', 'audit'].includes(previous) ? previous : 'tagging',
          );
        if (
          job.status === 'complete' &&
          job.action === 'sync_sources' &&
          data.config.crop_mode === 'prepared'
        )
          setStage((previous) =>
            previous === 'crop' &&
            !Object.values(data.sources).some(
              (s) => s.active && s.candidates.some((c) => c.status === 'pending'),
            )
              ? 'tag'
              : previous,
          );
      })
      .catch((error) => {
        handledJob.current = undefined;
        setJobStatus(`${error.message}，正在重连；可用“同步”核对已保存结果。`);
      });
  }, [job, busy, client, exportOpen, showToast]);
  useEffect(() => {
    document.body.classList.toggle('tagEditing', stage === 'tag' || stage === 'audit');
    document.body.classList.toggle('tagging', stage === 'tagging');
    document.body.classList.toggle('loraTools', stage === 'lora' || stage === 'tools');
    document.body.classList.toggle('focusCrop', focusCrop && stage === 'crop');
    return () => document.body.classList.remove('tagEditing', 'tagging', 'loraTools', 'focusCrop');
  }, [stage, focusCrop]);
  const cropDirty = !!box && box.some((value, i) => value !== candidate?.box?.[i]);
  const caption = tags.focused?.[1].tag.tags.join(', ') ?? '';
  const singleDirty =
    stage === 'tag' && tool === 'single' && !!tags.focused && fields.singleCaption !== caption;
  const dirty = singleDirty || (stage === 'crop' && (cropDirty || !!subjectBox));

  useEffect(() => {
    if (!dirty) return;
    function handleUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', handleUnload);
    return () => window.removeEventListener('beforeunload', handleUnload);
  }, [dirty]);

  /**
   * 延迟会丢弃草稿的操作，保存失败时停留在原编辑位置。
   * @param proceed 用户确认后继续的操作
   * @param allowSave 是否可以安全地先保存再继续
   * @param discardLabel 放弃草稿后执行的高影响操作
   */
  function guardDraft(proceed: () => void, allowSave = true, discardLabel?: string) {
    if (!dirty) return proceed();
    setPendingChange({ proceed, allowSave: allowSave && !subjectBox, discardLabel });
  }

  async function handleDraftDecision(decision: 'save' | 'discard' | 'cancel') {
    if (!pendingChange) return;
    setPendingChange(undefined);
    if (decision === 'cancel') return;
    if (decision === 'save') {
      const saved = await actions[singleDirty ? 'saveSingle' : 'saveCrop']();
      if (!saved) return;
    } else if (singleDirty) {
      setField('singleCaption', caption);
    } else {
      setSubjectBox(null);
      restoreDraft(source, candidate?.id);
    }
    pendingChange.proceed();
  }

  function handleStage(next: ReviewStage) {
    if (next === stage) return;
    guardDraft(() => switchStage(next));
  }

  function switchStage(next: ReviewStage) {
    if (DATASET_STAGES.includes(next) && !state?.datasetLoaded) return;
    if (DATASET_STAGES.includes(stage)) lastReviewStage.current = stage;
    if (DATASET_STAGES.includes(next)) lastReviewStage.current = next;
    if (next === 'tag' && tool === 'single') setField('singleCaption', caption);
    setStage(next);
    if (next !== 'crop') setFocusCrop(false);
    if (next === 'home') {
      setReviewStarted(true);
      return;
    }
    if (next === 'tools' || next === 'lora' || next === 'danbooru') return;
    setReviewStarted(true);
  }
  function handleResumeDataset() {
    handleStage(
      lastReviewStage.current || (state?.config.crop_mode === 'prepared' && !pending ? 'tag' : 'crop'),
    );
  }
  function restoreDraft(nextSource: Source | undefined, nextCandidateId?: string) {
    const restored =
      nextSource?.candidates.find((c) => c.id === nextCandidateId) ||
      nextSource?.candidates.find((c) => c.status === 'pending') ||
      nextSource?.candidates.find((c) => c.box) ||
      nextSource?.candidates.find((c) => c.id === 'full');
    setCandidateId(restored?.id);
    setBox(restored?.box ? [...restored.box] : null);
  }
  async function reload() {
    const result = await runQuery.refetch();
    if (result.error) throw result.error;
    if (stage !== 'tools') restoreDraft(source ? result.data!.sources[source.id] : undefined, candidate?.id);
    setPreview(undefined);
    return result.data!;
  }
  function resetReviewSelection() {
    setFailure(undefined);
    setCropComplete(false);
    setFields(INITIAL_FIELDS);
    setSourceId(undefined);
    setCandidateId(undefined);
    setBox(null);
    setSubjectBox(null);
    setPreview(undefined);
    setPreviewImage('');
    setJobStatus('');
    tags.setSelected(new Set());
    tags.setSingleKey(undefined);
    tags.setImageBasket(new Set());
    tags.setImageFilter(null);
    setFocusCrop(false);
  }
  function handleDatasetCleaned(cleaning: CleaningStatus) {
    if (!state?.datasetLoaded) return;
    const matches = cleaning.runDir
      ? cleaning.runDir === state.config.run_dir
      : cleaning.directory === state.config.input_dir;
    if (!matches) return;
    resetReviewSelection();
    setTool('filter');
    setExportOpen(false);
    lastReviewStage.current = undefined;
    setLastCleaningId(cleaning.id);
    if (!cleaning.runDir && !state.incremental) {
      // 本地目录模式没有关联工作记录，当前打开的同一来源仍需走普通同步。
      void actions.refresh();
    } else {
      void client.invalidateQueries({ queryKey: ['run'] });
    }
  }
  async function handleDatasetChange(stayHome = false) {
    handledJob.current = undefined;
    resetReviewSelection();
    setReviewStarted(true);
    const [result] = await Promise.all([runQuery.refetch(), jobQuery.refetch()]);
    if (result.error) throw result.error;
    const data = result.data!;
    if (!data.datasetLoaded) {
      lastReviewStage.current = undefined;
      setReviewStarted(false);
      setStage('home');
      return;
    }
    const hasPending = Object.values(data.sources).some(
      (s) => s.active && s.candidates.some((c) => c.status === 'pending'),
    );
    const nextStage = data.config.crop_mode === 'prepared' && !hasPending ? 'tag' : 'crop';
    lastReviewStage.current = nextStage;
    setStage(stayHome ? 'home' : nextStage);
  }
  function advanceReview(
    data: RunInfo,
    previousSource: string,
    previousCandidate: string | undefined,
    result: string,
    nextIndex?: number,
  ) {
    setReviewAdvance((previous) => previous + 1);
    const s = data.sources[previousSource],
      crops = s.candidates;
    const index = crops.findIndex((c) => c.id === previousCandidate);
    const start = nextIndex ?? index + 1;
    const next = [...crops.slice(start), ...crops.slice(0, start)].find((c) => c.status === 'pending');
    if (next) {
      setSourceId(previousSource);
      setCandidateId(next.id);
      showToast(
        `${result}，已切换到「${CROP_NAMES[next.kind]}」。本图还剩 ${crops.filter((c) => c.status === 'pending').length} 个待审裁框。`,
        'success',
      );
      return;
    }
    const list = Object.values(data.sources).filter(
      (s) => s.active && s.relative.toLowerCase().includes(fields.search.toLowerCase()),
    );
    const si = list.findIndex((s) => s.id === previousSource);
    const nextSource = [...list.slice(si + 1), ...list.slice(0, si)].find(
      (s) => matchesCropFilter(s, fields.cropStatus) && matchesCropFilter(s, 'pending'),
    );
    if (nextSource) {
      setSourceId(nextSource.id);
      setCandidateId(undefined);
      showToast(`「${s.relative}」裁切审核完成。已进入下一张：${nextSource.relative}`, 'success');
      return;
    }
    const remaining = Object.values(data.sources).some(
      (s) => s.active && (s.error || s.candidates.some((c) => c.status === 'pending')),
    );
    if (remaining) {
      showToast('当前筛选范围已审完，请检查其他图片或处理失败项。', 'info');
      return;
    }
    setToast(null);
    setCropComplete(true);
  }
  async function edit(data: EditRequest, advance = false) {
    if (processing) return;
    const previousSource = source?.id,
      previousCandidate = candidate?.id;
    const previousIndex = source?.candidates.findIndex((c) => c.id === previousCandidate);
    showToast('处理中…', 'info', true);
    try {
      const result = await mutation.mutateAsync(data);
      if (result.result.id) setCandidateId(result.result.id);
      const updated = client.getQueryData<RunInfo>(['run'])!;
      setPreview(undefined);
      if (data.action === 'delete_source' || data.action === 'delete_crop') {
        const keep = (key: string) =>
          data.action === 'delete_source'
            ? !key.startsWith(`${data.source}/`)
            : key !== `${data.source}/${data.candidate}`;
        const remaining = (keys: Set<string>) => new Set([...keys].filter(keep));
        tags.setSelected(remaining);
        tags.setImageBasket(remaining);
        tags.setImageFilter((previous) => previous && remaining(previous));
        if (tags.singleKey && !keep(tags.singleKey)) tags.handleFocus();
      }
      if (data.action === 'delete_source') {
        if (previousSource === data.source) {
          const list = tags.filteredSources;
          const index = list.findIndex((s) => s.id === previousSource);
          const next = list[index + 1] ?? list[index - 1];
          setSourceId(next?.id);
          restoreDraft(next);
          setSubjectBox(null);
        }
        showToast(
          `已删除「${updated.source_delete_undo!.relative}」及其裁切和打标，可撤销本次删除。`,
          'success',
        );
        return true;
      }
      if (data.action === 'undo_delete_source') {
        const restored = updated.sources[state!.source_delete_undo!.source];
        if (
          stage === 'crop' &&
          !dirty &&
          matchesCropFilter(restored, fields.cropStatus) &&
          restored.relative.toLowerCase().includes(fields.search.toLowerCase())
        ) {
          setSourceId(restored.id);
          restoreDraft(restored);
        }
        showToast(`已恢复「${restored.relative}」及其裁切和打标。`, 'success');
        return true;
      }
      if (data.action === 'delete_crop') {
        setCandidateId(undefined);
        setBox(null);
      }
      if (advance && previousSource)
        advanceReview(
          updated,
          previousSource,
          previousCandidate,
          data.action === 'delete_crop' ? '已删除裁切' : '已接受',
          data.action === 'delete_crop' ? previousIndex : undefined,
        );
      else if (data.action === 'undo_tag_edit')
        showToast(`已撤销上次批量编辑，涉及 ${result.result.changed} 张图片。`, 'success');
      else if (data.action === 'tags' && result.result.changed !== undefined)
        showToast(`已处理 ${result.result.total} 张图片，${result.result.changed} 张标签有变化。`, 'success');
      else showToast(data.action === 'crop' ? '裁框已保存，尚待接受或删除' : '已保存', 'success');
      return true;
    } catch (error) {
      showToast((error as Error).message, 'error');
      return false;
    }
  }
  function deleteSource(target: Source) {
    if (processing || !state?.datasetLoaded) return;
    const crops = target.candidates.filter((c) => c.kind !== 'full').length;
    const warning = dirty ? '当前未保存的裁框也会丢失。\n' : '';
    const previous = state.source_delete_undo;
    const undo = previous ? `删除后将无法再撤销对「${previous.relative}」的删除。` : '只能撤销最近一次删除。';
    if (
      !window.confirm(
        `从当前数据集删除「${target.relative}」？\n\n将移除完整图、${crops} 个裁切和全部关联打标，保留原始素材和已导出文件。\n${warning}\n${undo}`,
      )
    )
      return;
    return edit({ action: 'delete_source', source: target.id, updatedAt: state.updated_at });
  }
  function undoDeleteSource() {
    if (!state?.source_delete_undo || processing) return;
    return edit({ action: 'undo_delete_source', batchId: state.source_delete_undo.id });
  }
  async function startJob(request: EditRequest) {
    if (processing || !state?.datasetLoaded) return;
    const { action } = request;
    try {
      if (action === 'start_detect' && !(await ensureModels({ scope: 'detect' }))) return;
      const { result } = await mutation.mutateAsync(request);
      client.setQueryData<JobInfo>(['job'], {
        id: result.id,
        status: 'running',
        action,
        singleSource: !!request.source,
        detectionDevice: job.detectionDevice,
        total: 0,
        done: 0,
        errors: [],
      });
      setToast(null);
    } catch (error) {
      if (action === 'export') return (error as Error).message;
      showToast((error as Error).message, 'error');
    }
    await jobQuery.refetch();
  }
  async function replaceSourceImage(action: 'crop_subject' | 'restore_original', subjectBox?: Box) {
    if (processing || !source) return false;
    showToast('处理中…', 'info', true);
    try {
      await mutation.mutateAsync({ action, source: source.id, ...(subjectBox ? { box: subjectBox } : {}) });
      setCandidateId('full');
      setBox(null);
      setPreview(undefined);
      setPreviewImage('');
      const belongsToSource = (key: string) => key.startsWith(`${source.id}/`);
      tags.setSelected((previous) => new Set([...previous].filter((key) => !belongsToSource(key))));
      tags.setImageBasket((previous) => new Set([...previous].filter((key) => !belongsToSource(key))));
      tags.setImageFilter(null);
      if (tags.singleKey && belongsToSource(tags.singleKey)) tags.setSingleKey(undefined);
      setJobStatus('');
      showToast(
        action === 'crop_subject'
          ? '主体已替换完整图，本图裁框、识别结果和标签已清空，可重新处理。'
          : '原始图已恢复，本图裁框、识别结果和标签已清空，可重新处理。',
        'success',
      );
      return true;
    } catch (error) {
      showToast((error as Error).message, 'error');
      return false;
    }
  }
  const pending = sources.reduce((n, s) => n + s.candidates.filter((c) => c.status === 'pending').length, 0);
  const samples = sources.flatMap((s) => s.candidates.filter((c) => c.status === 'accepted'));
  const untagged = samples.filter((c) => !c.tag_current).length;
  const ready = sources.length > 0 && !pending && !sources.some((s) => s.error);
  const tagging = stage === 'tag' || stage === 'audit';
  const stageStatus = !state
    ? '读取进度…'
    : !state.datasetLoaded
      ? '请选择要加载的数据集'
      : tagging
        ? `${samples.length} 份样本 · ${untagged} 份待打标`
        : pending
          ? `还有 ${pending} 个裁框待审（全部图片）`
          : ready
            ? `无待审裁框 · ${samples.length} 份样本可打标`
            : '请先完成图片准备';
  const width = box ? Math.abs(Math.round(box[2]) - Math.round(box[0])) : 0,
    height = box ? Math.abs(Math.round(box[3]) - Math.round(box[1])) : 0;
  const enough = !!box && width * height >= (state?.config.min_area || 0),
    full = candidate?.kind === 'full';
  const tagInput: 'removalTags' | 'editTags' = fields.tagOperation === 'remove' ? 'removalTags' : 'editTags';
  const operation = {
    mode: fields.tagOperation,
    tags: splitTags(fields[tagInput]),
    old: fields.oldTag,
    new: fields.tagOperation === 'match' ? fields.matchReplacement : fields.newTag,
    search: fields.matchSearch,
    match: fields.matchMode,
    case_sensitive: checks.matchCase,
    prepend: checks.prependTags,
  };
  const mode = fields.tagOperation;
  const applyDisabled =
    processing ||
    !tags.targets.length ||
    (mode === 'replace'
      ? !fields.oldTag.trim() || !fields.newTag.trim()
      : mode === 'match'
        ? !fields.matchSearch.trim()
        : !operation.tags.length);
  const previewSignature = stage === 'tag' ? JSON.stringify([operation, tags.targets]) : '';
  const currentPreviewSignature = useRef(previewSignature);
  currentPreviewSignature.current = previewSignature;
  const previewValidSignature = useRef('');
  const undetectedOnly = fields.cropStatus === 'undetected';
  const processingSources = undetectedOnly ? tags.filteredSources : sources;
  function startCropJob(action: 'start_upscale' | 'start_detect') {
    if (!processingSources.length) return;
    if (!undetectedOnly) return startJob({ action });
    return startJob({ action, undetectedSources: processingSources.map((s) => s.id) });
  }
  const actions: Record<string, () => void | Promise<unknown>> = {
    upscaleDataset: () => startCropJob('start_upscale'),
    detectDataset: () => startCropJob('start_detect'),
    detectSource: () => {
      if (!source) return;
      return startJob({ action: 'start_detect', source: source.id });
    },
    exportDataset: () => setExportOpen(true),
    refresh: async () => {
      try {
        if (!processing && state?.datasetLoaded) {
          await mutation.mutateAsync({ action: 'sync_sources' });
          await jobQuery.refetch();
        }
        await reload();
      } catch (error) {
        showToast((error as Error).message, 'error');
      }
    },
    openWorkdir: async () => {
      try {
        await updateReview({ action: 'open_workdir' }, session.token, state);
      } catch (error) {
        showToast((error as Error).message, 'error');
      }
    },
    focusCrop: () => setFocusCrop((v) => !v),
    newCrop: () => {
      setCandidateId(null);
      setBox(null);
      setToast(null);
    },
    saveCrop: () =>
      edit({ action: 'crop', source: source?.id, candidate: candidate?.id ?? null, box, status: 'pending' }),
    acceptCrop: () =>
      edit(
        { action: 'crop', source: source?.id, candidate: candidate?.id ?? null, box, status: 'accepted' },
        true,
      ),
    deleteCrop: () => {
      if (!source || full || processing) return;
      if (!candidate) {
        restoreDraft(source);
        showToast('已删除未保存的裁切', 'success');
        return;
      }
      return edit({ action: 'delete_crop', source: source.id, candidate: candidate.id }, true);
    },
    acceptSource: () => edit({ action: 'accept_source', source: source?.id }, true),
    setScale: () => edit({ action: 'scale', source: source?.id, scale: Number(fields.scale) }),
    setPerson: () => edit({ action: 'person', source: source?.id, index: Number(fields.person) }),
    selectOnlyVisible: () => tags.setSelected(new Set(tags.filteredKeys)),
    selectVisible: () => tags.setSelected((previous) => new Set([...previous, ...tags.filteredKeys])),
    clearSelection: () => {
      tags.setSelected(new Set());
      tags.handleFocus();
    },
    filterChecked: () =>
      tags.setImageBasket(
        (previous) => new Set([...previous, ...tags.checkedImages.map((pair) => imageKey(...pair))]),
      ),
    filterVisible: () =>
      tags.setImageBasket(
        (previous) => new Set([...previous, ...tags.visibleTags.map(([s, c]) => `${s.id}/${c.id}`)]),
      ),
    invertImageFilter: () =>
      tags.setImageBasket(
        new Set(tags.allImages.map(([s, c]) => `${s.id}/${c.id}`).filter((k) => !tags.imageBasket.has(k))),
      ),
    clearImageBasket: () => tags.setImageBasket(new Set()),
    applyImageFilter: () => tags.setImageFilter(new Set(tags.imageBasket)),
    resetImageFilter: () => tags.setImageFilter(null),
    resetTagView: () => {
      tags.setSelected(new Set());
      tags.handleFocus();
      tags.setImageBasket(new Set());
      actions.resetTagFilters();
    },
    resetTagFilters: () => {
      tags.setImageFilter(null);
      setFields((p) => ({
        ...p,
        frequencySearch: '',
        frequencySearchMode: INITIAL_FIELDS.frequencySearchMode,
        tagSearchMode: INITIAL_FIELDS.tagSearchMode,
        hasTag: '',
        notTag: '',
        tagSearch: '',
        hasLogic: 'all',
        notLogic: 'any',
      }));
      setPreview(undefined);
    },
    showAllTags: () => tags.handleFocus(),
    chooseRemovalTags: () =>
      setField(
        'removalTags',
        [...new Set([...splitTags(fields.removalTags), ...tags.frequencies.map(([t]) => t)])].join(', '),
      ),
    clearRemovalTags: () => setField('removalTags', ''),
    undoTagEdit: () => {
      if (!state?.tag_edit_undo) return;
      return edit({ action: 'undo_tag_edit', runDir: state.config.run_dir, batchId: state.tag_edit_undo.id });
    },
    dedupeTags: () => edit({ action: 'tags', selections: tags.allTargets, operation: { mode: 'dedupe' } }),
    applyTags: async () => {
      const saved = await edit({ action: 'tags', selections: tags.targets, operation });
      if (!saved || mode !== 'remove') return;
      setFields((previous) => ({
        ...previous,
        removalTags: splitTags(previous.removalTags)
          .filter((tag) => !operation.tags.includes(tag))
          .join(', '),
      }));
    },
    restore: () => edit({ action: 'tags', selections: tags.targets, operation: { mode: 'restore' } }),
    closePreview: () => setPreview(undefined),
    previewTags: async () => {
      try {
        const data = await previewMutation.mutateAsync({
          action: 'preview_tags',
          selections: tags.targets,
          operation,
        });
        if (currentPreviewSignature.current !== previewSignature) return;
        previewValidSignature.current = previewSignature;
        setPreview(data.result as PreviewInfo);
      } catch (error) {
        showToast((error as Error).message, 'error');
      }
    },
    saveDrop: () => edit({ action: 'drop_tags', tags: splitTags(fields.dropTags) }),
    saveSingleNext: async () => {
      const index = tags.visibleTags.findIndex((pair) => pair === tags.focused);
      if (index < 0 || processing || !tags.focused?.[1].tag_current) return;
      const next = tags.visibleTags.slice(index + 1).find(([, item]) => item.tag_current);
      if (singleDirty && !(await actions.saveSingle())) return;
      if (next) tags.handleFocus(next);
      else showToast('已到最后一张可编辑图片。', 'info');
    },
    saveSingle: async () => {
      const saved = await edit({
        action: 'tags',
        selections: [tags.singleKey!.split('/')],
        operation: { mode: 'set', tags: splitTags(fields.singleCaption) },
      });
      if (saved && tags.focused) {
        const [src, item] = tags.focused;
        const updated = client
          .getQueryData<RunInfo>(['run'])
          ?.sources[src.id]?.candidates.find((c) => c.id === item.id);
        if (updated?.tag) setField('singleCaption', updated.tag.tags.join(', '));
      }
      return saved;
    },
  };
  function handleAction(id: string) {
    const proceed = () => void actions[id]?.();
    if (id === 'deleteCrop')
      return guardDraft(proceed, false, candidate ? '放弃修改并删除裁切' : '放弃新裁框');
    if (id === 'acceptSource') return guardDraft(proceed, false, '放弃修改并接受本图全部待审裁框');
    if (
      [
        'newCrop',
        'clearSelection',
        'resetTagView',
        'refresh',
        'setScale',
        'setPerson',
        'detectSource',
        'detectDataset',
        'upscaleDataset',
        'exportDataset',
      ].includes(id)
    )
      return guardDraft(proceed);
    proceed();
  }
  function handleField(name: FieldName, value: string) {
    const editingSource = singleDirty ? tags.focused?.[0] : source;
    if (
      dirty &&
      editingSource &&
      ((name === 'cropStatus' && !matchesCropFilter(editingSource, value)) ||
        (name === 'search' && !editingSource.relative.toLowerCase().includes(value.toLowerCase())))
    )
      return guardDraft(() => setField(name, value));
    setField(name, value);
  }
  const visiblePreview = previewValidSignature.current === previewSignature ? preview : undefined;
  return {
    session,
    ensureModels,
    modelDialog,
    settings,
    loadingDataset: runQuery.isLoading,
    settingsPanel,
    openSettings: (section: SettingsSection, seed?: SharedModels) => setSettingsPanel({ section, seed }),
    closeSettings: () => setSettingsPanel(undefined),
    cropComplete,
    setCropComplete,
    failure,
    failureOpen,
    setFailureOpen,
    showFailure,
    state,
    job,
    activeCropAction,
    stoppingCrop,
    handleStopCrop,
    busy,
    processing,
    stage,
    datasetSection,
    setDatasetSection,
    completedExport,
    handleStage,
    handleResumeDataset,
    handleDatasetChange,
    handleDatasetCleaned,
    lastCleaningId,
    setDatasetSwitching,
    focusCrop,
    fields,
    setField,
    handleField,
    checks,
    setChecks,
    tool,
    setTool: (next: string) => {
      if (next === tool) return;
      guardDraft(() => {
        if (next === 'single') setField('singleCaption', caption);
        setTool(next);
      });
    },
    guardDraft,
    exportOpen,
    closeExport: () => setExportOpen(false),
    confirmExport: (exportSettings: ExportSettings) =>
      startJob({ action: 'export', runDir: state?.config.run_dir, exportSettings }),
    pendingChange,
    handleDraftDecision,
    dirty,
    singleDirty,
    subjectBox,
    setSubjectBox,
    source,
    candidate,
    sourceId,
    setSourceId,
    candidateId,
    setCandidateId,
    restoreDraft,
    deleteSource,
    undoDeleteSource,
    box,
    setBox,
    toast,
    showToast,
    dismissToast,
    preview: visiblePreview,
    previewImages,
    previewImage,
    setPreviewImage,
    tags,
    undetectedOnly,
    processingSources,
    reviewAdvance,
    stageStatus,
    pending,
    samples,
    untagged,
    ready,
    width,
    height,
    enough,
    full,
    mode,
    tagInput,
    applyDisabled,
    previewPending: previewMutation.isPending,
    handleAction,
    edit,
    replaceSourceImage,
    sources,
    jobStatus: jobQuery.error
      ? `${jobQuery.error.message}，正在重连；可用“同步”核对已保存结果。`
      : job.status === 'running'
        ? job.action === 'start_tag'
          ? `正在打标 ${job.done} / ${job.total} 份…`
          : job.action === 'sync_sources'
            ? '正在导入图片和已有 TXT 标签，不执行超分、识别或打标…'
            : job.action === 'start_upscale'
              ? `${stoppingCrop ? '正在停止超分' : '正在按尺寸超分'} ${job.done} / ${job.total} 张图片…`
              : job.action === 'start_detect'
                ? `${stoppingCrop ? '正在停止识别' : '正在识别并生成裁切候选'} ${job.done} / ${job.total} 张图片…`
                : job.action === 'start_audit'
                  ? `正在检查标签 ${job.done} / ${job.total} 份样本…`
                  : '正在导出训练集…'
        : (failure?.title ?? jobStatus),
  };
}
