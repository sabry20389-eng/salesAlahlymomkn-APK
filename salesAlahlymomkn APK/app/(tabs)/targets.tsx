import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity, Modal,
  TextInput, ScrollView, Platform, ActivityIndicator,
  KeyboardAvoidingView, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  collection, doc, onSnapshot, setDoc, updateDoc, deleteField, getDocs, getDoc,
} from 'firebase/firestore';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';

import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { useReportSettings, getSalesCol, getAirtimeCol, getB2BCols, computeB2B, computeB2BFromTotals } from '@/context/ReportSettingsContext';
import { db } from '@/constants/firebase';

const sanitizeKey = (name: string) => name.replace(/[.#$\[\]\/]/g, '_');
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const calcPct = (v: number, t: number) => (t > 0 ? Math.min(Math.round((v / t) * 100), 100) : 0);

const CARD_GRADS: [string, string][] = [
  ['#1A56DB', '#3B82F6'], ['#059669', '#10B981'], ['#7C3AED', '#A78BFA'],
  ['#D97706', '#F59E0B'], ['#DC2626', '#F87171'], ['#0891B2', '#22D3EE'],
];

interface RepTarget { sales: number; airtime: number; b2b: number; b2c: number; }
interface RepData {
  name: string; totalSales: number; totalAirtime: number;
  totalB2B: number; totalB2C: number; deviceCount: number;
}

export default function TargetsScreen() {
  const { theme } = useTheme();
  const { currentUser, isAreaManager, isSupervisor, isRegionalManager } = useAuth();
  const { settings: repSettings } = useReportSettings();
  const b2bCols = getB2BCols(repSettings);
  const salesColT = getSalesCol(repSettings);
  const airtimeColT = getAirtimeCol(repSettings);
  const insets = useSafeAreaInsets();
  const webTop = Platform.OS === 'web' ? 67 : 0;

  const supId = (currentUser?.role === 'areaManager')
    ? (currentUser?.id || '')
    : (currentUser?.supervisorId || '');

  const [repsData, setRepsData] = useState<RepData[]>([]);
  const [targets, setTargets] = useState<Record<string, RepTarget>>({});
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);

  const [editRep, setEditRep] = useState<string | null>(null);
  const [form, setForm] = useState({ sales: '', airtime: '', b2b: '', b2c: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!currentUser?.id || (!isAreaManager && !isSupervisor && !isRegionalManager)) { setIsLoading(false); return; }

    // ── Regional Manager: load data from all assigned area managers ──
    if (isRegionalManager) {
      const allowedAMs = currentUser.allowedAreaManagers || [];
      if (allowedAMs.length === 0) { setIsLoading(false); return; }

      Promise.all(
        allowedAMs.map((amId) =>
          getDocs(collection(db, 'salesSummary', amId, 'reps'))
            .then((snap) => snap.docs.map((d) => d.data()))
            .catch(() => []),
        ),
      ).then((allSums) => {
        const repsArr: RepData[] = allSums.flat().flatMap((s) => {
          if (!s.repName) return [];
          const ct: Record<string, number> = s.columnTotals || {};
          const totalSales = Number(ct[salesColT] || 0);
          const totalAirtime = Number(ct[airtimeColT] || 0);
          const totalB2B = computeB2BFromTotals(ct, b2bCols);
          return [{ name: s.repName, totalSales, totalAirtime, totalB2B, totalB2C: totalSales - totalAirtime - totalB2B, deviceCount: s.merchantCount || 0 }];
        }).filter((r) => r.totalSales > 0 || r.deviceCount > 0);
        setRepsData(repsArr.sort((a, b) => a.name.localeCompare(b.name, 'ar')));
        setIsLoading(false);
      }).catch(() => setIsLoading(false));

      // Load targets for all AMs (single read)
      getDocs(collection(db, 'repTargets')).then((snap) => {
        const merged: Record<string, RepTarget> = {};
        snap.docs.filter((d) => allowedAMs.includes(d.id)).forEach((d) => {
          Object.entries(d.data()).forEach(([k, v]) => { merged[k] = v as RepTarget; });
        });
        setTargets(merged);
      }).catch(() => {});
      return;
    }

    if (!supId) { setIsLoading(false); return; }

    const allowedReps = currentUser.allowedReps || [];

    // FAST PATH: use pre-computed salesSummary (written at upload time — instant load)
    const unsubSummary = onSnapshot(collection(db, 'salesSummary', supId, 'reps'), async (snap) => {
      if (!snap.empty) {
        const repsArr: RepData[] = snap.docs.flatMap((d) => {
          const s = d.data();
          if (!s.repName) return [];
          const ct: Record<string, number> = s.columnTotals || {};
          const totalSales = Number(ct[salesColT] || 0);
          const totalAirtime = Number(ct[airtimeColT] || 0);
          const totalB2B = computeB2BFromTotals(ct, b2bCols);
          return [{ name: s.repName, totalSales, totalAirtime, totalB2B, totalB2C: totalSales - totalAirtime - totalB2B, deviceCount: s.merchantCount || 0 }];
        }).filter((r) => r.totalSales > 0 || r.deviceCount > 0);
        const filtered = (isAreaManager || allowedReps.includes('*'))
          ? repsArr
          : repsArr.filter((r) => allowedReps.includes(r.name));
        setRepsData(filtered.sort((a, b) => a.name.localeCompare(b.name, 'ar')));
        setIsLoading(false);
        return;
      }
      // FALLBACK: no summary yet (old upload) — load chunks once
      try {
        const metaSnap = await getDoc(doc(db, 'salesData', supId));
        if (!metaSnap.exists()) { setIsLoading(false); return; }
        const meta = metaSnap.data();
        let rows: any[] = [];
        if (meta?.rows) { rows = meta.rows; } else {
          const chunkDocs = await Promise.all(
            Array.from({ length: meta?.chunkCount || 0 }, (_, i) =>
              getDoc(doc(db, 'salesData', supId, 'chunks', String(i)))
            )
          );
          chunkDocs.forEach((c) => { if (c.exists()) rows.push(...(c.data()?.rows || [])); });
        }
        const repMap: Record<string, RepData> = {};
        rows.forEach((row: any) => {
          const rep = row.Rep; if (!rep) return;
          if (!repMap[rep]) repMap[rep] = { name: rep, totalSales: 0, totalAirtime: 0, totalB2B: 0, totalB2C: 0, deviceCount: 0 };
          const s = Number(row[salesColT] || 0);
          const a = Number(row[airtimeColT] || 0);
          const b2b = computeB2B(row, b2bCols);
          repMap[rep].totalSales += s; repMap[rep].totalAirtime += a;
          repMap[rep].totalB2B += b2b; repMap[rep].totalB2C += s - a - b2b; repMap[rep].deviceCount += 1;
        });
        const allRepsArr = Object.values(repMap).filter((r) => r.totalSales > 0);
        const filtered = (isAreaManager || allowedReps.includes('*')) ? allRepsArr : allRepsArr.filter((r) => allowedReps.includes(r.name));
        setRepsData(filtered.sort((a, b) => a.name.localeCompare(b.name, 'ar')));
      } finally { setIsLoading(false); }
    });

    const unsub2 = onSnapshot(doc(db, 'repTargets', supId), (snap) => {
      setTargets(snap.exists() ? (snap.data() || {}) : {});
    });

    return () => { unsubSummary(); unsub2(); };
  }, [currentUser]);

  const openEdit = (rep: string) => {
    const key = sanitizeKey(rep);
    const t = targets[key];
    setForm({
      sales: t?.sales ? String(t.sales) : '',
      airtime: t?.airtime ? String(t.airtime) : '',
      b2b: t?.b2b ? String(t.b2b) : '',
      b2c: t?.b2c ? String(t.b2c) : '',
    });
    setEditRep(rep);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const saveTarget = async () => {
    if (!editRep || !currentUser?.id || !supId) return;
    setSaving(true);
    const key = sanitizeKey(editRep);
    await setDoc(doc(db, 'repTargets', supId), {
      [key]: {
        sales: Number(form.sales) || 0,
        airtime: Number(form.airtime) || 0,
        b2b: Number(form.b2b) || 0,
        b2c: Number(form.b2c) || 0,
      },
    }, { merge: true });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setSaving(false);
    setEditRep(null);
  };

  const clearTarget = (rep: string) => {
    Alert.alert('مسح التارجيت', `هل تريد مسح تارجيت "${rep}"؟`, [
      { text: 'إلغاء', style: 'cancel' },
      {
        text: 'مسح', style: 'destructive',
        onPress: async () => {
          await updateDoc(doc(db, 'repTargets', supId), {
            [sanitizeKey(rep)]: deleteField(),
          });
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        },
      },
    ]);
  };

  if (!isAreaManager && !isSupervisor && !isRegionalManager) {
    return (
      <View style={[s.root, { backgroundColor: theme.background, justifyContent: 'center', alignItems: 'center', padding: 32 }]}>
        <View style={[s.deniedIcon, { backgroundColor: theme.dangerLight }]}>
          <Feather name="lock" size={36} color={theme.danger} />
        </View>
        <Text style={[s.deniedTxt, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
          التارجيت يُحدَّد من قِبل مدير المنطقة أو المشرف
        </Text>
      </View>
    );
  }

  const filtered = search.trim()
    ? repsData.filter((r) => r.name.toLowerCase().includes(search.toLowerCase()))
    : repsData;

  return (
    <View style={[s.root, { backgroundColor: theme.background }]}>
      {/* ── Header ── */}
      <View style={[s.hdr, { paddingTop: insets.top + webTop + 8, backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <View style={s.hdrRow}>
          <Text style={[s.hdrTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>تارجيت المناديب</Text>
          <View style={[s.hdrBadge, { backgroundColor: theme.primaryLight }]}>
            <Feather name="crosshair" size={13} color={theme.primary} />
            <Text style={[s.hdrBadgeTxt, { color: theme.primary, fontFamily: 'Inter_600SemiBold' }]}>{repsData.length} مندوب</Text>
          </View>
        </View>
        <View style={[s.searchWrap, { backgroundColor: theme.background, borderColor: theme.border }]}>
          <Feather name="search" size={16} color={theme.textTertiary} />
          <TextInput
            style={[s.searchInput, { color: theme.text, fontFamily: 'Inter_400Regular' }]}
            placeholder="بحث عن مندوب..."
            placeholderTextColor={theme.textTertiary}
            value={search}
            onChangeText={setSearch}
            textAlign="right"
          />
          {search.length > 0 && (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Feather name="x" size={16} color={theme.textTertiary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* ── Info banner ── */}
      <View style={[s.infoBanner, { backgroundColor: theme.primaryLight }]}>
        <Feather name="info" size={13} color={theme.primary} />
        <Text style={[s.infoBannerTxt, { color: theme.primary, fontFamily: 'Inter_400Regular' }]}>
          اضبط التارجيت لكل مندوب بشكل مستقل — اتركه صفر لإخفاء نسبة الإنجاز في التقارير
        </Text>
      </View>

      {/* ── List ── */}
      {isLoading ? (
        <View style={s.center}>
          <ActivityIndicator size="large" color={theme.primary} />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(r) => r.name}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: insets.bottom + 84 + 16, gap: 12 }}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={s.center}>
              <Feather name="users" size={48} color={theme.textTertiary} />
              <Text style={[s.emptyTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
                {search ? 'لا توجد نتائج' : 'لا يوجد مناديب — ارفع ملف البيانات أولاً'}
              </Text>
            </View>
          }
          renderItem={({ item: rep, index }) => {
            const key = sanitizeKey(rep.name);
            const t = targets[key];
            const hasAny = t && (t.sales || t.airtime || t.b2b || t.b2c);
            const grad = CARD_GRADS[index % CARD_GRADS.length];

            return (
              <View style={[s.repCard, { backgroundColor: theme.surface }]}>
                <View style={[s.repAccent, { backgroundColor: grad[0] }]} />
                <View style={s.repBody}>

                  {/* ── Rep header row ── */}
                  <View style={s.repHdr}>
                    <LinearGradient colors={grad} style={s.repAvatar}>
                      <Text style={[s.repAvatarTxt, { fontFamily: 'Inter_700Bold' }]}>{rep.name.charAt(0)}</Text>
                    </LinearGradient>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.repName, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>{rep.name}</Text>
                      <Text style={[s.repDevices, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>{rep.deviceCount} جهاز</Text>
                    </View>
                    <View style={s.repActions}>
                      {!isRegionalManager && hasAny && (
                        <TouchableOpacity style={[s.clearBtn, { borderColor: theme.danger }]} onPress={() => clearTarget(rep.name)}>
                          <Feather name="trash-2" size={13} color={theme.danger} />
                        </TouchableOpacity>
                      )}
                      {!isRegionalManager && (
                        <TouchableOpacity style={[s.editBtn, { backgroundColor: grad[0] }]} onPress={() => openEdit(rep.name)}>
                          <Feather name="edit-3" size={14} color="#fff" />
                          <Text style={[s.editBtnTxt, { fontFamily: 'Inter_600SemiBold' }]}>{hasAny ? 'تعديل' : 'تحديد'}</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>

                  {/* ── Targets / empty state ── */}
                  {hasAny ? (
                    <View style={[s.targetsGrid, { borderTopColor: theme.border }]}>
                      {(t.sales ?? 0) > 0 && (
                        <TargetRow label="المبيعات" achieved={rep.totalSales} target={t.sales} color="#1A56DB" theme={theme} />
                      )}
                      {(t.airtime ?? 0) > 0 && (
                        <TargetRow label="الإير تايم" achieved={rep.totalAirtime} target={t.airtime} color="#059669" theme={theme} />
                      )}
                      {(t.b2b ?? 0) > 0 && (
                        <TargetRow label="B2B" achieved={rep.totalB2B} target={t.b2b} color="#7C3AED" theme={theme} />
                      )}
                      {(t.b2c ?? 0) > 0 && (
                        <TargetRow label="B2C" achieved={rep.totalB2C} target={t.b2c} color="#D97706" theme={theme} />
                      )}
                    </View>
                  ) : (
                    <View style={[s.noTargetBox, { borderTopColor: theme.border }]}>
                      <Feather name="crosshair" size={14} color={theme.textTertiary} />
                      <Text style={[s.noTargetTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                        لم يُحدد تارجيت بعد — اضغط "تحديد"
                      </Text>
                    </View>
                  )}
                </View>
              </View>
            );
          }}
        />
      )}

      {/* ── Edit Modal ── */}
      <Modal visible={editRep !== null} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setEditRep(null)}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[s.modal, { backgroundColor: theme.background }]}>
            <View style={[s.modalHdr, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.modalTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={1}>
                  تارجيت: {editRep}
                </Text>
                <Text style={[s.modalSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
                  اترك الحقل فارغاً أو صفر لإخفاء نسبة الإنجاز
                </Text>
              </View>
              <TouchableOpacity onPress={() => setEditRep(null)}>
                <Feather name="x" size={24} color={theme.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }} keyboardShouldPersistTaps="handled">
              <TargetField label="هدف المبيعات" icon="bar-chart-2" color="#1A56DB" value={form.sales} onChangeText={(v: string) => setForm({ ...form, sales: v })} theme={theme} />
              <TargetField label="هدف الإير تايم" icon="wifi" color="#059669" value={form.airtime} onChangeText={(v: string) => setForm({ ...form, airtime: v })} theme={theme} />
              <TargetField label="هدف B2B" icon="briefcase" color="#7C3AED" value={form.b2b} onChangeText={(v: string) => setForm({ ...form, b2b: v })} theme={theme} />
              <TargetField label="هدف B2C" icon="shopping-bag" color="#D97706" value={form.b2c} onChangeText={(v: string) => setForm({ ...form, b2c: v })} theme={theme} />

              <TouchableOpacity
                style={[s.saveBtn, { backgroundColor: theme.primary, opacity: saving ? 0.7 : 1 }]}
                onPress={saveTarget}
                disabled={saving}
              >
                {saving ? <ActivityIndicator color="#fff" /> : (
                  <>
                    <Feather name="check" size={18} color="#fff" />
                    <Text style={[s.saveBtnTxt, { fontFamily: 'Inter_700Bold' }]}>حفظ التارجيت</Text>
                  </>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

// ─────────────────────────────────────────
//  TargetRow — current vs target progress
// ─────────────────────────────────────────
function TargetRow({ label, achieved, target, color, theme }: any) {
  const p = calcPct(achieved, target);
  const ok = achieved >= target;
  return (
    <View style={s.targetRow}>
      <View style={s.targetRowTop}>
        <Text style={[s.targetLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>{label}</Text>
        <View style={[s.pctChip, { backgroundColor: ok ? '#ECFDF5' : '#FEF2F2' }]}>
          <Feather name={ok ? 'arrow-up' : 'arrow-down'} size={10} color={ok ? '#059669' : '#DC2626'} />
          <Text style={[s.pctTxt, { color: ok ? '#059669' : '#DC2626', fontFamily: 'Inter_700Bold' }]}>{p}%</Text>
        </View>
      </View>
      <View style={[s.barTrack, { backgroundColor: theme.border }]}>
        <View style={[s.barFill, { backgroundColor: color, width: `${p}%` as any }]} />
      </View>
      <View style={s.targetRowBottom}>
        <Text style={[s.achievedVal, { color, fontFamily: 'Inter_700Bold' }]}>{fmt(achieved)}</Text>
        <Text style={[s.targetOf, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>من {fmt(target)}</Text>
      </View>
    </View>
  );
}

// ─────────────────────────────────────────
//  TargetField — numeric input card
// ─────────────────────────────────────────
function TargetField({ label, icon, color, value, onChangeText, theme }: any) {
  return (
    <View style={[s.fieldCard, { backgroundColor: theme.surface }]}>
      <View style={[s.fieldIcon, { backgroundColor: color + '15' }]}>
        <Feather name={icon} size={20} color={color} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>{label}</Text>
        <TextInput
          style={[s.fieldInput, { color: theme.text, borderBottomColor: value ? color : theme.border, fontFamily: 'Inter_700Bold' }]}
          value={value}
          onChangeText={onChangeText}
          keyboardType="number-pad"
          placeholder="0"
          placeholderTextColor={theme.textTertiary}
          textAlign="right"
        />
      </View>
      {!!value && Number(value) > 0 && (
        <Text style={[s.fieldFmt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>{fmt(Number(value))}</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  deniedIcon: { width: 80, height: 80, borderRadius: 24, justifyContent: 'center', alignItems: 'center', marginBottom: 16 },
  deniedTxt: { fontSize: 16, textAlign: 'center' },
  center: { flex: 1, alignItems: 'center', paddingVertical: 80, gap: 12 },
  emptyTxt: { fontSize: 14, textAlign: 'center' },
  // Header
  hdr: { paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, gap: 10 },
  hdrRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  hdrTitle: { fontSize: 22 },
  hdrBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
  hdrBadgeTxt: { fontSize: 12 },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14 },
  infoBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  infoBannerTxt: { flex: 1, fontSize: 12, lineHeight: 18 },
  // Rep card
  repCard: {
    borderRadius: 18, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  repAccent: { height: 4 },
  repBody: { padding: 14 },
  repHdr: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  repAvatar: { width: 44, height: 44, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  repAvatarTxt: { color: '#fff', fontSize: 18 },
  repName: { fontSize: 16, marginBottom: 2 },
  repDevices: { fontSize: 12 },
  repActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  clearBtn: { width: 32, height: 32, borderRadius: 10, borderWidth: 1.5, justifyContent: 'center', alignItems: 'center' },
  editBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
  editBtnTxt: { color: '#fff', fontSize: 13 },
  // Targets display
  targetsGrid: { borderTopWidth: 1, paddingTop: 12, gap: 12 },
  noTargetBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, paddingTop: 12 },
  noTargetTxt: { fontSize: 13 },
  // TargetRow
  targetRow: { gap: 5 },
  targetRowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  targetLabel: { fontSize: 13 },
  pctChip: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 7, paddingHorizontal: 7, paddingVertical: 3 },
  pctTxt: { fontSize: 12 },
  barTrack: { height: 5, borderRadius: 3, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3 },
  targetRowBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  achievedVal: { fontSize: 14 },
  targetOf: { fontSize: 12 },
  // Modal
  modal: { flex: 1 },
  modalHdr: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', padding: 20, borderBottomWidth: 1, gap: 12 },
  modalTitle: { fontSize: 20, marginBottom: 4 },
  modalSub: { fontSize: 13 },
  // TargetField
  fieldCard: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 14, padding: 16 },
  fieldIcon: { width: 46, height: 46, borderRadius: 13, justifyContent: 'center', alignItems: 'center' },
  fieldLabel: { fontSize: 12, marginBottom: 6 },
  fieldInput: { fontSize: 22, borderBottomWidth: 2, paddingBottom: 4, minWidth: 80 },
  fieldFmt: { fontSize: 11 },
  // Save
  saveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: 14, height: 54, marginTop: 8 },
  saveBtnTxt: { color: '#fff', fontSize: 16 },
});
