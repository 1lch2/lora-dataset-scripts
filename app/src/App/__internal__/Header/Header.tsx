import { NavigationIcon } from '../../../components/NavigationIcon';
import { useReviewContext } from '../../../review/context';
import { handleTabKeys } from '../../../review/utils';
import { OnboardingTour } from '../OnboardingTour';
import { Settings } from '../Settings';

export function Header() {
  const v = useReviewContext();
  const datasetTabDisabled = v.busy || v.session.analysisOnly || !v.state?.datasetLoaded;
  const showExport =
    v.state?.datasetLoaded &&
    v.samples.some(({ tag }) => tag && (!tag.missing_caption || tag.tags.length || tag.ratingTags?.length));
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
            <NavigationIcon name='home' />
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
          <NavigationIcon name='crop' />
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
          <NavigationIcon name='tagging' />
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
          <NavigationIcon name='tag' />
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
          <NavigationIcon name='audit' />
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
          <NavigationIcon name='tools' />
          数据集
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
          <NavigationIcon name='lora' />
          LoRA 文件
        </button>
        {!v.session.analysisOnly && (
          <button
            id='danbooruTab'
            role='tab'
            aria-selected={v.stage === 'danbooru'}
            aria-controls='danbooruView'
            tabIndex={v.stage === 'danbooru' ? 0 : -1}
            disabled={v.busy}
            onClick={() => v.handleStage('danbooru')}
            className={v.stage === 'danbooru' ? 'active' : ''}
          >
            <NavigationIcon name='fileDownload' />
            图片爬取
          </button>
        )}
      </nav>
      {showExport && (
        <div className='stageActions'>
          <button
            id='exportDataset'
            className='primary withIcon'
            disabled={v.processing}
            onClick={() => v.handleAction('exportDataset')}
          >
            <NavigationIcon name='export' />
            {v.state?.incremental ? '更新数据集' : '导出训练集'}
          </button>
        </div>
      )}
      <div className='ms-auto flex shrink-0 items-center gap-2'>
        {!v.session.analysisOnly && <OnboardingTour autoStart={v.stage === 'home'} />}
        {v.session.settingsEnabled && <Settings icon={<NavigationIcon name='settings' />} />}
      </div>
    </header>
  );
}
