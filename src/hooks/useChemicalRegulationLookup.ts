import { useEffect, useState } from 'react';
import { fetchChemicalRegulations } from '../services/chemicalRegulationService';
import { normalizeCasNumber } from '../utils/casNumber';
import type { ChemicalRegulationLookup } from '../utils/chemicalRegulations';

/** Regulation lookup for one CAS number; null while loading or when the number is not valid. */
export function useChemicalRegulationLookup(rawCas: string | null | undefined): ChemicalRegulationLookup | null {
    const cas = normalizeCasNumber(rawCas);
    const [lookup, setLookup] = useState<{ cas: string; result: ChemicalRegulationLookup } | null>(null);

    useEffect(() => {
        if (!cas) return;
        let cancelled = false;
        void fetchChemicalRegulations(cas).then((result) => {
            if (!cancelled) setLookup({ cas, result });
        });
        return () => { cancelled = true; };
    }, [cas]);

    return cas && lookup?.cas === cas ? lookup.result : null;
}
