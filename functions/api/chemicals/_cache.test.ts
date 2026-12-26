import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChemicalEnrichmentResult } from '../../../src/types'
import {
  CHEMICAL_CACHE_ROW_VERSION,
  CHEMICAL_ENRICHMENT_RESULT_VERSION,
  getChemicalCacheExpiry,
} from './_cache'
import { chemicalCacheReadKeys, chemicalCacheWriteKeys, chemicalIdentityKey, chemicalLookupItem } from './_identity'

const result = (overrides: Partial<ChemicalEnrichmentResult> = {}): ChemicalEnrichmentResult => ({
  requestId: 'cache-test',
  overallStatus: 'complete',
  identity: {
    status: 'verified',
    casNumber: '127-09-3',
    pubchemCid: 31372,
    equivalentPubchemCids: [31372, 517045],
    standardInchiKey: 'VMHLLURERBWHNL-UHFFFAOYSA-M',
    evidence: [],
  },
  hazard: {
    status: 'not_classified',
    hCodes: [],
    hazardStatements: [],
    pictograms: [],
    hazardFlags: [],
    sources: [{ source: 'pubchem', sourceId: '517045' }],
    fetchedAt: '2026-08-17T00:00:00.000Z',
  },
  referencePh: { status: 'source_absent', source: 'kosha' },
  phCatalog: {
    status: 'matched',
    id: 'sodium-acetate',
    candidateIds: ['sodium-acetate'],
    matchedBy: 'inchi_key',
    catalogVersion: 'test',
  },
  enrichmentVersion: 3,
  ...overrides,
})

describe('chemical enrichment cache policy', () => {
  afterEach(() => vi.useRealTimers())

  it('keeps the result format version and raises only the version of the shared rows', () => {
    expect(CHEMICAL_ENRICHMENT_RESULT_VERSION).toBe(3)
    expect(CHEMICAL_CACHE_ROW_VERSION).toBe(4)
  })

  it('files a request under the identity that is looked up, not under everything it claims', () => {
    const everything = {
      requestId: 'one',
      name: ' Sodium   Acetate ',
      molecularFormula: 'C2H3NaO2',
      molecularWeight: 82.03,
      casNumber: '127-09-3',
      pubchemCid: 31372,
      standardInchiKey: 'VMHLLURERBWHNL-UHFFFAOYSA-M',
    }
    expect(chemicalIdentityKey(everything)).toBe('cid:31372|cas:127-09-3')
    expect(chemicalLookupItem(everything)).toEqual({ requestId: 'one', pubchemCid: 31372, casNumber: '127-09-3' })

    const withoutCid = { ...everything, pubchemCid: undefined }
    expect(chemicalIdentityKey(withoutCid)).toBe('inchikey:VMHLLURERBWHNL-UHFFFAOYSA-M|cas:127-09-3')
    expect(chemicalLookupItem(withoutCid)).toEqual({
      requestId: 'one', standardInchiKey: 'VMHLLURERBWHNL-UHFFFAOYSA-M', casNumber: '127-09-3',
    })

    const named = { requestId: 'one', name: everything.name, molecularFormula: 'C2H3NaO2' }
    expect(chemicalIdentityKey({ ...named, casNumber: '127-09-3' })).toBe('cas:127-09-3')
    expect(chemicalIdentityKey(named)).toBe('name:sodium acetate')
    expect(chemicalLookupItem(named)).toEqual({ requestId: 'one', name: 'Sodium Acetate' })
  })

  it('keeps letter case only for names that KOSHA resolves, because KOSHA tells them apart', () => {
    expect(chemicalIdentityKey({ requestId: 'one', name: 'N,N-디메틸포름아미드' })).toBe('name:N,N-디메틸포름아미드')
    expect(chemicalIdentityKey({ requestId: 'one', name: 'N,N-Dimethylformamide' })).toBe('name:n,n-dimethylformamide')
  })

  it('reads by structure and CAS number but writes only what the lookup itself proved', () => {
    const cart = { requestId: 'one', pubchemCid: 31372, casNumber: '127-09-3' }
    expect(chemicalCacheReadKeys(cart)).toEqual(['cid:31372|cas:127-09-3', 'cas:127-09-3', 'cid:31372'])
    expect(chemicalCacheReadKeys({ requestId: 'one', casNumber: '127-09-3' })).toEqual(['cas:127-09-3'])

    const found = (method: 'exact_cas' | 'primary_cid' | 'exact_name', status: 'verified' | 'ambiguous' = 'verified') => result({
      identity: { ...result().identity, status, evidence: [{ source: 'pubchem', sourceId: '31372', method }] },
    })
    expect(chemicalCacheWriteKeys(cart, found('primary_cid'))).toEqual(['cid:31372|cas:127-09-3'])
    expect(chemicalCacheWriteKeys({ requestId: 'one', casNumber: '127-09-3' }, found('exact_cas'))).toEqual(['cas:127-09-3'])
    expect(chemicalCacheWriteKeys({ requestId: 'one', name: 'Sodium acetate' }, found('exact_name')))
      .toEqual(['name:sodium acetate', 'cid:31372'])
    expect(chemicalCacheWriteKeys({ requestId: 'one', name: 'Sodium acetate' }, found('exact_name', 'ambiguous')))
      .toEqual(['name:sodium acetate'])
    expect(chemicalCacheWriteKeys({ requestId: 'one', name: '아세트산 나트륨' }, found('exact_cas')))
      .toEqual(['name:아세트산 나트륨', 'cas:127-09-3'])
  })

  it('counts the age from the lookup, so rereading a row does not keep it forever', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-20T00:00:00.000Z'))
    expect(getChemicalCacheExpiry(result({ hazard: { ...result().hazard, fetchedAt: '2026-08-17T00:00:00.000Z' } }))?.toISOString())
      .toBe('2026-08-24T00:00:00.000Z')
  })

  it('applies status-specific TTLs and never caches transient errors', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-17T00:00:00.000Z'))
    expect(getChemicalCacheExpiry(result())?.toISOString()).toBe('2026-08-24T00:00:00.000Z')
    expect(getChemicalCacheExpiry(result({ overallStatus: 'needs_review', hazard: {
      ...result().hazard,
      status: 'source_absent',
    } }))?.toISOString()).toBe('2026-08-17T01:00:00.000Z')
    expect(getChemicalCacheExpiry(result({ overallStatus: 'needs_review', identity: {
      status: 'not_found', equivalentPubchemCids: [], evidence: [],
    } }))?.toISOString()).toBe('2026-08-17T00:05:00.000Z')
    expect(getChemicalCacheExpiry(result({ overallStatus: 'retryable', hazard: {
      ...result().hazard,
      status: 'transient_error',
    } }))).toBeNull()
  })

  it('locks the new public cache table to the server role in the migration', () => {
    const sql = readFileSync(resolve(
      'supabase/legacy_migrations/20260817010927_chemical_enrichment_cache.sql',
    ), 'utf8').toLowerCase()
    expect(sql).toContain('alter table public.chemical_enrichment_cache enable row level security')
    expect(sql).toContain('revoke all on table public.chemical_enrichment_cache from public, anon, authenticated')
    expect(sql).toContain('grant select, insert, update, delete on table public.chemical_enrichment_cache to service_role')
  })

  it('locks KOSHA source caches and leases to the service role', () => {
    const sql = readFileSync(resolve(
      'supabase/legacy_migrations/20260817034449_chemical_source_cache_and_leases.sql',
    ), 'utf8').toLowerCase()
    expect(sql).toContain('alter table public.chemical_source_cache enable row level security')
    expect(sql).toContain('revoke all on table public.chemical_source_cache from public, anon, authenticated')
    expect(sql).toContain('revoke all on table public.chemical_enrichment_leases from public, anon, authenticated')
    expect(sql).toContain('grant execute on function public.try_acquire_chemical_enrichment_lease')
    expect(sql).toContain('to service_role')
  })
})
