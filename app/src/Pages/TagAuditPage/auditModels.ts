import type { AuditModelUsage, JobInfo, TagAuditInfo, TagAuditOptions } from '../../api/types';
import type { AuditSection } from './types';

function formatModels(models: AuditModelUsage[]) {
  return models
    .map(({ provider, model, count }) => {
      const label = provider === 'external' ? '外部模型' : '本地模型';
      return `${label}：${model}${models.length > 1 ? `（${count} 张）` : ''}`;
    })
    .join(' · ');
}

function runningSection(job: JobInfo): AuditSection {
  if (job.auditSpecialty) return 'specialty';
  if (job.auditCostume) return 'costume';
  return job.auditFeature ? 'feature' : 'anomaly';
}

function configuredModels(section: AuditSection, audit: TagAuditInfo | undefined, options: TagAuditOptions) {
  if (section === 'anomaly' && !options.visual) return '仅规则检查';
  const local = `本地模型：${options.model}`;
  const external = audit?.costumeDescriptionModel?.model;
  if (!external || options.incrementalReferences?.length) return local;
  const filter = audit?.externalFilter;
  if (filter?.all) return `外部模型：${external}（全部启用）`;
  return `外部模型：${external}（${filter ? '按图片筛选' : '仅手动'}） · ${local}`;
}

export function getAuditModelSummary(
  section: AuditSection,
  featureId: string | undefined,
  audit: TagAuditInfo | undefined,
  options: TagAuditOptions,
  job: JobInfo,
) {
  if (section === 'settings') return '';
  if (job.status === 'running' && job.action === 'start_audit' && section === runningSection(job)) {
    if (!job.auditModels) return '正在读取检查模型…';
    return job.auditModels.length ? `本轮分配 · ${formatModels(job.auditModels)}` : '仅规则检查';
  }

  const configured = configuredModels(section, audit, options);
  const previous = previousModels(section, featureId, audit);
  if (!previous) return `已配置 · ${configured}`;
  if (previous === configured) return `已有结果 · ${previous}`;
  return `已配置 · ${configured} ｜ 已有结果 · ${previous}`;
}

/**
 * 重试会替换样本的执行记录，按当前样本统计，避免重复计算旧轮次和同图多条建议。
 */
function previousModels(
  section: Exclude<AuditSection, 'settings'>,
  featureId: string | undefined,
  audit: TagAuditInfo | undefined,
) {
  const models = new Map<string, AuditModelUsage>();
  function add(provider: AuditModelUsage['provider'], model: string) {
    const key = `${provider}:${model}`;
    const usage = models.get(key);
    if (usage) usage.count++;
    else models.set(key, { provider, model, count: 1 });
  }

  let rulesOnly = false;
  let missingExecution = false;
  if (section === 'specialty') {
    for (const sample of audit?.specialtyRuns?.outerwear?.samples ?? []) {
      if (sample.local) add('local', sample.local.model);
      if (sample.external) add('external', sample.external.model);
    }
  } else {
    const samples = {
      anomaly: audit?.samples,
      feature: featureId ? audit?.featureRuns?.[featureId]?.samples : undefined,
      costume: audit?.costumeRun?.samples,
    }[section];
    const reference = section === 'costume' ? audit?.costumeRun?.reference : undefined;
    for (const sample of samples ?? []) {
      if (reference && sample.source === reference.source && sample.candidate === reference.candidate)
        continue;
      const execution = sample.executionId && audit?.executions?.[sample.executionId];
      if (!execution) {
        missingExecution = true;
        continue;
      }
      if ('visual' in execution.options && !execution.options.visual) {
        rulesOnly = true;
        continue;
      }
      add(execution.provider ?? 'local', execution.options.model);
    }
  }
  if (models.size)
    return formatModels(
      [...models.values()].sort(
        (a, b) => Number(a.provider === 'external') - Number(b.provider === 'external'),
      ),
    );
  if (rulesOnly) return '仅规则检查';
  if (missingExecution) return '未记录检查模型';
  return '';
}
