import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { searchTitles } from '../lib/wiki/api';
import '../styles/pages.css';

interface Suggestion {
  title: string;
  description: string | null;
}

export interface TitleSearchProps {
  value: string;
  onChange: (value: string) => void;
  /** Called when a suggestion is picked (or Enter is pressed on free text). */
  onSelect?: (title: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  id?: string;
  'aria-label'?: string;
}

/** Wikipedia article title input with debounced, abortable autocomplete. */
export function TitleSearch({ value, onChange, onSelect, placeholder, autoFocus, id, 'aria-label': ariaLabel }: TitleSearchProps) {
  /** Text the user typed that still needs suggestions; null when the value was set programmatically. */
  const [query, setQuery] = useState<string | null>(null);
  const [results, setResults] = useState<Suggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (query === null || !query.trim()) {
      setResults([]);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setFailed(false);
    const timer = setTimeout(() => {
      searchTitles(query, ctrl.signal).then(
        (r) => {
          setResults(r);
          setActive(-1);
          setLoading(false);
        },
        () => {
          if (ctrl.signal.aborted) return;
          setResults([]);
          setFailed(true);
          setLoading(false);
        },
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  useEffect(() => {
    if (active < 0) return;
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };

  const choose = (title: string) => {
    onChange(title);
    onSelect?.(title);
    setQuery(null);
    setResults([]);
    close();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        if (!results.length) return;
        e.preventDefault();
        setOpen(true);
        setActive((a) => (a + 1) % results.length);
        break;
      case 'ArrowUp':
        if (!results.length) return;
        e.preventDefault();
        setOpen(true);
        setActive((a) => (a <= 0 ? results.length - 1 : a - 1));
        break;
      case 'Enter':
        if (open && active >= 0 && results[active]) {
          e.preventDefault();
          choose(results[active].title);
        } else if (onSelect && value.trim()) {
          e.preventDefault();
          choose(value.trim());
        } else {
          close();
        }
        break;
      case 'Escape':
        if (open) {
          e.preventDefault();
          close();
        }
        break;
    }
  };

  const showList = open && query !== null && query.trim() !== '';

  return (
    <div className="title-search">
      <input
        id={id}
        type="search"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => {
          onChange(e.target.value);
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => query !== null && setOpen(true)}
        onBlur={close}
      />
      {showList && (
        <ul className="title-search-list" id={listId} role="listbox" ref={listRef}>
          {results.map((r, i) => (
            <li
              key={r.title}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(r.title);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="title-search-title">{r.title}</span>
              {r.description && <span className="title-search-desc">{r.description}</span>}
            </li>
          ))}
          {!results.length && (
            <li className="title-search-empty" aria-disabled="true">
              {loading ? 'Searching…' : failed ? 'Search failed — check your connection' : 'No matching articles'}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
