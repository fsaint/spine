import { describe, expect, it } from 'vitest';
import { summarizeTurn } from '../src/summary.js';

describe('summarizeTurn', () => {
  it('quotes the last question', () => {
    expect(summarizeTurn('Pushed it.\n\nShould I deploy? Or **commit** first?')).toBe('Asks: Or commit first?');
    expect(summarizeTurn('Which color do you prefer, red or blue?')).toBe('Asks: Which color do you prefer, red or blue?');
  });

  it('ignores questions inside code and falls back to the opening sentence', () => {
    const msg = 'I pushed `master` to **GitHub**. Everything is in sync.\n\n```js\nconst ok = a ? b : c; // why?\n```';
    expect(summarizeTurn(msg)).toBe('Done: I pushed master to GitHub');
  });

  it('strips headings, bullets and links, and clips long text', () => {
    expect(summarizeTurn('## Result\n- see [the docs](https://x.y)')).toBe('Done: Result');
    const long = summarizeTurn(`${'word '.repeat(80)}?`)!;
    expect(long.length).toBeLessThanOrEqual(206);
    expect(long.endsWith('…')).toBe(true);
  });

  it('does not split inside URLs, file names or versions', () => {
    expect(summarizeTurn('Open https://spine.btv.pw/hud?token=abc on the display. It is read-only.')).toBe('Done: Open the link on the display');
    expect(summarizeTurn('I pushed master to github.com/fsaint/spine and bumped 0.1.3. Done.')).toBe('Done: I pushed master to github.com/fsaint/spine and bumped 0.1.3');
  });

  it('is null for nothing', () => {
    expect(summarizeTurn('')).toBeNull();
    expect(summarizeTurn(undefined)).toBeNull();
  });
});
