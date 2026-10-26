import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readCustomTitle } from '../src/title.js';

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'spine-title-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const line = (o: object) => JSON.stringify(o);

describe('readCustomTitle', () => {
  it('returns the latest /rename title for the session', () => {
    const f = join(dir, 't.jsonl');
    writeFileSync(
      f,
      [
        line({ type: 'user', message: 'hi' }),
        line({ type: 'custom-title', customTitle: 'old', sessionId: 's1' }),
        line({ type: 'assistant', message: 'mentions "custom-title" in text' }),
        line({ type: 'custom-title', customTitle: ' new name ', sessionId: 's1' }),
        line({ type: 'custom-title', customTitle: 'other', sessionId: 's2' }),
      ].join('\n') + '\n',
    );
    expect(readCustomTitle(f, 's1')).toBe('new name');
  });

  it('is null without a title, a path or a readable file', () => {
    const f = join(dir, 't.jsonl');
    writeFileSync(f, line({ type: 'user' }) + '\n');
    expect(readCustomTitle(f, 's1')).toBeNull();
    expect(readCustomTitle(undefined, 's1')).toBeNull();
    expect(readCustomTitle(join(dir, 'missing'), 's1')).toBeNull();
  });

  it('only reads the tail of a large transcript', () => {
    const f = join(dir, 't.jsonl');
    const filler = line({ type: 'user', message: 'x'.repeat(1000) });
    writeFileSync(f, [line({ type: 'custom-title', customTitle: 'buried', sessionId: 's1' }), ...Array(400).fill(filler)].join('\n'));
    expect(readCustomTitle(f, 's1')).toBeNull();
  });
});
