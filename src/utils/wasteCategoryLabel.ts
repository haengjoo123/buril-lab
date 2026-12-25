import type { TFunction } from 'i18next';
import { getCategoryDetails } from './chemicalAnalyzer';
import { isDisposalCategory } from './disposalCategories';
import { wasteStreamLabel } from './wasteLabels';

/** Name of a waste record's category: its stream, else the known category, else the stored text. */
export function wasteCategoryLabel(
    streamCode: string | null | undefined,
    category: string,
    t: TFunction,
    language: string,
): string {
    if (streamCode) return wasteStreamLabel(streamCode, language);
    return isDisposalCategory(category) ? t(getCategoryDetails(category).label) : category;
}
