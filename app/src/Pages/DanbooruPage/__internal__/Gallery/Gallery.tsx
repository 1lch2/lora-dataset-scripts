import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getDanbooruOriginal, request } from '../../../../api/client';
import { NavigationIcon } from '../../../../components/NavigationIcon';
import { PreviewDialog } from '../../../../components/PreviewDialog';
import type { Post } from '../../types';
import type { GalleryProps, OriginalAction } from './types';
import styles from './styles.module.css';

const LABELS = { g: '一般', s: '敏感', q: '存疑', e: '露骨' };

function saveOriginal(post: Post, url: string) {
  const link = document.createElement('a');
  link.download = post.filename;
  link.href = url;
  link.click();
}

export function Gallery({ posts, token, searchKey, isSelected, onToggle, onTimeout, onError }: GalleryProps) {
  const grid = useRef<HTMLDivElement>(null);
  const client = useQueryClient();
  const [images, setImages] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [target, setTarget] = useState<OriginalAction>();
  const [previewUrl, setPreviewUrl] = useState('');
  const post = target && posts.includes(target.post) ? target.post : undefined;
  const original = useQuery({
    queryKey: ['danbooru-original', post?.id, post?.md5],
    queryFn: ({ signal }) => getDanbooruOriginal(post!.id, searchKey, token, signal),
    enabled: !!post,
    staleTime: Infinity,
    gcTime: 0,
  });
  useEffect(() => {
    if (!target) return;
    if (!post || original.error) {
      setTarget(undefined);
      if (original.error) onError(original.error);
      return;
    }
    if (!original.data) return;
    const url = URL.createObjectURL(original.data);
    if (target.action === 'download') {
      saveOriginal(post, url);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setTarget(undefined);
      return;
    }
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [post, target, original.data, original.error, onError]);

  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    let cancelled = false;
    let loading = 0;
    const queue = new Set<number>();
    const requested = new Set<number>();
    // 只为可见卡片请求缩略图，避免整页预览占满队列，阻塞用户下一次搜索。
    function loadVisible() {
      while (!cancelled && loading < 2 && queue.size) {
        const index = queue.values().next().value!;
        queue.delete(index);
        requested.add(index);
        const post = posts[index];
        loading++;
        void client
          .fetchQuery({
            queryKey: ['danbooru-preview', post.md5],
            queryFn: () =>
              request<{ image: string }>('/api/danbooru/preview', { id: post.id, searchKey }, token),
            staleTime: Infinity,
            retry: false,
          })
          .then(({ image }) => {
            if (!cancelled) setImages((prev) => ({ ...prev, [post.md5]: image }));
          })
          .catch((reason: Error) => {
            if (cancelled) return;
            setError(reason.message);
            if ('code' in reason && (reason.code === 'timeout' || reason.code === 'rate_limit')) {
              cancelled = true;
              if (reason.code === 'timeout') onTimeout();
            }
          })
          .finally(() => {
            loading--;
            loadVisible();
          });
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.index);
          if (entry.isIntersecting && !requested.has(index)) queue.add(index);
          else queue.delete(index);
        }
        loadVisible();
      },
      { root: element },
    );
    for (const tile of element.children) observer.observe(tile);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [client, posts, retry, token, searchKey, onTimeout]);

  return (
    <>
      {error && (
        <div className={styles.error} role='alert'>
          {error}
          <button
            onClick={() => {
              setError('');
              setRetry((n) => n + 1);
            }}
          >
            重试预览
          </button>
        </div>
      )}
      <div className={styles.grid} ref={grid}>
        {posts.map((post, index) => {
          const checked = isSelected(post.id);
          const downloading = target?.action === 'download' && target.post === post;
          const size = post.image_width + ' × ' + post.image_height;
          const title =
            '#' +
            post.id +
            ' · ' +
            post.file_ext.toUpperCase() +
            ' · 收藏 ' +
            post.fav_count +
            '\n' +
            post.tag_string;
          return (
            <div key={post.id} data-index={index} className={styles.tile}>
              <label title={title}>
                <span className={styles.thumb}>
                  {images[post.md5] ? (
                    <img src={'data:image/jpeg;base64,' + images[post.md5]} alt={'帖子 ' + post.id} />
                  ) : (
                    <span>#{post.id}</span>
                  )}
                  <input
                    type='checkbox'
                    aria-label={'选择帖子 ' + post.id}
                    checked={checked}
                    onChange={() => onToggle(post)}
                  />
                </span>
                <span className={styles.meta}>
                  <span>{size}</span>
                  <span>
                    {LABELS[post.rating]} · {post.score} 分
                  </span>
                </span>
              </label>
              <div className={styles.actions} aria-busy={downloading}>
                {downloading && <span role='status'>下载中…</span>}
                <button
                  type='button'
                  title='下载原图'
                  aria-label={'下载原图 ' + post.id}
                  disabled={!!target}
                  onClick={() => setTarget({ post, action: 'download' })}
                >
                  <NavigationIcon name='fileDownload' />
                </button>
                <button
                  type='button'
                  title='查看原图'
                  aria-label={'查看原图 ' + post.id}
                  disabled={!!target}
                  onClick={() => {
                    setPreviewUrl('');
                    setTarget({ post, action: 'preview' });
                  }}
                >
                  <NavigationIcon name='expand' />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {post && target?.action === 'preview' && (
        <PreviewDialog
          image={previewUrl}
          alt={'Danbooru 原图 ' + post.id}
          onDownload={() => saveOriginal(post, previewUrl)}
          onClose={() => setTarget(undefined)}
        />
      )}
    </>
  );
}
