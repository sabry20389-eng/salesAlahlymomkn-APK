import React, { useEffect, useState, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView, RefreshControl,
  TouchableOpacity, Platform, Modal, FlatList, ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { collection, doc, onSnapshot, getDocs, getDoc } from 'firebase/firestore';
import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle } from 'react-native-svg';

import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { useReportSettings, evaluateColumnValue, getSalesCol, getAirtimeCol } from '@/context/ReportSettingsContext';
import { db } from '@/constants/firebase';
import { SalesData } from '@/types';

const ROLE_LABELS: Record<string, string> = {
  superAdmin: 'سوبر أدمن', regionalManager: 'مدير إقليمي', areaManager: 'مدير منطقة', supervisor: 'مشرف', teamLeader: 'تيم ليدر', representative: 'مندوب',
};
const ROLE_GRADS: Record<string, [string, string]> = {
  superAdmin: ['#7C3AED', '#A78BFA'], regionalManager: ['#9333EA', '#C084FC'], areaManager: ['#1A56DB', '#3B82F6'], supervisor: ['#059669', '#10B981'],
  teamLeader: ['#059669', '#10B981'], representative: ['#D97706', '#F59E0B'],
};

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const sanitizeKey = (k: string) => k.replace(/[.#$[\]/]/g, '_');

type DrillType = 'good' | 'lowSales' | 'maintenance' | 'lowAirtime';

interface DrillRow {
  merchant: string;
  rep: string;
  sales?: number;
  projSales?: number;
  airtime?: number;
  projAirtime?: number;
}

// ─────────────────────────────────────────
//  Donut Chart (SVG)
// ─────────────────────────────────────────
function DonutChart({
  percentage, color, bgColor, size = 104, strokeWidth = 11,
}: {
  percentage: number; color: string; bgColor: string; size?: number; strokeWidth?: number;
}) {
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, percentage));
  const offset = circ - (pct / 100) * circ;
  const cx = size / 2;
  const cy = size / 2;

  return (
    <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={cx} cy={cy} r={r} stroke={bgColor} strokeWidth={strokeWidth} fill="none" />
      <Circle
        cx={cx} cy={cy} r={r}
        stroke={color} strokeWidth={strokeWidth} fill="none"
        strokeDasharray={circ}
        strokeDashoffset={offset}
        strokeLinecap="round"
      />
    </Svg>
  );
}

// ─────────────────────────────────────────
//  Performance Chart Card
// ─────────────────────────────────────────
function PerfChartCard({
  title, good, total, color, icon, theme,
}: {
  title: string; good: number; total: number; color: string; icon: string; theme: any;
}) {
  const pct = total > 0 ? Math.round((good / total) * 100) : 0;
  const bgColor = theme.border;

  return (
    <View style={[s.chartCard, { backgroundColor: theme.surface }]}>
      <View style={[s.chartIconRow, { backgroundColor: color + '15' }]}>
        <Feather name={icon as any} size={14} color={color} />
        <Text style={[s.chartTitle, { color: theme.textSecondary, fontFamily: 'Inter_600SemiBold' }]}>{title}</Text>
      </View>

      <View style={s.chartDonutWrap}>
        <DonutChart percentage={pct} color={color} bgColor={bgColor} size={88} strokeWidth={9} />
        <View style={[StyleSheet.absoluteFill, { justifyContent: 'center', alignItems: 'center' }]}>
          <Text style={[s.chartPct, { color, fontFamily: 'Inter_700Bold' }]}>{pct}%</Text>
        </View>
      </View>

      <View style={s.chartBottom}>
        <Text style={[s.chartCount, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>{good}</Text>
        <Text style={[s.chartOf, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>من {total} جهاز</Text>
      </View>
    </View>
  );
}

// ─────────────────────────────────────────
//  Drill-Down Modal
// ─────────────────────────────────────────
function DrillModal({
  visible, type, rows, onClose, theme, loading,
}: {
  visible: boolean; type: DrillType | null; rows: DrillRow[]; onClose: () => void; theme: any; loading?: boolean;
}) {
  const insets = useSafeAreaInsets();

  const CONFIGS: Record<DrillType, { title: string; color: string; icon: string; bg: string; showSales: boolean; showAirtime: boolean }> = {
    good:        { title: 'أداء جيد',       color: '#059669', icon: 'check-circle', bg: '#ECFDF5', showSales: true,  showAirtime: true },
    lowSales:    { title: 'مطلوب سحبها',     color: '#DC2626', icon: 'alert-circle', bg: '#FEF2F2', showSales: true,  showAirtime: true },
    maintenance: { title: 'في الصيانة',     color: '#7C3AED', icon: 'tool',         bg: '#F3E8FF', showSales: false, showAirtime: false },
    lowAirtime:  { title: 'إير تايم منخفض', color: '#D97706', icon: 'wifi-off',     bg: '#FFFBEB', showSales: false, showAirtime: true },
  };

  const cfg = type ? CONFIGS[type] : CONFIGS.good;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[s.drillRoot, { backgroundColor: theme.background }]}>
        {/* Header */}
        <View style={[s.drillHeader, { backgroundColor: theme.surface, borderBottomColor: theme.border, paddingTop: insets.top + 16 }]}>
          <View style={[s.drillIconWrap, { backgroundColor: cfg.bg }]}>
            <Feather name={cfg.icon as any} size={20} color={cfg.color} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[s.drillTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>{cfg.title}</Text>
            <Text style={[s.drillSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
              {rows.length} جهاز
            </Text>
          </View>
          <TouchableOpacity onPress={onClose} style={[s.drillClose, { backgroundColor: theme.surface }]}>
            <Feather name="x" size={20} color={theme.text} />
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={s.drillEmpty}>
            <ActivityIndicator size="large" color="#1A56DB" />
            <Text style={[s.drillEmptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular', marginTop: 16 }]}>
              جارٍ تحميل البيانات...
            </Text>
          </View>
        ) : rows.length === 0 ? (
          <View style={s.drillEmpty}>
            <Feather name="inbox" size={48} color={theme.textTertiary} />
            <Text style={[s.drillEmptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا توجد بيانات</Text>
          </View>
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(_, i) => String(i)}
            contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: insets.bottom + 32 }}
            renderItem={({ item }) => (
              <View style={[s.drillCard, { backgroundColor: theme.surface }]}>
                {/* Merchant + Rep */}
                <View style={s.drillCardTop}>
                  <View style={[s.drillMerchIcon, { backgroundColor: cfg.bg }]}>
                    <Feather name="shopping-bag" size={14} color={cfg.color} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.drillMerchName, { color: theme.text, fontFamily: 'Inter_600SemiBold' }]} numberOfLines={1}>
                      {item.merchant}
                    </Text>
                    <View style={s.drillRepRow}>
                      <Feather name="user" size={11} color={theme.textTertiary} />
                      <Text style={[s.drillRepName, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
                        {item.rep}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Values */}
                {(cfg.showSales || cfg.showAirtime) && (
                  <View style={[s.drillCardVals, { borderTopColor: theme.border }]}>
                    {cfg.showSales && (
                      <View style={s.drillVal}>
                        <Text style={[s.drillValLabel, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>مبيعات</Text>
                        <Text style={[s.drillValNum, { color: '#1A56DB', fontFamily: 'Inter_700Bold' }]}>
                          {fmt(item.sales ?? 0)}
                        </Text>
                        {item.projSales !== undefined && (
                          <Text style={[s.drillValProj, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                            متوقع: {fmt(item.projSales)}
                          </Text>
                        )}
                      </View>
                    )}
                    {cfg.showSales && cfg.showAirtime && <View style={[s.drillValDivider, { backgroundColor: theme.border }]} />}
                    {cfg.showAirtime && (
                      <View style={s.drillVal}>
                        <Text style={[s.drillValLabel, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>إير تايم</Text>
                        <Text style={[s.drillValNum, { color: '#D97706', fontFamily: 'Inter_700Bold' }]}>
                          {fmt(item.airtime ?? 0)}
                        </Text>
                        {item.projAirtime !== undefined && (
                          <Text style={[s.drillValProj, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                            متوقع: {fmt(item.projAirtime)}
                          </Text>
                        )}
                      </View>
                    )}
                  </View>
                )}
              </View>
            )}
          />
        )}
      </View>
    </Modal>
  );
}

// ─────────────────────────────────────────
//  Main Screen
// ─────────────────────────────────────────
export default function DashboardScreen() {
  const { theme, isDark, setMode } = useTheme();
  const toggleTheme = () => setMode(isDark ? 'light' : 'dark');
  const { currentUser, isSuperAdmin, isRegionalManager, isAreaManager, canManageUsers, canViewSettings } = useAuth();
  const { settings } = useReportSettings();
  const insets = useSafeAreaInsets();
  const webTop = Platform.OS === 'web' ? 67 : 0;

  const [refreshing, setRefreshing] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const dataVerRef = useRef<Record<string, string>>({});
  const [stats, setStats] = useState({
    totalMerchants: 0, totalReps: 0, activeCount: 0,
    lowSales: 0, lowAirtime: 0,
    totalSalesSum: 0, totalAirtimeSum: 0,
    goodCount: 0, maintenanceCount: 0, noLoginCount: 0,
  });

  const [drill, setDrill] = useState<{ type: DrillType; rows: DrillRow[] } | null>(null);
  const [isDrillLoading, setIsDrillLoading] = useState(false);
  const allDataCacheRef = useRef<SalesData[]>([]);
  const cacheValidRef = useRef(false);
  // Track which AM IDs contributed to the stats (those with valid salesSummary)
  // so the drill only loads from the same AMs and numbers match exactly.
  const statsAMIdsRef = useRef<string[]>([]);

  useEffect(() => {
    if (!currentUser) return;

    const processData = (raw: any) => {
      let data: SalesData[] = raw ? (Array.isArray(raw) ? raw : Object.values(raw)) : [];
      const allowed = currentUser.allowedReps || [];
      if (!allowed.includes('*') && !isSuperAdmin && !isRegionalManager) data = data.filter((d) => allowed.includes(d.Rep));

      const mCol = settings.maintenanceColumnName ? sanitizeKey(settings.maintenanceColumnName) : null;
      const mId = settings.maintenanceIdentifier;
      const isMaint = (row: SalesData) => {
        if (!mCol) return false;
        if (mId === 'notempty') return !!(row[mCol] && String(row[mCol]).trim() !== '');
        return String(row[mCol] || '').trim() === String(mId).trim();
      };
      const exc = settings.exclusionSettings;
      const centerKey = sanitizeKey(settings.centerColumnName || 'CenterName');
      const isExcl = (row: SalesData) => {
        if (!exc) return false;
        if (exc.excludeMaintenance && isMaint(row)) return true;
        const centerVal = String(row[centerKey] || '').trim();
        if (exc.excludedCenterNames?.some((n: string) => String(n).trim() === centerVal)) return true;
        if (exc.columnConditions?.some((c: any) => c.columnName && String(row[sanitizeKey(c.columnName)] || '').trim() === String(c.value ?? '').trim())) return true;
        return false;
      };

      const repNames = Array.from(new Set(data.map((d) => d.Rep).filter(Boolean)));
      const reps = repNames.filter(rep => {
        const rows = data.filter(d => d.Rep === rep);
        const inc = rows.filter(r => !isMaint(r) && !isExcl(r));
        return inc.reduce((a, r) => a + Number(r[getSalesCol(settings)] || 0), 0) > 0;
      }).length;

      const maintenance = data.filter((d) => isMaint(d));
      const noLoginLocal = data.filter((d) => !isMaint(d) && isExcl(d));
      const active = data.filter((d) => !isMaint(d) && !isExcl(d));
      const noSalesCol = settings.columns?.find((c) => c.id === settings.noSalesColumnId);
      const noAirtimeCol = settings.columns?.find((c) => c.id === settings.noAirtimeColumnId);
      const getSalesV = (d: SalesData) => noSalesCol ? evaluateColumnValue(noSalesCol, d) : Number(d['مبيعات متوقعه'] || 0);
      const getAirtimeV = (d: SalesData) => noAirtimeCol ? evaluateColumnValue(noAirtimeCol, d) : Number(d['متوقع'] || 0);
      const lowSales = active.filter((d) => getSalesV(d) < settings.minSalesThreshold).length;
      const lowAirtime = active.filter((d) => getAirtimeV(d) < settings.minAirtimeThreshold).length;
      const goodCount = active.filter((d) => getSalesV(d) >= settings.minSalesThreshold && getAirtimeV(d) >= settings.minAirtimeThreshold).length;
      const totalSalesSum = active.reduce((a, d) => a + Number(d[getSalesCol(settings)] || 0), 0);
      const totalAirtimeSum = active.reduce((a, d) => a + Number(d[getAirtimeCol(settings)] || 0), 0);

      setStats({
        totalMerchants: data.length, totalReps: reps,
        activeCount: active.length,
        lowSales, lowAirtime, totalSalesSum, totalAirtimeSum,
        goodCount, maintenanceCount: maintenance.length, noLoginCount: noLoginLocal.length,
      });
      setIsLoading(false);
    };

    // FAST PATH: build dashboard stats from pre-computed per-rep summaries.
    // These are written during upload and are tiny (<2KB each), so they load
    // almost instantly without downloading the full chunks data.
    const processDataFromSummary = (summaries: any[]) => {
      const allowed = currentUser.allowedReps || [];
      let sums = summaries;
      if (!allowed.includes('*') && !isSuperAdmin && !isRegionalManager) {
        sums = sums.filter((s) => allowed.includes(s.repName));
      }
      const totalMerchants = sums.reduce((a, s) => a + (s.merchantCount || 0), 0);
      const sCol = getSalesCol(settings);
      const aCol = getAirtimeCol(settings);
      const totalReps = sums.filter((s) => Number(s.columnTotals?.[sCol] || 0) > 0).length;
      const activeCount = sums.reduce((a, s) => a + (s.includedCount || 0), 0);
      const maintenanceCount = sums.reduce((a, s) => a + (s.maintenanceCount || 0), 0);
      const noLoginCount = sums.reduce((a, s) => a + (s.noLoginCount || 0), 0);
      const lowSales = sums.reduce((a, s) => a + (s.lowSalesCount || 0), 0);
      const lowAirtime = sums.reduce((a, s) => a + (s.lowAirtimeCount || 0), 0);
      const goodCount = sums.reduce((a, s) => a + (s.goodCount || 0), 0);
      const totalSalesSum = sums.reduce((a, s) => a + Number(s.columnTotals?.[sCol] || 0), 0);
      const totalAirtimeSum = sums.reduce((a, s) => a + Number(s.columnTotals?.[aCol] || 0), 0);
      setStats({ totalMerchants, totalReps, activeCount, lowSales, lowAirtime, totalSalesSum, totalAirtimeSum, goodCount, maintenanceCount, noLoginCount });
      setIsLoading(false);
    };

    if (isSuperAdmin) {
      const unsub = onSnapshot(collection(db, 'salesData'), async (snap) => {
        if (snap.docs.length === 0) {
          // All data deleted — clear everything
          dataVerRef.current = {};
          statsAMIdsRef.current = [];
          cacheValidRef.current = false;
          allDataCacheRef.current = [];
          processData([]);
          return;
        }
        // Detect deletions: IDs we previously tracked that are now gone
        const currentIds = new Set(snap.docs.map((d) => d.id));
        const deletedIds = Object.keys(dataVerRef.current).filter((id) => !currentIds.has(id));
        deletedIds.forEach((id) => delete dataVerRef.current[id]);

        const changed = snap.docs.filter((d) => {
          const meta = d.data();
          const ver = `${meta?.chunkCount ?? 0}:${meta?.rowCount ?? 0}`;
          if (dataVerRef.current[d.id] === ver) return false;
          dataVerRef.current[d.id] = ver;
          return true;
        });
        if (changed.length === 0 && deletedIds.length === 0) return;
        // Invalidate chunk cache on new data
        cacheValidRef.current = false;
        allDataCacheRef.current = [];
        // FAST: Load all area managers' summaries in parallel
        const allSummaryResults = await Promise.all(
          snap.docs.map((d) =>
            getDocs(collection(db, 'salesSummary', d.id, 'reps'))
              .then((s) => ({ id: d.id, rows: s.docs.map((r) => r.data()) }))
              .catch(() => ({ id: d.id, rows: [] })),
          ),
        );
        // Track which AM IDs have valid salesSummary — drill will load ONLY these
        const validAMs = allSummaryResults.filter((r) => r.rows.length > 0);
        statsAMIdsRef.current = validAMs.map((r) => r.id);
        const flat = allSummaryResults.flatMap((r) => r.rows);
        if (flat.length > 0) {
          processDataFromSummary(flat);
        } else {
          // No summary yet — load chunks once for initial stats
          const combined: SalesData[] = [];
          for (const d of snap.docs) {
            const meta = d.data();
            if (meta?.rows) { combined.push(...(meta.rows as SalesData[])); }
            else {
              const chunkDocs = await Promise.all(
                Array.from({ length: meta?.chunkCount || 0 }, (_, i) =>
                  getDoc(doc(db, 'salesData', d.id, 'chunks', String(i)))
                )
              );
              chunkDocs.forEach((c) => { if (c.exists()) combined.push(...((c.data()?.rows as SalesData[]) || [])); });
            }
          }
          allDataCacheRef.current = combined;
          cacheValidRef.current = true;
          processData(combined);
        }
      });
      return () => unsub();
    } else if (isRegionalManager) {
      const allowedAMs = currentUser.allowedAreaManagers || [];
      if (allowedAMs.length === 0) { processData([]); return; }
      const unsub = onSnapshot(collection(db, 'salesData'), async (snap) => {
        const relevantDocs = snap.docs.filter((d) => allowedAMs.includes(d.id));
        if (relevantDocs.length === 0) {
          dataVerRef.current = {};
          statsAMIdsRef.current = [];
          cacheValidRef.current = false;
          allDataCacheRef.current = [];
          processData([]);
          return;
        }
        // Detect deletions among the allowed AMs
        const currentRelevantIds = new Set(relevantDocs.map((d) => d.id));
        const deletedIds = Object.keys(dataVerRef.current).filter(
          (id) => allowedAMs.includes(id) && !currentRelevantIds.has(id),
        );
        deletedIds.forEach((id) => delete dataVerRef.current[id]);

        const changed = relevantDocs.filter((d) => {
          const meta = d.data();
          const ver = `${meta?.chunkCount ?? 0}:${meta?.rowCount ?? 0}`;
          if (dataVerRef.current[d.id] === ver) return false;
          dataVerRef.current[d.id] = ver;
          return true;
        });
        if (changed.length === 0 && deletedIds.length === 0) return;
        cacheValidRef.current = false;
        allDataCacheRef.current = [];
        const allSummaryResults2 = await Promise.all(
          relevantDocs.map((d) =>
            getDocs(collection(db, 'salesSummary', d.id, 'reps'))
              .then((s) => ({ id: d.id, rows: s.docs.map((r) => r.data()) }))
              .catch(() => ({ id: d.id, rows: [] })),
          ),
        );
        const validAMs2 = allSummaryResults2.filter((r) => r.rows.length > 0);
        statsAMIdsRef.current = validAMs2.map((r) => r.id);
        const flat = allSummaryResults2.flatMap((r) => r.rows);
        if (flat.length > 0) {
          processDataFromSummary(flat);
        } else {
          const combined: SalesData[] = [];
          for (const d of relevantDocs) {
            const meta = d.data();
            if (meta?.rows) { combined.push(...(meta.rows as SalesData[])); }
            else {
              const chunkDocs = await Promise.all(
                Array.from({ length: meta?.chunkCount || 0 }, (_, i) =>
                  getDoc(doc(db, 'salesData', d.id, 'chunks', String(i)))
                )
              );
              chunkDocs.forEach((c) => { if (c.exists()) combined.push(...((c.data()?.rows as SalesData[]) || [])); });
            }
          }
          allDataCacheRef.current = combined;
          cacheValidRef.current = true;
          processData(combined);
        }
      });
      return () => unsub();
    } else {
      const supId = isAreaManager ? currentUser.id : currentUser.supervisorId;
      if (!supId) { processData([]); return; }
      const unsub = onSnapshot(doc(db, 'salesData', supId), async (snap) => {
        if (!snap.exists()) { processData([]); return; }
        const meta = snap.data();
        const ver = `${meta?.chunkCount ?? 0}:${meta?.rowCount ?? 0}`;
        if (dataVerRef.current['main'] === ver) return;
        dataVerRef.current['main'] = ver;
        // Invalidate chunk cache on new data
        cacheValidRef.current = false;
        allDataCacheRef.current = [];
        // FAST: Load pre-computed rep summaries (instant display)
        try {
          const summarySnap = await getDocs(collection(db, 'salesSummary', supId, 'reps'));
          const summaries = summarySnap.docs.map((d) => d.data());
          if (summaries.length > 0) {
            processDataFromSummary(summaries);
            return; // Stats shown — chunks load lazily on drill open
          }
        } catch {}
        // FALLBACK: no summary yet — load chunks for stats (old uploads)
        let rows: SalesData[] = [];
        if (meta?.rows) { rows = meta.rows; }
        else {
          const chunkDocs = await Promise.all(
            Array.from({ length: meta?.chunkCount || 0 }, (_, i) =>
              getDoc(doc(db, 'salesData', supId, 'chunks', String(i)))
            )
          );
          chunkDocs.forEach((c) => { if (c.exists()) rows.push(...((c.data()?.rows as SalesData[]) || [])); });
        }
        allDataCacheRef.current = rows;
        cacheValidRef.current = true;
        processData(rows);
      });
      return () => unsub();
    }
  }, [currentUser, settings, refreshKey]);

  // ── Helpers (same logic as processData — use sanitizeKey for stored column names) ──────────────────────
  const drillCenterKey = sanitizeKey(settings.centerColumnName || 'CenterName');
  const drillMCol = settings.maintenanceColumnName ? sanitizeKey(settings.maintenanceColumnName) : null;
  const drillMId = settings.maintenanceIdentifier;
  const isMaint = (row: SalesData) => {
    if (!drillMCol) return false;
    if (drillMId === 'notempty') return !!(row[drillMCol] && String(row[drillMCol]).trim() !== '');
    return String(row[drillMCol] || '').trim() === String(drillMId).trim();
  };
  const exc = settings.exclusionSettings;
  const isExcl = (row: SalesData) => {
    if (!exc) return false;
    if (exc.excludeMaintenance && isMaint(row)) return true;
    const centerVal = String(row[drillCenterKey] || '').trim();
    if (exc.excludedCenterNames?.some((n: string) => String(n).trim() === centerVal)) return true;
    if (exc.columnConditions?.some((c: any) => c.columnName && String(row[sanitizeKey(c.columnName)] || '').trim() === String(c.value ?? '').trim())) return true;
    return false;
  };

  const toRow = (d: SalesData): DrillRow => ({
    merchant: String(d[drillCenterKey] || d['CenterName'] || '-'),
    rep: String(d.Rep || '-'),
    sales: Number(d[getSalesCol(settings)] || 0),
    projSales: Number(d['مبيعات متوقعه'] || 0),
    airtime: Number(d[getAirtimeCol(settings)] || 0),
    projAirtime: Number(d['متوقع'] || 0),
  });

  const noSalesColDash = settings.columns?.find((c) => c.id === settings.noSalesColumnId);
  const noAirtimeColDash = settings.columns?.find((c) => c.id === settings.noAirtimeColumnId);
  const getSalesDash = (d: SalesData) => noSalesColDash ? evaluateColumnValue(noSalesColDash, d) : Number(d['مبيعات متوقعه'] || 0);
  const getAirtimeDash = (d: SalesData) => noAirtimeColDash ? evaluateColumnValue(noAirtimeColDash, d) : Number(d['متوقع'] || 0);

  // Load exactly chunkCount chunks (0..chunkCount-1) to avoid orphaned old chunks
  const loadChunksByCount = async (amId: string, chunkCount: number): Promise<SalesData[]> => {
    const promises = Array.from({ length: chunkCount }, (_, i) =>
      getDoc(doc(db, 'salesData', amId, 'chunks', String(i)))
    );
    const docs = await Promise.all(promises);
    const combined: SalesData[] = [];
    docs.forEach((d) => { if (d.exists()) combined.push(...((d.data()?.rows as SalesData[]) || [])); });
    return combined;
  };

  const loadDrillData = async (): Promise<SalesData[]> => {
    // Always fetch the SAME AMs used for stats so drill counts exactly match card numbers.
    if (isSuperAdmin) {
      const amIds = statsAMIdsRef.current.length > 0
        ? statsAMIdsRef.current
        : (await getDocs(collection(db, 'salesData'))).docs.map((d) => d.id);
      const combined: SalesData[] = [];
      for (const amId of amIds) {
        const metaSnap = await getDoc(doc(db, 'salesData', amId));
        if (!metaSnap.exists()) continue;
        const meta = metaSnap.data();
        if (meta?.rows) { combined.push(...(meta.rows as SalesData[])); }
        else { combined.push(...await loadChunksByCount(amId, meta?.chunkCount || 0)); }
      }
      return combined;
    } else if (isRegionalManager) {
      const allowedAMs = currentUser!.allowedAreaManagers || [];
      const amIds = statsAMIdsRef.current.length > 0
        ? statsAMIdsRef.current.filter((id) => allowedAMs.includes(id))
        : allowedAMs;
      const combined: SalesData[] = [];
      for (const amId of amIds) {
        const metaSnap = await getDoc(doc(db, 'salesData', amId));
        if (!metaSnap.exists()) continue;
        const meta = metaSnap.data();
        if (meta?.rows) { combined.push(...(meta.rows as SalesData[])); }
        else { combined.push(...await loadChunksByCount(amId, meta?.chunkCount || 0)); }
      }
      return combined;
    } else {
      const supId = isAreaManager ? currentUser!.id : currentUser!.supervisorId!;
      if (!supId) return [];
      const metaSnap = await getDoc(doc(db, 'salesData', supId));
      if (!metaSnap.exists()) return [];
      const meta = metaSnap.data();
      if (meta?.rows) return meta.rows as SalesData[];
      return loadChunksByCount(supId, meta?.chunkCount || 0);
    }
  };

  const openDrill = async (type: DrillType) => {
    setDrill({ type, rows: [] });
    setIsDrillLoading(true);
    try {
      // Always load fresh from Firestore — no stale cache can affect the count
      const rawData = await loadDrillData();

      // Apply the same allowedReps filter used in processData / processDataFromSummary
      const allowed = currentUser!.allowedReps || [];
      const data = (!allowed.includes('*') && !isSuperAdmin && !isRegionalManager && !isAreaManager)
        ? rawData.filter((d) => allowed.includes(d.Rep))
        : rawData;

      const active = data.filter((d) => !isMaint(d) && !isExcl(d));
      let filtered: SalesData[] = [];
      if (type === 'good') filtered = active.filter((d) => getSalesDash(d) >= settings.minSalesThreshold && getAirtimeDash(d) >= settings.minAirtimeThreshold);
      else if (type === 'lowSales') filtered = active.filter((d) => getSalesDash(d) < settings.minSalesThreshold);
      else if (type === 'maintenance') filtered = data.filter((d) => isMaint(d));
      else if (type === 'lowAirtime') filtered = active.filter((d) => getAirtimeDash(d) < settings.minAirtimeThreshold);

      filtered.sort((a, b) => {
        if (type === 'lowAirtime') return getAirtimeDash(a) - getAirtimeDash(b);
        if (type === 'lowSales') return getSalesDash(a) - getSalesDash(b);
        if (type === 'good') return getSalesDash(b) - getSalesDash(a);
        return 0;
      });
      setDrill({ type, rows: filtered.map(toRow) });
    } finally {
      setIsDrillLoading(false);
    }
  };

  const role = currentUser?.role || 'representative';
  const roleGrad = ROLE_GRADS[role] || ['#1A56DB', '#3B82F6'];

  const salesGood = stats.activeCount - stats.lowSales;
  const airtimeGood = stats.activeCount - stats.lowAirtime;
  const nonMaintTotal = stats.activeCount + stats.noLoginCount;

  const quickActions = [
    { label: 'التقارير', icon: 'bar-chart-2', route: '/(tabs)/report', color: '#1A56DB', show: true },
    { label: 'رفع ملف', icon: 'upload-cloud', route: '/(tabs)/upload', color: '#059669', show: isAreaManager },
    { label: 'المستخدمون', icon: 'users', route: '/(tabs)/users', color: '#7C3AED', show: canManageUsers },
    { label: 'الإعدادات', icon: 'sliders', route: '/(tabs)/settings', color: '#D97706', show: canViewSettings },
    { label: 'حسابي', icon: 'user', route: '/(tabs)/profile', color: '#6B7280', show: true },
  ].filter((a) => a.show);

  return (
    <View style={[s.root, { backgroundColor: theme.background }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => {
          setRefreshing(true);
          // Force full reload: clear all caches then re-create the Firestore listener
          dataVerRef.current = {};
          statsAMIdsRef.current = [];
          cacheValidRef.current = false;
          allDataCacheRef.current = [];
          setRefreshKey((k) => k + 1);
          setTimeout(() => setRefreshing(false), 1500);
        }} tintColor={theme.primary} />}
        contentContainerStyle={{ paddingTop: insets.top + webTop + 12, paddingBottom: insets.bottom + 84 + 20, paddingHorizontal: 16, gap: 20 }}
      >
        {/* ── Top Header ── */}
        <View style={s.topBar}>
          <View>
            <Text style={[s.greeting, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>مرحباً،</Text>
            <Text style={[s.userName, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
              {currentUser?.displayName || currentUser?.username}
            </Text>
          </View>
          <View style={s.topRight}>
            <TouchableOpacity onPress={toggleTheme} style={[s.iconBtn, { backgroundColor: theme.surface }]}>
              <Feather name={isDark ? 'sun' : 'moon'} size={18} color={theme.text} />
            </TouchableOpacity>
            <LinearGradient colors={roleGrad} style={s.rolePill}>
              <Text style={[s.roleTxt, { fontFamily: 'Inter_600SemiBold' }]}>{ROLE_LABELS[role]}</Text>
            </LinearGradient>
          </View>
        </View>

        {/* ── Loading Banner ── */}
        {isLoading && (
          <View style={[s.loadingBanner, { backgroundColor: theme.surface }]}>
            <ActivityIndicator size="small" color={theme.primary} />
            <Text style={[s.loadingBannerTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>جارٍ تحميل البيانات...</Text>
          </View>
        )}

        {/* ── Summary Hero Card ── */}
        <LinearGradient colors={['#1A56DB', '#3B82F6']} style={s.heroCard}>
          <View style={s.heroBadgeRow}>
            <Text style={[s.heroHeading, { fontFamily: 'Inter_700Bold' }]}>ملخص الشهر</Text>
            <View style={[s.heroBadge, { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
              <Feather name="trending-up" size={11} color="#fff" />
              <Text style={[s.heroBadgeTxt, { fontFamily: 'Inter_500Medium' }]}>شهري</Text>
            </View>
          </View>

          <View style={[s.heroDivider, { backgroundColor: 'rgba(255,255,255,0.18)' }]} />

          <View style={s.heroGrid}>
            <HeroCell icon="bar-chart-2" label="المبيعات" value={fmt(stats.totalSalesSum)} />
            <View style={[s.heroVDivider, { backgroundColor: 'rgba(255,255,255,0.2)' }]} />
            <HeroCell icon="wifi" label="الإير تايم" value={fmt(stats.totalAirtimeSum)} />
          </View>

          <View style={[s.heroDivider, { backgroundColor: 'rgba(255,255,255,0.18)' }]} />

          <View style={s.heroGrid}>
            <HeroCell icon="users" label="المناديب" value={String(stats.totalReps)} />
            <View style={[s.heroVDivider, { backgroundColor: 'rgba(255,255,255,0.2)' }]} />
            <HeroCell icon="smartphone" label="التجار" value={String(stats.totalMerchants)} />
          </View>
        </LinearGradient>

        {/* ── Performance Charts ── */}
        {nonMaintTotal > 0 && (
          <View>
            <Text style={[s.sectionTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>نسبة الأداء</Text>
            <View style={s.chartsRow}>
              <PerfChartCard
                title="تحقيق المبيعات"
                good={salesGood}
                total={nonMaintTotal}
                color="#1A56DB"
                icon="bar-chart-2"
                theme={theme}
              />
              <PerfChartCard
                title="تحقيق الإير تايم"
                good={airtimeGood}
                total={nonMaintTotal}
                color="#059669"
                icon="wifi"
                theme={theme}
              />
              <PerfChartCard
                title="لم تسجل دخول"
                good={stats.noLoginCount}
                total={nonMaintTotal}
                color="#DC2626"
                icon="log-in"
                theme={theme}
              />
            </View>
          </View>
        )}

        {/* ── Status Cards (clickable) ── */}
        <View style={s.statusRow}>
          <StatusCard
            icon="check-circle" label="أداء جيد" value={stats.goodCount}
            color="#059669" bg="#ECFDF5" theme={theme}
            onPress={() => openDrill('good')}
          />
          <StatusCard
            icon="alert-circle" label="مطلوب سحبها" value={stats.lowSales}
            color="#DC2626" bg="#FEF2F2" theme={theme}
            onPress={() => openDrill('lowSales')}
          />
          <StatusCard
            icon="tool" label="في الصيانة" value={stats.maintenanceCount}
            color="#7C3AED" bg="#F3E8FF" theme={theme}
            onPress={() => openDrill('maintenance')}
          />
          <StatusCard
            icon="wifi-off" label={`إير تايم`} labelSub="↓" value={stats.lowAirtime}
            color="#D97706" bg="#FFFBEB" theme={theme}
            onPress={() => openDrill('lowAirtime')}
          />
        </View>

        {/* ── Quick Actions ── */}
        <View>
          <Text style={[s.sectionTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>الإجراءات السريعة</Text>
          <View style={s.actionsGrid}>
            {quickActions.map((action) => (
              <TouchableOpacity
                key={action.route}
                style={[s.actionCard, { backgroundColor: theme.surface }]}
                onPress={() => router.push(action.route as any)}
                activeOpacity={0.75}
              >
                <View style={[s.actionIconWrap, { backgroundColor: action.color + '15' }]}>
                  <Feather name={action.icon as any} size={24} color={action.color} />
                </View>
                <Text style={[s.actionLabel, { color: theme.text, fontFamily: 'Inter_600SemiBold' }]}>{action.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </ScrollView>

      {/* ── Drill-Down Modal ── */}
      <DrillModal
        loading={isDrillLoading}
        visible={!!drill}
        type={drill?.type ?? null}
        rows={drill?.rows ?? []}
        onClose={() => setDrill(null)}
        theme={theme}
      />
    </View>
  );
}

// ─────────────────────────────────────────
//  Hero cell
// ─────────────────────────────────────────
function HeroCell({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <View style={s.heroCell}>
      <View style={s.heroCellTop}>
        <Feather name={icon as any} size={13} color="rgba(255,255,255,0.7)" />
        <Text style={[s.heroCellLabel, { fontFamily: 'Inter_400Regular' }]}>{label}</Text>
      </View>
      <Text style={[s.heroCellValue, { fontFamily: 'Inter_700Bold' }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

// ─────────────────────────────────────────
//  Status Card (clickable)
// ─────────────────────────────────────────
function StatusCard({ icon, label, labelSub, value, color, bg, theme, onPress }: any) {
  return (
    <TouchableOpacity
      style={[s.statusCard, { backgroundColor: theme.surface }]}
      onPress={onPress}
      activeOpacity={0.75}
    >
      <View style={[s.statusIcon, { backgroundColor: bg }]}>
        <Feather name={icon} size={16} color={color} />
      </View>
      <Text style={[s.statusVal, { color, fontFamily: 'Inter_700Bold' }]}>{value}</Text>
      <View style={{ alignItems: 'center' }}>
        <Text style={[s.statusLbl, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>{label}</Text>
        {labelSub && (
          <Text style={[s.statusLblSub, { color, fontFamily: 'Inter_700Bold' }]}>{labelSub}</Text>
        )}
      </View>
      <View style={[s.statusTapHint, { backgroundColor: color + '18' }]}>
        <Feather name="chevron-down" size={10} color={color} />
      </View>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  greeting: { fontSize: 13 },
  userName: { fontSize: 22 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBtn: { width: 38, height: 38, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  rolePill: { borderRadius: 20, paddingHorizontal: 14, paddingVertical: 7 },
  roleTxt: { color: '#fff', fontSize: 12 },

  heroCard: {
    borderRadius: 24, paddingVertical: 20, paddingHorizontal: 20, gap: 0,
    shadowColor: '#1A56DB', shadowOpacity: 0.28, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 8,
  },
  heroBadgeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  heroHeading: { color: '#fff', fontSize: 16 },
  heroBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  heroBadgeTxt: { color: '#fff', fontSize: 11 },
  heroDivider: { height: 1, marginVertical: 14 },
  heroGrid: { flexDirection: 'row', alignItems: 'stretch' },
  heroVDivider: { width: 1 },
  heroCell: { flex: 1, paddingHorizontal: 4, alignItems: 'center', gap: 6 },
  heroCellTop: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroCellLabel: { color: 'rgba(255,255,255,0.75)', fontSize: 12 },
  heroCellValue: { color: '#fff', fontSize: 22, textAlign: 'center' },

  sectionTitle: { fontSize: 17, marginBottom: 12 },
  chartsRow: { flexDirection: 'row', gap: 12 },
  chartCard: {
    flex: 1, borderRadius: 20, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 2,
    alignItems: 'center',
  },
  chartIconRow: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10 },
  chartTitle: { fontSize: 12, flex: 1 },
  chartDonutWrap: { width: 88, height: 88, justifyContent: 'center', alignItems: 'center', marginVertical: 10 },
  chartPct: { fontSize: 19 },
  chartBottom: { alignItems: 'center', paddingBottom: 14, gap: 2 },
  chartCount: { fontSize: 16 },
  chartOf: { fontSize: 11 },

  statusRow: { flexDirection: 'row', gap: 8 },
  statusCard: {
    flex: 1, borderRadius: 16, padding: 10, alignItems: 'center', gap: 4,
    shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  statusIcon: { width: 36, height: 36, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  statusVal: { fontSize: 20 },
  statusLbl: { fontSize: 10, textAlign: 'center' },
  statusLblSub: { fontSize: 13, textAlign: 'center', lineHeight: 14 },
  statusTapHint: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, marginTop: 2 },

  loadingBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 16, justifyContent: 'center' },
  loadingBannerTxt: { fontSize: 14 },

  actionsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  actionCard: {
    flex: 1, minWidth: '44%', borderRadius: 18, padding: 18, alignItems: 'center', gap: 12,
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  actionIconWrap: { width: 56, height: 56, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  actionLabel: { fontSize: 14, textAlign: 'center' },

  // Drill modal
  drillRoot: { flex: 1 },
  drillHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 16, paddingBottom: 16,
    borderBottomWidth: 1,
  },
  drillIconWrap: { width: 44, height: 44, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  drillTitle: { fontSize: 18 },
  drillSub: { fontSize: 13, marginTop: 2 },
  drillClose: { width: 36, height: 36, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  drillEmpty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  drillEmptyTxt: { fontSize: 15 },
  drillCard: {
    borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  drillCardTop: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  drillMerchIcon: { width: 38, height: 38, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  drillMerchName: { fontSize: 15 },
  drillRepRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  drillRepName: { fontSize: 12 },
  drillCardVals: { flexDirection: 'row', borderTopWidth: 1 },
  drillVal: { flex: 1, alignItems: 'center', padding: 12, gap: 3 },
  drillValLabel: { fontSize: 11 },
  drillValNum: { fontSize: 16 },
  drillValProj: { fontSize: 10 },
  drillValDivider: { width: 1 },
});
