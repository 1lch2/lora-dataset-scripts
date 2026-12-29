import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import formStyles from '../FormControls/styles.module.css';
import type { SelectProps } from './types';
import styles from './styles.module.css';

const MENU_GAP = 4;
const MENU_MAX_HEIGHT = 240;

export function Select<Value extends string>({
  id,
  value,
  options,
  onChange,
  labelClassName,
  disabled,
  'aria-label': label,
}: SelectProps<Value>) {
  const generatedId = useId();
  const triggerId = id ?? generatedId;
  const menuId = `${triggerId}-options`;
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [popup, setPopup] = useState<{ anchor: DOMRect; container: HTMLElement }>();
  const [activeIndex, setActiveIndex] = useState(0);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selectedLabel = options[selectedIndex]?.label;
  const open = !!popup && !disabled && options.length > 0;

  useEffect(() => {
    if (!popup) return;
    if (!open) {
      setPopup(undefined);
      return;
    }

    function handleOutsidePointer(event: PointerEvent) {
      if (!(event.target instanceof Node)) return;
      if (!trigger.current?.contains(event.target) && !menu.current?.contains(event.target)) {
        setPopup(undefined);
      }
    }

    function handleScroll(event: Event) {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      const bounds = trigger.current?.getBoundingClientRect();
      if (
        event.type === 'scroll' &&
        bounds &&
        popup &&
        Math.abs(bounds.top - popup.anchor.top) < 1 &&
        Math.abs(bounds.left - popup.anchor.left) < 1
      )
        return;
      setPopup(undefined);
    }

    document.addEventListener('pointerdown', handleOutsidePointer, true);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer, true);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
    };
  }, [open, popup]);

  useEffect(() => {
    if (open) menu.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  function handleOpen(index = Math.max(selectedIndex, 0)) {
    const button = trigger.current;
    if (!button || !options.length) return;
    setActiveIndex(index);
    setPopup({
      anchor: button.getBoundingClientRect(),
      container: button.closest('dialog') ?? document.body,
    });
  }

  function handleChoose(index: number) {
    const option = options[index];
    if (option && option.value !== value) onChange(option.value);
    setPopup(undefined);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        const offset = event.key === 'ArrowDown' ? 1 : -1;
        if (open) setActiveIndex((index) => Math.max(0, Math.min(index + offset, options.length - 1)));
        else handleOpen();
        return;
      }
      case 'Home':
      case 'End': {
        event.preventDefault();
        const index = event.key === 'Home' ? 0 : options.length - 1;
        if (open) setActiveIndex(index);
        else handleOpen(index);
        return;
      }
      case 'Enter':
      case ' ':
        if (!open) return;
        event.preventDefault();
        handleChoose(activeIndex);
        return;
      case 'Escape':
        if (!open) return;
        event.preventDefault();
        event.stopPropagation();
        setPopup(undefined);
    }
  }

  const anchor = popup?.anchor;
  const below = anchor ? window.innerHeight - anchor.bottom - MENU_GAP * 2 : 0;
  const above = anchor ? anchor.top - MENU_GAP * 2 : 0;
  const placeAbove = below < Math.min(MENU_MAX_HEIGHT, options.length * 34 + 10) && above > below;
  const viewportWidth = anchor ? document.documentElement.clientWidth : 0;
  const anchorLeft = anchor?.left ?? 0;
  const anchorRight = anchor ? viewportWidth - anchor.right : 0;
  const alignRight = anchorLeft > anchorRight;
  const horizontalInset = Math.max(MENU_GAP, alignRight ? anchorRight : anchorLeft);
  const menuMaxWidth = Math.max(0, viewportWidth - horizontalInset - MENU_GAP);

  return (
    <>
      <button
        ref={trigger}
        id={triggerId}
        type='button'
        role='combobox'
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-activedescendant={open ? `${menuId}-${activeIndex}` : undefined}
        className={`${formStyles.control} ${styles.trigger}`}
        disabled={disabled || !options.length}
        onClick={() => (open ? setPopup(undefined) : handleOpen())}
        onBlur={() => setPopup(undefined)}
        onKeyDown={handleKeyDown}
      >
        <span
          className={labelClassName ? `${styles.value} ${labelClassName}` : styles.value}
          title={selectedLabel}
        >
          {selectedLabel}
        </span>
        <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
          <path
            d='m4 6 4 4 4-4'
            stroke='currentColor'
            strokeWidth='1.4'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
      </button>
      {open && popup && anchor
        ? createPortal(
            <div
              ref={menu}
              id={menuId}
              role='listbox'
              aria-labelledby={triggerId}
              className={styles.menu}
              style={{
                left: alignRight ? undefined : horizontalInset,
                right: alignRight ? horizontalInset : undefined,
                minWidth: Math.min(anchor.width, menuMaxWidth),
                maxWidth: menuMaxWidth,
                top: placeAbove ? undefined : anchor.bottom + MENU_GAP,
                bottom: placeAbove ? window.innerHeight - anchor.top + MENU_GAP : undefined,
                maxHeight: Math.max(0, Math.min(MENU_MAX_HEIGHT, placeAbove ? above : below)),
              }}
              onMouseDown={(event) => event.preventDefault()}
            >
              {options.map((option, index) => (
                <div
                  key={option.value}
                  id={`${menuId}-${index}`}
                  role='option'
                  aria-selected={index === selectedIndex}
                  data-active={index === activeIndex}
                  className={styles.option}
                  onPointerMove={() => setActiveIndex(index)}
                  onClick={() => handleChoose(index)}
                >
                  <span className={labelClassName}>{option.label}</span>
                  {index === selectedIndex ? (
                    <svg width='14' height='14' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
                      <path
                        d='m3.5 8 3 3 6-6'
                        stroke='currentColor'
                        strokeWidth='1.5'
                        strokeLinecap='round'
                        strokeLinejoin='round'
                      />
                    </svg>
                  ) : null}
                </div>
              ))}
            </div>,
            popup.container,
          )
        : null}
    </>
  );
}
