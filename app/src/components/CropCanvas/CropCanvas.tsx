import { createPortal } from 'react-dom';
import { useReviewKeys } from '../../review/useReviewKeys';
import { useImageViewport } from '../useImageViewport';
import styles from './styles.module.css';
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { Box } from '../../api/types';
import type { CropCanvasProps, CropDrag } from './types';

const IMAGE_PADDING_RATIO = 0.04;

export function CropCanvas({
  toolsHost,
  image,
  box,
  disabled,
  visible,
  onChange,
  onPreview,
}: CropCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewport = useImageViewport();
  const { stageRef } = viewport;
  const [space, setSpace] = useState(false);
  const [cursor, setCursor] = useState('crosshair');
  const [past, setPast] = useState<(Box | null)[]>([]);
  const [future, setFuture] = useState<Box[]>([]);
  function handleUndo() {
    if (!past.length || !box || dragRef.current) return;
    setFuture([...future, box]);
    onChange(past[past.length - 1]);
    setPast(past.slice(0, -1));
  }
  function handleRedo() {
    if (!future.length || dragRef.current) return;
    setPast([...past, box]);
    onChange(future[future.length - 1]);
    setFuture(future.slice(0, -1));
  }
  const previewOnRelease = useRef(false);
  useReviewKeys(visible && !!image, {
    canPan: () => !!stageRef.current?.matches(':hover'),
    undo: disabled ? undefined : handleUndo,
    redo: disabled ? undefined : handleRedo,
    preview: () => {
      if (dragRef.current) return;
      previewOnRelease.current = true;
      setSpace(true);
    },
  });
  useEffect(() => {
    if (!visible) {
      previewOnRelease.current = false;
      setSpace(false);
      setPast([]);
      setFuture([]);
      return;
    }
    function handleBlur() {
      previewOnRelease.current = false;
      setSpace(false);
    }
    function handleRelease(event: KeyboardEvent) {
      if (event.code !== 'Space' && event.key !== ' ') return;
      const preview = previewOnRelease.current;
      handleBlur();
      if (preview && !document.querySelector('dialog[open]')) onPreview();
    }
    function handleDrag(event: KeyboardEvent) {
      if (event.key === 'Escape' && space) {
        handleBlur();
        event.preventDefault();
        return;
      }
      if (!dragRef.current) return;
      if (event.key === 'Escape') handleCancel();
      if (
        ['Escape', 'Enter', 'ArrowLeft', 'ArrowRight', ' '].includes(event.key) ||
        (event.ctrlKey && event.key.toLowerCase() === 's')
      )
        event.preventDefault();
    }
    window.addEventListener('keydown', handleDrag, true);
    window.addEventListener('keyup', handleRelease);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleDrag, true);
      window.removeEventListener('keyup', handleRelease);
      window.removeEventListener('blur', handleBlur);
    };
  }, [visible, onPreview, space]);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const imagePaddingRef = useRef(0);
  const dragRef = useRef<CropDrag | null>(null);
  const boxRef = useRef(box);
  boxRef.current = box;
  function draw() {
    if (!visible) return;
    const canvas = canvasRef.current!,
      ctx = canvas.getContext('2d')!,
      img = imageRef.current;
    if (!img) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const padding = imagePaddingRef.current;
    ctx.drawImage(img, padding, padding);
    const current = boxRef.current;
    if (!current) return;
    ctx.save();
    ctx.translate(padding, padding);
    const [x0, y0, x1, y1] = current,
      scale = canvas.width / Math.max(canvas.getBoundingClientRect().width, 1);
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.beginPath();
    ctx.rect(0, 0, img.width, img.height);
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.fill('evenodd');
    ctx.strokeStyle = '#ffffff';
    ctx.shadowColor = '#000000';
    ctx.shadowBlur = 2 * scale;
    ctx.lineWidth = 2 * scale;
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.fillStyle = '#ffffff';
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ].forEach(([x, y]) => ctx.fillRect(x - 4 * scale, y - 4 * scale, 8 * scale, 8 * scale));
    ctx.restore();
  }
  function fitCanvas() {
    if (!visible || !imageRef.current) return;
    const canvas = canvasRef.current!,
      stage = stageRef.current!;
    const ratio = Math.min(stage.clientWidth / canvas.width, stage.clientHeight / canvas.height);
    canvas.style.width = `${Math.max(1, Math.floor(canvas.width * ratio))}px`;
    canvas.style.height = `${Math.max(1, Math.floor(canvas.height * ratio))}px`;
    draw();
  }
  useEffect(() => {
    const canvas = canvasRef.current!;
    viewport.contentRef.current = canvas;
    viewport.reset();
    setPast([]);
    setFuture([]);
    imageRef.current = null;
    imagePaddingRef.current = 0;
    dragRef.current = null;
  }, [image]);
  useEffect(() => {
    if (!visible || imageRef.current) return;
    const canvas = canvasRef.current!;
    canvas.getContext('2d')!.clearRect(0, 0, canvas.width, canvas.height);
    if (!image) return;
    const img = new Image();
    img.onload = () => {
      imageRef.current = img;
      const padding = Math.ceil(Math.max(img.width, img.height) * IMAGE_PADDING_RATIO);
      imagePaddingRef.current = padding;
      canvas.width = img.width + padding * 2;
      canvas.height = img.height + padding * 2;
      fitCanvas();
    };
    img.src = image;
    return () => {
      img.onload = null;
      if (!img.complete) img.removeAttribute('src');
    };
  }, [image, visible]);
  useEffect(() => {
    if (!visible) return;
    const observer = new ResizeObserver(fitCanvas);
    observer.observe(stageRef.current!);
    return () => observer.disconnect();
  }, [visible]);
  useEffect(draw, [box, viewport.zoom]);
  function point(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!,
      r = canvas.getBoundingClientRect();
    return [
      ((event.clientX - r.left) * canvas.width) / r.width - imagePaddingRef.current,
      ((event.clientY - r.top) * canvas.height) / r.height - imagePaddingRef.current,
    ];
  }
  function hitTest(p: number[]) {
    const canvas = canvasRef.current!,
      tolerance = (12 * canvas.width) / canvas.getBoundingClientRect().width;
    const corner = box
      ? [
          [box[0], box[1]],
          [box[2], box[1]],
          [box[2], box[3]],
          [box[0], box[3]],
        ].findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < tolerance)
      : -1;
    const moving = box && p[0] > box[0] && p[0] < box[2] && p[1] > box[1] && p[1] < box[3];
    const mode = corner >= 0 ? 'corner' : moving ? 'move' : 'new';
    const cursor = corner >= 0 ? (corner % 2 ? 'nesw-resize' : 'nwse-resize') : moving ? 'move' : 'crosshair';
    return { mode, corner, cursor, moving };
  }
  function handlePointerDown(event: PointerEvent<HTMLCanvasElement>) {
    const img = imageRef.current;
    if (disabled || space || !img || event.button !== 0) return;
    const canvas = canvasRef.current!,
      p = point(event);
    const { mode, corner, cursor, moving } = hitTest(p);
    setCursor(cursor);
    dragRef.current = {
      p: moving ? p : p.map((v, i) => Math.max(0, Math.min(v, i === 0 ? img.width : img.height))),
      before: box && [...box],
      mode,
      corner,
    };
    canvas.setPointerCapture(event.pointerId);
  }
  function handlePointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    const img = imageRef.current;
    if (!img || disabled) return;
    if (!drag) {
      setCursor(hitTest(point(event)).cursor);
      return;
    }
    const p = point(event).map((v, i) => Math.max(0, Math.min(v, i === 0 ? img.width : img.height)));
    let next: Box;
    if (drag.mode === 'new')
      next = [
        Math.min(p[0], drag.p[0]),
        Math.min(p[1], drag.p[1]),
        Math.max(p[0], drag.p[0]),
        Math.max(p[1], drag.p[1]),
      ];
    else if (drag.mode === 'move') {
      const b = drag.before!,
        dx = Math.max(-b[0], Math.min(p[0] - drag.p[0], img.width - b[2])),
        dy = Math.max(-b[1], Math.min(p[1] - drag.p[1], img.height - b[3]));
      next = [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
    } else {
      next = [...drag.before!];
      next[[0, 2, 2, 0][drag.corner]] = p[0];
      next[[1, 1, 3, 3][drag.corner]] = p[1];
    }
    boxRef.current = next;
    onChange(next);
  }
  function handlePointerUp() {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    const b = boxRef.current;
    if (!b) return;
    const next = [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])].map(
      Math.round,
    ) as Box;
    if (next.some((value, i) => value !== drag.before?.[i])) {
      setPast((previous) => [...previous.slice(-49), drag.before]);
      setFuture([]);
    }
    onChange(next);
  }
  function handleCancel() {
    if (dragRef.current) onChange(dragRef.current.before);
    dragRef.current = null;
  }
  return (
    <>
      {toolsHost &&
        createPortal(
          <div className={styles.tools}>
            <button onClick={viewport.reset}>适应窗口</button>
            <button title='撤销选框（Ctrl + Z）' disabled={disabled || !past.length} onClick={handleUndo}>
              撤销选框
            </button>
            <button
              title='重做选框（Ctrl + Shift + Z）'
              disabled={disabled || !future.length}
              onClick={handleRedo}
            >
              重做选框
            </button>
          </div>,
          toolsHost,
        )}
      <div
        id='canvasStage'
        ref={stageRef}
        style={{ cursor: viewport.panning ? 'grabbing' : space ? 'grab' : 'default' }}
        onPointerDown={(e) => {
          if (space && imageRef.current) {
            previewOnRelease.current = false;
            viewport.handlePanStart(e);
          }
        }}
        onPointerMove={viewport.handlePanMove}
        onLostPointerCapture={viewport.handlePanEnd}
      >
        <canvas
          style={{
            transform: viewport.transform,
            cursor: space || viewport.panning || disabled ? 'inherit' : cursor,
          }}
          onPointerCancel={handleCancel}
          id='canvas'
          ref={canvasRef}
          aria-label='工作图裁框编辑器'
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        />
      </div>
    </>
  );
}
