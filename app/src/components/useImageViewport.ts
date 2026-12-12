import { useState, useEffect, useRef, type PointerEvent } from 'react';

const FIT = { zoom: 1, x: 0, y: 0 };

export function useImageViewport() {
  const stageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(FIT);
  const pan = useRef<{ x: number; y: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const contentRef = useRef<HTMLElement | null>(null);

  function reset() {
    pan.current = null;
    setPanning(false);
    setView(FIT);
  }
  function constrain(zoom: number, x: number, y: number) {
    const stage = stageRef.current!,
      content = contentRef.current!;
    const limit = (offset: number, size: number) => {
      const max = Math.max(0, size / 2);
      return Math.min(max, Math.max(-max, offset));
    };
    return {
      zoom,
      x: limit(x, content.offsetWidth * zoom - stage.clientWidth),
      y: limit(y, content.offsetHeight * zoom - stage.clientHeight),
    };
  }
  useEffect(() => {
    const stage = stageRef.current!;
    function handleWheel(event: WheelEvent) {
      event.preventDefault();
      if (!contentRef.current?.offsetWidth || pan.current || event.buttons) return;
      const rect = stage.getBoundingClientRect();
      const x = event.clientX - rect.left - rect.width / 2,
        y = event.clientY - rect.top - rect.height / 2;
      setView((previous) => {
        const zoom = Math.max(1, Math.min(32, previous.zoom * Math.pow(1.2, -Math.sign(event.deltaY))));
        const ratio = zoom / previous.zoom;
        return constrain(zoom, x - (x - previous.x) * ratio, y - (y - previous.y) * ratio);
      });
    }
    stage.addEventListener('wheel', handleWheel, { passive: false });
    const observer = new ResizeObserver(reset);
    observer.observe(stage);
    return () => {
      observer.disconnect();
      stage.removeEventListener('wheel', handleWheel);
    };
  }, []);
  function handlePanStart(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pan.current = { x: event.clientX - view.x, y: event.clientY - view.y };
    setPanning(true);
  }
  function handlePanMove(event: PointerEvent<HTMLElement>) {
    if (!pan.current) return;
    setView(constrain(view.zoom, event.clientX - pan.current.x, event.clientY - pan.current.y));
  }
  function handlePanEnd() {
    pan.current = null;
    setPanning(false);
  }
  function toggleOriginal(width: number) {
    if (!contentRef.current?.offsetWidth) return;
    if (view.zoom !== 1) return reset();
    setView({ zoom: width / contentRef.current.getBoundingClientRect().width, x: 0, y: 0 });
  }
  return {
    stageRef,
    contentRef,
    reset,
    toggleOriginal,
    panning,
    handlePanStart,
    handlePanMove,
    handlePanEnd,
    zoom: view.zoom,
    transform: `translate(${view.x}px,${view.y}px) scale(${view.zoom})`,
  };
}
