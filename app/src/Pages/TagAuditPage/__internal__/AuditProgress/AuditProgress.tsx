import type { AuditProgressProps } from './types';
import styles from './styles.module.css';

const STEPS = [
  { phase: 'cache', label: '读取检测缓存' },
  { phase: 'detect', label: 'SAM 3 补充检测' },
  { phase: 'review', label: 'VLM 视觉复核' },
];

function StepIcon({ state }: { state: 'done' | 'active' | 'waiting' }) {
  if (state === 'waiting') return <span aria-hidden='true' className={styles.waiting} />;
  return (
    <svg
      aria-hidden='true'
      width='16'
      height='16'
      viewBox='0 0 20 20'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.8'
      strokeLinecap='round'
      className={state === 'done' ? styles.done : styles.active}
    >
      {state === 'done' ? (
        <>
          <circle cx='10' cy='10' r='8' />
          <path d='m6.5 10 2.5 2.5 4.5-5' />
        </>
      ) : (
        <path d='M10 1v3m6.36-.36-2.12 2.12M19 10h-3m.36 6.36-2.12-2.12M10 19v-3m-6.36.36 2.12-2.12M1 10h3' />
      )}
    </svg>
  );
}

export function AuditProgress({ job, task, stopButton }: AuditProgressProps) {
  const batch = job.auditProgress;
  const current = STEPS.findIndex((step) => step.phase === batch?.phase);
  let title = task;
  let detail = '';
  if (batch && job.auditStage) {
    title = `正在${job.auditStage}`;
    detail = `本批 ${batch.batchSize} 张`;
    if (batch.phase === 'detect' && batch.detectTotal) {
      detail = `本批检测 ${batch.detected} / ${batch.detectTotal}`;
    }
    if (batch.phase === 'review') {
      detail = `本批复核 ${batch.reviewed} / ${batch.batchSize}`;
    }
  }

  return (
    <div className={styles.panel}>
      <section className={styles.card} role='status' aria-label='标签检查进度'>
        <div className={styles.row}>
          <strong>
            <StepIcon state='active' />
            {job.stopping ? '正在停止检查' : title}
          </strong>
          {batch && (
            <span>
              第 {batch.batch} / {batch.batches} 批
            </span>
          )}
        </div>
        <progress aria-label='标签检查总进度' max={Math.max(job.total, 1)} value={job.done} />
        <div className={styles.row}>
          <span>
            标签检查已完成 {job.done} / {job.total}
            {!!job.failedCount && ` · 失败 ${job.failedCount}`}
          </span>
          {detail && <span>{detail}</span>}
        </div>
        {batch && (
          <ol>
            {STEPS.map(({ phase, label }, index) => (
              <li key={phase}>
                <StepIcon state={index < current ? 'done' : index === current ? 'active' : 'waiting'} />
                {label}
                {phase === 'detect' && batch.phase === 'review' && !batch.detectTotal && (
                  <span>已命中缓存，跳过</span>
                )}
                {phase === 'review' && job.auditFeature && <span>「{job.auditFeature.name}」</span>}
              </li>
            ))}
          </ol>
        )}
      </section>
      {stopButton}
    </div>
  );
}
