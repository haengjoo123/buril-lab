import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ postJson: vi.fn() }));

vi.mock('./internalApi', () => ({ postJson: mocks.postJson }));

import { resolveSingleCasSuggestion } from './casSuggestionService';

const item = { id: 'form:acetone', inputName: 'Acetone', sourceType: 'form' };
const match = { id: item.id, status: 'match', casNumber: '67-64-1', matchedInput: 'Acetone', evidence: [], sources: [], confidence: 'high' };
const answer = { items: [match] };
const unavailable = { id: item.id, status: 'unavailable', matchedInput: 'Acetone', evidence: [], sources: [], confidence: 'low', reason: 'upstream_unavailable' };
const noAnswer = () => new Promise<never>(() => undefined);

describe('resolveSingleCasSuggestion', () => {
    beforeEach(() => {
        mocks.postJson.mockReset();
        vi.useFakeTimers();
    });
    afterEach(() => { vi.useRealTimers(); });

    it('asks once when the server answers in time', async () => {
        mocks.postJson.mockResolvedValue(answer);
        await expect(resolveSingleCasSuggestion(item)).resolves.toEqual(match);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(mocks.postJson).toHaveBeenCalledTimes(1);
        expect(mocks.postJson).toHaveBeenCalledWith('/api/reagents/cas-resolve', { items: [item] });
    });

    it('repeats a failed request once', async () => {
        mocks.postJson.mockRejectedValueOnce(new Error('connection lost')).mockResolvedValue(answer);
        await expect(resolveSingleCasSuggestion(item)).resolves.toEqual(match);
        expect(mocks.postJson).toHaveBeenCalledTimes(2);
    });

    it('repeats a lookup that found the databases unavailable', async () => {
        mocks.postJson.mockResolvedValueOnce({ items: [unavailable] }).mockResolvedValue(answer);
        await expect(resolveSingleCasSuggestion(item)).resolves.toEqual(match);
        expect(mocks.postJson).toHaveBeenCalledTimes(2);
    });

    it('asks again when the first request stays unanswered', async () => {
        mocks.postJson.mockImplementationOnce(noAnswer).mockResolvedValue(answer);
        const result = resolveSingleCasSuggestion(item);
        await vi.advanceTimersByTimeAsync(3000);
        await expect(result).resolves.toEqual(match);
        expect(mocks.postJson).toHaveBeenCalledTimes(2);
    });

    it('still uses a slow first answer after the repeat was sent', async () => {
        mocks.postJson
            .mockImplementationOnce(() => new Promise((resolve) => { setTimeout(() => resolve(answer), 4000); }))
            .mockImplementation(noAnswer);
        const result = resolveSingleCasSuggestion(item);
        await vi.advanceTimersByTimeAsync(4000);
        await expect(result).resolves.toEqual(match);
        expect(mocks.postJson).toHaveBeenCalledTimes(2);
    });

    it('reports the lookup as unavailable when the repeat fails too', async () => {
        mocks.postJson.mockRejectedValueOnce(new Error('connection lost')).mockResolvedValue({ items: [unavailable] });
        await expect(resolveSingleCasSuggestion(item)).resolves.toEqual(unavailable);
        expect(mocks.postJson).toHaveBeenCalledTimes(2);
    });

    it('returns null for an empty answer', async () => {
        mocks.postJson.mockResolvedValue({ items: [] });
        await expect(resolveSingleCasSuggestion(item)).resolves.toBeNull();
    });
});
