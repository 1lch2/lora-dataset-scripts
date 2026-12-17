import { useEffect } from 'react';

interface ReviewKeys {
  save?: (advance: boolean) => void;
  step?: (direction: -1 | 1) => void;
  accept?: () => void;
  cancel?: () => void;
  preview?: () => void;
  canPan?: () => boolean;
  undo?: () => void;
  redo?: () => void;
}

/** 只接管活动工作区的快捷键，保留文本编辑、按钮激活和弹窗的原生操作。 */
export function useReviewKeys(enabled: boolean, keys: ReviewKeys) {
  useEffect(() => {
    if (!enabled) return;
    function handleKey(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.metaKey ||
        document.querySelector('dialog[open], [role="listbox"]:not([data-tag-suggestions])')
      )
        return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const key = event.key.toLowerCase();
      const save = event.ctrlKey && !event.shiftKey && (key === 's' || key === 'enter');
      if (
        target.isContentEditable ||
        target.closest('input, textarea, select, [role="combobox"], [role="slider"]')
      ) {
        if (!save || target.id !== 'singleCaption') return;
      }
      let action: (() => void) | undefined;
      if (save && keys.save) action = () => keys.save?.(key === 'enter');
      else if (event.ctrlKey && key === 'z') action = event.shiftKey ? keys.redo : keys.undo;
      else if (!event.ctrlKey && !event.shiftKey) {
        if (key === 'escape') action = keys.cancel;
        else if (key === 'arrowleft' || key === 'arrowright') {
          if (target.closest('[role="tablist"], [role="radiogroup"]') || !keys.step) return;
          action = () => keys.step?.(key === 'arrowleft' ? -1 : 1);
        } else if (
          !target.closest('button, a, summary, [role="button"]') ||
          target.closest('[data-review-image]') ||
          (key === ' ' && keys.canPan?.())
        ) {
          if (key === 'enter' && !target.matches('[aria-current="false"]')) action = keys.accept;
          if (key === ' ') action = keys.preview;
        }
      }
      if (!action) return;
      event.preventDefault();
      if (!event.repeat) action();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [enabled, keys]);
}

/** 切图时同步列表焦点，避免下一次按键仍操作旧缩略图。 */
export function revealReviewImage(button?: HTMLButtonElement | null) {
  if (!button) return;
  button.scrollIntoView({ block: 'nearest' });
  if (document.activeElement?.matches('[data-review-image]')) button.focus({ preventScroll: true });
}
