import formStyles from '../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../components/NavigationIcon';
import { useReviewContext } from '../../../review/context';
import styles from './styles.module.css';
import type { DatasetToolbarProps } from './types';

export function DatasetToolbar({ modelSlotRef }: DatasetToolbarProps) {
  const v = useReviewContext();
  if (v.session.analysisOnly || !['crop', 'tagging', 'tag', 'audit'].includes(v.stage)) return null;

  const path = v.state?.config.input_dir;
  const name = path?.split(/[\\/]/).filter(Boolean).at(-1);
  const batch = v.state?.incremental;
  const batchName = batch?.directory.split(/[\\/]/).filter(Boolean).at(-1);
  const type = v.state?.config.crop_mode === 'prepared' ? '图片 + TXT' : '原始素材';
  const scope = batch ? '本批增量图片' : '当前数据集全部图片';
  const errors = v.sources.filter((s) => s.error).length;
  return (
    <section className={`${styles.manager} ${styles.compactManager}`} aria-label='当前数据集与处理'>
      <div className={styles.current}>
        <svg
          width='18'
          height='18'
          viewBox='0 0 24 24'
          fill='none'
          stroke='currentColor'
          strokeWidth='1.7'
          aria-hidden='true'
        >
          <path d='M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z' />
        </svg>
        <strong className={styles.currentPath} title={batch ? `${path}\n新增来源：${batch.directory}` : path}>
          {name || path}
          {batch && ` · ${batchName || batch.directory}`}
        </strong>
        <span className={styles.badge}>
          {batch ? '增量数据' : type}
          {batch?.redo && ' · 重做'}
        </span>
        <span className={styles.stats} id='stageStatus'>
          {v.sources.length} 张源图 · {v.samples.length} 份样本
          {v.stage === 'crop' && !v.pending && !errors
            ? ' · 无待审裁框'
            : ` · 已打标 ${v.samples.length - v.untagged}`}
          {v.pending > 0 && <strong> · 待审 {v.pending} 框</strong>}
          {errors > 0 && <strong> · 异常 {errors} 张</strong>}
        </span>
        {v.stage === 'audit' && <span ref={modelSlotRef} className={styles.models} />}
      </div>
      {v.stage === 'crop' && v.state?.datasetLoaded && v.state.config.crop_mode !== 'prepared' ? (
        <div className={styles.processing}>
          <span className='hint'>{batch ? '仅本批图片' : '全部图片'}</span>
          <div className={styles.processingAction}>
            <button
              id='upscaleDataset'
              type='button'
              disabled={v.processing || !v.sources.length}
              onClick={() => v.handleAction('upscaleDataset')}
            >
              按尺寸超分
            </button>
            <span className={formStyles.help}>
              <button
                type='button'
                className={formStyles.helpButton}
                aria-label='按尺寸超分说明'
                aria-describedby='upscaleHelp'
              >
                ？
              </button>
              <span id='upscaleHelp' role='tooltip' className={formStyles.tooltip}>
                作用于{scope}，不受筛选影响。总像素不足 1024² × 80% 时放大 1.5
                倍。此步骤独立执行，不自动识别主体或生成裁切候选。
              </span>
            </span>
          </div>
          <div className={styles.processingAction}>
            <button
              id='detectDataset'
              type='button'
              disabled={v.processing || !v.sources.length}
              onClick={() => v.handleAction('detectDataset')}
            >
              识别主体并生成裁切候选
            </button>
            <span className={formStyles.help}>
              <button
                type='button'
                className={formStyles.helpButton}
                aria-label='识别主体说明'
                aria-describedby='detectHelp'
              >
                ？
              </button>
              <span id='detectHelp' role='tooltip' className={formStyles.tooltip}>
                对{scope}识别主体并生成裁切候选，不受筛选影响。此步骤独立执行，不自动超分或打标。
              </span>
            </span>
          </div>
        </div>
      ) : null}
      <div className={styles.processing}>
        <button
          id='openWorkdir'
          className='withIcon'
          title='在文件资源管理器中打开当前图片工作目录'
          disabled={v.processing || !v.state?.datasetLoaded}
          onClick={() => v.handleAction('openWorkdir')}
        >
          <NavigationIcon name='folderOpen' />
          打开工作目录
        </button>
        {!batch && (
          <button
            id='refresh'
            className='withIcon'
            title='同步目录文件和已保存记录，不执行图片处理'
            disabled={v.processing || !v.state?.datasetLoaded}
            onClick={() => v.handleAction('refresh')}
          >
            <NavigationIcon name='refresh' />
            同步
          </button>
        )}
      </div>
    </section>
  );
}
