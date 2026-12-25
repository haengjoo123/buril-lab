import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { ChemicalEnrichmentRequestItem, ChemicalEnrichmentResult } from '../../../src/types'
import { chemicalCacheReadKeys, chemicalCacheWriteKeys, resultAnswersRequest } from './_identity'

export interface ChemicalCacheEnv {
  SUPABASE_URL?: string
  VITE_SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
}

interface CacheRow {
  lookup_key: string
  result: ChemicalEnrichmentResult | null
  expires_at: string | null
  fetched_at: string | null
  result_version: number
}

export interface ChemicalEnrichmentCacheHit {
  result: ChemicalEnrichmentResult
  freshness: 'fresh' | 'stale'
  resultVersion: number
  /** The row this came from, which is also the only row an updated copy may be written back to. */
  lookupKey: string
}

export const CHEMICAL_ENRICHMENT_RESULT_VERSION = 3
/**
 * Version of the rows in `chemical_enrichment_cache`. Up to version 3 a result was also filed under
 * identifiers its caller had only claimed, so those rows do not prove what their key says.
 */
export const CHEMICAL_CACHE_ROW_VERSION = 4
const LEGACY_CACHE_ROW_VERSIONS = [3, 2]

export function createChemicalCacheAdminClient(env: ChemicalCacheEnv): SupabaseClient | null {
  const url = env.SUPABASE_URL?.trim() || env.VITE_SUPABASE_URL?.trim()
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

export function getChemicalCacheExpiry(result: ChemicalEnrichmentResult): Date | null {
  if (result.overallStatus === 'retryable' || result.hazard.status === 'transient_error') return null
  const ttl = result.overallStatus === 'complete'
    ? 7 * 24 * 60 * 60 * 1000
    : result.identity.status === 'not_found'
      ? 5 * 60 * 1000
      : 60 * 60 * 1000
  // A row is written again whenever it is read, so its age counts from the lookup, not from now.
  // Otherwise a substance searched every week would never be fetched again.
  const fetchedAt = Date.parse(result.hazard.fetchedAt ?? '')
  return new Date((Number.isFinite(fetchedAt) ? Math.min(fetchedAt, Date.now()) : Date.now()) + ttl)
}

/**
 * Rows from before version 4 still give the inventory an instant (stale) answer while the new row
 * is fetched, but only when the content itself shows that this CAS number was looked up.
 */
function isUsableLegacyRow(row: CacheRow, result: ChemicalEnrichmentResult, item: ChemicalEnrichmentRequestItem): boolean {
  return LEGACY_CACHE_ROW_VERSIONS.includes(row.result_version)
    && Boolean(item.casNumber)
    && row.lookup_key === `cas:${item.casNumber}`
    && result.identity.casNumber === item.casNumber
    && result.identity.evidence[0]?.method === 'exact_cas'
    && result.overallStatus === 'complete'
    && (result.hazard.status === 'classified' || result.hazard.status === 'not_classified')
}

export async function readChemicalEnrichmentCache(
  env: ChemicalCacheEnv,
  item: ChemicalEnrichmentRequestItem,
): Promise<ChemicalEnrichmentCacheHit | null> {
  const supabase = createChemicalCacheAdminClient(env)
  const keys = chemicalCacheReadKeys(item)
  if (!supabase || keys.length === 0) return null

  try {
    const { data, error } = await supabase
      .from('chemical_enrichment_cache')
      .select('lookup_key,result,expires_at,fetched_at,result_version')
      .in('lookup_key', keys)
      .in('result_version', [CHEMICAL_CACHE_ROW_VERSION, ...LEGACY_CACHE_ROW_VERSIONS])
      .order('result_version', { ascending: false })
      .order('fetched_at', { ascending: false })
      .limit(20)
    if (error) {
      console.warn(JSON.stringify({ message: 'chemical cache read failed', error: error.message }))
      return null
    }
    const rows = (Array.isArray(data) ? data as CacheRow[] : [])
      .flatMap((row) => row.result ? [{ row, result: row.result }] : [])
    const current = keys.flatMap((key) => rows.filter(({ row, result }) => (
      row.result_version === CHEMICAL_CACHE_ROW_VERSION
      && row.lookup_key === key
      && resultAnswersRequest(result, key, item)
    )))
    const now = Date.now()
    const fresh = current.filter(({ row }) => Boolean(row.expires_at) && new Date(row.expires_at!).getTime() > now)
    const hit = (
      entry: { row: CacheRow; result: ChemicalEnrichmentResult },
      freshness: ChemicalEnrichmentCacheHit['freshness'],
    ): ChemicalEnrichmentCacheHit => ({
      result: { ...entry.result, requestId: item.requestId },
      freshness,
      resultVersion: entry.row.result_version,
      lookupKey: entry.row.lookup_key,
    })
    const complete = fresh.find(({ result }) => result.overallStatus === 'complete')
    if (complete || fresh[0]) return hit(complete || fresh[0], 'fresh')

    const stale = current[0] || rows.find(({ row, result }) => isUsableLegacyRow(row, result, item))
    return stale ? hit(stale, 'stale') : null
  } catch (error) {
    console.warn(JSON.stringify({ message: 'chemical cache read failed', error: error instanceof Error ? error.message : String(error) }))
    return null
  }
}

/** `result` is shared with every user, so it must come from the lookup alone, without caller details. */
export async function writeChemicalEnrichmentCache(
  env: ChemicalCacheEnv,
  item: ChemicalEnrichmentRequestItem,
  result: ChemicalEnrichmentResult,
  keys: string[] = chemicalCacheWriteKeys(item, result),
): Promise<void> {
  const supabase = createChemicalCacheAdminClient(env)
  const expiresAt = getChemicalCacheExpiry(result)
  if (!supabase || !expiresAt) return

  if (keys.length === 0) return
  const canonicalIdentityKey = result.identity.standardInchiKey
    ? `inchikey:${result.identity.standardInchiKey.toUpperCase()}`
    : result.identity.casNumber ? `cas:${result.identity.casNumber}` : keys[0]
  const cacheStatus = result.identity.status === 'not_found'
    ? 'not_found'
    : result.overallStatus === 'complete' ? 'complete' : result.hazard.status
  const now = new Date().toISOString()
  const cacheResult = { ...result }
  delete cacheResult.delivery

  try {
    const { error } = await supabase.from('chemical_enrichment_cache').upsert(
      keys.map((lookupKey) => ({
        lookup_key: lookupKey,
        result_version: CHEMICAL_CACHE_ROW_VERSION,
        canonical_identity_key: canonicalIdentityKey,
        cache_status: cacheStatus,
        result: cacheResult,
        fetched_at: result.hazard.fetchedAt || now,
        expires_at: expiresAt.toISOString(),
        updated_at: now,
      })),
      { onConflict: 'lookup_key,result_version' },
    )
    if (error) console.warn(JSON.stringify({ message: 'chemical cache write failed', error: error.message }))
  } catch (error) {
    console.warn(JSON.stringify({ message: 'chemical cache write failed', error: error instanceof Error ? error.message : String(error) }))
  }
}

export async function verifyLabMembership(
  env: ChemicalCacheEnv,
  userId: string,
  labId: string,
): Promise<boolean> {
  const supabase = createChemicalCacheAdminClient(env)
  if (!supabase) return false
  const { data, error } = await supabase
    .from('lab_members')
    .select('lab_id')
    .eq('lab_id', labId)
    .eq('user_id', userId)
    .limit(1)
    .maybeSingle()
  return !error && Boolean(data)
}

export async function projectLegacyGhsCache(
  env: ChemicalCacheEnv,
  userId: string,
  labId: string | undefined,
  result: ChemicalEnrichmentResult,
): Promise<void> {
  const supabase = createChemicalCacheAdminClient(env)
  const casNumber = result.identity.casNumber
  if (!supabase || !casNumber || !['classified', 'not_classified'].includes(result.hazard.status)) return

  const scopeType = labId ? 'lab' : 'user'
  const scopeId = labId || userId
  const expiresAt = result.hazard.expiresAt || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  const legacyResult = {
    cid: result.identity.pubchemCid || 0,
    name: result.identity.canonicalName || '',
    hCodes: result.hazard.hCodes,
    pictograms: result.hazard.pictograms,
    signalWord: result.hazard.signalWord || null,
    isAcidic: false,
    isBasic: false,
    success: true,
    status: 'success',
  }

  const { error } = await supabase.from('ghs_cas_cache').upsert({
    scope_type: scopeType,
    scope_id: scopeId,
    cas_number: casNumber,
    result: legacyResult,
    result_version: 3,
    cache_status: 'success',
    fetched_at: result.hazard.fetchedAt,
    expires_at: expiresAt,
    created_by: userId,
    updated_by: userId,
  }, { onConflict: 'scope_type,scope_id,cas_number' })
  if (error) console.warn(JSON.stringify({ message: 'legacy GHS projection failed', error: error.message }))
}
