import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let dir: string;
let shared: typeof import('@spine/shared');
beforeAll(async () => {
  // CONFIG_DIR is read at import time.
  dir = mkdtempSync(join(tmpdir(), 'spine-subagents-'));
  vi.stubEnv('SPINE_CONFIG_DIR', dir);
  vi.resetModules();
  shared = await import('@spine/shared');
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe('subagent tracking', () => {
  it('counts running subagents and reports when the last one stops', () => {
    const { addSubagent, removeSubagent, runningSubagents, setDelegating } = shared;
    expect(runningSubagents('s1')).toBe(0);
    addSubagent('s1', 'a1');
    addSubagent('s1', 'a2');
    addSubagent('s2', 'b1');
    expect(runningSubagents('s1')).toBe(2);
    setDelegating('s1', true);
    expect(removeSubagent('s1', 'a1')).toEqual({ running: 1, delegating: true });
    expect(removeSubagent('s1', 'a2')).toEqual({ running: 0, delegating: true });
    // The last stop resets delegating, so a later subagent doesn't patch Spine on its own.
    addSubagent('s1', 'a3');
    expect(removeSubagent('s1', 'a3')).toEqual({ running: 0, delegating: false });
    expect(runningSubagents('s2')).toBe(1);
  });

  it('forgets subagents that never stopped after two hours', () => {
    const { addSubagent, runningSubagents, clearSubagents } = shared;
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-27T10:00:00Z'));
    addSubagent('s3', 'x');
    vi.setSystemTime(new Date('2026-10-27T11:59:00Z'));
    expect(runningSubagents('s3')).toBe(1);
    vi.setSystemTime(new Date('2026-10-27T12:01:00Z'));
    expect(runningSubagents('s3')).toBe(0);
    vi.useRealTimers();
    addSubagent('s3', 'y');
    clearSubagents('s3');
    expect(runningSubagents('s3')).toBe(0);
  });
});
