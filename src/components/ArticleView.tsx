import { memo, useEffect, useRef, useState } from 'react';
import { isLinkAllowed } from '../lib/rules';
import type { ProcessedArticle, Ruleset } from '../types';
import { FindBar } from './FindBar';
import '../styles/article.css';

interface Props {
  page: ProcessedArticle;
  rules: Ruleset;
  disabled: boolean;
  onLinkClick: (index: number, posPct: number | null, linkPos: number[]) => void;
  onScrollDepth: (depth: number) => void;
  onFindUsed: () => void;
  onFindBlocked: () => void;
}

/** Vertical position (0..1) of every playable link, by link index. */
export function measureLinks(root: HTMLElement, count: number): number[] {
  const rootRect = root.getBoundingClientRect();
  const height = Math.max(1, rootRect.height);
  const pos = new Array<number>(count).fill(0);
  for (const el of root.querySelectorAll<HTMLElement>('[data-wg]')) {
    const i = Number(el.dataset.wg);
    pos[i] = Math.min(1, Math.max(0, (el.getBoundingClientRect().top - rootRect.top) / height));
  }
  return pos;
}

/** Article HTML is static per page; never re-render it on parent updates. */
const ArticleHtml = memo(function ArticleHtml({ html }: { html: string }) {
  return <div className="wiki-html" dangerouslySetInnerHTML={{ __html: html }} />;
});

export function ArticleView({ page, rules, disabled, onLinkClick, onScrollDepth, onFindUsed, onFindBlocked }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [findOpen, setFindOpen] = useState(false);

  // Mark links the rules forbid.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    for (const a of el.querySelectorAll<HTMLElement>('[data-wg]')) {
      const link = page.links[Number(a.dataset.wg)];
      const verdict = isLinkAllowed(link, rules);
      a.classList.toggle('wg-disabled', !verdict.ok);
      if (verdict.ok) a.setAttribute('title', link.title);
      else a.setAttribute('title', verdict.reason);
    }
  }, [page, rules]);

  // Scroll depth telemetry.
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = root.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const seen = (window.innerHeight - rect.top) / Math.max(1, rect.height);
        onScrollDepth(Math.min(1, Math.max(0, seen)));
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
    };
  }, [onScrollDepth]);

  // Ctrl/Cmd+F: our own find bar, or blocked by the rules.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (rules.find) setFindOpen(true);
        else onFindBlocked();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rules.find, onFindBlocked]);

  useEffect(() => setFindOpen(false), [page]);

  const activate = (target: EventTarget | null) => {
    if (disabled || !(target instanceof Element)) return;
    const a = target.closest<HTMLElement>('[data-wg]');
    const el = root.current;
    if (!a || !el) return;
    const i = Number(a.dataset.wg);
    const pos = measureLinks(el, page.links.length);
    onLinkClick(i, pos[i] ?? null, pos);
  };

  return (
    <article className={`wiki-article${disabled ? ' is-loading' : ''}`}>
      {findOpen && (
        <FindBar
          root={root}
          onClose={() => setFindOpen(false)}
          onUsed={onFindUsed}
        />
      )}
      <h1 className="wiki-title">{page.title}</h1>
      <div
        ref={root}
        onClick={(e) => activate(e.target)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') activate(e.target);
        }}
      >
        <ArticleHtml html={page.html} />
      </div>
    </article>
  );
}
