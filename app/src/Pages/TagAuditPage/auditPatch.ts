import type { AuditPatch, RunInfo } from '../../api/types';

/**
 * 使用审核提交后返回的工作标签和关联建议状态。缓存缺少对应样本时交由整轮刷新处理。
 */
export function mergeAuditPatch(run: RunInfo, patch: AuditPatch): RunInfo | undefined {
  const audit = run.tag_audit;
  if (!audit || run.updated_at !== patch.baseUpdatedAt) return;

  const sources = patch.tags.length ? { ...run.sources } : run.sources;
  for (const { source, candidate, tags, ratingTags, operations } of patch.tags) {
    const original = run.sources[source];
    if (!original) return;
    if (sources[source] === original) {
      sources[source] = { ...original, candidates: [...original.candidates] };
    }
    const candidates = sources[source].candidates;
    const index = candidates.findIndex((item) => item.id === candidate);
    const item = candidates[index];
    if (!item?.tag) return;
    candidates[index] = { ...item, tag: { ...item.tag, tags, ratingTags, operations } };
  }

  const findings = audit.findings.map((finding) => {
    const status = patch.statuses[finding.id];
    return status && status !== finding.status ? { ...finding, status } : finding;
  });
  let batches = audit.batches;
  const { batch } = patch;
  if (batch) {
    const index = batches.findIndex((item) => item.id === batch.id);
    batches = [...batches];
    if (index < 0) batches.push(batch);
    else batches[index] = batch;
  }
  return {
    ...run,
    updated_at: patch.updated_at,
    sources,
    tag_audit: { ...audit, findings, batches },
  };
}
