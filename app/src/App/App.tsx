import { ExportDialog } from './__internal__/ExportDialog';
import { Activity, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSessionInfo } from '../api/client';
import { PreviewDialog } from '../components/PreviewDialog';
import { Toast } from '../components/Toast';
import { CropPage } from '../Pages/CropPage';
import { DatasetToolsPage } from '../Pages/DatasetToolsPage';
import { HomePage } from '../Pages/HomePage';
import { LoraToolsPage } from '../Pages/LoraToolsPage';
import { TagAuditPage } from '../Pages/TagAuditPage';
import { TagEditorPage } from '../Pages/TagEditorPage';
import { TaggingPage } from '../Pages/TaggingPage';
import { ReviewContext } from '../review/context';
import { useReview } from '../review/useReview';
import { Header } from './__internal__/Header';
import { DatasetToolbar } from './__internal__/DatasetToolbar';
import { StatusBar } from './__internal__/StatusBar';
import type { WorkspaceProps } from './types';
import styles from './styles.module.css';

function Workspace({ session }: WorkspaceProps) {
  const startInAnalysis = session.analysisOnly || new URLSearchParams(location.search).has('analysis');
  const review = useReview(session, startInAnalysis);
  const draftDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (review.pendingChange) draftDialog.current?.showModal();
  }, [review.pendingChange]);
  const runDirectory = review.state?.datasetLoaded ? review.state.config.run_dir : undefined;
  return (
    <ReviewContext value={review}>
      <div className={styles.page}>
        <Header />
        <DatasetToolbar />
        <HomePage />
        <div className='appShell' hidden={review.stage === 'home'}>
          <DatasetToolsPage initialSection={startInAnalysis ? 'analysis' : 'processing'} />
          <LoraToolsPage
            token={session.token}
            defaultDirectory={session.loraOutputDir}
            active={review.stage === 'lora'}
            onToast={review.showToast}
          />
          <CropPage />
          {runDirectory && (
            <Activity
              key={`tagging:${runDirectory}`}
              mode={review.stage === 'tagging' ? 'visible' : 'hidden'}
            >
              <TaggingPage />
            </Activity>
          )}
          <Activity mode={review.stage === 'tag' ? 'visible' : 'hidden'}>
            <TagEditorPage />
          </Activity>
          {runDirectory ? (
            <Activity key={`audit:${runDirectory}`} mode={review.stage === 'audit' ? 'visible' : 'hidden'}>
              <TagAuditPage />
            </Activity>
          ) : null}
        </div>
        {review.stage !== 'home' ? <StatusBar /> : null}
        <PreviewDialog
          image={review.previewImage}
          images={review.previewImages}
          alt='样本大图'
          onClose={() => review.setPreviewImage('')}
        />
        {review.exportOpen && review.state?.datasetLoaded && <ExportDialog state={review.state} />}
        {review.pendingChange && (
          <dialog
            ref={draftDialog}
            className={styles.draftDialog}
            aria-labelledby='draftTitle'
            aria-describedby='draftDescription'
            onCancel={(event) => {
              event.preventDefault();
              void review.handleDraftDecision('cancel');
            }}
          >
            <h2 id='draftTitle'>
              {review.singleDirty ? '单图标签' : review.subjectBox ? '主体裁切' : '裁框'}尚未保存
            </h2>
            <p id='draftDescription'>
              取消可返回编辑。选择放弃后，当前修改将丢失。
              {review.pendingChange.allowSave && !review.singleDirty ? '保存后，裁框将进入待审状态。' : ''}
            </p>
            <div className='toolbar'>
              <button autoFocus onClick={() => void review.handleDraftDecision('cancel')}>
                取消
              </button>
              <button className='destructive' onClick={() => void review.handleDraftDecision('discard')}>
                {review.pendingChange.discardLabel ?? '放弃修改并继续'}
              </button>
              {review.pendingChange.allowSave && (
                <button
                  className='primary'
                  disabled={review.processing}
                  onClick={() => void review.handleDraftDecision('save')}
                >
                  保存并继续
                </button>
              )}
            </div>
          </dialog>
        )}
        <Toast message={review.toast} onDismiss={review.dismissToast} />
      </div>
    </ReviewContext>
  );
}

export function App() {
  const session = useQuery({ queryKey: ['session'], queryFn: getSessionInfo, staleTime: Infinity });
  if (session.isPending)
    return (
      <p className='p-4 text-review-muted' role='status'>
        读取进度…
      </p>
    );
  if (session.error)
    return (
      <p className='p-4' role='alert'>
        {session.error.message}
        <button onClick={() => void session.refetch()}>刷新</button>
      </p>
    );
  return <Workspace session={session.data} />;
}
