import { describe, it, expect } from 'vitest';
import { detectTerminal } from '../src/terminal.js';

describe('detectTerminal', () => {
  it('reads iTerm2 window and tab from ITERM_SESSION_ID', () => {
    expect(detectTerminal(null, { TERM_PROGRAM: 'iTerm.app', ITERM_SESSION_ID: 'w1t2p0:ABC' })).toEqual({
      app: 'iTerm2',
      tab: 'win 2 · tab 3',
      url: null,
    });
  });

  it('keeps only a well-formed Warp focus link', () => {
    const env = { TERM_PROGRAM: 'WarpTerminal', WARP_TERMINAL_SESSION_UUID: 'not-a-uuid' };
    expect(detectTerminal(null, { ...env, WARP_FOCUS_URL: 'warp://session/abc123' })).toMatchObject({ app: 'Warp', url: 'warp://session/abc123' });
    expect(detectTerminal(null, { ...env, WARP_FOCUS_URL: 'javascript:alert(1)' })).toMatchObject({ url: null });
  });

  it('names unknown terminals as they report themselves, and returns null outside a terminal', () => {
    expect(detectTerminal(null, { TERM_PROGRAM: 'Hyper' })).toEqual({ app: 'Hyper', tab: null, url: null });
    expect(detectTerminal(null, {})).toBeNull();
  });
});
