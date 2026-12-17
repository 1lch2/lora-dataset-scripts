import { createDictionary } from './dictionary';
import type { TagRequest, TagResponse } from './types';

let current: { date: string; loading: Promise<ReturnType<typeof createDictionary>> } | undefined;

async function load(date: string) {
  const response = await fetch('/api/danbooru/' + encodeURIComponent(date) + '.csv');
  if (!response.ok) throw new Error('无法读取 Danbooru 词表（HTTP ' + response.status + '）');
  return createDictionary(await response.text());
}

async function run({ date, query, id }: TagRequest): Promise<TagResponse> {
  // 仅保留当前版本。切换时旧请求仍然只使用发起时的词表。
  if (current?.date !== date) current = { date, loading: load(date) };
  const entry = current;
  try {
    const dictionary = await entry.loading;
    switch (query.type) {
      case 'info':
        return { id, result: { count: dictionary.count } };
      case 'check':
        return { id, result: query.tags.map(dictionary.check) };
      case 'search':
        return { id, result: dictionary.search(query.query, query.category) };
    }
  } catch (error) {
    if (current === entry) current = undefined;
    return { id, error: error instanceof Error ? error.message : '词表查询失败' };
  }
}

self.onmessage = (event: MessageEvent<TagRequest>) => {
  void run(event.data).then((response) => self.postMessage(response));
};
