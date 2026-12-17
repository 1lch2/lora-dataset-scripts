import { useQuery } from '@tanstack/react-query';
import { checkDanbooruTags } from '../../danbooru/client';
import { useReviewContext } from '../../review/context';

async function getCategories(date: string, tags: string[]) {
  const categories = new Map<string, number | undefined>();
  for (const { input, matches } of await checkDanbooruTags(date, tags)) {
    // 同一别名指向不同类别时不猜测，保留中性背景。
    const category = matches[0]?.category;
    categories.set(input, matches.every((item) => item.category === category) ? category : undefined);
  }
  return categories;
}

export function useTagCategories(extra: string[] = []) {
  const { state, stage, tags } = useReviewContext();
  const date = state?.config.danbooru_date;
  const enabled = stage === 'tag' && !!date;
  const { data: saved } = useQuery({
    queryKey: ['tagCategories', date, state?.config.run_dir, state?.updated_at],
    enabled: enabled && tags.allImages.length > 0,
    queryFn: () => {
      const names = new Set<string>();
      for (const [, candidate] of tags.allImages) {
        for (const tag of candidate.tag.tags) names.add(tag);
      }
      return getCategories(date!, [...names]);
    },
    staleTime: Infinity,
    gcTime: 0,
  });
  // 筛选条件和修改预览可能包含尚未写入数据集的标签。
  const missing = [...new Set(extra)].filter((tag) => !saved?.has(tag));
  const { data: additional } = useQuery({
    queryKey: ['tagCategories', date, 'draft', missing],
    enabled: enabled && !!saved && missing.length > 0,
    queryFn: () => getCategories(date!, missing),
    staleTime: Infinity,
    gcTime: 0,
  });
  return (tag: string) => saved?.get(tag) ?? additional?.get(tag);
}
