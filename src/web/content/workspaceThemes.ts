import type { WorkspaceSummary, WorkspaceThemePreset } from '../../shared/types.js';

export interface WorkspaceThemeDefinition {
  id: WorkspaceThemePreset;
  label: string;
  description: string;
  brandColor: string;
  secondaryColor: string;
  logoUrl: string | null;
  coBrandBadge: string;
  footerCredit: string;
}

export const WORKSPACE_THEMES: Record<WorkspaceThemePreset, WorkspaceThemeDefinition> = {
  default: {
    id: 'default',
    label: 'UNO Data Default',
    description: 'Signature warm cream, espresso charcoal, coral, and teal.',
    brandColor: '#1F6B5C',
    secondaryColor: '#FA6F61',
    logoUrl: null,
    coBrandBadge: 'All Your Data, Safely In One Place',
    footerCredit: '',
  },
  keck_usc: {
    id: 'keck_usc',
    label: 'Keck Medicine of USC (Cardinal & Gold)',
    description: 'Cardinal red and USC gold palette with the Keck Medicine of USC header logo and Powered by UNO Data co-branding.',
    brandColor: '#990000',
    secondaryColor: '#FFCC00',
    logoUrl: '/keck-medicine-usc-logo.png',
    coBrandBadge: 'Powered by UNO Data',
    footerCredit: 'Marketing Intelligence Environment',
  },
};

export const WORKSPACE_THEME_LIST: WorkspaceThemeDefinition[] = [
  WORKSPACE_THEMES.default,
  WORKSPACE_THEMES.keck_usc,
];

export function resolveWorkspaceTheme(ws?: Pick<WorkspaceSummary, 'themePreset' | 'logoUrl' | 'brandColor'> | null): WorkspaceThemeDefinition {
  if (ws?.themePreset === 'keck_usc') return WORKSPACE_THEMES.keck_usc;
  return WORKSPACE_THEMES.default;
}
