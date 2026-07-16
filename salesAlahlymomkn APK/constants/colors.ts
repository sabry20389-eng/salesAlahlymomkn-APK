export const Colors = {
  light: {
    primary: '#1A56DB',
    primaryDark: '#1245B4',
    primaryLight: '#EBF0FF',
    secondary: '#059669',
    secondaryLight: '#ECFDF5',
    danger: '#DC2626',
    dangerLight: '#FEF2F2',
    warning: '#D97706',
    warningLight: '#FFFBEB',
    success: '#059669',
    successLight: '#ECFDF5',

    background: '#F7F8FC',
    surface: '#FFFFFF',
    surfaceElevated: '#FFFFFF',
    border: '#E5E7EB',
    borderLight: '#F3F4F6',

    text: '#111827',
    textSecondary: '#6B7280',
    textTertiary: '#9CA3AF',
    textOnPrimary: '#FFFFFF',

    tabBar: '#FFFFFF',
    tabBarBorder: '#E5E7EB',
    tabActive: '#1A56DB',
    tabInactive: '#9CA3AF',

    card: '#FFFFFF',
    cardBorder: '#E5E7EB',
    skeleton: '#F3F4F6',

    shadow: 'rgba(0,0,0,0.08)',
  },
  dark: {
    primary: '#3B82F6',
    primaryDark: '#2563EB',
    primaryLight: '#1E3A5F',
    secondary: '#10B981',
    secondaryLight: '#064E3B',
    danger: '#EF4444',
    dangerLight: '#450A0A',
    warning: '#F59E0B',
    warningLight: '#451A03',
    success: '#10B981',
    successLight: '#064E3B',

    background: '#0F1117',
    surface: '#1C1F2E',
    surfaceElevated: '#252839',
    border: '#2D3147',
    borderLight: '#1F2235',

    text: '#F9FAFB',
    textSecondary: '#9CA3AF',
    textTertiary: '#6B7280',
    textOnPrimary: '#FFFFFF',

    tabBar: '#1C1F2E',
    tabBarBorder: '#2D3147',
    tabActive: '#3B82F6',
    tabInactive: '#6B7280',

    card: '#1C1F2E',
    cardBorder: '#2D3147',
    skeleton: '#252839',

    shadow: 'rgba(0,0,0,0.3)',
  },
};

export type ThemeColors = typeof Colors.light;
