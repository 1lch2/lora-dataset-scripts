import { useState } from 'react';
import form from '../../../../../components/FormControls/styles.module.css';
import type { ExportResultsProps } from './types';
import styles from '../../styles.module.css';

export function ExportResults({ data }: ExportResultsProps) {
  const [showFiles, setShowFiles] = useState(false);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const tags = showFiles ? [] : data.tags.filter(({ tag }) => tag.toLowerCase().includes(query));
  const files = showFiles
    ? data.files.filter(
        ({ image, caption }) => image.toLowerCase().includes(query) || caption.toLowerCase().includes(query),
      )
    : [];

  function handleView(files: boolean) {
    setShowFiles(files);
    setSearch('');
  }

  return (
    <section className={`${styles.panel} ${styles.results} ${form.controls}`}>
      <div className={styles.header}>
        <div className={form.segmented} role='group' aria-label='导出详情'>
          <button aria-pressed={!showFiles} onClick={() => handleView(false)}>
            标签频次 · {data.tags.length}
          </button>
          <button aria-pressed={showFiles} onClick={() => handleView(true)}>
            文件清单 · {data.files.length}
          </button>
        </div>
        <input
          type='search'
          aria-label={showFiles ? '搜索文件名或目录' : '搜索标签'}
          placeholder={showFiles ? '搜索文件名或目录' : '搜索标签'}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <p>
        {showFiles
          ? '文件路径相对于导出目录。'
          : '按包含该标签的图片数降序排列，每张图只计一次，不乘重复次数。'}
      </p>
      <div className={styles.rows} key={String(showFiles)}>
        {(showFiles ? files : tags).length === 0 && (
          <p>{query ? '没有匹配的结果。' : '暂无可统计的标签。'}</p>
        )}
        {showFiles ? (
          <table hidden={!files.length}>
            <thead>
              <tr>
                <th>图片</th>
                <th>标签文件</th>
              </tr>
            </thead>
            <tbody>
              {files.map(({ image, caption }) => (
                <tr key={image}>
                  <td>{image}</td>
                  <td>{caption}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className={styles.tags}>
            {tags.map(({ tag, count }) => (
              <span key={tag}>
                {tag} <strong>[{count}]</strong>
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
