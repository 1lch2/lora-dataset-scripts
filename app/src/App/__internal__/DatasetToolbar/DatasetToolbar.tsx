import type { DetectionDevice } from '../../../api/types';
import formStyles from '../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../components/NavigationIcon';
import { useReviewContext } from '../../../review/context';
import styles from './styles.module.css';
import type { DatasetToolbarProps } from './types';

function DetectionDeviceBadge({ providers, fallback }: DetectionDevice) {
  const devices = new Set(Object.values(providers));
  const labels = [];
  if (devices.has('CUDA')) labels.push('GPU');
  if (devices.has('CPU')) labels.push('CPU');
  return (
    <span
      className={`${formStyles.help} ${styles.badge} cursor-help`}
      tabIndex={0}
      aria-describedby='detectionDeviceHelp'
    >
      识别 · {labels.join(' + ') || '待检测'}
      {fallback && '（已回退）'}
      <span id='detectionDeviceHelp' role='tooltip' className={formStyles.tooltip}>
        本次启动后各识别模型最近使用的设备
        <br />
        人物检测 · {providers.person ?? '未加载'}
        <br />
        头部检测 · {providers.head ?? '未加载'}
        <br />
        DWPose 姿势估计 · {providers.pose ?? '未加载'}
        {fallback && (
          <>
            <br />
            部分或全部模型已从 CUDA 回退到 CPU。
          </>
        )}
      </span>
    </span>
  );
}

interface CropJobButtonProps {
  id: 'upscaleDataset' | 'detectDataset';
  label: string;
}

function CropJobButton({ id, label }: CropJobButtonProps) {
  const v = useReviewContext();
  const action = id === 'upscaleDataset' ? 'start_upscale' : 'start_detect';
  const running = v.activeCropAction === action;
  const disabled = running ? !v.job.id || v.stoppingCrop : v.processing || !v.processingSources.length;
  return (
    <button
      id={id}
      type='button'
      className={`${styles.jobButton}${running ? ' primary' : ''}`}
      disabled={disabled}
      title={running ? '不再处理后续图片，已开始的请求会完成并保存。' : undefined}
      onClick={running ? v.handleStopCrop : () => v.handleAction(id)}
    >
      <span className={running ? 'invisible' : undefined}>{label}</span>
      {running && <span>{v.stoppingCrop ? '正在停止…' : '停止'}</span>}
    </button>
  );
}

export function DatasetToolbar({ modelSlotRef }: DatasetToolbarProps) {
  const v = useReviewContext();
  if (!['crop', 'tagging', 'tag', 'audit'].includes(v.stage)) return null;

  const path = v.state?.config.input_dir;
  const name = path?.split(/[\\/]/).filter(Boolean).at(-1);
  const batch = v.state?.incremental;
  const batchName = batch?.directory.split(/[\\/]/).filter(Boolean).at(-1);
  const type = v.state?.config.crop_mode === 'prepared' ? '图片 + TXT' : '原始素材';
  const scope = v.undetectedOnly
    ? `仅处理未识别的 ${v.processingSources.length} 张`
    : batch
      ? '仅本批图片'
      : '全部图片';
  const scopeHint = v.undetectedOnly
    ? '仅处理左侧列表中未识别的图片，受文件名筛选限制。'
    : `处理${batch ? '本批增量图片' : '当前数据集全部图片'}，不受左侧筛选影响。`;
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
        {v.stage === 'crop' && v.job.detectionDevice && <DetectionDeviceBadge {...v.job.detectionDevice} />}
        {v.stage === 'audit' && <span ref={modelSlotRef} className={styles.models} />}
      </div>
      {v.stage === 'crop' && v.state?.datasetLoaded && v.state.config.crop_mode !== 'prepared' ? (
        <div className={styles.processing}>
          <span className='hint'>{scope}</span>
          <div className={styles.processingAction}>
            <CropJobButton id='upscaleDataset' label='按尺寸超分' />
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
                {scopeHint}总像素不足 1024² × 80% 时放大 1.5
                倍。此步骤独立执行，不自动识别主体或生成裁切候选。
              </span>
            </span>
          </div>
          <div className={styles.processingAction}>
            <CropJobButton id='detectDataset' label='识别主体并生成裁切候选' />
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
                {scopeHint}识别成功后，即使没有生成裁框，也会移出「未识别」列表。此步骤不自动超分或打标。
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
