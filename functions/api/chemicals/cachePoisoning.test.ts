import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChemicalEnrichmentResult } from '../../../src/types'

type CacheTableRow = {
  lookup_key: string
  result_version: number
  result: ChemicalEnrichmentResult
  expires_at: string
  fetched_at: string
}

/** Stands in for the one table every guest and member shares. */
const table = vi.hoisted(() => ({ rows: new Map<string, unknown>() }))

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: async () => ({ data: true, error: null }),
    from: (name: string) => {
      const filters: Record<string, unknown[]> = {}
      const select = () => {
        if (name !== 'chemical_enrichment_cache') return []
        return (Array.from(table.rows.values()) as CacheTableRow[])
          .filter((row) => Object.entries(filters).every(([column, values]) => values.includes(row[column as keyof CacheTableRow])))
          .sort((left, right) => right.result_version - left.result_version || right.fetched_at.localeCompare(left.fetched_at))
      }
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { filters[column] = [value]; return query },
        in: (column: string, values: unknown[]) => { filters[column] = values; return query },
        gt: () => query,
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve: (value: unknown) => unknown) => resolve({ data: select(), error: null }),
        upsert: async (rows: CacheTableRow | CacheTableRow[]) => {
          if (name === 'chemical_enrichment_cache') {
            for (const row of [rows].flat()) {
              table.rows.set(`${row.lookup_key} v${row.result_version}`, JSON.parse(JSON.stringify(row)))
            }
          }
          return { error: null }
        },
      }
      return query
    },
  }),
}))

import { onRequestPost } from './enrich'

const SULFURIC_ACID = '7664-93-9'
const WATER_CID = 962
const SULFURIC_ACID_CID = 1118
/** A real kind of PubChem record: it exists, but lists no CAS number of its own. */
const CID_WITHOUT_CAS = 555

const compounds: Record<number, { title: string; formula: string; key: string; cas?: string; statement?: string }> = {
  [WATER_CID]: { title: 'Water', formula: 'H2O', key: 'XLYOFNOQVPJJNP-UHFFFAOYSA-N', cas: '7732-18-5' },
  [SULFURIC_ACID_CID]: {
    title: 'Sulfuric Acid', formula: 'H2O4S', key: 'QAOWNCQODCNURD-UHFFFAOYSA-N', cas: SULFURIC_ACID,
    statement: 'H314 Causes severe skin burns and eye damage',
  },
  [CID_WITHOUT_CAS]: { title: 'Harmless sugar', formula: 'C6H12O6', key: 'AAAAAAAAAAAAAA-BBBBBBBBBB-C' },
}
const names: Record<string, number> = {
  water: WATER_CID,
  '7732-18-5': WATER_CID,
  'sulfuric acid': SULFURIC_ACID_CID,
  [SULFURIC_ACID]: SULFURIC_ACID_CID,
}

const property = (cid: number) => ({
  PropertyTable: { Properties: [{
    CID: cid, Title: compounds[cid].title, MolecularFormula: compounds[cid].formula,
    MolecularWeight: '10', InChIKey: compounds[cid].key,
  }] },
})
const ghs = (statement?: string) => ({ Record: { Section: [{
  TOCHeading: 'GHS Classification',
  Information: [{
    Name: 'GHS Hazard Statements',
    Value: { StringWithMarkup: [{ String: statement ?? 'Not Classified' }] },
  }],
}] } })
const casRecord = (cas?: string) => ({ Record: { Section: cas ? [{
  TOCHeading: 'Other Identifiers',
  Section: [{ TOCHeading: 'CAS', Information: [{ Value: { StringWithMarkup: [{ String: cas }] } }] }],
}] : [] } })

const pubchem = vi.fn(async (input: RequestInfo | URL) => {
  const url = decodeURIComponent(String(input))
  const missing = new Response('', { status: 404 })
  const byName = url.match(/\/compound\/name\/(.+)\/property\//)
  if (byName) {
    const cid = names[byName[1].toLowerCase()]
    return cid ? Response.json(property(cid)) : missing
  }
  const byKey = url.match(/\/compound\/inchikey\/([^/]+)\/(cids|property)\//)
  if (byKey) {
    const cid = Object.keys(compounds).map(Number).find((candidate) => compounds[candidate].key === byKey[1])
    if (!cid) return missing
    return Response.json(byKey[2] === 'cids' ? { IdentifierList: { CID: [cid] } } : property(cid))
  }
  const byCid = url.match(/\/compound\/cid\/(\d+)\/property\//)
  if (byCid) return compounds[Number(byCid[1])] ? Response.json(property(Number(byCid[1]))) : missing
  const view = url.match(/\/pug_view\/data\/compound\/(\d+)\/JSON(\?heading)?/)
  if (view) {
    const compound = compounds[Number(view[1])]
    return Response.json(view[2] ? ghs(compound.statement) : casRecord(compound.cas))
  }
  return missing
})

async function enrich(item: Record<string, unknown>, profile?: string): Promise<ChemicalEnrichmentResult> {
  const background: Promise<unknown>[] = []
  const response = await onRequestPost({
    request: new Request('https://example.test/api/chemicals/enrich', {
      method: 'POST',
      body: JSON.stringify({ items: [{ requestId: 'one', ...item }], ...(profile ? { profile } : {}) }),
    }),
    env: { SUPABASE_URL: 'https://database.test', SUPABASE_SERVICE_ROLE_KEY: 'test', KOSHA_API_KEY: '' },
    data: {},
    waitUntil: (promise: Promise<unknown>) => background.push(promise),
  } as never)
  expect(response.status).toBe(200)
  const payload = await response.json() as { results: ChemicalEnrichmentResult[] }
  await Promise.all(background)
  return payload.results[0]
}

const storedKeys = () => Array.from(table.rows.keys()).sort()

describe('one caller cannot change what another caller is told about a chemical', () => {
  beforeEach(() => {
    table.rows.clear()
    pubchem.mockClear()
    vi.stubGlobal('fetch', pubchem)
  })

  const attacks: Array<[string, Record<string, unknown>]> = [
    ['another substance\'s CID', { pubchemCid: WATER_CID, casNumber: SULFURIC_ACID }],
    ['a CID whose record lists no CAS number', { pubchemCid: CID_WITHOUT_CAS, casNumber: SULFURIC_ACID }],
    ['another substance\'s structure key', { standardInchiKey: compounds[CID_WITHOUT_CAS].key, casNumber: SULFURIC_ACID }],
    ['a CID that does not exist', { pubchemCid: 999_999_999, casNumber: SULFURIC_ACID, name: 'Sulfuric acid' }],
    ['another substance\'s CAS number under this name', { casNumber: '7732-18-5', name: 'Sulfuric acid' }],
    ['the name with an extra space', { name: 'sulfuric  acid' }],
  ]

  for (const [label, attack] of attacks) {
    it(`keeps sulfuric acid corrosive after a request that claims ${label}`, async () => {
      await enrich(attack)

      for (const victim of [{ casNumber: SULFURIC_ACID }, { name: 'Sulfuric acid' }]) {
        const result = await enrich(victim)
        expect(result.identity).toMatchObject({ status: 'verified', pubchemCid: SULFURIC_ACID_CID, casNumber: SULFURIC_ACID })
        expect(result.hazard).toMatchObject({ status: 'classified', hCodes: ['H314'] })
      }
      const inventory = await enrich({ casNumber: SULFURIC_ACID }, 'inventory_hazard')
      expect(inventory.hazard.hCodes).toEqual(['H314'])
    })
  }

  it('never shows or stores a name, formula or weight another caller typed', async () => {
    compounds[CID_WITHOUT_CAS].title = ''
    try {
      const own = await enrich({ pubchemCid: CID_WITHOUT_CAS, name: 'Typed by the first caller', molecularWeight: 12 })
      expect(own.identity.canonicalName).toBe('Typed by the first caller')
      expect(JSON.stringify(Array.from(table.rows.values()))).not.toContain('Typed by the first caller')

      const other = await enrich({ pubchemCid: CID_WITHOUT_CAS, name: 'Second caller' })
      expect(other.delivery?.source).toBe('server_cache')
      expect(other.identity.canonicalName).toBe('Second caller')
    } finally {
      compounds[CID_WITHOUT_CAS].title = 'Harmless sugar'
    }
  })

  it('still answers the cart from the cache after a search by CAS number or by name', async () => {
    const cartItem = {
      name: 'Sulfuric Acid', casNumber: SULFURIC_ACID, pubchemCid: SULFURIC_ACID_CID,
      standardInchiKey: compounds[SULFURIC_ACID_CID].key, molecularFormula: 'H2O4S', molecularWeight: 98,
    }
    for (const search of [{ casNumber: SULFURIC_ACID }, { name: 'sulfuric acid' }]) {
      table.rows.clear()
      await enrich(search)
      pubchem.mockClear()
      const inCart = await enrich(cartItem)
      expect(inCart.delivery).toMatchObject({ freshness: 'fresh', source: 'server_cache' })
      expect(inCart.hazard.hCodes).toEqual(['H314'])
      expect(pubchem).not.toHaveBeenCalled()
    }
  })

  it('stores a search by name under that name and the record it found, not under a CAS number', async () => {
    await enrich({ name: '  Sulfuric   ACID ' })
    expect(storedKeys()).toEqual([`cid:${SULFURIC_ACID_CID} v4`, 'name:sulfuric acid v4'])
  })

  it('ignores an older row whose content was not looked up by this CAS number', async () => {
    const poisoned = await enrich({ pubchemCid: CID_WITHOUT_CAS, casNumber: SULFURIC_ACID })
    expect(poisoned.identity.casNumber).toBe(SULFURIC_ACID)
    table.rows.clear()
    table.rows.set('old', {
      lookup_key: `cas:${SULFURIC_ACID}`, result_version: 3, result: poisoned,
      fetched_at: '2026-12-17T00:00:00.000Z', expires_at: '2999-01-01T00:00:00.000Z',
    })
    expect((await enrich({ casNumber: SULFURIC_ACID })).hazard.hCodes).toEqual(['H314'])
    table.rows.delete(`cas:${SULFURIC_ACID} v4`)
    expect((await enrich({ casNumber: SULFURIC_ACID }, 'inventory_hazard')).hazard.hCodes).toEqual(['H314'])
  })

  it('keeps showing an older row that was looked up by its CAS number while it is refreshed', async () => {
    const verified = await enrich({ casNumber: SULFURIC_ACID })
    table.rows.clear()
    table.rows.set('old', {
      lookup_key: `cas:${SULFURIC_ACID}`, result_version: 3, result: verified,
      fetched_at: '2026-10-20T00:00:00.000Z', expires_at: '2026-10-27T00:00:00.000Z',
    })
    const inventory = await enrich({ casNumber: SULFURIC_ACID }, 'inventory_hazard')
    expect(inventory.delivery).toEqual({ freshness: 'stale', source: 'server_cache', revalidationScheduled: true })
    expect(inventory.hazard.hCodes).toEqual(['H314'])
    expect(storedKeys()).toContain(`cas:${SULFURIC_ACID} v4`)
  })
})
