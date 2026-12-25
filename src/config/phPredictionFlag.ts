import { DEFAULT_PH_CATALOG_APPROVAL, type PhCatalogApproval } from '../features/phPrediction/catalogApproval'
import { isExplicitlyDisabled } from './featureFlags'

// Separate from featureFlags.ts on purpose: importing this file evaluates the pH catalog, which only the waste cart needs.

export function isPhPredictionDeploymentEnabled(
  value: string | undefined,
  approval: Pick<PhCatalogApproval, 'runtimeReady'>,
): boolean {
  return approval.runtimeReady && !isExplicitlyDisabled(value)
}

/**
 * Computed catalog approval is the hard safety gate. Once its pinned source,
 * fingerprint, and golden-case checks pass, prediction is on by default and
 * an explicit false value remains the emergency rollback.
 */
export const isPhPredictionEnabled = isPhPredictionDeploymentEnabled(
  import.meta.env.VITE_ENABLE_PH_PREDICTION,
  DEFAULT_PH_CATALOG_APPROVAL,
)
