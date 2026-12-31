import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  Building2,
  ClipboardCheck,
  Download,
  Settings,
  ShieldCheck,
} from 'lucide-react';

export type CenterSection = 'dashboard' | 'labs' | 'risks' | 'requests' | 'exports' | 'settings';

export const SAFETY_CENTER_NAV_ITEMS: Array<{
  section: CenterSection;
  labelKey: `sc_nav_${CenterSection}`;
  path: string;
  Icon: LucideIcon;
}> = [
  { section: 'dashboard', labelKey: 'sc_nav_dashboard', path: '/center', Icon: ShieldCheck },
  { section: 'labs', labelKey: 'sc_nav_labs', path: '/center/labs', Icon: Building2 },
  { section: 'risks', labelKey: 'sc_nav_risks', path: '/center/risks', Icon: AlertTriangle },
  { section: 'requests', labelKey: 'sc_nav_requests', path: '/center/requests', Icon: ClipboardCheck },
  { section: 'exports', labelKey: 'sc_nav_exports', path: '/center/exports', Icon: Download },
  { section: 'settings', labelKey: 'sc_nav_settings', path: '/center/settings', Icon: Settings },
];

export function getSafetyCenterSectionFromPath(pathname: string): CenterSection {
  if (pathname.startsWith('/center/labs')) return 'labs';
  if (pathname.startsWith('/center/risks')) return 'risks';
  if (pathname.startsWith('/center/requests')) return 'requests';
  if (pathname.startsWith('/center/exports')) return 'exports';
  if (pathname.startsWith('/center/settings')) return 'settings';
  return 'dashboard';
}
