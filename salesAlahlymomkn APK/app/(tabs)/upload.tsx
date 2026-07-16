import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Platform,
  ActivityIndicator, Modal, TextInput, KeyboardAvoidingView, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import {
  collection, doc, setDoc, deleteDoc, onSnapshot, getDocs, getDoc, writeBatch,
} from 'firebase/firestore';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import * as XLSX from 'xlsx';

import AsyncStorage from '@react-native-async-storage/async-storage';

import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { useReportSettings, evaluateColumnValue, getSalesCol, getAirtimeCol } from '@/context/ReportSettingsContext';
import { db } from '@/constants/firebase';
import { UploadInfo } from '@/types';

const PROTECTED_COLUMNS: string[] = ['متوقع'];

type UploadStatus = 'idle' | 'picking' | 'awaitingDay' | 'processing' | 'uploading' | 'success' | 'error';

export default function UploadScreen() {
  const { theme } = useTheme();
  const { currentUser, isAreaManager, isSuperAdmin } = useAuth();
  const { settings } = useReportSettings();
  const insets = useSafeAreaInsets();
  const webTop = Platform.OS === 'web' ? 67 : 0;

  const canUpload = isAreaManager;

  const [status, setStatus] = useState<UploadStatus>('idle');
  const [msg, setMsg] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [progressStep, setProgressStep] = useState('');

  // Day modal state
  const [dayModalVisible, setDayModalVisible] = useState(false);
  const [pendingFile, setPendingFile] = useState<any>(null);
  const [dayInput, setDayInput] = useState('');
  const [daysInMonthInput, setDaysInMonthInput] = useState('30');
  const [monthLabel, setMonthLabel] = useState('');

  // SuperAdmin data management state
  const [supervisors, setSupervisors] = useState<any[]>([]);
  const [uploadInfoMap, setUploadInfoMap] = useState<Record<string, any>>({});
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!isSuperAdmin) return;
    const unsub1 = onSnapshot(collection(db, 'users'), (snap) => {
      const sups = snap.docs.map((d) => d.data()).filter((u: any) => u.role === 'areaManager');
      setSupervisors(sups);
    });
    const unsub2 = onSnapshot(collection(db, 'uploadInfo'), (snap) => {
      const map: Record<string, any> = {};
      snap.docs.forEach((d) => { map[d.id] = d.data(); });
      setUploadInfoMap(map);
    });
    return () => { unsub1(); unsub2(); };
  }, [isSuperAdmin]);

  const handleDeleteData = (sup: any) => {
    const supName = sup.displayName || sup.username;
    Alert.alert(
      'حذف بيانات المشرف',
      `هل أنت متأكد من حذف بيانات المشرف:\n\n"${supName}" (${sup.username})؟\n\nلا يمكن التراجع عن هذا الإجراء.`,
      [
        { text: 'إلغاء', style: 'cancel' },
        {
          text: 'حذف البيانات',
          style: 'destructive',
          onPress: async () => {
            setDeletingId(sup.id);
            try {
              // Delete chunks by ID using stored chunkCount (no data download)
              const metaSnap = await getDoc(doc(db, 'salesData', sup.id));
              const oldCount: number = metaSnap.exists() ? (metaSnap.data()?.chunkCount || 0) : 0;
              if (oldCount > 0) {
                const delBatch = writeBatch(db);
                for (let i = 0; i < oldCount; i++) {
                  delBatch.delete(doc(db, 'salesData', sup.id, 'chunks', String(i)));
                }
                await delBatch.commit();
              }
              await deleteDoc(doc(db, 'salesData', sup.id));
              // Delete salesSummary rep docs and metadata doc
              const summaryMetaSnap = await getDoc(doc(db, 'salesSummary', sup.id));
              const repKeys: string[] = summaryMetaSnap.exists() ? (summaryMetaSnap.data()?.repKeys || []) : [];
              if (repKeys.length > 0) {
                for (let rb = 0; rb < repKeys.length; rb += 490) {
                  const dBatch = writeBatch(db);
                  for (const k of repKeys.slice(rb, rb + 490)) {
                    dBatch.delete(doc(db, 'salesSummary', sup.id, 'reps', k));
                  }
                  await dBatch.commit();
                }
              }
              await deleteDoc(doc(db, 'salesSummary', sup.id));
              await deleteDoc(doc(db, 'uploadInfo', sup.id));
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            } catch (e: any) {
              Alert.alert('خطأ', e.message || 'حدث خطأ أثناء الحذف');
            } finally {
              setDeletingId(null);
            }
          },
        },
      ]
    );
  };

  if (!canUpload) {
    if (isSuperAdmin) {
      // SuperAdmin → data management panel
      return (
        <View style={[s.root, { backgroundColor: theme.background }]}>
          <ScrollView
            contentContainerStyle={{ paddingTop: insets.top + webTop + 16, paddingBottom: insets.bottom + 84 + 24, paddingHorizontal: 16, gap: 16 }}
            showsVerticalScrollIndicator={false}
          >
            {/* Header */}
            <View style={s.pageHeader}>
              <View style={[s.pageIconWrap, { backgroundColor: '#FEF2F2' }]}>
                <Feather name="database" size={26} color="#DC2626" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.pageTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>إدارة البيانات</Text>
                <Text style={[s.pageSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
                  بيانات كل مشرف — يمكنك الحذف بأمان
                </Text>
              </View>
            </View>

            {/* Info note */}
            <View style={[s.noteBox, { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' }]}>
              <Feather name="alert-triangle" size={16} color="#DC2626" />
              <Text style={[s.noteTxt, { color: '#DC2626', fontFamily: 'Inter_400Regular' }]}>
                حذف البيانات لا يمكن التراجع عنه. تأكد من اسم المشرف قبل الحذف.
              </Text>
            </View>

            {supervisors.length === 0 ? (
              <View style={s.center}>
                <Feather name="users" size={48} color={theme.textTertiary} />
                <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>لا يوجد مشرفون مسجلون</Text>
              </View>
            ) : (
              supervisors.map((sup) => {
                const info = uploadInfoMap[sup.id];
                const hasData = !!info;
                const supName = sup.displayName || sup.username;
                const isDeleting = deletingId === sup.id;
                return (
                  <View key={sup.id} style={[s.supCard, { backgroundColor: theme.surface }]}>
                    {/* Supervisor identity */}
                    <View style={s.supCardHeader}>
                      <View style={[s.supAvatar, { backgroundColor: '#1A56DB' }]}>
                        <Feather name="shield" size={20} color="#fff" />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.supName, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>{supName}</Text>
                        <Text style={[s.supCode, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                          كود الدخول: {sup.username}
                        </Text>
                      </View>
                      <View style={[s.dataBadge, { backgroundColor: hasData ? '#ECFDF5' : theme.background }]}>
                        <Feather name={hasData ? 'check-circle' : 'x-circle'} size={14} color={hasData ? '#059669' : theme.textTertiary} />
                        <Text style={[s.dataBadgeTxt, { color: hasData ? '#059669' : theme.textTertiary, fontFamily: 'Inter_600SemiBold' }]}>
                          {hasData ? 'يوجد بيانات' : 'لا بيانات'}
                        </Text>
                      </View>
                    </View>

                    {/* Upload info */}
                    {info && (
                      <View style={[s.uploadInfoBox, { backgroundColor: theme.background }]}>
                        <View style={s.uploadInfoRow}>
                          <Feather name="calendar" size={13} color={theme.textTertiary} />
                          <Text style={[s.uploadInfoTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
                            تقرير ليوم {info.currentDay} — {info.monthLabel}
                          </Text>
                        </View>
                        <View style={s.uploadInfoRow}>
                          <Feather name="clock" size={13} color={theme.textTertiary} />
                          <Text style={[s.uploadInfoTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
                            رُفع: {new Date(info.uploadedAt).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </Text>
                        </View>
                      </View>
                    )}

                    {/* Delete button — only if there is data */}
                    {hasData && (
                      <TouchableOpacity
                        style={[s.deleteBtn, { opacity: isDeleting ? 0.6 : 1 }]}
                        onPress={() => handleDeleteData(sup)}
                        disabled={isDeleting}
                        activeOpacity={0.8}
                      >
                        {isDeleting ? (
                          <ActivityIndicator size="small" color="#fff" />
                        ) : (
                          <Feather name="trash-2" size={16} color="#fff" />
                        )}
                        <Text style={[s.deleteBtnTxt, { fontFamily: 'Inter_700Bold' }]}>
                          {isDeleting ? 'جارٍ الحذف...' : `حذف بيانات ${supName}`}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      );
    }

    return (
      <View style={[s.root, { backgroundColor: theme.background, justifyContent: 'center', alignItems: 'center', padding: 32 }]}>
        <View style={[s.deniedIcon, { backgroundColor: theme.dangerLight }]}>
          <Feather name="lock" size={36} color={theme.danger} />
        </View>
        <Text style={[s.deniedTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
          ليس لديك صلاحية رفع الملفات
        </Text>
        <Text style={[s.deniedSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
          تواصل مع المشرف لرفع بيانات الشهر.
        </Text>
      </View>
    );
  }

  const pickFile = async () => {
    try {
      setStatus('picking');
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', '*/*'],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) { setStatus('idle'); return; }
      const file = result.assets[0];

      // Ask for day before processing
      const today = new Date();
      setDayInput(String(today.getDate()));
      const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
      setDaysInMonthInput(String(lastDay));
      const monthNames = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
      setMonthLabel(`${monthNames[today.getMonth()]} ${today.getFullYear()}`);
      setPendingFile(file);
      setStatus('awaitingDay');
      setDayModalVisible(true);
    } catch (err: any) {
      setStatus('error');
      setMsg(err.message || 'حدث خطأ أثناء اختيار الملف');
    }
  };

  const confirmDay = async () => {
    const day = parseInt(dayInput, 10);
    const total = parseInt(daysInMonthInput, 10);
    if (!day || day < 1 || day > 31 || !total || total < 28 || total > 31) return;
    setDayModalVisible(false);
    if (pendingFile) {
      await processFile(pendingFile, day, total, monthLabel);
      setPendingFile(null);
    }
  };

  const cancelDay = () => {
    setDayModalVisible(false);
    setPendingFile(null);
    setStatus('idle');
  };

  const processFile = async (file: any, uploadDay: number, totalDays: number, mLabel: string) => {
    try {
      setStatus('processing');
      setProgressPct(0);
      setProgressStep('قراءة الملف...');
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

      let workbook: XLSX.WorkBook;
      if (Platform.OS === 'web') {
        const response = await fetch(file.uri);
        const buffer = await response.arrayBuffer();
        workbook = XLSX.read(new Uint8Array(buffer), { type: 'array' });
      } else {
        // Read as base64 string and let XLSX parse it directly — avoids atob issues on Android
        const base64 = await FileSystem.readAsStringAsync(file.uri, { encoding: 'base64' as any });
        workbook = XLSX.read(base64, { type: 'base64' });
      }
      const sheetName = settings.sheetName;
      const worksheet = workbook.Sheets[sheetName];

      if (!worksheet) {
        setStatus('error');
        setMsg(`لم يتم العثور على الشيت "${sheetName}".\nالشيتات الموجودة: ${workbook.SheetNames.join(', ')}`);
        return;
      }

      setProgressPct(15);
      setProgressStep('تحليل بيانات الشيت...');
      const jsonData: any[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: null });
      if (jsonData.length < 2) { setStatus('error'); setMsg('الملف لا يحتوي على بيانات'); return; }

      const headers: string[] = jsonData[0].map((h: any) => String(h ?? ''));
      const monthPattern = new RegExp(settings.monthColumnPattern || '^\\d{2}/\\d{4}$');
      const monthCols = headers.map((h, i) => ({ h, i })).filter(({ h }) => monthPattern.test(h));

      if (monthCols.length === 0) { setStatus('error'); setMsg('لم يتم العثور على أعمدة الشهور (MM/YYYY)'); return; }

      const bestMonthCol = monthCols.reduce((best, col) => {
        const count = jsonData.slice(1).filter((row) => row[col.i] !== null && row[col.i] !== '').length;
        const bestCount = jsonData.slice(1).filter((row) => row[best.i] !== null && row[best.i] !== '').length;
        return count > bestCount ? col : best;
      }, monthCols[0]);

      // Firebase forbids . # $ / [ ] in keys — sanitize all column headers
      const sanitizeKey = (k: string) => k.replace(/[.#$[\]/]/g, '_');
      const safeRepCol = sanitizeKey(settings.repColumnName);
      const safeCenterCol = sanitizeKey(settings.centerColumnName);

      const selectedMonth = bestMonthCol.h;

      // Keep ALL rows that have a rep name and center name — no month-column filter
      // (the month column is used only for the label, not for row inclusion)
      const airtimeCol = sanitizeKey(getAirtimeCol(settings));
      const processedData = jsonData.slice(1)
        .map((row) => {
          const obj: Record<string, any> = {};
          headers.forEach((h, i) => { if (h) obj[sanitizeKey(h)] = row[i] ?? null; });

          // Auto-calculate expected airtime if not present in sheet
          // Formula: currentValue / currentDay × totalDaysInMonth
          if (!obj['متوقع'] || obj['متوقع'] === null) {
            const currentAirtime = Number(obj[airtimeCol] || 0);
            obj['متوقع'] = uploadDay > 0 ? Math.round((currentAirtime / uploadDay) * totalDays) : 0;
          }

          return obj;
        })
        .filter((row) => row[safeRepCol] && row[safeCenterCol]);

      setProgressPct(30);
      setProgressStep(`معالجة ${processedData.length.toLocaleString('en-US')} سجل...`);

      // ── Column filtering: keep only enabled columns (user decides everything) ──
      const sheetCols = settings.sheetColumns || [];
      const pendingRefresh = settings.pendingColumnsRefresh || false;
      const cleanHeaders = headers.filter((h) => h.trim() !== '');

      if (pendingRefresh || sheetCols.length === 0) {
        // Capture all column names on first upload or after refresh request
        const newSheetCols = cleanHeaders.map((name) => ({ name, enabled: true }));
        await setDoc(doc(db, 'reportSettings', 'config'), { sheetColumns: newSheetCols, pendingColumnsRefresh: false }, { merge: true });
      }

      // Determine which raw (sanitized) column names are enabled — user controls all columns
      const enabledColsSet: Set<string> | null = (!pendingRefresh && sheetCols.length > 0)
        ? new Set(sheetCols.filter((c: any) => c.enabled).map((c: any) => sanitizeKey(c.name)))
        : null; // null = keep all (first upload or refresh)

      // Apply column filter — only keep enabled columns, no forced overrides
      const filteredData: Record<string, any>[] = enabledColsSet
        ? processedData.map((row) => {
            const out: Record<string, any> = {};
            for (const [k, v] of Object.entries(row)) {
              if (enabledColsSet.has(k) || PROTECTED_COLUMNS.includes(k)) out[k] = v;
            }
            return out;
          })
        : processedData;

      setProgressPct(40);
      setProgressStep('تقسيم البيانات إلى أجزاء...');
      setStatus('uploading');
      const supId = currentUser!.id;

      // Split into chunks based on byte size to stay under Firestore 1MB limit
      // Target 850KB per chunk (accurate byte count via Blob)
      const MAX_CHUNK_BYTES = 850_000;
      const chunks: any[][] = [];
      let currentChunk: any[] = [];
      let currentBytes = 0;
      for (const row of filteredData) {
        const rowBytes = new Blob([JSON.stringify(row)]).size;
        if (currentChunk.length > 0 && currentBytes + rowBytes > MAX_CHUNK_BYTES) {
          chunks.push(currentChunk);
          currentChunk = [];
          currentBytes = 0;
        }
        currentChunk.push(row);
        currentBytes += rowBytes;
      }
      if (currentChunk.length > 0) chunks.push(currentChunk);

      // Delete ALL existing chunks (using getDocs to catch any orphaned chunks from old uploads)
      const BATCH_LIMIT = 490;
      setProgressPct(45);
      setProgressStep('حذف البيانات القديمة...');
      const oldChunksSnap = await getDocs(collection(db, 'salesData', supId, 'chunks'));
      if (oldChunksSnap.docs.length > 0) {
        for (let b = 0; b < oldChunksSnap.docs.length; b += BATCH_LIMIT) {
          const delBatch = writeBatch(db);
          oldChunksSnap.docs.slice(b, b + BATCH_LIMIT).forEach((d) => delBatch.delete(d.ref));
          await delBatch.commit();
        }
      }

      // Write each chunk individually to avoid batch payload size limit (11MB)
      for (let i = 0; i < chunks.length; i++) {
        const chunkPct = Math.round(50 + (i / chunks.length) * 35);
        setProgressPct(chunkPct);
        setProgressStep(`رفع الجزء ${i + 1} من ${chunks.length}...`);
        await setDoc(doc(db, 'salesData', supId, 'chunks', String(i)), { rows: chunks[i] });
      }

      setProgressPct(87);
      setProgressStep('حفظ البيانات الوصفية...');
      // Write metadata doc (triggers listeners in report/dashboard/targets)
      await setDoc(doc(db, 'salesData', supId), { chunkCount: chunks.length, rowCount: filteredData.length });

      // Save available column names for settings picker (merge so other fields stay)
      // (cleanHeaders already declared above in column filtering section)
      await setDoc(
        doc(db, 'reportSettings', 'config'),
        { availableRawColumns: cleanHeaders },
        { merge: true },
      );

      const info: UploadInfo = {
        currentDay: uploadDay,
        totalDays,
        uploadedAt: Date.now(),
        monthLabel: mLabel || selectedMonth,
      };
      await setDoc(doc(db, 'uploadInfo', supId), info);

      // ── Compute & write per-rep salesSummary ──────────────────────────────
      // This enables instant dashboard loading: summary docs are tiny (<2KB each)
      // and replace the need to download all chunks just to show stats.
      const _mCol = settings.maintenanceColumnName;
      const _mId = settings.maintenanceIdentifier;
      const _exc = settings.exclusionSettings;
      const _cashRiskCols: string[] = (settings.cashRiskColumns || []).map(sanitizeKey);
      const _cashRiskThreshold: number = settings.cashRiskThreshold ?? 50000;
      const _noSalesCol = settings.columns?.find((c: any) => c.id === settings.noSalesColumnId);
      const _noAirtimeCol = settings.columns?.find((c: any) => c.id === settings.noAirtimeColumnId);

      const _safeMCol = _mCol ? sanitizeKey(_mCol) : '';
      const _isMaintRow = (row: Record<string, any>) => {
        if (!_safeMCol) return false;
        if (_mId === 'notempty') return !!( row[_safeMCol] && String(row[_safeMCol]).trim() !== '');
        return String(row[_safeMCol] || '').trim() === String(_mId).trim();
      };
      const _isExclRow = (row: Record<string, any>) => {
        if (!_exc) return false;
        if (_exc.excludeMaintenance && _isMaintRow(row)) return true;
        const cVal = String(row[safeCenterCol] || '').trim();
        if (_exc.excludedCenterNames?.some((n: string) => String(n).trim() === cVal)) return true;
        if (_exc.columnConditions?.some((c: any) => {
          if (!c.columnName) return false;
          const _safeCC = sanitizeKey(c.columnName);
          const _ccTarget = c.value == null ? '' : String(c.value).trim();
          const _ccRow = String(row[_safeCC] ?? '').trim();
          if (!(_safeCC in row) && _ccTarget === '') return false;
          return _ccRow === _ccTarget;
        })) return true;
        return false;
      };
      const _getSalesV = (row: Record<string, any>) =>
        _noSalesCol ? evaluateColumnValue(_noSalesCol, row) : Number(row['مبيعات متوقعه'] || 0);
      const _getAirtimeV = (row: Record<string, any>) =>
        _noAirtimeCol ? evaluateColumnValue(_noAirtimeCol, row) : Number(row['متوقع'] || 0);

      setProgressPct(90);
      setProgressStep('حساب ملخصات المناديب...');
      // Group rows by rep name
      const repGroupMap: Record<string, Record<string, any>[]> = {};
      for (const row of filteredData) {
        const rName = String(row[safeRepCol] || '');
        if (rName) {
          if (!repGroupMap[rName]) repGroupMap[rName] = [];
          repGroupMap[rName].push(row);
        }
      }

      // Delete old rep summary docs that no longer exist in the new upload
      const oldSummaryMeta = await getDoc(doc(db, 'salesSummary', supId));
      const oldRepKeys: string[] = oldSummaryMeta.exists() ? (oldSummaryMeta.data()?.repKeys || []) : [];
      const newRepKeys = Object.keys(repGroupMap).map((r) => sanitizeKey(r));
      const removedKeys = oldRepKeys.filter((k) => !newRepKeys.includes(k));
      if (removedKeys.length > 0) {
        for (let rb = 0; rb < removedKeys.length; rb += BATCH_LIMIT) {
          const delBatch = writeBatch(db);
          for (const k of removedKeys.slice(rb, rb + BATCH_LIMIT)) {
            delBatch.delete(doc(db, 'salesSummary', supId, 'reps', k));
          }
          await delBatch.commit();
        }
      }

      // Write per-rep summary documents (batched, 490 per batch)
      const repEntries = Object.entries(repGroupMap);
      for (let rb = 0; rb < repEntries.length; rb += BATCH_LIMIT) {
        const sumBatch = writeBatch(db);
        for (const [repName, repRows] of repEntries.slice(rb, rb + BATCH_LIMIT)) {
          const maintRows = repRows.filter(_isMaintRow);
          const exclRows = repRows.filter((r) => !_isMaintRow(r) && _isExclRow(r));
          const includedRows = repRows.filter((r) => !_isMaintRow(r) && !_isExclRow(r));
          // noLogin = all excluded non-maintenance devices
          const noLoginRows = exclRows;
          const activeRows = includedRows;
          const cashRiskRows = includedRows.filter((r) => {
            const total = _cashRiskCols.reduce((s: number, c: string) => s + Number(r[c] || 0), 0);
            return total > _cashRiskThreshold;
          });
          const lowSalesRows = includedRows.filter((r) => _getSalesV(r) < settings.minSalesThreshold);
          const lowAirtimeRows = includedRows.filter((r) => _getAirtimeV(r) < settings.minAirtimeThreshold);
          const goodRows = activeRows.filter(
            (r) => _getSalesV(r) >= settings.minSalesThreshold && _getAirtimeV(r) >= settings.minAirtimeThreshold,
          );
          const interveneRows = activeRows.filter(
            (r) => _getSalesV(r) < settings.minSalesThreshold && _getAirtimeV(r) < settings.minAirtimeThreshold,
          );
          // Sum all numeric columns for included rows (enables evaluateColumnValue on summaries)
          const columnTotals: Record<string, number> = {};
          for (const row of includedRows) {
            for (const [key, val] of Object.entries(row)) {
              if (val !== null && val !== undefined && val !== '' && !isNaN(Number(val))) {
                columnTotals[key] = (columnTotals[key] || 0) + Number(val);
              }
            }
          }
          // Also store totals across ALL rows (including maintenance) for hero card
          const totalSalesAll = repRows.reduce((s, r) => s + Number(r[sanitizeKey(getSalesCol(settings))] || 0), 0);
          const totalAirtimeAll = repRows.reduce((s, r) => s + Number(r[sanitizeKey(getAirtimeCol(settings))] || 0), 0);

          sumBatch.set(doc(db, 'salesSummary', supId, 'reps', sanitizeKey(repName)), {
            repName,
            _supId: supId,
            merchantCount: repRows.length,
            maintenanceCount: maintRows.length,
            excludedCount: exclRows.length,
            includedCount: includedRows.length,
            noLoginCount: noLoginRows.length,
            activeCount: activeRows.length,
            cashRiskCount: cashRiskRows.length,
            lowSalesCount: lowSalesRows.length,
            lowAirtimeCount: lowAirtimeRows.length,
            goodCount: goodRows.length,
            interveneCount: interveneRows.length,
            columnTotals,
            totalSalesAll,
            totalAirtimeAll,
          });
        }
        await sumBatch.commit();
      }
      setProgressPct(97);
      setProgressStep('اكتمال الرفع...');
      // Write salesSummary version metadata (tiny doc, used for version tracking)
      await setDoc(doc(db, 'salesSummary', supId), {
        rowCount: filteredData.length,
        repKeys: newRepKeys,
        updatedAt: Date.now(),
      });

      setProgressPct(100);
      setStatus('success');
      setMsg(`✓ تم رفع ${filteredData.length.toLocaleString('en-US')} سجل — تقرير ليوم ${uploadDay} — ${selectedMonth}`);
      // Clear all local summary caches so all users get fresh data from Firestore
      AsyncStorage.getAllKeys().then((keys) => {
        const cacheKeys = keys.filter((k) => k.startsWith('summaryCache_'));
        if (cacheKeys.length > 0) AsyncStorage.multiRemove(cacheKeys).catch(() => {});
      }).catch(() => {});
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err: any) {
      setStatus('error');
      setMsg(err.message || 'حدث خطأ أثناء معالجة الملف');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };

  const isDayValid = parseInt(dayInput, 10) >= 1 && parseInt(dayInput, 10) <= 31;
  const isTotalValid = parseInt(daysInMonthInput, 10) >= 28 && parseInt(daysInMonthInput, 10) <= 31;

  return (
    <View style={[s.root, { backgroundColor: theme.background }]}>
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + webTop + 16, paddingBottom: insets.bottom + 84 + 24, paddingHorizontal: 16, gap: 20 }}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Page header ── */}
        <View style={s.pageHeader}>
          <View style={[s.pageIconWrap, { backgroundColor: '#EBF0FF' }]}>
            <Feather name="upload-cloud" size={26} color="#1A56DB" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[s.pageTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>رفع بيانات الشهر</Text>
            <Text style={[s.pageSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
              الشيت: {settings.sheetName}
            </Text>
          </View>
        </View>

        {/* ── Upload card ── */}
        <UploadCard
          status={status}
          message={msg}
          onPress={pickFile}
          onRetry={() => { setStatus('idle'); setMsg(''); setProgressPct(0); setProgressStep(''); }}
          theme={theme}
          progressPct={progressPct}
          progressStep={progressStep}
        />

      </ScrollView>

      {/* Day Modal */}
      <Modal visible={dayModalVisible} transparent animationType="fade" onRequestClose={cancelDay}>
        <KeyboardAvoidingView style={s.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[s.modalCard, { backgroundColor: theme.surface }]}>
            <View style={[s.modalIconWrap, { backgroundColor: '#EBF0FF' }]}>
              <Feather name="calendar" size={28} color="#1A56DB" />
            </View>
            <Text style={[s.modalTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
              تحديد يوم الرفع
            </Text>
            <Text style={[s.modalSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
              لحساب المتوقع الصحيح لكل مندوب، حدد اليوم الحالي من الشهر
            </Text>
            <Text style={[s.modalMonth, { color: theme.primary, fontFamily: 'Inter_600SemiBold' }]}>
              {monthLabel}
            </Text>

            <View style={s.modalFields}>
              <View style={s.fieldGroup}>
                <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                  اليوم الحالي
                </Text>
                <TextInput
                  style={[s.fieldInput, { backgroundColor: theme.background, color: theme.text, borderColor: isDayValid ? theme.primary : theme.danger, fontFamily: 'Inter_700Bold' }]}
                  value={dayInput}
                  onChangeText={setDayInput}
                  keyboardType="number-pad"
                  maxLength={2}
                  textAlign="center"
                  placeholder="15"
                  placeholderTextColor={theme.textTertiary}
                />
                <Text style={[s.fieldHint, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>من 1 إلى 31</Text>
              </View>

              <View style={[s.fieldDivider, { backgroundColor: theme.border }]} />

              <View style={s.fieldGroup}>
                <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                  أيام الشهر
                </Text>
                <TextInput
                  style={[s.fieldInput, { backgroundColor: theme.background, color: theme.text, borderColor: isTotalValid ? theme.primary : theme.danger, fontFamily: 'Inter_700Bold' }]}
                  value={daysInMonthInput}
                  onChangeText={setDaysInMonthInput}
                  keyboardType="number-pad"
                  maxLength={2}
                  textAlign="center"
                  placeholder="30"
                  placeholderTextColor={theme.textTertiary}
                />
                <Text style={[s.fieldHint, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>28 / 29 / 30 / 31</Text>
              </View>
            </View>

            {isDayValid && isTotalValid && (
              <View style={[s.expectedPreview, { backgroundColor: theme.primaryLight }]}>
                <Feather name="trending-up" size={14} color={theme.primary} />
                <Text style={[s.expectedTxt, { color: theme.primary, fontFamily: 'Inter_500Medium' }]}>
                  المتوقع = الهدف الشهري × {parseInt(dayInput)} ÷ {parseInt(daysInMonthInput)}
                  {' = '}
                  {Math.round((parseInt(dayInput) / parseInt(daysInMonthInput)) * 100)}% من الهدف
                </Text>
              </View>
            )}

            <View style={s.modalBtns}>
              <TouchableOpacity style={[s.modalBtnCancel, { borderColor: theme.border }]} onPress={cancelDay}>
                <Text style={[s.modalBtnCancelTxt, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>إلغاء</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.modalBtnOk, { backgroundColor: isDayValid && isTotalValid ? '#1A56DB' : theme.border, opacity: isDayValid && isTotalValid ? 1 : 0.5 }]}
                onPress={confirmDay}
                disabled={!isDayValid || !isTotalValid}
              >
                <Text style={[s.modalBtnOkTxt, { fontFamily: 'Inter_700Bold' }]}>متابعة الرفع</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

function InfoStep({ num, text, color, theme }: any) {
  return (
    <View style={s.infoStep}>
      <View style={[s.infoStepNum, { backgroundColor: color + '25' }]}>
        <Text style={[s.infoStepNumTxt, { color, fontFamily: 'Inter_700Bold' }]}>{num}</Text>
      </View>
      <Text style={[s.infoStepTxt, { color, fontFamily: 'Inter_400Regular', opacity: 0.88 }]}>{text}</Text>
    </View>
  );
}

function UploadCard({ status, message, onPress, onRetry, theme, progressPct, progressStep }: any) {
  const isLoading = status === 'picking' || status === 'processing' || status === 'uploading' || status === 'awaitingDay';
  const showProgress = (status === 'processing' || status === 'uploading') && progressPct > 0;
  const statusLabels: Record<string, string> = {
    picking: 'اختيار الملف...', awaitingDay: 'في انتظار تحديد اليوم...',
    processing: 'معالجة البيانات...', uploading: 'رفع البيانات...',
    success: 'تم الرفع بنجاح', error: 'حدث خطأ', idle: '',
  };
  return (
    <TouchableOpacity
      style={[s.uploadCard, { backgroundColor: theme.surface }]}
      onPress={onPress}
      disabled={isLoading}
      activeOpacity={0.8}
    >
      <LinearGradient colors={['#1A56DB', '#3B82F6']} style={s.uploadCardHeader}>
        <Feather name="calendar" size={22} color="#fff" />
        <View style={{ flex: 1 }}>
          <Text style={[s.uploadTitle, { fontFamily: 'Inter_700Bold' }]}>بيانات الشهر الحالي</Text>
          <Text style={[s.uploadSubtitle, { fontFamily: 'Inter_400Regular' }]}>اضغط لاختيار ملف Excel</Text>
        </View>
        {isLoading ? <ActivityIndicator color="#fff" size="small" /> : <Feather name="upload-cloud" size={22} color="#fff" />}
      </LinearGradient>
      <View style={s.uploadBody}>
        {status === 'idle' ? (
          <View style={[s.dropZone, { borderColor: theme.border }]}>
            <Feather name="file-plus" size={30} color={theme.textTertiary} />
            <Text style={[s.dropText, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>اضغط هنا لاختيار ملف Excel</Text>
            <Text style={[s.dropSub, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>.xlsx, .xls</Text>
          </View>
        ) : (
          <View style={s.statusArea}>
            {status === 'success' ? (
              <View style={[s.statusIcon, { backgroundColor: '#ECFDF5' }]}><Feather name="check-circle" size={28} color="#059669" /></View>
            ) : status === 'error' ? (
              <View style={[s.statusIcon, { backgroundColor: theme.dangerLight }]}><Feather name="alert-circle" size={28} color={theme.danger} /></View>
            ) : (
              <ActivityIndicator size="large" color={theme.primary} />
            )}
            <Text style={[s.statusLabel, {
              color: status === 'success' ? '#059669' : status === 'error' ? theme.danger : theme.textSecondary,
              fontFamily: 'Inter_600SemiBold',
            }]}>
              {showProgress ? progressStep : statusLabels[status]}
            </Text>
            {/* Progress bar */}
            {showProgress && (
              <View style={s.progressWrap}>
                <View style={[s.progressTrack, { backgroundColor: theme.border }]}>
                  <View style={[s.progressFill, { width: `${progressPct}%` as any, backgroundColor: status === 'uploading' ? '#1A56DB' : '#059669' }]} />
                </View>
                <Text style={[s.progressTxt, { color: theme.textTertiary, fontFamily: 'Inter_500Medium' }]}>{progressPct}%</Text>
              </View>
            )}
            {message ? <Text style={[s.statusMsg, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>{message}</Text> : null}
            {(status === 'success' || status === 'error') && (
              <TouchableOpacity style={[s.retryBtn, { borderColor: theme.border }]} onPress={onRetry}>
                <Text style={[s.retryTxt, { color: theme.primary, fontFamily: 'Inter_500Medium' }]}>
                  {status === 'error' ? 'إعادة المحاولة' : 'رفع ملف جديد'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  pageHeader: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  pageIconWrap: { width: 56, height: 56, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  pageTitle: { fontSize: 22 },
  pageSub: { fontSize: 13, marginTop: 2 },
  deniedIcon: { width: 80, height: 80, borderRadius: 24, justifyContent: 'center', alignItems: 'center', marginBottom: 16 },
  deniedTitle: { fontSize: 20, textAlign: 'center', marginBottom: 10 },
  deniedSub: { fontSize: 14, textAlign: 'center', lineHeight: 22 },
  uploadCard: {
    borderRadius: 20, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 4,
  },
  uploadCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18 },
  uploadTitle: { color: '#fff', fontSize: 17, marginBottom: 2 },
  uploadSubtitle: { color: 'rgba(255,255,255,0.8)', fontSize: 13 },
  uploadBody: { padding: 20 },
  dropZone: { borderWidth: 2, borderStyle: 'dashed', borderRadius: 14, padding: 28, alignItems: 'center', gap: 10 },
  dropText: { fontSize: 15 },
  dropSub: { fontSize: 13 },
  statusArea: { alignItems: 'center', gap: 10, paddingVertical: 8 },
  statusIcon: { width: 60, height: 60, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  statusLabel: { fontSize: 15 },
  statusMsg: { fontSize: 13, textAlign: 'center', lineHeight: 20 },
  retryBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 20, paddingVertical: 8, marginTop: 4 },
  retryTxt: { fontSize: 14 },
  progressWrap: { width: '100%', gap: 6, marginTop: 4 },
  progressTrack: { width: '100%', height: 8, borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: 4 },
  progressTxt: { fontSize: 12, textAlign: 'center' },
  infoBox: { borderRadius: 16, borderWidth: 1, padding: 16, flexDirection: 'row', gap: 12 },
  infoIconWrap: { width: 36, height: 36, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  infoTitle: { fontSize: 15, marginBottom: 4 },
  infoStep: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  infoStepNum: { width: 26, height: 26, borderRadius: 8, justifyContent: 'center', alignItems: 'center', marginTop: 1 },
  infoStepNumTxt: { fontSize: 12 },
  infoStepTxt: { flex: 1, fontSize: 13, lineHeight: 20 },
  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  modalCard: { width: '100%', maxWidth: 400, borderRadius: 24, padding: 28, alignItems: 'center', gap: 14 },
  modalIconWrap: { width: 64, height: 64, borderRadius: 20, justifyContent: 'center', alignItems: 'center' },
  modalTitle: { fontSize: 20 },
  modalSub: { fontSize: 14, textAlign: 'center', lineHeight: 22 },
  modalMonth: { fontSize: 16 },
  modalFields: { flexDirection: 'row', alignItems: 'center', gap: 12, width: '100%' },
  fieldGroup: { flex: 1, alignItems: 'center', gap: 8 },
  fieldLabel: { fontSize: 13 },
  fieldInput: { width: 80, height: 56, borderRadius: 14, borderWidth: 2, fontSize: 24, textAlign: 'center' },
  fieldHint: { fontSize: 11 },
  fieldDivider: { width: 1, height: 60 },
  expectedPreview: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, width: '100%' },
  expectedTxt: { fontSize: 13, flex: 1, textAlign: 'right' },
  modalBtns: { flexDirection: 'row', gap: 12, width: '100%', marginTop: 4 },
  modalBtnCancel: { flex: 1, borderWidth: 1, borderRadius: 14, height: 50, justifyContent: 'center', alignItems: 'center' },
  modalBtnCancelTxt: { fontSize: 15 },
  modalBtnOk: { flex: 2, borderRadius: 14, height: 50, justifyContent: 'center', alignItems: 'center' },
  modalBtnOkTxt: { color: '#fff', fontSize: 15 },
  // SuperAdmin data management
  center: { alignItems: 'center', paddingVertical: 60, gap: 12 },
  emptyTxt: { fontSize: 15, textAlign: 'center' },
  noteBox: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, borderWidth: 1, padding: 12 },
  noteTxt: { flex: 1, fontSize: 13, lineHeight: 20 },
  supCard: {
    borderRadius: 20, padding: 18, gap: 14,
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  supCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  supAvatar: { width: 46, height: 46, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  supName: { fontSize: 17 },
  supCode: { fontSize: 12, marginTop: 3 },
  dataBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  dataBadgeTxt: { fontSize: 12 },
  uploadInfoBox: { borderRadius: 12, padding: 12, gap: 8 },
  uploadInfoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  uploadInfoTxt: { fontSize: 13 },
  deleteBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: '#DC2626', borderRadius: 14, height: 50,
  },
  deleteBtnTxt: { color: '#fff', fontSize: 15 },
});
