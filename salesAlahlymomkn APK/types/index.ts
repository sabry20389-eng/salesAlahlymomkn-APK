export type UserRole = 'superAdmin' | 'regionalManager' | 'areaManager' | 'supervisor' | 'teamLeader' | 'representative';

export interface AppUser {
  id: string;
  username: string;
  password: string;
  role: UserRole;
  allowedReps: string[];
  allowedAreaManagers?: string[];
  displayName?: string;
  isActive: boolean;
  createdBy?: string;
  createdAt: number;
  lastLogin?: number;
  supervisorId?: string;
}

export interface SalesData {
  Rep: string;
  CenterName: string;
  Location?: string;
  ID?: string;
  [key: string]: any;
}

export interface ColumnConfig {
  id: string;
  label: string;
  sourceColumn: string;
  type: 'direct' | 'formula' | 'sum';
  formula?: string;
  isVisible: boolean;
  order: number;
  isThreshold?: boolean;
  thresholdValue?: number;
  thresholdType?: 'min' | 'max';
  color?: string;
  showInSalesStats?: boolean;
  monthlyTarget?: number;
}

export interface ReportSettings {
  sheetName: string;
  repColumnName: string;
  centerColumnName: string;
  locationColumnName: string;
  idColumnName: string;
  monthColumnPattern: string;
  minSalesThreshold: number;
  minAirtimeThreshold: number;
  columns: ColumnConfig[];
  availableRawColumns: string[];
  lastUpdated?: number;

  // Maintenance
  maintenanceColumnName: string;
  maintenanceIdentifier: string;

  // No login
  noLoginEnabled: boolean;
  noLoginType: 'zeroSales' | 'column';
  noLoginColumnName: string;
  noLoginValue: string;

  // B2B / B2C — أعمدة حساب B2B قابلة للتعديل من الإعدادات
  b2bColumns?: string[];

  // Cash Risk
  cashRiskEnabled: boolean;
  cashRiskThreshold: number;
  cashRiskColumns: string[];
  cashRiskColumnLabels?: Record<string, string>;

  // Reference columns for no-sales / no-airtime
  noSalesColumnId: string;
  noAirtimeColumnId: string;

  // Aggregate totals targets (for إحصائيات المبيعات section arrows)
  totalSalesTarget: number;
  totalAirtimeTarget: number;
  totalB2BTarget: number;
  totalB2CTarget: number;

  // Section-level visibility (Issue 4)
  showSalesStatsSection?: boolean;
  showServiceDetailsSection?: boolean;

  // Exclusion rules
  exclusionSettings: ExclusionSettings;

  // Sheet columns (captured from last upload, togglable)
  sheetColumns?: { name: string; enabled: boolean }[];
  pendingColumnsRefresh?: boolean;
}

export interface UploadInfo {
  currentDay: number;
  totalDays: number;
  uploadedAt: number;
  monthLabel: string;
}

export interface RepTotal {
  rep: string;
  totalSales: number;
  totalAirtime: number;
  totalB2B: number;
  totalB2C: number;
  merchantCount: number;
  lowSalesCount: number;
  lowAirtimeCount: number;
}

export type MerchantListType =
  | 'good'
  | 'monitor'
  | 'intervene'
  | 'all'
  | 'maintenance'
  | 'noLogin'
  | 'noSales'
  | 'noAirtime'
  | 'cashRisk'
  | 'excluded';

export interface ColumnCondition {
  columnName: string;
  value: string;
}

export interface ExclusionSettings {
  excludeMaintenance: boolean;
  excludedCenterNames: string[];
  columnConditions: ColumnCondition[];
}
