import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { searchDanbooruTags } from '../../danbooru/client';
import type { AutocompleteOption } from '../../danbooru/types';
import type { TagAutocompleteProps, TagField, TagSearch } from './types';
import styles from './styles.module.css';

const CATEGORIES: Record<number, string> = {
  0: 'General',
  1: 'Artist',
  3: 'Copyright',
  4: 'Character',
  5: 'Meta',
};
const COUNT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function currentTag(input: TagField, date: string, danbooruQuery: boolean): TagSearch | undefined {
  const { value, selectionStart: caret, selectionEnd } = input;
  if (caret === null || caret !== selectionEnd) return;
  const delimiter = danbooruQuery ? /\s/ : /[,\r\n]/;
  let left = value.slice(0, caret).split(delimiter).at(-1)!.trimStart();
  const right = value.slice(caret).split(delimiter, 1)[0].trimEnd();
  if (danbooruQuery) left = left.replace(/^[-~]/, '');
  if (!left) return;
  return { date, value, caret, query: left, start: caret - left.length, end: caret + right.length };
}

function positionList(input: TagField, list: HTMLUListElement) {
  const rect = input.getBoundingClientRect();
  const width = Math.min(Math.max(380, rect.width), innerWidth - 16);
  const below = innerHeight - rect.bottom - 8;
  const above = rect.top - 8;
  const height = Math.min(248, list.scrollHeight + 2);
  const down = below >= Math.min(height, above);
  const maxHeight = Math.max(0, Math.min(height, down ? below : above));
  Object.assign(list.style, {
    width: width + 'px',
    maxHeight: maxHeight + 'px',
    left: Math.max(8, Math.min(rect.left, innerWidth - width - 8)) + 'px',
    top: (down ? rect.bottom + 4 : Math.max(4, rect.top - maxHeight - 4)) + 'px',
  });
}

export function TagAutocomplete({
  as: Field = 'textarea',
  danbooruQuery = false,
  onRemoteSearch,
  date,
  enabled = true,
  category,
  onAccept,
  value,
  onValueChange,
  onFocus,
  onBlur,
  labelClassName,
  ...props
}: TagAutocompleteProps) {
  const inputRef = useRef<TagField | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const composing = useRef(false);
  const dismissed = useRef<{ value: string; caret: number } | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const [search, setSearch] = useState<TagSearch>();
  const [suggestions, setSuggestions] = useState<AutocompleteOption[]>([]);
  const [selected, setSelected] = useState(-1);
  const [failed, setFailed] = useState(false);
  const listId = useId();
  const open = suggestions.length > 0;
  const navigating = !!onRemoteSearch && selected >= 0;
  const active = enabled && !props.disabled && !!search && search.date === date && search.value === value;

  function close() {
    setSearch(undefined);
    setSuggestions([]);
    setFailed(false);
    setSelected(-1);
  }

  function handleSearch(input: TagField) {
    if (!enabled || !date || composing.current || document.activeElement !== input) return;
    const next = currentTag(input, date, danbooruQuery);
    if (!next) {
      close();
      return;
    }
    if (
      [search, dismissed.current].some(
        (previous) => previous?.value === next.value && previous.caret === next.caret,
      )
    )
      return;
    dismissed.current = null;
    setSuggestions([]);
    setSelected(-1);
    setFailed(false);
    setSearch(next);
  }

  useLayoutEffect(() => {
    if (!active) {
      if (search) close();
      return;
    }
    // 用户已用键盘或鼠标选中候选时，不再替换列表，避免确认时插入另一项。
    if (navigating) return;
    const controller = new AbortController();
    const { signal } = controller;
    let remoteReady = false;
    let remoteFailed = !onRemoteSearch;
    let localFailed = false;
    const timer = window.setTimeout(
      async () => {
        try {
          const results = await searchDanbooruTags(search.date, search.query, category);
          if (!signal.aborted && !remoteReady) setSuggestions(results);
        } catch {
          localFailed = true;
          if (!signal.aborted && remoteFailed) setFailed(true);
        }
      },
      onRemoteSearch ? 0 : 150,
    );
    const remoteTimer =
      onRemoteSearch &&
      window.setTimeout(async () => {
        try {
          const results = await onRemoteSearch(search.query, signal);
          if (signal.aborted) return;
          remoteReady = true;
          setSuggestions(results);
        } catch {
          remoteFailed = true;
          if (!signal.aborted && localFailed) setFailed(true);
        }
      }, 400);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearTimeout(remoteTimer);
    };
  }, [active, search, category, onRemoteSearch, navigating]);

  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    inputRef.current?.setSelectionRange(caret, caret);
  }, [value]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    const list = listRef.current;
    if (!input || !list) return;
    const update = () => positionList(input, list);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(input);
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [suggestions, failed]);

  useLayoutEffect(() => {
    if (selected >= 0) listRef.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  function accept({ text, tag }: AutocompleteOption) {
    const input = inputRef.current;
    close();
    if (
      !input ||
      !active ||
      !search ||
      input.selectionStart !== search.caret ||
      input.selectionEnd !== search.caret
    )
      return;
    // 单个角色名可在选词时拆出作品名，普通标签编辑保留两侧分隔符和其他标签。
    const insertion = danbooruQuery ? tag : text;
    const next = onAccept
      ? onAccept(insertion)
      : value.slice(0, search.start) + insertion + value.slice(search.end);
    const caret = onAccept ? next.length : search.start + insertion.length;
    dismissed.current = { value: next, caret };
    if (next === value) input.setSelectionRange(caret, caret);
    else {
      pendingCaret.current = caret;
      onValueChange(next);
    }
  }

  function handleKeyDown(event: KeyboardEvent<TagField>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.ctrlKey && ['s', 'enter'].includes(event.key.toLowerCase())) close();
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Escape' && search) {
      event.preventDefault();
      dismissed.current = search;
      close();
      return;
    }
    if (!open) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setSelected((index) => {
        if (index < 0) return step > 0 ? 0 : suggestions.length - 1;
        return (index + step + suggestions.length) % suggestions.length;
      });
    } else if (event.key === 'Tab' || (event.key === 'Enter' && selected >= 0)) {
      event.preventDefault();
      accept(suggestions[Math.max(0, selected)]);
    }
  }

  const used = new Set(
    search
      ? (value.slice(0, search.start) + ',' + value.slice(search.end))
          .split(danbooruQuery ? /[\s,]/ : /[,\r\n]/)
          .map((t) => t.trim().toLowerCase().replace(/\s+/g, '_'))
      : [],
  );
  return (
    <>
      <Field
        {...props}
        ref={(node: TagField | null) => {
          inputRef.current = node;
        }}
        value={value}
        spellCheck={false}
        role={enabled ? 'combobox' : undefined}
        aria-autocomplete={enabled ? 'list' : undefined}
        aria-expanded={enabled ? open : undefined}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && selected >= 0 ? listId + '-' + selected : undefined}
        onFocus={(event) => {
          dismissed.current = null;
          onFocus?.(event);
        }}
        onBlur={(event) => {
          close();
          onBlur?.(event);
        }}
        onChange={(event) => {
          dismissed.current = null;
          onValueChange(event.currentTarget.value);
          handleSearch(event.currentTarget);
        }}
        onSelect={(event) => handleSearch(event.currentTarget)}
        onKeyDown={handleKeyDown}
        onCompositionStart={() => {
          composing.current = true;
          close();
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          handleSearch(event.currentTarget);
        }}
      />
      {(open || failed) &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            data-tag-suggestions=''
            role={failed ? 'status' : 'listbox'}
            aria-label='标签补全'
            className={styles.list}
          >
            {failed && <li className={styles.error}>词表加载失败，可继续手动输入。</li>}
            {suggestions.map((item, index) => {
              const label = item.alias ? item.alias + ' → ' + item.text : item.text;
              return (
                <li
                  key={item.tag}
                  id={listId + '-' + index}
                  role='option'
                  data-category={item.category}
                  aria-selected={selected === index}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => accept(item)}
                  onMouseMove={() => setSelected(index)}
                >
                  <span
                    className={labelClassName ? `${styles.name} ${labelClassName}` : styles.name}
                    title={label}
                  >
                    {label}
                  </span>
                  {used.has(item.tag.toLowerCase()) && <small>已用</small>}
                  {item.count !== undefined && (
                    <span className={styles.count} title={item.count.toLocaleString()}>
                      {COUNT.format(item.count).toLowerCase()}
                    </span>
                  )}
                  <span className={styles.category}>
                    [{item.category === undefined ? 'Meta' : CATEGORIES[item.category]}]
                  </span>
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </>
  );
}
