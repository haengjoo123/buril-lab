import { resolvePhCatalogIdentity } from '../../../src/features/phPrediction'
import type { ChemicalEnrichmentRequestItem, ChemicalEnrichmentResult } from '../../../src/types'

/**
 * The enrichment API is public and its cache is shared by every user, so a result may only be
 * filed under the identifiers that produced it. Anything else in a request is a claim by that
 * caller: asking for water while naming the CAS number of sulfuric acid must not become the
 * cached answer for sulfuric acid.
 */

export function containsKorean(value: string | undefined): boolean {
  return Boolean(value && /[ㄱ-ㆎ가-힣]/.test(value))
}

function spacedName(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ')
}

/** PubChem ignores letter case but KOSHA does not, so only names that never reach KOSHA are lowercased. */
function nameKey(value: string): string {
  const name = spacedName(value)
  return containsKorean(name) ? name : name.toLowerCase()
}

/** The fields that decide which substance is looked up, in the order the pipeline prefers them. */
export function chemicalLookupItem(item: ChemicalEnrichmentRequestItem): ChemicalEnrichmentRequestItem {
  const { requestId, pubchemCid, standardInchiKey, casNumber, name } = item
  if (pubchemCid) return { requestId, pubchemCid, ...(casNumber ? { casNumber } : {}) }
  if (standardInchiKey) {
    return { requestId, standardInchiKey: standardInchiKey.toUpperCase(), ...(casNumber ? { casNumber } : {}) }
  }
  if (casNumber) return { requestId, casNumber }
  return { requestId, ...(name ? { name: spacedName(name) } : {}) }
}

/** One key per lookup: two requests share it only when the pipeline would do the same work for both. */
export function chemicalIdentityKey(item: ChemicalEnrichmentRequestItem): string | null {
  const claimedCas = item.casNumber ? `|cas:${item.casNumber}` : ''
  if (item.pubchemCid) return `cid:${item.pubchemCid}${claimedCas}`
  if (item.standardInchiKey) return `inchikey:${item.standardInchiKey.toUpperCase()}${claimedCas}`
  if (item.casNumber) return `cas:${item.casNumber}`
  return item.name ? `name:${nameKey(item.name)}` : null
}

/**
 * Keys a stored result may be read from, most specific first. A caller who knows both a structure
 * and a CAS number can reuse what was stored for either one, provided the result agrees with both
 * (see `resultAnswersRequest`).
 */
export function chemicalCacheReadKeys(item: ChemicalEnrichmentRequestItem): string[] {
  const exact = chemicalIdentityKey(item)
  if (!exact) return []
  const structureKey = chemicalIdentityKey({ ...item, casNumber: undefined, name: undefined })
  return item.casNumber && structureKey ? [exact, `cas:${item.casNumber}`, structureKey] : [exact]
}

export function resultAnswersRequest(
  result: ChemicalEnrichmentResult,
  lookupKey: string,
  item: ChemicalEnrichmentRequestItem,
): boolean {
  if (lookupKey === chemicalIdentityKey(item)) return true
  const { identity } = result
  return identity.status === 'verified'
    && identity.casNumber === item.casNumber
    && (!item.pubchemCid
      || identity.pubchemCid === item.pubchemCid
      || identity.equivalentPubchemCids.includes(item.pubchemCid))
    && (!item.standardInchiKey
      || identity.standardInchiKey?.toUpperCase() === item.standardInchiKey.toUpperCase())
}

/** The request's own key, plus the one other key for which the pipeline would have returned the same result. */
export function chemicalCacheWriteKeys(
  item: ChemicalEnrichmentRequestItem,
  result: ChemicalEnrichmentResult,
): string[] {
  const exact = chemicalIdentityKey(item)
  if (!exact) return []
  const keys = [exact]
  const { identity } = result
  if (identity.status === 'verified') {
    if (identity.evidence[0]?.method === 'exact_cas') {
      // A Korean name is resolved by KOSHA to a CAS number, and that number is what was looked up.
      if (identity.casNumber) keys.push(`cas:${identity.casNumber}`)
    } else if (!item.casNumber && identity.pubchemCid) {
      // With no claimed CAS number, a verified result depends on the PubChem record alone.
      keys.push(`cid:${identity.pubchemCid}`)
    }
  }
  return Array.from(new Set(keys))
}

/**
 * Fills what the sources left empty with the caller's own values. This belongs to that caller's
 * response only; the shared result never contains it.
 */
export function withCallerDetails(
  result: ChemicalEnrichmentResult,
  item: ChemicalEnrichmentRequestItem,
): ChemicalEnrichmentResult {
  const { identity } = result
  const formulaMissing = !identity.molecularFormula && Boolean(item.molecularFormula)
  const filled = identity.pubchemCid
    ? {
        ...identity,
        canonicalName: identity.canonicalName || item.name,
        molecularFormula: identity.molecularFormula || item.molecularFormula,
        molecularWeight: identity.molecularWeight || item.molecularWeight,
      }
    : identity
  if (identity.pubchemCid && !formulaMissing) return { ...result, identity: filled }

  // Nothing was found, or PubChem had no formula: match the pH catalog on what the caller knows.
  const phCatalog = resolvePhCatalogIdentity({
    standardInchiKey: identity.standardInchiKey || item.standardInchiKey,
    casNumber: identity.pubchemCid ? identity.casNumber : item.casNumber,
    pubchemCid: identity.pubchemCid || item.pubchemCid,
    equivalentPubchemCids: identity.equivalentPubchemCids,
    molecularFormula: filled.molecularFormula || item.molecularFormula,
  })
  return {
    ...result,
    identity: filled,
    phCatalog: {
      status: phCatalog.status,
      ...(phCatalog.id ? { id: phCatalog.id } : {}),
      candidateIds: phCatalog.candidateIds,
      ...(phCatalog.matchedBy ? { matchedBy: phCatalog.matchedBy } : {}),
      catalogVersion: phCatalog.catalogVersion,
    },
  }
}
