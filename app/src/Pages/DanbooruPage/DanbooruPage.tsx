import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '../../api/client';
import formStyles from '../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../components/NavigationIcon';
import { useReviewContext } from '../../review/context';
import { ACCOUNT_KEY, getDanbooruCredential, readDanbooruLogin, saveDanbooruLogin } from './account';
import { createPostFilter } from './blacklist';
import { AccountDialog } from './__internal__/AccountDialog';
import { Gallery } from './__internal__/Gallery';
import { SearchPanel } from './__internal__/SearchPanel';
import { TaskList } from './__internal__/TaskList';
import type { AccountChange, DanbooruState, Post, SearchPage, TaskOptions, TaskChange } from './types';
import styles from './styles.module.css';

const STATE_KEY = ['danbooru'];
const API = '/api/danbooru/';

export function DanbooruPage() {
  const { stage, session, settings, openSettings, showToast } = useReviewContext();
  const active = stage === 'danbooru';
  const token = session.token;
  const client = useQueryClient();
  const [account, setAccount] = useState(() => readDanbooruLogin()?.account ?? null);
  const [tab, setTab] = useState<'search' | 'tasks'>('search');
  const [dialog, setDialog] = useState<'account' | 'blacklist'>();
  const [timeout, setTimeoutOpen] = useState(false);
  const timeoutRef = useRef<HTMLDialogElement>(null);
  const watchedTask = useRef<string | undefined>(undefined);
  const [mode, setMode] = useState<TaskOptions['mode']>('all');
  const [selection, setSelection] = useState(new Map<number, Post>());
  // 显式全选所有页时只记录例外，无需为勾选遍历下载所有页面。
  const [excluded, setExcluded] = useState<Set<number>>();
  const handleTimeout = useCallback(() => setTimeoutOpen(true), []);
  const state = useQuery({
    queryKey: STATE_KEY,
    queryFn: () => request<DanbooruState>(API + 'state', {}, token),
    enabled: active,
    refetchInterval: (query) =>
      query.state.data?.tasks.some((task) => task.status === 'running' || task.status === 'stopping')
        ? 650
        : 5000,
  });
  const data = state.data && { ...state.data, account };
  const tasks = data?.tasks;
  const running = tasks?.find((task) => task.status === 'running' || task.status === 'stopping');
  useEffect(() => {
    if (running) watchedTask.current = running.id;
    const task = tasks?.find((item) => item.id === watchedTask.current);
    if (task?.errorCode === 'timeout') {
      watchedTask.current = undefined;
      handleTimeout();
    }
  }, [tasks, running, handleTimeout]);
  useEffect(() => {
    if (active && timeout) timeoutRef.current?.showModal();
  }, [active, timeout]);

  const handleError = useCallback(
    (error: Error) => {
      if ('code' in error && error.code === 'timeout') handleTimeout();
      else showToast(error.message, 'error');
    },
    [handleTimeout, showToast],
  );
  const search = useMutation({
    mutationFn: (args: { query: string; page: number }) =>
      request<SearchPage>(API + 'search', { ...args, credential: getDanbooruCredential() }, token),
    onError: handleError,
  });
  const pageCount = useMutation({
    mutationFn: (query: string) =>
      request<{ pages: number | null }>(API + 'count', { query, credential: getDanbooruCredential() }, token),
  });
  const update = useMutation({
    mutationFn: ({ action, ...body }: TaskChange) =>
      request<DanbooruState>(
        API + action,
        action === 'start' ? { ...body, credential: getDanbooruCredential() } : body,
        token,
      ),
    onSuccess: async (result, change) => {
      if (change.action === 'start') watchedTask.current = change.id;
      await client.cancelQueries({ queryKey: STATE_KEY });
      client.setQueryData(STATE_KEY, result);
      if (change.action === 'add') {
        setTab('tasks');
        showToast('任务已提交，请在下载任务中手动执行。', 'success');
      }
    },
    onError: handleError,
  });
  const result = search.data;
  const allowed = useMemo(() => createPostFilter(data?.blacklist ?? ''), [data?.blacklist]);
  const posts = useMemo(() => result?.posts.filter(allowed) ?? [], [result, allowed]);
  const selected = useMemo(
    () => new Map([...selection].filter(([, post]) => allowed(post))),
    [selection, allowed],
  );
  const estimate = pageCount.data?.pages;
  const lastPage = result && !result.hasNext && result.posts.length > 0;

  function resetSelection() {
    setSelection(new Map());
    setExcluded(undefined);
  }

  function handleClearResults() {
    search.reset();
    pageCount.reset();
    resetSelection();
  }

  function handleSearch(query: string) {
    resetSelection();
    pageCount.reset();
    search.mutate(
      { query, page: 1 },
      {
        onSuccess: (page) => {
          if (page.hasNext) pageCount.mutate(query, { onError: handleError });
        },
      },
    );
  }

  function refreshAccount() {
    setAccount(readDanbooruLogin()?.account ?? null);
    handleClearResults();
    client.removeQueries({ queryKey: ['danbooru-autocomplete'] });
    client.removeQueries({ queryKey: ['danbooru-preview'] });
  }

  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key === null || event.key === ACCOUNT_KEY) refreshAccount();
    }
    function handleFocus() {
      if (readDanbooruLogin()?.account.id !== account?.id) refreshAccount();
    }
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleFocus);
    };
  }, [account]);

  async function handleAccount(change: AccountChange) {
    const { action, ...body } = change;
    const result = await request<DanbooruState>(
      API + action,
      action === 'sync' ? { credential: getDanbooruCredential() } : body,
      token,
    );
    if (change.action === 'login') {
      if (!result.account) throw new Error('未能获取 Danbooru 账号信息。');
      saveDanbooruLogin({ login: change.login, apiKey: change.apiKey, account: result.account });
    }
    if (action === 'logout') saveDanbooruLogin(null);
    if (action === 'login' || action === 'logout') refreshAccount();
    await client.cancelQueries({ queryKey: STATE_KEY });
    client.setQueryData(STATE_KEY, result);
    return result;
  }

  function handleSubmit(options: TaskOptions) {
    if (!result) return;
    update.mutate({
      action: 'add',
      ...options,
      query: result.query,
      ids: options.mode === 'selected' ? [...selected.keys()] : [],
      excludedIds: options.mode === 'all' && excluded ? [...excluded] : [],
    });
  }
  function handleSelectPage() {
    if (excluded) {
      const next = new Set(excluded);
      for (const post of posts) next.delete(post.id);
      setExcluded(next);
      return;
    }
    setMode('selected');
    setSelection(new Map([...selected, ...posts.map((post) => [post.id, post] as const)]));
  }
  function handleSelectAll() {
    setMode('all');
    setSelection(new Map());
    setExcluded(new Set());
  }
  function handleToggle(post: Post) {
    if (excluded) {
      const next = new Set(excluded);
      if (next.has(post.id)) next.delete(post.id);
      else next.add(post.id);
      setExcluded(next);
      return;
    }
    setMode('selected');
    const next = new Map(selected);
    if (next.has(post.id)) next.delete(post.id);
    else next.set(post.id, post);
    setSelection(next);
  }
  function handleProxy() {
    setTimeoutOpen(false);
    setDialog(undefined);
    openSettings('proxy');
  }
  if (!data) {
    if (!active) return null;
    return (
      <section className={styles.page} role='status'>
        {state.error ? (
          <div>
            {state.error.message} <button onClick={() => void state.refetch()}>重试</button>
          </div>
        ) : (
          '读取图片爬取设置…'
        )}
      </section>
    );
  }
  const { blacklist } = data;
  const count = blacklist.split(/\r?\n/).filter((line) => line.trim()).length;
  const pending = search.isPending || update.isPending;
  const browsing = tab === 'search';
  const level =
    account &&
    (account.level >= 32
      ? '高级账号'
      : account.level === 31
        ? 'Platinum'
        : account.level === 30
          ? 'Gold'
          : '普通账号');
  return (
    <section
      id='danbooruView'
      role='tabpanel'
      aria-labelledby='danbooruTab'
      hidden={!active}
      className={styles.page}
    >
      <header className={styles.header}>
        <h2>Danbooru</h2>
        <div className={formStyles.segmented} role='group' aria-label='图片爬取功能'>
          <button className='withIcon' aria-pressed={browsing} onClick={() => setTab('search')}>
            <NavigationIcon name='search' />
            图片搜索
          </button>
          <button className='withIcon' aria-pressed={!browsing} onClick={() => setTab('tasks')}>
            <NavigationIcon name='fileDownload' />
            下载任务 · {data.tasks.length}
          </button>
        </div>
        {running && (
          <span>
            {running.stage === 'search' ? '正在匹配图片' : '已处理 ' + running.done + ' / ' + running.total}
          </span>
        )}
        <div className={styles.actions}>
          {session.settingsEnabled && (
            <button className={`withIcon ${formStyles.control}`} onClick={handleProxy}>
              <NavigationIcon name='globe' />
              代理{settings.data?.values.llm_proxy_enabled ? '已开启' : '未开启'}
            </button>
          )}
          <button className={`withIcon ${formStyles.control}`} onClick={() => setDialog('blacklist')}>
            <NavigationIcon name='ban' />
            黑名单 · {count}
          </button>
          <button
            className={`withIcon ${formStyles.control}`}
            disabled={pending}
            onClick={() => setDialog('account')}
          >
            <NavigationIcon name='user' />
            {account ? account.name + ' · ' + level : '登录 Danbooru'}
          </button>
        </div>
      </header>
      {state.error && <p role='alert'>{state.error.message}</p>}
      <div className={styles.search} hidden={!browsing}>
        <SearchPanel
          token={token}
          state={data}
          pending={pending}
          selectedCount={selected.size}
          excludedCount={excluded?.size ?? 0}
          mode={mode}
          onModeChange={(value) => {
            if (value !== 'all') setExcluded(undefined);
            setMode(value);
          }}
          activeQuery={result?.query}
          onSearch={handleSearch}
          onTimeout={handleTimeout}
          onSubmit={handleSubmit}
        />
        <section className={styles.results}>
          <div className={styles.bar}>
            <h3>搜索结果</h3>
            {result && (
              <span>
                本页 {posts.length} 张
                {result.posts.length > posts.length
                  ? ' · 黑名单已隐藏 ' + (result.posts.length - posts.length) + ' 张'
                  : ''}
              </span>
            )}
            <span>仅静态图片</span>
            <div className={styles.actions}>
              <button
                className='withIcon'
                disabled={pending || (!result && !search.isError)}
                onClick={handleClearResults}
              >
                <NavigationIcon name='eraser' />
                清空结果
              </button>
              {(excluded || selected.size > 0) && (
                <button
                  className='withIcon'
                  onClick={() => {
                    resetSelection();
                    setMode('selected');
                  }}
                >
                  <NavigationIcon name='squareX' />
                  清空勾选 · {excluded ? '所有页' : selected.size + ' 张'}
                </button>
              )}
              <button className='withIcon' disabled={!posts.length || pending} onClick={handleSelectPage}>
                <NavigationIcon name='squareCheck' />
                全选本页
              </button>
              <button
                className='withIcon'
                disabled={!result || pending || (!posts.length && !result.hasNext && result.page === 1)}
                aria-pressed={excluded?.size === 0}
                onClick={handleSelectAll}
              >
                <NavigationIcon name='layers' />
                全选所有页
              </button>
              <button
                className='withIcon'
                disabled={!result || result.page === 1 || pending}
                onClick={() => result && search.mutate({ query: result.query, page: result.page - 1 })}
              >
                <NavigationIcon name='chevronLeft' />
                上一页
              </button>
              <span title='总页数按站点结果计算，未扣除本地黑名单和不可用图片'>
                第 {result?.page ?? 1} 页{lastPage && ' / 共 ' + result.page + ' 页'}
                {result?.hasNext && estimate && estimate >= result.page ? ' / 约 ' + estimate + ' 页' : ''}
              </span>
              <button
                className='withIcon'
                disabled={!result?.hasNext || pending}
                onClick={() => result && search.mutate({ query: result.query, page: result.page + 1 })}
              >
                下一页
                <NavigationIcon name='chevronRight' />
              </button>
            </div>
          </div>
          {active && browsing && result && posts.length > 0 && (
            <Gallery
              key={result.searchKey}
              searchKey={result.searchKey}
              token={token}
              posts={posts}
              isSelected={(id) => (excluded ? !excluded.has(id) : selected.has(id))}
              onToggle={handleToggle}
              onTimeout={handleTimeout}
              onError={handleError}
            />
          )}
          {!posts.length && (
            <div className={styles.empty} role='status'>
              <NavigationIcon name='fileDownload' />
              {search.isPending
                ? '正在搜索…'
                : search.error?.message ||
                  (result ? '本页没有符合条件的静态图片。' : '填写标签或筛选条件后搜索图片。')}
            </div>
          )}
        </section>
      </div>
      {!browsing && (
        <TaskList
          tasks={data.tasks}
          pending={update.isPending}
          onAction={(action, id) => update.mutate({ action, id })}
        />
      )}
      {dialog && (
        <AccountDialog
          section={dialog}
          state={data}
          running={!!running}
          onChange={handleAccount}
          onTimeout={handleTimeout}
          onClose={() => setDialog(undefined)}
        />
      )}
      {timeout && active && (
        <dialog
          className={styles.timeout}
          ref={timeoutRef}
          aria-labelledby='danbooru-timeout'
          onCancel={() => setTimeoutOpen(false)}
        >
          <h2 id='danbooru-timeout'>Danbooru 访问超时</h2>
          <p>
            请打开「通用设置 → 网络代理」，启用本机 HTTP
            代理并确认端口可用，保存后重试。账号、搜索、预览和下载共用此设置。
          </p>
          <div className={styles.actions}>
            <button onClick={() => setTimeoutOpen(false)}>关闭</button>
            {session.settingsEnabled && (
              <button className='primary' onClick={handleProxy}>
                打开代理设置
              </button>
            )}
          </div>
        </dialog>
      )}
    </section>
  );
}
