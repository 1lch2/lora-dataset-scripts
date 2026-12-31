import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DisclosureSummary } from '../../components/DisclosureSummary';
import formStyles from '../../components/FormControls/styles.module.css';
import { Select } from '../../components/Select';
import {
  addAuditFeature,
  deleteAuditFeature,
  describeAuditCostume,
  request,
  unloadForgeCheckpoint,
  updateAuditFeature,
  updateReview,
} from '../../api/client';
import type {
  RunInfo,
  TagAuditCostumeDescriptionModelOptions,
  TagAuditExternalPreview,
  TagAuditFeature,
  TagAuditFinding,
  TagAuditReference,
  TagImage,
} from '../../api/types';
import { SideTabLayout } from '../../components/SideTabLayout';
import { useReviewContext } from '../../review/context';
import { imageKey, imageUrl as getImageUrl, imageUrlById, splitTags } from '../../review/utils';
import { AuditSampleActions } from './__internal__/AuditSampleActions';
import { AuditProgress } from './__internal__/AuditProgress';
import { AuditSettings } from './__internal__/AuditSettings';
import { AuditUploadDialog } from './__internal__/AuditUploadDialog';
import { IncrementalReferences } from './__internal__/IncrementalReferences';
import type { ReferenceChoice } from './__internal__/IncrementalReferences';
import { SpecialtyAudit } from './__internal__/SpecialtyAudit';
import { matchesExternalFilter } from './externalFilter';
import { getDatasetModels } from '../../review/models';
import { getAuditModelSummary } from './auditModels';
import { mergeAuditPatch } from './auditPatch';
import { confirmedExternalRequest } from './costumeDescriptionKey';
import type {
  AuditCategory,
  AuditConfirmation,
  AuditEditRequest,
  AuditFilter,
  AuditMode,
  AuditRetryStatus,
  AuditRow,
  AuditSection,
  FeatureEdit,
  TagAuditPageProps,
} from './types';
import styles from './styles.module.css';

const CATEGORY_LABELS = {
  framing: '构图范围',
  angle: '拍摄角度',
  action: '动作',
  composition: '构图、角度与动作',
  reference: '原数据集参考图',
  count: '人物数量',
  rule: '数据集规则',
  feature: '核心特征',
  costume: '换装',
};
const ACTION_STATES = { yes: '符合', no: '不符合', uncertain: '不确定', unobservable: '不可观察' };
const SECTIONS = {
  anomaly: {
    section: 'anomaly',
    icon: 'inspect',
    title: '错标检查',
    tab: 'auditAnomalyTab',
    panel: 'auditAnomalyView',
  },
  feature: {
    section: 'feature',
    icon: 'addTag',
    title: '漏标补充',
    tab: 'auditFeatureTab',
    panel: 'auditFeatureView',
  },
  costume: {
    section: 'costume',
    icon: 'shirt',
    title: '换装检查',
    tab: 'auditCostumeTab',
    panel: 'auditCostumeView',
  },
  specialty: {
    section: 'specialty',
    icon: 'jacket',
    title: '外套专项',
    tab: 'auditSpecialtyTab',
    panel: 'auditSpecialtyView',
  },
  settings: {
    section: 'settings',
    icon: 'settings',
    title: '检查设置',
    tab: 'auditSettingsTab',
    panel: 'auditSettingsView',
  },
} as const;
const STATUS_LABELS = { pending: '待处理', ignored: '已保留', applied: '已应用', stale: '已过期' };
const SUPPLEMENT_STATUS_LABELS = { ...STATUS_LABELS, pending: '待补标', ignored: '已忽略' };
const RETRY_STATUS_LABELS = { uncertain: '不确定', failed: '失败' };
const ANOMALY_STATUS_LABELS = { ...STATUS_LABELS, ...RETRY_STATUS_LABELS };
const FEATURE_STATUS_LABELS = {
  ...SUPPLEMENT_STATUS_LABELS,
  consistent: '已一致',
  absent: '未发现',
  unobservable: '不可观察',
  uncertain: '不确定',
  failed: '失败',
};
const COSTUME_TAG = 'alternate costume';
const COSTUME_FILTER_LABELS = {
  alternate: '识别为换装',
  pending: '待补标',
  consistent: '已标注换装',
  absent: '可见部分一致',
  minor: '局部差异',
  unobservable: '不可观察',
  ...RETRY_STATUS_LABELS,
};
const COSTUME_STATUS_LABELS = {
  ...COSTUME_FILTER_LABELS,
  ignored: '已忽略换装',
  applied: COSTUME_FILTER_LABELS.consistent,
  stale: '检查结果已过期',
};
const PAGE_SIZE = 30;

interface ReferenceSelection {
  sampleKey: string;
  tags: string[];
}

function getReferenceTags(sample: TagImage | undefined) {
  if (!sample) return [];
  return [...new Set(sample[1].tag.tags.map((tag) => tag.replaceAll('_', ' ').trim()).filter(Boolean))];
}

function getFindingTags(finding: TagAuditFinding) {
  return finding.tags ?? (finding.tag ? [finding.tag] : []);
}

function getResultStatus(row: AuditRow, mode: AuditMode) {
  if (mode === 'anomaly' && row.finding) return STATUS_LABELS[row.finding.status];
  if (mode === 'costume' || row.status === 'minor') return COSTUME_STATUS_LABELS[row.status];
  return FEATURE_STATUS_LABELS[row.status];
}

function getResultTitle(row: AuditRow, mode: AuditMode, featureTags?: string[]) {
  if (mode === 'anomaly' && !row.finding) return '错标检查';
  if (row.status === 'minor') return '服装局部差异';
  const tags = row.finding ? getFindingTags(row.finding) : mode === 'costume' ? [COSTUME_TAG] : featureTags;
  if (row.status === 'pending')
    return `${mode === 'anomaly' ? '建议删除' : '建议添加'}  ${tags?.join(' + ')}`;
  return tags?.join(' + ') || '检查结果';
}

const REGION_NAMES = {
  top: '上衣',
  outerwear: '外套',
  bottom: '下装',
  footwear: '鞋袜',
  headwear: '头部配饰',
};

function isRetryStatus(status: AuditFilter): status is AuditRetryStatus {
  return status === 'failed' || status === 'uncertain';
}

interface AuditConfirmationDialogProps {
  confirmation: AuditConfirmation;
  disabled: boolean;
  onClose: (confirmed: boolean) => void;
}

function AuditConfirmationDialog({ confirmation, disabled, onClose }: AuditConfirmationDialogProps) {
  const incremental = useReviewContext().state?.incremental;
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const summary = useId();
  const consequence = useId();
  const clearing = confirmation.action === 'clear';
  const title = clearing ? '确认清空检查结果' : '确认补标';
  const clearLabel = clearing
    ? (confirmation.mode === 'anomaly' ? ANOMALY_STATUS_LABELS : FEATURE_STATUS_LABELS)[confirmation.status]
    : undefined;

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      className={styles.confirmation}
      aria-labelledby={heading}
      aria-describedby={`${summary} ${consequence}`}
      onClose={(event) => onClose(event.currentTarget.returnValue === 'confirm')}
    >
      <div className={styles.dialogHeading}>
        <h2 id={heading}>{title}</h2>
      </div>
      <div className={styles.confirmationBody}>
        {clearing ? (
          <>
            <p id={summary}>
              将清空「{SECTIONS[confirmation.mode].title}」的「{clearLabel}」中
              {confirmation.category === 'all' || (incremental && confirmation.category === 'composition')
                ? ''
                : `「${CATEGORY_LABELS[confirmation.category]}」类型的`}{' '}
              {confirmation.count} 项检查记录。
            </p>
            <p id={consequence}>此操作只清理当前数据集的检查记录。</p>
          </>
        ) : (
          <>
            <p id={summary}>将应用 {confirmation.ids.length} 项补标建议，追加以下标签。</p>
            <ul className={styles.confirmationTags}>
              {confirmation.tags.map((tag) => (
                <li className='tagChip' key={tag}>
                  {tag}
                </li>
              ))}
            </ul>
            <p id={consequence}>仅修改工作 TXT，可通过「应用历史与撤销」恢复该批次。</p>
          </>
        )}
      </div>
      <form className={styles.dialogActions} method='dialog'>
        <button type='submit' value='cancel' autoFocus>
          取消
        </button>
        <button type='submit' className='primary' value='confirm' disabled={disabled}>
          {clearing ? '确认清空' : '确认补标'}
        </button>
      </form>
    </dialog>
  );
}

interface ReferencePickerProps {
  samples: TagImage[];
  initialSelection?: ReferenceSelection;
  updatedAt: string;
  costume?: boolean;
  onSelect: (selection: ReferenceSelection) => void;
  onDismiss: () => void;
}

function ReferencePicker({
  samples,
  initialSelection,
  updatedAt,
  costume = false,
  onSelect,
  onDismiss,
}: ReferencePickerProps) {
  const heading = useId();
  const tagsHeading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const selectedTile = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState(
    () => initialSelection ?? { sampleKey: imageKey(...samples[0]), tags: [] },
  );
  const sample = samples.find(([source, candidate]) => imageKey(source, candidate) === selection.sampleKey);
  const tags = costume ? [] : getReferenceTags(sample);
  const canConfirm =
    !!sample && (costume || (selection.tags.length > 0 && selection.tags.every((tag) => tags.includes(tag))));

  useEffect(() => {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    selectedTile.current?.focus();
  }, []);

  function handleSelectImage(sampleKey: string) {
    setSelection((previous) => (previous.sampleKey === sampleKey ? previous : { sampleKey, tags: [] }));
  }

  function handleToggleTag(tag: string, checked: boolean) {
    setSelection((previous) => ({
      ...previous,
      tags: checked ? [...previous.tags, tag] : previous.tags.filter((value) => value !== tag),
    }));
  }

  function handleConfirm() {
    if (!canConfirm) return;
    onSelect(selection);
    dialog.current?.close();
  }

  return (
    <dialog ref={dialog} className={styles.picker} aria-labelledby={heading} onClose={onDismiss}>
      <div className={styles.dialogHeading}>
        <h2 id={heading}>{costume ? '选择标准服装参考图' : '选择参考图和标签'}</h2>
      </div>
      <div className={styles.pickerBody}>
        <section className={styles.pickerGallery} aria-label='参考图样本'>
          <div className={styles.referenceGrid}>
            {samples.map(([source, candidate]) => {
              const key = imageKey(source, candidate);
              const label = `${source.relative} · ${candidate.id}`;
              const selected = key === selection.sampleKey;
              return (
                <button
                  key={key}
                  ref={selected ? selectedTile : undefined}
                  type='button'
                  className={`${styles.referenceTile} ${formStyles.customButton}`}
                  title={label}
                  aria-pressed={selected}
                  onClick={() => handleSelectImage(key)}
                >
                  <img
                    src={getImageUrl(source, 'tag_thumbnail', updatedAt, candidate)}
                    alt=''
                    loading='lazy'
                  />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </section>
        <section className={styles.pickerTags} aria-labelledby={tagsHeading}>
          <h3 id={tagsHeading}>{costume ? '参考图预览' : '目标标签'}</h3>
          {sample ? (
            <>
              <p>
                {sample[0].relative} · {sample[1].id}
              </p>
              <img
                className={styles.referencePreview}
                src={getImageUrl(sample[0], 'tag', updatedAt, sample[1])}
                alt='当前所选参考图'
              />
              {!costume ? (
                <div className={styles.referenceTags} role='group' aria-labelledby={tagsHeading}>
                  {tags.map((tag) => {
                    const checked = selection.tags.includes(tag);
                    return (
                      <label
                        className={`tagChip ${styles.referenceTag}${checked ? ` ${styles.referenceTagSelected}` : ''}`}
                        key={tag}
                      >
                        <input
                          type='checkbox'
                          name={tagsHeading}
                          value={tag}
                          checked={checked}
                          onChange={(event) => handleToggleTag(tag, event.currentTarget.checked)}
                        />
                        <span className='tagText'>{tag}</span>
                      </label>
                    );
                  })}
                </div>
              ) : null}
            </>
          ) : (
            <p>请选择参考图</p>
          )}
        </section>
      </div>
      <div className={styles.dialogActions}>
        <button type='button' onClick={() => dialog.current?.close()}>
          取消
        </button>
        <button type='button' className='primary' disabled={!canConfirm} onClick={handleConfirm}>
          确认选择
        </button>
      </div>
    </dialog>
  );
}

interface FeatureFormProps {
  feature?: TagAuditFeature;
  samples: TagImage[];
  updatedAt: string;
  disabled: boolean;
  onSave: (edit: FeatureEdit) => void;
  onCancel: () => void;
  onPreview: (url: string) => void;
}

function FeatureForm({
  feature,
  samples,
  updatedAt,
  disabled,
  onSave,
  onCancel,
  onPreview,
}: FeatureFormProps) {
  const heading = useId();
  const saved = feature?.reference;
  const [selection, setSelection] = useState<ReferenceSelection | undefined>(() =>
    saved && feature ? { sampleKey: `${saved.source}/${saved.candidate}`, tags: feature.tags } : undefined,
  );
  const [pickingReference, setPickingReference] = useState(false);
  const sample = samples.find(([source, candidate]) => imageKey(source, candidate) === selection?.sampleKey);
  const validTags = getReferenceTags(sample);
  const chosenTags =
    selection && selection.tags.every((tag) => validTags.includes(tag)) ? selection.tags : [];

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pickingReference || !sample || !chosenTags.length) return;
    const [source, candidate] = sample;
    const form = new FormData(event.currentTarget);
    onSave({
      action: 'save',
      feature,
      fields: {
        name: String(form.get('name')),
        description: String(form.get('description')),
        tags: chosenTags,
        reference: { source: source.id, candidate: candidate.id },
      },
    });
  }

  return (
    <form action='/api/tag-audit/feature' method='post' onSubmit={handleSubmit} aria-labelledby={heading}>
      <fieldset className={formStyles.fieldCard} aria-labelledby={heading} disabled={disabled}>
        <h3 id={heading} className={formStyles.fieldTitle}>
          {feature ? '编辑核心特征' : '新增核心特征'}
        </h3>
        <div className={styles.detail}>
          <div className={styles.toolbar}>
            <button
              type='button'
              aria-haspopup='dialog'
              disabled={!samples.length}
              onClick={() => setPickingReference(true)}
            >
              {sample ? '更换参考图或标签' : '选择参考图和标签'}
            </button>
            {sample ? (
              <small>
                {sample[0].relative} · {sample[1].id}
              </small>
            ) : null}
          </div>
          {chosenTags.length ? (
            <div className={styles.toolbar}>
              <small>目标标签</small>
              {chosenTags.map((tag) => (
                <span className='tagChip' key={tag}>
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
          {!samples.length ? <p>没有带标签的有效样本</p> : null}
          {sample ? (
            <button
              type='button'
              className={`${styles.reference} ${formStyles.customButton}`}
              onClick={() => onPreview(getImageUrl(sample[0], 'tag', updatedAt, sample[1]))}
            >
              <img src={getImageUrl(sample[0], 'tag_thumbnail', updatedAt, sample[1])} alt='查看参考图' />
            </button>
          ) : null}
        </div>
        {pickingReference && samples.length ? (
          <ReferencePicker
            samples={samples}
            initialSelection={sample ? selection : undefined}
            updatedAt={updatedAt}
            onSelect={setSelection}
            onDismiss={() => setPickingReference(false)}
          />
        ) : null}
        <label>
          名称
          <input name='name' defaultValue={feature?.name} required maxLength={100} />
        </label>
        <label>
          可观察描述
          <textarea
            name='description'
            defaultValue={feature?.description}
            required
            maxLength={2000}
            rows={3}
            placeholder='例如，参考图中白色衬衫的领口或衣身清晰可见。'
          />
        </label>
        <div className={styles.toolbar}>
          <button type='submit' className='primary' disabled={!sample || !chosenTags.length}>
            保存特征
          </button>
          <button type='button' onClick={onCancel}>
            取消
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function TagAuditPage({ modelSlot }: TagAuditPageProps) {
  const v = useReviewContext();
  const client = useQueryClient();
  const audit = v.state?.tag_audit;
  const costumeRun = audit?.costumeRun;
  const [featureId, setFeatureId] = useState<string | undefined>(
    () => v.job.auditFeature?.id ?? Object.keys(audit?.featureRuns ?? {})[0],
  );
  const [checkedFeatureIds, setCheckedFeatureIds] = useState<Set<string>>();
  const features = Object.values(audit?.features ?? {});
  const feature = features.find((item) => item.id === featureId);
  const latest = feature ? audit?.featureRuns?.[feature.id] : undefined;
  const checkedFeatures = checkedFeatureIds
    ? features.filter((item) => checkedFeatureIds.has(item.id))
    : features.filter((item) => item.id === feature?.id);
  const [mode, setMode] = useState<AuditMode>(() => {
    if (v.job.auditCostume || (costumeRun && !latest && !v.job.auditFeature)) return 'costume';
    return latest || v.job.auditFeature ? 'feature' : 'anomaly';
  });
  const [auxSection, setAuxSection] = useState<'specialty' | 'settings' | undefined>(() =>
    v.job.auditSpecialty ? 'specialty' : undefined,
  );
  const section = auxSection ?? mode;
  const anomalyMode = mode === 'anomaly';
  const featureMode = mode === 'feature' && !!feature;
  const compositionMode = mode === 'feature' && !feature;
  const sharedAudit = anomalyMode || compositionMode;
  const incremental = v.state?.incremental;
  const supplementTitle = incremental ? '构图、角度、动作与参考图' : CATEGORY_LABELS.composition;
  const [referenceChoices, setReferenceChoices] = useState<ReferenceChoice[]>(
    () => audit?.options?.incrementalReferences ?? [],
  );
  const costumeMode = mode === 'costume';
  const sharedModels = v.settings.data?.values.model_settings;
  const [checks, setChecks] = useState(() => ({
    visual: audit?.options?.visual ?? true,
    sam3Enabled: audit?.options?.sam3Enabled ?? false,
    actionAudit: audit?.options?.actionAudit ?? false,
    sam3BatchSize: audit?.options?.sam3BatchSize ?? 50,
    manageLmStudio: audit?.options?.manageLmStudio ?? true,
    concurrency: audit?.options?.concurrency ?? sharedModels?.local.concurrency ?? 1,
    externalConcurrency: audit?.options?.externalConcurrency ?? 1,
  }));
  const options = useMemo(
    () => ({
      ...(sharedModels ?? getDatasetModels(audit)).local,
      ...checks,
      forbidden: audit?.options?.forbidden ?? [],
      incrementalReferences:
        incremental && sharedAudit && !auxSection && checks.visual && referenceChoices.length
          ? referenceChoices
          : undefined,
    }),
    [sharedModels, audit, checks, incremental, sharedAudit, auxSection, referenceChoices],
  );
  const modelSection = compositionMode && !auxSection ? 'anomaly' : section;
  const modelSummary = useMemo(
    () => getAuditModelSummary(modelSection, feature?.id, audit, options, v.job),
    [modelSection, feature?.id, audit, options, v.job],
  );
  const [forbidden, setForbidden] = useState(options.forbidden.join(', '));
  const [category, setCategory] = useState<AuditCategory>('all');
  const [status, setStatus] = useState<AuditFilter>(() => (costumeMode ? 'alternate' : 'pending'));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmation, setConfirmation] = useState<AuditConfirmation>();
  const [page, setPage] = useState(0);
  const [form, setForm] = useState<'new' | 'edit'>();
  const [pickingCostumeReference, setPickingCostumeReference] = useState(false);
  const [costumeSelection, setCostumeSelection] = useState<{ key: string; previousRunId?: string }>();
  const [descriptionEdit, setDescriptionEdit] = useState<{ text: string; previousRunId?: string }>();
  const [batchUpload, setBatchUpload] = useState<{
    data: AuditEditRequest;
    model: TagAuditCostumeDescriptionModelOptions;
    preview: TagAuditExternalPreview;
  }>();
  const [descriptionUpload, setDescriptionUpload] = useState<{
    reference: TagAuditReference;
    model: TagAuditCostumeDescriptionModelOptions;
    image: { name: string; url: string };
  }>();
  const costumeFormId = useId();
  const descriptionId = useId();
  const descriptionHelp = useId();
  const referenceSamples = useMemo(
    () => v.tags.allImages.filter(([, candidate]) => candidate.tag_current && candidate.tag.tags.length),
    [v.tags.allImages],
  );
  const costumeSamples = useMemo(
    () => v.tags.allImages.filter(([, candidate]) => candidate.tag_current),
    [v.tags.allImages],
  );
  const savedReference = feature?.reference;
  const referenceSample = savedReference
    ? referenceSamples.find(
        ([source, candidate]) =>
          source.id === savedReference.source && candidate.id === savedReference.candidate,
      )
    : undefined;
  const hasNewCostumeSelection = !!costumeSelection && costumeSelection.previousRunId === costumeRun?.id;
  const savedCostumeReference = audit?.costumeReference ?? costumeRun?.reference;
  const costumeKey = hasNewCostumeSelection
    ? costumeSelection.key
    : savedCostumeReference && `${savedCostumeReference.source}/${savedCostumeReference.candidate}`;
  const costumeSample = costumeMode
    ? costumeSamples.find(([source, candidate]) => imageKey(source, candidate) === costumeKey)
    : undefined;
  const externalReferenceBlocked = !!(
    costumeSample &&
    audit?.externalFilter &&
    !matchesExternalFilter(costumeSample[1].tag, audit.externalFilter)
  );
  const costumeReferenceError = hasNewCostumeSelection
    ? undefined
    : audit?.costumeReference
      ? audit.costumeReferenceError
      : costumeRun?.referenceError;
  const costumeDescription =
    descriptionEdit && descriptionEdit.previousRunId === costumeRun?.id
      ? descriptionEdit.text
      : (!hasNewCostumeSelection && !costumeReferenceError && savedCostumeReference?.description) || '';
  const updatedAt = v.state?.updated_at || '';
  const forbiddenTags = splitTags(forbidden);
  const targetTags = costumeMode ? [COSTUME_TAG] : checkedFeatures.flatMap((item) => item.tags);
  const conflict = sharedAudit ? [] : [...new Set(targetTags.filter((tag) => forbiddenTags.includes(tag)))];
  const blockedFeatures = featureMode ? checkedFeatures.filter((item) => item.referenceError) : [];
  const supplements = useMemo(
    () =>
      audit?.findings?.filter(
        (finding) =>
          finding.action === 'add' && ['framing', 'angle', 'action', 'reference'].includes(finding.category),
      ) ?? [],
    [audit?.findings],
  );
  const latestSamples = useMemo(
    () => new Map(audit?.samples?.map((sample) => [`${sample.source}/${sample.candidate}`, sample])),
    [audit?.samples],
  );
  const rows = useMemo<AuditRow[]>(() => {
    const findings = audit?.findings || [];
    if (compositionMode) return supplements.map((finding) => ({ ...finding, finding }));
    if (mode === 'anomaly') {
      return [
        ...findings.filter((finding) => finding.action !== 'add').map((finding) => ({ ...finding, finding })),
        ...(audit?.samples || []).flatMap((sample) => {
          const { status } = sample;
          if (status === 'complete') return [];
          return [
            {
              ...sample,
              status,
              id: `sample/${sample.source}/${sample.candidate}`,
              name: `${sample.name} · ${sample.candidate}`,
              reason:
                status === 'failed'
                  ? sample.error
                  : [
                      sample.observation?.count_reason,
                      sample.observation?.framing_reason,
                      sample.observation?.angle_reason,
                      ...Object.entries(sample.observation?.actions ?? {}).flatMap(([tag, { state }]) =>
                        state === 'uncertain' || state === 'unobservable'
                          ? [`${tag} · ${ACTION_STATES[state]}`]
                          : [],
                      ),
                    ]
                      .filter(Boolean)
                      .join('；'),
            },
          ];
        }),
      ];
    }
    const run = mode === 'feature' ? latest : costumeRun;
    if (!run) return [];
    const reference = mode === 'costume' ? costumeRun?.reference : undefined;
    const byId = new Map(
      findings
        .filter((finding) => finding.category === mode && finding.round === run.id)
        .map((finding) => [finding.id, finding]),
    );
    const samples = reference
      ? run.samples.filter(
          (sample) => sample.source !== reference.source || sample.candidate !== reference.candidate,
        )
      : run.samples;
    return samples.map((sample) => {
      const finding = sample.findingId ? byId.get(sample.findingId) : undefined;
      const status = finding?.status ?? (sample.status === 'present' ? 'stale' : sample.status);
      const observed =
        'observationState' in sample ? (sample.observationState ?? sample.status) : sample.status;
      return {
        ...sample,
        id: `${sample.source}/${sample.candidate}`,
        name: `${sample.name} · ${sample.candidate}`,
        status,
        alternate:
          mode === 'costume' &&
          (observed === 'present' || observed === 'consistent') &&
          status !== 'stale' &&
          status !== 'ignored',
        reason: sample.error || sample.reason,
        finding,
      };
    });
  }, [audit?.findings, audit?.samples, mode, latest, costumeRun, compositionMode, supplements]);

  const visible = rows.filter((row) => {
    if (status === 'alternate') return row.alternate;
    if (costumeMode && status === 'consistent') {
      return row.alternate && (row.status === 'consistent' || row.status === 'applied');
    }
    if (anomalyMode && isRetryStatus(row.status)) {
      return status === row.status || (status === 'all' && category === 'all');
    }
    return (
      (!anomalyMode || category === 'all' || row.finding?.category === category) &&
      (status === 'all' || row.status === status)
    );
  });
  const visiblePendingIds = visible.flatMap((row) =>
    row.finding?.status === 'pending' ? [row.finding.id] : [],
  );
  const selectedIds = visiblePendingIds.filter((id) => selected.has(id));
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const pagePendingIds = pageRows.flatMap((row) =>
    row.finding?.status === 'pending' ? [row.finding.id] : [],
  );
  const pending = rows.filter((row) => row.status === 'pending').length;
  const minor = rows.filter((row) => row.status === 'minor').length;
  const uncertain = rows.filter((row) => row.status === 'uncertain');
  const failed = rows.filter((row) => row.status === 'failed');
  const eligible = v.tags.allTargets.length;
  const editableSamples = useMemo(
    () =>
      new Map(
        v.tags.allImages
          .filter(([, candidate]) => candidate.tag_current)
          .map((pair) => [imageKey(...pair), pair[1]]),
      ),
    [v.tags.allImages],
  );
  const retryStatus = status === 'failed' || (anomalyMode && status === 'uncertain') ? status : undefined;
  const clearStatus =
    isRetryStatus(status) || status === 'pending' || status === 'stale' ? status : undefined;
  const retryCounts = {
    failed: failed.filter((row) => editableSamples.has(`${row.source}/${row.candidate}`)).length,
    uncertain: uncertain.filter((row) => editableSamples.has(`${row.source}/${row.candidate}`)).length,
  };
  const retryable = retryStatus ? retryCounts[retryStatus] : 0;
  const activeAudit =
    v.job.action === 'start_audit' &&
    v.job.status === 'running' &&
    !v.job.auditSpecialty &&
    !!v.job.auditCostume === costumeMode &&
    !!v.job.auditFeature === featureMode;
  const stopMutation = useMutation({
    mutationFn: (jobId: string) => updateReview({ action: 'stop_audit', jobId }, v.session.token, v.state),
    onSuccess: () => client.invalidateQueries({ queryKey: ['job'] }),
    onError: (error: Error) => v.showToast(error.message, 'error'),
  });
  const stopping = stopMutation.isPending || v.job.stopping;
  const stopButton = (
    <button
      type='button'
      className='primary'
      disabled={!v.job.id || stopping}
      onClick={() => v.job.id && stopMutation.mutate(v.job.id)}
    >
      {stopping ? '正在停止，等待已发送请求返回…' : '停止检查'}
    </button>
  );
  const refresh = () => client.invalidateQueries({ queryKey: ['run'] });
  const mutation = useMutation({
    mutationFn: async (data: AuditEditRequest) => {
      if (['ignore_audit', 'apply_audit', 'undo_audit'].includes(data.action)) {
        return updateReview({ ...data, auditVersion: v.state?.auditVersion }, v.session.token, v.state);
      }
      const visualAudit = data.action === 'start_audit' && !data.featureIds && options.visual;
      const retryAudit = data.action === 'retry_audit_samples' && data.retryCategory === 'anomaly';
      const samAudit =
        options.sam3Enabled &&
        ((data.action === 'start_audit' && !!data.featureIds) ||
          data.action === 'start_costume_audit' ||
          data.action === 'start_specialty_audit' ||
          data.action === 'retry_audit_samples');
      if ((visualAudit || retryAudit || samAudit) && v.state) {
        const ready = await v.ensureModels({
          scope: 'audit',
          runDir: v.state.config.run_dir,
          ...(retryAudit && { retryStatus: data.retryStatus, retrySample: data.retrySample }),
        });
        if (!ready) return;
      }
      return updateReview(data, v.session.token, v.state);
    },
    onMutate: () => {
      v.setDatasetSwitching(true);
      return {
        runDir: v.state?.config.run_dir,
        incrementalId: v.state?.incremental?.id,
        auditVersion: v.state?.auditVersion,
      };
    },
    onSuccess: async (response, data, scope) => {
      if (!response) return;
      const { result } = response;
      if (data.action === 'start_specialty_audit') {
        await client.invalidateQueries({ queryKey: ['job'] });
        return;
      }
      if (data.action === 'save_external_filter') {
        await refresh();
        v.showToast('已保存当前数据集的外部检查范围。', 'success');
        return;
      }
      if (data.action === 'save_costume_reference') {
        await refresh();
        setCostumeSelection(undefined);
        setDescriptionEdit(undefined);
        v.showToast('已保存标准服装参考图和描述。', 'success');
        return;
      }
      setSelected(new Set());
      const retry = data.retryStatus;
      const startCostume = data.action === 'start_costume_audit';
      if (data.action === 'start_audit' || retry || startCostume) {
        if (!data.retrySample) {
          setPage(0);
          setStatus(startCostume ? 'alternate' : (retry ?? 'pending'));
        }
        const firstFeatureId = data.featureIds?.[0] ?? data.featureId;
        const total = retry ? retryCounts[retry] : eligible * (data.featureIds?.length ?? 1);
        client.setQueryData(['job'], {
          status: 'running',
          action: 'start_audit',
          auditFeature: features.find((item) => item.id === firstFeatureId) ?? null,
          auditCostume: startCostume || data.retryCategory === 'costume',
          total: data.retrySample ? 1 : total,
          done: 0,
          errors: [],
          failedCount: 0,
        });
        v.showToast(
          retry ? `正在重试${RETRY_STATUS_LABELS[retry]}样本。` : '标签检查已开始，工作 TXT 保持原样。',
          'info',
        );
      } else if (data.action === 'tags') {
        v.showToast('已保存此图的工作标签。', 'success');
      } else if (data.action === 'clear_audit_results') {
        setPage(0);
        v.showToast(
          result.changed ? `已清空 ${result.changed} 项检查记录。` : '当前筛选下没有可清空的记录。',
          'success',
        );
      } else v.showToast(data.action === 'undo_audit' ? '已撤销该批次。' : '检查结果已保存。', 'success');
      const patch = result.auditPatch;
      // 已有读取在途时重新拉取，避免旧响应晚到并覆盖本次更新。
      if (patch && scope.auditVersion && !client.isFetching({ queryKey: ['run'], exact: true })) {
        const updated = client.setQueryData<RunInfo>(['run'], (current) => {
          if (
            !current ||
            current.config.run_dir !== scope.runDir ||
            current.incremental?.id !== scope.incrementalId ||
            current.auditVersion !== scope.auditVersion
          )
            return;
          return mergeAuditPatch(current, patch);
        });
        if (updated) return;
      }
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: ['job'] })]);
    },
    onError: (error: Error, data) => {
      const outdated =
        [
          'retry_audit_samples',
          'start_costume_audit',
          'clear_audit_results',
          'save_external_filter',
        ].includes(data.action) && error.message === '未知操作';
      v.showToast(outdated ? '请重启 WebUI，使后端加载当前版本。' : error.message, 'error');
    },
    onSettled: () => v.setDatasetSwitching(false),
  });
  const featureMutation = useMutation({
    mutationFn: (edit: FeatureEdit) => {
      const state = v.state!;
      const token = v.session.token;
      if (edit.action === 'delete') return deleteAuditFeature(state, edit.feature.id, token);
      if (edit.feature) return updateAuditFeature(state, edit.feature.id, edit.fields, token);
      return addAuditFeature(state, edit.fields, token);
    },
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: async (response, edit) => {
      await refresh();
      setFeatureId(edit.action === 'save' ? response.result.id : undefined);
      handleFilter('pending', 'all');
      setForm(undefined);
      v.showToast(edit.action === 'save' ? '已保存特征。' : '已删除特征。', 'success');
    },
    onError: (error: Error) => v.showToast(error.message, 'error'),
    onSettled: () => v.setDatasetSwitching(false),
  });
  const descriptionMutation = useMutation({
    mutationFn: ({
      reference,
      model,
    }: {
      reference: TagAuditReference;
      model?: TagAuditCostumeDescriptionModelOptions;
    }) => {
      const external = model && confirmedExternalRequest(model);
      return describeAuditCostume(
        v.state!,
        reference,
        options,
        v.session.token,
        external?.externalConsent,
        external?.credential,
      );
    },
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: ({ result }) => {
      setDescriptionEdit({ text: result.description, previousRunId: costumeRun?.id });
      v.showToast('已生成标准服装描述，请核对后运行。', 'success');
    },
    onError: (error: Error) => {
      v.showToast(
        error.message === '未知操作' ? '请重启 WebUI，使后端加载当前版本。' : error.message,
        'error',
      );
    },
    onSettled: () => v.setDatasetSwitching(false),
  });
  const unloadForgeMutation = useMutation({
    mutationFn: () => unloadForgeCheckpoint(v.session.token),
    onSuccess: () => v.showToast('已卸载 Forge 生图模型，下次生图时会自动加载。', 'success'),
    onError: (error: Error) => v.showToast(error.message, 'error'),
  });
  const previewMutation = useMutation({
    mutationFn: (data: AuditEditRequest) =>
      request<{ result: TagAuditExternalPreview }>(
        '/api/edit',
        {
          ...data,
          incrementalId: v.state?.incremental?.id,
          action: 'preview_external_audit',
          auditAction: data.action,
        },
        v.session.token,
      ),
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: ({ result }, data) => {
      const model = audit?.costumeDescriptionModel;
      if (model) setBatchUpload({ data, model, preview: result });
    },
    onError: (error: Error) => v.showToast(error.message, 'error'),
    onSettled: () => v.setDatasetSwitching(false),
  });
  const disabled =
    previewMutation.isPending ||
    v.processing ||
    mutation.isPending ||
    featureMutation.isPending ||
    descriptionMutation.isPending ||
    unloadForgeMutation.isPending;

  function handleFilter(nextStatus: AuditFilter, nextCategory = category) {
    setStatus(nextStatus);
    setCategory(nextCategory);
    setPage(0);
    setSelected(new Set());
  }

  function handleSectionChange(next: AuditSection) {
    if (next === 'settings' || next === 'specialty') {
      setAuxSection(next);
      return;
    }
    setAuxSection(undefined);
    if (next === mode) return;
    setMode(next);
    handleFilter(next === 'costume' ? 'alternate' : 'pending', 'all');
  }

  function handleFeatureChange(nextId: string) {
    setFeatureId(nextId);
    handleFilter('pending', 'all');
  }

  function handleToggleFeature(id: string, checked: boolean) {
    setCheckedFeatureIds((previous) => {
      const next = new Set(previous ?? (feature ? [feature.id] : []));
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function handleCostumeReference({ sampleKey }: ReferenceSelection) {
    if (sampleKey === costumeKey && !costumeReferenceError) return;
    setCostumeSelection({ key: sampleKey, previousRunId: costumeRun?.id });
    setDescriptionEdit({ text: '', previousRunId: costumeRun?.id });
  }

  function handleDescribeCostume() {
    if (!costumeSample || costumeReferenceError) return;
    const [source, candidate] = costumeSample;
    descriptionMutation.mutate({ reference: { source: source.id, candidate: candidate.id } });
  }

  function handleExternalDescription() {
    const model = audit?.costumeDescriptionModel;
    if (!model || !costumeSample || costumeReferenceError) return;
    const [source, candidate] = costumeSample;
    setDescriptionUpload({
      model,
      reference: { source: source.id, candidate: candidate.id },
      image: {
        name: `标准服装参考图 · ${source.relative} · ${candidate.id}`,
        url: getImageUrl(source, 'tag_thumbnail', updatedAt, candidate),
      },
    });
  }

  function handleDescriptionUploadClose(confirmed: boolean) {
    setDescriptionUpload(undefined);
    if (confirmed && descriptionUpload && !disabled) descriptionMutation.mutate(descriptionUpload);
  }

  function handleSaveCostumeReference() {
    if (!costumeSample || costumeReferenceError || !costumeDescription.trim()) return;
    const [source, candidate] = costumeSample;
    mutation.mutate({
      action: 'save_costume_reference',
      runDir: v.state?.config.run_dir,
      costumeReference: { source: source.id, candidate: candidate.id },
      costumeDescription,
    });
  }

  function handleAuditRequest(data: AuditEditRequest) {
    if (
      !options.incrementalReferences &&
      audit?.externalFilter &&
      audit.costumeDescriptionModel &&
      (data.action !== 'start_audit' || data.featureIds || options.visual)
    ) {
      previewMutation.mutate({ ...data, runDir: v.state?.config.run_dir });
      return;
    }
    mutation.mutate(data);
  }

  function handleBatchUploadClose(confirmed: boolean) {
    setBatchUpload(undefined);
    if (!confirmed || !batchUpload || disabled) return;
    const { data, model, preview } = batchUpload;
    const { externalConsent, credential } = confirmedExternalRequest(model);
    mutation.mutate({
      ...data,
      externalBatch: true,
      externalConsent: { ...externalConsent, scope: preview.scope },
      credential,
    });
  }

  function handleStartAudit() {
    const auditOptions = { ...options, forbidden: forbiddenTags };
    if (costumeMode) {
      if (!costumeSample || costumeReferenceError) return;
      const [source, candidate] = costumeSample;
      handleAuditRequest({
        action: 'start_costume_audit',
        audit: auditOptions,
        costumeReference: { source: source.id, candidate: candidate.id },
        costumeDescription,
      });
      return;
    }
    handleAuditRequest({
      action: 'start_audit',
      audit: auditOptions,
      featureIds: featureMode ? checkedFeatures.map((item) => item.id) : undefined,
    });
  }

  function handleRetryAudit(retryStatus: AuditRetryStatus, retrySample?: TagAuditReference) {
    handleAuditRequest({
      action: 'retry_audit_samples',
      audit: { ...options, forbidden: forbiddenTags },
      retryStatus,
      retrySample,
      retryCategory: mode,
      featureId: featureMode ? feature?.id : undefined,
      auditRunId: featureMode ? latest?.id : costumeMode ? costumeRun?.id : undefined,
    });
  }

  async function handleSaveSample({ source, candidate }: TagAuditReference, tags: string[]) {
    try {
      await mutation.mutateAsync({
        action: 'tags',
        selections: [[source, candidate]],
        operation: { mode: 'set', tags },
      });
      return true;
    } catch {
      return false;
    }
  }

  function handleDecision(action: 'apply_audit' | 'ignore_audit', ids: string[]) {
    if (!ids.length || disabled) return;
    if (action === 'apply_audit') {
      const idSet = new Set(ids);
      const tags = [
        ...new Set(
          rows.flatMap(({ finding }) => (finding && idSet.has(finding.id) ? getFindingTags(finding) : [])),
        ),
      ];
      if (!anomalyMode) {
        setConfirmation({ action: 'supplement', ids, tags });
        return;
      }
      if (
        !window.confirm(
          `将删除所选异常对应的标签（${ids.length} 项）：\n${tags.join(', ')}\n\n仅修改工作 TXT，可在本页撤销该批次。`,
        )
      )
        return;
    }
    mutation.mutate({ action, ids });
  }

  function handleClearResults() {
    const runDir = v.state?.config.run_dir;
    if (!clearStatus || !visible.length || disabled || !runDir) return;
    setConfirmation({
      action: 'clear',
      mode,
      status: clearStatus,
      category: compositionMode ? 'composition' : anomalyMode && !retryStatus ? category : 'all',
      count: visible.length,
      runDir,
      auditRunId: featureMode ? latest?.id : costumeMode ? costumeRun?.id : undefined,
    });
  }

  function handleConfirmationClose(confirmed: boolean) {
    setConfirmation(undefined);
    if (!confirmed || !confirmation || disabled) return;
    if (confirmation.action === 'clear') {
      const { mode, status, category, runDir, auditRunId } = confirmation;
      mutation.mutate({
        action: 'clear_audit_results',
        status,
        category: mode === 'anomaly' || category === 'composition' ? category : mode,
        runDir,
        auditRunId,
      });
      return;
    }
    mutation.mutate({ action: 'apply_audit', ids: confirmation.ids });
  }

  function imageUrl(sample: Pick<AuditRow, 'source' | 'candidate'>, kind: 'tag' | 'tag_thumbnail') {
    const source = v.state?.sources[sample.source];
    const candidate = source?.candidates.find((item) => item.id === sample.candidate);
    if (!source || !candidate) return imageUrlById(sample.source, 'tag', updatedAt, sample.candidate);
    return getImageUrl(source, kind, updatedAt, candidate);
  }

  const statusLabels = compositionMode
    ? SUPPLEMENT_STATUS_LABELS
    : { costume: COSTUME_FILTER_LABELS, feature: FEATURE_STATUS_LABELS, anomaly: ANOMALY_STATUS_LABELS }[
        mode
      ];
  const modeTitle = SECTIONS[mode].title;
  const round = costumeMode ? costumeRun : latest;
  const compositionSamples = compositionMode
    ? (audit?.samples?.filter(
        (sample) =>
          sample.executionId &&
          [
            'count_framing_angle_v3',
            'count_framing_angle_v4',
            'count_framing_angle_v4_sam3',
            'count_framing_angle_v5',
            'count_framing_angle_v5_sam3',
            'count_framing_angle_v6',
            'count_framing_angle_v6_sam3',
          ].includes(audit.executions?.[sample.executionId]?.protocolVersion ?? ''),
      ) ?? [])
    : [];
  const reviewCount = compositionSamples.filter((sample) => sample.status !== 'complete').length;
  const checked = compositionMode
    ? compositionSamples.length
    : anomalyMode
      ? (audit?.samples?.length ?? 0)
      : rows.length;
  const hasRun = sharedAudit ? !!(checked || rows.length || (anomalyMode && audit?.anomalyRunId)) : !!round;
  const hasFilters = status !== 'all' || category !== 'all';
  const incomplete = !sharedAudit && round && round.samples.length < round.total;
  const defaultView =
    category === 'all' && (status === 'pending' || status === 'alternate' || status === 'all');
  function emptyMessage() {
    if (activeAudit) return '检查进行中，请稍候';
    if (v.job.action === 'start_audit' && v.job.status === 'failed' && !v.job.auditSpecialty) {
      const failedHere =
        (costumeMode && v.job.auditCostume) ||
        (featureMode && v.job.auditFeature && v.job.auditFeature.id === feature?.id) ||
        (sharedAudit && !v.job.auditCostume && !v.job.auditFeature);
      if (failedHere) return '最近一次检查中断，请查看任务错误后重试';
    }
    if (!hasRun) {
      if (costumeMode) return '在右侧选择参考图，确认服装描述后运行检查。';
      if (featureMode) return '当前特征尚未检查。';
      if (compositionMode) return `运行视觉检查后，这里会显示${supplementTitle}的补标建议。`;
      return '在右侧确认禁用标签和检查范围后，点击「运行检查，不改标签」。';
    }
    if (!defaultView || pending) return '当前筛选没有匹配项';
    if (compositionMode && reviewCount) return '还有样本需要在「错标检查」中复核';
    if (failed.length || uncertain.length) return '还有样本需要复核';
    if (incomplete) return '本轮检查记录不完整';
    if (!checked) return '本轮暂无可查看的样本记录';
    if (status === 'alternate') return '当前没有识别为换装的样本';
    return anomalyMode ? '✓ 本轮没有待处理项' : '✓ 本轮没有待补标项';
  }
  const batchDialog = batchUpload ? (
    <AuditUploadDialog
      model={batchUpload.model}
      images={batchUpload.preview.choices.map((item) => ({
        ...item,
        name: (item.reference ? '参考图 · ' : '') + item.name + ' · ' + item.candidate,
        url: imageUrl(item, 'tag_thumbnail') + '&scope=' + batchUpload.preview.scope,
      }))}
      preview={batchUpload.preview}
      onPreview={(excludeImages) => previewMutation.mutateAsync({ ...batchUpload.data, excludeImages })}
      onLocal={() => {
        setBatchUpload(undefined);
        if (!disabled) mutation.mutate(batchUpload.data);
      }}
      onClose={handleBatchUploadClose}
    />
  ) : null;
  const checkContent = (
    <>
      {descriptionUpload ? (
        <AuditUploadDialog
          model={descriptionUpload.model}
          images={[{ ...descriptionUpload.reference, ...descriptionUpload.image }]}
          onLocal={() => {
            setDescriptionUpload(undefined);
            if (!disabled) descriptionMutation.mutate({ reference: descriptionUpload.reference });
          }}
          onClose={handleDescriptionUploadClose}
        />
      ) : null}
      {confirmation ? (
        <AuditConfirmationDialog
          confirmation={confirmation}
          disabled={disabled}
          onClose={handleConfirmationClose}
        />
      ) : null}
      <section className={`tagGallery ${styles.results} ${styles.review}`} aria-label={`${modeTitle}结果`}>
        <div className={styles.toolbar}>
          <h2>{modeTitle}</h2>
          {anomalyMode ? <span>待处理 {pending} 项</span> : null}
          {compositionMode ? (
            <span>
              {supplementTitle} · 待补标 {pending} 项
            </span>
          ) : null}
          {status !== 'uncertain' && uncertain.length ? (
            <button type='button' onClick={() => handleFilter('uncertain', 'all')}>
              不确定（{uncertain.length}）
            </button>
          ) : null}
          {status !== 'failed' && failed.length ? (
            <button type='button' onClick={() => handleFilter('failed', 'all')}>
              失败（{failed.length}）
            </button>
          ) : null}
          {anomalyMode ? (
            <label>
              类型
              <Select
                value={category}
                disabled={!!retryStatus}
                onChange={(value) => handleFilter(status, value)}
                options={[
                  { value: 'all', label: '全部类型' },
                  { value: 'framing', label: CATEGORY_LABELS.framing },
                  { value: 'angle', label: CATEGORY_LABELS.angle },
                  { value: 'action', label: CATEGORY_LABELS.action },
                  { value: 'count', label: CATEGORY_LABELS.count },
                  { value: 'rule', label: CATEGORY_LABELS.rule },
                  ...(incremental ? [{ value: 'reference' as const, label: CATEGORY_LABELS.reference }] : []),
                ]}
              />
            </label>
          ) : null}
          <label>
            状态
            <Select
              value={status}
              onChange={(value) => handleFilter(value)}
              options={[
                { value: 'all', label: '全部状态' },
                ...Object.entries(statusLabels).map(([value, label]) => ({
                  value: value as AuditFilter,
                  label,
                })),
              ]}
            />
          </label>
        </div>
        {featureMode && latest ? (
          <p>
            最近一轮：{latest.feature.name} · {latest.feature.tags.join(' + ')} · {latest.samples.length} /{' '}
            {latest.total} 份 · 待补标 {pending} 份 · 失败 {failed.length} 份
          </p>
        ) : null}
        {costumeMode && costumeRun ? (
          <p>
            已检查 {rows.length} / {Math.max(0, costumeRun.total - 1)} 份 · 待补标 {pending} 份 · 局部差异{' '}
            {minor} 份 · 失败 {failed.length} 份
          </p>
        ) : null}
        {costumeMode && costumeRun?.baselineChanged && (
          <p role='status'>标准服装参考图或描述已变化，上一轮结果已过期，请重新检查。</p>
        )}
        {costumeMode && costumeRun && !costumeRun.reference.description ? (
          <p>上一轮使用旧规则，请确认标准服装描述后重新检查。</p>
        ) : null}
        {visible.length > 0 && (retryStatus || visiblePendingIds.length > 0 || clearStatus) && (
          <div className={styles.toolbar}>
            {retryStatus ? (
              <>
                <button
                  type='button'
                  className='primary'
                  disabled={disabled || !retryable}
                  onClick={() => handleRetryAudit(retryStatus)}
                >
                  重试全部{RETRY_STATUS_LABELS[retryStatus]}项（{retryable}）
                </button>
                {visible.length > retryable ? (
                  <span>{visible.length - retryable} 份样本已不在有效范围</span>
                ) : null}
              </>
            ) : visiblePendingIds.length ? (
              <>
                <button
                  disabled={disabled || !pagePendingIds.length}
                  onClick={() => setSelected(new Set(pagePendingIds))}
                >
                  选择本页{anomalyMode ? '待处理项' : '待补标项'}
                </button>
                <button
                  type='button'
                  disabled={disabled || !visiblePendingIds.length}
                  onClick={() => setSelected(new Set(visiblePendingIds))}
                >
                  选择当前筛选全部{anomalyMode ? '待处理项' : '待补标项'}（{visiblePendingIds.length}）
                </button>
              </>
            ) : null}
            {clearStatus ? (
              <button
                type='button'
                className={styles.clearResults}
                disabled={disabled || !visible.length}
                onClick={handleClearResults}
              >
                清空
              </button>
            ) : null}
          </div>
        )}
        <div className={styles.list} key={JSON.stringify([mode, category, status, currentPage, feature?.id])}>
          {pageRows.map((row) => {
            const finding = row.finding;
            const key = `${row.source}/${row.candidate}`;
            const current = sharedAudit ? latestSamples.get(key) : undefined;
            const earlier =
              finding?.executionId && current?.executionId && finding.executionId !== current.executionId;
            const actions =
              current?.executionId === row.executionId ? current?.observation?.actions : undefined;
            const sampleStatus =
              row.status === 'failed' || (anomalyMode && row.status === 'uncertain') ? row.status : undefined;
            const sample = editableSamples.get(key);
            const statusText = getResultStatus(row, mode);
            const model =
              finding?.model || (row.executionId && audit?.executions?.[row.executionId]?.options.model);
            const pendingItem = finding?.status === 'pending';
            const marked = pendingItem && selected.has(finding.id);

            return (
              <article key={row.id} className={`${styles.finding} ${styles.card}`} data-selected={marked}>
                {pendingItem && (
                  <label className={styles.mark}>
                    <input
                      type='checkbox'
                      checked={selected.has(finding.id)}
                      disabled={disabled}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSelected((previous) => {
                          const next = new Set(previous);
                          if (checked) next.add(finding.id);
                          else next.delete(finding.id);
                          return next;
                        });
                      }}
                    />
                    <span className='sr-only'>选择此项 {row.name}</span>
                  </label>
                )}
                <button
                  className={`${styles.imageButton} ${formStyles.customButton}`}
                  aria-label={`查看 ${row.name}`}
                  onClick={() =>
                    v.setPreviewImage(
                      imageUrl(row, 'tag'),
                      visible.map((item) => imageUrl(item, 'tag')),
                    )
                  }
                >
                  <img src={imageUrl(row, 'tag_thumbnail')} alt={row.name} loading='lazy' />
                </button>
                <div className={styles.detail}>
                  <div className={styles.cardHeading}>
                    <strong>{getResultTitle(row, mode, latest?.feature.tags)}</strong>
                    <span>{pendingItem ? '待确认' : statusText}</span>
                  </div>
                  {earlier && (
                    <p>
                      <strong>此前检查</strong> ·{' '}
                      {finding.category === 'rule' ? CATEGORY_LABELS.rule : model || '模型未知'}
                      {current.status === 'failed' && ' · 本轮检查失败'}
                    </p>
                  )}
                  {row.reason && <p className={!sampleStatus ? styles.reason : undefined}>{row.reason}</p>}
                  <small className={styles.file} title={row.name}>
                    {row.name.replace(/^(.{10}).{12,}([^.]{5}\.[^.]+)$/, '$1…$2')}
                  </small>
                  {anomalyMode && sample && sampleStatus ? (
                    <AuditSampleActions
                      name={row.name}
                      tags={sample.tag.tags}
                      disabled={disabled}
                      onRetry={() =>
                        handleRetryAudit(sampleStatus, { source: row.source, candidate: row.candidate })
                      }
                      onSave={(tags) => handleSaveSample(row, tags)}
                    />
                  ) : null}
                  {!anomalyMode && sample && sampleStatus ? (
                    <div className={styles.toolbar}>
                      <button
                        type='button'
                        aria-label={`重试此项 ${row.name}`}
                        disabled={disabled}
                        onClick={() =>
                          handleRetryAudit(sampleStatus, { source: row.source, candidate: row.candidate })
                        }
                      >
                        重试此项
                      </button>
                    </div>
                  ) : null}
                  <div className={styles.decisions}>
                    <details className={styles.evidence}>
                      <DisclosureSummary>原始判断</DisclosureSummary>
                      {model && <p>观察模型　{model}</p>}
                      {finding && <p>检查类型　{CATEGORY_LABELS[finding.category]}</p>}
                      <p>当前标签　{sample ? sample.tag.tags.join(', ') || '无' : '当前标签已失效'}</p>
                      {row.reason && <p>原始依据　{row.reason}</p>}
                      {Object.entries(actions ?? {}).map(([tag, { state, reason }]) => (
                        <p key={tag}>
                          {tag} · {ACTION_STATES[state]}　{reason}
                        </p>
                      ))}
                      {row.regions?.map((region) => (
                        <p key={region.region}>
                          {REGION_NAMES[region.region]}　参考图 · {region.reference}　当前图 · {region.target}
                        </p>
                      ))}
                      <p>来源　{row.name}</p>
                    </details>
                    {pendingItem && (
                      <div className={styles.toolbar}>
                        <button
                          disabled={disabled}
                          onClick={() => handleDecision('ignore_audit', [finding.id])}
                        >
                          {anomalyMode ? '保留原标签' : '忽略'}
                        </button>
                        <button
                          className='primary'
                          disabled={disabled}
                          onClick={() => handleDecision('apply_audit', [finding.id])}
                        >
                          {anomalyMode ? '确认删除' : '确认补标'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          {!visible.length && (
            <div className={styles.empty} role='status'>
              <strong>{emptyMessage()}</strong>
              {hasRun && !activeAudit && (
                <>
                  {compositionMode ? (
                    <span>
                      已检查 {checked} 份 · 待补标 {pending} 项 · 需复核 {reviewCount} 份
                    </span>
                  ) : (
                    <span>
                      已检查 {checked} 份 · 待处理 {pending} · 不确定 {uncertain.length} · 失败{' '}
                      {failed.length}
                    </span>
                  )}
                  {hasFilters && rows.length > 0 && (
                    <button onClick={() => handleFilter('all', 'all')}>
                      {defaultView && !pending ? '查看全部检查结果' : '清除筛选'}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        {selectedIds.length > 0 && (
          <div className={`${styles.toolbar} ${styles.batch}`} aria-label='批量审核'>
            <strong>已选择 {selectedIds.length} 项</strong>
            <button disabled={disabled || !selectedIds.length} onClick={() => setSelected(new Set())}>
              清空选择
            </button>
            <button
              className='primary'
              disabled={disabled || !selectedIds.length}
              onClick={() => handleDecision('apply_audit', selectedIds)}
            >
              {anomalyMode ? '应用所选删除' : '补标所选'}（{selectedIds.length}）
            </button>
            <button
              disabled={disabled || !selectedIds.length}
              onClick={() => handleDecision('ignore_audit', selectedIds)}
            >
              {anomalyMode ? '保留所选原标签' : '忽略所选'}
            </button>
          </div>
        )}
        {pageCount > 1 ? (
          <div className={styles.toolbar}>
            <button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
              上一页
            </button>
            <span>
              {visible.length} 项 · {currentPage + 1} / {pageCount} 页
            </span>
            <button disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>
              下一页
            </button>
          </div>
        ) : null}
      </section>
      <aside className={`tagTools ${styles.controls}`} aria-label={`${modeTitle}操作`}>
        {activeAudit && (
          <AuditProgress
            job={v.job}
            task={
              v.job.auditCostume
                ? '正在检查换装'
                : v.job.auditFeature
                  ? `正在检查「${v.job.auditFeature.name}」`
                  : options.visual
                    ? '正在检查错标和漏标'
                    : '正在检查禁用标签'
            }
            stopButton={stopButton}
          />
        )}
        <div className={`panelScroll ${styles.controlsBody}`}>
          {mode === 'feature' ? (
            <>
              <label>
                查看特征
                <Select
                  disabled={disabled || !!form || !features.length}
                  value={feature?.id || ''}
                  onChange={handleFeatureChange}
                  options={[
                    { value: '', label: supplementTitle },
                    ...features.map((item) => ({ value: item.id, label: item.name })),
                  ]}
                />
              </label>
              <div className={styles.toolbar}>
                <button disabled={disabled || !!form} onClick={() => setForm('new')}>
                  新增特征
                </button>
                {feature ? (
                  <>
                    <button disabled={disabled || !!form} onClick={() => setForm('edit')}>
                      编辑特征
                    </button>
                    <button
                      disabled={disabled || !!form}
                      onClick={() => {
                        if (window.confirm(`删除特征「${feature.name}」？该特征的待处理建议将过期。`))
                          featureMutation.mutate({ action: 'delete', feature });
                      }}
                    >
                      删除特征
                    </button>
                  </>
                ) : null}
              </div>
              {form ? (
                <FeatureForm
                  key={form === 'edit' ? feature?.id : 'new'}
                  feature={form === 'edit' ? feature : undefined}
                  samples={referenceSamples}
                  updatedAt={updatedAt}
                  disabled={disabled}
                  onSave={(edit) => featureMutation.mutate(edit)}
                  onCancel={() => setForm(undefined)}
                  onPreview={v.setPreviewImage}
                />
              ) : feature ? (
                <div className={styles.detail}>
                  <p>{feature.description}</p>
                  {referenceSample ? (
                    <small>
                      参考图 · {referenceSample[0].relative} · {referenceSample[1].id}
                    </small>
                  ) : null}
                  {referenceSample ? (
                    <button
                      className={`${styles.reference} ${formStyles.customButton}`}
                      onClick={() =>
                        v.setPreviewImage(
                          getImageUrl(referenceSample[0], 'tag', updatedAt, referenceSample[1]),
                        )
                      }
                    >
                      <img
                        src={getImageUrl(referenceSample[0], 'tag_thumbnail', updatedAt, referenceSample[1])}
                        alt='查看参考图'
                      />
                    </button>
                  ) : null}
                  {feature.referenceError ? <p role='status'>{feature.referenceError}</p> : null}
                </div>
              ) : null}
            </>
          ) : null}
          {costumeMode ? (
            <div className={styles.detail}>
              <h3>标准服装参考</h3>
              <div className={styles.toolbar}>
                <button
                  type='button'
                  aria-haspopup='dialog'
                  disabled={disabled || !costumeSamples.length}
                  onClick={() => setPickingCostumeReference(true)}
                >
                  {costumeSample ? '更换标准服装参考图' : '选择标准服装参考图'}
                </button>
              </div>
              {costumeSample ? (
                <small>
                  {costumeSample[0].relative} · {costumeSample[1].id}
                </small>
              ) : null}
              {costumeSample ? (
                <button
                  type='button'
                  className={`${styles.reference} ${formStyles.customButton}`}
                  onClick={() =>
                    v.setPreviewImage(getImageUrl(costumeSample[0], 'tag', updatedAt, costumeSample[1]))
                  }
                >
                  <img
                    src={getImageUrl(costumeSample[0], 'tag_thumbnail', updatedAt, costumeSample[1])}
                    alt='查看标准服装参考图'
                  />
                </button>
              ) : null}
              {savedCostumeReference && (hasNewCostumeSelection || !costumeSample) ? (
                <small>
                  本轮参考图：{savedCostumeReference.name} · {savedCostumeReference.candidate}
                </small>
              ) : null}
              {costumeReferenceError ? <p role='status'>{costumeReferenceError}</p> : null}
              {costumeSample ? (
                <form
                  id={costumeFormId}
                  className={styles.detail}
                  action='/api/edit'
                  method='post'
                  aria-labelledby={descriptionId + '-label'}
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!disabled) handleStartAudit();
                  }}
                >
                  <label id={descriptionId + '-label'} htmlFor={descriptionId}>
                    标准服装描述（必填）
                  </label>
                  <textarea
                    id={descriptionId}
                    name='costumeDescription'
                    aria-describedby={descriptionHelp}
                    required
                    maxLength={2000}
                    rows={4}
                    value={costumeDescription}
                    disabled={disabled || !!costumeReferenceError}
                    onChange={(event) =>
                      setDescriptionEdit({ text: event.target.value, previousRunId: costumeRun?.id })
                    }
                  />
                  <p id={descriptionHelp}>
                    核对可见的衣物款式、剪裁和层次，并描述有辨识度的帽子、发带或发饰。
                  </p>
                  <button
                    type='button'
                    disabled={disabled || !!costumeReferenceError}
                    onClick={handleDescribeCostume}
                  >
                    {descriptionMutation.isPending
                      ? '正在生成描述…'
                      : costumeDescription
                        ? '用本地模型重新生成描述'
                        : '用本地模型生成描述'}
                  </button>
                  {audit?.costumeDescriptionModel ? (
                    <button
                      type='button'
                      disabled={disabled || !!costumeReferenceError || externalReferenceBlocked}
                      title={externalReferenceBlocked ? '参考图不符合外部检查条件' : undefined}
                      onClick={handleExternalDescription}
                    >
                      用外部模型生成描述
                    </button>
                  ) : null}
                  <button
                    type='button'
                    disabled={disabled || !!costumeReferenceError || !costumeDescription.trim()}
                    onClick={handleSaveCostumeReference}
                  >
                    保存参考图和描述
                  </button>
                </form>
              ) : null}
              {pickingCostumeReference && costumeSamples.length ? (
                <ReferencePicker
                  costume
                  samples={costumeSamples}
                  initialSelection={
                    costumeSample && costumeKey ? { sampleKey: costumeKey, tags: [] } : undefined
                  }
                  updatedAt={updatedAt}
                  onSelect={handleCostumeReference}
                  onDismiss={() => setPickingCostumeReference(false)}
                />
              ) : null}
            </div>
          ) : null}
          {featureMode && features.length ? (
            <fieldset
              className={formStyles.fieldCard}
              aria-labelledby='auditFeatureChoicesTitle'
              disabled={disabled || !!form}
            >
              <h3 id='auditFeatureChoicesTitle' className={formStyles.fieldTitle}>
                要检查的特征
              </h3>
              <div className={`${styles.toolbar} ${styles.featureChoices}`}>
                {features.map((item) => (
                  <label key={item.id}>
                    <input
                      type='checkbox'
                      checked={checkedFeatureIds?.has(item.id) ?? item.id === feature?.id}
                      onChange={(event) => handleToggleFeature(item.id, event.target.checked)}
                    />
                    {item.name}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {sharedAudit && incremental && !form && (
            <IncrementalReferences
              samples={incremental.references}
              choices={referenceChoices}
              disabled={disabled}
              visual={options.visual}
              onChange={setReferenceChoices}
            />
          )}
          {anomalyMode && (
            <div className={styles.detail}>
              <p>
                视觉检查同时查找构图与角度的错标和漏标，可在检查设置中加查动作。这里审核删除建议，补标建议在「漏标补充」中审核。
              </p>
              <button
                type='button'
                disabled={disabled || !!form}
                onClick={() => {
                  setFeatureId(undefined);
                  handleSectionChange('feature');
                }}
              >
                查看{supplementTitle}补标（
                {supplements.filter((item) => item.status === 'pending').length}）
              </button>
            </div>
          )}
          {compositionMode && !form && (
            <div className={styles.detail}>
              <p>与「错标检查」共用一轮视觉检查，已运行时可直接审核补标建议。</p>
              <button type='button' disabled={disabled} onClick={() => handleSectionChange('anomaly')}>
                查看错标、失败和不确定样本
              </button>
              {!options.visual && <p role='status'>请先在「检查设置」中开启视觉检查。</p>}
            </div>
          )}
          {costumeMode ? (
            <p>检查当前数据集中除标准服装参考图外的有效标签样本。</p>
          ) : (
            <p>
              范围为{incremental ? '本批增量数据' : '当前数据集'}全部 {eligible}{' '}
              份有效标签样本，独立于标签页筛选。
            </p>
          )}
          {blockedFeatures.length ? (
            <p role='status'>
              请重新确认参考图和目标标签：{blockedFeatures.map((item) => item.name).join('、')}。
            </p>
          ) : null}
          {conflict.length ? (
            <p role='status'>
              目标标签 {conflict.join('、')} 已被禁用，请先在检查设置中调整禁用标签
              {featureMode ? '或修改特征的目标标签。' : '。'}
            </p>
          ) : null}
          {!activeAudit && (
            <button
              className='primary'
              type={costumeMode ? 'submit' : 'button'}
              form={costumeMode ? costumeFormId : undefined}
              disabled={
                disabled ||
                !eligible ||
                !!conflict.length ||
                (compositionMode && (!options.visual || !!form)) ||
                (featureMode && (!checkedFeatures.length || !!form || !!blockedFeatures.length)) ||
                (costumeMode && (!costumeSample || !!costumeReferenceError))
              }
              onClick={costumeMode ? undefined : () => handleStartAudit()}
            >
              {costumeMode
                ? '确认描述并运行换装检查'
                : featureMode
                  ? `检查所选特征（${checkedFeatures.length}）`
                  : compositionMode
                    ? '运行错标与漏标检查'
                    : '运行检查，不改标签'}
            </button>
          )}
          {!options.incrementalReferences &&
            audit?.costumeDescriptionModel &&
            audit.externalFilter &&
            (!sharedAudit || options.visual) && (
              <p>启动前将预览符合条件的图片，可确认发送或全部使用本地模型。</p>
            )}
          {anomalyMode && audit?.samples ? (
            <p>
              最近一轮：检查 {audit.samples.length} 份 · 部分不确定 {uncertain.length} 份。
            </p>
          ) : null}
          <details>
            <DisclosureSummary>应用历史与撤销</DisclosureSummary>
            <p>图片或标签有后续编辑时，需先撤销后续批次，或在标签编辑中手动恢复。</p>
            {[...(audit?.batches || [])].reverse().map((batch, index) => (
              <div key={batch.id} className={styles.toolbar}>
                <span>
                  批次 {(audit?.batches.length || 0) - index} · {batch.findings.length} 项
                </span>
                <button
                  disabled={disabled || batch.undone}
                  onClick={() => mutation.mutate({ action: 'undo_audit', batch: batch.id })}
                >
                  {batch.undone ? '已撤销' : '撤销此批次'}
                </button>
              </div>
            ))}
          </details>
        </div>
      </aside>
    </>
  );

  const tabs = Object.values(SECTIONS).map((tab) => ({
    ...tab,
    disabled: tab.section !== section && (mutation.isPending || descriptionMutation.isPending),
  }));

  return (
    <SideTabLayout
      id='auditView'
      labelledBy='auditTab'
      navigationLabel='标签检查导航'
      tabs={tabs}
      selected={section}
      onSelect={handleSectionChange}
    >
      {modelSlot && modelSummary && createPortal(<span title={modelSummary}>{modelSummary}</span>, modelSlot)}
      {batchDialog}
      {tabs.map(({ section: item, tab, panel }) => (
        <div
          key={item}
          id={panel}
          className={
            item === 'settings' ? styles.settingsPanel : `${styles.checkPanel} ${formStyles.controls}`
          }
          role='tabpanel'
          aria-labelledby={tab}
          hidden={item !== section}
        >
          {item === mode ? checkContent : null}
          {item === 'specialty' ? (
            <SpecialtyAudit
              stopButton={stopButton}
              options={options}
              disabled={disabled}
              onBatch={(auditRunId) =>
                handleAuditRequest({ action: 'start_specialty_audit', auditRunId, audit: options })
              }
              onOpenCostumeReference={() => {
                handleSectionChange('costume');
                setPickingCostumeReference(true);
              }}
            />
          ) : null}
          {item === 'settings' ? (
            <AuditSettings
              options={options}
              costumeDescriptionModel={audit?.costumeDescriptionModel}
              externalFilter={audit?.externalFilter}
              samples={costumeSamples}
              forbidden={forbidden}
              disabled={disabled}
              unloadingForge={unloadForgeMutation.isPending}
              onOptionsChange={(changes) => setChecks((current) => ({ ...current, ...changes }))}
              onSaveFilter={(rules) =>
                mutation.mutate({
                  action: 'save_external_filter',
                  runDir: v.state!.config.run_dir,
                  externalFilter: rules ?? null,
                })
              }
              onForbiddenChange={setForbidden}
              onUnloadForge={() => unloadForgeMutation.mutate()}
            />
          ) : null}
        </div>
      ))}
    </SideTabLayout>
  );
}
