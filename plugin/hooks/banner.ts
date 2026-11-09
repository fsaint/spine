// A 3x5 pixel font drawn with half blocks, so each glyph is 3 text rows high.
// Unknown characters are dropped; letters are upper-cased.

const GLYPHS: Record<string, string> = {
  A: '.#./#.#/###/#.#/#.#', B: '##./#.#/##./#.#/##.', C: '.##/#../#../#../.##', D: '##./#.#/#.#/#.#/##.',
  E: '###/#../##./#../###', F: '###/#../##./#../#..', G: '.##/#../#.#/#.#/.##', H: '#.#/#.#/###/#.#/#.#',
  I: '###/.#./.#./.#./###', J: '..#/..#/..#/#.#/.#.', K: '#.#/#.#/##./#.#/#.#', L: '#../#../#../#../###',
  M: '#...#/##.##/#.#.#/#...#/#...#', N: '#..#/##.#/#.##/#..#/#..#', O: '.#./#.#/#.#/#.#/.#.',
  P: '##./#.#/##./#../#..', Q: '.#./#.#/#.#/##./.##', R: '##./#.#/##./#.#/#.#', S: '.##/#../.#./..#/##.',
  T: '###/.#./.#./.#./.#.', U: '#.#/#.#/#.#/#.#/###', V: '#.#/#.#/#.#/#.#/.#.', W: '#...#/#...#/#.#.#/##.##/#...#',
  X: '#.#/#.#/.#./#.#/#.#', Y: '#.#/#.#/.#./.#./.#.', Z: '###/..#/.#./#../###',
  '0': '###/#.#/#.#/#.#/###', '1': '.#./##./.#./.#./###', '2': '##./..#/.#./#../###', '3': '##./..#/.#./..#/##.',
  '4': '#.#/#.#/###/..#/..#', '5': '###/#../##./..#/##.', '6': '.##/#../###/#.#/###', '7': '###/..#/.#./.#./.#.',
  '8': '###/#.#/###/#.#/###', '9': '###/#.#/###/..#/##.',
  ' ': '../../../../..', '-': '.../.../###/.../...', _: '.../.../.../.../###', '.': './././././#',
  '/': '..#/..#/.#./#../#..', ':': './#/./#/.', '@': '###/#.#/#.#/#../###', '!': '#/#/#/./#',
}

/** The banner for `text`: 3 rows, or null when nothing in it has a glyph. */
export function banner(text: string): string[] | null {
  const glyphs = [...text.toUpperCase()].map(c => GLYPHS[c]).filter((g): g is string => !!g)
  if (!glyphs.length) return null
  const px: string[] = ['', '', '', '', '', '']
  glyphs.forEach((g, i) => {
    const rows = g.split('/')
    const w = rows[0].length
    for (let r = 0; r < 6; r++) px[r] += (i ? '.' : '') + (rows[r] ?? '.'.repeat(w))
  })
  const out: string[] = []
  for (let r = 0; r < 6; r += 2) {
    let line = ''
    for (let c = 0; c < px[r].length; c++) {
      const top = px[r][c] === '#'
      const bottom = px[r + 1][c] === '#'
      line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' '
    }
    out.push(line.replace(/\s+$/, ''))
  }
  return out
}

/**
 * Banner rows for `text` within `columns`, word-wrapped onto several banners;
 * null when a single word is still too wide.
 */
export function bannerLines(text: string, columns: number): string[] | null {
  const lines: string[] = []
  // Words keep what follows them, so a line may also break after a hyphen.
  let words: string[] = text.trim().match(/[^\s-]+(?:-|\s+|$)|-/g) ?? []
  while (words.length) {
    let n = words.length
    let rows: string[] | null = null
    for (; n > 0; n--) {
      rows = banner(words.slice(0, n).join('').trim())
      if (!rows || Math.max(...rows.map(r => r.length)) <= columns) break
    }
    if (n === 0) return null
    if (rows) lines.push(...(lines.length ? [''] : []), ...rows)
    words = words.slice(n)
  }
  return lines.length ? lines : null
}

/** The name to put in lights: a /rename if there was one, else the last folder of the repo or cwd. */
export function bannerName(a: { session_name: string | null; git_toplevel?: string | null; cwd: string; branch: string | null }): string {
  const base = (a.git_toplevel || a.cwd).replace(/\/+$/, '').split('/').pop() || a.cwd
  const fallback = `${base}${a.branch ? `@${a.branch}` : ''}`
  return a.session_name && a.session_name !== fallback ? a.session_name : base
}
