// Turns Action API `parse` HTML into game-ready HTML: sanitized, clutter removed,
// every playable article link annotated (`data-wg` index) with its region/section.

import type { ArticleLink, LinkRegion, ProcessedArticle } from '../../types';
import { normalizeTitle, type ParsedPage } from './api';

/** Namespace and interwiki prefixes that are not playable articles (lower-case). */
const NON_ARTICLE_PREFIXES = new Set([
  'talk', 'user', 'user talk', 'wikipedia', 'wikipedia talk', 'wp', 'project', 'file', 'file talk',
  'image', 'media', 'mediawiki', 'mediawiki talk', 'template', 'template talk', 'help', 'help talk',
  'category', 'category talk', 'portal', 'portal talk', 'draft', 'draft talk', 'timedtext',
  'timedtext talk', 'module', 'module talk', 'special', 'book', 'gadget', 'gadget definition',
  'education program', 'topic', 'mos', 'wikt', 'wiktionary', 'commons', 'c', 's', 'wikisource',
  'q', 'wikiquote', 'n', 'wikinews', 'b', 'wikibooks', 'v', 'wikiversity', 'voy', 'wikivoyage',
  'd', 'wikidata', 'm', 'meta', 'mw', 'species', 'wikispecies', 'phab', 'foundation', 'wmf', 'w',
]);

const REMOVE_SELECTORS = [
  '.mw-editsection',
  'sup.reference',
  'sup.noprint',
  '.mw-references-wrap',
  'ol.references',
  '.reflist',
  '.refbegin',
  '.shortdescription',
  '.mw-empty-elt',
  '#toc',
  '.toc',
  '.ambox',
  '.mbox-small',
  '.sistersitebox',
  '.side-box',
  '.portalbox',
  '.authority-control',
  '.mw-cite-backlink',
  'link',
  'meta',
].join(',');

const APPENDIX: Record<string, true> = {
  references: true, notes: true, 'external links': true, 'further reading': true, bibliography: true,
  sources: true, citations: true, footnotes: true, 'notes and references': true, 'works cited': true,
  'general references': true, 'explanatory notes': true, 'references and notes': true,
};

/** Playable article title for an href, or null (other namespaces, anchors, external, red links). */
export function titleFromHref(href: string | null): string | null {
  if (!href?.startsWith('/wiki/')) return null;
  let path = href.slice(6);
  const hash = path.indexOf('#');
  if (hash >= 0) path = path.slice(0, hash);
  if (!path) return null;
  let title: string;
  try {
    title = normalizeTitle(decodeURIComponent(path));
  } catch {
    return null;
  }
  const colon = title.indexOf(':');
  if (colon > 0 && NON_ARTICLE_PREFIXES.has(title.slice(0, colon).toLowerCase())) return null;
  return title;
}

function regionOf(a: Element, section: string, inLead: boolean): LinkRegion {
  if (a.closest('.hatnote, .dablink')) return 'hatnote';
  if (a.closest('.infobox, .infobox_v2, .infobox-subbox, .taxobox, .biota')) return 'infobox';
  if (a.closest('.navbox, .vertical-navbox, .sidebar, .navbox-inner, .navbox-styles')) return 'navbox';
  if (a.closest('figure, .thumb, .gallery, figcaption')) return 'caption';
  const s = section.toLowerCase();
  if (s === 'see also') return 'seealso';
  if (APPENDIX[s]) return 'appendix';
  return inLead ? 'lead' : 'body';
}

/**
 * Classic "first link" candidates: links in body paragraphs that are not inside
 * parentheses or italics. Returns anchors in order.
 */
function firstLinkCandidates(root: Element): Element[] {
  const out: Element[] = [];
  for (const p of root.querySelectorAll('p')) {
    if (p.closest('table, .infobox, .hatnote, .navbox, .sidebar, figure, .thumb, blockquote')) continue;
    let depth = 0;
    const walk = (node: Node) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          for (const ch of child.textContent ?? '') {
            if (ch === '(') depth++;
            else if (ch === ')' && depth > 0) depth--;
          }
        } else if (child instanceof Element) {
          if (child.tagName === 'A') {
            if (depth === 0 && child.hasAttribute('data-wg') && !child.closest('i, em')) out.push(child);
          } else if (child.tagName !== 'SUP' && child.tagName !== 'STYLE') {
            walk(child);
          }
        }
      }
    };
    walk(p);
  }
  return out;
}

/** Elements that never belong in rendered article HTML. */
const UNSAFE_TAGS = 'script, iframe, frame, object, embed, applet, form, input, button, textarea, select, base, noscript';
const UNSAFE_URL = /^\s*(javascript|vbscript|data):/i;

/**
 * Defensive pass over MediaWiki parser output (already sanitized server-side): drops
 * active elements, inline event handlers and script URLs. One DOM walk instead of a
 * second full parse — this runs on every click.
 */
function neutralize(root: Element): void {
  for (const el of root.querySelectorAll(UNSAFE_TAGS)) el.remove();
  for (const el of root.querySelectorAll('*')) {
    for (const { name, value } of Array.from(el.attributes)) {
      const isUrl = name === 'href' || name === 'src' || name === 'srcset' || name === 'xlink:href' || name === 'action';
      if (name.startsWith('on') || (isUrl && UNSAFE_URL.test(value) && !/^\s*data:image\//i.test(value))) {
        el.removeAttribute(name);
      }
    }
  }
}

export function processArticle(page: ParsedPage): ProcessedArticle {
  // DOMParser documents are inert: scripts never run and images never load while we work on them.
  const doc = new DOMParser().parseFromString(page.html, 'text/html');
  const root = doc.querySelector('.mw-parser-output') ?? doc.body;
  for (const el of root.querySelectorAll(REMOVE_SELECTORS)) el.remove();
  neutralize(root);

  // Section per top-level child.
  const sectionOf = new Map<Element, { section: string; lead: boolean }>();
  let section = '';
  let lead = true;
  for (const child of Array.from(root.children)) {
    if (child.matches('h2, .mw-heading2')) {
      section = (child.querySelector('h2') ?? child).textContent?.trim() ?? '';
      lead = false;
    }
    sectionOf.set(child, { section, lead });
  }
  const topLevel = (el: Element): Element => {
    let cur = el;
    while (cur.parentElement && cur.parentElement !== root) cur = cur.parentElement;
    return cur;
  };

  const links: ArticleLink[] = [];
  for (const a of Array.from(root.querySelectorAll('a'))) {
    const title = titleFromHref(a.getAttribute('href'));
    if (!title || title === page.title) {
      a.replaceWith(...Array.from(a.childNodes));
      continue;
    }
    const where = sectionOf.get(topLevel(a)) ?? { section: '', lead: true };
    const i = links.length;
    links.push({
      i,
      title,
      text: a.textContent?.trim() || title,
      region: regionOf(a, where.section, where.lead),
      section: where.section,
      redirect: a.classList.contains('mw-redirect'),
      firstRank: null,
    });
    a.removeAttribute('href');
    a.setAttribute('data-wg', String(i));
    a.setAttribute('tabindex', '0');
    a.setAttribute('role', 'link');
    a.classList.add('wg-link');
  }

  let rank = 0;
  for (const a of firstLinkCandidates(root)) {
    const link = links[Number(a.getAttribute('data-wg'))];
    if (link.region === 'lead' || link.region === 'body') link.firstRank = rank++;
  }

  for (const img of root.querySelectorAll('img')) img.setAttribute('loading', 'lazy');

  return {
    title: page.title,
    revId: page.revId,
    html: root.outerHTML,
    links,
    categories: page.categories,
  };
}
