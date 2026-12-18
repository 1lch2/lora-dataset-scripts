import type { Tag, TagAuditExternalFilter } from '../../api/types';

/**
 * 预估设置页匹配数量并提示单图限制。实际发送范围由服务端重新计算。
 */
export function matchesExternalFilter(tag: Tag, rules: TagAuditExternalFilter) {
  if (rules.all) return true;
  const levels = new Set(tag.ratingTags);
  if (levels.size !== 1 || !rules.ratings.some((level) => levels.has(level))) return false;
  const tags = new Set(tag.tags.map((item) => item.replaceAll('_', ' ').trim().toLowerCase()));
  if (rules.exclude.some((item) => tags.has(item))) return false;
  return !rules.include.length || rules.include.some((item) => tags.has(item));
}
