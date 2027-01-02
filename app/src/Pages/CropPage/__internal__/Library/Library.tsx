import { revealReviewImage } from '../../../../review/useReviewKeys';
import { imageUrl } from '../../../../review/utils';
import { matchesCropFilter } from '../../../../review/useTags';
import styles from './styles.module.css';
import { useReviewContext } from '../../../../review/context';
import { useEffect, useRef, useState } from 'react';
import { DatasetFilters } from '../../../../components/DatasetFilters';

interface SourceThumbnailProps {
  url: string;
  name: string;
}

function SourceThumbnail({ url, name }: SourceThumbnailProps) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed || attempt !== 0) return;
    const timer = window.setTimeout(() => {
      setFailed(false);
      setAttempt(1);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [failed, attempt]);
  if (failed && attempt > 0)
    return (
      <button
        type='button'
        className={styles.retry}
        title='缩略图加载失败，点击重试'
        aria-label={`重试缩略图 ${name}`}
        onClick={() => {
          setFailed(false);
          setAttempt(attempt + 1);
        }}
      >
        重试
      </button>
    );
  return (
    <img
      loading='lazy'
      decoding='async'
      src={attempt ? `${url}&retry=${attempt}` : url}
      alt=''
      onError={() => setFailed(true)}
    />
  );
}

export function Library() {
  const v = useReviewContext();
  async function handleCopy(name: string) {
    try {
      await navigator.clipboard.writeText(name);
      v.showToast('已复制文件名', 'success');
    } catch {
      v.showToast('复制失败，请检查剪贴板权限', 'error');
    }
  }
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (v.stage === 'crop') revealReviewImage(ref.current?.querySelector('button.active'));
  }, [v.reviewAdvance, v.source?.id, v.stage]);
  return (
    <aside ref={ref} className='libraryPanel' aria-label='图片筛选和列表'>
      {v.stage !== 'tag' ? (
        <DatasetFilters search={v.fields.search} onSearchChange={(value) => v.handleField('search', value)} />
      ) : null}

      <section id='cropLibrary' className='sourcePanel' hidden={v.stage === 'tag'}>
        <div className={styles.filters} role='group' aria-label='审核状态'>
          {Object.entries({ all: '全部', pending: '待审核', complete: '无待审', error: '异常' }).map(
            ([value, label]) => (
              <button
                key={value}
                disabled={v.busy}
                aria-pressed={v.fields.cropStatus === value}
                onClick={() => v.handleField('cropStatus', value)}
              >
                {label} {v.tags.searched.filter((s) => matchesCropFilter(s, value)).length}
              </button>
            ),
          )}
          {v.state?.config.crop_mode !== 'prepared' && (
            <button
              className={styles.undetected}
              type='button'
              disabled={v.busy}
              aria-pressed={v.undetectedOnly}
              title='当前底图未成功执行过主体识别。已识别但未生成裁框的图片不在此列。'
              onClick={() => v.handleField('cropStatus', 'undetected')}
            >
              未识别 {v.tags.searched.filter((s) => s.undetected).length} · 仅对筛选结果超分和识别
            </button>
          )}
        </div>
        <div className='sourceHeading'>
          <strong>图片列表</strong>
          <span id='sourceProgress'>{`${v.tags.filteredSources.filter((s) => !s.error && !s.candidates.some((c) => c.status === 'pending')).length} / ${v.tags.filteredSources.length} 张无待审裁框`}</span>
        </div>
        <div id='sources' aria-label='源图片'>
          {v.tags.filteredSources.map((s, index) => {
            const pending = s.candidates.filter((c) => c.status === 'pending').length;
            const thumbnailUrl = imageUrl(s, 'thumbnail', s.prepare_key ?? v.state!.updated_at);
            return (
              <div key={s.id} className={styles.item}>
                <button
                  data-review-image=''
                  aria-current={s.id === v.source?.id}
                  title={s.relative}
                  className={s.id === v.source?.id ? 'active' : ''}
                  disabled={v.busy}
                  onClick={() => {
                    if (s.id === v.source?.id) return;
                    v.guardDraft(() => {
                      v.setSourceId(s.id);
                      v.restoreDraft(s);
                    });
                  }}
                >
                  <span />
                  <span className={styles.text}>
                    <span className='sourceTitle'>
                      <span className='sourceIndex'>{index + 1}</span>
                      <span className='sourceName'>{s.relative}</span>
                    </span>
                    <span className={`sourceMeta${!pending && !s.error ? ' complete' : ''}`}>
                      {s.error
                        ? '处理失败'
                        : `${pending ? `待审 ${pending} 个裁框` : '无待审裁框'} · ${s.scale}×`}
                    </span>
                  </span>
                </button>
                {s.working && <SourceThumbnail key={thumbnailUrl} url={thumbnailUrl} name={s.relative} />}
                <button
                  className={styles.copy}
                  aria-label={`复制文件名 ${s.relative}`}
                  title='复制文件名'
                  onClick={() => void handleCopy(s.relative.split(/[\\/]/).pop()!)}
                >
                  <svg
                    width='15'
                    height='15'
                    viewBox='0 0 24 24'
                    stroke='currentColor'
                    fill='none'
                    strokeWidth='2'
                    aria-hidden='true'
                  >
                    <rect x='8' y='8' width='13' height='13' rx='2' />
                    <path d='M16 5V3H3v13h2' />
                  </svg>
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </aside>
  );
}
