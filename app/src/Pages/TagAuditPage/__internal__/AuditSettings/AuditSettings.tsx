import { useId, useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { DisclosureSummary } from '../../../../components/DisclosureSummary';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { RangeInput } from '../../../../components/RangeInput';
import { Select } from '../../../../components/Select';
import { Switch } from '../../../../components/Switch';
import type {
  TagAuditCostumeDescriptionModelOptions,
  TagAuditCostumeEndpointType,
  TagAuditModelOptions,
} from '../../../../api/types';
import { costumeDescriptionEndpoint, getCostumeDescriptionApiKey } from '../../costumeDescriptionKey';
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
const DEEPSEEK_DESCRIPTION_MODEL = { endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' };
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 16;

interface ModelFieldsProps {
  options: TagAuditModelOptions;
  onChange: (values: Partial<TagAuditModelOptions>) => void;
}

interface GenerationFieldsProps extends ModelFieldsProps {
  useProjectDefaults?: boolean;
}

interface ModelConnectionFieldsProps extends ModelFieldsProps {
  fixedEndpoint?: boolean;
}

function ModelConnectionFields({ options, onChange, fixedEndpoint }: ModelConnectionFieldsProps) {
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
      <label>
        模型 ID
        <input value={options.model} onChange={(event) => onChange({ model: event.target.value })} />
      </label>
    </>
  );
}

function GenerationFields({ options, onChange, useProjectDefaults }: GenerationFieldsProps) {
  return (
    <div className='grid grid-cols-2 gap-3'>
      {GENERATION_FIELDS.map(({ key, label, step, ...limits }) => (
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
  const [endpointType, setEndpointType] = useState(savedEndpointType);
  const [descriptionDrafts, setDescriptionDrafts] = useState<
    Partial<Record<TagAuditCostumeEndpointType, TagAuditCostumeDescriptionModelOptions>>
  >(() => (costumeDescriptionModel ? { [savedEndpointType]: costumeDescriptionModel } : {}));
  const [apiKeyEdit, setApiKeyEdit] = useState<{ endpoint: string; value: string }>();
  const { visual, concurrency, endpoint, model } = options;
  const deepSeekEndpoint = endpointType === 'deepseek';
  const descriptionOptions: TagAuditCostumeDescriptionModelOptions =
    descriptionDrafts[endpointType] ?? (deepSeekEndpoint ? DEEPSEEK_DESCRIPTION_MODEL : { endpoint, model });
  const descriptionEndpoint = costumeDescriptionEndpoint(descriptionOptions.endpoint);
  const storedApiKey = useMemo(
    () => (useCustomModel ? getCostumeDescriptionApiKey(descriptionEndpoint) : ''),
    [descriptionEndpoint, useCustomModel],
  );
  const editedApiKey = apiKeyEdit?.endpoint === descriptionEndpoint ? apiKeyEdit.value : undefined;

  function handleDescriptionChange(values: Partial<TagAuditCostumeDescriptionModelOptions>) {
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
      <h2>检查设置</h2>
      <p>通用设置随检查保存到当前数据集。</p>
      <fieldset
        className={`${formStyles.fieldCard} ${styles.card}`}
        aria-labelledby={`${sectionId}-visual`}
        disabled={disabled}
      >
        <h3 id={`${sectionId}-visual`}>本地视觉模型</h3>
        <ModelConnectionFields options={options} onChange={handleModelChange} />
        <div className={styles.concurrencyField}>
          <label htmlFor={concurrencyId}>并发请求数</label>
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
        aria-labelledby={`${sectionId}-description`}
        disabled={disabled}
      >
        <div className={styles.cardHeading}>
          <h3 id={`${sectionId}-description`}>服装描述与专项外部模型</h3>
          <Switch checked={useCustomModel} onChange={handleCustomModelChange}>
            启用外部模型选项
          </Switch>
        </div>
        {useCustomModel ? (
          <>
            <label>
              API 端点类型
              <Select
                value={endpointType}
                onChange={setEndpointType}
                disabled={disabled}
                options={[
                  { value: 'openai', label: 'OpenAI Chat Completions 兼容' },
                  { value: 'deepseek', label: 'DeepSeek' },
                ]}
              />
            </label>
            <ModelConnectionFields
              options={descriptionOptions}
              onChange={handleDescriptionChange}
              fixedEndpoint={deepSeekEndpoint}
            />
            <label>
              API Key（可选）
              <input
                type='password'
                autoComplete='off'
                spellCheck={false}
                aria-describedby={apiKeyHintId}
                value={editedApiKey ?? storedApiKey}
                onChange={(event) =>
                  setApiKeyEdit({ endpoint: descriptionEndpoint, value: event.currentTarget.value })
                }
              />
            </label>
            <p id={apiKeyHintId}>密钥按接口地址保存在当前浏览器。清空后保存可删除。</p>
            <AdvancedOptions>
              <GenerationFields options={descriptionOptions} onChange={handleDescriptionChange} />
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
        <p>描述和专项默认使用本地模型。保存后可主动选择外部模型，并逐次确认发送的图片。</p>
        <button
          type='button'
          className='self-start'
          onClick={() =>
            onSaveCostumeDescriptionModel(
              useCustomModel ? { ...descriptionOptions, endpointType } : null,
              editedApiKey,
            )
          }
        >
          保存外部模型设置
        </button>
      </fieldset>
      <fieldset
        className={`${formStyles.fieldCard} ${styles.card}`}
        aria-labelledby={`${sectionId}-forge`}
        disabled={disabled}
      >
        <h3 id={`${sectionId}-forge`}>Forge 模型</h3>
        <p id={unloadHintId}>建议在 WebUI Forge 空闲时卸载生图模型，为 LLM 检查腾出显存和内存空间。</p>
        <button type='button' className='self-start' aria-describedby={unloadHintId} onClick={onUnloadForge}>
          {unloadingForge ? '正在卸载 Forge 生图模型…' : '卸载 Forge 生图模型'}
        </button>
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
          <textarea
            rows={3}
            value={forbidden}
            placeholder='例如 virtual youtuber，逗号或换行分隔'
            onChange={(event) => onForbiddenChange(event.target.value)}
          />
        </label>
      </fieldset>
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
            生成描述可发送一张参考图。专项检查可发送参考图及选中的目标图。每次发送前请确认所有图片均为 SFW，
            并符合服务商的内容政策，以免账号受限或封禁。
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
