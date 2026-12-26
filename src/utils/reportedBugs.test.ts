import { describe, expect, it } from 'vitest';
import { extractHCodes } from './chemicalAnalyzer';
import { guessTemplateFromCapacity } from './guessReagentTemplate';
import { describeRemainingPercent } from './voiceAgent';
import { getCategoryColor } from './wasteLabels';

describe('small rules that gave a wrong answer', () => {
    it('reads hazard codes written in lower case', () => {
        expect(extractHCodes(['h314 causes burns', 'H225'])).toEqual(['H314', 'H225']);
    });

    it('draws a microlitre container as a small bottle, not a litre one', () => {
        expect(guessTemplateFromCapacity('50 uL')).toBe('B');
        expect(guessTemplateFromCapacity('5000 µL')).toBe('B');
        expect(guessTemplateFromCapacity('1 L')).toBe('A');
    });

    it('does not say more than half is left below 50 percent', () => {
        expect(describeRemainingPercent(40, 'ko')).not.toContain('절반 이상');
        expect(describeRemainingPercent(50, 'ko')).toContain('절반 이상');
    });

    it('gives the acid colour to acids but not to oxidizing waste', () => {
        expect(getCategoryColor('반응성·산화성 폐기물')).not.toBe('bg-red-500');
        expect(getCategoryColor('산성 수계 폐액')).toBe('bg-red-500');
    });
});
