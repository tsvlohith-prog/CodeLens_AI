export type RouteId =
  | 'dashboard'
  | 'studio'
  | 'dsa'
  | 'flowchart'
  | 'ai'
  | 'explorer'
  | 'history'
  | 'settings';

export type NavGroupId = 'workspace' | 'explore' | 'system';

export interface NavItemConfig {
  id: RouteId;
  label: string;
  shortLabel: string;
  group: NavGroupId;
  phase: string;
}

export const NAV_GROUPS: { id: NavGroupId; label: string }[] = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'explore', label: 'Explore' },
  { id: 'system', label: 'System' },
];

export const NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    shortLabel: 'Dashboard',
    group: 'workspace',
    phase: 'Phase 1',
  },
  {
    id: 'studio',
    label: 'Code Studio',
    shortLabel: 'Studio',
    group: 'workspace',
    phase: 'Phase 2–4',
  },
  {
    id: 'dsa',
    label: 'DSA Laboratory',
    shortLabel: 'DSA Lab',
    group: 'workspace',
    phase: 'Phase 5',
  },
  {
    id: 'flowchart',
    label: 'Flowchart Studio',
    shortLabel: 'Flowcharts',
    group: 'workspace',
    phase: 'Phase 8',
  },
  {
    id: 'ai',
    label: 'AI Assistant',
    shortLabel: 'AI',
    group: 'explore',
    phase: 'Phase 6',
  },
  {
    id: 'explorer',
    label: 'Project Explorer',
    shortLabel: 'Projects',
    group: 'explore',
    phase: 'Phase 7–8',
  },
  {
    id: 'history',
    label: 'Execution History',
    shortLabel: 'History',
    group: 'explore',
    phase: 'Phase 8',
  },
  {
    id: 'settings',
    label: 'Settings',
    shortLabel: 'Settings',
    group: 'system',
    phase: 'Phase 1',
  },
];

export const DEFAULT_ROUTE: RouteId = 'dashboard';

const ROUTE_SET = new Set<string>(NAV_ITEMS.map((item) => item.id));

export function parseRouteFromHash(hash: string): RouteId {
  const cleaned = hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (ROUTE_SET.has(cleaned)) {
    return cleaned as RouteId;
  }
  return DEFAULT_ROUTE;
}

export function getNavItem(id: RouteId): NavItemConfig {
  return NAV_ITEMS.find((item) => item.id === id) ?? NAV_ITEMS[0];
}
