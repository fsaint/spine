import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

// Claude Code re-appends the title often, so the latest one sits near the end.
const TAIL_BYTES = 256 * 1024;

/**
 * The name set with Claude Code's built-in /rename: the last `custom-title`
 * entry for this session in its transcript. Reads only the tail of the file,
 * so it stays fast on transcripts of tens of MB. Null if there is none.
 */
export function readCustomTitle(transcriptPath: string | undefined, sessionId: string): string | null {
  if (!transcriptPath) return null;
  let fd: number | undefined;
  try {
    fd = openSync(transcriptPath, 'r');
    const size = fstatSync(fd).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]!;
      if (!line.includes('"custom-title"')) continue;
      try {
        const e = JSON.parse(line) as { type?: string; customTitle?: unknown; sessionId?: string };
        if (e.type === 'custom-title' && typeof e.customTitle === 'string' && e.customTitle.trim() && (!e.sessionId || e.sessionId === sessionId)) {
          return e.customTitle.trim().slice(0, 120);
        }
      } catch {
        // first line of the tail may be cut mid-entry
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
