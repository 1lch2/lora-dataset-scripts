import { useEffect, useRef, useState } from 'react';
import { NavigationIcon } from '../NavigationIcon';
import { useImageViewport } from '../useImageViewport';
import styles from './styles.module.css';
import type { PreviewDialogProps } from './types';

const NO_IMAGES: string[] = [];

export function PreviewDialog({
  image,
  images = NO_IMAGES,
  alt,
  sidebar,
  onDownload,
  onClose,
}: PreviewDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [position, setPosition] = useState<number>();
  const index = position ?? images.indexOf(image);
  const source = position === undefined ? image : images[position];
  const viewport = useImageViewport();
  useEffect(() => {
    const stage = viewport.stageRef.current!;
    function fit() {
      const photo = stage.querySelector('img');
      if (!photo?.naturalWidth || !stage.clientWidth) return;
      const ratio = Math.min(
        stage.clientWidth / photo.naturalWidth,
        stage.clientHeight / photo.naturalHeight,
      );
      setSize({ width: photo.naturalWidth * ratio, height: photo.naturalHeight * ratio });
    }
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    stage.addEventListener('load', fit, true);
    return () => {
      observer.disconnect();
      stage.removeEventListener('load', fit, true);
    };
  }, []);
  useEffect(() => {
    ref.current!.showModal();
  }, []);
  useEffect(() => {
    setPosition(undefined);
    viewport.reset();
  }, [image, images]);
  function handleStep(delta: number) {
    const next = index + delta;
    if (next < 0 || next >= images.length) return;
    setPosition(next);
    viewport.reset();
  }
  return (
    <dialog
      id='preview'
      className={styles.dialog}
      ref={ref}
      aria-label={alt}
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        handleStep(event.key === 'ArrowRight' ? 1 : -1);
      }}
    >
      <div className={styles.bar}>
        {images.length > 1 && (
          <>
            <button disabled={index === 0} onClick={() => handleStep(-1)}>
              ← 上一张
            </button>
            <button disabled={index === images.length - 1} onClick={() => handleStep(1)}>
              下一张 →
            </button>
          </>
        )}
        <span>滚轮缩放 · 拖动平移 · 双击切换适应 / 原始比例</span>
        {onDownload && (
          <button className='withIcon' disabled={!image} onClick={onDownload}>
            <NavigationIcon name='fileDownload' />
            下载原图
          </button>
        )}
        <button id='closePreview' onClick={onClose}>
          关闭
        </button>
      </div>
      {sidebar && <aside className={styles.sidebar}>{sidebar}</aside>}
      <div
        ref={viewport.stageRef}
        className={styles.stage}
        style={{ cursor: viewport.panning ? 'grabbing' : 'grab' }}
        onDoubleClick={(e) => {
          const photo = e.currentTarget.querySelector('img');
          if (photo?.naturalWidth) viewport.toggleOriginal(photo.naturalWidth);
        }}
        onPointerDown={source ? viewport.handlePanStart : undefined}
        onPointerMove={viewport.handlePanMove}
        onLostPointerCapture={viewport.handlePanEnd}
      >
        {!source && <span role='status'>正在加载原图…</span>}
        <img
          key={source}
          hidden={!source}
          ref={(node) => {
            viewport.contentRef.current = node;
          }}
          draggable={false}
          alt={alt}
          src={source || undefined}
          style={{ ...size, transform: viewport.transform }}
        />
      </div>
    </dialog>
  );
}
