import type { EngineInterface as $ } from 'claude-code'

import type { FocusCache } from '../types'

// Usage: the focus pane's poll counts which iTerm2 split is in front, in
// 10-second buckets, and sends them to Spine (POST /usage) once a minute. It
// counts whether or not the pane is drawn. No keystrokes or screen contents are
// read: a bucket is just (time, agent, split). Idle time (ioreg) keeps a tab
// left in front over lunch from counting. Every step fails quiet.

export const BUCKET_MS = 10_000
/** Longer without input than this and the front tab is not being used. */
export const IDLE_MS = 120_000
export const FLUSH_MS = 60_000
/** The most buckets kept while Spine is unreachable: 30 minutes. */
export const KEEP = 180

export type Bucket = { bucket: number; agent_id: string; term_id: string | null }

export const bucketOf = (nowMs: number) => Math.floor(nowMs / BUCKET_MS)

/** ioreg's HIDIdleTime (ns) in ms; null when the output has none. */
export function parseIdleMs(ioreg: string): number | null {
  const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(ioreg)
  return m?.[1] ? Math.floor(Number(m[1]) / 1e6) : null
}

export class Meter {
  private buf: Bucket[] = []
  private last: number | null = null
  /** The bucket measure last looked at, counted or not, so it asks ioreg once per bucket. */
  tried: number | null = null

  /** Adds a bucket unless it's the one last added. Returns whether it was new. */
  add(b: Bucket): boolean {
    if (this.last === b.bucket) return false
    this.last = b.bucket
    this.buf.push(b)
    // Unsent buckets never pile up past KEEP, config or no config.
    if (this.buf.length > KEEP) this.buf = this.buf.slice(-KEEP)
    return true
  }

  /** Removes and returns everything buffered. */
  take(): Bucket[] {
    const out = this.buf
    this.buf = []
    return out
  }

  /** Puts unsent buckets back in front, then trims to the newest KEEP. */
  restore(b: Bucket[]) {
    this.buf = [...b, ...this.buf].slice(-KEEP)
  }

  size() {
    return this.buf.length
  }
}

async function sh($: $, argv: string[]): Promise<string | null> {
  try {
    const r = await $.process.run(argv, { timeoutMs: 2000 })
    return r.exitCode === 0 ? r.stdout.trim() || null : null
  } catch {
    return null
  }
}

/** Counts this bucket for the focused split, unless nothing is focused or the user has been away. */
export async function measure($: $, f: FocusCache, nowMs: number, meter: Meter): Promise<void> {
  if (!f.targetId || f.note !== null) return
  const bucket = bucketOf(nowMs)
  if (meter.tried === bucket) return
  meter.tried = bucket
  const idle = parseIdleMs((await sh($, ['ioreg', '-c', 'IOHIDSystem', '-d', '4'])) ?? '')
  if (idle !== null && idle > IDLE_MS) return
  meter.add({ bucket, agent_id: f.targetId, term_id: f.termId ?? null })
}

/** Sends what is buffered; on any failure it goes back in the buffer. */
export async function flush($: $, cfg: { url: string; token: string } | null, meter: Meter): Promise<void> {
  if (!cfg || meter.size() === 0) return
  const all = meter.take()
  try {
    const r = await $.http.fetch(`${cfg.url.replace(/\/+$/, '')}/usage`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
      // KEEP is under the 500 one POST /usage takes, so all of it goes.
      body: JSON.stringify({ buckets: all }),
    })
    // Spine drops what it can't place itself, so any 2xx clears the buffer.
    if (r.status < 200 || r.status >= 300) meter.restore(all)
  } catch {
    meter.restore(all)
  }
}
