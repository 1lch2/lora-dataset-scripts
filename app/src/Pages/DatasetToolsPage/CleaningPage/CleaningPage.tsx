import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getAllDatasetList, request, selectDatasetDirectory } from '../../../api/client';
import { ModelDownloadDialog } from '../../../App/__internal__/ModelDownloadDialog';
import formStyles from '../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../components/NavigationIcon';
import { Select } from '../../../components/Select';
import { Review } from './__internal__/Review';
import type { CleaningModel, CleaningPageProps, CleaningResult, CleaningSave, CleaningStatus } from './types';
import styles from './styles.module.css';

const STATUS_KEY = ['cleaning-status'];

export function CleaningPage({ token, active, currentRunDir, onCleaned }: CleaningPageProps) {
  const client = useQueryClient();
  const [datasetMode, setDatasetMode] = useState<boolean>();
  const [runDir, setRunDir] = useState<string>();
  const [directory, setDirectory] = useState<string>();
  const [includeChildren, setIncludeChildren] = useState<boolean>();
  const [missing, setMissing] = useState<CleaningModel>();
  const refreshed = useRef<string>('');
  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => request<CleaningStatus>('/api/cleaning/status'),
    enabled: (query) => active || (query.state.data?.status === 'saving' && query.state.data.inPlace),
    refetchInterval: 1000,
    refetchIntervalInBackground: true,
  });
  const job = status.data;
  const id = job?.id;
  const fromDataset = datasetMode ?? !!job?.runDir;
  const datasets = useQuery({
    queryKey: ['datasets'],
    queryFn: getAllDatasetList,
    enabled: active && fromDataset,
  });
  const localDirectory = directory ?? (job?.runDir ? '' : (job?.directory ?? ''));
  const options = (datasets.data?.datasets ?? []).map((item) => ({
    value: item.runDir,
    label: [item.name, item.cropMode === 'prepared' ? '图片 + TXT' : '原始素材', item.inputDir].join(' · '),
    path: item.inputDir,
    recursive: item.recursive,
  }));
  const selectedRun = runDir ?? (job?.runDir || currentRunDir || datasets.data?.currentRunDir || '');
  const selected = options.find((item) => item.value === selectedRun);
  const source = fromDataset ? (selected?.path ?? '') : localDirectory;
  const sourceRunDir = fromDataset ? selectedRun : '';
  const scannedRecursive = job?.id && (job.runDir ?? '') === sourceRunDir ? job.recursive : undefined;
  const recursive = includeChildren ?? scannedRecursive ?? (fromDataset ? selected?.recursive : true) ?? true;
  const result = useQuery({
    queryKey: ['cleaning-result', id],
    queryFn: () => request<CleaningResult>(`/api/cleaning/result?id=${id}`),
    enabled: active && job?.status === 'ready',
    staleTime: Infinity,
  });
  const scopeChanged =
    job?.status === 'ready' &&
    ((job.runDir ?? '') !== sourceRunDir ||
      job.directory !== source.trim() ||
      job.recursive !== recursive ||
      (!!result.data &&
        ((result.data.runDir ?? '') !== sourceRunDir || result.data.directory !== job.directory)));

  useEffect(() => {
    // 删除可能在切换页面后才完成，部分失败也要让已删除的图片退出审核工作区。
    if (!job?.inPlace || !job.deleted || job.status === 'saving' || refreshed.current === job.id) return;
    refreshed.current = job.id;
    client.removeQueries({ queryKey: ['cleaning-result', job.id] });
    void client.invalidateQueries({ queryKey: ['datasets'] });
    onCleaned(job);
  }, [client, job, onCleaned]);
  const picker = useMutation({
    mutationFn: () => selectDatasetDirectory(token),
    onSuccess: ({ directory }) => {
      if (directory) setDirectory(directory);
    },
  });

  function handleStatus(next: CleaningStatus) {
    client.setQueryData(STATUS_KEY, next);
  }

  const scan = useMutation({
    mutationFn: () =>
      request<CleaningStatus>(
        '/api/cleaning/start',
        { directory: source.trim(), recursive, runDir: sourceRunDir || undefined },
        token,
      ),
    onSuccess: (next) => {
      if (next.runDir) setRunDir(next.runDir);
      else setDirectory(next.directory);
      handleStatus(next);
    },
  });
  const model = useMutation({
    mutationFn: (download: boolean) =>
      request<CleaningModel>(download ? '/api/cleaning/download' : '/api/cleaning/model', {}, token),
    onSuccess: (info) => {
      if (!info.ready) {
        setMissing(info);
        return;
      }
      setMissing(undefined);
      scan.mutate();
    },
  });
  const cancel = useMutation({
    mutationFn: () => request<CleaningStatus>('/api/cleaning/cancel', { id }, token),
    onSuccess: handleStatus,
  });
  const save = useMutation({
    mutationFn: (selection: CleaningSave) => request<CleaningStatus>('/api/cleaning/save', selection, token),
    onSuccess: handleStatus,
  });
  const running = job?.status === 'scanning' || job?.status === 'saving';
  const busy = running || picker.isPending || model.isPending || scan.isPending || save.isPending;
  const error =
    status.error ??
    picker.error ??
    model.error ??
    scan.error ??
    cancel.error ??
    save.error ??
    result.error ??
    (fromDataset ? datasets.error : null);

  return (
    <section
      id='cleaningView'
      role='tabpanel'
      aria-labelledby='cleaningTab'
      hidden={!active}
      className={styles.page}
    >
      <header className={styles.heading}>
        <h2>数据集清洗</h2>
        <p>
          {fromDataset
            ? '扫描来源目录和增量工作副本。原地去重会同步审核记录，另存保留原数据集。'
            : '在本机查找副本和差分。确认保留项后可另存到新目录，或在原目录去重。'}
        </p>
      </header>
      <form
        className={`${styles.source} ${formStyles.controls}`}
        onSubmit={(event) => {
          event.preventDefault();
          if (!source.trim() || busy || !job) return;
          scan.reset();
          save.reset();
          cancel.reset();
          picker.reset();
          model.mutate(false);
        }}
      >
        <div role='group' aria-label='图片来源' className={formStyles.segmented}>
          <button
            type='button'
            className='withIcon'
            aria-pressed={!fromDataset}
            disabled={busy}
            onClick={() => {
              if (fromDataset) {
                setRunDir(selectedRun);
                setIncludeChildren(undefined);
              }
              setDatasetMode(false);
            }}
          >
            <NavigationIcon name='folderOpen' />
            本地目录
          </button>
          <button
            type='button'
            className='withIcon'
            aria-pressed={fromDataset}
            disabled={busy}
            onClick={() => {
              setDirectory(localDirectory);
              if (!fromDataset) setIncludeChildren(undefined);
              setDatasetMode(true);
            }}
          >
            <NavigationIcon name='layers' />
            已导入数据集
          </button>
        </div>
        {fromDataset ? (
          <Select
            aria-label='已导入数据集'
            value={selected?.value ?? ''}
            options={[
              {
                value: '',
                label: datasets.isPending
                  ? '正在读取数据集…'
                  : options.length
                    ? '选择已导入的数据集'
                    : '暂无已导入的数据集',
              },
              ...options,
            ]}
            disabled={busy || !options.length}
            onChange={(value) => {
              setRunDir(value);
              setIncludeChildren(undefined);
            }}
          />
        ) : (
          <>
            <input
              aria-label='输入目录'
              value={localDirectory}
              disabled={busy}
              placeholder='输入本地图片目录'
              onChange={(event) => setDirectory(event.target.value)}
            />
            <button type='button' className='withIcon' disabled={busy} onClick={() => picker.mutate()}>
              <NavigationIcon name='folderOpen' />
              浏览
            </button>
          </>
        )}
        <label className='checkLabel'>
          <input
            type='checkbox'
            checked={recursive}
            disabled={busy}
            onChange={(event) => setIncludeChildren(event.target.checked)}
          />
          包含子目录
        </label>
        <button
          className={job?.status === 'ready' ? 'withIcon' : 'withIcon primary'}
          type='submit'
          disabled={busy || !source.trim() || !job}
        >
          <NavigationIcon name={job?.status === 'ready' ? 'refresh' : 'search'} />
          {job?.status === 'ready' ? '重新扫描' : '开始扫描'}
        </button>
      </form>
      {!missing && (error || job?.error) && (
        <p className={styles.error} role='alert'>
          {error?.message || job?.error}
        </p>
      )}
      {job?.status === 'idle' && (
        <section className={styles.guide} aria-label='保留规则'>
          <h3>扫描后的保留规则</h3>
          <dl>
            <dt>完全重复</dt>
            <dd>扫描后默认全留。按推荐去重时，文件或像素相同且标签无冲突的每组留一张。</dd>
            <dt>同图副本</dt>
            <dd>可一键按画质推荐去重，也可逐张勾选。</dd>
            <dt>疑似差分</dt>
            <dd>可全部保留，或每个版本只留推荐的一张。可放大对比后单独调整。</dd>
            <dt>待复核</dt>
            <dd>低清图片、标签冲突等需逐组确认，批量操作会跳过这些组。</dd>
          </dl>
        </section>
      )}
      {running && (
        <div className={styles.progress} role='status'>
          <strong>{job.phase}</strong>
          <progress value={job.total ? job.done : undefined} max={job.total || 1} />
          <span>
            {job.done} / {job.total}
          </span>
          <button
            className={`withIcon ${formStyles.control}`}
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            <NavigationIcon name='ban' />
            {job.inPlace ? '停止原地去重' : '取消任务'}
          </button>
        </div>
      )}
      {job?.status === 'complete' && (
        <p role='status' className={styles.message}>
          {job.inPlace
            ? `原地去重完成，已删除 ${job.deleted} 张图片和 ${job.deletedCaptions} 个同名 TXT · ${job.directory}`
            : `已另存 ${job.done} 张 · ${job.output}`}
        </p>
      )}
      {job?.status === 'cancelled' && !job.error && <p role='status'>{job.phase}</p>}
      {job?.status === 'ready' && result.isPending && <p role='status'>正在读取分组…</p>}
      {scopeChanged && (
        <p role='status'>扫描范围已变更。请重新扫描，或恢复扫描时的图片来源和子目录选项后再操作。</p>
      )}
      {result.data && (job?.status === 'ready' || (job?.status === 'saving' && !job.inPlace)) && (
        <Review
          key={result.data.id}
          result={result.data}
          disabled={busy || !!status.error || scopeChanged}
          onSave={save.mutate}
        />
      )}
      {missing && (
        <ModelDownloadDialog
          info={{
            models: [
              {
                name: 'SSCD 同图检测',
                source: missing.source,
                url: 'https://huggingface.co/' + missing.source,
                bytes: missing.bytes,
              },
            ],
            proxyEnabled: missing.proxyEnabled,
          }}
          downloading={model.isPending}
          error={model.error?.message}
          onDownload={() => model.mutate(true)}
          onCancel={() => {
            setMissing(undefined);
            model.reset();
          }}
        />
      )}
    </section>
  );
}
