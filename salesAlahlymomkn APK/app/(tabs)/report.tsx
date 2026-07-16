import React, { useEffect, useState, Component, useRef, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, FlatList, Platform, RefreshControl, ToastAndroid, ActivityIndicator,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  collection, doc, onSnapshot, getDocs, getDoc,
} from 'firebase/firestore';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';

import { useFocusEffect } from 'expo-router';

import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { useReportSettings, evaluateColumnValue, getSalesCol, getAirtimeCol, getB2BCols, computeB2B, computeB2BFromTotals } from '@/context/ReportSettingsContext';
import { db } from '@/constants/firebase';
import { SalesData, MerchantListType, UploadInfo } from '@/types';

type ViewState = 'amList' | 'amDetail' | 'supervisorList' | 'teamLeaderList' | 'repList' | 'repDetail' | 'merchantList';

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

class ErrorBoundary extends Component<{ children: React.ReactNode }, { error: Error | null }> {
  constructor(props: any) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(e: Error) { return { error: e }; }
  render() {
    if (this.state.error) {
      return (
        <ScrollView style={{ flex: 1, padding: 16 }}>
          <Text style={{ color: 'red', fontWeight: 'bold', fontSize: 16, marginBottom: 8 }}>خطأ في العرض:</Text>
          <Text style={{ color: '#333', fontFamily: 'monospace', fontSize: 12 }}>{this.state.error.message}</Text>
          <Text style={{ color: '#666', fontFamily: 'monospace', fontSize: 10, marginTop: 8 }}>{this.state.error.stack}</Text>
        </ScrollView>
      );
    }
    return this.props.children;
  }
}

function isMaintenance(row: SalesData, settings: any): boolean {
  const col = settings.maintenanceColumnName;
  if (!col) return false;
  const safeCol = col.replace(/[.#$[\]/]/g, '_');
  if (settings.maintenanceIdentifier === 'notempty')
    return !!(row[safeCol] && String(row[safeCol]).trim() !== '');
  return String(row[safeCol] || '').trim() === String(settings.maintenanceIdentifier).trim();
}

function isNoLogin(row: SalesData, settings: any): boolean {
  if (settings.noLoginType === 'zeroSales' || !settings.noLoginColumnName)
    return Number(row[getSalesCol(settings)] || 0) === 0;
  // noLoginValue null/undefined = intentionally empty (Firebase removes empty strings)
  const targetVal = settings.noLoginValue == null ? '' : String(settings.noLoginValue).trim();
  const safeColName = settings.noLoginColumnName.replace(/[.#$[\]/]/g, '_');
  const rowVal = String(row[safeColName] ?? '').trim();
  return rowVal === targetVal;
}

const sanitizeKey = (k: string) => k.replace(/[.#$[\]/]/g, '_');
const DEFAULT_CASH_RISK_COLS = ['ف-كاش-ايداع-قيمة', 'اورانج-كاش-ايداع-قيمة'];
function getCashRisk(row: SalesData, cols?: string[]): number {
  return (cols || DEFAULT_CASH_RISK_COLS).reduce((sum, c) => sum + Number(row[sanitizeKey(c)] || 0), 0);
}

function isExcluded(row: SalesData, settings: any): boolean {
  const exc = settings.exclusionSettings;
  if (!exc) return false;
  if (exc.excludeMaintenance && isMaintenance(row, settings)) return true;
  const centerCol = sanitizeKey(settings.centerColumnName || 'CenterName');
  const centerVal = String(row[centerCol] ?? '').trim();
  if (exc.excludedCenterNames?.some((n: string) => String(n).trim() === centerVal)) return true;
  // c.value null/undefined means "match empty" (Firebase removes empty strings)
  if (exc.columnConditions?.some((c: any) => {
    if (!c.columnName) return false;
    const safeCol = sanitizeKey(c.columnName);
    const targetVal = c.value == null ? '' : String(c.value).trim();
    const rowVal = String(row[safeCol] ?? '').trim();
    // only exclude if the column actually exists in the row to prevent false positives
    if (!(safeCol in row) && targetVal === '') return false;
    return rowVal === targetVal;
  })) return true;
  return false;
}

export default function ReportScreen() {
  const { theme } = useTheme();
  const { currentUser, isSuperAdmin, isRegionalManager, isAreaManager, isSupervisor, isTeamLeader } = useAuth();
  const { settings, salesStatsColumns, visibleColumns } = useReportSettings();
  const salesCol = getSalesCol(settings);
  const airtimeCol = getAirtimeCol(settings);
  const insets = useSafeAreaInsets();
  const webTop = Platform.OS === 'web' ? 67 : 0;

  const [allData, setAllData] = useState<SalesData[]>([]);
  const [summaryMap, setSummaryMap] = useState<Record<string, any>>({});
  const dataVerRef = useRef<Record<string, string>>({});
  const [uploadInfo, setUploadInfo] = useState<UploadInfo | null>(null);
  const [uploadInfoMap, setUploadInfoMap] = useState<Record<string, UploadInfo>>({});
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [view, setView] = useState<ViewState>('repList');
  const [selectedRep, setSelectedRep] = useState('');
  const [merchantListType, setMerchantListType] = useState<MerchantListType>('all');
  const [merchantListTitle, setMerchantListTitle] = useState('');
  const [repTargets, setRepTargets] = useState<Record<string, any>>({});
  const [repTargetMap, setRepTargetMap] = useState<Record<string, Record<string, any>>>({});
  const [supervisorMap, setSupervisorMap] = useState<Record<string, any>>({});
  const [repLocations, setRepLocations] = useState<Record<string, any>>({});
  const [userMap, setUserMap] = useState<Record<string, any>>({});
  const [selectedAMId, setSelectedAMId] = useState('');
  const [selectedSupId, setSelectedSupId] = useState('');
  const [selectedTeamLeaderId, setSelectedTeamLeaderId] = useState('');
  const [isLoadingChunks, setIsLoadingChunks] = useState(false);
  const isInitViewSet = useRef(false);
  const homeViewRef = useRef<ViewState>('repList');

  // Reset to home when user leaves this tab
  useFocusEffect(
    useCallback(() => {
      return () => {
        setView(homeViewRef.current);
        setSelectedAMId('');
        setSelectedSupId('');
        setSelectedTeamLeaderId('');
        setSelectedRep('');
        setSearch('');
      };
    }, [])
  );

  useEffect(() => {
    if (!currentUser) return;

    const applyFilter = (data: SalesData[]) => {
      const allowed = currentUser.allowedReps || [];
      if (allowed.includes('*') || isSuperAdmin || isRegionalManager || isAreaManager) return data;
      return data.filter((d) => allowed.includes(d.Rep));
    };

    if (isSuperAdmin) {
      // Load users to build supervisor name map + full userMap for hierarchy
      const unsub1 = onSnapshot(collection(db, 'users'), (snap) => {
        const sm: Record<string, any> = {};
        const um: Record<string, any> = {};
        snap.docs.forEach((d) => {
          const u = d.data();
          um[u.id] = u;
          if (u.role === 'areaManager') sm[u.id] = u;
        });
        setSupervisorMap(sm);
        setUserMap(um);
      });
      // SuperAdmin: load cached summaryMap instantly, then refresh from Firestore
      AsyncStorage.getItem(`summaryCache_${currentUser.id}`).then((cached) => {
        if (cached) { try { setSummaryMap(JSON.parse(cached)); setIsLoading(false); } catch (_) {} }
      }).catch(() => {});

      // SuperAdmin sees all supervisors' summary data (chunks loaded lazily per selected AM)
      const unsub2 = onSnapshot(collection(db, 'salesData'), (snap) => {
        if (snap.docs.length === 0) { setAllData([]); setSummaryMap({}); setIsLoading(false); return; }
        const changed = snap.docs.filter((d) => {
          const meta = d.data();
          const ver = `${meta?.chunkCount ?? 0}:${meta?.rowCount ?? 0}`;
          if (dataVerRef.current[d.id] === ver) return false;
          dataVerRef.current[d.id] = ver;
          return true;
        });
        if (changed.length === 0) return;
        // FAST PATH: load all supervisors' summaries in parallel for instant rep list
        Promise.all(
          snap.docs.map((d) =>
            getDocs(collection(db, 'salesSummary', d.id, 'reps'))
              .then((s) => s.docs.map((r) => ({ ...r.data(), _supId: d.id } as Record<string, any>)))
              .catch(() => [] as Record<string, any>[]),
          ),
        ).then((allSums) => {
          const sm: Record<string, any> = {};
          allSums.flat().forEach((s) => { if (s.repName) sm[s.repName] = s; });
          if (Object.keys(sm).length > 0) {
            setSummaryMap(sm);
            AsyncStorage.setItem(`summaryCache_${currentUser.id}`, JSON.stringify(sm)).catch(() => {});
          }
          setIsLoading(false);
        });
        // NOTE: full chunks are loaded lazily when user drills into a specific AM
      });
      // Load all supervisors' uploadInfo so projected values work in repDetail
      const unsub3 = onSnapshot(collection(db, 'uploadInfo'), (snap) => {
        const map: Record<string, UploadInfo> = {};
        snap.docs.forEach((d) => { map[d.id] = d.data() as UploadInfo; });
        setUploadInfoMap(map);
      });
      // Load all supervisors' repTargets so superAdmin sees per-rep targets
      const unsub4 = onSnapshot(collection(db, 'repTargets'), (snap) => {
        const map: Record<string, Record<string, any>> = {};
        snap.docs.forEach((d) => { map[d.id] = d.data(); });
        setRepTargetMap(map);
      });
      return () => { unsub1(); unsub2(); unsub3(); unsub4(); };
    } else if (isRegionalManager) {
      const allowedAMs = currentUser.allowedAreaManagers || [];
      if (allowedAMs.length === 0) { setSummaryMap({}); setAllData([]); setIsLoading(false); return; }

      // FAST: load supervisor name map + full userMap for hierarchy
      const unsub1 = onSnapshot(collection(db, 'users'), (snap) => {
        const sm: Record<string, any> = {};
        const um: Record<string, any> = {};
        snap.docs.forEach((d) => {
          const u = d.data();
          um[u.id] = u;
          if (u.role === 'areaManager' && allowedAMs.includes(u.id)) sm[u.id] = u;
        });
        setSupervisorMap(sm);
        setUserMap(um);
      });

      // RM: load cached summaryMap for instant display
      AsyncStorage.getItem(`summaryCache_${currentUser.id}`).then((cached) => {
        if (cached) { try { setSummaryMap(JSON.parse(cached)); setIsLoading(false); } catch (_) {} }
      }).catch(() => {});

      // FAST: load summaries for all AMs for instant rep list
      Promise.all(
        allowedAMs.map((amId) =>
          getDocs(collection(db, 'salesSummary', amId, 'reps'))
            .then((s) => s.docs.map((d) => ({ ...d.data(), _supId: amId } as Record<string, any>)))
            .catch(() => [] as Record<string, any>[]),
        ),
      ).then((allSums) => {
        const sm: Record<string, any> = {};
        allSums.flat().forEach((s) => { if (s.repName) sm[s.repName] = s; });
        if (Object.keys(sm).length > 0) {
          setSummaryMap(sm);
          AsyncStorage.setItem(`summaryCache_${currentUser.id}`, JSON.stringify(sm)).catch(() => {});
        }
        setIsLoading(false);
      });

      // Listen for salesData changes for all AMs → refresh summaries only (chunks loaded lazily)
      const unsub2 = onSnapshot(collection(db, 'salesData'), (snap) => {
        const relevantDocs = snap.docs.filter((d) => allowedAMs.includes(d.id));
        if (relevantDocs.length === 0) { setIsLoading(false); return; }
        const changed = relevantDocs.filter((d) => {
          const meta = d.data();
          const ver = `${meta?.chunkCount ?? 0}:${meta?.rowCount ?? 0}`;
          if (dataVerRef.current[d.id] === ver) return false;
          dataVerRef.current[d.id] = ver;
          return true;
        });
        if (changed.length === 0) return;
        // Refresh summaries only
        Promise.all(
          relevantDocs.map((d) =>
            getDocs(collection(db, 'salesSummary', d.id, 'reps'))
              .then((s) => s.docs.map((r) => ({ ...r.data(), _supId: d.id })))
              .catch(() => []),
          ),
        ).then((allSums) => {
          const sm: Record<string, any> = {};
          allSums.flat().forEach((s: any) => { if (s.repName) sm[s.repName] = s; });
          if (Object.keys(sm).length > 0) {
            setSummaryMap(sm);
            AsyncStorage.setItem(`summaryCache_${currentUser.id}`, JSON.stringify(sm)).catch(() => {});
          }
        });
        // NOTE: full chunks are loaded lazily when user drills into a specific AM
      });

      // Load uploadInfo for all AMs
      const unsub3 = onSnapshot(collection(db, 'uploadInfo'), (snap) => {
        const map: Record<string, UploadInfo> = {};
        snap.docs.filter((d) => allowedAMs.includes(d.id)).forEach((d) => { map[d.id] = d.data() as UploadInfo; });
        setUploadInfoMap(map);
      });

      // Load repTargets for all AMs
      const unsub4 = onSnapshot(collection(db, 'repTargets'), (snap) => {
        const map: Record<string, Record<string, any>> = {};
        snap.docs.filter((d) => allowedAMs.includes(d.id)).forEach((d) => { map[d.id] = d.data(); });
        setRepTargetMap(map);
      });

      return () => { unsub1(); unsub2(); unsub3(); unsub4(); };
    } else {
      const supId = isAreaManager ? currentUser.id : currentUser.supervisorId;
      if (!supId) {
        // supervisorId missing — try resolving from users list
        getDocs(collection(db, 'users')).then((usersSnap) => {
          const allUsers: any[] = usersSnap.docs.map((d) => d.data());
          const createdBy = currentUser.createdBy;
          if (createdBy) {
            const creator = allUsers.find((u: any) => u.id === createdBy);
            if (creator?.role === 'areaManager') {
              onSnapshot(doc(db, 'salesData', creator.id), async (snap) => {
                if (!snap.exists()) { setAllData([]); setIsLoading(false); return; }
                const meta = snap.data();
                let rows: SalesData[] = [];
                if (meta?.rows) {
                  rows = meta.rows;
                } else {
                  const chunkDocs = await Promise.all(
                    Array.from({ length: meta?.chunkCount || 0 }, (_, i) =>
                      getDoc(doc(db, 'salesData', creator.id, 'chunks', String(i)))
                    )
                  );
                  chunkDocs.forEach((c) => { if (c.exists()) rows.push(...(c.data()?.rows || [])); });
                }
                setAllData(applyFilter(rows));
                setIsLoading(false);
              });
              return;
            }
          }
          setAllData([]);
          setIsLoading(false);
        });
        return;
      }
      // FAST PATH: load summaries eagerly for instant rep list
      const unsubSumm = onSnapshot(collection(db, 'salesSummary', supId, 'reps'), (snap) => {
        const sm: Record<string, any> = {};
        snap.docs.forEach((d) => { const s = d.data(); if (s.repName) sm[s.repName] = s; });
        setSummaryMap(sm);
        setIsLoading(false);
      });
      // Load users for hierarchy (supervisor → reps grouping)
      const unsubUsers = onSnapshot(collection(db, 'users'), (snap) => {
        const um: Record<string, any> = {};
        snap.docs.forEach((d) => { const u = d.data(); um[u.id] = u; });
        setUserMap(um);
      });
      // BACKGROUND: load full chunks for rep detail drill-down
      const unsub = onSnapshot(doc(db, 'salesData', supId), async (snap) => {
        if (!snap.exists()) { setAllData([]); setIsLoading(false); return; }
        const meta = snap.data();
        const ver = `${meta?.chunkCount ?? 0}:${meta?.rowCount ?? 0}`;
        if (dataVerRef.current['main'] === ver) return;
        dataVerRef.current['main'] = ver;
        let rows: SalesData[] = [];
        if (meta?.rows) {
          rows = meta.rows;
        } else {
          const chunkDocs = await Promise.all(
            Array.from({ length: meta?.chunkCount || 0 }, (_, i) =>
              getDoc(doc(db, 'salesData', supId, 'chunks', String(i)))
            )
          );
          chunkDocs.forEach((c) => { if (c.exists()) rows.push(...(c.data()?.rows || [])); });
        }
        setAllData(applyFilter(rows));
      });
      const unsub2 = onSnapshot(doc(db, 'uploadInfo', supId), (snap) => {
        if (snap.exists()) setUploadInfo(snap.data() as UploadInfo);
      });
      const unsub3 = onSnapshot(doc(db, 'repTargets', supId), (snap) => {
        setRepTargets(snap.exists() ? (snap.data() || {}) : {});
      });
      return () => { unsubSumm(); unsub(); unsub2(); unsub3(); unsubUsers(); };
    }
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser || (!isSuperAdmin && !isRegionalManager && !isAreaManager)) return;
    const unsub = onSnapshot(collection(db, 'repLocations'), (snap) => {
      const loc: Record<string, any> = {};
      snap.docs.forEach((d) => { loc[d.id] = d.data(); });
      setRepLocations(loc);
    });
    return () => unsub();
  }, [currentUser?.id]);

  // Set correct initial view based on role (runs once when user loads)
  useEffect(() => {
    if (!currentUser || isInitViewSet.current) return;
    isInitViewSet.current = true;
    if (isSuperAdmin || isRegionalManager) setView('amList');
    else if (isAreaManager) setView('supervisorList');
    else if (isSupervisor) { setSelectedSupId(currentUser.id); setView('teamLeaderList'); }
  }, [currentUser?.id]);

  // ── Lazy chunk loading for superAdmin ──────────────────────────────────
  useEffect(() => {
    if (!isSuperAdmin) return;
    if (!selectedAMId) { setAllData([]); return; }
    let cancelled = false;
    setIsLoadingChunks(true);
    const load = async () => {
      try {
        const metaSnap = await getDoc(doc(db, 'salesData', selectedAMId));
        if (cancelled) return;
        const meta = metaSnap.data();
        const rows: SalesData[] = [];
        if (meta?.rows) {
          rows.push(...(meta.rows as SalesData[]).map((r) => ({ ...r, _supId: selectedAMId })));
        } else {
          const chunkDocs = await Promise.all(
            Array.from({ length: meta?.chunkCount || 0 }, (_, i) =>
              getDoc(doc(db, 'salesData', selectedAMId, 'chunks', String(i)))
            )
          );
          chunkDocs.forEach((c) => {
            if (c.exists()) rows.push(...(c.data()?.rows || []).map((r: any) => ({ ...r, _supId: selectedAMId })));
          });
        }
        if (!cancelled) setAllData(rows);
      } finally {
        if (!cancelled) setIsLoadingChunks(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [isSuperAdmin, selectedAMId]);

  // ── Lazy chunk loading for regionalManager ─────────────────────────────
  useEffect(() => {
    if (!isRegionalManager) return;
    if (!selectedAMId) { setAllData([]); return; }
    let cancelled = false;
    setIsLoadingChunks(true);
    const load = async () => {
      try {
        const metaSnap = await getDoc(doc(db, 'salesData', selectedAMId));
        if (cancelled) return;
        const meta = metaSnap.data();
        const rows: SalesData[] = [];
        if (meta?.rows) {
          rows.push(...(meta.rows as SalesData[]).map((r) => ({ ...r, _supId: selectedAMId })));
        } else {
          const chunkDocs = await Promise.all(
            Array.from({ length: meta?.chunkCount || 0 }, (_, i) =>
              getDoc(doc(db, 'salesData', selectedAMId, 'chunks', String(i)))
            )
          );
          chunkDocs.forEach((c) => {
            if (c.exists()) rows.push(...(c.data()?.rows || []).map((r: any) => ({ ...r, _supId: selectedAMId })));
          });
        }
        if (!cancelled) setAllData(rows);
      } finally {
        if (!cancelled) setIsLoadingChunks(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [isRegionalManager, selectedAMId]);

  const hasSummary = Object.keys(summaryMap).length > 0;
  const allowed = currentUser?.allowedReps || [];
  const reps: string[] = hasSummary
    ? Object.values(summaryMap)
        .filter((s) => {
          const ct: Record<string, number> = s.columnTotals || {};
          return Number(ct[salesCol] || 0) > 0;
        })
        .map((s) => s.repName as string)
        .filter((name) => {
          if (isSuperAdmin || isRegionalManager || isAreaManager || allowed.includes('*')) return true;
          return allowed.includes(name);
        })
    : Array.from(new Set(allData.map((d) => d.Rep).filter(Boolean))).filter((rep) => {
        const rows = allData.filter((d) => d.Rep === rep);
        const inc = rows.filter((r) => !isMaintenance(r, settings) && !isExcluded(r, settings));
        return inc.reduce((a, r) => a + Number(r[salesCol] || 0), 0) > 0;
      });
  // Filter reps: first by supervisor, then by team leader (if selected)
  const supFilteredReps: string[] = (() => {
    if (!selectedSupId) return reps;
    const supUser = userMap[selectedSupId];
    if (!supUser || supUser.allowedReps?.includes('*')) return reps;
    const allowedSet = new Set<string>(supUser.allowedReps || []);
    return reps.filter((r) => allowedSet.has(r));
  })();
  const tlFilteredReps: string[] = (() => {
    if (!selectedTeamLeaderId) return supFilteredReps;
    const tlUser = userMap[selectedTeamLeaderId];
    if (!tlUser || tlUser.allowedReps?.includes('*')) return supFilteredReps;
    const allowedSet = new Set<string>(tlUser.allowedReps || []);
    return supFilteredReps.filter((r) => allowedSet.has(r));
  })();
  const filteredReps = search.trim() ? tlFilteredReps.filter((r) => r.toLowerCase().includes(search.toLowerCase())) : tlFilteredReps;

  const getSalesVal = (row: SalesData) => {
    const col = settings.columns.find((c) => c.id === settings.noSalesColumnId);
    return col ? evaluateColumnValue(col, row) : Number(row['مبيعات متوقعه'] || 0);
  };
  const getAirtimeVal = (row: SalesData) => {
    const col = settings.columns.find((c) => c.id === settings.noAirtimeColumnId);
    return col ? evaluateColumnValue(col, row) : Number(row['متوقع'] || 0);
  };

  // ── rep-level data ──
  const repRows = allData.filter((d) => d.Rep === selectedRep);
  // maintenance is ALWAYS tracked separately and excluded from all calculations
  const maintenanceRows = repRows.filter((r) => isMaintenance(r, settings));
  // custom exclusions (by name / column condition) — also removed from calcs
  const customExcludedRows = repRows.filter((r) => !isMaintenance(r, settings) && isExcluded(r, settings));
  // includedRows = active rows that count in every calculation
  const includedRows = repRows.filter((r) => !isMaintenance(r, settings) && !isExcluded(r, settings));

  // noLogin = all excluded non-maintenance devices
  const noLoginRows = customExcludedRows;
  const activeRows = includedRows;

  const goodRows = activeRows.filter((r) => getSalesVal(r) >= settings.minSalesThreshold && getAirtimeVal(r) >= settings.minAirtimeThreshold);
  const monitorRows = activeRows.filter((r) => {
    const sOk = getSalesVal(r) >= settings.minSalesThreshold;
    const aOk = getAirtimeVal(r) >= settings.minAirtimeThreshold;
    return (sOk || aOk) && !(sOk && aOk);
  });
  const interveneRows = activeRows.filter((r) => getSalesVal(r) < settings.minSalesThreshold && getAirtimeVal(r) < settings.minAirtimeThreshold);
  const noSalesRows = activeRows.filter((r) => getSalesVal(r) < settings.minSalesThreshold);
  const noAirtimeRows = activeRows.filter((r) => getAirtimeVal(r) < settings.minAirtimeThreshold);
  const cashRiskCols = settings.cashRiskColumns || DEFAULT_CASH_RISK_COLS;
  const cashRiskRows = includedRows.filter((r) => getCashRisk(r, cashRiskCols) > (settings.cashRiskThreshold ?? 5000));

  const b2bCols = getB2BCols(settings);

  // ── totals (maintenance + customExcluded never counted in any total) ──
  const totalSalesRaw = includedRows.reduce((a, r) => a + Number(r[salesCol] || 0), 0);
  const totalAirtimeRaw = includedRows.reduce((a, r) => a + Number(r[airtimeCol] || 0), 0);
  const totalB2B = includedRows.reduce((a, r) => a + computeB2B(r, b2bCols), 0);
  const totalB2C = totalSalesRaw - totalAirtimeRaw - totalB2B;

  // ── service details — maintenance excluded from every service column ──
  const serviceDetails = salesStatsColumns.map((col) => {
    const achieved = includedRows.reduce((a, r) => a + evaluateColumnValue(col, r), 0);
    const threshold = col.monthlyTarget ?? 0;
    const arrow: 'up' | 'down' | null = threshold > 0 ? (achieved >= threshold ? 'up' : 'down') : null;
    return { label: col.label, achieved, threshold, arrow, color: col.color || '#0891B2', id: col.id };
  }).filter((s) => s.achieved > 0 || s.threshold > 0);

  // ── extra sales-stats columns added by superAdmin (not built-in 4) ──
  const BUILTIN_STAT_IDS = new Set(['sales', 'airtime', 'b2b', 'b2c', 'expectedSales', 'expectedAirtime']);
  const extraStatsDetails = visibleColumns
    .filter((col) => !col.showInSalesStats && !BUILTIN_STAT_IDS.has(col.id))
    .map((col) => {
      const achieved = includedRows.reduce((a, r) => a + evaluateColumnValue(col, r), 0);
      const threshold = col.monthlyTarget ?? 0;
      const arrow: 'up' | 'down' | null = threshold > 0 ? (achieved >= threshold ? 'up' : 'down') : null;
      return { label: col.label, achieved, threshold, arrow, color: col.color || '#1A56DB', id: col.id };
    }).filter((s) => s.achieved > 0 || s.threshold > 0);

  const repKey = selectedRep.replace(/[.#$\[\]\/]/g, '_');

  // للـ superAdmin: اشتق _supId من أول صف للمندوب المختار
  const repSupId: string = (repRows[0] as any)?._supId ?? '';

  // repTarget: للمشرف من repTargets المحلية، للـ superAdmin/regionalManager من repTargetMap
  const repTarget = (isSuperAdmin || isRegionalManager)
    ? (repTargetMap[repSupId]?.[repKey] ?? null)
    : (repTargets[repKey] ?? null);

  const effectiveUploadInfo: UploadInfo | null = (isSuperAdmin || isRegionalManager)
    ? (uploadInfoMap[repSupId] ?? null)
    : uploadInfo;

  const openMerchantList = (type: MerchantListType, title: string) => {
    setMerchantListType(type);
    setMerchantListTitle(title);
    setView('merchantList');
    setSearch('');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const getMerchantList = (): SalesData[] => {
    const map: Record<MerchantListType, SalesData[]> = {
      good: goodRows, monitor: monitorRows, intervene: interveneRows, all: includedRows,
      maintenance: maintenanceRows, noLogin: noLoginRows, noSales: noSalesRows,
      noAirtime: noAirtimeRows, cashRisk: cashRiskRows, excluded: customExcludedRows,
    };
    const rows = map[merchantListType] || [];
    if (!search.trim()) return rows;
    const q = search.toLowerCase();
    return rows.filter((r) => r.CenterName?.toLowerCase().includes(q) || r.ID?.toLowerCase().includes(q));
  };

  const homeView: ViewState = (isSuperAdmin || isRegionalManager) ? 'amList' : isAreaManager ? 'supervisorList' : isSupervisor ? 'teamLeaderList' : 'repList';
  homeViewRef.current = homeView;

  const goBack = () => {
    if (view === 'merchantList') { setView('repDetail'); setSearch(''); }
    else if (view === 'repDetail') { setView('repList'); setSearch(''); setSelectedRep(''); }
    else if (view === 'repList') {
      setSearch(''); setSelectedRep(''); setSelectedTeamLeaderId(''); setSelectedSupId('');
      if (selectedAMId) { setView('amDetail'); }
      else if (isSupervisor) { setView('teamLeaderList'); }
    }
    else if (view === 'amDetail') {
      setSearch(''); setSelectedAMId(''); setView('amList');
    }
    else if (view === 'teamLeaderList') {
      setSearch(''); setSelectedTeamLeaderId('');
      if (isSuperAdmin || isRegionalManager || isAreaManager) { setView('supervisorList'); setSelectedSupId(''); }
    }
    else if (view === 'supervisorList') {
      setSearch(''); setSelectedSupId('');
      if (isSuperAdmin || isRegionalManager) { setView('amList'); setSelectedAMId(''); }
    }
  };

  const selectedAMUser = supervisorMap[selectedAMId] || userMap[selectedAMId];
  const selectedSupUser = userMap[selectedSupId];
  const selectedTLUser = userMap[selectedTeamLeaderId];
  const headerTitle =
    view === 'amList' ? 'مديرو المناطق' :
    view === 'amDetail' ? (selectedAMUser ? `فريق: ${selectedAMUser.displayName || selectedAMUser.username}` : 'الفريق') :
    view === 'supervisorList' ? (selectedAMUser ? `مشرفو: ${selectedAMUser.displayName || selectedAMUser.username}` : 'المشرفون') :
    view === 'teamLeaderList' ? (selectedSupUser ? `تيم ليدر: ${selectedSupUser.displayName || selectedSupUser.username}` : 'التيم ليدر') :
    view === 'repList' ? (selectedTLUser ? `مناديب: ${selectedTLUser.displayName || selectedTLUser.username}` : selectedSupUser ? `مناديب: ${selectedSupUser.displayName || selectedSupUser.username}` : 'المناديب') :
    view === 'repDetail' ? selectedRep :
    merchantListTitle;
  const showSearch = view === 'amList' || view === 'amDetail' || view === 'supervisorList' || view === 'teamLeaderList' || view === 'repList' || view === 'merchantList';

  return (
    <View style={[s.root, { backgroundColor: theme.background }]}>
      {/* ── Header ── */}
      <View style={[s.header, { paddingTop: insets.top + webTop + 10, backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <View style={s.headerRow}>
          {view !== homeView && (
            <TouchableOpacity onPress={goBack} style={[s.backBtn, { backgroundColor: theme.background }]}>
              <Feather name="arrow-right" size={20} color={theme.text} />
            </TouchableOpacity>
          )}
          <Text style={[s.headerTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>{headerTitle}</Text>
          {view !== homeView && <View style={{ width: 36 }} />}
        </View>
        {showSearch && (
          <View style={[s.searchWrap, { backgroundColor: theme.background, borderColor: theme.border }]}>
            <Feather name="search" size={16} color={theme.textTertiary} />
            <TextInput
              style={[s.searchInput, { color: theme.text, fontFamily: 'Inter_400Regular' }]}
              placeholder={
              view === 'amList' ? 'بحث عن مدير منطقة...' :
              view === 'amDetail' ? 'بحث عن مشرف أو تيم ليدر أو مندوب...' :
              view === 'supervisorList' ? 'بحث عن مشرف...' :
              view === 'teamLeaderList' ? 'بحث عن تيم ليدر أو مندوب...' :
              view === 'repList' ? 'بحث عن مندوب...' :
              'بحث عن اسم التاجر أو ID...'
            }
              placeholderTextColor={theme.textTertiary}
              value={search} onChangeText={setSearch} textAlign="right"
            />
            {search.length > 0 && <TouchableOpacity onPress={() => setSearch('')}><Feather name="x" size={16} color={theme.textTertiary} /></TouchableOpacity>}
          </View>
        )}
        {view === 'repDetail' && effectiveUploadInfo && (
          <View style={[s.uploadBadge, { backgroundColor: theme.primaryLight }]}>
            <Feather name="calendar" size={12} color={theme.primary} />
            <Text style={[s.uploadBadgeTxt, { color: theme.primary, fontFamily: 'Inter_500Medium' }]}>
              تقرير ليوم {effectiveUploadInfo.currentDay} — {effectiveUploadInfo.monthLabel}
            </Text>
          </View>
        )}
      </View>

      {/* ── Views ── */}
      {/* ── Area Manager List (superAdmin / RM) ── */}
      {view === 'amList' && (
        <AMListView
          supervisorMap={supervisorMap}
          summaryMap={summaryMap}
          uploadInfoMap={uploadInfoMap}
          repTargetMap={repTargetMap}
          userMap={userMap}
          search={search}
          theme={theme}
          onSelectAM={(amId: string) => { setSelectedAMId(amId); setSearch(''); setView('amDetail'); }}
          isLoading={isLoading}
        />
      )}
      {/* ── AM Detail: flat list of supervisors + TLs + unassigned reps ── */}
      {view === 'amDetail' && (
        <AMDetailView
          selectedAMId={selectedAMId}
          userMap={userMap}
          summaryMap={summaryMap}
          search={search}
          theme={theme}
          onSelectSup={(supId: string) => { setSelectedSupId(supId); setSelectedTeamLeaderId(''); setSearch(''); setView('repList'); }}
          onSelectTL={(tlId: string) => { setSelectedTeamLeaderId(tlId); setSelectedSupId(''); setSearch(''); setView('repList'); }}
          onSelectRep={(repName: string) => { setSelectedRep(repName); setSearch(''); setView('repDetail'); }}
          isLoading={isLoading}
        />
      )}
      {/* ── Supervisor List (areaManager home only) ── */}
      {view === 'supervisorList' && (
        <SupervisorListView
          effectiveAMId={selectedAMId || (isAreaManager && currentUser ? currentUser.id : '')}
          userMap={userMap}
          summaryMap={summaryMap}
          search={search}
          theme={theme}
          onSelectSup={(supId: string) => { setSelectedSupId(supId); setSearch(''); setView('teamLeaderList'); }}
          onSelectRep={(repName: string) => { setSelectedRep(repName); setSearch(''); setView('repDetail'); }}
          isLoading={isLoading}
        />
      )}
      {/* ── Team Leader List (after selecting supervisor) ── */}
      {view === 'teamLeaderList' && (
        <TeamLeaderListView
          selectedSupId={selectedSupId || (isSupervisor && currentUser ? currentUser.id : '')}
          userMap={userMap}
          summaryMap={summaryMap}
          search={search}
          theme={theme}
          onSelectTL={(tlId: string) => { setSelectedTeamLeaderId(tlId); setSearch(''); setView('repList'); }}
          onSelectRep={(repName: string) => { setSelectedRep(repName); setSearch(''); setView('repDetail'); }}
          isLoading={isLoading}
        />
      )}
      {view === 'repList' && isLoading && (
        <View style={[s.loadingWrap]}>
          <ActivityIndicator size="large" color={theme.primary} />
          <Text style={[s.loadingTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>جارٍ تحميل بيانات المناديب...</Text>
        </View>
      )}
      {view === 'repList' && !isLoading && (
        <RepListView
          reps={filteredReps} allData={allData} summaryMap={summaryMap} settings={settings} theme={theme}
          insets={insets} refreshing={refreshing}
          isSuperAdmin={isSuperAdmin} supervisorMap={supervisorMap}
          repLocations={repLocations}
          onRefresh={() => { setRefreshing(true); setTimeout(() => setRefreshing(false), 800); }}
          onRepPress={(rep: string) => { setSelectedRep(rep); setView('repDetail'); setSearch(''); Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); }}
          getSalesVal={getSalesVal} getAirtimeVal={getAirtimeVal}
        />
      )}
      {view === 'repDetail' && isLoadingChunks && (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.25)', zIndex: 50, justifyContent: 'center', alignItems: 'center' }}>
          <View style={{ backgroundColor: theme.surface, borderRadius: 16, padding: 24, alignItems: 'center', gap: 12, borderWidth: 1, borderColor: theme.border }}>
            <ActivityIndicator size="large" color={theme.primary} />
            <Text style={{ color: theme.text, fontFamily: 'Inter_500Medium', fontSize: 14 }}>جاري تحميل بيانات المندوب...</Text>
          </View>
        </View>
      )}
      {view === 'repDetail' && (
        <ErrorBoundary key={selectedRep}>
          <RepDetailView
            selectedRep={selectedRep}
            goodRows={goodRows} monitorRows={monitorRows} interveneRows={interveneRows}
            allRows={includedRows} maintenanceRows={maintenanceRows} noLoginRows={noLoginRows}
            noSalesRows={noSalesRows} noAirtimeRows={noAirtimeRows} cashRiskRows={cashRiskRows}
            excludedRows={customExcludedRows}
            totalSalesRaw={totalSalesRaw} totalAirtimeRaw={totalAirtimeRaw} totalB2B={totalB2B} totalB2C={totalB2C}
            serviceDetails={serviceDetails} extraStatsDetails={extraStatsDetails} settings={settings} theme={theme}
            insets={insets} onOpenList={openMerchantList} uploadInfo={effectiveUploadInfo}
            repTarget={repTarget}
          />
        </ErrorBoundary>
      )}
      {view === 'merchantList' && (
        <MerchantListView
          rows={getMerchantList()} listType={merchantListType} settings={settings}
          theme={theme} insets={insets} refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); setTimeout(() => setRefreshing(false), 800); }}
          getSalesVal={getSalesVal} getAirtimeVal={getAirtimeVal}
        />
      )}
    </View>
  );
}

// ══════════════════════════════════════════
//  REP LIST
// ══════════════════════════════════════════
const CARD_GRADS: [string, string][] = [
  ['#1A56DB', '#3B82F6'], ['#059669', '#10B981'], ['#7C3AED', '#A78BFA'],
  ['#D97706', '#F59E0B'], ['#DC2626', '#F87171'], ['#0891B2', '#22D3EE'],
];

function RepListView({ reps, allData, summaryMap, settings, theme, insets, refreshing, onRefresh, onRepPress, getSalesVal, getAirtimeVal, isSuperAdmin, supervisorMap, repLocations }: any) {
  const hasSumMap = summaryMap && Object.keys(summaryMap).length > 0;
  // Build repToSup map (rep name → supervisorId) from summaryMap first, then allData
  const repToSup: Record<string, string> = {};
  if (hasSumMap) {
    Object.values(summaryMap as Record<string, any>).forEach((s: any) => { if (s.repName && s._supId) repToSup[s.repName] = s._supId; });
  } else {
    allData.forEach((d: SalesData) => { if (d.Rep && d._supId) repToSup[d.Rep] = d._supId; });
  }
  // Build location map: displayName (case-insensitive) → location entry
  const locByName: Record<string, any> = {};
  Object.values(repLocations || {}).forEach((loc: any) => {
    if (loc?.displayName) locByName[loc.displayName.trim().toLowerCase()] = loc;
    if (loc?.username) locByName[loc.username.trim().toLowerCase()] = loc;
  });

  // Build flat list with supervisor header items interspersed (superAdmin only)
  type ListItem = { type: 'rep'; name: string; globalIndex: number } | { type: 'header'; supId: string; supName: string; supCode: string; repCount: number };
  let flatItems: ListItem[];
  if (isSuperAdmin && Object.keys(supervisorMap).length > 0) {
    const grouped: Record<string, string[]> = {};
    reps.forEach((rep: string) => {
      const sid = repToSup[rep] || '__unknown__';
      if (!grouped[sid]) grouped[sid] = [];
      grouped[sid].push(rep);
    });
    flatItems = [];
    let gi = 0;
    Object.entries(grouped).forEach(([sid, supReps]) => {
      const sup = supervisorMap[sid];
      flatItems.push({ type: 'header', supId: sid, supName: sup?.displayName || sup?.username || 'مشرف غير معروف', supCode: sup?.username || sid, repCount: supReps.length });
      supReps.forEach((rep) => { flatItems.push({ type: 'rep', name: rep, globalIndex: gi++ }); });
    });
    // handle reps with no known supId
    if (grouped['__unknown__']) { /* already added above */ }
  } else {
    flatItems = reps.map((rep: string, i: number) => ({ type: 'rep' as const, name: rep, globalIndex: i }));
  }

  return (
    <FlatList
      data={flatItems}
      keyExtractor={(item) => item.type === 'header' ? `hdr-${item.supId}` : item.name}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: insets.bottom + 84 + 16, gap: 12 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.primary} />}
      ListEmptyComponent={
        <View style={s.center}>
          <Feather name="users" size={48} color={theme.textTertiary} />
          <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد مناديب — ارفع ملف البيانات أولاً</Text>
        </View>
      }
      renderItem={({ item: flatItem }) => {
        if (flatItem.type === 'header') {
          return null;
        }
        const rep = flatItem.name;
        const index = flatItem.globalIndex;
        const repLoc = locByName[rep.trim().toLowerCase()];
        const sum = hasSumMap ? (summaryMap as Record<string, any>)[rep] : null;
        // Use pre-computed summary for instant rendering, fallback to allData computation
        let maintenance: number, good: number, intervene: number, noLogin: number;
        let totalSales: number, totalAirtime: number, totalB2B: number, totalB2C: number;
        let deviceCount: number;
        const b2bColsRep = getB2BCols(settings);
        const salesColRep = getSalesCol(settings);
        const airtimeColRep = getAirtimeCol(settings);
        if (sum) {
          const ct: Record<string, number> = sum.columnTotals || {};
          maintenance = sum.maintenanceCount || 0;
          good = sum.goodCount || 0;
          intervene = sum.interveneCount ?? sum.lowSalesCount ?? 0;
          noLogin = sum.noLoginCount || 0;
          totalSales = Number(ct[salesColRep] || 0);
          totalAirtime = Number(ct[airtimeColRep] || 0);
          totalB2B = computeB2BFromTotals(ct, b2bColsRep);
          totalB2C = totalSales - totalAirtime - totalB2B;
          deviceCount = sum.merchantCount || 0;
        } else {
          const repRows = allData.filter((d: SalesData) => d.Rep === rep);
          const includedR = repRows.filter((r: SalesData) => !isMaintenance(r, settings) && !isExcluded(r, settings));
          const activeR = includedR;
          maintenance = repRows.filter((r: SalesData) => isMaintenance(r, settings)).length;
          good = activeR.filter((r: SalesData) => getSalesVal(r) >= settings.minSalesThreshold && getAirtimeVal(r) >= settings.minAirtimeThreshold).length;
          intervene = activeR.filter((r: SalesData) => getSalesVal(r) < settings.minSalesThreshold && getAirtimeVal(r) < settings.minAirtimeThreshold).length;
          noLogin = repRows.filter((r: SalesData) => !isMaintenance(r, settings) && isExcluded(r, settings)).length;
          totalSales = includedR.reduce((a: number, r: SalesData) => a + Number(r[salesColRep] || 0), 0);
          totalAirtime = includedR.reduce((a: number, r: SalesData) => a + Number(r[airtimeColRep] || 0), 0);
          totalB2B = includedR.reduce((a: number, r: SalesData) => a + computeB2B(r, b2bColsRep), 0);
          totalB2C = totalSales - totalAirtime - totalB2B;
          deviceCount = repRows.length;
        }
        const grad = CARD_GRADS[index % CARD_GRADS.length];

        return (
          <TouchableOpacity style={[s.repCard, { backgroundColor: theme.surface }]} onPress={() => onRepPress(rep)} activeOpacity={0.75}>
            {/* ── Top accent bar ── */}
            <View style={[s.repCardAccent, { backgroundColor: grad[0] }]} />

            <View style={s.repCardBody}>
              {/* ── Header row ── */}
              <View style={s.repCardHeader}>
                <LinearGradient colors={grad} style={s.repAvatar}>
                  <Text style={[s.repAvatarTxt, { fontFamily: 'Inter_700Bold' }]}>{rep.charAt(0)}</Text>
                </LinearGradient>
                <View style={{ flex: 1 }}>
                  <Text style={[s.repName, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>{rep}</Text>
                  {repLoc ? (
                    <TouchableOpacity
                      style={s.locBadge}
                      onPress={() => {
                        const coords = `${repLoc.lat.toFixed(6)},${repLoc.lng.toFixed(6)}`;
                        Clipboard.setStringAsync(coords);
                        if (Platform.OS === 'android') ToastAndroid.show('✓ تم نسخ الإحداثيات', ToastAndroid.SHORT);
                        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      }}
                      activeOpacity={0.7}
                    >
                      <Feather name="map-pin" size={10} color="#059669" />
                      <Text style={[s.locTxt, { fontFamily: 'Inter_500Medium' }]}>
                        {`${repLoc.lat.toFixed(6)},${repLoc.lng.toFixed(6)}`}
                      </Text>
                      <Feather name="copy" size={10} color="#059669" />
                    </TouchableOpacity>
                  ) : null}
                  <View style={s.repDeviceRow}>
                    <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                      <Feather name="smartphone" size={11} color={grad[0]} />
                      <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{deviceCount} جهاز</Text>
                    </View>
                    {good > 0 && <SmBadge icon="check-circle" count={good} label="جيد" bg="#ECFDF5" color="#059669" />}
                    {intervene > 0 && <SmBadge icon="alert-circle" count={intervene} label="مطلوب سحبها" bg="#FEF2F2" color="#DC2626" />}
                    {maintenance > 0 && <SmBadge icon="tool" count={maintenance} label="صيانة" bg="#F3E8FF" color="#7C3AED" />}
                    {noLogin > 0 && <SmBadge icon="wifi-off" count={noLogin} label="غير نشط" bg="#F3F4F6" color="#6B7280" />}
                  </View>
                </View>
                <Feather name="arrow-left" size={16} color={theme.textTertiary} />
              </View>

              {/* ── Divider ── */}
              <View style={[s.repDivider, { backgroundColor: theme.border }]} />

              {/* ── Stats row ── */}
              <View style={s.repStatsRow}>
                <RepStatCell label="المبيعات" value={totalSales} color="#1A56DB" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="الإير تايم" value={totalAirtime} color="#059669" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="B2B" value={totalB2B} color="#7C3AED" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="B2C" value={totalB2C} color="#D97706" theme={theme} />
              </View>
            </View>
          </TouchableOpacity>
        );
      }}
    />
  );
}

function RepStatCell({ label, value, color, theme }: any) {
  return (
    <View style={s.repStatCell}>
      <Text style={[s.repStatVal, { color, fontFamily: 'Inter_700Bold' }]} numberOfLines={1} adjustsFontSizeToFit>
        {fmt(value)}
      </Text>
      <Text style={[s.repStatLbl, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>{label}</Text>
    </View>
  );
}

// ══════════════════════════════════════════
//  REP DETAIL
// ══════════════════════════════════════════
function RepDetailView({
  selectedRep, goodRows, monitorRows, interveneRows, allRows,
  maintenanceRows, noLoginRows, noSalesRows, noAirtimeRows, cashRiskRows, excludedRows,
  totalSalesRaw, totalAirtimeRaw, totalB2B, totalB2C,
  serviceDetails, extraStatsDetails, settings, theme, insets, onOpenList, uploadInfo, repTarget,
}: any) {
  const cashRiskEnabled = settings.cashRiskEnabled;
  const cashRiskThreshold = settings.cashRiskThreshold ?? 5000;

  const total = allRows.length;

  return (
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: insets.bottom + 84 + 24, gap: 0 }}>

      {/* ══ ملخص الأداء: 3 كروت جنب بعض ══ */}
      <SectionHeader title="ملخص الأداء" theme={theme} icon="activity" iconColor="#1A56DB" />
      <View style={s.perfRow}>
        <PerfMini
          icon="check-circle" label="أداء جيد"
          count={goodRows.length} total={total}
          grad={['#059669', '#10B981']} theme={theme}
          onPress={() => onOpenList('good', 'أداء جيد')}
        />
        <PerfMini
          icon="eye" label="تحتاج متابعه"
          count={monitorRows.length} total={total}
          grad={['#D97706', '#F59E0B']} theme={theme}
          onPress={() => onOpenList('monitor', 'تحتاج متابعه')}
        />
        <PerfMini
          icon="alert-circle" label="مطلوب سحبها"
          count={interveneRows.length} total={total}
          grad={['#DC2626', '#F87171']} theme={theme}
          onPress={() => onOpenList('intervene', 'مطلوب سحبها')}
        />
      </View>

      {/* ══ التفاصيل العامة ══ */}
      <SectionHeader title="التفاصيل العامة" theme={theme} icon="grid" iconColor="#7C3AED" />
      <View style={s.statGrid}>
        <StatTile label="إجمالي الأجهزة" value={total} icon="smartphone" color="#1A56DB" bg="#EBF0FF" theme={theme} onPress={() => onOpenList('all', 'إجمالي الأجهزة')} total={total} arrow={null} />
        {maintenanceRows.length > 0 && (
          <StatTile label="في الصيانة" value={maintenanceRows.length} icon="tool" color="#7C3AED" bg="#F3E8FF" theme={theme} onPress={() => onOpenList('maintenance', 'أجهزة في الصيانة')} total={total + maintenanceRows.length} arrow={null} />
        )}
        {noLoginRows.length > 0 && (
          <StatTile label="لم تسجل دخول" value={noLoginRows.length} icon="wifi-off" color="#6B7280" bg="#F3F4F6" theme={theme} onPress={() => onOpenList('noLogin', 'لم تسجل دخول')} total={total} arrow="down" arrowColor="#DC2626" />
        )}
        {noSalesRows.length > 0 && (
          <StatTile label="لم تحقق المبيعات" value={noSalesRows.length} icon="trending-down" color="#DC2626" bg="#FEF2F2" theme={theme} onPress={() => onOpenList('noSales', 'لم تحقق المبيعات')} total={total} arrow="down" arrowColor="#DC2626" />
        )}
        {noAirtimeRows.length > 0 && (
          <StatTile label="لم تحقق الإير تايم" value={noAirtimeRows.length} icon="wifi" color="#D97706" bg="#FFFBEB" theme={theme} onPress={() => onOpenList('noAirtime', 'لم تحقق الإير تايم')} total={total} arrow="down" arrowColor="#D97706" />
        )}
        {cashRiskEnabled && cashRiskRows.length > 0 && (
          <StatTile label="كاش ريسك" value={cashRiskRows.length} icon="alert-triangle" color="#DB2777" bg="#FFF1F5" theme={theme} onPress={() => onOpenList('cashRisk', 'كاش ريسك')} total={total} arrow="down" arrowColor="#DB2777" subLabel={`> ${fmt(cashRiskThreshold)}`} />
        )}
      </View>

      {/* ══ إحصائيات المبيعات ══ */}
        {settings.showSalesStatsSection !== false && (
          <>
            <SectionHeader title="إحصائيات المبيعات" theme={theme} icon="bar-chart-2" iconColor="#059669" />
            <View style={s.mainStatsGrid}>
              {settings.columns.find((c: {id: string}) => c.id === 'sales')?.isVisible !== false && (
                <MainStatCard label="المبيعات" value={totalSalesRaw} color="#1A56DB" grad={['#1A56DB', '#3B82F6']} theme={theme}
                  minThreshold={settings.totalSalesTarget ?? 0} repTargetVal={repTarget?.sales ?? 0} uploadInfo={uploadInfo} />
              )}
              {settings.columns.find((c: {id: string}) => c.id === 'airtime')?.isVisible !== false && (
                <MainStatCard label="الإير تايم" value={totalAirtimeRaw} color="#059669" grad={['#059669', '#10B981']} theme={theme}
                  minThreshold={settings.totalAirtimeTarget ?? 0} repTargetVal={repTarget?.airtime ?? 0} uploadInfo={uploadInfo} />
              )}
              {settings.columns.find((c: {id: string}) => c.id === 'b2b')?.isVisible !== false && (
                <MainStatCard label="B2B" value={totalB2B} color="#7C3AED" grad={['#7C3AED', '#A78BFA']} theme={theme}
                  minThreshold={settings.totalB2BTarget ?? 0} repTargetVal={repTarget?.b2b ?? 0} uploadInfo={uploadInfo} />
              )}
              {settings.columns.find((c: {id: string}) => c.id === 'b2c')?.isVisible !== false && (
                <MainStatCard label="B2C" value={totalB2C} color="#D97706" grad={['#D97706', '#F59E0B']} theme={theme}
                  minThreshold={settings.totalB2CTarget ?? 0} repTargetVal={repTarget?.b2c ?? 0} uploadInfo={uploadInfo} />
              )}
            </View>

            {/* ══ أعمدة إحصائيات إضافية (مخصصة من الإعدادات) ══ */}
            {extraStatsDetails && extraStatsDetails.length > 0 && (
              <View style={s.serviceGrid}>
                {extraStatsDetails.map((sv: any) => (
                  <ServiceCard key={sv.id} item={sv} theme={theme} />
                ))}
              </View>
            )}
          </>
        )}

      {/* ══ تفاصيل الخدمات ══ */}
      {settings.showServiceDetailsSection !== false && serviceDetails.length > 0 && (
        <>
          <SectionHeader title="تفاصيل الخدمات" theme={theme} icon="layers" iconColor="#0891B2" />
          <View style={s.serviceGrid}>
            {serviceDetails.map((sv: any) => (
              <ServiceCard key={sv.id} item={sv} theme={theme} />
            ))}
          </View>
        </>
      )}
    </ScrollView>
  );
}

// ══════════════════════════════════════════
//  AM LIST VIEW (superAdmin / RM home)
// ══════════════════════════════════════════
function AMListView({ supervisorMap, summaryMap, search, theme, onSelectAM, isLoading }: any) {
  const { settings: s2 } = useReportSettings();
  const b2bCols = getB2BCols(s2);
  const salesColAM = getSalesCol(s2);
  const airtimeColAM = getAirtimeCol(s2);
  const ams: any[] = Object.values(supervisorMap as Record<string, any>);
  const sq = search.trim().toLowerCase();
  const filtered = sq ? ams.filter((am: any) => (am.displayName || am.username || '').toLowerCase().includes(sq)) : ams;

  if (isLoading) {
    return (
      <View style={s.loadingWrap}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={[s.loadingTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>جارٍ تحميل بيانات مديرو المناطق...</Text>
      </View>
    );
  }

  return (
    <FlatList
      data={filtered}
      keyExtractor={(am: any) => am.id}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 120, gap: 12 }}
      showsVerticalScrollIndicator={false}
      ListEmptyComponent={
        <View style={s.center}>
          <Feather name="users" size={48} color={theme.textTertiary} />
          <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد مديرو مناطق</Text>
        </View>
      }
      renderItem={({ item: am, index }) => {
        const grad = CARD_GRADS[index % CARD_GRADS.length];
        // All reps belonging to this AM (for device/status counts)
        const allAmEntries: any[] = Object.values(summaryMap as Record<string, any>).filter(
          (s: any) => s._supId === am.id
        );
        // Only reps with non-zero sales (for financial totals and rep count)
        const amEntries: any[] = allAmEntries.filter(
          (s: any) => Number(s.columnTotals?.[salesColAM] || 0) > 0
        );
        const totalSales = amEntries.reduce((a: number, s: any) => a + Number(s.columnTotals?.[salesColAM] || 0), 0);
        const totalAirtime = amEntries.reduce((a: number, s: any) => a + Number(s.columnTotals?.[airtimeColAM] || 0), 0);
        const totalB2B = amEntries.reduce((a: number, s: any) => a + computeB2BFromTotals(s.columnTotals || {}, b2bCols), 0);
        const totalB2C = totalSales - totalAirtime - totalB2B;
        const repCount = amEntries.length;
        const amDevices = allAmEntries.reduce((a: number, s: any) => a + (s.merchantCount || 0), 0);
        const amGood = allAmEntries.reduce((a: number, s: any) => a + (s.goodCount || 0), 0);
        const amIntervene = allAmEntries.reduce((a: number, s: any) => a + (s.interveneCount ?? s.lowSalesCount ?? 0), 0);
        const amMaintenance = allAmEntries.reduce((a: number, s: any) => a + (s.maintenanceCount || 0), 0);
        const amNoLogin = allAmEntries.reduce((a: number, s: any) => a + (s.noLoginCount || 0), 0);

        return (
          <TouchableOpacity style={[s.repCard, { backgroundColor: theme.surface }]} onPress={() => onSelectAM(am.id)} activeOpacity={0.75}>
            <View style={[s.repCardAccent, { backgroundColor: grad[0] }]} />
            <View style={s.repCardBody}>
              <View style={s.repCardHeader}>
                <LinearGradient colors={grad} style={s.repAvatar}>
                  <Text style={[s.repAvatarTxt, { fontFamily: 'Inter_700Bold' }]}>{(am.displayName || am.username || '?').charAt(0)}</Text>
                </LinearGradient>
                <View style={{ flex: 1 }}>
                  <RolePill role="areaManager" />
                  <Text style={[s.repName, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>{am.displayName || am.username}</Text>
                  <View style={s.repDeviceRow}>
                    <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                      <Feather name="users" size={11} color={grad[0]} />
                      <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{repCount} مندوب</Text>
                    </View>
                    <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                      <Feather name="smartphone" size={11} color={grad[0]} />
                      <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{amDevices} جهاز</Text>
                    </View>
                    {amGood > 0 && <SmBadge icon="check-circle" count={amGood} label="جيد" bg="#ECFDF5" color="#059669" />}
                    {amIntervene > 0 && <SmBadge icon="alert-circle" count={amIntervene} label="مطلوب سحبها" bg="#FEF2F2" color="#DC2626" />}
                    {amMaintenance > 0 && <SmBadge icon="tool" count={amMaintenance} label="صيانة" bg="#F3E8FF" color="#7C3AED" />}
                    {amNoLogin > 0 && <SmBadge icon="wifi-off" count={amNoLogin} label="غير نشط" bg="#F3F4F6" color="#6B7280" />}
                  </View>
                </View>
                <Feather name="arrow-left" size={16} color={theme.textTertiary} />
              </View>
              <View style={[s.repDivider, { backgroundColor: theme.border }]} />
              <View style={s.repStatsRow}>
                <RepStatCell label="المبيعات" value={totalSales} color="#1A56DB" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="الإير تايم" value={totalAirtime} color="#059669" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="B2B" value={totalB2B} color="#7C3AED" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="B2C" value={totalB2C} color="#D97706" theme={theme} />
              </View>
            </View>
          </TouchableOpacity>
        );
      }}
    />
  );
}

// ══════════════════════════════════════════
//  SUPERVISOR LIST VIEW
// ══════════════════════════════════════════
function SupervisorListView({ effectiveAMId, userMap, summaryMap, search, theme, onSelectSup, onSelectRep, isLoading }: any) {
  const { settings: s3 } = useReportSettings();
  const b2bColsSup = getB2BCols(s3);
  const salesColSup = getSalesCol(s3);
  const airtimeColSup = getAirtimeCol(s3);
  if (isLoading) {
    return (
      <View style={s.loadingWrap}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={[s.loadingTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>جارٍ تحميل بيانات المشرفين...</Text>
      </View>
    );
  }

  const supervisors: any[] = Object.values(userMap as Record<string, any>).filter(
    (u: any) => u.role === 'supervisor' && (!effectiveAMId || u.supId === effectiveAMId)
  );
  const sq = search.trim().toLowerCase();
  // Only reps belonging to this AM (filter by _supId if tagged) and with non-zero sales
  const allRepNames: string[] = Object.keys(summaryMap as Record<string, any>).filter((repName) => {
    const entry = (summaryMap as Record<string, any>)[repName];
    if (entry?._supId && effectiveAMId && entry._supId !== effectiveAMId) return false;
    return Number(entry?.columnTotals?.[salesColSup] || 0) > 0;
  });

  // ── CASE 1: No supervisors → show all reps directly ──
  if (supervisors.length === 0) {
    const filteredReps = sq ? allRepNames.filter((r) => r.toLowerCase().includes(sq)) : allRepNames;
    return (
      <FlatList
        data={filteredReps}
        keyExtractor={(r) => r}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 120, gap: 12 }}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={s.center}>
            <Feather name="users" size={48} color={theme.textTertiary} />
            <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد مناديب</Text>
          </View>
        }
        renderItem={({ item: rep, index }) => (
          <SupervisorRepCard rep={rep} index={index} summaryMap={summaryMap} theme={theme} onPress={() => onSelectRep(rep)} />
        )}
      />
    );
  }

  // ── CASE 2: Supervisors exist ──
  // Compute assigned reps (those in any supervisor's allowedReps)
  const assignedSet = new Set<string>();
  supervisors.forEach((sup: any) => {
    if (!sup.allowedReps?.includes('*')) {
      (sup.allowedReps || []).forEach((r: string) => assignedSet.add(r));
    }
  });
  const unassignedReps = allRepNames.filter((r) => !assignedSet.has(r));

  type ListItem =
    | { type: 'supervisor'; sup: any; supIndex: number }
    | { type: 'unassigned_header' }
    | { type: 'rep'; name: string; repIndex: number };

  const items: ListItem[] = [];
  const filteredSups = sq ? supervisors.filter((s: any) => (s.displayName || s.username || '').toLowerCase().includes(sq)) : supervisors;
  filteredSups.forEach((sup: any, i: number) => items.push({ type: 'supervisor', sup, supIndex: i }));
  const filteredUnassigned = sq ? unassignedReps.filter((r) => r.toLowerCase().includes(sq)) : unassignedReps;
  if (filteredUnassigned.length > 0) {
    items.push({ type: 'unassigned_header' });
    filteredUnassigned.forEach((name, i) => items.push({ type: 'rep', name, repIndex: supervisors.length + i }));
  }

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => {
        if (item.type === 'supervisor') return `sup-${item.sup.id}`;
        if (item.type === 'unassigned_header') return 'unassigned_header';
        return `rep-${item.name}`;
      }}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 120, gap: 12 }}
      showsVerticalScrollIndicator={false}
      ListEmptyComponent={
        <View style={s.center}>
          <Feather name="users" size={48} color={theme.textTertiary} />
          <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد مشرفون أو مناديب</Text>
        </View>
      }
      renderItem={({ item }) => {
        if (item.type === 'unassigned_header') {
          return null;
        }
        // ── Unassigned rep card ──
        if (item.type === 'rep') {
          return <SupervisorRepCard rep={item.name} index={item.repIndex} summaryMap={summaryMap} theme={theme} onPress={() => onSelectRep(item.name)} />;
        }
        // ── Supervisor card ──
        const sup = item.sup;
        const grad = CARD_GRADS[item.supIndex % CARD_GRADS.length];
        const allowedReps: string[] = sup.allowedReps || [];
        const isWildcard = allowedReps.includes('*');
        const rawEntries: any[] = isWildcard
          ? Object.values(summaryMap as Record<string, any>)
          : allowedReps.map((rn: string) => (summaryMap as Record<string, any>)[rn]).filter(Boolean);
        // Only reps with non-zero sales (for financial totals)
        const entries: any[] = rawEntries.filter((s: any) => Number(s.columnTotals?.[salesColSup] || 0) > 0);
        const totalSales = entries.reduce((a: number, s: any) => a + Number(s.columnTotals?.[salesColSup] || 0), 0);
        const totalAirtime = entries.reduce((a: number, s: any) => a + Number(s.columnTotals?.[airtimeColSup] || 0), 0);
        const totalB2B = entries.reduce((a: number, s: any) => a + computeB2BFromTotals(s.columnTotals || {}, b2bColsSup), 0);
        const totalB2C = totalSales - totalAirtime - totalB2B;
        // Rep count: only reps with sales > 0
        const repCount = entries.length;
        const supDevices = rawEntries.reduce((a: number, s: any) => a + (s.merchantCount || 0), 0);
        const supGood = rawEntries.reduce((a: number, s: any) => a + (s.goodCount || 0), 0);
        const supIntervene = rawEntries.reduce((a: number, s: any) => a + (s.interveneCount ?? s.lowSalesCount ?? 0), 0);
        const supMaintenance = rawEntries.reduce((a: number, s: any) => a + (s.maintenanceCount || 0), 0);
        const supNoLogin = rawEntries.reduce((a: number, s: any) => a + (s.noLoginCount || 0), 0);
        return (
          <TouchableOpacity style={[s.repCard, { backgroundColor: theme.surface }]} onPress={() => onSelectSup(sup.id)} activeOpacity={0.75}>
            <View style={[s.repCardAccent, { backgroundColor: grad[0] }]} />
            <View style={s.repCardBody}>
              <View style={s.repCardHeader}>
                <LinearGradient colors={grad} style={s.repAvatar}>
                  <Text style={[s.repAvatarTxt, { fontFamily: 'Inter_700Bold' }]}>{(sup.displayName || sup.username || '?').charAt(0)}</Text>
                </LinearGradient>
                <View style={{ flex: 1 }}>
                  <RolePill role="supervisor" />
                  <Text style={[s.repName, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>{sup.displayName || sup.username}</Text>
                  <View style={s.repDeviceRow}>
                    <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                      <Feather name="user" size={11} color={grad[0]} />
                      <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{repCount} مندوب</Text>
                    </View>
                    <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                      <Feather name="smartphone" size={11} color={grad[0]} />
                      <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{supDevices} جهاز</Text>
                    </View>
                    {supGood > 0 && <SmBadge icon="check-circle" count={supGood} label="جيد" bg="#ECFDF5" color="#059669" />}
                    {supIntervene > 0 && <SmBadge icon="alert-circle" count={supIntervene} label="مطلوب سحبها" bg="#FEF2F2" color="#DC2626" />}
                    {supMaintenance > 0 && <SmBadge icon="tool" count={supMaintenance} label="صيانة" bg="#F3E8FF" color="#7C3AED" />}
                    {supNoLogin > 0 && <SmBadge icon="wifi-off" count={supNoLogin} label="غير نشط" bg="#F3F4F6" color="#6B7280" />}
                  </View>
                </View>
                <Feather name="arrow-left" size={16} color={theme.textTertiary} />
              </View>
              <View style={[s.repDivider, { backgroundColor: theme.border }]} />
              <View style={s.repStatsRow}>
                <RepStatCell label="المبيعات" value={totalSales} color="#1A56DB" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="الإير تايم" value={totalAirtime} color="#059669" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="B2B" value={totalB2B} color="#7C3AED" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="B2C" value={totalB2C} color="#D97706" theme={theme} />
              </View>
            </View>
          </TouchableOpacity>
        );
      }}
    />
  );
}

// بطاقة مندوب تُستخدم في SupervisorListView (لا مشرفين، أو مناديب غير مُعيَّنين)
function SupervisorRepCard({ rep, index, summaryMap, theme, onPress }: any) {
  const { settings: s4 } = useReportSettings();
  const grad = CARD_GRADS[index % CARD_GRADS.length];
  const sum = (summaryMap as Record<string, any>)[rep];
  const ct = sum?.columnTotals || {};
  const totalSales = Number(ct[getSalesCol(s4)] || 0);
  const totalAirtime = Number(ct[getAirtimeCol(s4)] || 0);
  const totalB2B = computeB2BFromTotals(ct, getB2BCols(s4));
  const totalB2C = totalSales - totalAirtime - totalB2B;
  const deviceCount = sum?.merchantCount || 0;
  const good = sum?.goodCount || 0;
  const intervene = sum?.interveneCount ?? sum?.lowSalesCount ?? 0;
  const maintenance = sum?.maintenanceCount || 0;
  const noLogin = sum?.noLoginCount || 0;
  return (
    <TouchableOpacity style={[s.repCard, { backgroundColor: theme.surface }]} onPress={onPress} activeOpacity={0.75}>
      <View style={[s.repCardAccent, { backgroundColor: grad[0] }]} />
      <View style={s.repCardBody}>
        <View style={s.repCardHeader}>
          <LinearGradient colors={grad} style={s.repAvatar}>
            <Text style={[s.repAvatarTxt, { fontFamily: 'Inter_700Bold' }]}>{rep.charAt(0)}</Text>
          </LinearGradient>
          <View style={{ flex: 1 }}>
            <RolePill role="representative" />
            <Text style={[s.repName, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>{rep}</Text>
            <View style={s.repDeviceRow}>
              <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                <Feather name="smartphone" size={11} color={grad[0]} />
                <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{deviceCount} جهاز</Text>
              </View>
              {good > 0 && <SmBadge icon="check-circle" count={good} label="جيد" bg="#ECFDF5" color="#059669" />}
              {intervene > 0 && <SmBadge icon="alert-circle" count={intervene} label="مطلوب سحبها" bg="#FEF2F2" color="#DC2626" />}
              {maintenance > 0 && <SmBadge icon="tool" count={maintenance} label="صيانة" bg="#F3E8FF" color="#7C3AED" />}
              {noLogin > 0 && <SmBadge icon="wifi-off" count={noLogin} label="غير نشط" bg="#F3F4F6" color="#6B7280" />}
            </View>
          </View>
          <Feather name="arrow-left" size={16} color={theme.textTertiary} />
        </View>
        <View style={[s.repDivider, { backgroundColor: theme.border }]} />
        <View style={s.repStatsRow}>
          <RepStatCell label="المبيعات" value={totalSales} color="#1A56DB" theme={theme} />
          <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
          <RepStatCell label="الإير تايم" value={totalAirtime} color="#059669" theme={theme} />
          <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
          <RepStatCell label="B2B" value={totalB2B} color="#7C3AED" theme={theme} />
          <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
          <RepStatCell label="B2C" value={totalB2C} color="#D97706" theme={theme} />
        </View>
      </View>
    </TouchableOpacity>
  );
}

// ══════════════════════════════════════════
//  ROLE PILL
// ══════════════════════════════════════════
function RolePill({ role }: { role: string }) {
  const cfg: Record<string, { label: string; bg: string; color: string }> = {
    areaManager:   { label: 'مدير المنطقة', bg: '#EFF6FF', color: '#1A56DB' },
    supervisor:    { label: 'مشرف',          bg: '#ECFEFF', color: '#0891B2' },
    teamLeader:    { label: 'تيم ليدر',      bg: '#F0FDF4', color: '#059669' },
    representative:{ label: 'مندوب',         bg: '#FFF7ED', color: '#D97706' },
  };
  const c = cfg[role] || { label: role, bg: '#F3F4F6', color: '#6B7280' };
  return (
    <View style={{ backgroundColor: c.bg, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, alignSelf: 'flex-start', marginBottom: 3 }}>
      <Text style={{ fontSize: 10, color: c.color, fontFamily: 'Inter_600SemiBold' }}>{c.label}</Text>
    </View>
  );
}

// ══════════════════════════════════════════
//  AM DETAIL VIEW  (supervisors + TLs + unassigned reps in one flat list)
// ══════════════════════════════════════════
function AMDetailView({ selectedAMId, userMap, summaryMap, search, theme, onSelectSup, onSelectTL, onSelectRep, isLoading }: any) {
  const { settings: s6 } = useReportSettings();
  const salesColAD = getSalesCol(s6);
  const airtimeColAD = getAirtimeCol(s6);
  const b2bColsAD = getB2BCols(s6);

  if (isLoading) {
    return (
      <View style={s.loadingWrap}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={[s.loadingTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>جارٍ تحميل البيانات...</Text>
      </View>
    );
  }

  const um = userMap as Record<string, any>;
  const sm = summaryMap as Record<string, any>;

  // ── Filter summaryMap to only the AM's allowed reps ──
  const amUser = um[selectedAMId];
  const amAllowed: string[] | undefined = amUser?.allowedReps;
  const isAmWildcard = !amAllowed || amAllowed.includes('*');

  // ── All rep names belonging to this AM with >0 sales ──
  const allRepNames: string[] = Object.keys(sm).filter((r) => {
    const entry = sm[r];
    // Use _supId tag if available (most reliable way to scope reps to this AM)
    if (entry?._supId && entry._supId !== selectedAMId) return false;
    // Enforce explicit allowedReps if not wildcard
    if (!isAmWildcard && !amAllowed!.includes(r)) return false;
    return Number(entry?.columnTotals?.[salesColAD] || 0) > 0;
  });

  // ── Collect supervisors under this AM ──
  const supervisors: any[] = Object.values(um).filter(
    (u: any) => u.role === 'supervisor' && (u.supervisorId === selectedAMId || u.createdBy === selectedAMId)
  );
  const supIdSet = new Set(supervisors.map((sv: any) => sv.id));

  // ── Collect team leaders under this AM (via supervisors OR directly) ──
  const teamLeaders: any[] = Object.values(um).filter(
    (u: any) => u.role === 'teamLeader' && (supIdSet.has(u.supervisorId) || u.supervisorId === selectedAMId || supIdSet.has(u.createdBy))
  );

  // ── Build assigned set ──
  const assignedRepSet = new Set<string>();
  [...supervisors, ...teamLeaders].forEach((u: any) => {
    if (!u.allowedReps?.includes('*')) (u.allowedReps || []).forEach((r: string) => assignedRepSet.add(r));
    else allRepNames.forEach((r) => assignedRepSet.add(r));
  });
  const unassignedReps = allRepNames.filter((r) => !assignedRepSet.has(r));

  const sq = search.trim().toLowerCase();

  // ── Helper to compute card totals from raw summaryMap entries ──
  const computeTotals = (entries: any[]) => {
    const active = entries.filter((e: any) => Number(e?.columnTotals?.[salesColAD] || 0) > 0);
    return {
      activeCount: active.length,
      totalSales: active.reduce((a, e) => a + Number(e.columnTotals?.[salesColAD] || 0), 0),
      totalAirtime: active.reduce((a, e) => a + Number(e.columnTotals?.[airtimeColAD] || 0), 0),
      totalB2B: active.reduce((a, e) => a + computeB2BFromTotals(e.columnTotals || {}, b2bColsAD), 0),
      devices: entries.reduce((a, e) => a + (e?.merchantCount || 0), 0),
      good: entries.reduce((a, e) => a + (e?.goodCount || 0), 0),
      intervene: entries.reduce((a, e) => a + (e?.interveneCount ?? e?.lowSalesCount ?? 0), 0),
      maintenance: entries.reduce((a, e) => a + (e?.maintenanceCount || 0), 0),
      noLogin: entries.reduce((a, e) => a + (e?.noLoginCount || 0), 0),
    };
  };

  type ADItem =
    | { type: 'supervisor'; user: any; idx: number }
    | { type: 'teamLeader'; user: any; idx: number }
    | { type: 'rep'; name: string; idx: number };

  const items: ADItem[] = [];

  const filteredSups = sq ? supervisors.filter((u: any) => (u.displayName || u.username || '').toLowerCase().includes(sq)) : supervisors;
  filteredSups.forEach((u, i) => items.push({ type: 'supervisor', user: u, idx: i }));

  const filteredTLs = sq ? teamLeaders.filter((u: any) => (u.displayName || u.username || '').toLowerCase().includes(sq)) : teamLeaders;
  filteredTLs.forEach((u, i) => items.push({ type: 'teamLeader', user: u, idx: supervisors.length + i }));

  const filteredUnassigned = sq ? unassignedReps.filter((r) => r.toLowerCase().includes(sq)) : unassignedReps;
  filteredUnassigned.forEach((name, i) => items.push({ type: 'rep', name, idx: supervisors.length + teamLeaders.length + i }));

  if (items.length === 0) {
    return (
      <View style={s.center}>
        <Feather name="inbox" size={48} color={theme.textTertiary} />
        <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد بيانات</Text>
      </View>
    );
  }

  const renderPersonCard = (u: any, role: 'supervisor' | 'teamLeader', idx: number, onPress: () => void) => {
    const grad = CARD_GRADS[idx % CARD_GRADS.length];
    // Intersect user's allowedReps with the AM's allowed rep names
    const repNames: string[] = u.allowedReps?.includes('*')
      ? allRepNames
      : (u.allowedReps || []).filter((r: string) => allRepNames.includes(r));
    const entries = repNames.map((r) => sm[r]).filter(Boolean);
    const t = computeTotals(entries);
    const totalB2C = t.totalSales - t.totalAirtime - t.totalB2B;
    return (
      <TouchableOpacity key={u.id} style={[s.repCard, { backgroundColor: theme.surface }]} onPress={onPress} activeOpacity={0.75}>
        <View style={[s.repCardAccent, { backgroundColor: grad[0] }]} />
        <View style={s.repCardBody}>
          <View style={s.repCardHeader}>
            <LinearGradient colors={grad} style={s.repAvatar}>
              <Text style={[s.repAvatarTxt, { fontFamily: 'Inter_700Bold' }]}>{(u.displayName || u.username || '?').charAt(0)}</Text>
            </LinearGradient>
            <View style={{ flex: 1 }}>
              <RolePill role={role} />
              <Text style={[s.repName, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>{u.displayName || u.username}</Text>
              <View style={s.repDeviceRow}>
                <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                  <Feather name="user" size={11} color={grad[0]} />
                  <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{t.activeCount} مندوب</Text>
                </View>
                <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                  <Feather name="smartphone" size={11} color={grad[0]} />
                  <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{t.devices} جهاز</Text>
                </View>
                {t.good > 0 && <SmBadge icon="check-circle" count={t.good} label="جيد" bg="#ECFDF5" color="#059669" />}
                {t.intervene > 0 && <SmBadge icon="alert-circle" count={t.intervene} label="مطلوب سحبها" bg="#FEF2F2" color="#DC2626" />}
                {t.maintenance > 0 && <SmBadge icon="tool" count={t.maintenance} label="صيانة" bg="#F3E8FF" color="#7C3AED" />}
                {t.noLogin > 0 && <SmBadge icon="wifi-off" count={t.noLogin} label="غير نشط" bg="#F3F4F6" color="#6B7280" />}
              </View>
            </View>
            <Feather name="arrow-left" size={16} color={theme.textTertiary} />
          </View>
          <View style={[s.repDivider, { backgroundColor: theme.border }]} />
          <View style={s.repStatsRow}>
            <RepStatCell label="المبيعات" value={t.totalSales} color="#1A56DB" theme={theme} />
            <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
            <RepStatCell label="الإير تايم" value={t.totalAirtime} color="#059669" theme={theme} />
            <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
            <RepStatCell label="B2B" value={t.totalB2B} color="#7C3AED" theme={theme} />
            <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
            <RepStatCell label="B2C" value={totalB2C} color="#D97706" theme={theme} />
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => {
        if (item.type === 'rep') return `rep-${item.name}`;
        return `${item.type}-${item.user.id}`;
      }}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 120, gap: 12 }}
      showsVerticalScrollIndicator={false}
      ListEmptyComponent={
        <View style={s.center}>
          <Feather name="inbox" size={48} color={theme.textTertiary} />
          <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد بيانات</Text>
        </View>
      }
      renderItem={({ item }) => {
        if (item.type === 'supervisor') return renderPersonCard(item.user, 'supervisor', item.idx, () => onSelectSup(item.user.id));
        if (item.type === 'teamLeader') return renderPersonCard(item.user, 'teamLeader', item.idx, () => onSelectTL(item.user.id));
        return <SupervisorRepCard rep={item.name} index={item.idx} summaryMap={summaryMap} theme={theme} onPress={() => onSelectRep(item.name)} />;
      }}
    />
  );
}

// ══════════════════════════════════════════
//  TEAM LEADER LIST VIEW
// ══════════════════════════════════════════
function TeamLeaderListView({ selectedSupId, userMap, summaryMap, search, theme, onSelectTL, onSelectRep, isLoading }: any) {
  const { settings: s5 } = useReportSettings();
  const b2bColsTL = getB2BCols(s5);
  const salesColTL = getSalesCol(s5);
  const airtimeColTL = getAirtimeCol(s5);

  if (isLoading) {
    return (
      <View style={s.loadingWrap}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={[s.loadingTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>جارٍ تحميل البيانات...</Text>
      </View>
    );
  }

  // Team leaders under this supervisor
  const teamLeaders: any[] = Object.values(userMap as Record<string, any>).filter(
    (u: any) => u.role === 'teamLeader' && (u.supervisorId === selectedSupId || u.createdBy === selectedSupId)
  );

  const sq = search.trim().toLowerCase();

  // All rep names available under this supervisor
  const allRepNames: string[] = Object.keys(summaryMap as Record<string, any>).filter((repName) => {
    const entry = (summaryMap as Record<string, any>)[repName];
    return Number(entry?.columnTotals?.[salesColTL] || 0) > 0;
  });

  // CASE 1: No team leaders → show all reps directly
  if (teamLeaders.length === 0) {
    const filteredReps = sq ? allRepNames.filter((r) => r.toLowerCase().includes(sq)) : allRepNames;
    return (
      <FlatList
        data={filteredReps}
        keyExtractor={(r) => r}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 120, gap: 12 }}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <View style={s.center}>
            <Feather name="users" size={48} color={theme.textTertiary} />
            <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد مناديب</Text>
          </View>
        }
        renderItem={({ item: rep, index }) => (
          <SupervisorRepCard rep={rep} index={index} summaryMap={summaryMap} theme={theme} onPress={() => onSelectRep(rep)} />
        )}
      />
    );
  }

  // CASE 2: Team leaders exist — build flat list with TL cards + unassigned reps
  const assignedSet = new Set<string>();
  teamLeaders.forEach((tl: any) => {
    if (!tl.allowedReps?.includes('*')) (tl.allowedReps || []).forEach((r: string) => assignedSet.add(r));
  });
  const unassignedReps = allRepNames.filter((r) => !assignedSet.has(r));

  type FlatItem =
    | { type: 'teamLeader'; tl: any; tlIndex: number }
    | { type: 'unassigned_header' }
    | { type: 'rep'; name: string; repIndex: number };

  const items: FlatItem[] = [];
  const filteredTLs = sq ? teamLeaders.filter((tl: any) => (tl.displayName || tl.username || '').toLowerCase().includes(sq)) : teamLeaders;
  filteredTLs.forEach((tl: any, i: number) => items.push({ type: 'teamLeader', tl, tlIndex: i }));
  const filteredUnassigned = sq ? unassignedReps.filter((r) => r.toLowerCase().includes(sq)) : unassignedReps;
  filteredUnassigned.forEach((name, i) => items.push({ type: 'rep', name, repIndex: teamLeaders.length + i }));

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => {
        if (item.type === 'teamLeader') return `tl-${item.tl.id}`;
        if (item.type === 'unassigned_header') return 'unassigned_header';
        return `rep-${item.name}`;
      }}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 120, gap: 12 }}
      showsVerticalScrollIndicator={false}
      ListEmptyComponent={
        <View style={s.center}>
          <Feather name="users" size={48} color={theme.textTertiary} />
          <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد تيم ليدر أو مناديب</Text>
        </View>
      }
      renderItem={({ item }) => {
        if (item.type === 'unassigned_header') {
          return null;
        }
        // ── Unassigned rep card ──
        if (item.type === 'rep') {
          return <SupervisorRepCard rep={item.name} index={item.repIndex} summaryMap={summaryMap} theme={theme} onPress={() => onSelectRep(item.name)} />;
        }
        // ── Team Leader card ──
        const tl = item.tl;
        const grad = CARD_GRADS[item.tlIndex % CARD_GRADS.length];
        const rawEntries: any[] = tl.allowedReps?.includes('*')
          ? Object.values(summaryMap as Record<string, any>)
          : (tl.allowedReps || []).map((rn: string) => (summaryMap as Record<string, any>)[rn]).filter(Boolean);
        const entries: any[] = rawEntries.filter((e: any) => Number(e?.columnTotals?.[salesColTL] || 0) > 0);
        const totalSales = entries.reduce((a: number, e: any) => a + Number(e.columnTotals?.[salesColTL] || 0), 0);
        const totalAirtime = entries.reduce((a: number, e: any) => a + Number(e.columnTotals?.[airtimeColTL] || 0), 0);
        const totalB2B = entries.reduce((a: number, e: any) => a + computeB2BFromTotals(e.columnTotals || {}, b2bColsTL), 0);
        const totalB2C = totalSales - totalAirtime - totalB2B;
        const repCount = entries.length;
        const tlDevices = rawEntries.reduce((a: number, e: any) => a + (e?.merchantCount || 0), 0);
        const tlGood = rawEntries.reduce((a: number, e: any) => a + (e?.goodCount || 0), 0);
        const tlIntervene = rawEntries.reduce((a: number, e: any) => a + (e?.interveneCount ?? e?.lowSalesCount ?? 0), 0);
        const tlMaintenance = rawEntries.reduce((a: number, e: any) => a + (e?.maintenanceCount || 0), 0);
        const tlNoLogin = rawEntries.reduce((a: number, e: any) => a + (e?.noLoginCount || 0), 0);
        return (
          <TouchableOpacity style={[s.repCard, { backgroundColor: theme.surface }]} onPress={() => onSelectTL(tl.id)} activeOpacity={0.75}>
            <View style={[s.repCardAccent, { backgroundColor: grad[0] }]} />
            <View style={s.repCardBody}>
              <View style={s.repCardHeader}>
                <LinearGradient colors={grad} style={s.repAvatar}>
                  <Text style={[s.repAvatarTxt, { fontFamily: 'Inter_700Bold' }]}>{(tl.displayName || tl.username || '?').charAt(0)}</Text>
                </LinearGradient>
                <View style={{ flex: 1 }}>
                  <RolePill role="teamLeader" />
                  <Text style={[s.repName, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>{tl.displayName || tl.username}</Text>
                  <View style={s.repDeviceRow}>
                    <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                      <Feather name="user" size={11} color={grad[0]} />
                      <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{repCount} مندوب</Text>
                    </View>
                    <View style={[s.repDeviceBadge, { backgroundColor: grad[0] + '18' }]}>
                      <Feather name="smartphone" size={11} color={grad[0]} />
                      <Text style={[s.repDeviceTxt, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{tlDevices} جهاز</Text>
                    </View>
                    {tlGood > 0 && <SmBadge icon="check-circle" count={tlGood} label="جيد" bg="#ECFDF5" color="#059669" />}
                    {tlIntervene > 0 && <SmBadge icon="alert-circle" count={tlIntervene} label="مطلوب سحبها" bg="#FEF2F2" color="#DC2626" />}
                    {tlMaintenance > 0 && <SmBadge icon="tool" count={tlMaintenance} label="صيانة" bg="#F3E8FF" color="#7C3AED" />}
                    {tlNoLogin > 0 && <SmBadge icon="wifi-off" count={tlNoLogin} label="غير نشط" bg="#F3F4F6" color="#6B7280" />}
                  </View>
                </View>
                <Feather name="arrow-left" size={16} color={theme.textTertiary} />
              </View>
              <View style={[s.repDivider, { backgroundColor: theme.border }]} />
              <View style={s.repStatsRow}>
                <RepStatCell label="المبيعات" value={totalSales} color="#1A56DB" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="الإير تايم" value={totalAirtime} color="#059669" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="B2B" value={totalB2B} color="#7C3AED" theme={theme} />
                <View style={[s.repStatSep, { backgroundColor: theme.border }]} />
                <RepStatCell label="B2C" value={totalB2C} color="#D97706" theme={theme} />
              </View>
            </View>
          </TouchableOpacity>
        );
      }}
    />
  );
}

// ══════════════════════════════════════════
//  MERCHANT LIST
// ══════════════════════════════════════════
function MerchantListView({ rows, listType, settings, theme, insets, refreshing, onRefresh, getSalesVal, getAirtimeVal }: any) {
  return (
    <FlatList
      data={rows} keyExtractor={(r: SalesData, i) => (r.CenterName || '') + i}
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: insets.bottom + 84 + 16 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.primary} />}
      ListEmptyComponent={
        <View style={s.center}>
          <Feather name="inbox" size={48} color={theme.textTertiary} />
          <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد بيانات</Text>
        </View>
      }
      renderItem={({ item: row }) => (
        <MerchantCard row={row} listType={listType} settings={settings} theme={theme} getSalesVal={getSalesVal} getAirtimeVal={getAirtimeVal} />
      )}
    />
  );
}

// ══════════════════════════════════════════
//  MERCHANT CARD
// ══════════════════════════════════════════
function MerchantCard({ row, listType, settings, theme, getSalesVal, getAirtimeVal }: any) {
  const salesVal = getSalesVal(row);
  const airtimeVal = getAirtimeVal(row);
  const maintenance = isMaintenance(row, settings);
  // الأجهزة في قائمة "لم تسجل دخول" هي المستثناة — تُعامل دائماً كـ noLogin بغض النظر عن مبيعاتها
  const noLogin = listType === 'noLogin' || isNoLogin(row, settings);
  const crCols = settings.cashRiskColumns || DEFAULT_CASH_RISK_COLS;
  const cashRisk = getCashRisk(row, crCols);

  const salesOk = salesVal >= settings.minSalesThreshold;
  const airtimeOk = airtimeVal >= settings.minAirtimeThreshold;

  const salesRaw = Number(row[getSalesCol(settings)] || 0);
  const airtimeRaw = Number(row[getAirtimeCol(settings)] || 0);
  const b2bVal = computeB2B(row, getB2BCols(settings));
  const b2cVal = salesRaw - airtimeRaw - b2bVal;

  const statusColor = maintenance ? '#7C3AED' : noLogin ? '#6B7280' : (!salesOk && !airtimeOk) ? '#DC2626' : (!salesOk || !airtimeOk) ? '#D97706' : '#059669';
  const statusBg = maintenance ? '#F3E8FF' : noLogin ? '#F3F4F6' : (!salesOk && !airtimeOk) ? '#FEF2F2' : (!salesOk || !airtimeOk) ? '#FFFBEB' : '#ECFDF5';
  const statusLabel = maintenance ? 'صيانة' : noLogin ? 'غير نشط' : (!salesOk && !airtimeOk) ? 'مطلوب سحبها' : (!salesOk || !airtimeOk) ? 'تحتاج متابعه' : 'أداء جيد';
  const statusIcon = maintenance ? 'tool' : noLogin ? 'wifi-off' : (!salesOk && !airtimeOk) ? 'alert-circle' : (!salesOk || !airtimeOk) ? 'eye' : 'check-circle';

  const showCash = listType === 'cashRisk';
  const showB2B = listType === 'all';
  const showArrows = ['all', 'monitor', 'intervene', 'noSales', 'noAirtime', 'good'].includes(listType);

  return (
    <View style={[s.merchantCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      {/* ── Top Row: name + status badge ── */}
      <View style={[s.merchantHdrRow, { borderBottomColor: theme.border }]}>
        <View style={[s.merchantStatusDot, { backgroundColor: statusColor }]} />
        <View style={{ flex: 1 }}>
          <Text style={[s.merchantName, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>{row.CenterName}</Text>
          {row.ID ? <Text style={[s.merchantId, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>{row.ID}</Text> : null}
        </View>
        <View style={[s.statusPill, { backgroundColor: statusBg }]}>
          <Feather name={statusIcon} size={11} color={statusColor} />
          <Text style={[s.statusPillTxt, { color: statusColor, fontFamily: 'Inter_600SemiBold' }]}>{statusLabel}</Text>
        </View>
      </View>

      {/* ── Cash Risk Box ── */}
      {showCash && (
        <View style={[s.cashBox, { backgroundColor: '#FFF1F5' }]}>
          <View style={s.cashRow}>
            <Feather name="alert-triangle" size={14} color="#DB2777" />
            <Text style={[s.cashTotal, { color: '#DB2777', fontFamily: 'Inter_700Bold' }]}>إجمالي الكاش: {fmt(cashRisk)}</Text>
          </View>
          <View style={s.cashDetailsRow}>
            {crCols.map((col: string) => {
              const safeCol = sanitizeKey(col);
              const displayLabel = settings.cashRiskColumnLabels?.[col] || col.replace(/-ايداع-قيمة$/, '').replace(/-قيمة$/, '');
              return (
                <View key={col} style={[s.cashChip, { backgroundColor: '#FFE4EE' }]}>
                  <Text style={[s.cashChipLabel, { color: '#9D174D', fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>{displayLabel}</Text>
                  <Text style={[s.cashChipVal, { color: '#DB2777', fontFamily: 'Inter_700Bold' }]}>{fmt(Number(row[safeCol] || 0))}</Text>
                </View>
              );
            })}
          </View>
        </View>
      )}

      {/* ── Metrics Row ── */}
      {!maintenance && !noLogin && !showCash && (
        <View style={s.metricsGrid}>
          <MetricBox label="المبيعات" value={salesVal} isLow={!salesOk} arrow={showArrows ? (salesOk ? 'up' : 'down') : null} theme={theme} />
          <View style={[s.metricDivider, { backgroundColor: theme.border }]} />
          <MetricBox label="إير تايم" value={airtimeVal} isLow={!airtimeOk} arrow={showArrows ? (airtimeOk ? 'up' : 'down') : null} theme={theme} />
          {showB2B && (
            <>
              <View style={[s.metricDivider, { backgroundColor: theme.border }]} />
              <MetricBox label="B2B" value={b2bVal} isLow={false} arrow={null} theme={theme} color="#7C3AED" />
              <View style={[s.metricDivider, { backgroundColor: theme.border }]} />
              <MetricBox label="B2C" value={b2cVal} isLow={false} arrow={null} theme={theme} color="#D97706" />
            </>
          )}
        </View>
      )}

      {/* ── Maintenance / NoLogin ── */}
      {(maintenance || noLogin) && (
        <View style={[s.inactiveBox, { backgroundColor: statusBg }]}>
          <Feather name={statusIcon} size={14} color={statusColor} />
          <Text style={[s.inactiveTxt, { color: statusColor, fontFamily: 'Inter_500Medium' }]}>
            {maintenance ? (row.Location || 'الجهاز في الصيانة') : 'الجهاز غير نشط'}
          </Text>
        </View>
      )}
    </View>
  );
}

// ══════════════════════════════════════════
//  SERVICE CARD (تفاصيل الخدمات)
// ══════════════════════════════════════════
function ServiceCard({ item, theme }: any) {
  const { label, achieved, threshold, arrow, color } = item;
  const hasThreshold = threshold > 0;

  return (
    <View style={[s.serviceCard, { backgroundColor: theme.surface }]}>
      <View style={[s.serviceAccent, { backgroundColor: color }]} />
      <View style={s.serviceBody}>
        <View style={s.serviceHdr}>
          <Text style={[s.serviceLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>{label}</Text>
          {arrow && (
            <View style={[s.arrowChip, { backgroundColor: arrow === 'up' ? '#ECFDF5' : '#FEF2F2' }]}>
              <Feather name={arrow === 'up' ? 'arrow-up' : 'arrow-down'} size={11} color={arrow === 'up' ? '#059669' : '#DC2626'} />
            </View>
          )}
        </View>
        <Text style={[s.serviceValue, { color, fontFamily: 'Inter_700Bold' }]}>{fmt(achieved)}</Text>
        {hasThreshold && (
          <View style={s.serviceThreshRow}>
            <View style={[s.serviceThreshBar, { backgroundColor: theme.border }]}>
              <View style={[s.serviceThreshFill, {
                backgroundColor: color,
                width: `${Math.min((achieved / threshold) * 100, 100)}%` as any,
                opacity: 0.8,
              }]} />
            </View>
            <Text style={[s.serviceThreshTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
              حد: {fmt(threshold)}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

// ══════════════════════════════════════════
//  MAIN STAT CARD (إحصائيات المبيعات الرئيسية)
// ══════════════════════════════════════════
function MainStatCard({ label, value, color, grad, theme, minThreshold, repTargetVal, uploadInfo }: any) {
  const min: number = minThreshold ?? 0;
  const rep: number = repTargetVal ?? 0;
  const hasAny = min > 0 || rep > 0;

  // حساب القيمة المتوقعة نهاية الشهر
  const currentDay: number = uploadInfo?.currentDay ?? 0;
  const totalDays: number = uploadInfo?.totalDays ?? 0;
  const hasProjection = hasAny && currentDay > 0 && totalDays > 0;
  const projected: number = hasProjection ? Math.round((value / currentDay) * totalDays) : value;
  const compareVal = hasProjection ? projected : value;

  // السهم الرئيسي: يعتمد على التارجيت لو موجود، وإلا الحد الأدنى
  const mainRef = rep > 0 ? rep : min;
  const mainOk = mainRef > 0 ? compareVal >= mainRef : null;

  // حساب نسبة ومقارنة لكل منهما
  const minPct = min > 0 ? Math.min(Math.round((compareVal / min) * 100), 100) : 0;
  const repPct = rep > 0 ? Math.min(Math.round((compareVal / rep) * 100), 100) : 0;
  const minOk = min > 0 ? compareVal >= min : null;
  const repOk = rep > 0 ? compareVal >= rep : null;

  return (
    <View style={[s.mainStatCard, { backgroundColor: theme.surface }]}>
      {/* Header */}
      <View style={[s.mainStatTop, { backgroundColor: color + '12' }]}>
        <Text style={[s.mainStatLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>{label}</Text>
        {mainOk !== null && (
          <View style={[s.arrowChip, { backgroundColor: mainOk ? '#ECFDF5' : '#FEF2F2' }]}>
            <Feather name={mainOk ? 'arrow-up' : 'arrow-down'} size={11} color={mainOk ? '#059669' : '#DC2626'} />
          </View>
        )}
      </View>

      {/* القيمة الحالية + المتوقعة */}
      <View style={s.mainStatBottom}>
        <Text style={[s.mainStatValue, { color, fontFamily: 'Inter_700Bold' }]} numberOfLines={1} adjustsFontSizeToFit>
          {fmt(value)}
        </Text>
        {hasProjection && (
          <View style={s.mainStatProjectedRow}>
            <Feather name="trending-up" size={10} color={theme.textTertiary} />
            <Text style={[s.mainStatProjectedTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
              متوقع: {fmt(projected)}
            </Text>
          </View>
        )}
      </View>

      {/* شريط الحد الأدنى (superAdmin) — بسهم */}
      {min > 0 && (
        <View style={s.mainStatThreshWrap}>
          <View style={s.mainStatThreshLabelRow}>
            <View style={[s.mainStatThreshTag, { backgroundColor: '#EBF0FF' }]}>
              <Text style={[s.mainStatThreshTagTxt, { color: '#1A56DB', fontFamily: 'Inter_600SemiBold' }]}>الحد الأدنى</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={[s.mainStatThreshTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                {fmt(min)}
              </Text>
              <View style={[s.arrowChip, { backgroundColor: minOk ? '#ECFDF5' : '#FEF2F2' }]}>
                <Feather name={minOk ? 'arrow-up' : 'arrow-down'} size={11} color={minOk ? '#059669' : '#DC2626'} />
              </View>
            </View>
          </View>
          <View style={[s.mainStatBar, { backgroundColor: theme.border }]}>
            <View style={[s.mainStatBarFill, { backgroundColor: '#1A56DB', width: `${minPct}%` as any, opacity: 0.75 }]} />
          </View>
        </View>
      )}

      {/* شريط التارجيت (المشرف) — بنسبة بدون كسور */}
      {rep > 0 && (
        <View style={[s.mainStatThreshWrap, min > 0 ? { marginTop: 6 } : {}]}>
          <View style={s.mainStatThreshLabelRow}>
            <View style={[s.mainStatThreshTag, { backgroundColor: '#ECFDF5' }]}>
              <Text style={[s.mainStatThreshTagTxt, { color: '#059669', fontFamily: 'Inter_600SemiBold' }]}>التارجيت</Text>
            </View>
            <Text style={[s.mainStatThreshTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
              {repPct}% · {fmt(rep)}
            </Text>
          </View>
          <View style={[s.mainStatBar, { backgroundColor: theme.border }]}>
            <View style={[s.mainStatBarFill, { backgroundColor: '#059669', width: `${repPct}%` as any, opacity: 0.75 }]} />
          </View>
        </View>
      )}
    </View>
  );
}

// ══════════════════════════════════════════
//  SHARED COMPONENTS
// ══════════════════════════════════════════
function SectionHeader({ title, subtitle, theme, icon, iconColor }: any) {
  return (
    <View style={s.sectionHdr}>
      <View style={[s.sectionIcon, { backgroundColor: iconColor + '18' }]}>
        <Feather name={icon} size={16} color={iconColor} />
      </View>
      <View>
        <Text style={[s.sectionTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>{title}</Text>
        {subtitle && <Text style={[s.sectionSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>{subtitle}</Text>}
      </View>
    </View>
  );
}

function PerfMini({ icon, label, count, total, grad, theme, onPress }: any) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  const isEmpty = count === 0;
  return (
    <TouchableOpacity
      style={[s.perfMini, { backgroundColor: theme.surface, opacity: isEmpty ? 0.55 : 1 }]}
      onPress={onPress} activeOpacity={0.75}
    >
      <LinearGradient colors={grad} style={s.perfMiniIcon}>
        <Feather name={icon} size={16} color="#fff" />
      </LinearGradient>
      <Text style={[s.perfMiniCount, { color: grad[0], fontFamily: 'Inter_700Bold' }]}>{count}</Text>
      <Text style={[s.perfMiniLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]} numberOfLines={1}>{label}</Text>
      <View style={[s.perfMiniBar, { backgroundColor: theme.border }]}>
        <View style={[s.perfMiniBarFill, { backgroundColor: grad[0], width: `${pct}%` as any }]} />
      </View>
      <Text style={[s.perfMiniPct, { color: grad[0], fontFamily: 'Inter_600SemiBold' }]}>{pct}%</Text>
    </TouchableOpacity>
  );
}

function StatTile({ label, value, icon, color, bg, theme, onPress, subLabel, arrow, arrowColor, total }: any) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  const chipColor = arrow === 'up' ? '#059669' : (arrowColor || '#DC2626');
  const chipBg = arrow === 'up' ? '#ECFDF5' : arrow === 'down' ? '#FEF2F2' : 'transparent';
  return (
    <TouchableOpacity style={[s.statTile, { backgroundColor: theme.surface }]} onPress={onPress} activeOpacity={0.75}>
      <View style={[s.statTileIcon, { backgroundColor: bg }]}><Feather name={icon} size={18} color={color} /></View>
      <View style={s.statTileValRow}>
        <Text style={[s.statTileVal, { color, fontFamily: 'Inter_700Bold' }]}>{value}</Text>
        {arrow && (
          <View style={[s.arrowChip, { backgroundColor: chipBg }]}>
            <Feather name={arrow === 'up' ? 'arrow-up' : 'arrow-down'} size={11} color={chipColor} />
          </View>
        )}
      </View>
      <Text style={[s.statTileLbl, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]} numberOfLines={2}>{label}</Text>
      {total > 0 && arrow && (
        <View style={[s.statTileBarWrap, { backgroundColor: theme.border }]}>
          <View style={[s.statTileBarFill, { backgroundColor: chipColor, width: `${pct}%` as any }]} />
        </View>
      )}
      {subLabel && <Text style={[s.statTileSub, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>{subLabel}</Text>}
      <Feather name="chevron-left" size={11} color={theme.textTertiary} />
    </TouchableOpacity>
  );
}

function MetricBox({ label, value, isLow, arrow, theme, color }: any) {
  const c = isLow ? '#DC2626' : (color || theme.text);
  return (
    <View style={s.metricBox}>
      <View style={s.metricValRow}>
        {arrow === 'down' && <Feather name="arrow-down" size={10} color="#DC2626" />}
        {arrow === 'up' && <Feather name="arrow-up" size={10} color="#059669" />}
        <Text style={[s.metricVal, { color: c, fontFamily: 'Inter_700Bold' }]}>{fmt(value)}</Text>
      </View>
      <Text style={[s.metricLbl, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>{label}</Text>
    </View>
  );
}

function SmBadge({ icon, count, label, bg, color }: any) {
  return (
    <View style={[s.smBadge, { backgroundColor: bg }]}>
      <Feather name={icon} size={10} color={color} />
      <Text style={[s.smBadgeTxt, { color, fontFamily: 'Inter_500Medium' }]}>{count} {label}</Text>
    </View>
  );
}

function MiniTag({ label, bg, color }: any) {
  return (
    <View style={[s.miniTag, { backgroundColor: bg }]}>
      <Text style={[s.miniTagTxt, { color, fontFamily: 'Inter_600SemiBold' }]}>{label}</Text>
    </View>
  );
}

// ══════════════════════════════════════════
//  STYLES
// ══════════════════════════════════════════
const s = StyleSheet.create({
  root: { flex: 1 },
  header: { paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, gap: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  backBtn: { width: 36, height: 36, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { flex: 1, fontSize: 20, textAlign: 'right' },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14 },
  uploadBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6 },
  uploadBadgeTxt: { fontSize: 12 },
  center: { alignItems: 'center', paddingVertical: 80, gap: 12 },
  emptyTxt: { fontSize: 15, textAlign: 'center' },
  loadingWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 14 },
  loadingTxt: { fontSize: 15, textAlign: 'center' },
  // Supervisor header in rep list
  supHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 10,
    marginBottom: -4,
  },
  supHeaderIcon: { width: 34, height: 34, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  supHeaderName: { fontSize: 15 },
  supHeaderCode: { fontSize: 12, marginTop: 2 },
  // Rep list
  repCard: {
    borderRadius: 18, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  repCardAccent: { height: 4 },
  repCardBody: { padding: 16, gap: 12 },
  repCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  repAvatar: { width: 52, height: 52, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },
  repAvatarTxt: { color: '#fff', fontSize: 22 },
  repName: { fontSize: 17, marginBottom: 3 },
  locBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 4, backgroundColor: '#ECFDF5', borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3, alignSelf: 'flex-start' },
  locTxt: { fontSize: 10, color: '#059669' },
  repDeviceRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, alignItems: 'center' },
  repDeviceBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  repDeviceTxt: { fontSize: 11 },
  repDivider: { height: 1 },
  repStatsRow: { flexDirection: 'row', alignItems: 'center' },
  repStatCell: { flex: 1, alignItems: 'center', gap: 3 },
  repStatVal: { fontSize: 14 },
  repStatLbl: { fontSize: 10 },
  repStatSep: { width: 1, height: 32 },
  smBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
  smBadgeTxt: { fontSize: 10 },
  // Section header
  sectionHdr: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 22, marginBottom: 12 },
  sectionIcon: { width: 34, height: 34, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  sectionTitle: { fontSize: 15, letterSpacing: 0.2 },
  sectionSub: { fontSize: 12, marginTop: 1 },
  // Perf card
  perfRow: { flexDirection: 'row', gap: 10, marginBottom: 4 },
  perfMini: {
    flex: 1, borderRadius: 18, padding: 14, alignItems: 'center', gap: 5,
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  perfMiniIcon: { width: 40, height: 40, borderRadius: 12, justifyContent: 'center', alignItems: 'center', marginBottom: 2 },
  perfMiniCount: { fontSize: 26, lineHeight: 30 },
  perfMiniLabel: { fontSize: 11, textAlign: 'center' },
  perfMiniBar: { width: '100%', height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 2 },
  perfMiniBarFill: { height: '100%', borderRadius: 2 },
  perfMiniPct: { fontSize: 10 },
  perfCard: {
    flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 16, padding: 15, marginBottom: 10,
    shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  perfIcon: { width: 46, height: 46, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  perfLabel: { fontSize: 15, marginBottom: 2 },
  perfDesc: { fontSize: 12, marginBottom: 4 },
  perfCount: { fontSize: 24 },
  perfBarWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  perfBarTrack: { flex: 1, height: 5, borderRadius: 3, overflow: 'hidden' },
  perfBarFill: { height: '100%', borderRadius: 3 },
  perfPct: { fontSize: 11 },
  // Stat grid (التفاصيل العامة)
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statTile: {
    width: '47.5%', borderRadius: 16, padding: 14, alignItems: 'center', gap: 5,
    shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 6, shadowOffset: { width: 0, height: 1 }, elevation: 1,
  },
  statTileIcon: { width: 44, height: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  statTileValRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statTileVal: { fontSize: 24 },
  statTileLbl: { fontSize: 12, textAlign: 'center' },
  statTileSub: { fontSize: 10, textAlign: 'center' },
  statTileBarWrap: { width: '100%', height: 4, borderRadius: 2, overflow: 'hidden' },
  statTileBarFill: { height: '100%', borderRadius: 2 },
  // Main stats 2x2 (إحصائيات المبيعات)
  mainStatsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 4 },
  mainStatCard: {
    width: '47.5%', borderRadius: 16, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  mainStatTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 10 },
  mainStatLabel: { fontSize: 13, flex: 1 },
  mainStatBottom: { paddingHorizontal: 14, paddingTop: 8, paddingBottom: 10, gap: 4 },
  mainStatProjectedRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  mainStatProjectedTxt: { fontSize: 11 },
  mainStatValue: { fontSize: 22 },
  mainStatThreshWrap: { paddingHorizontal: 14, paddingBottom: 10, gap: 4 },
  mainStatThreshLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  mainStatThreshTag: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  mainStatThreshTagTxt: { fontSize: 10 },
  mainStatBar: { height: 4, borderRadius: 2, overflow: 'hidden' },
  mainStatBarFill: { height: '100%', borderRadius: 2 },
  mainStatThreshTxt: { fontSize: 10 },
  // Service grid (تفاصيل الخدمات)
  serviceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 8 },
  serviceCard: {
    width: '47.5%', borderRadius: 14, overflow: 'hidden', flexDirection: 'row',
    shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 6, shadowOffset: { width: 0, height: 1 }, elevation: 1,
  },
  serviceAccent: { width: 4 },
  serviceBody: { flex: 1, padding: 12, gap: 4 },
  serviceHdr: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  serviceLabel: { fontSize: 12, flex: 1 },
  serviceValue: { fontSize: 18 },
  arrowChip: { width: 22, height: 22, borderRadius: 7, justifyContent: 'center', alignItems: 'center' },
  serviceThreshRow: { gap: 3 },
  serviceThreshBar: { height: 4, borderRadius: 2, overflow: 'hidden' },
  serviceThreshFill: { height: '100%', borderRadius: 2 },
  serviceThreshTxt: { fontSize: 10 },
  dayBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12 },
  dayBadgeTxt: { fontSize: 12, flex: 1 },
  // Merchant card
  merchantCard: {
    borderRadius: 16, marginBottom: 10, borderWidth: 1,
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
    overflow: 'hidden',
  },
  merchantHdrRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1,
  },
  merchantStatusDot: { width: 10, height: 10, borderRadius: 5 },
  merchantName: { fontSize: 14, marginBottom: 1 },
  merchantId: { fontSize: 11 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 5 },
  statusPillTxt: { fontSize: 11 },
  // Cash box
  cashBox: { margin: 12, borderRadius: 12, padding: 12, gap: 10 },
  cashRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cashTotal: { fontSize: 15, flex: 1 },
  cashDetailsRow: { flexDirection: 'row', gap: 10 },
  cashChip: { flex: 1, borderRadius: 10, padding: 10, alignItems: 'center', gap: 3 },
  cashChipLabel: { fontSize: 11 },
  cashChipVal: { fontSize: 15 },
  // Metrics
  metricsGrid: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 10,
  },
  metricDivider: { width: 1, height: 36, marginHorizontal: 4 },
  metricBox: { flex: 1, alignItems: 'center', gap: 3 },
  metricValRow: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  metricVal: { fontSize: 13 },
  metricLbl: { fontSize: 10 },
  // Inactive
  inactiveBox: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 12, borderRadius: 10, padding: 10 },
  inactiveTxt: { fontSize: 13, flex: 1 },
  miniTag: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  miniTagTxt: { fontSize: 11 },
});
