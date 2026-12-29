import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { request } from '../../../../api/client';
import { ClearableField } from '../../../../components/ClearableField';
import { TagAutocomplete } from '../../../../components/TagAutocomplete';
import { Select } from '../../../../components/Select';
import formStyles from '../../../../components/FormControls/styles.module.css';
import type { AutocompleteOption } from '../../../../danbooru/types';
import { getDanbooruCredential } from '../../account';
import { TaskForm } from '../TaskForm';
import type { SearchPanelProps } from './types';
import styles from './styles.module.css';

const SUGGESTION_TTL = 10 * 60 * 1000;
const RATINGS = [
  { value: '', label: '全部分级' },
  { value: 'g', label: '一般 · G' },
  { value: 's', label: '敏感 · S' },
  { value: 'q', label: '存疑 · Q' },
  { value: 'e', label: '露骨 · E' },
];
const ORDERS = [
  { value: '', label: '最新发布' },
  { value: 'id_asc', label: '最早发布' },
  { value: 'score', label: '评分最高' },
  { value: 'favcount', label: '收藏最多' },
  { value: 'mpixels', label: '分辨率最高' },
];
const NUMBERS = [
  ['width', '最小宽度'],
  ['height', '最小高度'],
  ['score', '最低评分'],
  ['favcount', '最少收藏'],
] as const;

function suggestSubdirectory(terms: string[]) {
  const included: string[] = [];
  const excluded: string[] = [];
  for (const term of terms) {
    const tag = term.replace(/^[-~]/, '');
    if (/^(rating|order|width|height|score|favcount):/i.test(tag)) continue;
    const name = tag.replace(/[<>:"/\\|?*]/g, '').replace(/\.+$/, '');
    if (!name) continue;
    if (term.startsWith('-')) excluded.push(name);
    else included.push(name);
  }
  if (included.length) return included.join('-');
  if (excluded.length) return 'not-' + excluded.join('-');
  return 'danbooru';
}

export function SearchPanel({
  state,
  activeQuery,
  pending,
  onSearch,
  onTimeout,
  ...taskProps
}: SearchPanelProps) {
  const [tags, setTags] = useState('');
  const [rating, setRating] = useState('');
  const [order, setOrder] = useState('');
  const [numbers, setNumbers] = useState<Record<string, string>>({});
  const client = useQueryClient();
  const inFlight = useRef<Promise<AutocompleteOption[]> | null>(null);
  const accountId = state.account?.id;
  const { token } = taskProps;
  const handleRemoteSearch = useCallback(
    async (query: string, signal: AbortSignal) => {
      // 已发送的请求仍会占用服务端限速槽，只让最新输入在上一条结束后继续请求。
      if (inFlight.current) await inFlight.current.catch(() => undefined);
      if (signal.aborted) return [];
      const job = client.fetchQuery({
        queryKey: ['danbooru-autocomplete', accountId, query],
        queryFn: async () => {
          const { suggestions } = await request<{ suggestions: AutocompleteOption[] }>(
            '/api/danbooru/autocomplete',
            { query, credential: getDanbooruCredential() },
            token,
          );
          return suggestions;
        },
        staleTime: SUGGESTION_TTL,
        gcTime: SUGGESTION_TTL,
        retry: false,
      });
      inFlight.current = job;
      try {
        return await job;
      } catch (error) {
        if (!signal.aborted && error instanceof Error && 'code' in error && error.code === 'timeout')
          onTimeout();
        throw error;
      } finally {
        inFlight.current = null;
      }
    },
    [accountId, client, token, onTimeout],
  );
  const text = tags.trim();
  const query = [
    text,
    rating && 'rating:' + rating,
    order && 'order:' + order,
    ...NUMBERS.map(([name]) => numbers[name] && name + ':>=' + numbers[name]),
  ]
    .filter(Boolean)
    .join(' ');
  let limit = '游客可输入 3 项，普通标签最多 2 个。';
  if (state.account) {
    limit =
      state.account.level >= 30 ? '当前账号不限标签数量。' : '普通标签最多 3 个，分级、评分和尺寸不计入。';
  }
  const terms = text
    .replace(/"(?:\\.|[^"\\])*"/g, (value) => value.replace(/\s+/g, '_'))
    .split(/\s+/)
    .filter((term) => !['(', ')', 'or', 'and'].includes(term.toLowerCase()));
  const tooMany = !state.account && terms.length > 3;
  const changed = !!activeQuery && query !== activeQuery;
  return (
    <aside className={styles.panel}>
      <form
        className={styles.search + ' ' + formStyles.controls}
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending && query && !tooMany) onSearch(query);
        }}
      >
        <div className={styles.heading}>
          <h3 className={formStyles.fieldTitle}>搜索条件</h3>
          <button
            type='button'
            onClick={() => {
              setTags('');
              setRating('');
              setOrder('');
              setNumbers({});
            }}
          >
            重置
          </button>
        </div>
        <ClearableField
          inputId='danbooruTags'
          label='标签与元标签'
          canClear={!!tags}
          onClear={() => setTags('')}
        >
          <TagAutocomplete
            key={accountId ?? 'guest'}
            id='danbooruTags'
            as='input'
            date={state.date}
            danbooruQuery
            onRemoteSearch={handleRemoteSearch}
            autoComplete='off'
            value={tags}
            onValueChange={setTags}
            placeholder='例如 cat sky rating:g'
          />
        </ClearableField>
        <p>
          {limit}
          <br />
          标签用空格分隔，词内用下划线。
          <a href='https://danbooru.donmai.us/wiki_pages/help%3Acheatsheet' target='_blank' rel='noreferrer'>
            搜索语法
          </a>
        </p>
        <div className={styles.filters}>
          <label>
            内容分级
            <Select aria-label='内容分级' value={rating} options={RATINGS} onChange={setRating} />
          </label>
          <label>
            排序
            <Select aria-label='排序' value={order} options={ORDERS} onChange={setOrder} />
          </label>
          {NUMBERS.map(([name, label]) => (
            <label key={name}>
              {label}
              <input
                type='number'
                min={name === 'score' ? undefined : 0}
                step={1}
                placeholder={name === 'width' || name === 'height' ? '不限 · px' : '不限'}
                value={numbers[name] ?? ''}
                onChange={(e) => setNumbers({ ...numbers, [name]: e.target.value })}
              />
            </label>
          ))}
        </div>
        {tooMany && <strong role='alert'>输入超过 3 项，请减少条件或登录后搜索。</strong>}
        <button className='primary' type='submit' disabled={!query || pending || tooMany}>
          搜索图片
        </button>
        {changed && <p role='status'>条件已修改，请重新搜索后提交任务。</p>}
      </form>
      <div className={styles.download}>
        <TaskForm
          {...taskProps}
          suggestedSubdirectory={suggestSubdirectory(terms)}
          pending={pending}
          canSubmit={!!activeQuery && !changed}
        />
      </div>
    </aside>
  );
}
