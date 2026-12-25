import { DEFAULT_PH_CATALOG } from './catalog';
import { getDefaultPhCatalogApproval, isPhCatalogRecordApproved } from './catalogApprovalRules';
import type { PhCatalogRecord } from './catalogTypes';

export {
    evaluatePhCatalogApproval,
    fingerprintPhCatalog,
    isPhCatalogRecordApproved,
    type PhCatalogApproval,
} from './catalogApprovalRules';

export const DEFAULT_PH_CATALOG_APPROVAL = getDefaultPhCatalogApproval();

export const APPROVED_PH_CATALOG_RECORDS: readonly PhCatalogRecord[] = Object.freeze(
    DEFAULT_PH_CATALOG.records.filter((record) => isPhCatalogRecordApproved(record.id)),
);
