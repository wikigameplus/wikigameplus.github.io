import { useEffect, useRef, useState, type RefObject } from 'react';
import { Icon } from './Icon';

interface Props {
  root: RefObject<HTMLElement | null>;
  onClose: () => void;
  onUsed: () => void;
}

const supportsHighlight = typeof CSS !== 'undefined' && 'highlights' in CSS;

function findRanges(root: HTMLElement, query: string): Range[] {
  const ranges: Range[] = [];
  const q = query.toLowerCase();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.toLowerCase() ?? '';
    for (let at = text.indexOf(q); at >= 0; at = text.indexOf(q, at + q.length)) {
      const r = document.createRange();
      r.setStart(node, at);
      r.setEnd(node, at + q.length);
      ranges.push(r);
    }
  }
  return ranges;
}

/** Find-in-page over the article with CSS Custom Highlights (no DOM mutation). */
export function FindBar({ root, onClose, onUsed }: Props) {
  const [query, setQuery] = useState('');
  const [ranges, setRanges] = useState<Range[]>([]);
  const [current, setCurrent] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  useEffect(() => {
    const el = root.current;
    if (!el || query.length < 2) {
      setRanges([]);
      return;
    }
    onUsed();
    setRanges(findRanges(el, query));
    setCurrent(0);
  }, [query, root, onUsed]);

  useEffect(() => {
    if (!supportsHighlight) return;
    CSS.highlights.set('wg-find', new Highlight(...ranges));
    if (ranges[current]) CSS.highlights.set('wg-find-current', new Highlight(ranges[current]));
    else CSS.highlights.delete('wg-find-current');
    const rect = ranges[current]?.getBoundingClientRect();
    if (rect && (rect.top < 120 || rect.bottom > window.innerHeight - 40)) {
      window.scrollBy({ top: rect.top - window.innerHeight / 3, behavior: 'smooth' });
    }
  }, [ranges, current]);

  useEffect(
    () => () => {
      if (!supportsHighlight) return;
      CSS.highlights.delete('wg-find');
      CSS.highlights.delete('wg-find-current');
    },
    [],
  );

  const step = (delta: number) => {
    if (ranges.length) setCurrent((c) => (c + delta + ranges.length) % ranges.length);
  };

  return (
    <div className="find-bar card">
      <input
        ref={input}
        type="search"
        placeholder="Find in article…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') step(e.shiftKey ? -1 : 1);
          if (e.key === 'Escape') onClose();
        }}
      />
      <span className="muted small">{query.length < 2 ? '' : ranges.length ? `${current + 1}/${ranges.length}` : 'No matches'}</span>
      <button className="btn" onClick={() => step(-1)} disabled={!ranges.length} aria-label="Previous match"><Icon name="arrow-up" size={14} /></button>
      <button className="btn" onClick={() => step(1)} disabled={!ranges.length} aria-label="Next match"><Icon name="arrow-down" size={14} /></button>
      <button className="btn" onClick={onClose} aria-label="Close find"><Icon name="x" size={14} /></button>
    </div>
  );
}
