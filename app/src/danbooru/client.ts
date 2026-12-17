import type { TagQuery, TagResponse, TagSuggestion, TagCheck } from './types';

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, (response: TagResponse) => void>();

function stopWorker() {
  worker?.terminate();
  worker = undefined;
  for (const [id, finish] of pending) finish({ id, error: 'Danbooru 词表查询已中断' });
  pending.clear();
}

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./dictionary.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<TagResponse>) => {
    pending.get(data.id)?.(data);
    pending.delete(data.id);
  };
  worker.onerror = stopWorker;
  worker.onmessageerror = stopWorker;
  return worker;
}

function request(date: string, query: { type: 'info' }): Promise<{ count: number }>;
function request(
  date: string,
  query: { type: 'search'; query: string; category?: number },
): Promise<TagSuggestion[]>;
function request(date: string, query: { type: 'check'; tags: string[] }): Promise<TagCheck[]>;
function request(date: string, query: TagQuery) {
  return new Promise<{ count: number } | TagSuggestion[] | TagCheck[]>((resolve, reject) => {
    const id = ++nextId;
    getWorker().postMessage({ id, date, query });
    pending.set(id, (response) => {
      if ('error' in response) reject(new Error(response.error));
      else resolve(response.result);
    });
  });
}

export const getDanbooruInfo = (date: string) => request(date, { type: 'info' });
export const searchDanbooruTags = (date: string, query: string, category?: number) =>
  request(date, { type: 'search', query, category });
export const checkDanbooruTags = (date: string, tags: string[]) => request(date, { type: 'check', tags });

if (import.meta.hot) import.meta.hot.dispose(stopWorker);
