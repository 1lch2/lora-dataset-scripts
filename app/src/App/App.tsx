import { ExportDialog } from './__internal__/ExportDialog';
import { Activity, useEffect, useRef, useState, type PointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSessionInfo } from '../api/client';
import { PreviewDialog } from '../components/PreviewDialog';
import { Toast } from '../components/Toast';
import { CropPage } from '../Pages/CropPage';
import { DanbooruPage } from '../Pages/DanbooruPage';
import { DatasetToolsPage } from '../Pages/DatasetToolsPage';
import { HomePage } from '../Pages/HomePage';
import { LoraToolsPage } from '../Pages/LoraToolsPage';
import { TagAuditPage } from '../Pages/TagAuditPage';
import { TagEditorPage } from '../Pages/TagEditorPage';
import { TaggingPage } from '../Pages/TaggingPage';
import { ReviewContext } from '../review/context';
import { useReview } from '../review/useReview';
import { Header } from './__internal__/Header';
import { ModelDownloadDialog } from './__internal__/ModelDownloadDialog';
import { DatasetToolbar } from './__internal__/DatasetToolbar';
import { StatusBar } from './__internal__/StatusBar';
import type { WorkspaceProps } from './types';
import styles from './styles.module.css';

/**
 * 原生步进按钮只有一个悬停区域，按输入框中线区分上下半区，点击和长按仍由浏览器处理。
 */
function handleStepperHover({ target, clientY }: PointerEvent<HTMLDivElement>) {
  if (!(target instanceof HTMLInputElement) || target.type !== 'number') return;
  const { top, height } = target.getBoundingClientRect();
  const direction = clientY < top + height / 2 ? 'up' : 'down';
  if (target.dataset.stepper !== direction) target.dataset.stepper = direction;
}

function Workspace({ session }: WorkspaceProps) {
  const startInAnalysis = session.analysisOnly || new URLSearchParams(location.search).has('analysis');
  const review = useReview(session, startInAnalysis);
  const [auditModelSlot, setAuditModelSlot] = useState<HTMLSpanElement | null>(null);
  const draftDialog = useRef<HTMLDialogElement>(null);
  const cropDialog = useRef<HTMLDialogElement>(null);
  const failureDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (review.cropComplete) cropDialog.current?.showModal();
  }, [review.cropComplete]);
  useEffect(() => {
    if (review.failureOpen && review.failure) failureDialog.current?.showModal();
  }, [review.failureOpen, review.failure]);
  useEffect(() => {
    if (review.pendingChange) draftDialog.current?.showModal();
  }, [review.pendingChange]);
  const runDirectory = review.state?.datasetLoaded
    ? `${review.state.config.run_dir}:${review.state.incremental?.id ?? ''}`
    : undefined;
  return (
    <ReviewContext value={review}>
      <div className={styles.page} onPointerMove={handleStepperHover}>
        <Header />
        {review.modelDialog && <ModelDownloadDialog {...review.modelDialog} />}
        <DatasetToolbar modelSlotRef={setAuditModelSlot} />
        <HomePage />
        {!session.analysisOnly && <DanbooruPage />}
        <div className='appShell' hidden={review.stage === 'home' || review.stage === 'danbooru'}>
          <DatasetToolsPage />
          <LoraToolsPage
            token={session.token}
            defaultDirectory={session.loraOutputDir}
            active={review.stage === 'lora'}
            onToast={review.showToast}
          />
          <CropPage key={runDirectory} />
          {runDirectory && (
            <Activity
              key={`tagging:${runDirectory}`}
              mode={review.stage === 'tagging' ? 'visible' : 'hidden'}
            >
              <TaggingPage />
            </Activity>
          )}
          <Activity key={`tag:${runDirectory}`} mode={review.stage === 'tag' ? 'visible' : 'hidden'}>
            <TagEditorPage />
          </Activity>
          {runDirectory ? (
            <Activity key={`audit:${runDirectory}`} mode={review.stage === 'audit' ? 'visible' : 'hidden'}>
              <TagAuditPage modelSlot={auditModelSlot} />
            </Activity>
          ) : null}
        </div>
        {review.stage !== 'home' && review.stage !== 'danbooru' ? <StatusBar /> : null}
        {review.previewImage && (
          <PreviewDialog
            image={review.previewImage}
            images={review.previewImages}
            alt='样本大图'
            onClose={() => review.setPreviewImage('')}
          />
        )}
        {review.exportOpen && review.state?.datasetLoaded && (
          <ExportDialog key={runDirectory} state={review.state} />
        )}
        {review.cropComplete && (
          <dialog
            ref={cropDialog}
            className={styles.draftDialog}
            aria-labelledby='cropCompleteTitle'
            aria-describedby='cropCompleteDescription'
            onCancel={() => review.setCropComplete(false)}
          >
            <h2 id='cropCompleteTitle'>裁切审核完成</h2>
            <p id='cropCompleteDescription'>共 {review.samples.length} 份样本。现在前往打标页选择模型吗？</p>
            <div className='toolbar'>
              <button onClick={() => review.setCropComplete(false)}>留在裁切页</button>
              <button
                className='primary'
                onClick={() => {
                  review.setCropComplete(false);
                  review.handleStage('tagging');
                }}
              >
                前往打标
              </button>
            </div>
          </dialog>
        )}
        {review.failureOpen && review.failure && (
          <dialog
            ref={failureDialog}
            className={`${styles.draftDialog} ${styles.failureDialog}`}
            aria-labelledby='failureTitle'
            onCancel={() => review.setFailureOpen(false)}
          >
            <h2 id='failureTitle'>{review.failure.title}</h2>
            <p>
              共 {review.failure.errors.length} 条错误。{review.failure.hint}
            </p>
            <ol tabIndex={0} aria-label='错误详情'>
              {review.failure.errors.map((message, index) => (
                <li key={index}>{message}</li>
              ))}
            </ol>
            <div className='toolbar'>
              <button autoFocus className='primary' onClick={() => review.setFailureOpen(false)}>
                关闭
              </button>
            </div>
          </dialog>
        )}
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
