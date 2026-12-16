import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '../src/markdown.js';

describe('renderMarkdown', () => {
  it('never lets raw HTML through', () => {
    const html = renderMarkdown('<img src=x onerror="alert(1)">\n\n<script>alert(2)</script>\n\n<style>body{display:none}</style>');
    expect(html).not.toMatch(/<(img|script|style)/);
    expect(html).toContain('&lt;script&gt;');
  });

  it('only links http(s), relative and anchor targets', () => {
    expect(renderMarkdown('[ok](https://x.dev/a?b=1&c=2)')).toContain('<a href="https://x.dev/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">ok</a>');
    expect(renderMarkdown('[rel](docs/API.md)')).toContain('href="docs/API.md"');
    expect(renderMarkdown('[js](javascript:alert(1))')).not.toContain('<a');
    expect(renderMarkdown('[q](https://x.dev/"onmouseover=alert(1))')).not.toMatch(/"onmouseover/);
  });

  it('renders headings, lists, code, quotes, tables and inline marks', () => {
    const html = renderMarkdown([
      '# Title', '', '## Part', '', 'Some **bold**, *em* and `a < b` text.', '',
      '- one', '- two', '', '1. first', '2. second', '', '> quoted', '',
      '```ts', 'const x = "<b>";', '```', '',
      '| a | b |', '|---|---|', '| 1 | `2` |',
    ].join('\n'));
    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<h2>Part</h2>');
    expect(html).toContain('<p>Some <strong>bold</strong>, <em>em</em> and <code>a &lt; b</code> text.</p>');
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>');
    expect(html).toContain('<blockquote><p>quoted</p></blockquote>');
    expect(html).toContain('<pre><code>const x = &quot;&lt;b&gt;&quot;;</code></pre>');
    expect(html).toContain('<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><code>2</code></td></tr></tbody></table>');
  });

  it('keeps markdown inside code spans and blocks literal', () => {
    expect(renderMarkdown('`**not bold**`')).toContain('<code>**not bold**</code>');
    expect(renderMarkdown('```\n# not a heading\n```')).toContain('<pre><code># not a heading</code></pre>');
  });

  it('is self-contained, so the board can inline its source', () => {
    const fn = new Function(`return (${renderMarkdown.toString()})`)() as typeof renderMarkdown;
    expect(fn('# Hi')).toBe('<h1>Hi</h1>');
  });
});
