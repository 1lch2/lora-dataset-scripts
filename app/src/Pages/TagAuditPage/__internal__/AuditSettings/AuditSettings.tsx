import { useId, useState } from 'react';
import type { TagAuditModelOptions } from '../../../../api/types';
import type { AuditSettingsProps } from './types';
import styles from './styles.module.css';

const GENERATION_FIELDS = [
  { key: 'max_tokens', label: '最大输出 token 数', min: 1, step: 1, placeholder: '8192' },
  { key: 'temperature', label: '温度（Temperature）', min: 0, step: 'any' },
  { key: 'top_k', label: 'Top K', min: 0, step: 1 },
  { key: 'repeat_penalty', label: '重复惩罚（Repeat Penalty）', step: 'any' },
  { key: 'presence_penalty', label: '存在惩罚（Presence Penalty）', step: 'any' },
  { key: 'top_p', label: 'Top P', min: 0, max: 1, step: 'any' },
  { key: 'min_p', label: '最小 P（Min P）', min: 0, max: 1, step: 'any' },
] as const;

interface ModelFieldsProps {
  options: TagAuditModelOptions;
  onChange: (values: Partial<TagAuditModelOptions>) => void;
}

function ModelConnectionFields({ options, onChange }: ModelFieldsProps) {
  return (
    <>
      <label>
        API 地址（包含 /v1）
        <input value={options.endpoint} onChange={(event) => onChange({ endpoint: event.target.value })} />
      </label>
      <label>
        模型 ID
        <input value={options.model} onChange={(event) => onChange({ model: event.target.value })} />
      </label>
    </>
  );
}

function GenerationFields({ options, onChange }: ModelFieldsProps) {
  return (
    <>
      <div className='grid grid-cols-2 gap-3'>
        {GENERATION_FIELDS.map(({ key, label, step, ...limits }) => (
          <label key={key}>
            {label}
            <input
              type='number'
              step={step}
              placeholder='模型默认'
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
      <p>输出上限包含思考和最终答复，留空使用 8192。采样参数留空时使用模型服务的默认值。</p>
    </>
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
  const concurrencyId = useId();
  const unloadHintId = useId();
  const [useCustomModel, setUseCustomModel] = useState(!!costumeDescriptionModel);
  const [descriptionDraft, setDescriptionDraft] = useState(costumeDescriptionModel);
  const { visual, concurrency, forbidden: _forbidden, ...sharedModel } = options;
  const descriptionOptions = descriptionDraft ?? sharedModel;

  function handleDescriptionChange(values: Partial<TagAuditModelOptions>) {
    setDescriptionDraft({ ...descriptionOptions, ...values });
  }

  function handleCustomModelChange(checked: boolean) {
    setUseCustomModel(checked);
    if (checked && !descriptionDraft) setDescriptionDraft(sharedModel);
  }

  function handleModelChange(values: Partial<TagAuditModelOptions>) {
    onOptionsChange({ ...options, ...values });
  }

  return (
    <div className={styles.settings}>
      <h2>检查设置</h2>
      <p>通用设置随检查保存到当前数据集。</p>
      <fieldset disabled={disabled}>
        <legend>视觉模型</legend>
        <ModelConnectionFields options={options} onChange={handleModelChange} />
        <div>
          <div className={styles.concurrencyHeader}>
            <label htmlFor={concurrencyId}>并发请求数</label>
            <output htmlFor={concurrencyId}>{concurrency}</output>
          </div>
          <input
            id={concurrencyId}
            className={styles.concurrency}
            type='range'
            min={1}
            max={16}
            step={1}
            value={concurrency}
            onChange={(event) =>
              onOptionsChange({ ...options, concurrency: event.currentTarget.valueAsNumber })
            }
          />
        </div>
        <GenerationFields options={options} onChange={handleModelChange} />
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>标准服装描述模型</legend>
        <label className={styles.check}>
          <input
            type='checkbox'
            checked={useCustomModel}
            onChange={(event) => handleCustomModelChange(event.target.checked)}
          />
          为标准服装描述使用独立模型
        </label>
        {useCustomModel ? (
          <>
            <ModelConnectionFields options={descriptionOptions} onChange={handleDescriptionChange} />
            <GenerationFields options={descriptionOptions} onChange={handleDescriptionChange} />
          </>
        ) : null}
        <p>保存后生效。关闭时使用通用视觉模型配置。</p>
        <button
          type='button'
          className='self-start'
          onClick={() => onSaveCostumeDescriptionModel(useCustomModel ? descriptionOptions : null)}
        >
          保存描述模型设置
        </button>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>Forge 模型</legend>
        <p id={unloadHintId}>建议在 WebUI Forge 空闲时卸载生图模型，为 LLM 检查腾出显存和内存空间。</p>
        <button type='button' className='self-start' aria-describedby={unloadHintId} onClick={onUnloadForge}>
          {unloadingForge ? '正在卸载 Forge 生图模型…' : '卸载 Forge 生图模型'}
        </button>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>检查规则</legend>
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
    </div>
  );
}
