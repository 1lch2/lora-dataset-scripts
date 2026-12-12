import { useReviewContext } from '../../../review/context';

export function StatusBar() {
  const v = useReviewContext();
  return (
    <footer className='appStatus'>
      <progress
        id='jobProgress'
        hidden={
          v.job.status !== 'running' ||
          !['start_tag', 'start_upscale', 'start_detect', 'start_audit'].includes(v.job.action || '')
        }
        aria-label='处理进度'
        max={Math.max(v.job.total, 1)}
        value={v.job.done}
      ></progress>
      <p id='jobStatus' role='status' aria-live='polite' className={v.job.status === 'failed' ? 'error' : ''}>
        {v.jobStatus}
      </p>
    </footer>
  );
}
