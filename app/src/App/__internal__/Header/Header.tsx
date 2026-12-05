import { useReviewContext } from '../../../review/context';
import { handleTabKeys } from '../../../review/utils';
import { Settings } from '../Settings';

const HEADER_ICON_SHAPES = {
  home: <path d='m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9' />,
  crop: <path d='M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13' />,
  tagging: (
    <>
      <path d='M4 4h7l9 9a2 2 0 0 1 0 2.8l-4.2 4.2a2 2 0 0 1-2.8 0l-9-9Z' />
      <circle cx='8' cy='8' r='0.75' fill='currentColor' stroke='none' />
    </>
  ),
  tag: (
    <path d='m4 20 .8-4.2L17 3.6a1.5 1.5 0 0 1 2.1 0l1.3 1.3a1.5 1.5 0 0 1 0 2.1L8.2 19.2 4 20ZM15 6l3 3M12 20h8' />
  ),
  audit: (
    <>
      <path d='M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2m-7 8 2 2 4-4' />
      <rect x='8' y='3' width='8' height='4' rx='1' />
    </>
  ),
  tools: (
    <>
      <rect x='3' y='7' width='18' height='13' rx='2' />
      <path d='M8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M3 12h18m-9 0v2' />
    </>
  ),
  lora: <path d='M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h4M8 12h6m-6 4h6' />,
  settings: (
    <>
      <path d='M10 3.5h4l.6 2.3 1.4.8 2.3-.6 2 3.5-1.7 1.7v1.6l1.7 1.7-2 3.5-2.3-.6-1.4.8-.6 2.3h-4l-.6-2.3-1.4-.8-2.3.6-2-3.5 1.7-1.7v-1.6L3.7 9.5l2-3.5 2.3.6 1.4-.8Z' />
      <circle cx='12' cy='12' r='3' />
    </>
  ),
};

interface HeaderIconProps {
  name: keyof typeof HEADER_ICON_SHAPES;
}

function HeaderIcon({ name }: HeaderIconProps) {
  return (
    <svg
      aria-hidden='true'
      focusable='false'
      width='16'
      height='16'
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.75'
      strokeLinecap='round'
      strokeLinejoin='round'
    >
      {HEADER_ICON_SHAPES[name]}
    </svg>
  );
}

export function Header() {
  const v = useReviewContext();
  const datasetTabDisabled = v.busy || v.session.analysisOnly || !v.state?.datasetLoaded;
  return (
    <header className='appHeader'>
      <h1>LoRA 数据工作台</h1>
      <nav className='tabs' role='tablist' aria-label='审核阶段' onKeyDown={handleTabKeys}>
        {!v.session.analysisOnly ? (
          <button
            id='homeTab'
            role='tab'
            aria-selected={v.stage === 'home'}
            aria-controls='homeView'
            className={v.stage === 'home' ? 'active' : ''}
            disabled={v.busy}
            onClick={() => v.handleStage('home')}
            tabIndex={v.stage === 'home' ? 0 : -1}
          >
            <HeaderIcon name='home' />
            主页
          </button>
        ) : null}
        <button
          id='cropTab'
          role='tab'
          aria-selected={v.stage === 'crop'}
          aria-controls='cropView'
          className={v.stage === 'crop' ? 'active' : ''}
          disabled={datasetTabDisabled}
          onClick={() => v.handleStage('crop')}
          tabIndex={v.stage === 'crop' ? 0 : -1}
        >
          <HeaderIcon name='crop' />
          裁切
        </button>
        <button
          id='taggingTab'
          role='tab'
          aria-selected={v.stage === 'tagging'}
          aria-controls='taggingView'
          className={v.stage === 'tagging' ? 'active' : ''}
          disabled={datasetTabDisabled}
          onClick={() => v.handleStage('tagging')}
          tabIndex={v.stage === 'tagging' ? 0 : -1}
        >
          <HeaderIcon name='tagging' />
          打标
        </button>
        <button
          id='tagTab'
          role='tab'
          aria-selected={v.stage === 'tag'}
          aria-controls='tagView'
          tabIndex={v.stage === 'tag' ? 0 : -1}
          disabled={datasetTabDisabled}
          onClick={() => v.handleStage('tag')}
          className={v.stage === 'tag' ? 'active' : ''}
        >
          <HeaderIcon name='tag' />
          标签编辑
        </button>
        <button
          id='auditTab'
          role='tab'
          aria-selected={v.stage === 'audit'}
          aria-controls='auditView'
          tabIndex={v.stage === 'audit' ? 0 : -1}
          disabled={datasetTabDisabled}
          onClick={() => v.handleStage('audit')}
          className={v.stage === 'audit' ? 'active' : ''}
        >
          <HeaderIcon name='audit' />
          标签检查
        </button>
        <button
          id='toolsTab'
          role='tab'
          aria-selected={v.stage === 'tools'}
          aria-controls='toolsView'
          tabIndex={v.stage === 'tools' ? 0 : -1}
          disabled={v.busy}
          onClick={() => v.handleStage('tools')}
          className={v.stage === 'tools' ? 'active' : ''}
        >
          <HeaderIcon name='tools' />
          数据集工具
        </button>
        <button
          id='loraTab'
          role='tab'
          aria-selected={v.stage === 'lora'}
          aria-controls='loraView'
          tabIndex={v.stage === 'lora' ? 0 : -1}
          disabled={v.busy}
          onClick={() => v.handleStage('lora')}
          className={v.stage === 'lora' ? 'active' : ''}
        >
          <HeaderIcon name='lora' />
          LoRA 文件
        </button>
      </nav>
      <div className='stageActions' hidden={v.stage === 'home'}>
        <span id='stageStatus'>{v.stageStatus}</span>
        <button
          id='exportDataset'
          className='primary'
          hidden={v.stage !== 'tag' && v.stage !== 'audit'}
          disabled={v.processing || !v.state?.datasetLoaded}
          onClick={() => v.handleAction('exportDataset')}
        >
          导出训练集
        </button>
        <button
          id='openWorkdir'
          title='在文件资源管理器中打开当前图片工作目录'
          disabled={v.processing || !v.state?.datasetLoaded}
          onClick={() => v.handleAction('openWorkdir')}
        >
          打开工作目录
        </button>
        <button
          id='refresh'
          title='同步目录文件和已保存记录，不执行图片处理'
          disabled={v.processing || !v.state?.datasetLoaded}
          onClick={() => v.handleAction('refresh')}
        >
          刷新
        </button>
      </div>
      {v.session.settingsEnabled ? <Settings icon={<HeaderIcon name='settings' />} /> : null}
    </header>
  );
}
