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

  it('over ssh from iTerm2: names iTerm2 from LC_TERMINAL, and the tab when the Mac forwards it', () => {
    const ssh = { SSH_CONNECTION: '10.0.0.5 51000 10.0.0.9 22', LC_TERMINAL: 'iTerm2' };
    expect(detectTerminal(null, ssh)).toEqual({ app: 'iTerm2 · ssh', tab: null, url: null });
    expect(detectTerminal(null, { ...ssh, LC_ITERM_SESSION_ID: 'w0t4p0:ABC' })).toEqual({ app: 'iTerm2 · ssh', tab: 'win 1 · tab 5', url: null });
  });

  it('over plain ssh: says where the connection came from', () => {
    expect(detectTerminal(null, { SSH_CONNECTION: '10.0.0.5 51000 10.0.0.9 22' })).toEqual({ app: 'ssh', tab: 'from 10.0.0.5', url: null });
    expect(detectTerminal(null, { SSH_TTY: '/dev/pts/2' })).toEqual({ app: 'ssh', tab: null, url: null });
  });

  it('local Linux terminals that set their own variable', () => {
    expect(detectTerminal(null, { KITTY_WINDOW_ID: '3' })).toMatchObject({ app: 'kitty' });
    expect(detectTerminal(null, { GNOME_TERMINAL_SCREEN: '/x', VTE_VERSION: '7600' })).toMatchObject({ app: 'GNOME Terminal' });
    expect(detectTerminal(null, { VTE_VERSION: '7600' })).toMatchObject({ app: 'VTE terminal' });
  });

  it('tmux names what it runs in', () => {
    // No TMUX socket: no tmux call, so no window.
    expect(detectTerminal(null, { TERM_PROGRAM: 'tmux', SSH_CONNECTION: '1.2.3.4 1 5.6.7.8 22', LC_TERMINAL: 'iTerm2' })).toEqual({
      app: 'tmux · iTerm2 · ssh',
      tab: null,
      url: null,
    });
    expect(detectTerminal(null, { TERM_PROGRAM: 'tmux' })).toEqual({ app: 'tmux', tab: null, url: null });
  });

  it('names unknown terminals as they report themselves, and returns null outside a terminal', () => {
    expect(detectTerminal(null, { TERM_PROGRAM: 'Hyper' })).toEqual({ app: 'Hyper', tab: null, url: null });
    expect(detectTerminal(null, {})).toBeNull();
  });
});
