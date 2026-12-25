import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { name: string; cache_status: string; expires_at: string }

const database = vi.hoisted(() => ({ tables: {} as Record<string, unknown[]>, requests: 0, broken: false }))

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      const filters: Array<(row: Row) => boolean> = []
      let removing = false
      let range: [number, number] = [0, Infinity]
      const rows = () => database.tables[table] as Row[]
      const matches = (row: Row) => filters.every((filter) => filter(row))
      const query = {
        select: () => query,
        delete: () => { removing = true; return query },
        eq: (column: keyof Row, value: string) => { filters.push((row) => row[column] === value); return query },
        lte: (column: keyof Row, value: string) => { filters.push((row) => row[column] <= value); return query },
        order: () => query,
        range: (from: number, to: number) => { range = [from, to]; return query },
        throwOnError: () => query,
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
          database.requests += 1
          if (database.broken) return reject(new Error('database is down'))
          if (removing) {
            database.tables[table] = rows().filter((row) => !matches(row))
            return resolve({ data: null, error: null })
          }
          const sorted = [...rows()].sort((left, right) => right.expires_at.localeCompare(left.expires_at))
          return resolve({ data: sorted.slice(range[0], range[1] + 1), error: null })
        },
      }
      return query
    },
  }),
}))

import { limitSharedCaches, MAX_SHARED_CACHE_ROWS } from './_cacheLimits'

const env = { SUPABASE_URL: 'https://db.example.test', SUPABASE_SERVICE_ROLE_KEY: 'server-key' }
const everyTime = () => 0
const at = (minutesFromNow: number) => new Date(Date.UTC(2026, 11, 18) + minutesFromNow * 60_000).toISOString()
const rows = (count: number, name: string, status: string, firstExpiry: number): Row[] =>
  Array.from({ length: count }, (_, index) => ({
    name: `${name} ${index}`, cache_status: status, expires_at: at(firstExpiry + index / 1000),
  }))
const names = (table: string) => (database.tables[table] as Row[]).map((row) => row.name)

describe('bound on the shared chemical caches', () => {
  beforeEach(() => {
    database.requests = 0
    database.broken = false
    database.tables = { chemical_enrichment_cache: [], chemical_source_cache: [] }
  })

  it('does nothing in most requests', async () => {
    await limitSharedCaches(env, () => 0.5)
    expect(database.requests).toBe(0)
  })

  it('keeps every row in normal use, expired ones included', async () => {
    const normal = [...rows(300, 'old answer', 'complete', -100_000), ...rows(300, 'unknown name', 'not_found', -100)]
    database.tables.chemical_enrichment_cache = normal
    database.tables.chemical_source_cache = rows(100, 'source', 'source_absent', -100)
    await limitSharedCaches(env, everyTime)
    expect(database.tables.chemical_enrichment_cache).toEqual(normal)
    expect(names('chemical_source_cache')).toHaveLength(100)
  })

  it('drops made-up names first and keeps the answers people are shown', async () => {
    database.tables.chemical_enrichment_cache = [
      ...rows(400, 'old answer', 'complete', -100_000),
      ...rows(MAX_SHARED_CACHE_ROWS, 'made up', 'not_found', 0),
    ]
    database.tables.chemical_source_cache = [
      ...rows(100, 'kosha', 'complete', 5),
      ...rows(MAX_SHARED_CACHE_ROWS, 'random number', 'source_absent', 10),
    ]
    await limitSharedCaches(env, everyTime)
    expect(names('chemical_enrichment_cache')).toEqual(rows(400, 'old answer', 'complete', 0).map((row) => row.name))
    expect(names('chemical_source_cache')).toEqual(rows(100, 'kosha', 'complete', 0).map((row) => row.name))
  })

  it('drops the answers that expired longest ago when that is not enough', async () => {
    database.tables.chemical_enrichment_cache = [
      ...rows(500, 'old answer', 'complete', -100_000),
      ...rows(MAX_SHARED_CACHE_ROWS, 'recent answer', 'complete', 0),
    ]
    await limitSharedCaches(env, everyTime)
    expect(names('chemical_enrichment_cache')).toHaveLength(MAX_SHARED_CACHE_ROWS)
    expect(names('chemical_enrichment_cache').some((name) => name.startsWith('old answer'))).toBe(false)
  })

  it('never fails the request it runs after', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    database.broken = true
    await expect(limitSharedCaches(env, everyTime)).resolves.toBeUndefined()
    await expect(limitSharedCaches({}, everyTime)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})
