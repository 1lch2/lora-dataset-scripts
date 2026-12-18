import { useEffect, useId, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { useMutation } from '@tanstack/react-query';
import { getAllAuditModelList } from '../../../../api/client';
import { useReviewContext } from '../../../../review/context';
import { DisclosureSummary } from '../../../../components/DisclosureSummary';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { splitTags } from '../../../../review/utils';
import { RangeInput } from '../../../../components/RangeInput';
import { Select } from '../../../../components/Select';
import { Switch } from '../../../../components/Switch';
import { TagAutocomplete } from '../../../../components/TagAutocomplete';
import type {
  RatingTag,
  TagAuditCostumeDescriptionModelOptions,
  TagAuditCostumeEndpointType,
  TagAuditModelOptions,
  TagAuditExternalFilter,
} from '../../../../api/types';
import {
  costumeDescriptionEndpoint,
  getCostumeDescriptionApiKey,
  saveCostumeDescriptionApiKey,
} from '../../costumeDescriptionKey';
import { matchesExternalFilter } from '../../externalFilter';
import auditStyles from '../../styles.module.css';
import type { AuditSettingsProps } from './types';
import styles from './styles.module.css';

const GENERATION_FIELDS = [
  { key: 'max_tokens', label: '最大输出 token 数', min: 1, step: 1 },
  { key: 'temperature', label: '温度（Temperature）', min: 0, step: 'any' },
  { key: 'top_k', label: 'Top K', min: 0, step: 1 },
  { key: 'repeat_penalty', label: '重复惩罚（Repeat Penalty）', step: 'any' },
  { key: 'presence_penalty', label: '存在惩罚（Presence Penalty）', step: 'any' },
  { key: 'top_p', label: 'Top P', min: 0, max: 1, step: 'any' },
  { key: 'min_p', label: '最小 P（Min P）', min: 0, max: 1, step: 'any' },
] as const;
const REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const ENDPOINT_PRESETS = {
  deepseek: { endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' },
  'openai-official': { endpoint: 'https://api.openai.com/v1', model: '' },
};
const CHECK_SCOPES = [
  { value: 'manual', label: '仅手动' },
  { value: 'filtered', label: '按图片筛选' },
  { value: 'all', label: '全部启用' },
] as const;
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 16;

interface ExternalModelFieldProps {
  model: string;
  models?: string[];
  loading: boolean;
  error?: string;
  onChange: (model: string) => void;
  onLoad: () => void;
}

function ExternalModelField({ model, models, loading, error, onChange, onLoad }: ExternalModelFieldProps) {
  const inputId = useId();
  const listId = useId();
  const [search, setSearch] = useState<string>();
  const [active, setActive] = useState(-1);
  const list = useRef<HTMLDivElement>(null);
  const choices = search ? models?.filter((id) => id.toLowerCase().includes(search)) : models;
  const open = search !== undefined && !!choices?.length;
  useEffect(() => {
    if (open && active >= 0) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  function handleSearch(value?: string) {
    setActive(-1);
    setSearch(value);
  }
  function handleSelect(id: string) {
    onChange(id);
    handleSearch();
  }
  return (
    <div className='grid gap-1'>
      <label htmlFor={inputId}>模型 ID</label>
      <div className={styles.modelRow}>
        <div className={styles.modelInput} data-choices={!!models?.length}>
          <input
            id={inputId}
            role='combobox'
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-autocomplete='list'
            aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
            autoComplete='off'
            spellCheck={false}
            placeholder='获取后选择或直接输入模型 ID'
            value={model}
            onFocus={() => handleSearch('')}
            onClick={() => handleSearch('')}
            onBlur={() => handleSearch()}
            onChange={(event) => {
              onChange(event.target.value);
              handleSearch(event.target.value.toLowerCase());
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !choices?.length) return;
              if (event.key === 'Escape') handleSearch();
              else if (event.key === 'Enter' && open && active >= 0) handleSelect(choices[active]);
              else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                if (!open) setSearch('');
                const step = event.key === 'ArrowDown' ? 1 : -1;
                setActive(Math.max(0, Math.min(choices.length - 1, active + step)));
              } else return;
              event.preventDefault();
            }}
          />
          {open && (
            <div ref={list} className={styles.modelMenu} id={listId} role='listbox' aria-label='可用模型'>
              {choices.map((id, index) => (
                <div
                  key={id}
                  id={`${listId}-${index}`}
                  role='option'
                  aria-selected={id === model}
                  data-active={index === active}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => handleSelect(id)}
                >
                  {id}
                </div>
              ))}
            </div>
          )}
        </div>
        <button type='button' disabled={loading} onClick={onLoad}>
          {loading ? '正在获取…' : models ? '刷新模型' : '获取模型'}
        </button>
      </div>
      {error && <p role='alert'>{error}，可直接输入模型 ID。</p>}
      {models && (
        <p role='status'>
          {models.length
            ? `已获取 ${models.length} 个模型，请在上方选择支持图片输入的模型。`
            : '未找到模型，可直接输入模型 ID。'}
        </p>
      )}
    </div>
  );
}

interface ModelFieldsProps {
  options: TagAuditModelOptions;
  onChange: (values: Partial<TagAuditModelOptions>) => void;
}

interface GenerationFieldsProps extends ModelFieldsProps {
  useProjectDefaults?: boolean;
  official?: boolean;
}

interface ModelConnectionFieldsProps extends ModelFieldsProps {
  fixedEndpoint?: boolean;
  modelField?: React.ReactNode;
}

function ModelConnectionFields({ options, onChange, fixedEndpoint, modelField }: ModelConnectionFieldsProps) {
  return (
    <>
      <label>
        API 基础地址
        <input
          value={options.endpoint}
          readOnly={fixedEndpoint}
          onChange={(event) => onChange({ endpoint: event.target.value })}
        />
      </label>
      {modelField ?? (
        <label>
          模型 ID
          <input value={options.model} onChange={(event) => onChange({ model: event.target.value })} />
        </label>
      )}
    </>
  );
}

function GenerationFields({ options, onChange, useProjectDefaults, official }: GenerationFieldsProps) {
  return (
    <div className='grid grid-cols-2 gap-3'>
      {GENERATION_FIELDS.filter(
        ({ key }) => !official || !['top_k', 'repeat_penalty', 'min_p'].includes(key),
      ).map(({ key, label, step, ...limits }) => (
        <label key={key}>
          {label}
          <input
            type='number'
            step={step}
            placeholder={key === 'max_tokens' && useProjectDefaults ? '8192' : '模型默认'}
            {...limits}
            value={options[key] ?? ''}
            onChange={(event) => {
              const { value, valueAsNumber } = event.currentTarget;
              const emptyValue = key === 'max_tokens' ? undefined : null;
              onChange({ [key]: value === '' ? emptyValue : valueAsNumber });
            }}
          />
        </label>
      ))}
    </div>
  );
}

function AdvancedOptions({ children }: PropsWithChildren) {
  return (
    <details className={styles.advanced}>
      <DisclosureSummary>高级选项</DisclosureSummary>
      <div className={styles.advancedContent}>{children}</div>
    </details>
  );
}

export function AuditSettings({
  options,
  costumeDescriptionModel,
  externalFilter,
  samples,
  forbidden,
  disabled,
  unloadingForge,
  onOptionsChange,
  onSaveCostumeDescriptionModel,
  onForbiddenChange,
  onUnloadForge,
}: AuditSettingsProps) {
  const sectionId = useId();
  const concurrencyId = useId();
  const unloadHintId = useId();
  const apiKeyHintId = useId();
  const noticeHeadingId = useId();
  const noticeTextId = useId();
  const externalModelNotice = useRef<HTMLDialogElement>(null);
  const savedEndpointType = costumeDescriptionModel?.endpointType ?? 'openai';
  const [useCustomModel, setUseCustomModel] = useState(!!costumeDescriptionModel);
  const savedRules = externalFilter?.all ? undefined : externalFilter;
  const [scope, setScope] = useState<(typeof CHECK_SCOPES)[number]['value']>(
    externalFilter?.all ? 'all' : savedRules ? 'filtered' : 'manual',
  );
  const [ratings, setRatings] = useState<RatingTag[]>(savedRules?.ratings ?? ['rating:g']);
  const [include, setInclude] = useState(savedRules?.include.join(', ') ?? '');
  const [exclude, setExclude] = useState(savedRules?.exclude.join(', ') ?? '');
  const rules = useMemo<TagAuditExternalFilter | undefined>(() => {
    if (scope === 'manual') return undefined;
    if (scope === 'all') return { all: true };
    return {
      ratings,
      include: splitTags(include.replaceAll('，', ',').toLowerCase()),
      exclude: splitTags(exclude.replaceAll('，', ',').toLowerCase()),
    };
  }, [scope, ratings, include, exclude]);
  const matchCount = useMemo(() => {
    if (!rules || !useCustomModel) return 0;
    return samples.filter(([, { tag }]) => matchesExternalFilter(tag, rules)).length;
  }, [samples, rules, useCustomModel]);
  const [endpointType, setEndpointType] = useState(savedEndpointType);
  const [descriptionDrafts, setDescriptionDrafts] = useState<
    Partial<Record<TagAuditCostumeEndpointType, TagAuditCostumeDescriptionModelOptions>>
  >(() => (costumeDescriptionModel ? { [savedEndpointType]: costumeDescriptionModel } : {}));
  const [apiKeyEdit, setApiKeyEdit] = useState<{ endpoint: string; value: string }>();
  const { visual, concurrency, endpoint, model } = options;
  const official = endpointType === 'openai-official';
  const descriptionOptions: TagAuditCostumeDescriptionModelOptions =
    descriptionDrafts[endpointType] ??
    (endpointType === 'openai' ? { endpoint, model } : ENDPOINT_PRESETS[endpointType]);
  const descriptionEndpoint = costumeDescriptionEndpoint(descriptionOptions.endpoint);
  const storedApiKey = useCustomModel ? getCostumeDescriptionApiKey(descriptionEndpoint) : '';
  const editedApiKey = apiKeyEdit?.endpoint === descriptionEndpoint ? apiKeyEdit.value : undefined;

  const { session, showToast, state } = useReviewContext();
  const tagDate = state?.config.danbooru_date;
  const apiKey = editedApiKey ?? storedApiKey;
  const modelList = useMutation({
    mutationFn: () => getAllAuditModelList(descriptionEndpoint, endpointType, apiKey, session.token),
  });

  function hasApiKey() {
    if (apiKey.trim()) return true;
    showToast('请先填写 API Key。', 'error', false);
    return false;
  }

  function handleLoadModels() {
    if (hasApiKey()) modelList.mutate();
  }

  function handleSaveExternalModel() {
    if (!useCustomModel) {
      onSaveCostumeDescriptionModel(null);
      return;
    }
    if (!hasApiKey()) return;
    onSaveCostumeDescriptionModel({ ...descriptionOptions, endpointType }, rules, editedApiKey);
  }

  function handleDeleteApiKey() {
    if (
      !window.confirm(
        `删除本机浏览器为 ${descriptionEndpoint} 保存的 API Key？使用此地址的其他数据集也会受影响。`,
      )
    )
      return;
    try {
      saveCostumeDescriptionApiKey(descriptionEndpoint, '');
      setApiKeyEdit(undefined);
      modelList.reset();
      showToast('已删除当前地址的 API Key。', 'success');
    } catch {
      showToast('当前浏览器无法删除 API Key。', 'error');
    }
  }

  function handleDescriptionChange(values: Partial<TagAuditCostumeDescriptionModelOptions>) {
    if (values.endpoint !== undefined) modelList.reset();
    setDescriptionDrafts((drafts) => ({ ...drafts, [endpointType]: { ...descriptionOptions, ...values } }));
  }

  function handleCustomModelChange(checked: boolean) {
    if (checked) {
      externalModelNotice.current?.showModal();
      return;
    }
    setUseCustomModel(false);
  }

  function handleExternalModelNoticeClose(dialog: HTMLDialogElement) {
    const confirmed = dialog.returnValue === 'enable';
    dialog.returnValue = '';
    if (!confirmed) return;
    setUseCustomModel(true);
    setDescriptionDrafts((drafts) => ({ ...drafts, [endpointType]: descriptionOptions }));
  }

  function handleModelChange(values: Partial<TagAuditModelOptions>) {
    onOptionsChange({ ...options, ...values });
  }

  return (
    <div className={`${styles.settings} ${formStyles.controls}`}>
      <div className={styles.cardHeading}>
        <h2>检查设置</h2>
        <p>本地设置随检查保存。外部模型和筛选条件需单独保存到当前数据集。</p>
      </div>
      <div className={styles.columns}>
        <div className={styles.column}>
          <fieldset
            className={`${formStyles.fieldCard} ${styles.card}`}
            aria-labelledby={`${sectionId}-visual`}
            disabled={disabled}
          >
            <h3 id={`${sectionId}-visual`}>本地视觉模型</h3>
            <ModelConnectionFields options={options} onChange={handleModelChange} />
            <div className={styles.concurrencyField}>
              <label htmlFor={concurrencyId}>并发请求数（本地和外部合计）</label>
              <div className={styles.concurrencyRow}>
                <RangeInput
                  id={concurrencyId}
                  min={MIN_CONCURRENCY}
                  max={MAX_CONCURRENCY}
                  step={1}
                  value={concurrency}
                  onChange={(event) =>
                    onOptionsChange({ ...options, concurrency: event.currentTarget.valueAsNumber })
                  }
                />
                <output className={formStyles.valueBadge} htmlFor={concurrencyId}>
                  {concurrency}
                </output>
              </div>
            </div>
            <AdvancedOptions>
              <GenerationFields options={options} onChange={handleModelChange} useProjectDefaults />
              <p>输出上限包含思考和最终答复，留空使用 8192。采样参数留空时使用模型服务的默认值。</p>
            </AdvancedOptions>
          </fieldset>
          <fieldset
            className={`${formStyles.fieldCard} ${styles.card}`}
            aria-labelledby={`${sectionId}-rules`}
            disabled={disabled}
          >
            <h3 id={`${sectionId}-rules`}>检查规则</h3>
            <label className={styles.check}>
              <input
                type='checkbox'
                checked={visual}
                onChange={(event) => onOptionsChange({ ...options, visual: event.target.checked })}
              />
              在错标检查中使用视觉模型检查构图范围和人物数量
            </label>
            <label>
              当前数据集禁用标签
              <TagAutocomplete
                date={tagDate}
                rows={3}
                value={forbidden}
                placeholder='例如 virtual youtuber，逗号或换行分隔'
                onValueChange={onForbiddenChange}
              />
            </label>
          </fieldset>
          <fieldset
            className={`${formStyles.fieldCard} ${styles.card}`}
            aria-labelledby={`${sectionId}-forge`}
            disabled={disabled}
          >
            <h3 id={`${sectionId}-forge`}>Forge 模型</h3>
            <p id={unloadHintId}>建议在 WebUI Forge 空闲时卸载生图模型，为 LLM 检查腾出显存和内存空间。</p>
            <button
              type='button'
              className='self-start'
              aria-describedby={unloadHintId}
              onClick={onUnloadForge}
            >
              {unloadingForge ? '正在卸载 Forge 生图模型…' : '卸载 Forge 生图模型'}
            </button>
          </fieldset>
        </div>
        <div className={styles.column}>
          <fieldset
            className={`${formStyles.fieldCard} ${styles.card}`}
            aria-labelledby={`${sectionId}-description`}
            disabled={disabled}
          >
            <div className={styles.cardHeading}>
              <h3 id={`${sectionId}-description`}>外部视觉模型</h3>
              <Switch checked={useCustomModel} onChange={handleCustomModelChange}>
                启用外部模型
              </Switch>
            </div>
            {useCustomModel ? (
              <>
                <label>
                  API 端点类型
                  <Select
                    value={endpointType}
                    onChange={(value) => {
                      modelList.reset();
                      setEndpointType(value);
                    }}
                    disabled={disabled}
                    options={[
                      { value: 'openai', label: 'OpenAI Chat Completions 兼容' },
                      { value: 'openai-official', label: 'OpenAI 官方' },
                      { value: 'deepseek', label: 'DeepSeek' },
                    ]}
                  />
                </label>
                <ModelConnectionFields
                  options={descriptionOptions}
                  onChange={handleDescriptionChange}
                  fixedEndpoint={endpointType !== 'openai'}
                  modelField={
                    <ExternalModelField
                      model={descriptionOptions.model}
                      models={modelList.data?.models}
                      loading={modelList.isPending}
                      error={modelList.error?.message}
                      onChange={(model) => handleDescriptionChange({ model })}
                      onLoad={handleLoadModels}
                    />
                  }
                />
                <label>
                  <span>
                    API Key（必填）
                    <span className='text-review-muted' id={apiKeyHintId}>
                      按地址保存在本机浏览器。
                    </span>
                  </span>
                  <input
                    type='password'
                    autoComplete='off'
                    spellCheck={false}
                    aria-describedby={apiKeyHintId}
                    value={apiKey}
                    onChange={(event) => {
                      modelList.reset();
                      setApiKeyEdit({ endpoint: descriptionEndpoint, value: event.currentTarget.value });
                    }}
                  />
                </label>
                {storedApiKey && !apiKey.trim() && (
                  <button type='button' className='self-start' onClick={handleDeleteApiKey}>
                    删除已保存的 API Key
                  </button>
                )}
                <AdvancedOptions>
                  <GenerationFields
                    official={official}
                    options={descriptionOptions}
                    onChange={handleDescriptionChange}
                  />
                  <label>
                    推理强度
                    <Select
                      value={descriptionOptions.reasoning_effort ?? ''}
                      disabled={disabled}
                      onChange={(value) => handleDescriptionChange({ reasoning_effort: value || undefined })}
                      options={[
                        { value: '', label: '模型默认' },
                        ...REASONING_EFFORTS.map((effort) => ({ value: effort, label: effort })),
                      ]}
                    />
                  </label>
                  <p>只向模型接口发送已填写的高级选项。</p>
                </AdvancedOptions>
              </>
            ) : null}
            {useCustomModel ? (
              <div className={styles.filters}>
                <div className={styles.cardHeading}>
                  <h3>外部检查范围</h3>
                  <div
                    className={`${formStyles.segmented} ${styles.scopes} ml-auto`}
                    role='group'
                    aria-label='外部检查范围'
                  >
                    {CHECK_SCOPES.map(({ value, label }) => (
                      <button
                        type='button'
                        key={value}
                        aria-pressed={scope === value}
                        onClick={() => setScope(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                {scope === 'filtered' && (
                  <>
                    <div className={styles.ratings} role='group' aria-label='允许的 rating'>
                      {(['rating:g', 'rating:s', 'rating:q', 'rating:e'] as const).map((level) => (
                        <label key={level} className={styles.check}>
                          <input
                            type='checkbox'
                            checked={ratings.includes(level)}
                            onChange={(event) =>
                              setRatings(
                                event.target.checked
                                  ? [...ratings, level]
                                  : ratings.filter((item) => item !== level),
                              )
                            }
                          />
                          {level}
                        </label>
                      ))}
                    </div>
                    {!ratings.length && <p role='alert'>请至少选择一种 rating。</p>}
                    <div className='grid grid-cols-2 gap-3'>
                      <label>
                        包含任一标签
                        <TagAutocomplete
                          date={tagDate}
                          rows={2}
                          placeholder='留空不限'
                          value={include}
                          onValueChange={setInclude}
                        />
                      </label>
                      <label>
                        排除任一标签
                        <TagAutocomplete
                          date={tagDate}
                          rows={2}
                          placeholder='例如 swimsuit'
                          value={exclude}
                          onValueChange={setExclude}
                        />
                      </label>
                    </div>
                    <p>逗号或换行分隔，完整匹配，排除优先。缺少分级或分级冲突时仅用本地模型。</p>
                    <p>批量检查前需确认发送范围。参考图和单张复核也受筛选限制。</p>
                  </>
                )}
                {scope === 'manual' && <p>仅可手动发送服装参考图或单张外套复核。</p>}
                {scope === 'all' && (
                  <p>
                    所有图片均可参与外部检查，包括未分级图片。仅本地处理的图片仍会排除，发送前需确认范围。
                  </p>
                )}
              </div>
            ) : (
              <p>当前检查默认使用本地模型。启用并保存后，可选择外部检查范围，发送前需确认均为 SFW。</p>
            )}
            <div className={styles.cardHeading}>
              {useCustomModel && rules && (
                <strong role='status'>
                  当前匹配 {matchCount} / {samples.length} 张
                </strong>
              )}
              <button
                type='button'
                className='ml-auto'
                disabled={
                  useCustomModel &&
                  (!descriptionOptions.model.trim() || (scope === 'filtered' && !ratings.length))
                }
                onClick={handleSaveExternalModel}
              >
                保存外部模型设置
              </button>
            </div>
          </fieldset>
        </div>
      </div>
      <dialog
        ref={externalModelNotice}
        className={auditStyles.confirmation}
        aria-labelledby={noticeHeadingId}
        aria-describedby={noticeTextId}
        onClose={(event) => handleExternalModelNoticeClose(event.currentTarget)}
      >
        <div className={auditStyles.dialogHeading}>
          <h2 id={noticeHeadingId}>使用外部模型前请核对图片</h2>
        </div>
        <div className={auditStyles.confirmationBody}>
          <p id={noticeTextId}>
            外部服务会收到选中的训练图和检查所需文字，双图检查还会发送参考图。分级和标签可能有误，每次发送前请确认所有图片均为
            SFW， 并符合服务商的内容政策，以免账号受限或封禁。
          </p>
        </div>
        <form method='dialog' className={auditStyles.dialogActions}>
          <button type='submit' value='cancel' autoFocus>
            取消
          </button>
          <button type='submit' className='primary' value='enable' disabled={disabled}>
            了解并启用
          </button>
        </form>
      </dialog>
    </div>
  );
}
