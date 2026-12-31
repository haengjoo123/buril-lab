// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../services/casSuggestionService', () => ({
    resolveSingleCasSuggestion: vi.fn(async () => ({
        status: 'match', confidence: 'high', casNumber: '67-64-1', canonicalName: 'Acetone', alternatives: [],
    })),
}));

import { useCasSuggestion } from './useCasSuggestion';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
afterEach(async () => { await act(async () => root.unmount()); });

it('hides the suggestion card as soon as it is dismissed', async () => {
    let latest!: ReturnType<typeof useCasSuggestion>;
    function Probe() {
        // eslint-disable-next-line react-hooks/globals
        latest = useCasSuggestion({ inputName: 'Acetone', casNumber: '', sourceType: 'test', onApplyCasNumber: () => undefined });
        return null;
    }
    root = createRoot(document.createElement('div'));
    await act(async () => root.render(<Probe />));
    await act(async () => latest.triggerLookupFromBlur());
    await vi.waitFor(async () => {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
        expect(latest.cardState).toBe('suggestion');
    }, { timeout: 5000 });

    await act(async () => latest.dismissSuggestion());
    expect(latest.cardState).toBeNull();
});
