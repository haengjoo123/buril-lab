import { postJson } from './internalApi';

export type CasResolveStatus = 'match' | 'no_match' | 'ambiguous' | 'conflict' | 'skipped' | 'unavailable';
export type CasSuggestionConfidence = 'high' | 'medium' | 'low';
export type CasEvidenceCode =
    | 'kosha_exact_name_match'
    | 'kosha_alias_exact_match'
    | 'pubchem_canonical_exact_match'
    | 'pubchem_iupac_exact_match'
    | 'pubchem_synonym_exact_match'
    | 'cas_consensus';
export type CasSuggestionSource = 'KOSHA' | 'PubChem';
export type CasReasonCode =
    | 'missing_name'
    | 'unsupported_name_pattern'
    | 'no_exact_match'
    | 'multiple_candidates'
    | 'source_conflict'
    | 'low_confidence'
    | 'upstream_unavailable';

export interface CasResolveCandidateOption {
    casNumber: string;
    canonicalName?: string;
    localizedName?: string;
    matchedAlias?: string;
    confidence: CasSuggestionConfidence;
}

export interface CasResolveItemInput {
    id: string;
    inputName: string;
    sourceType: string;
    brand?: string;
    productNumber?: string;
    capacity?: string;
}

export interface CasResolveItemResult {
    id: string;
    status: CasResolveStatus;
    casNumber?: string;
    canonicalName?: string;
    localizedName?: string;
    matchedInput: string;
    matchedAlias?: string;
    alternatives?: CasResolveCandidateOption[];
    evidence: CasEvidenceCode[];
    sources: CasSuggestionSource[];
    confidence: CasSuggestionConfidence;
    reason?: CasReasonCode;
}

interface CasResolveResponse {
    items: CasResolveItemResult[];
}

const OVERDUE_MS = 3000;

/**
 * Looks up one reagent name. A request is sent once more when it fails, when the chemical databases
 * were unavailable, or when it stays unanswered for three seconds; the first real answer counts.
 */
export async function resolveSingleCasSuggestion(item: CasResolveItemInput): Promise<CasResolveItemResult | null> {
    const ask = async () => {
        const { items } = await postJson<CasResolveResponse>('/api/reagents/cas-resolve', { items: [item] });
        const result = items?.[0] || null;
        if (result?.status === 'unavailable') throw new Error('The chemical databases are unavailable.');
        return result;
    };
    try {
        const first = ask();
        const overdue = new Promise<never>((_, reject) => { setTimeout(reject, OVERDUE_MS); });
        return await Promise.race([first, overdue]).catch(() => Promise.any([first, ask()]));
    } catch {
        return {
            id: item.id,
            status: 'unavailable',
            matchedInput: item.inputName,
            evidence: [],
            sources: [],
            confidence: 'low',
            reason: 'upstream_unavailable',
        };
    }
}
