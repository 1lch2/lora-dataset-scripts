import { useState } from 'react';
import formStyles from '../../../../components/FormControls/styles.module.css';
import type { DownloadTask } from '../../types';
import type { TaskListProps } from './types';
import styles from './styles.module.css';

const STATUS = {
  pending: '待执行',
  running: '执行中',
  stopping: '正在停止',
  stopped: '已停止',
  completed: '已完成',
  failed: '失败',
};

function scopeLabel(task: DownloadTask) {
  if (task.mode === 'selected') return `勾选 ${task.ids.length} 张`;
  if (task.mode === 'count') return `前 ${task.count} 张`;
  if (task.excludedIds.length) return `所有页 · 排除 ${task.excludedIds.length} 张`;
  return '全部结果';
}

function duration(seconds: number) {
  const total = Math.ceil(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours) return `${hours} 小时 ${minutes} 分`;
  if (minutes) return `${minutes} 分 ${total % 60} 秒`;
  return `${total} 秒`;
}

function progressLabel(task: DownloadTask) {
  if (task.stage === 'search') {
    if (task.mode === 'selected') return `正在核对 ${task.ids.length} 张原图`;
    return `已匹配 ${task.total} 张`;
  }
  if (!task.total) return task.status === 'completed' ? '无匹配图片' : '—';
  return `${task.done} / ${task.total}`;
}

function TaskProgress({ task }: { task: DownloadTask }) {
  const searching = task.stage === 'search';
  const running = task.status === 'running';
  if (!searching && !task.total) {
    return (
      <p>
        已用时 {duration(task.elapsed)} · {task.status === 'completed' ? '无匹配图片' : '未开始下载'}
      </p>
    );
  }
  const progress = task.total ? Math.floor((task.done / task.total) * 100) : 0;
  const searchLabel = task.mode === 'selected' ? '核对勾选的原图' : '搜索并筛选';

  return (
    <section className={styles.progress} aria-label='下载进度'>
      <div className={styles.row}>
        <strong>{searching ? searchLabel : '下载进度'}</strong>
        <span>{searching ? progressLabel(task) : `${task.done} / ${task.total} 张`}</span>
      </div>
      <progress
        aria-label='任务总进度'
        max={Math.max(task.total, 1)}
        value={searching ? undefined : task.done}
      />
      <div className={styles.row} role='status'>
        <span>已用时 {duration(task.elapsed)}</span>
        {running && <strong>预计剩余 {task.eta === null ? '估算中…' : duration(task.eta)}</strong>}
      </div>
      <ol className={styles.steps}>
        <li className={styles.row}>
          <span>1. {searchLabel}</span>
          <strong>{searching ? '进行中' : `共 ${task.total} 张`}</strong>
        </li>
        <li className={styles.row}>
          <span>2. 下载并保存</span>
          <strong>{searching ? '等待中' : `${progress}%`}</strong>
        </li>
      </ol>
      <div className={styles.totals}>
        <span>
          已下载 <strong>{task.downloaded}</strong>
        </span>
        <span>
          跳过 <strong>{task.skipped}</strong>
        </span>
        <span>
          失败 <strong>{task.failed}</strong>
        </span>
      </div>
    </section>
  );
}

export function TaskList({ tasks, pending, onAction }: TaskListProps) {
  const [selectedId, setSelectedId] = useState<string>();
  const running = tasks.find((item) => item.status === 'running' || item.status === 'stopping');
  const task = tasks.find((item) => item.id === selectedId) ?? running ?? tasks[0];
  if (!task) {
    return <p className={styles.empty}>暂无下载任务，请先搜索图片并提交任务。</p>;
  }
  const active = running?.id === task.id;
  const retry = task.status === 'failed' || task.status === 'stopped';
  const output = ['原图', task.saveTags && '标签 TXT', task.saveJson && '元数据 JSON']
    .filter(Boolean)
    .join('、');

  return (
    <div className={styles.layout}>
      <section className={styles.list} aria-label='下载任务列表'>
        <div className={styles.columns}>
          <span>搜索条件与保存目录 · {tasks.length} 个任务</span>
          <span>下载范围</span>
          <span>处理进度</span>
          <span>状态</span>
        </div>
        {tasks.map((item) => (
          <button
            key={item.id}
            type='button'
            className={styles.columns}
            aria-pressed={item.id === task.id}
            onClick={() => setSelectedId(item.id)}
          >
            <span className={styles.summary}>
              <strong title={item.query}>{item.query}</strong>
              <span title={item.directory}>{item.directory}</span>
            </span>
            <span>{scopeLabel(item)}</span>
            <span>{progressLabel(item)}</span>
            <strong>{STATUS[item.status]}</strong>
          </button>
        ))}
      </section>
      <aside className={styles.details} aria-label='任务详情' key={task.id}>
        <div className={styles.row}>
          <h3 className={formStyles.fieldTitle}>任务详情 · {STATUS[task.status]}</h3>
          {active && (
            <button
              type='button'
              className={formStyles.control}
              disabled={pending || task.status === 'stopping'}
              onClick={() => onAction('stop', task.id)}
            >
              {task.status === 'stopping' ? '正在停止…' : '停止任务'}
            </button>
          )}
          {(task.status === 'pending' || retry) && (
            <button
              type='button'
              className={`primary ${formStyles.control}`}
              disabled={pending || !!running}
              onClick={() => {
                setSelectedId(task.id);
                onAction('start', task.id);
              }}
            >
              {retry ? '重新执行' : '执行任务'}
            </button>
          )}
        </div>
        {!active && running && task.status !== 'completed' && (
          <p>其他任务正在执行，结束后可手动执行此任务。</p>
        )}
        {task.status !== 'pending' && <TaskProgress task={task} />}
        <dl className={styles.facts}>
          <dt>搜索条件</dt>
          <dd>{task.query}</dd>
          <dt>下载范围</dt>
          <dd>{scopeLabel(task)}</dd>
          <dt>保存目录</dt>
          <dd>{task.directory}</dd>
          <dt>保存内容</dt>
          <dd>{output}</dd>
        </dl>
        {task.errors.length > 0 && (
          <section>
            <h3>错误详情 · {task.errors.length} 条</h3>
            <ol className={styles.errors}>
              {task.errors.map((message, index) => (
                <li key={index}>{message}</li>
              ))}
            </ol>
          </section>
        )}
      </aside>
    </div>
  );
}
