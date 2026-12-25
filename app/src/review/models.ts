import type { SharedModels, TagAuditInfo } from '../api/types';

const DEFAULT_LOCAL: SharedModels['local'] = {
  endpoint: 'http://localhost:23333/v1',
  model: 'qwen3.5-4b-uncensored-hauhaucs-aggressive',
  concurrency: 1,
  max_tokens: 8192,
  temperature: 0,
  top_k: 20,
  repeat_penalty: 1,
  presence_penalty: 1.5,
  top_p: 0.95,
  min_p: 0,
};

/**
 * 首次保存共享配置前，沿用对应数据集的连接参数，不把检查规则写入通用设置。
 */
export function getDatasetModels(
  audit?: Pick<TagAuditInfo, 'options' | 'costumeDescriptionModel'>,
): SharedModels {
  const {
    visual: _visual,
    sam3Enabled: _sam3Enabled,
    actionAudit: _actionAudit,
    sam3BatchSize: _sam3BatchSize,
    manageLmStudio: _manageLmStudio,
    forbidden: _forbidden,
    externalConcurrency: _externalConcurrency,
    ...local
  } = audit?.options ?? {};
  return { local: { ...DEFAULT_LOCAL, ...local }, external: audit?.costumeDescriptionModel ?? null };
}
