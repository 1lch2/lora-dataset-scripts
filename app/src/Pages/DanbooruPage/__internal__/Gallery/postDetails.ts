import type { Post } from '../../types';
import type { TagCount } from './types';

const TAG_GROUPS = [
  [4, 'Character', 'tag_string_character'],
  [3, 'Copyright', 'tag_string_copyright'],
  [1, 'Artist', 'tag_string_artist'],
  [0, 'General', 'tag_string_general'],
  [5, 'Meta', 'tag_string_meta'],
] as const;

export function groupPostTags(post: Post, counts?: Map<string, TagCount>) {
  const categories = new Map<string, number>();
  for (const [category, , field] of TAG_GROUPS) {
    for (const name of post[field]?.split(/\s+/) ?? []) categories.set(name, category);
  }
  // 帖子决定显示哪些标签和排列顺序，计数接口可能只返回部分标签。
  const tags = post.tag_string
    .trim()
    .split(/\s+/)
    .map((name) => {
      const record = counts?.get(name);
      return { name, category: categories.get(name) ?? record?.category, count: record?.count };
    });
  return [...TAG_GROUPS, [undefined, 'Other'] as const]
    .map(([category, title]) => ({ category, title, tags: tags.filter((tag) => tag.category === category) }))
    .filter((group) => group.tags.length > 0);
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 ** 2).toFixed(2) + ' MB';
}

export function postStatus(post: Post) {
  if (post.is_flagged) return 'Flagged';
  if (post.is_pending) return 'Pending';
  return 'Active';
}
