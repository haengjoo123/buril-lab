import { Building2, ClipboardList, FlaskConical, Package, Rows3, Search, type LucideIcon } from 'lucide-react';
import { isLabToolsEnabled } from '../config/featureFlags';
import type { AppTab } from '../hooks/useAppUiState';

interface NavItem {
  tab: AppTab;
  labelKey: string;
  icon: LucideIcon;
}

/** Main tabs in menu order, shared by the desktop side navigation and the mobile menu. */
export function getNavItems(isAdmin: boolean): NavItem[] {
  return [
    { tab: 'search', labelKey: 'tab_search', icon: Search },
    { tab: 'logs', labelKey: 'tab_logs', icon: ClipboardList },
    { tab: 'cabinet', labelKey: 'tab_cabinet', icon: Rows3 },
    { tab: 'inventory', labelKey: 'tab_inventory', icon: Package },
    ...(isLabToolsEnabled ? [{ tab: 'tools' as const, labelKey: 'tab_tools', icon: FlaskConical }] : []),
    ...(isAdmin ? [{ tab: 'admin' as const, labelKey: 'tab_audit', icon: Building2 }] : []),
  ];
}
