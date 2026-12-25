import { useEffect, useState } from 'react';

export type CenterRowsState<T> =
    | { status: 'loading' }
    | { status: 'failed' }
    | { status: 'ready'; rows: T[] };

/** Loads one list for a center. Rows of another center are never shown: until the new ones arrive, it is loading. `load` must be stable. */
export function useCenterRows<T>(
    centerId: string,
    load: (centerId: string) => Promise<T[]>,
    failureLog: string,
): CenterRowsState<T> {
    const [loaded, setLoaded] = useState<{ centerId: string; state: CenterRowsState<T> } | null>(null);

    useEffect(() => {
        let cancelled = false;
        load(centerId)
            .then((rows) => {
                if (!cancelled) setLoaded({ centerId, state: { status: 'ready', rows } });
            })
            .catch((error) => {
                console.error(failureLog, error);
                if (!cancelled) setLoaded({ centerId, state: { status: 'failed' } });
            });
        return () => {
            cancelled = true;
        };
    }, [centerId, failureLog, load]);

    return loaded?.centerId === centerId ? loaded.state : { status: 'loading' };
}
