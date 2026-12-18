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

/**
 * 重试会替换样本的执行记录，按当前样本统计，避免重复计算旧轮次和同图多条建议。
 */
export function getAuditModelSummary(
  section: AuditSection,
  featureId: string | undefined,
  audit: TagAuditInfo | undefined,
  options: TagAuditOptions,
  job: JobInfo,
) {
  if (section === 'settings') return '';
  if (
    job.status === 'running' &&
    job.action === 'start_audit' &&
    section === runningSection(job) &&
    (section !== 'feature' || featureId === job.auditFeature?.id)
  ) {
    if (!job.auditModels) return '正在读取检查模型…';
    return job.auditModels.length ? `本轮分配 · ${formatModels(job.auditModels)}` : '仅规则检查';
  }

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
  if (section === 'anomaly' && !options.visual) return '仅规则检查';
  const external = audit?.externalFilter && audit.costumeDescriptionModel?.model;
  return `已配置 · 本地模型：${options.model}${external ? ` · 外部模型：${external}` : ''}`;
}
