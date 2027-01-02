import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import formStyles from '../../components/FormControls/styles.module.css';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { NavigationIcon } from '../../components/NavigationIcon';
import {
  addIncrementalDataset,
  deleteDataset,
  discardIncrementalRedo,
  getAllDatasetList,
  importDataset,
  openDataset,
  openIncrementalDataset,
  selectDatasetDirectory,
} from '../../api/client';
import type { DatasetImportRequest, DatasetInfo } from '../../api/types';
import { TagAutocomplete } from '../../components/TagAutocomplete';
import { useReviewContext } from '../../review/context';
import { imageUrl } from '../../review/utils';
import { CopyrightDialog } from './__internal__/CopyrightDialog';
import { DatasetThumbnail } from './__internal__/DatasetThumbnail';
import { IncrementalDialog } from './__internal__/IncrementalDialog';
import styles from './styles.module.css';
import type { DatasetSelection, IncrementalSelection } from './types';

/**
 * 批次处理期间不可再新增，已合并的数据可单独重做。
 */
function incrementalAction(batch: DatasetInfo['incremental']) {
  if (!batch) return '新增数据';
  return batch.redo ? '继续重做增量' : '继续处理增量';
}

export function HomePage() {
  const v = useReviewContext();
  const [importing, setImporting] = useState(false);
  const [managing, setManaging] = useState(false);
  const [editing, setEditing] = useState<DatasetInfo>();
  const [deleting, setDeleting] = useState<DatasetInfo>();
  const [discarding, setDiscarding] = useState<DatasetInfo>();
  const [adding, setAdding] = useState<DatasetInfo>();
  const [cropMode, setCropMode] = useState<DatasetImportRequest['cropMode']>();
  const [recursive, setRecursive] = useState(true);
  const [directory, setDirectory] = useState('');
  const [identity, setIdentity] = useState('');
  const [copyright, setCopyright] = useState('');
  const [copyrightEdited, setCopyrightEdited] = useState(false);
  const [search, setSearch] = useState('');
  const importButtonRef = useRef<HTMLButtonElement>(null);
  const workspaceTitleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (importing) workspaceTitleRef.current?.focus();
  }, [importing]);
  const list = useQuery({
    queryKey: ['datasets'],
    queryFn: getAllDatasetList,
    enabled: v.stage === 'home',
  });
  const mutation = useMutation({
    mutationFn: (data: DatasetSelection) => {
      const { token } = v.session;
      if (typeof data === 'string') return openDataset(data, token);
      if ('cropMode' in data) return importDataset(data, token);
      if ('id' in data) return openIncrementalDataset(data.runDir, data.id, token);
      return addIncrementalDataset(data, token);
    },
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: async (result, data) => {
      setAdding(undefined);
      await v.handleDatasetChange();
      await list.refetch();
      if (typeof data !== 'string' && 'runDir' in data) {
        const batch = result.incremental;
        if ('directory' in data && batch) {
          const skipped = batch.skipped ? `，跳过 ${batch.skipped} 张重复图片` : '';
          v.showToast(`已新增 ${batch.count} 张图片${skipped}。`, 'success');
        }
        return;
      }
      setIdentity('');
      setCopyright('');
      setCopyrightEdited(false);
      setImporting(false);
      v.showToast('已选择数据集，正在同步文件。', 'info');
    },
    onError: (error: Error) => {
      if (!adding) v.showToast(error.message, 'error');
    },
    onSettled: () => v.setDatasetSwitching(false),
  });
  const deletion = useMutation({
    mutationFn: (runDir: string) => deleteDataset(runDir, v.session.token),
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: async (result) => {
      if (result.currentDeleted) await v.handleDatasetChange();
      await list.refetch();
      v.showToast('已移除数据集，并清理工作记录和导出产物。', 'success');
    },
    onError: async (error: Error) => {
      await list.refetch();
      v.showToast(error.message, 'error');
    },
    onSettled: () => v.setDatasetSwitching(false),
  });
  const discardRedo = useMutation({
    mutationFn: ({ runDir, id }: IncrementalSelection) => discardIncrementalRedo(runDir, id, v.session.token),
    onMutate: () => v.setDatasetSwitching(true),
    onSuccess: async (result) => {
      if (result.currentChanged) await v.handleDatasetChange(true);
      await list.refetch();
      v.showToast('已结束本批增量处理，原数据集未变。', 'success');
    },
    onError: async (error: Error) => {
      await list.refetch();
      v.showToast(error.message, 'error');
    },
    onSettled: () => v.setDatasetSwitching(false),
  });
  const directoryPicker = useMutation({
    mutationFn: () => selectDatasetDirectory(v.session.token),
    onSuccess: (result) => {
      if (result.directory !== null) setDirectory(result.directory);
    },
    onError: (error: Error) => v.showToast(error.message, 'error'),
  });
  const disabled =
    v.processing ||
    mutation.isPending ||
    deletion.isPending ||
    discardRedo.isPending ||
    directoryPicker.isPending;
  const missingDirectory = !directory.trim();
  const missingIdentity = !identity.trim();
  const missingFields = [missingDirectory && '数据集目录', missingIdentity && '角色名称'].filter(Boolean);
  function handleAcceptCharacter(text: string) {
    // 导出会拼接作品名，只拆分角色标签末尾的作品名，保留角色变体。
    const match = text.match(/^(.+) \(([^()]+)\)$/);
    const title = match?.[2] ?? '';
    if (!copyrightEdited) setCopyright(title);
    return match?.[1] ?? text;
  }
  function handleStartImport() {
    setManaging(false);
    setImporting(true);
  }
  function handleCloseImport() {
    setImporting(false);
    importButtonRef.current?.focus();
  }
  /**
   * 继续当前批次或重做最近已合并批次，新增时再选择素材目录。
   */
  function handleIncremental(dataset: DatasetInfo, redo = false) {
    const batch = redo ? dataset.lastIncremental : dataset.incremental;
    if (batch) {
      mutation.mutate({ runDir: dataset.runDir, id: batch.id });
      return;
    }
    mutation.reset();
    setAdding(dataset);
  }
  function handleDiscardRedo() {
    const batch = discarding?.incremental;
    if (disabled || !discarding || !batch || batch.pending || (!batch.redo && batch.count)) return;
    setDiscarding(undefined);
    discardRedo.mutate({ runDir: discarding.runDir, id: batch.id });
  }
  function handleDelete() {
    if (disabled || !deleting?.deletable) return;
    setDeleting(undefined);
    deletion.mutate(deleting.runDir);
  }
  const datasets = list.data?.datasets.filter((dataset) =>
    `${dataset.name} ${dataset.inputDir}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  const currentRun = v.state?.datasetLoaded ? v.state : undefined;
  const currentRunDir = currentRun?.config.run_dir;
  const currentConfig = currentRun?.config;
  const currentInputDir = currentRun?.incremental?.directory ?? currentConfig?.input_dir;
  const currentType = currentConfig?.crop_mode === 'prepared' ? '图片 + TXT' : '原始素材';
  const incrementalType = currentRun?.incremental?.redo ? '增量数据 · 重做' : '增量数据';
  const currentIdentity = currentConfig && 'identity' in currentConfig ? currentConfig.identity : undefined;
  const currentItem = list.data?.datasets.find((dataset) => dataset.runDir === currentRunDir);
  const currentName =
    (typeof currentIdentity === 'string' && currentIdentity) ||
    currentItem?.name ||
    currentInputDir?.split(/[\\/]/).filter(Boolean).at(-1) ||
    currentInputDir;
  // Vite 热更新后旧服务可能仍在运行。缺少字段时仅对当前数据集使用原有的裁片接口。
  const legacyList = list.data?.datasets.some((dataset) => dataset.thumbnail === undefined);
  const fallback =
    legacyList && currentRun && v.stage === 'home' && !disabled
      ? v.sources
          .flatMap((source) =>
            source.candidates
              .filter(
                (candidate) =>
                  candidate.status === 'accepted' &&
                  candidate.tag_current &&
                  candidate.box &&
                  candidate.kind !== 'full' &&
                  candidate.tag?.image &&
                  (candidate.kind === 'head' || candidate.aliases?.includes('head')),
              )
              .map((candidate) => imageUrl(source, 'tag', currentRun.updated_at, candidate)),
          )
          .sort()[0]
      : undefined;

  function thumbnailUrl(dataset?: DatasetInfo) {
    if (!dataset) return;
    if (dataset.thumbnail) return `/api/datasets/thumbnail?id=${dataset.thumbnail}`;
    if (dataset.thumbnail === undefined && dataset.runDir === currentRunDir) return fallback;
  }

  return (
    <main
      id='homeView'
      role='tabpanel'
      aria-labelledby='homeTab'
      className={styles.home}
      hidden={v.stage !== 'home'}
    >
      {deleting && (
        <ConfirmDialog
          title='永久删除数据集'
          confirmLabel='永久删除'
          confirmDisabled={disabled}
          onCancel={() => setDeleting(undefined)}
          onConfirm={handleDelete}
        >
          <p>
            将删除「<strong>{deleting.name}</strong>」的工作记录、临时数据和导出产物。
            <strong>此操作无法撤销。</strong>
          </p>
          <p>工作目录　{deleting.runDir}</p>
          <p>导出目录　{deleting.outputDir}</p>
          {deleting.incremental && <p>当前批次的 {deleting.incremental.count} 张增量数据也会被清理。</p>}
          <p>导入来源的原始素材将保留。</p>
        </ConfirmDialog>
      )}
      {discarding?.incremental && (
        <ConfirmDialog
          title={discarding.incremental.redo ? '放弃增量重做' : '结束空批次'}
          confirmLabel={discarding.incremental.redo ? '放弃重做' : '结束空批次'}
          confirmDisabled={disabled}
          onCancel={() => setDiscarding(undefined)}
          onConfirm={handleDiscardRedo}
        >
          {discarding.incremental.redo ? (
            <p>
              放弃「{discarding.name}」的增量重做后，本次对 {discarding.incremental.count}{' '}
              张图片的修改将丢失，已合并的数据和导出文件会保留。此操作无法撤销。
            </p>
          ) : (
            <p>结束「{discarding.name}」的空增量批次后，无法再撤销本批最后一次删除。</p>
          )}
        </ConfirmDialog>
      )}
      <div className={styles.layout}>
        <div className={styles.pageHeading}>
          <div>
            <h2>数据集工作台</h2>
            <p className={styles.description}>管理本地 LoRA 训练素材目录，快速衔接裁切、打标与标签校对。</p>
          </div>
          <div className={styles.startActions}>
            <button
              type='button'
              disabled={disabled}
              className='withIcon'
              aria-pressed={managing}
              onClick={() => {
                setImporting(false);
                setManaging(!managing);
              }}
            >
              <NavigationIcon name={managing ? 'check' : 'layers'} />
              {managing ? '完成管理' : '管理数据集'}
            </button>
            <button
              type='button'
              ref={importButtonRef}
              className={importing ? 'withIcon' : 'withIcon primary'}
              disabled={disabled}
              aria-expanded={importing}
              aria-controls='datasetWorkspace'
              onClick={importing ? handleCloseImport : handleStartImport}
            >
              <NavigationIcon name={importing ? 'back' : 'plus'} />
              {importing ? '返回已有数据集' : '导入数据集'}
            </button>
          </div>
        </div>

        {currentRun ? (
          <section className={styles.currentDataset} aria-label='当前数据集'>
            <DatasetThumbnail url={thumbnailUrl(currentItem)} refreshedAt={list.dataUpdatedAt} />
            <div className={styles.currentDetails}>
              <div className={styles.datasetHeading}>
                <h2 title={currentName}>{currentName}</h2>
                <span className={styles.badge}>{currentRun.incremental ? incrementalType : currentType}</span>
                <span className={styles.currentLabel}>当前</span>
              </div>
              <p className={styles.datasetMeta}>
                <span>{v.sources.length} 张源图</span>
                <span aria-hidden='true'>·</span>
                <span className={styles.datasetPath} title={currentInputDir}>
                  {currentInputDir}
                </span>
              </p>
            </div>
            <button
              type='button'
              className={`${styles.resumeButton} withIcon`}
              disabled={v.busy || mutation.isPending || deletion.isPending}
              onClick={v.handleResumeDataset}
            >
              {currentRun.incremental ? incrementalAction(currentRun.incremental) : '继续当前数据集'}
              <NavigationIcon name='arrowUpRight' />
            </button>
          </section>
        ) : null}

        <section
          id='datasetWorkspace'
          className={`${styles.workspace} ${importing ? styles.importWorkspace : ''}`}
          aria-labelledby='workspaceTitle'
        >
          <div className={styles.sectionHeading}>
            <div className={styles.sectionTitle}>
              <h2 id='workspaceTitle' ref={workspaceTitleRef} tabIndex={importing ? -1 : undefined}>
                {importing ? '导入数据集' : '已有数据集'}
              </h2>
              {!importing && list.data ? (
                <span className={styles.badge} title='数据集总数'>
                  {list.data.datasets.length}
                </span>
              ) : null}
            </div>
            {importing ? (
              <button type='button' disabled={disabled} onClick={handleCloseImport}>
                返回列表
              </button>
            ) : (
              <div className={styles.workspaceActions}>
                <input
                  className={styles.search}
                  type='search'
                  value={search}
                  aria-label='搜索数据集'
                  placeholder='搜索名称或目录...'
                  onChange={(event) => setSearch(event.target.value)}
                />
                <button
                  type='button'
                  className='withIcon'
                  disabled={disabled || list.isFetching}
                  onClick={() => void list.refetch()}
                >
                  <NavigationIcon name='refresh' />
                  {list.isFetching ? '刷新中…' : '刷新列表'}
                </button>
              </div>
            )}
          </div>

          {importing ? (
            <form
              className={`${styles.form} ${formStyles.controls}`}
              onSubmit={(event) => {
                event.preventDefault();
                if (disabled || !cropMode || missingFields.length) return;
                mutation.mutate({
                  directory: directory.trim(),
                  identity: identity.trim(),
                  copyright: copyright.trim() || undefined,
                  cropMode,
                  recursive,
                });
              }}
            >
              <fieldset className={styles.typePicker} disabled={disabled}>
                <legend>选择数据集类型</legend>
                <label className={styles.typeOption}>
                  <input
                    type='radio'
                    name='datasetType'
                    value='prepared'
                    checked={cropMode === 'prepared'}
                    onChange={() => {
                      setCropMode('prepared');
                      setRecursive(true);
                    }}
                    required
                  />
                  <span>
                    <strong>图片 + TXT</strong>
                    <small>图片与同名 TXT 标签已就绪，直接编辑标签、导出。</small>
                  </span>
                </label>
                <label className={styles.typeOption}>
                  <input
                    type='radio'
                    name='datasetType'
                    value='manual'
                    checked={cropMode === 'manual'}
                    onChange={() => {
                      setCropMode('manual');
                      setRecursive(false);
                    }}
                    required
                  />
                  <span>
                    <strong>原始素材</strong>
                    <small>原始图片素材，按需超分、识别裁切和打标。</small>
                  </span>
                </label>
              </fieldset>
              {cropMode ? (
                <>
                  <div className={`${formStyles.directoryRow} ${styles.directoryRow}`}>
                    <label>
                      <span>
                        数据集目录{' '}
                        <strong className={styles.required} aria-hidden='true'>
                          *
                        </strong>
                      </span>
                      <input
                        id='datasetDirectory'
                        required
                        value={directory}
                        placeholder='选择目录或粘贴本地目录的完整路径'
                        onChange={(event) => setDirectory(event.target.value)}
                        disabled={disabled}
                        autoComplete='off'
                      />
                    </label>
                    <button
                      type='button'
                      className='withIcon'
                      disabled={disabled}
                      onClick={() => directoryPicker.mutate()}
                    >
                      <NavigationIcon name='folderOpen' />
                      {directoryPicker.isPending ? '选择中…' : '选择目录'}
                    </button>
                    <label>
                      <input
                        type='checkbox'
                        checked={recursive}
                        onChange={(event) => setRecursive(event.target.checked)}
                        disabled={disabled}
                      />
                      包含子目录
                    </label>
                  </div>
                  <div className={styles.names}>
                    <label>
                      <span>
                        角色名称{' '}
                        <strong className={styles.required} aria-hidden='true'>
                          *
                        </strong>
                      </span>
                      <TagAutocomplete
                        as='input'
                        id='datasetIdentity'
                        required
                        aria-invalid={!missingDirectory && missingIdentity}
                        aria-describedby={
                          !missingDirectory && missingIdentity ? 'importRequirements' : undefined
                        }
                        autoComplete='off'
                        date={list.data?.danbooru_dates[0]}
                        category={4}
                        value={identity}
                        placeholder='输入角色名称或选择角色标签'
                        onValueChange={setIdentity}
                        onAccept={handleAcceptCharacter}
                        disabled={disabled}
                      />
                    </label>
                    <label>
                      作品名（版权名）
                      <input
                        id='datasetCopyright'
                        value={copyright}
                        placeholder='默认 arknights，重复导入沿用原值'
                        pattern='[^,，]*'
                        title='作品名不能包含逗号'
                        onChange={(event) => {
                          setCopyright(event.target.value);
                          setCopyrightEdited(!!event.target.value.trim());
                        }}
                        disabled={disabled}
                      />
                    </label>
                  </div>
                  <p className={styles.formHint}>
                    {cropMode === 'prepared'
                      ? '保留图片原尺寸与文件名，读取同名 UTF-8 TXT；缺少标签的图片可在导入后补充。'
                      : '仅导入图片，不读取源 TXT 标签。超分、识别和打标由你在工作区手动启动。'}
                    {recursive ? '包含所有子目录中的图片。' : '仅导入所选目录直接包含的图片。'}
                  </p>
                  <div className={styles.importActions}>
                    <button
                      type='submit'
                      className='withIcon primary'
                      disabled={disabled || missingFields.length > 0}
                      aria-describedby='importRequirements'
                    >
                      <NavigationIcon name='plus' />
                      {mutation.isPending ? '正在加载…' : '导入并打开'}
                    </button>
                    <span id='importRequirements' role='status'>
                      {missingFields.length > 0 && `请填写${missingFields.join('和')}`}
                    </span>
                  </div>
                </>
              ) : (
                <p className={styles.formHint}>先选择类型，再指定要导入的本地目录。</p>
              )}
            </form>
          ) : (
            <>
              {managing ? (
                <p className={styles.formHint}>
                  删除会清理当前项目内的独立工作记录、临时数据及导出产物，并移除首页条目。导入来源的原始素材保留。
                </p>
              ) : null}
              {legacyList && (
                <p className={styles.formHint} role='status'>
                  当前服务仅支持已打开的数据集预览。请关闭旧 WebUI 终端并重新运行
                  start-webui.bat，加载完整列表缩略图。
                </p>
              )}
              {list.isPending ? (
                <p className={styles.empty} role='status'>
                  正在读取数据集列表…
                </p>
              ) : null}
              {list.error ? (
                <p className={styles.empty} role='alert'>
                  {list.error.message}
                </p>
              ) : null}
              {datasets?.length === 0 && !list.error ? (
                <p className={styles.empty}>{search.trim() ? '没有匹配的数据集' : '还没有已导入的数据集'}</p>
              ) : null}
              <ul className={styles.datasetList} aria-label='已有数据集列表'>
                {datasets?.map((dataset) => (
                  <li key={dataset.runDir}>
                    <button
                      type='button'
                      className={styles.dataset}
                      aria-current={
                        dataset.runDir === currentRunDir && !currentRun?.incremental ? 'true' : undefined
                      }
                      disabled={disabled}
                      onClick={() => mutation.mutate(dataset.runDir)}
                    >
                      <DatasetThumbnail url={thumbnailUrl(dataset)} refreshedAt={list.dataUpdatedAt} />
                      <span className={styles.datasetHeading}>
                        <strong title={dataset.name}>{dataset.name}</strong>
                        <span className={styles.badge}>
                          {dataset.cropMode === 'prepared' ? '图片 + TXT' : '原始素材'}
                        </span>
                        {dataset.incremental && (
                          <span className={styles.badge} title={dataset.incremental.directory}>
                            {dataset.incremental.redo ? '重做增量' : '增量'} {dataset.incremental.count} 张
                          </span>
                        )}
                        {dataset.runDir === currentRunDir && !currentRun?.incremental ? (
                          <span className={styles.currentLabel}>当前</span>
                        ) : null}
                      </span>
                      <span className={styles.datasetPath} title={dataset.inputDir}>
                        {dataset.inputDir}
                      </span>
                      <span className={styles.openArrow} aria-hidden='true'>
                        <NavigationIcon name='arrowUpRight' />
                      </span>
                    </button>
                    {managing ? (
                      <div className={styles.manageActions}>
                        <span className={styles.datasetPath}>
                          {dataset.deletable
                            ? `导出目录：${dataset.outputDir}`
                            : '此数据集不在项目独立管理目录内，无法删除'}
                          {!dataset.incremental && dataset.incrementalUnavailable && (
                            <span className='block'>{dataset.incrementalUnavailable}</span>
                          )}
                        </span>
                        {dataset.lastIncremental && (
                          <button
                            type='button'
                            aria-label={`重做增量 ${dataset.name}`}
                            title={`上批来源：${dataset.lastIncremental.directory}`}
                            disabled={disabled || !dataset.canAddIncremental}
                            onClick={() => handleIncremental(dataset, true)}
                          >
                            重做增量 · {dataset.lastIncremental.count} 张
                          </button>
                        )}
                        <button
                          type='button'
                          aria-label={`${incrementalAction(dataset.incremental)} ${dataset.name}`}
                          aria-haspopup={dataset.incremental ? undefined : 'dialog'}
                          disabled={disabled || (!dataset.incremental && !dataset.canAddIncremental)}
                          title={dataset.incremental?.directory ?? dataset.incrementalUnavailable}
                          onClick={() => handleIncremental(dataset)}
                        >
                          {incrementalAction(dataset.incremental)}
                        </button>
                        {dataset.incremental && (dataset.incremental.redo || !dataset.incremental.count) && (
                          <button
                            type='button'
                            aria-label={`${dataset.incremental.redo ? '放弃重做' : '结束空批次'} ${dataset.name}`}
                            disabled={disabled || dataset.incremental.pending}
                            title={dataset.incremental.pending ? '上次更新中断，请先完成更新' : undefined}
                            aria-haspopup='dialog'
                            onClick={() => setDiscarding(dataset)}
                          >
                            {dataset.incremental.redo ? '放弃重做' : '结束空批次'}
                          </button>
                        )}
                        <button
                          type='button'
                          aria-label={`数据集设置 ${dataset.name}`}
                          aria-haspopup='dialog'
                          disabled={disabled}
                          onClick={() => setEditing(dataset)}
                        >
                          数据集设置
                        </button>
                        <button
                          type='button'
                          className='danger'
                          disabled={disabled || !dataset.deletable}
                          aria-haspopup='dialog'
                          onClick={() => setDeleting(dataset)}
                          aria-label={`删除数据集 ${dataset.name}`}
                        >
                          {deletion.isPending && deletion.variables === dataset.runDir
                            ? '正在删除…'
                            : '删除数据集'}
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}
          {disabled ? (
            <p className={styles.activity} role='status'>
              {deletion.isPending
                ? '正在清理数据集…'
                : mutation.isPending
                  ? '正在打开数据集…'
                  : v.jobStatus || '正在处理，请稍候…'}
            </p>
          ) : null}
        </section>
      </div>
      {adding && (
        <IncrementalDialog
          dataset={adding}
          pending={mutation.isPending}
          error={mutation.error?.message}
          onAdd={mutation.mutate}
          onClose={() => setAdding(undefined)}
        />
      )}
      {editing && list.data && (
        <CopyrightDialog
          dataset={editing}
          dates={list.data.danbooru_dates}
          onClose={() => setEditing(undefined)}
        />
      )}
    </main>
  );
}
