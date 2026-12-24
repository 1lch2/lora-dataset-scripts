import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { request } from '../../../api/client';
import form from '../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../components/NavigationIcon';
import { ExportResults } from './__internal__/ExportResults';
import type { ExportDetail, ExportsPageProps, ExportSummary } from './types';
import styles from './styles.module.css';

function getAllExportList() {
  return request<{ exports: ExportSummary[] }>('/api/exports');
}

function getExportInfo({ runDir, outputDir }: ExportSummary) {
  return request<ExportDetail>('/api/exports/detail?' + new URLSearchParams({ runDir, outputDir }));
}

function exportKey({ runDir, outputDir }: Pick<ExportSummary, 'runDir' | 'outputDir'>) {
  return JSON.stringify([runDir, outputDir]);
}

export function ExportsPage({ active, initialSelection }: ExportsPageProps) {
  const [selection, setSelection] = useState(initialSelection && exportKey(initialSelection));
  const list = useQuery({
    queryKey: ['exports', initialSelection?.jobId],
    queryFn: getAllExportList,
    enabled: active,
    gcTime: 0,
  });
  const items = list.data?.exports ?? [];
  const current = items.find((item) => exportKey(item) === selection) ?? items[0];
  const detail = useQuery({
    queryKey: ['exportDetail', current?.runDir, current?.outputDir, current?.exportedAt],
    queryFn: () => getExportInfo(current),
    enabled: active && !!current,
    gcTime: 0,
  });
  const data = detail.data;
  const error = list.error ?? detail.error;
  const loading = list.isFetching || detail.isFetching;

  function handleRefresh() {
    void list.refetch();
    if (current) void detail.refetch();
  }

  return (
    <section
      id='exportsView'
      role='tabpanel'
      aria-labelledby='exportsTab'
      hidden={!active}
      className={styles.page}
    >
      <header className={styles.header}>
        <h2>已导出数据集</h2>
        {list.data && <span className={form.valueBadge}>{items.length}</span>}
        <button className={`withIcon ${form.control}`} disabled={loading} onClick={handleRefresh}>
          <NavigationIcon name='refresh' />
          刷新
        </button>
      </header>
      {error && <p role='alert'>{error.message}</p>}
      {list.isPending && <p role='status'>正在读取导出记录…</p>}
      {list.isSuccess && !current && <p>暂无已导出的数据集。导出训练集后，可在这里查看分档和标签频次。</p>}
      {active && current && (
        <div className={styles.layout}>
          <div className={styles.list} role='group' aria-label='导出记录'>
            {items.map((item) => (
              <button
                key={exportKey(item)}
                aria-pressed={item === current}
                onClick={() => setSelection(exportKey(item))}
              >
                <strong>{item.name}</strong>
                <span>{item.count} 组</span>
                <span className={styles.path} title={item.outputDir}>
                  {item.outputDir}
                </span>
                <span className={styles.date}>
                  {item.exportedAt === null
                    ? '早期导出记录'
                    : new Date(item.exportedAt * 1000).toLocaleString('zh-CN')}
                </span>
              </button>
            ))}
          </div>
          {detail.isPending && <p role='status'>正在读取导出详情…</p>}
          {data && (
            <Fragment key={exportKey(current)}>
              <div className={styles.summary}>
                <section className={styles.panel}>
                  <h3>{current.name}</h3>
                  <dl className={styles.fields}>
                    <dt>导出目录</dt>
                    <dd>{current.outputDir}</dd>
                    {data.snapshot && (
                      <>
                        <dt>来源目录</dt>
                        <dd>{data.inputDir}</dd>
                      </>
                    )}
                    <dt>导出范围</dt>
                    <dd>
                      {data.snapshot && `${data.sourceCount} 张源图 · `}
                      {current.count} 组图片与 TXT
                    </dd>
                    {data.snapshot && (
                      <>
                        <dt>作品名</dt>
                        <dd>{data.copyright}</dd>
                        <dt>额外移除</dt>
                        <dd>{data.dropTags?.join('、') || '无'}</dd>
                      </>
                    )}
                  </dl>
                  {!data.snapshot && <p>早期导出记录根据文件清单还原分档，仅统计与导出时一致的 TXT。</p>}
                  {data.unavailable > 0 && (
                    <strong role='status'>有 {data.unavailable} 份 TXT 无法核对，未计入标签频次。</strong>
                  )}
                </section>
                <section className={styles.panel}>
                  <h3>质量分档</h3>
                  <table>
                    <thead>
                      <tr>
                        <th>档位</th>
                        <th>图片数</th>
                        <th>重复次数</th>
                        <th>重复后张数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.tiers.map(({ name, repeat, count }) => (
                        <tr key={`${repeat}_${name}`}>
                          <td>{name}</td>
                          <td>{count}</td>
                          <td>{repeat ?? '—'}</td>
                          <td>{repeat === null ? '—' : repeat * count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              </div>
              <ExportResults data={data} />
            </Fragment>
          )}
        </div>
      )}
    </section>
  );
}
