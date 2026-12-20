import type { QualityTier } from '../../../api/types';

export const DEFAULT_TIERS: QualityTier[] = [
  { id: 'low', name: 'low', repeat: 1 },
  { id: 'medium', name: 'medium', repeat: 2 },
  { id: 'high', name: 'high', repeat: 3 },
  { id: 'official', name: 'official', repeat: 3 },
];

export function tierFolder(tier: QualityTier) {
  return `${tier.repeat}_${tier.name.trim()}`;
}

export function tierError(tiers: QualityTier[]) {
  const names = new Set<string>();
  for (const tier of tiers) {
    const name = tier.name.trim().toLowerCase();
    if (!name || /[\\/:*?"<>|\x00-\x1f]|\.$/.test(name))
      return '请填写有效的分档名称，不能包含路径符号或以点结尾。';
    if (names.has(name)) return '分档名称不能重复。';
    if (!Number.isSafeInteger(tier.repeat) || tier.repeat < 1) return '重复次数必须是正整数。';
    names.add(name);
  }
  return '';
}

export function splitOutput(path: string) {
  const boundary = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  const parent = path.slice(0, boundary);
  return {
    parent: /^[A-Za-z]:$/.test(parent) || !parent ? path.slice(0, boundary + 1) : parent,
    dataset: path.slice(boundary + 1),
    separator: path[boundary],
  };
}
