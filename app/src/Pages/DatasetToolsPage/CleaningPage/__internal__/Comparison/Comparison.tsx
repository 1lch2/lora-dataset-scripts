import { useRef, useState, type PointerEvent, type WheelEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { request } from '../../../../../api/client';
import formStyles from '../../../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../../../components/NavigationIcon';
import type { ComparisonProps, Difference } from './types';
import styles from './styles.module.css';

const FIT = { zoom: 1, x: 0.5, y: 0.5 };

function constrain(zoom: number, x: number, y: number) {
  const margin = 0.5 / Math.max(1, zoom);
  const clamp = (v: number) => Math.min(1 - margin, Math.max(margin, v));
  return { zoom, x: clamp(x), y: clamp(y) };
}

export function Comparison({ jobId, left, right }: ComparisonProps) {
  return <Pair key={`${jobId}-${left.id}-${right.id}`} jobId={jobId} left={left} right={right} />;
}

function Pair({ jobId, left, right }: ComparisonProps) {
  const [heat, setHeat] = useState(false);
  const [view, setView] = useState(FIT);
  const [failed, setFailed] = useState(false);
  const pan = useRef<{ x: number; y: number } | null>(null);
  const first = useRef<HTMLImageElement>(null);
  const diff = useQuery({
    queryKey: ['cleaning-diff', jobId, left.id, right.id],
    queryFn: () => request<Difference>(`/api/cleaning/diff?id=${jobId}&a=${left.id}&b=${right.id}`),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const peak = diff.data;
  const panes = [left, right].map((item, i) => ({
    title: i ? 'B' : 'A',
    name: item.path,
    width: item.width,
    height: item.height,
    src: `/api/cleaning/image?id=${jobId}&index=${item.id}`,
  }));
  if (heat && peak)
    panes.push({ title: '差异图', name: '越亮表示差异越大', src: peak.image, width: 0, height: 0 });

  // 用各自画面内的相对位置同步视图，便于对照不同分辨率的同一处细节。
  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    const rect = event.currentTarget.querySelector('img')!.getBoundingClientRect();
    if (!rect.width || !rect.height || pan.current) return;
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const zoom = Math.max(1, Math.min(32, view.zoom * (event.deltaY < 0 ? 1.25 : 0.8)));
    const ratio = view.zoom / zoom;
    setView(constrain(zoom, x + (view.x - x) * ratio, y + (view.y - y) * ratio));
  }

  function handleDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || view.zoom <= 1) return;
    pan.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleMove(event: PointerEvent<HTMLDivElement>) {
    if (!pan.current) return;
    const rect = event.currentTarget.querySelector('img')!.getBoundingClientRect();
    const dx = (pan.current.x - event.clientX) / rect.width;
    const dy = (pan.current.y - event.clientY) / rect.height;
    pan.current = { x: event.clientX, y: event.clientY };
    setView((last) => constrain(last.zoom, last.x + dx, last.y + dy));
  }

  function handleOriginal() {
    if (!first.current?.offsetWidth) return;
    setView(constrain(left.width / first.current.offsetWidth, view.x, view.y));
  }

  return (
    <section aria-label='差分对比' className={styles.comparison}>
      <div className={styles.toolbar}>
        <div className={formStyles.segmented} role='group' aria-label='对比模式'>
          <button type='button' className='withIcon' aria-pressed={!heat} onClick={() => setHeat(false)}>
            <NavigationIcon name='layers' />
            并排对比
          </button>
          <button
            type='button'
            className='withIcon'
            aria-pressed={heat}
            disabled={!peak}
            onClick={() => setHeat(true)}
          >
            <NavigationIcon name='eye' />
            显示差异图
          </button>
        </div>
        <div className={styles.actions}>
          <span>{view.zoom.toFixed(1)}×</span>
          <button type='button' className='withIcon' onClick={() => setView(FIT)}>
            <NavigationIcon name='expand' />
            适应窗口
          </button>
          <button type='button' className='withIcon' title='按 A 图原始像素同步显示' onClick={handleOriginal}>
            <NavigationIcon name='image' />A 原始尺寸
          </button>
          <button
            type='button'
            className='withIcon'
            disabled={!peak?.peak}
            onClick={() => peak && setView(constrain(4, peak.x, peak.y))}
          >
            <NavigationIcon name='search' />
            定位差异
          </button>
        </div>
      </div>
      <div className={styles.panes}>
        {panes.map(({ title, name, width, height, src }, index) => (
          <div key={title} className={styles.pane}>
            <div className={styles.caption}>
              <strong>{title}</strong>
              <span title={name}>{name}</span>
              {width > 0 && (
                <small>
                  {width} × {height}
                </small>
              )}
            </div>
            <div
              className={styles.stage}
              data-zoomed={view.zoom > 1}
              onPointerDown={handleDown}
              onPointerMove={handleMove}
              onLostPointerCapture={() => {
                pan.current = null;
              }}
              onDoubleClick={() => setView(FIT)}
              onWheel={handleWheel}
            >
              <img
                ref={index === 0 ? first : undefined}
                draggable={false}
                alt={name}
                src={src}
                onError={() => setFailed(true)}
                style={{
                  width: `min(100cqw, calc(100cqh * ${width ? width / height : left.width / left.height}))`,
                  transform: `scale(${view.zoom}) translate(${(0.5 - view.x) * 100}%, ${(0.5 - view.y) * 100}%)`,
                }}
              />
            </div>
          </div>
        ))}
      </div>
      <div className={styles.foot}>
        {failed || diff.error ? (
          <strong role='alert'>{diff.error?.message || '无法读取图片，请重新扫描'}</strong>
        ) : (
          <span>
            {peak ? `平均差异 ${peak.mean.toFixed(2)} · 局部峰值 ${peak.peak.toFixed(2)}` : '正在计算差异…'}
          </span>
        )}
        <span>滚轮同步缩放 · 拖动平移 · 双击复位</span>
      </div>
    </section>
  );
}
