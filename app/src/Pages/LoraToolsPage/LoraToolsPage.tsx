import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { DisclosureSummary } from '../../components/DisclosureSummary';
import formStyles from '../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../components/NavigationIcon';
import { SideTabLayout } from '../../components/SideTabLayout';
import { getLoraFilesInfo, renameLoraFiles } from '../../api/client';
import type { LoraFilesInfo } from '../../api/types';
import { TagExtractionPage } from './TagExtractionPage';
import type { LoraToolsPageProps } from './types';
import styles from './styles.module.css';

const SECTIONS = [
  {
    section: 'files',
    icon: 'lora',
    title: '重命名与效果对比',
    tab: 'loraFilesTab',
    panel: 'loraFilesView',
  },
  {
    section: 'tags',
    icon: 'tagging',
    title: '提取触发词',
    tab: 'loraTagsTab',
    panel: 'loraTagsView',
  },
] as const;

export function LoraToolsPage({ token, defaultDirectory, active, onToast }: LoraToolsPageProps) {
  const [section, setSection] = useState<(typeof SECTIONS)[number]['section']>('files');
  const [directory, setDirectory] = useState(defaultDirectory);
  const [selectedDirectory, setSelectedDirectory] = useState(defaultDirectory);
  const filesQuery = useQuery({
    queryKey: ['lora-files', selectedDirectory],
    queryFn: () => getLoraFilesInfo(selectedDirectory),
    enabled: active && section === 'files' && !!selectedDirectory.trim(),
  });
  const renameMutation = useMutation({
    mutationFn: (info: LoraFilesInfo) => renameLoraFiles(info.directory, info.changes, token),
  });
  const info = filesQuery.data;
  const directoryChanged = directory.trim() !== selectedDirectory;
  const busy = filesQuery.isFetching || renameMutation.isPending;

  function handleLoad(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!directory.trim()) {
      onToast('请输入 LoRA 目录', 'error');
      return;
    }
    if (directoryChanged) {
      setSelectedDirectory(directory.trim());
      return;
    }
    void filesQuery.refetch();
  }

  async function handleRename() {
    if (!info?.changes.length || directoryChanged || busy) return;
    try {
      const result = await renameMutation.mutateAsync(info);
      await filesQuery.refetch();
      onToast(`已重命名 ${result.renamed} 个 LoRA 文件`, 'success');
    } catch (error) {
      onToast((error as Error).message, 'error');
    }
  }

  async function handleCopy() {
    if (!info?.prompts) return;
    try {
      await navigator.clipboard.writeText(info.prompts);
      onToast('提示词已复制到剪贴板', 'success');
    } catch {
      onToast('复制失败，请在文本框中手动复制', 'error');
    }
  }

  return (
    <SideTabLayout
      id='loraView'
      labelledBy='loraTab'
      navigationLabel='LoRA 文件工具'
      hidden={!active}
      tabs={SECTIONS}
      selected={section}
      onSelect={setSection}
    >
      <section
        id='loraFilesView'
        role='tabpanel'
        aria-labelledby='loraFilesTab'
        hidden={section !== 'files'}
        className={`${styles.page} ${formStyles.controls}`}
      >
        <header>
          <h2>重命名与效果对比</h2>
          <p>默认读取项目 output 目录中的 .safetensors 文件。更换目录后请刷新文件。</p>
        </header>
        <div className={styles.panel}>
          <form className={styles.directoryForm} onSubmit={handleLoad}>
            <label htmlFor='loraDirectory'>LoRA 目录</label>
            <input
              id='loraDirectory'
              value={directory}
              title={directory}
              onChange={(event) => setDirectory(event.target.value)}
              autoComplete='off'
              required
            />
            <button type='submit' className='withIcon' disabled={busy}>
              <NavigationIcon name='refresh' />
              刷新文件
            </button>
            {info && !filesQuery.isError && !filesQuery.isFetching && !directoryChanged && (
              <span className={styles.fileCount}>共 {info.files.length} 个文件</span>
            )}
          </form>
          {filesQuery.isFetching ? <p role='status'>正在读取文件…</p> : null}
          {filesQuery.error ? (
            <p role='alert' className={styles.error}>
              {filesQuery.error.message}
            </p>
          ) : null}
          {directoryChanged && <p>目录已修改，请先刷新文件。</p>}
          {info && !filesQuery.isError && !directoryChanged && info.directory !== selectedDirectory && (
            <p>当前目录 · {info.directory}</p>
          )}
        </div>

        {info && !filesQuery.isError ? (
          <div className={styles.operations}>
            <section className={styles.panel}>
              <div className={styles.heading}>
                <h3>按序号重命名</h3>
                <button
                  type='button'
                  className='primary'
                  disabled={!info.changes.length || directoryChanged || busy}
                  onClick={() => void handleRename()}
                >
                  {renameMutation.isPending ? '正在重命名…' : `重命名 ${info.changes.length} 个文件`}
                </button>
              </div>
              <p>按文件名前缀分组，从 0 连续编号。同组中无序号的文件排在最后。</p>
              {info.changes.length ? (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th scope='col'>当前文件名</th>
                        <th scope='col'>新文件名</th>
                      </tr>
                    </thead>
                    <tbody>
                      {info.changes.map((change) => (
                        <tr key={change.from}>
                          <td>{change.from}</td>
                          <td>{change.to}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p>当前文件无需重命名。</p>
              )}
            </section>
            <section className={styles.panel}>
              <div className={styles.heading}>
                <h3>效果对比提示词</h3>
                <button
                  type='button'
                  disabled={!info.prompts || directoryChanged || busy}
                  onClick={() => void handleCopy()}
                >
                  复制提示词
                </button>
              </div>
              <p>按数字序号排列，权重为 1，每行一个 &lt;lora:名称:1&gt;。</p>
              <textarea
                aria-label='LoRA 效果对比提示词'
                value={info.prompts}
                readOnly
                rows={Math.min(Math.max(info.files.length, 4), 16)}
              />
              {!info.prompts ? <p>没有符合“名称-序号.safetensors”格式的文件。</p> : null}
              <details>
                <DisclosureSummary>查看 LoRA 文件列表</DisclosureSummary>
                <ul>
                  {info.files.map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                </ul>
              </details>
            </section>
          </div>
        ) : null}
      </section>
      <TagExtractionPage active={active && section === 'tags'} onToast={onToast} />
    </SideTabLayout>
  );
}
