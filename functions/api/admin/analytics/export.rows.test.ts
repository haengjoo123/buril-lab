import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase, fakeUuid, type FakeRow } from '../../../../src/testing/fakePostgrest'

const admin = vi.hoisted(() => ({ client: null as unknown }))

vi.mock('./_shared', async (importOriginal) => ({
  ...await importOriginal<typeof import('./_shared')>(),
  requireAnalyticsExportAdmin: async () => ({
    ok: true, context: { adminClient: admin.client, identity: { id: 'operator', email: 'operator@example.test' } },
  }),
}))

import { onRequestPost } from './export'

const FROM = '2026-10-01T00:00:00.000Z'
const TO = '2026-12-01T00:00:00.000Z'
const START = Date.parse(FROM)

/**
 * Oldest first. Seven events share each timestamp, so that a page ends between events of one instant,
 * and the next seven differ only in the microseconds, which PostgreSQL keeps and `Date` drops.
 */
function events(count: number, overrides: FakeRow = {}): FakeRow[] {
  return Array.from({ length: count }, (_, index) => ({
    id: fakeUuid(index), session_id: `session-${index % 40}`,
    created_at: new Date(START + Math.floor(index / 14) * 1000).toISOString()
      .replace('Z', `${index % 14 < 7 ? '001' : '002'}+00:00`),
    query_sanitized: `query-${index}`, query_type: 'name', search_channel: 'text', outcome: 'matched',
    chemical_result_count: 1, product_result_count: 0, cabinet_result_count: 0, latency_ms: 12,
    matched_cas: null, matched_standard_name: null, search_analytics_actions: [], waste_log_items: [],
    ...overrides,
  }))
}

let tables: Record<string, FakeRow[]>
let requests: URL[]

async function exportCsv(rows: FakeRow[] | (() => FakeRow[]), body: Record<string, unknown> = {}) {
  tables = {
    get search_analytics_events() { return typeof rows === 'function' ? rows() : rows },
    analytics_export_audits: [],
  }
  const fake = createFakeSupabase(tables)
  admin.client = fake.client
  requests = fake.requests
  const response = await onRequestPost({
    env: {} as never,
    request: new Request('https://burillab.com/api/admin/analytics/export', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: TO, reason: 'Monthly review', ...body }),
    }),
  })
  // `response.text()` would drop the byte order mark that Excel needs.
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer())
  return { status: response.status, text, lines: text.replace(/^\ufeff/, '').split('\r\n').slice(1, -1) }
}

const queriesIn = (lines: string[]) => lines.map((line) => line.split(',')[3].replace(/"/g, ''))
const inOrder = (rows: FakeRow[]) => [...rows].sort((a, b) => (
  String(a.created_at).localeCompare(String(b.created_at)) || (String(a.id) < String(b.id) ? -1 : 1)
))

describe('analytics CSV export of many events', () => {
  beforeEach(() => { vi.restoreAllMocks() })

  it('writes all 2,500 events once, oldest first, and audits that number', async () => {
    const rows = events(2500)
    const { status, lines } = await exportCsv(rows)
    expect(status).toBe(200)
    expect(lines).toHaveLength(2500)
    expect(queriesIn(lines)).toEqual(inOrder(rows).map((row) => row.query_sanitized))
    expect(lines.at(-1)).toContain('"event-002500"')
    expect(tables.analytics_export_audits).toMatchObject([{ row_count: 2500, reason: 'Monthly review' }])
  })

  it('applies the outcome filter to every page', async () => {
    const wanted = events(1500, { outcome: 'no_result' })
    const other = events(1500).map((row, index) => ({ ...row, id: fakeUuid(index + 5000) }))
    const { lines } = await exportCsv([...wanted, ...other], { outcome: 'no_result' })
    expect(queriesIn(lines)).toEqual(inOrder(wanted).map((row) => row.query_sanitized))
    expect(lines.every((line) => line.includes('"no_result"'))).toBe(true)
  })

  it('refuses more than 50,000 events instead of releasing a shortened file', async () => {
    const { status, text } = await exportCsv(events(50_001))
    expect(status).toBe(413)
    expect(JSON.parse(text)).toEqual({ error: 'Export exceeds 50,000 events. Narrow the filters.' })
    expect(tables.analytics_export_audits).toEqual([])
  }, 30_000)

  it('refuses more than 50,000 expanded rows', async () => {
    const items = Array.from({ length: 25 }, (_, index) => ({
      waste_log_id: `batch-${index}`, chemical_name: 'Acetone', waste_logs: null,
    }))
    const { status, text } = await exportCsv(events(2001, { waste_log_items: items }))
    expect(status).toBe(413)
    expect(JSON.parse(text)).toEqual({ error: 'Expanded export exceeds 50,000 rows. Narrow the filters.' })
  }, 30_000)

  it('releases no file when a later page fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const rows = events(2500)
    let reads = 0
    const { status } = await exportCsv(() => {
      if ((reads += 1) > 1) throw new Error('connection lost')
      return rows
    })
    expect(reads).toBe(2)
    expect(status).toBe(500)
    expect(tables.analytics_export_audits).toEqual([])
  })

  it('keeps one request and the same file when everything fits in one response', async () => {
    const rows = events(1000)
    const { status, text, lines } = await exportCsv(rows)
    expect(status).toBe(200)
    expect(requests.filter((url) => url.pathname.endsWith('search_analytics_events'))).toHaveLength(1)
    expect(text.startsWith('\ufeff"date_kst","event_token","session_token"')).toBe(true)
    expect(lines[0]).toBe(`"2026-10-01","event-000001","session-000001","${inOrder(rows)[0].query_sanitized}","name","text",`
      + `"matched","1","0","0","12",${Array(15).fill('""').join(',')}`)
    expect(lines).toHaveLength(1000)
  })
})
