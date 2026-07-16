import React, { createContext, useContext, useState, useEffect } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '@/constants/firebase';
import { ReportSettings, ColumnConfig } from '@/types';

const DEFAULT_COLUMNS: ColumnConfig[] = [
  { id: 'sales', label: 'المبيعات', sourceColumn: 'المبيعات-قيمة', type: 'direct', isVisible: true, order: 0, color: '#1A56DB' },
  { id: 'airtime', label: 'الإير تايم', sourceColumn: 'هوا و كروت-قيمة', type: 'direct', isVisible: true, order: 1, isThreshold: true, thresholdValue: 10000, thresholdType: 'min', color: '#059669' },
  {
    id: 'b2b', label: 'B2B', sourceColumn: '', type: 'formula',
    formula: 'أشتراكات-قيمة + أقساط-قيمة + تمكين-قيمة + التأمينات-قيمة + تحصيل-قيمة + ف-كاش-ايداع-قيمة + اورانج-كاش-ايداع-قيمة',
    isVisible: true, order: 2, color: '#7C3AED', showInSalesStats: false,
  },
  {
    id: 'b2c', label: 'B2C', sourceColumn: '', type: 'formula',
    formula: 'المبيعات-قيمة - (هوا و كروت-قيمة) - (أشتراكات-قيمة + أقساط-قيمة + تمكين-قيمة + التأمينات-قيمة + تحصيل-قيمة + ف-كاش-ايداع-قيمة + اورانج-كاش-ايداع-قيمة)',
    isVisible: true, order: 3, color: '#D97706', showInSalesStats: false,
  },
  { id: 'expectedSales', label: 'المبيعات المتوقعة', sourceColumn: 'مبيعات متوقعه', type: 'direct', isVisible: true, order: 4, isThreshold: true, thresholdValue: 22500, thresholdType: 'min', color: '#DC2626' },
  { id: 'expectedAirtime', label: 'الإير تايم المتوقع', sourceColumn: 'متوقع', type: 'direct', isVisible: true, order: 5, isThreshold: true, thresholdValue: 10000, thresholdType: 'min', color: '#059669' },
  { id: 'subscriptions', label: 'الاشتراكات', sourceColumn: 'أشتراكات-قيمة', type: 'direct', isVisible: false, order: 6, color: '#0891B2', showInSalesStats: true, monthlyTarget: 0 },
  { id: 'installments', label: 'الأقساط', sourceColumn: 'أقساط-قيمة', type: 'direct', isVisible: false, order: 7, color: '#0891B2', showInSalesStats: true, monthlyTarget: 0 },
  { id: 'tamkeen', label: 'تمكين', sourceColumn: 'تمكين-قيمة', type: 'direct', isVisible: false, order: 8, color: '#0891B2', showInSalesStats: true, monthlyTarget: 0 },
  { id: 'insurance', label: 'التأمينات', sourceColumn: 'التأمينات-قيمة', type: 'direct', isVisible: false, order: 9, color: '#0891B2', showInSalesStats: true, monthlyTarget: 0 },
  { id: 'collection', label: 'التحصيل', sourceColumn: 'تحصيل-قيمة', type: 'direct', isVisible: false, order: 10, color: '#0891B2', showInSalesStats: true, monthlyTarget: 0 },
  { id: 'fawryDeposit', label: 'ف-كاش إيداع', sourceColumn: 'ف-كاش-ايداع-قيمة', type: 'direct', isVisible: false, order: 11, color: '#DB2777', showInSalesStats: true, monthlyTarget: 0 },
  { id: 'orangeDeposit', label: 'أورنج-كاش إيداع', sourceColumn: 'اورانج-كاش-ايداع-قيمة', type: 'direct', isVisible: false, order: 12, color: '#DB2777', showInSalesStats: true, monthlyTarget: 0 },
];

const DEFAULT_SETTINGS: ReportSettings = {
  sheetName: 'كل_السرايل_اخر_عمليات',
  repColumnName: 'Rep',
  centerColumnName: 'CenterName',
  locationColumnName: 'Location',
  idColumnName: 'ID',
  monthColumnPattern: '^\\d{2}/\\d{4}$',
  minSalesThreshold: 22500,
  minAirtimeThreshold: 10000,
  columns: DEFAULT_COLUMNS,
  availableRawColumns: [],
  maintenanceColumnName: 'Location',
  maintenanceIdentifier: 'notempty',
  noLoginEnabled: true,
  noLoginType: 'zeroSales',
  noLoginColumnName: '',
  noLoginValue: '0',
  // تم استبدال الثابت B2B بالإعدادات لتسهيل التعديل من الواجهة
  b2bColumns: ['أشتراكات-قيمة', 'أقساط-قيمة', 'تمكين-قيمة', 'التأمينات-قيمة', 'تحصيل-قيمة', 'ف-كاش-ايداع-قيمة', 'اورانج-كاش-ايداع-قيمة'],
  cashRiskEnabled: true,
  cashRiskThreshold: 50000,
  cashRiskColumns: ['ف-كاش-ايداع-قيمة', 'اورانج-كاش-ايداع-قيمة'],
  cashRiskColumnLabels: {},
  noSalesColumnId: 'expectedSales',
  noAirtimeColumnId: 'expectedAirtime',
  totalSalesTarget: 0,
  totalAirtimeTarget: 750000,
  totalB2BTarget: 0,
  totalB2CTarget: 750000,
  showSalesStatsSection: true,
  showServiceDetailsSection: true,
  exclusionSettings: {
    excludeMaintenance: false,
    excludedCenterNames: [],
    columnConditions: [],
  },
  sheetColumns: [],
  pendingColumnsRefresh: false,
};

interface ReportSettingsContextType {
  settings: ReportSettings;
  isLoading: boolean;
  saveSettings: (s: ReportSettings) => Promise<void>;
  updateColumn: (col: ColumnConfig) => Promise<void>;
  addColumn: (col: ColumnConfig) => Promise<void>;
  removeColumn: (id: string) => Promise<void>;
  visibleColumns: ColumnConfig[];
  salesStatsColumns: ColumnConfig[];
}

const ReportSettingsContext = createContext<ReportSettingsContextType | null>(null);

const SETTINGS_DOC = doc(db, 'reportSettings', 'config');

export const ReportSettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<ReportSettings>(DEFAULT_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const unsub = onSnapshot(SETTINGS_DOC, (snap) => {
      const data = snap.data();
      if (data) {
        setSettings({ ...DEFAULT_SETTINGS, ...data, columns: data.columns || DEFAULT_COLUMNS });
      }
      setIsLoading(false);
    });
    return () => unsub();
  }, []);

  const saveSettings = async (s: ReportSettings) => {
    await setDoc(SETTINGS_DOC, { ...s, lastUpdated: Date.now() });
  };

  const updateColumn = async (col: ColumnConfig) => {
    await saveSettings({ ...settings, columns: settings.columns.map((c) => (c.id === col.id ? col : c)) });
  };
  const addColumn = async (col: ColumnConfig) => {
    await saveSettings({ ...settings, columns: [...settings.columns, col] });
  };
  const removeColumn = async (id: string) => {
    await saveSettings({ ...settings, columns: settings.columns.filter((c) => c.id !== id) });
  };

  const visibleColumns = settings.columns.filter((c) => c.isVisible).sort((a, b) => a.order - b.order);
  const salesStatsColumns = settings.columns.filter((c) => c.showInSalesStats && c.isVisible).sort((a, b) => a.order - b.order);

  return (
    <ReportSettingsContext.Provider value={{ settings, isLoading, saveSettings, updateColumn, addColumn, removeColumn, visibleColumns, salesStatsColumns }}>
      {children}
    </ReportSettingsContext.Provider>
  );
};

export const useReportSettings = () => {
  const ctx = useContext(ReportSettingsContext);
  if (!ctx) throw new Error('useReportSettings must be inside ReportSettingsProvider');
  return ctx;
};

export const evaluateColumnValue = (col: ColumnConfig, row: Record<string, any>): number => {
  if (col.type === 'direct') return Number(row[col.sourceColumn] || 0);
  if (col.type === 'formula' && col.formula) {
    try {
      const allKeys = Object.keys(row).filter((k) => k !== '_supId').sort((a, b) => b.length - a.length);
      let expr = col.formula;
      for (const key of allKeys) {
        const numVal = String(Number(row[key] || 0));
        expr = expr.split(key).join(numVal);
      }
      // eslint-disable-next-line no-new-func
      const result = Function(
        '"use strict";' +
        'var IF=function(c,t,f){return c?Number(t):Number(f)};' +
        'var AND=function(a,b){return (a&&b)?1:0};' +
        'var OR=function(a,b){return (a||b)?1:0};' +
        'var MAX=function(a,b){return a>b?a:b};' +
        'var MIN=function(a,b){return a<b?a:b};' +
        'var ABS=function(a){return Math.abs(a)};' +
        'return (' + expr + ')'
      )();
      return isNaN(Number(result)) ? 0 : Number(result);
    } catch { return 0; }
  }
  return 0;
};

// ── مصدر واحد لأسماء الأعمدة الأساسية وحساب B2B ──────────────────────────────
const B2B_DEFAULTS = ['أشتراكات-قيمة', 'أقساط-قيمة', 'تمكين-قيمة', 'التأمينات-قيمة', 'تحصيل-قيمة', 'ف-كاش-ايداع-قيمة', 'اورانج-كاش-ايداع-قيمة'];

/** اسم عمود المبيعات في Excel — قابل للتغيير من الإعدادات العامة */
export const getSalesCol = (settings: ReportSettings): string =>
  settings.columns.find((c) => c.id === 'sales')?.sourceColumn || 'المبيعات-قيمة';

/** اسم عمود الإير تايم في Excel — قابل للتغيير من الإعدادات العامة */
export const getAirtimeCol = (settings: ReportSettings): string =>
  settings.columns.find((c) => c.id === 'airtime')?.sourceColumn || 'هوا و كروت-قيمة';

/** أعمدة B2B — محددة مرة واحدة في الإعدادات العامة */
export const getB2BCols = (settings: ReportSettings): string[] =>
  settings.b2bColumns?.length ? settings.b2bColumns : B2B_DEFAULTS;

/** حساب B2B من صف بيانات خام */
export const computeB2B = (row: Record<string, any>, cols: string[]): number =>
  cols.reduce((s, c) => s + Number(row[c] || 0), 0);

/** حساب B2B من columnTotals المحفوظة في Firebase */
export const computeB2BFromTotals = (ct: Record<string, any>, cols: string[]): number =>
  cols.reduce((s, c) => s + Number(ct[c] || 0), 0);
