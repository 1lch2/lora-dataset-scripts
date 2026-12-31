import { SideTabLayout } from '../../components/SideTabLayout';
import { ExportsPage } from './ExportsPage';
import { TrainingPage } from './TrainingPage';
import { CleaningPage } from './CleaningPage';
import { DenoisePage } from './DenoisePage';
import { ScunetPage } from './ScunetPage';
import { BatchProcessingPage } from './BatchProcessingPage';
import { useReviewContext } from '../../review/context';

const SECTIONS = [
  { section: 'training', icon: 'calculator', title: '训练估算', tab: 'trainingTab', panel: 'trainingView' },
  { section: 'exports', icon: 'export', title: '已导出数据集', tab: 'exportsTab', panel: 'exportsView' },
  { section: 'processing', icon: 'layers', title: '批量处理', tab: 'processingTab', panel: 'processingView' },
  { section: 'cleaning', icon: 'dedupe', title: '数据集清洗', tab: 'cleaningTab', panel: 'cleaningView' },
  { section: 'scunet', icon: 'enhance', title: '图像降噪', tab: 'scunetTab', panel: 'scunetView' },
  {
    section: 'scunetSettings',
    icon: 'settings',
    title: '降噪设置',
    tab: 'scunetSettingsTab',
    panel: 'scunetSettingsPanel',
  },
  {
    section: 'denoise',
    icon: 'eraser',
    title: '去除GPT水印（实验性）',
    tab: 'denoiseTab',
    panel: 'denoiseView',
  },
] as const;

export function DatasetToolsPage() {
  const v = useReviewContext();
  const active = v.stage === 'tools';
  const activeSection = active ? v.datasetSection : undefined;
  const token = v.session.token;

  return (
    <SideTabLayout
      id='toolsView'
      labelledBy='toolsTab'
      navigationLabel='数据集导航'
      hidden={!active}
      tabs={SECTIONS}
      selected={v.datasetSection}
      onSelect={v.setDatasetSection}
    >
      <TrainingPage token={token} active={activeSection === 'training'} />
      <ExportsPage
        key={v.completedExport?.jobId}
        active={activeSection === 'exports'}
        initialSelection={v.completedExport}
      />
      <BatchProcessingPage
        token={token}
        active={activeSection === 'processing'}
        currentDirectory={v.state?.datasetLoaded ? v.state.config.input_dir : undefined}
      />
      <CleaningPage
        token={token}
        active={activeSection === 'cleaning'}
        currentRunDir={v.state?.datasetLoaded ? v.state.config.run_dir : undefined}
        onCleaned={v.handleDatasetCleaned}
      />
      <ScunetPage
        token={token}
        active={activeSection === 'scunet'}
        settingsActive={activeSection === 'scunetSettings'}
        processing={v.processing}
      />
      <DenoisePage token={token} active={activeSection === 'denoise'} processing={v.processing} />
    </SideTabLayout>
  );
}
