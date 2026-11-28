import { expect, test } from 'claude-code/testing'
import type { EngineInterface as $ } from 'claude-code'

import { BUCKET_MS, KEEP, Meter, bucketOf, flush, measure, parseIdleMs } from './usage'

const calls: string[][] = []
const posts: { url: string; method?: string; headers?: Record<string, string>; body?: string }[] = []
let idle = '"HIDIdleTime" = 1000000000'
let status = 200
let boom = false

// measure and flush only use $.process.run and $.http.fetch, so a stand-in for
// those two is enough; the engine's test $ has neither.
const $ = {
  process: {
    run: async (argv: string[]) => {
      calls.push([...argv])
      return { exitCode: 0, stdout: idle, stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
    },
  },
  http: {
    fetch: async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      posts.push({ url, method: init?.method, headers: init?.headers, body: init?.body })
      if (boom) throw new Error('down')
      return { status, ok: status < 300, headers: {}, text: '{}' }
    },
  },
} as unknown as $

function reset() {
  calls.length = 0
  posts.length = 0
  idle = '"HIDIdleTime" = 1000000000'
  status = 200
  boom = false
}

const b = (n: number) => ({ bucket: n, agent_id: 'a', term_id: 't' })
const F = { probedAt: 0, targetId: 'agent-a', note: null, termId: 'term-1' }

test('bucketOf and parseIdleMs', () => {
  expect(bucketOf(BUCKET_MS * 7 + 5)).toBe(7)
  expect(parseIdleMs('|   "HIDIdleTime" = 5000000000')).toBe(5000)
  expect(parseIdleMs('nothing here')).toBeNull()
  expect(parseIdleMs('')).toBeNull()
})

test('Meter dedupes a bucket and keeps the newest KEEP on restore', () => {
  const m = new Meter()
  expect(m.add(b(1))).toBe(true)
  expect(m.add(b(1))).toBe(false)
  expect(m.size()).toBe(1)
  expect(m.take()).toEqual([b(1)])
  expect(m.size()).toBe(0)
  m.restore(Array.from({ length: 200 }, (_, i) => b(i)))
  expect(m.size()).toBe(KEEP)
  expect(m.take()[0]).toEqual(b(20))
})

test('measure records only a focused agent with no note', async () => {
  reset()
  const m = new Meter()
  await measure($, { ...F, targetId: null }, 100_000, m)
  await measure($, { ...F, note: 'iTerm2 not frontmost' }, 200_000, m)
  expect(m.size()).toBe(0)
  await measure($, F, 300_000, m)
  expect(m.take()).toEqual([{ bucket: 30, agent_id: 'agent-a', term_id: 'term-1' }])
})

test('measure skips when the user has been idle over 120 s', async () => {
  reset()
  const m = new Meter()
  idle = '"HIDIdleTime" = 121000000000'
  await measure($, F, 100_000, m)
  expect(m.size()).toBe(0)
  idle = '"HIDIdleTime" = 119000000000'
  await measure($, F, 110_000, m)
  expect(m.size()).toBe(1)
})

test('measure runs ioreg at most once per bucket', async () => {
  reset()
  const m = new Meter()
  for (const t of [100_000, 102_000, 104_500, 109_999]) await measure($, F, t, m)
  expect(calls.filter(c => c[0] === 'ioreg').length).toBe(1)
  idle = '"HIDIdleTime" = 999000000000'
  await measure($, F, 110_000, m)
  await measure($, F, 111_000, m)
  expect(calls.filter(c => c[0] === 'ioreg').length).toBe(2)
  expect(m.size()).toBe(1)
})

test('flush clears on success', async () => {
  reset()
  const m = new Meter()
  m.add(b(1))
  m.add(b(2))
  await flush($, { url: 'https://spine.test/', token: 'tok' }, m)
  expect(m.size()).toBe(0)
  expect(posts).toHaveLength(1)
  expect(posts[0].url).toBe('https://spine.test/usage')
  expect(posts[0].method).toBe('POST')
  expect(posts[0].headers?.authorization).toBe('Bearer tok')
  expect(JSON.parse(posts[0].body ?? '')).toEqual({ buckets: [b(1), b(2)] })
})

test('flush keeps buckets when the post fails', async () => {
  reset()
  const m = new Meter()
  m.add(b(1))
  const cfg = { url: 'https://spine.test', token: 't' }
  boom = true
  await flush($, cfg, m)
  expect(m.size()).toBe(1)
  boom = false
  status = 500
  await flush($, cfg, m)
  expect(m.size()).toBe(1)
  await flush($, null, m)
  expect(m.size()).toBe(1)
  expect(posts).toHaveLength(2)
  status = 200
  await flush($, cfg, m)
  expect(m.size()).toBe(0)
})

test('the buffer holds the newest KEEP with no config to send to', async () => {
  reset()
  const m = new Meter()
  for (let i = 0; i < 200; i++) m.add(b(i))
  expect(m.size()).toBe(KEEP)
  await flush($, null, m)
  expect(m.size()).toBe(KEEP)
  expect(posts).toHaveLength(0)
  const kept = m.take()
  expect(kept[0]).toEqual(b(200 - KEEP))
  expect(kept.at(-1)).toEqual(b(199))
})
