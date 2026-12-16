/**
 * A small markdown renderer for the task board's spec and plan panel. It escapes
 * everything first and never passes raw HTML through, so agent-written markdown
 * can't run script or restyle the page, and the board needs no third-party code.
 * Covers what specs and plans use: headings, paragraphs, lists, block quotes,
 * fenced code, tables, rules, and inline code, bold, italic and links.
 *
 * It must stay self-contained (no imports, no outer references): the board page
 * inlines its source with Function.prototype.toString.
 */
export function renderMarkdown(src: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const inline = (raw: string): string =>
    raw
      .split(/(`[^`]+`)/)
      .map((part, i) => {
        if (i % 2 === 1) return '<code>' + esc(part.slice(1, -1)) + '</code>';
        let s = esc(part);
        s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text: string, url: string) => {
          const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url);
          if (scheme && !/^https?$/i.test(scheme[1]!)) return text;
          return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + text + '</a>';
        });
        s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>');
        s = s.replace(/(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g, '$1<em>$2</em>');
        return s;
      })
      .join('');

  const UL = /^\s*[-*+]\s+(.*)$/;
  const OL = /^\s*\d+[.)]\s+(.*)$/;
  const FENCE = /^\s*(```|~~~)/;
  const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
  const QUOTE = /^\s*>\s?(.*)$/;
  const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
  const TABLE_SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
  const blank = (l: string) => /^\s*$/.test(l);
  const cells = (l: string) =>
    l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inline(c.trim()));

  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const isTable = (i: number) => lines[i]!.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!);
  const startsBlock = (i: number) => {
    const l = lines[i]!;
    return FENCE.test(l) || HEADING.test(l) || QUOTE.test(l) || RULE.test(l) || UL.test(l) || OL.test(l) || isTable(i);
  };

  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (blank(line)) { i++; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) body.push(lines[i++]!);
      i++;
      out.push('<pre><code>' + esc(body.join('\n')) + '</code></pre>');
      continue;
    }

    const h = HEADING.exec(line);
    if (h) {
      const n = h[1]!.length;
      out.push('<h' + n + '>' + inline(h[2]!) + '</h' + n + '>');
      i++;
      continue;
    }

    if (RULE.test(line)) { out.push('<hr>'); i++; continue; }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) body.push(QUOTE.exec(lines[i++]!)![1]!);
      out.push('<blockquote>' + renderMarkdown(body.join('\n')) + '</blockquote>');
      continue;
    }

    if (isTable(i)) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && !blank(lines[i]!) && lines[i]!.includes('|')) rows.push(cells(lines[i++]!));
      out.push(
        '<table><thead><tr>' + head.map((c) => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>' +
          rows.map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>',
      );
      continue;
    }

    const list = UL.test(line) ? UL : OL.test(line) ? OL : null;
    if (list) {
      const items: string[] = [];
      while (i < lines.length) {
        const l = lines[i]!;
        const m = list.exec(l);
        if (m) { items.push(m[1]!); i++; continue; }
        // an indented line continues the item above it
        if (!blank(l) && /^\s+/.test(l) && !startsBlock(i)) { items[items.length - 1] += ' ' + l.trim(); i++; continue; }
        break;
      }
      const tag = list === UL ? 'ul' : 'ol';
      out.push('<' + tag + '>' + items.map((it) => '<li>' + inline(it) + '</li>').join('') + '</' + tag + '>');
      continue;
    }

    const para: string[] = [];
    while (i < lines.length && !blank(lines[i]!) && (para.length === 0 || !startsBlock(i))) para.push(lines[i++]!.trim());
    out.push('<p>' + inline(para.join('\n')) + '</p>');
  }
  return out.join('\n');
}
