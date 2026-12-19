import { useEffect, useId, useRef, useState, type PropsWithChildren } from 'react';
import { useMutation } from '@tanstack/react-query';
import { getAllAuditModelList } from '../../../../../api/client';
import { useReviewContext } from '../../../../../review/context';
import { DisclosureSummary } from '../../../../../components/DisclosureSummary';
import formStyles from '../../../../../components/FormControls/styles.module.css';
import { RangeInput } from '../../../../../components/RangeInput';
import { Select } from '../../../../../components/Select';
import { Switch } from '../../../../../components/Switch';
import type {
  TagAuditCostumeDescriptionModelOptions,
  TagAuditCostumeEndpointType,
  TagAuditModelOptions,
} from '../../../../../api/types';
import {
  costumeDescriptionEndpoint,
  getCostumeDescriptionApiKey,
} from '../../../../../Pages/TagAuditPage/costumeDescriptionKey';
import type { ModelSettingsProps } from './types';
import styles from './styles.module.css';

const GENERATION_FIELDS = [
  { key: 'max_tokens', label: '最大输出 token 数', min: 1, step: 1, localStep: 1024 },
  { key: 'temperature', label: '温度（Temperature）', min: 0, step: 'any', localStep: 0.1 },
  { key: 'top_k', label: 'Top K', min: 0, step: 1, localStep: 1 },
  {
    key: 'repeat_penalty',
    label: '重复惩罚（Repeat Penalty）',
    min: undefined,
    step: 'any',
    localStep: 0.05,
  },
  {
    key: 'presence_penalty',
    label: '存在惩罚（Presence Penalty）',
    min: undefined,
    step: 'any',
    localStep: 0.05,
  },
  { key: 'top_p', label: 'Top P', min: 0, max: 1, step: 'any', localStep: 0.05 },
  { key: 'min_p', label: '最小 P（Min P）', min: 0, max: 1, step: 'any', localStep: 0.05 },
] as const;
const REASONING_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const ENDPOINT_PRESETS = {
  deepseek: { endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' },
  'openai-official': { endpoint: 'https://api.openai.com/v1', model: '' },
};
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
              if (event.key === 'Escape' && open) handleSearch();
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
      {error && <p role='alert'>{error}</p>}
      {models && (
        <p role='status'>
          {models.length
            ? `已获取 ${models.length} 个模型。描述参考图和视觉检查需要支持图片输入的模型。`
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

function localStepMin(value: number | null | undefined, step: number, min?: number) {
  if (min === undefined || step === 1) return min;
  // 原生步进从 min 起算。按当前值对齐，保留手填的非整步数值。
  if (min === 1) return Math.trunc(Math.max(0, value ?? 0)) % step || step;
  if (!value || value < 0) return min;
  return Number((value % step).toFixed(12)) % step;
}

function GenerationFields({ options, onChange, useProjectDefaults, official }: GenerationFieldsProps) {
  return (
    <div className='grid grid-cols-2 gap-3'>
      {GENERATION_FIELDS.filter(
        ({ key }) => !official || !['top_k', 'repeat_penalty', 'min_p'].includes(key),
      ).map(({ key, label, step, localStep, min, ...limits }) => (
        <label key={key}>
          {label}
          <input
            type='number'
            step={useProjectDefaults ? localStep : step}
            min={useProjectDefaults ? localStepMin(options[key], localStep, min) : min}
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

export function ModelSettings({
  section,
  value,
  onChange,
  keyEdit,
  onKeyEdit,
  disabled,
}: ModelSettingsProps) {
  const { session } = useReviewContext();
  const { local, external } = value;
  const concurrencyId = useId();
  const apiKeyHintId = useId();
  const noticeId = useId();
  const notice = useRef<HTMLDialogElement>(null);
  const [drafts, setDrafts] = useState<
    Partial<Record<TagAuditCostumeEndpointType, TagAuditCostumeDescriptionModelOptions>>
  >({});
  const [lastType, setLastType] = useState<TagAuditCostumeEndpointType>('openai');
  const endpointType = external?.endpointType ?? 'openai';
  const endpoint = costumeDescriptionEndpoint(external?.endpoint ?? '');
  const storedKey = endpoint ? getCostumeDescriptionApiKey(endpoint) : '';
  const apiKey = keyEdit?.endpoint === endpoint ? keyEdit.value : storedKey;
  const keyRequired = endpointType !== 'openai';
  const modelList = useMutation({
    mutationFn: () => {
      if (!endpoint) throw Error('请先填写 API 基础地址');
      if (keyRequired && !apiKey.trim()) throw Error('请先填写 API Key');
      return getAllAuditModelList(endpoint, endpointType, apiKey, session.token);
    },
  });

  function handleLocalChange(fields: Partial<typeof local>) {
    onChange({ ...value, local: { ...local, ...fields } });
  }

  function handleExternalChange(fields: Partial<TagAuditCostumeDescriptionModelOptions>) {
    if (!external) return;
    if (fields.endpoint !== undefined) modelList.reset();
    onChange({ ...value, external: { ...external, ...fields } });
  }

  function handleEndpoint(next: TagAuditCostumeEndpointType | null) {
    modelList.reset();
    if (external) {
      setDrafts({ ...drafts, [endpointType]: external });
      setLastType(endpointType);
    }
    if (!next) {
      onChange({ ...value, external: null });
      return;
    }
    const preset = next === 'openai' ? { endpoint: '', model: '' } : ENDPOINT_PRESETS[next];
    onChange({ ...value, external: { ...(drafts[next] ?? preset), endpointType: next } });
  }

  function handleDeleteKey() {
    if (
      !window.confirm(`保存设置后，将关闭外部模型并删除本机浏览器为 ${endpoint} 保存的 API Key。确认继续？`)
    )
      return;
    onKeyEdit({ endpoint, value: '', remove: true });
    handleEndpoint(null);
  }

  return (
    <>
      <fieldset
        hidden={section !== 'local'}
        className={styles.card}
        disabled={disabled || section !== 'local'}
        aria-label='本地模型'
      >
        <p>标签检查和角色触发词共用本机模型。请填写支持图片输入的兼容接口。</p>
        <ModelConnectionFields options={local} onChange={handleLocalChange} />
        <div className={styles.concurrencyField}>
          <label htmlFor={concurrencyId}>标签检查并发请求数（本地和外部合计）</label>
          <div className={styles.concurrencyRow}>
            <RangeInput
              id={concurrencyId}
              min={MIN_CONCURRENCY}
              max={MAX_CONCURRENCY}
              step={1}
              value={local.concurrency}
              onChange={(event) => handleLocalChange({ concurrency: event.currentTarget.valueAsNumber })}
            />
            <output className={formStyles.valueBadge} htmlFor={concurrencyId}>
              {local.concurrency}
            </output>
          </div>
        </div>
        <AdvancedOptions>
          <GenerationFields options={local} onChange={handleLocalChange} useProjectDefaults />
          <p>输出上限包含思考和最终答复，留空使用 8192。采样参数留空时使用模型服务的默认值。</p>
        </AdvancedOptions>
      </fieldset>
      <fieldset
        hidden={section !== 'external'}
        className={styles.card}
        disabled={disabled || section !== 'external'}
        aria-label='外部模型'
      >
        <div className={styles.heading}>
          <Switch
            checked={!!external}
            onChange={(enabled) => (enabled ? notice.current?.showModal() : handleEndpoint(null))}
          >
            启用外部模型
          </Switch>
        </div>
        <p>标签检查的外发范围按数据集设置。发送图片前须确认图片均为 SFW，触发词分析只发送经确认的文字。</p>
        {!external && keyEdit?.remove && <p role='status'>保存后将删除 {keyEdit.endpoint} 的 API Key。</p>}
        {external && (
          <>
            <label>
              API 端点类型
              <Select
                value={endpointType}
                onChange={handleEndpoint}
                disabled={disabled || section !== 'external'}
                options={[
                  { value: 'openai', label: 'OpenAI Chat Completions 兼容' },
                  { value: 'openai-official', label: 'OpenAI 官方' },
                  { value: 'deepseek', label: 'DeepSeek' },
                ]}
              />
            </label>
            <ModelConnectionFields
              options={external}
              onChange={handleExternalChange}
              fixedEndpoint={keyRequired}
              modelField={
                <ExternalModelField
                  model={external.model}
                  models={modelList.data?.models}
                  loading={modelList.isPending}
                  error={modelList.error?.message}
                  onChange={(model) => handleExternalChange({ model })}
                  onLoad={() => modelList.mutate()}
                />
              }
            />
            <div className={styles.keyRow}>
              <label>
                <span>
                  API Key（{keyRequired ? '必填' : '可选'}）
                  <span className='text-review-muted' id={apiKeyHintId}>
                    按地址保存在本机浏览器。
                  </span>
                </span>
                <input
                  type='password'
                  autoComplete='off'
                  spellCheck={false}
                  aria-describedby={apiKeyHintId}
                  disabled={!endpoint}
                  value={apiKey}
                  onChange={(event) => {
                    modelList.reset();
                    onKeyEdit({ endpoint, value: event.currentTarget.value });
                  }}
                />
              </label>
              {storedKey && (
                <button type='button' onClick={handleDeleteKey}>
                  删除已保存的 API Key
                </button>
              )}
            </div>
            <AdvancedOptions>
              <GenerationFields
                official={endpointType === 'openai-official'}
                options={external}
                onChange={handleExternalChange}
              />
              <label>
                推理强度
                <Select
                  value={external.reasoning_effort ?? ''}
                  disabled={disabled || section !== 'external'}
                  onChange={(choice) => handleExternalChange({ reasoning_effort: choice || undefined })}
                  options={[
                    { value: '', label: '模型默认' },
                    ...REASONING_EFFORTS.map((effort) => ({ value: effort, label: effort })),
                  ]}
                />
              </label>
              <p>只向模型接口发送已填写的高级选项。</p>
            </AdvancedOptions>
          </>
        )}
      </fieldset>
      <dialog
        ref={notice}
        className={styles.notice}
        aria-labelledby={noticeId}
        onCancel={(event) => event.stopPropagation()}
        onClose={(event) => event.stopPropagation()}
      >
        <h3 id={noticeId}>使用外部模型前请核对图片</h3>
        <p>
          外部服务会收到所选图片和任务所需文字。分级和标签可能有误，发送前请确认所有图片均为
          SFW，并符合服务商的内容政策。
        </p>
        <div className={styles.actions}>
          <button type='button' onClick={() => notice.current?.close()}>
            取消
          </button>
          <button
            type='button'
            className='primary'
            disabled={disabled}
            onClick={() => {
              notice.current?.close();
              handleEndpoint(lastType);
            }}
          >
            了解并启用
          </button>
        </div>
      </dialog>
    </>
  );
}
