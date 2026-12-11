import { describe, expect, it } from 'vitest';
import { processArticle, titleFromHref } from './article';

const html = `<div class="mw-content-ltr mw-parser-output" lang="en">
<div role="note" class="hatnote navigation-not-searchable">For other uses, see <a href="/wiki/Banana_(disambiguation)" class="mw-disambig">Banana (disambiguation)</a>.</div>
<table class="infobox"><tr><td><a href="/wiki/Plant" title="Plant">Plant</a></td></tr></table>
<p>A <b>banana</b> (from <a href="/wiki/Wolof_language">Wolof</a>) is a <i><a href="/wiki/Berry_(botany)">berry</a></i> produced by <a href="/wiki/Musa_(genus)" class="mw-redirect">Musa</a> plants<sup class="reference"><a href="#cite_note-1">[1]</a></sup>, eaten in <a href="/wiki/Africa#Climate">Africa</a>.</p>
<p>See <a href="/wiki/File:Banana.jpg">image</a>, <a href="/w/index.php?title=Nope&amp;redlink=1" class="new">Nope</a>, <a href="https://example.com">ext</a>, <a href="/wiki/Category:Fruits">cat</a>, <a href="/wiki/Banana">self</a>.</p>
<div class="mw-heading mw-heading2"><h2 id="History">History</h2></div>
<p>Grown in <a href="/wiki/India">India</a>.</p>
<div class="navbox"><a href="/wiki/Mango">Mango</a></div>
<div class="mw-heading mw-heading2"><h2 id="See_also">See also</h2></div>
<ul><li><a href="/wiki/Plantain">Plantain</a></li></ul>
<div class="mw-heading mw-heading2"><h2 id="References">References</h2></div>
<ul><li><a href="/wiki/Star_Wars:_A_New_Hope">Star Wars: A New Hope</a></li></ul>
</div>`;

const article = processArticle({ title: 'Banana', revId: 1, html, categories: [] });
const byTitle = (t: string) => article.links.find((l) => l.title === t);

describe('processArticle', () => {
  it('keeps only playable article links, excluding self, files, categories, red and external links', () => {
    expect(article.links.map((l) => l.title)).toEqual([
      'Banana (disambiguation)',
      'Plant',
      'Wolof language',
      'Berry (botany)',
      'Musa (genus)',
      'Africa',
      'India',
      'Mango',
      'Plantain',
      'Star Wars: A New Hope',
    ]);
  });

  it('classifies regions and sections', () => {
    expect(byTitle('Banana (disambiguation)')?.region).toBe('hatnote');
    expect(byTitle('Plant')?.region).toBe('infobox');
    expect(byTitle('Wolof language')?.region).toBe('lead');
    expect(byTitle('India')).toMatchObject({ region: 'body', section: 'History' });
    expect(byTitle('Mango')?.region).toBe('navbox');
    expect(byTitle('Plantain')?.region).toBe('seealso');
    expect(byTitle('Star Wars: A New Hope')?.region).toBe('appendix');
  });

  it('ranks classic first links, skipping parentheses and italics', () => {
    expect(byTitle('Wolof language')?.firstRank).toBeNull();
    expect(byTitle('Berry (botany)')?.firstRank).toBeNull();
    expect(byTitle('Musa (genus)')?.firstRank).toBe(0);
    expect(byTitle('Africa')?.firstRank).toBe(1);
    expect(byTitle('India')?.firstRank).toBe(2);
    expect(byTitle('Plant')?.firstRank).toBeNull();
  });

  it('flags redirects and strips hrefs and references from the output', () => {
    expect(byTitle('Musa (genus)')?.redirect).toBe(true);
    expect(article.html).not.toContain('href="/wiki/');
    expect(article.html).not.toContain('cite_note');
    expect(article.html).toContain('data-wg="4"');
  });

  it('neutralizes active content that is not supposed to be in parser output', () => {
    const hostile = processArticle({
      title: 'X',
      revId: 1,
      categories: [],
      html: `<div class="mw-parser-output"><p><img src="a.png" onerror="alert(1)"><a href="/wiki/Moon" onclick="alert(2)">Moon</a>
        <script>alert(3)</script><iframe src="https://evil.test"></iframe><img src="javascript:alert(4)"><img src="data:image/png;base64,AA"></p></div>`,
    });
    expect(hostile.html).not.toMatch(/onerror|onclick|<script|<iframe|javascript:/);
    expect(hostile.html).toContain('data:image/png');
    expect(hostile.links.map((l) => l.title)).toEqual(['Moon']);
  });
});

describe('titleFromHref', () => {
  it('decodes titles and drops fragments', () => {
    expect(titleFromHref('/wiki/Caf%C3%A9_au_lait#History')).toBe('Café au lait');
  });
  it('rejects namespaces and interwiki prefixes', () => {
    expect(titleFromHref('/wiki/Help:Contents')).toBeNull();
    expect(titleFromHref('/wiki/wikt:banana')).toBeNull();
    expect(titleFromHref('#cite_note-1')).toBeNull();
  });
});
