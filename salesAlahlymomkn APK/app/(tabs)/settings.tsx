import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput,
  Modal, Platform, Alert, ActivityIndicator, Switch, KeyboardAvoidingView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';

import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { useReportSettings } from '@/context/ReportSettingsContext';
import { ColumnConfig, ReportSettings } from '@/types';

const COLUMN_COLORS = ['#1A56DB', '#059669', '#7C3AED', '#D97706', '#DC2626', '#0891B2', '#DB2777', '#16A34A'];

type SectionId =
  | 'general' | 'thresholds' | 'targets' | 'maintenance'
  | 'cashRisk' | 'exclusion' | 'salesStats' | 'serviceDetails' | 'sheetColumns';

const SECTIONS: { id: SectionId; title: string; icon: string; grad: [string, string] }[] = [
  { id: 'general',        title: 'الإعدادات العامة',       icon: 'settings',       grad: ['#1A56DB', '#3B82F6'] },
  { id: 'thresholds',     title: 'حدود التنبيه / مكنة',    icon: 'alert-triangle', grad: ['#D97706', '#F59E0B'] },
  { id: 'targets',        title: 'أهداف إجمالي المندوب',   icon: 'bar-chart-2',    grad: ['#059669', '#10B981'] },
  { id: 'maintenance',    title: 'أجهزة الصيانة',          icon: 'tool',           grad: ['#7C3AED', '#A78BFA'] },
  { id: 'cashRisk',       title: 'كاش ريسك',               icon: 'dollar-sign',    grad: ['#DC2626', '#F87171'] },
  { id: 'exclusion',      title: 'قواعد الاستثناء',        icon: 'slash',          grad: ['#0891B2', '#22D3EE'] },
  { id: 'salesStats',     title: 'إحصائيات المبيعات',      icon: 'bar-chart-2',    grad: ['#1A56DB', '#3B82F6'] },
  { id: 'serviceDetails', title: 'تفاصيل الخدمات',         icon: 'layers',         grad: ['#DB2777', '#F472B6'] },
  { id: 'sheetColumns',   title: 'أعمدة الشيت',            icon: 'columns',        grad: ['#059669', '#10B981'] },
];

export default function SettingsScreen() {
  const { theme } = useTheme();
  const { canViewSettings } = useAuth();
  const { settings, saveSettings, addColumn, updateColumn, removeColumn } = useReportSettings();
  const insets = useSafeAreaInsets();
  const webTop = Platform.OS === 'web' ? 67 : 0;

  const [local, setLocal] = useState<ReportSettings>(settings);
  const [activeSection, setActiveSection] = useState<SectionId | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [showColumnModal, setShowColumnModal] = useState(false);
  const [editingColumn, setEditingColumn] = useState<ColumnConfig | null>(null);
  const [colForm, setColForm] = useState<Partial<ColumnConfig>>({});
  const [addingToSection, setAddingToSection] = useState<'salesStats' | 'serviceDetails'>('salesStats');

  const [newCashCol, setNewCashCol] = useState('');
  const [newCashLabel, setNewCashLabel] = useState('');
  const [newB2BCol, setNewB2BCol] = useState('');
  const [newExcName, setNewExcName] = useState('');
  const [newExcColName, setNewExcColName] = useState('');
  const [newExcColVal, setNewExcColVal] = useState('');

  useEffect(() => { setLocal(settings); }, [settings]);

  if (!canViewSettings) {
    return (
      <View style={[s.root, { backgroundColor: theme.background, justifyContent: 'center', alignItems: 'center' }]}>
        <Feather name="lock" size={48} color={theme.textTertiary} />
        <Text style={[s.denied, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
          هذه الصفحة للسوبر أدمن فقط
        </Text>
      </View>
    );
  }

  const handleSaveSection = async () => {
    setIsSaving(true);
    await saveSettings(local);
    setIsSaving(false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setActiveSection(null);
    Alert.alert('تم الحفظ ✓', 'تم تطبيق الإعدادات على جميع المستخدمين فوراً');
  };

  const stripUndefined = (obj: Record<string, any>) => {
    const out: Record<string, any> = {};
    Object.entries(obj).forEach(([k, v]) => { if (v !== undefined) out[k] = v; });
    return out;
  };

  const openAddColumn = (section: 'salesStats' | 'serviceDetails') => {
    setAddingToSection(section);
    setColForm({
      id: `col_${Date.now()}`, label: '', sourceColumn: '', type: 'direct',
      formula: '', isVisible: true, order: settings.columns.length,
      color: COLUMN_COLORS[settings.columns.length % COLUMN_COLORS.length],
      showInSalesStats: section === 'serviceDetails',
    });
    setEditingColumn(null);
    setShowColumnModal(true);
  };

  const openEditColumn = (col: ColumnConfig) => {
    setColForm({ ...col });
    setEditingColumn(col);
    setShowColumnModal(true);
  };

  const handleSaveColumn = async () => {
    if (!colForm.label?.trim()) { Alert.alert('خطأ', 'اسم العمود مطلوب'); return; }
    try {
      const col = stripUndefined({
        id: colForm.id || `col_${Date.now()}`, label: colForm.label!.trim(),
        sourceColumn: colForm.sourceColumn || '', type: colForm.type || 'direct',
        formula: colForm.formula || '', isVisible: colForm.isVisible !== false,
        order: colForm.order ?? settings.columns.length, isThreshold: colForm.isThreshold || false,
        thresholdValue: colForm.thresholdValue, thresholdType: colForm.thresholdType,
        color: colForm.color || '#1A56DB', showInSalesStats: colForm.showInSalesStats || false,
        monthlyTarget: colForm.monthlyTarget ?? 0,
      }) as ColumnConfig;
      if (editingColumn) await updateColumn(col);
      else await addColumn(col);
      setShowColumnModal(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e: any) {
      Alert.alert('خطأ في الحفظ', e?.message || 'حدث خطأ أثناء الحفظ');
    }
  };

  const handleRemoveColumn = (col: ColumnConfig) => {
    Alert.alert('حذف العمود', `هل تريد حذف "${col.label}"؟`, [
      { text: 'إلغاء', style: 'cancel' },
      { text: 'حذف', style: 'destructive', onPress: () => { removeColumn(col.id); Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning); } },
    ]);
  };

  const toggleVisible = async (col: ColumnConfig) => { await updateColumn({ ...col, isVisible: !col.isVisible }); Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); };
  const toggleStats = async (col: ColumnConfig) => { await updateColumn({ ...col, showInSalesStats: !col.showInSalesStats }); Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); };

  // Returns a human-readable list of places a raw column name is used in settings
  const getColumnUsages = (rawName: string): string[] => {
    const usages: string[] = [];
    const n = rawName.trim();
    if (!n) return usages;
    if (local.repColumnName === n) usages.push('عمود اسم المندوب (الإعدادات العامة)');
    if (local.centerColumnName === n) usages.push('عمود اسم المركز/التاجر (الإعدادات العامة)');
    if (local.idColumnName === n) usages.push('عمود الرقم التعريفي (الإعدادات العامة)');
    if (local.maintenanceColumnName === n) usages.push('عمود الصيانة (أجهزة الصيانة)');
    if (local.cashRiskEnabled && (local.cashRiskColumns || []).includes(n)) usages.push('أعمدة كاش ريسك');
    (local.columns || []).forEach((col: ColumnConfig) => {
      if (col.type === 'direct' && col.sourceColumn === n) {
        usages.push(`عمود "${col.label}" (${col.showInSalesStats ? 'تفاصيل الخدمات' : 'إحصائيات المبيعات'})`);
      }
      if (col.type === 'formula' && col.formula && col.formula.includes(n)) {
        usages.push(`معادلة "${col.label}" (${col.showInSalesStats ? 'تفاصيل الخدمات' : 'إحصائيات المبيعات'})`);
      }
    });
    (local.exclusionSettings?.columnConditions || []).forEach((cond: any) => {
      if (cond.column === n) usages.push(`شرط استثناء: العمود "${n}" = "${cond.value}"`);
    });
    return usages;
  };

  const handleSheetColumnToggle = (cols: any[], idx: number, newValue: boolean) => {
    if (newValue) {
      // Enabling is always safe
      const updated = cols.map((c: any, i: number) => i === idx ? { ...c, enabled: true } : c);
      setLocal((p: any) => ({ ...p, sheetColumns: updated }));
      return;
    }
    // Disabling — check for usages first
    const colName = cols[idx].name;
    const usages = getColumnUsages(colName);
    if (usages.length > 0) {
      Alert.alert(
        '⚠️ تحذير — العمود مستخدم',
        `العمود "${colName}" مستخدم في:\n\n${usages.map((u) => `• ${u}`).join('\n')}\n\nإيقاف هذا العمود سيؤثر على هذه الوظائف عند الرفع القادم. هل تريد المتابعة؟`,
        [
          { text: 'تراجع', style: 'cancel' },
          {
            text: 'إيقاف على أي حال',
            style: 'destructive',
            onPress: () => {
              const updated = cols.map((c: any, i: number) => i === idx ? { ...c, enabled: false } : c);
              setLocal((p: any) => ({ ...p, sheetColumns: updated }));
            },
          },
        ],
      );
    } else {
      const updated = cols.map((c: any, i: number) => i === idx ? { ...c, enabled: false } : c);
      setLocal((p: any) => ({ ...p, sheetColumns: updated }));
    }
  };

  const getSummary = (id: SectionId): string => {
    switch (id) {
      case 'general': return `شيت: ${local.sheetName} | مبيعات: ${local.columns.find((c: ColumnConfig) => c.id === 'sales')?.sourceColumn || 'المبيعات-قيمة'} | B2B: ${(local.b2bColumns || []).length} أعمدة`;
      case 'thresholds': return `مبيعات: ${local.minSalesThreshold?.toLocaleString('en-US')} | إير تايم: ${local.minAirtimeThreshold?.toLocaleString('en-US')}`;
      case 'targets': return `مبيعات: ${(local.totalSalesTarget ?? 0).toLocaleString('en-US')} | إير تايم: ${(local.totalAirtimeTarget ?? 0).toLocaleString('en-US')} | B2B: ${(local.totalB2BTarget ?? 0).toLocaleString('en-US')}`;
      case 'maintenance': return `العمود: ${local.maintenanceColumnName || '—'}`;
      case 'cashRisk': return local.cashRiskEnabled ? `مفعّل | حد: ${(local.cashRiskThreshold ?? 5000).toLocaleString('en-US')} | ${(local.cashRiskColumns || []).length} أعمدة` : 'معطّل';
      case 'exclusion': {
        const exc = local.exclusionSettings;
        const count = (exc?.excludedCenterNames?.length || 0) + (exc?.columnConditions?.length || 0);
        return `${exc?.excludeMaintenance ? 'صيانة مستثناة' : 'صيانة غير مستثناة'} | ${count} قاعدة إضافية`;
      }
      case 'salesStats': return `${settings.columns.filter((c) => !c.showInSalesStats).length} أعمدة (المبيعات، الإير تايم، B2B، B2C...)`;
      case 'serviceDetails': return `${settings.columns.filter((c) => c.showInSalesStats).length} خدمة (الاشتراكات، الأقساط...)`;
      case 'sheetColumns': {
        const cols = settings.sheetColumns || [];
        if (cols.length === 0) return 'لم يتم تحميل الأعمدة — اضغط "طلب تحديث"';
        const enabled = cols.filter((c) => c.enabled).length;
        return `${enabled} مفعّل من ${cols.length} عمود${settings.pendingColumnsRefresh ? ' — في انتظار الرفع القادم' : ''}`;
      }
    }
  };

  const activeSec = SECTIONS.find((s) => s.id === activeSection);

  return (
    <View style={[s.root, { backgroundColor: theme.background }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: insets.top + webTop + 16, paddingBottom: insets.bottom + 84 + 24, paddingHorizontal: 16, gap: 12 }}
      >
        {/* Page header */}
        <View style={s.pageHeader}>
          <View style={[s.pageIconWrap, { backgroundColor: '#EBF0FF' }]}>
            <Feather name="sliders" size={24} color="#1A56DB" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[s.pageTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>إعداد التقارير</Text>
            <Text style={[s.pageSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
              اضغط على أي قسم لتعديله وحفظه
            </Text>
          </View>
        </View>

        {/* Section cards */}
        {SECTIONS.map((sec) => (
          <TouchableOpacity
            key={sec.id}
            style={[s.sectionCard, { backgroundColor: theme.surface }]}
            onPress={() => { setActiveSection(sec.id); Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); }}
            activeOpacity={0.75}
          >
            <LinearGradient colors={sec.grad} style={s.secIcon}>
              <Feather name={sec.icon as any} size={20} color="#fff" />
            </LinearGradient>
            <View style={s.secBody}>
              <Text style={[s.secTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>{sec.title}</Text>
              <Text style={[s.secSummary, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]} numberOfLines={1}>
                {getSummary(sec.id)}
              </Text>
            </View>
            <Feather name="chevron-left" size={18} color={theme.textTertiary} />
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* ── Section Edit Modal ── */}
      <Modal visible={!!activeSection} animationType="slide" transparent onRequestClose={() => setActiveSection(null)}>
        <View style={s.modalOverlay}>
          <KeyboardAvoidingView style={s.modalSheet} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
            <View style={[s.modalSheetInner, { backgroundColor: theme.surface }]}>
              {/* Modal Header */}
              <View style={[s.modalHeader, { borderBottomColor: theme.border }]}>
                <TouchableOpacity onPress={() => setActiveSection(null)} style={[s.modalCloseBtn, { backgroundColor: theme.background }]}>
                  <Feather name="x" size={20} color={theme.text} />
                </TouchableOpacity>
                {activeSec && (
                  <LinearGradient colors={activeSec.grad} style={s.modalTitleIcon}>
                    <Feather name={activeSec.icon as any} size={18} color="#fff" />
                  </LinearGradient>
                )}
                <Text style={[s.modalTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
                  {activeSec?.title}
                </Text>
              </View>

              {/* Modal Body */}
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 16 }}>
                {activeSection === 'general' && (
                  <>
                    <Field label="اسم الشيت في ملف Excel" value={local.sheetName} onChange={(v) => setLocal({ ...local, sheetName: v })} theme={theme} placeholder="كل_السرايل_اخر_عمليات" />
                    <ColumnPickerField label="عمود اسم المندوب" value={local.repColumnName} onChange={(v) => setLocal({ ...local, repColumnName: v })} theme={theme} placeholder="Rep" availableColumns={settings.availableRawColumns || []} />
                    <ColumnPickerField label="عمود اسم التاجر/المركز" value={local.centerColumnName} onChange={(v) => setLocal({ ...local, centerColumnName: v })} theme={theme} placeholder="CenterName" availableColumns={settings.availableRawColumns || []} />
                    <ColumnPickerField label="عمود الرقم التعريفي" value={local.idColumnName} onChange={(v) => setLocal({ ...local, idColumnName: v })} theme={theme} placeholder="ID" availableColumns={settings.availableRawColumns || []} />

                    <View style={{ height: 1, backgroundColor: theme.border, marginVertical: 8 }} />
                    <NoteBox text="تعريف الأعمدة الأساسية في الشيت. لو الشركة غيّرت اسم العمود في الإكسل، غيّره هنا فقط بدون لمس الكود." theme={theme} />
                    <ColumnPickerField
                      label="عمود المبيعات في Excel"
                      value={local.columns.find((c: ColumnConfig) => c.id === 'sales')?.sourceColumn || ''}
                      onChange={(v) => setLocal({ ...local, columns: local.columns.map((c: ColumnConfig) => c.id === 'sales' ? { ...c, sourceColumn: v } : c) })}
                      theme={theme}
                      placeholder="المبيعات-قيمة"
                      availableColumns={settings.availableRawColumns || []}
                    />
                    <ColumnPickerField
                      label="عمود الإير تايم في Excel"
                      value={local.columns.find((c: ColumnConfig) => c.id === 'airtime')?.sourceColumn || ''}
                      onChange={(v) => setLocal({ ...local, columns: local.columns.map((c: ColumnConfig) => c.id === 'airtime' ? { ...c, sourceColumn: v } : c) })}
                      theme={theme}
                      placeholder="هوا و كروت-قيمة"
                      availableColumns={settings.availableRawColumns || []}
                    />

                    <View style={{ height: 1, backgroundColor: theme.border, marginVertical: 8 }} />
                    <View style={{ gap: 10 }}>
                      <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>أعمدة B2B في Excel{'  '}(B2C = المبيعات − الإير تايم − B2B)</Text>
                      {(local.b2bColumns || []).map((col: string, i: number) => (
                        <View key={col + i} style={[s.colRow, { backgroundColor: theme.background, borderColor: theme.border }]}>
                          <Text style={{ flex: 1, color: theme.text, fontFamily: 'Inter_500Medium', fontSize: 13 }}>{col}</Text>
                          <TouchableOpacity
                            onPress={() => setLocal((p: any) => ({ ...p, b2bColumns: (p.b2bColumns || []).filter((_: string, idx: number) => idx !== i) }))}
                            style={[s.colToggle, { backgroundColor: '#FEE2E2', borderColor: theme.border }]}
                          >
                            <Feather name="trash-2" size={14} color="#DC2626" />
                          </TouchableOpacity>
                        </View>
                      ))}
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <View style={{ flex: 1 }}>
                          <ColumnPickerField value={newB2BCol} onChange={setNewB2BCol} placeholder="اسم عمود Excel" availableColumns={settings.availableRawColumns || []} theme={theme} />
                        </View>
                        <TouchableOpacity
                          onPress={() => {
                            const v = newB2BCol.trim();
                            if (!v) return;
                            const cur = local.b2bColumns || [];
                            if (cur.includes(v)) { Alert.alert('تنبيه', 'موجود بالفعل'); return; }
                            setLocal((p: any) => ({ ...p, b2bColumns: [...(p.b2bColumns || []), v] }));
                            setNewB2BCol('');
                          }}
                          style={[s.addColBtn, { backgroundColor: '#7C3AED', paddingHorizontal: 14 }]}
                        >
                          <Feather name="plus" size={18} color="#fff" />
                        </TouchableOpacity>
                      </View>
                    </View>
                  </>
                )}

                {activeSection === 'thresholds' && (
                  <>
                    <NoteBox text="الحد الأدنى لكل مكنة (تاجر) بشكل منفرد. يُستخدم لحساب أجهزة لم تحقق المبيعات أو الإير تايم." theme={theme} />
                    <Field label="الحد الأدنى للمبيعات المتوقعة / مكنة" value={String(local.minSalesThreshold)} onChange={(v) => setLocal({ ...local, minSalesThreshold: Number(v) || 0 })} theme={theme} keyboardType="numeric" placeholder="22500" />
                    <Field label="الحد الأدنى للإير تايم المتوقع / مكنة" value={String(local.minAirtimeThreshold)} onChange={(v) => setLocal({ ...local, minAirtimeThreshold: Number(v) || 0 })} theme={theme} keyboardType="numeric" placeholder="10000" />
                  </>
                )}

                {activeSection === 'targets' && (
                  <>
                    <NoteBox text="الهدف الكلي لإجمالي المندوب في إحصائيات المبيعات. السهم ↑ يظهر إذا حقق الهدف. اتركه صفر لإخفاء السهم." theme={theme} />
                    <Field label="هدف إجمالي المبيعات" value={String(local.totalSalesTarget ?? 0)} onChange={(v) => setLocal({ ...local, totalSalesTarget: Number(v) || 0 })} theme={theme} keyboardType="numeric" placeholder="0" />
                    <Field label="هدف إجمالي الإير تايم" value={String(local.totalAirtimeTarget ?? 0)} onChange={(v) => setLocal({ ...local, totalAirtimeTarget: Number(v) || 0 })} theme={theme} keyboardType="numeric" placeholder="0" />
                    <Field label="هدف إجمالي B2B" value={String(local.totalB2BTarget ?? 0)} onChange={(v) => setLocal({ ...local, totalB2BTarget: Number(v) || 0 })} theme={theme} keyboardType="numeric" placeholder="0" />
                    <Field label="هدف إجمالي B2C" value={String(local.totalB2CTarget ?? 0)} onChange={(v) => setLocal({ ...local, totalB2CTarget: Number(v) || 0 })} theme={theme} keyboardType="numeric" placeholder="0" />
                  </>
                )}

                {activeSection === 'maintenance' && (
                  <>
                    <NoteBox text="يُستخدم لتصنيف الأجهزة تحت الصيانة في التقارير." theme={theme} />
                    <ColumnPickerField label="اسم عمود الصيانة" value={local.maintenanceColumnName} onChange={(v) => setLocal({ ...local, maintenanceColumnName: v })} theme={theme} placeholder="Location" availableColumns={settings.availableRawColumns || []} />
                    <View style={{ gap: 8 }}>
                      <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>طريقة التعرف على الصيانة</Text>
                      <View style={s.optRow}>
                        {(['notempty', 'value'] as const).map((opt) => {
                          const isSel = opt === 'notempty' ? local.maintenanceIdentifier === 'notempty' : local.maintenanceIdentifier !== 'notempty';
                          return (
                            <TouchableOpacity key={opt} style={[s.optBtn, { backgroundColor: isSel ? theme.primary : theme.background, borderColor: theme.border }]}
                              onPress={() => setLocal({ ...local, maintenanceIdentifier: opt === 'notempty' ? 'notempty' : (local.maintenanceIdentifier !== 'notempty' ? local.maintenanceIdentifier : '') })}>
                              <Text style={[s.optTxt, { color: isSel ? '#fff' : theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>{opt === 'notempty' ? 'أي قيمة غير فارغة' : 'قيمة محددة'}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      {local.maintenanceIdentifier !== 'notempty' && (
                        <Field label="القيمة المحددة للصيانة" value={local.maintenanceIdentifier} onChange={(v) => setLocal({ ...local, maintenanceIdentifier: v })} theme={theme} placeholder="مثال: صيانة" />
                      )}
                    </View>
                  </>
                )}

                {activeSection === 'cashRisk' && (
                  <>
                    <NoteBox text="الأجهزة التي يتجاوز فيها إجمالي ودائع أعمدة الكاش الحد المحدد." theme={theme} />
                    <SwitchRow label="تفعيل خاصية كاش ريسك" value={local.cashRiskEnabled} onChange={(v) => setLocal({ ...local, cashRiskEnabled: v })} theme={theme} />
                    {local.cashRiskEnabled && (
                      <Field label="حد كاش ريسك" value={String(local.cashRiskThreshold ?? 5000)} onChange={(v) => setLocal({ ...local, cashRiskThreshold: Number(v) || 0 })} theme={theme} keyboardType="numeric" placeholder="5000" />
                    )}
                    <View style={{ gap: 10 }}>
                      <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>أعمدة خدمات الكاش ريسك</Text>
                      {(local.cashRiskColumns || []).map((col, i) => (
                        <View key={col + i} style={[s.colRow, { backgroundColor: theme.background, borderColor: theme.border }]}>
                          <View style={{ flex: 1, gap: 6 }}>
                            <Text style={{ color: theme.textTertiary, fontFamily: 'Inter_400Regular', fontSize: 11 }}>عمود Excel</Text>
                            <Text style={{ color: theme.text, fontFamily: 'Inter_600SemiBold', fontSize: 13 }}>{col}</Text>
                            <TextInput
                              style={[s.addInput, { borderColor: theme.border, color: theme.text, backgroundColor: theme.surface, fontSize: 12, paddingVertical: 4 }]}
                              placeholder="اسم العرض في التقرير (اختياري)"
                              placeholderTextColor={theme.textTertiary}
                              value={(local.cashRiskColumnLabels || {})[col] || ''}
                              onChangeText={(v) => setLocal((p: any) => ({ ...p, cashRiskColumnLabels: { ...(p.cashRiskColumnLabels || {}), [col]: v } }))}
                            />
                          </View>
                          <TouchableOpacity
                            onPress={() => setLocal((p: any) => ({
                              ...p,
                              cashRiskColumns: (p.cashRiskColumns || []).filter((_: string, idx: number) => idx !== i),
                              cashRiskColumnLabels: Object.fromEntries(Object.entries(p.cashRiskColumnLabels || {}).filter(([k]) => k !== col)),
                            }))}
                            style={[s.colToggle, { backgroundColor: '#FEE2E2', borderColor: theme.border }]}
                          >
                            <Feather name="trash-2" size={14} color="#DC2626" />
                          </TouchableOpacity>
                        </View>
                      ))}
                      <View style={{ gap: 8 }}>
                        <ColumnPickerField value={newCashCol} onChange={setNewCashCol} placeholder="اسم عمود Excel" availableColumns={settings.availableRawColumns || []} theme={theme} />
                        <Field label="اسم العرض في التقرير (اختياري)" value={newCashLabel} onChange={setNewCashLabel} theme={theme} placeholder="مثال: فوري كاش" />
                        <TouchableOpacity
                          onPress={() => {
                            const v = newCashCol.trim();
                            if (!v) return;
                            const cur = local.cashRiskColumns || [];
                            if (cur.includes(v)) { Alert.alert('تنبيه', 'موجود بالفعل'); return; }
                            const lbl = newCashLabel.trim();
                            setLocal((p: any) => ({
                              ...p,
                              cashRiskColumns: [...(p.cashRiskColumns || []), v],
                              cashRiskColumnLabels: lbl ? { ...(p.cashRiskColumnLabels || {}), [v]: lbl } : (p.cashRiskColumnLabels || {}),
                            }));
                            setNewCashCol('');
                            setNewCashLabel('');
                          }}
                          style={[s.addColBtn, { backgroundColor: theme.primary }]}
                        >
                          <Feather name="plus" size={18} color="#fff" />
                          <Text style={{ color: '#fff', fontFamily: 'Inter_600SemiBold', fontSize: 14 }}>إضافة عمود</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  </>
                )}

                {activeSection === 'exclusion' && (
                  <>
                    <NoteBox text="الأجهزة المستثناة تُحذف من جميع الإحصائيات والفئات في كامل التطبيق." theme={theme} />
                    <SwitchRow
                      label="استثناء أجهزة الصيانة تلقائياً"
                      value={local.exclusionSettings?.excludeMaintenance || false}
                      onChange={(v) => setLocal({ ...local, exclusionSettings: { ...(local.exclusionSettings || { excludeMaintenance: false, excludedCenterNames: [], columnConditions: [] }), excludeMaintenance: v } })}
                      theme={theme}
                    />
                    <View style={{ gap: 8 }}>
                      <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>استثناء بأسماء مراكز محددة</Text>
                      {(local.exclusionSettings?.excludedCenterNames || []).map((name, i) => (
                        <View key={name + i} style={s.tagRow}>
                          <View style={[s.tagItem, { backgroundColor: theme.background, borderColor: theme.border }]}>
                            <Text style={{ color: theme.text, fontFamily: 'Inter_400Regular', fontSize: 13 }}>{name}</Text>
                          </View>
                          <TouchableOpacity onPress={() => { const exc = local.exclusionSettings || { excludeMaintenance: false, excludedCenterNames: [], columnConditions: [] }; setLocal({ ...local, exclusionSettings: { ...exc, excludedCenterNames: exc.excludedCenterNames.filter((_, idx) => idx !== i) } }); }} style={s.tagDel}>
                            <Feather name="trash-2" size={14} color="#DC2626" />
                          </TouchableOpacity>
                        </View>
                      ))}
                      <View style={s.addRow}>
                        <TextInput value={newExcName} onChangeText={setNewExcName} placeholder="اسم المركز كما في البيانات" placeholderTextColor={theme.textTertiary}
                          style={[s.addInput, { backgroundColor: theme.background, borderColor: theme.border, color: theme.text }]} />
                        <TouchableOpacity onPress={() => { const v = newExcName.trim(); if (!v) return; const exc = local.exclusionSettings || { excludeMaintenance: false, excludedCenterNames: [], columnConditions: [] }; if (exc.excludedCenterNames.includes(v)) { Alert.alert('تنبيه', 'موجود'); return; } setLocal({ ...local, exclusionSettings: { ...exc, excludedCenterNames: [...exc.excludedCenterNames, v] } }); setNewExcName(''); }} style={[s.addBtn, { backgroundColor: theme.primary }]}>
                          <Feather name="plus" size={18} color="#fff" />
                        </TouchableOpacity>
                      </View>
                    </View>
                    <View style={{ gap: 8 }}>
                      <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>استثناء بشرط عمود محدد</Text>
                      <Text style={{ color: theme.textTertiary, fontFamily: 'Inter_400Regular', fontSize: 12 }}>مثال: إذا كان العمود "Type" = "VIP". اتركها فارغة لمطابقة الخلايا الفارغة.</Text>
                      {(local.exclusionSettings?.columnConditions || []).map((cond, i) => (
                        <View key={i} style={s.tagRow}>
                          <View style={[s.tagItem, { backgroundColor: theme.background, borderColor: theme.border, flex: 1 }]}>
                            <Text style={{ color: theme.text, fontFamily: 'Inter_400Regular', fontSize: 13 }}>{cond.columnName} = {cond.value || '[فارغ]'}</Text>
                          </View>
                          <TouchableOpacity onPress={() => { const exc = local.exclusionSettings || { excludeMaintenance: false, excludedCenterNames: [], columnConditions: [] }; setLocal({ ...local, exclusionSettings: { ...exc, columnConditions: exc.columnConditions.filter((_, idx) => idx !== i) } }); }} style={s.tagDel}>
                            <Feather name="trash-2" size={14} color="#DC2626" />
                          </TouchableOpacity>
                        </View>
                      ))}
                      <View style={{ gap: 8 }}>
                        <ColumnPickerField value={newExcColName} onChange={setNewExcColName} placeholder="اسم العمود" availableColumns={settings.availableRawColumns || []} theme={theme} />
                        <View style={s.addRow}>
                          <TextInput value={newExcColVal} onChangeText={setNewExcColVal} placeholder="القيمة" placeholderTextColor={theme.textTertiary}
                            style={[s.addInput, { backgroundColor: theme.background, borderColor: theme.border, color: theme.text }]} />
                          <TouchableOpacity onPress={() => {
                            const cn = newExcColName.trim().replace(/[.#$[\]/]/g, '_');
                            if (!cn) { Alert.alert('تنبيه', 'اسم العمود مطلوب'); return; }
                            const exc = local.exclusionSettings || { excludeMaintenance: false, excludedCenterNames: [], columnConditions: [] };
                            // value left empty means "match empty/blank cells"
                            setLocal({ ...local, exclusionSettings: { ...exc, columnConditions: [...exc.columnConditions, { columnName: cn, value: newExcColVal.trim() }] } });
                            setNewExcColName(''); setNewExcColVal('');
                          }} style={[s.addBtn, { backgroundColor: theme.primary }]}>
                            <Feather name="plus" size={18} color="#fff" />
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  </>
                )}

                {(activeSection === 'salesStats' || activeSection === 'serviceDetails') && (
                  <>
                    <NoteBox
                      text={
                        activeSection === 'salesStats'
                          ? 'أعمدة إحصائيات المبيعات — تظهر في بطاقة الإحصائيات الرئيسية للمندوب (كالمبيعات والإير تايم وB2B وB2C). تُخفى إذا أردت.'
                          : 'أعمدة تفاصيل الخدمات — تظهر أسفل الإحصائيات. تُخفى إذا أردت ولا تظهر إلا إذا كانت قيمتها أكبر من الصفر.'
                      }
                      theme={theme}
                    />
                    <SwitchRow
                      label={activeSection === 'salesStats' ? 'إظهار قسم الإحصائيات في التقرير' : 'إظهار قسم الخدمات في التقرير'}
                      value={activeSection === 'salesStats' ? local.showSalesStatsSection !== false : local.showServiceDetailsSection !== false}
                      onChange={(v) => setLocal({ ...local, ...(activeSection === 'salesStats' ? { showSalesStatsSection: v } : { showServiceDetailsSection: v }) })}
                      theme={theme}
                    />
                    {settings.columns
                      .filter((col) => (activeSection === 'serviceDetails' ? col.showInSalesStats : !col.showInSalesStats))
                      .sort((a, b) => a.order - b.order)
                      .map((col) => (
                        <View key={col.id} style={[s.colRow, { backgroundColor: theme.background, borderColor: theme.border }]}>
                          <View style={[s.colDot, { backgroundColor: col.color || '#1A56DB' }]} />
                          <View style={{ flex: 1 }}>
                            <Text style={[s.colName, { color: theme.text, fontFamily: 'Inter_600SemiBold' }]}>{col.label}</Text>
                            <Text style={{ color: theme.textTertiary, fontFamily: 'Inter_400Regular', fontSize: 11, marginTop: 2 }}>
                              {col.type === 'formula' ? 'معادلة' : col.sourceColumn || '—'}
                            </Text>
                          </View>
                          <TouchableOpacity onPress={() => toggleVisible(col)} style={[s.colToggle, { backgroundColor: col.isVisible ? '#ECFDF5' : theme.background, borderColor: theme.border }]}>
                            <Feather name={col.isVisible ? 'eye' : 'eye-off'} size={14} color={col.isVisible ? '#059669' : theme.textTertiary} />
                          </TouchableOpacity>
                          <TouchableOpacity onPress={() => openEditColumn(col)} style={[s.colToggle, { backgroundColor: '#FEF9C3', borderColor: theme.border }]}>
                            <Feather name="edit-2" size={14} color="#D97706" />
                          </TouchableOpacity>
                          <TouchableOpacity onPress={() => handleRemoveColumn(col)} style={[s.colToggle, { backgroundColor: '#FEE2E2', borderColor: theme.border }]}>
                            <Feather name="trash-2" size={14} color="#DC2626" />
                          </TouchableOpacity>
                        </View>
                      ))}
                    <TouchableOpacity
                      style={[s.addColBtn, { backgroundColor: activeSection === 'salesStats' ? '#1A56DB' : '#DB2777' }]}
                      onPress={() => openAddColumn(activeSection as 'salesStats' | 'serviceDetails')}
                      activeOpacity={0.85}
                    >
                      <Feather name="plus" size={18} color="#fff" />
                      <Text style={{ color: '#fff', fontFamily: 'Inter_700Bold', fontSize: 15 }}>
                        {activeSection === 'salesStats' ? 'إضافة عمود إحصائيات' : 'إضافة خدمة جديدة'}
                      </Text>
                    </TouchableOpacity>
                  </>
                )}

                {/* ── sheetColumns ── */}
                {activeSection === 'sheetColumns' && (
                  <>

                    {/* Request refresh */}
                    <TouchableOpacity
                      style={[s.addColBtn, {
                        backgroundColor: (local.pendingColumnsRefresh ?? settings.pendingColumnsRefresh) ? '#D97706' : '#059669',
                      }]}
                      onPress={() => setLocal((p: any) => ({ ...p, pendingColumnsRefresh: true }))}
                      activeOpacity={0.85}
                    >
                      <Feather name="refresh-cw" size={18} color="#fff" />
                      <Text style={{ color: '#fff', fontFamily: 'Inter_700Bold', fontSize: 14 }}>
                        {(local.pendingColumnsRefresh ?? settings.pendingColumnsRefresh)
                          ? 'طلب التحديث نشط — سيتطبق عند الرفع القادم'
                          : 'طلب تحديث الأعمدة من الشيت'}
                      </Text>
                    </TouchableOpacity>

                    {/* Enable all / Disable all */}
                    {(local.sheetColumns ?? settings.sheetColumns ?? []).length > 0 && (
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <TouchableOpacity
                          style={[s.addColBtn, { flex: 1, backgroundColor: '#1A56DB' }]}
                          onPress={() => setLocal((p: any) => ({ ...p, sheetColumns: (p.sheetColumns ?? settings.sheetColumns ?? []).map((c: any) => ({ ...c, enabled: true })) }))}
                          activeOpacity={0.85}
                        >
                          <Text style={{ color: '#fff', fontFamily: 'Inter_600SemiBold', fontSize: 13 }}>تفعيل الكل</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[s.addColBtn, { flex: 1, backgroundColor: '#DC2626' }]}
                          onPress={() => {
                            const cols: any[] = local.sheetColumns ?? settings.sheetColumns ?? [];
                            const usedCols = cols.filter((c: any) => c.enabled && getColumnUsages(c.name).length > 0);
                            const doDisableAll = () => setLocal((p: any) => ({ ...p, sheetColumns: (p.sheetColumns ?? settings.sheetColumns ?? []).map((c: any) => ({ ...c, enabled: false })) }));
                            if (usedCols.length > 0) {
                              Alert.alert(
                                '⚠️ تحذير — أعمدة مستخدمة',
                                `الأعمدة التالية مستخدمة في الإعدادات وسيتأثر عملها:\n\n${usedCols.map((c: any) => `• ${c.name}: ${getColumnUsages(c.name).join(' | ')}`).join('\n')}\n\nهل تريد إيقاف الكل على أي حال؟`,
                                [{ text: 'تراجع', style: 'cancel' }, { text: 'إيقاف الكل', style: 'destructive', onPress: doDisableAll }],
                              );
                            } else {
                              doDisableAll();
                            }
                          }}
                          activeOpacity={0.85}
                        >
                          <Text style={{ color: '#fff', fontFamily: 'Inter_600SemiBold', fontSize: 13 }}>إيقاف الكل</Text>
                        </TouchableOpacity>
                      </View>
                    )}

                    {/* Column toggle list */}
                    {(local.sheetColumns ?? settings.sheetColumns ?? []).length === 0 ? (
                      <View style={[s.emptyState, { borderColor: theme.border }]}>
                        <Feather name="columns" size={28} color={theme.textTertiary} />
                        <Text style={{ color: theme.textTertiary, fontFamily: 'Inter_400Regular', fontSize: 14, textAlign: 'center' }}>
                          لا توجد أعمدة بعد.{'\n'}ارفع ملف Excel مرة واحدة وستظهر الأعمدة هنا.
                        </Text>
                      </View>
                    ) : (
                      (local.sheetColumns ?? settings.sheetColumns ?? []).map((col: any, idx: number) => {
                        const cols: any[] = local.sheetColumns ?? settings.sheetColumns ?? [];
                        const usages = getColumnUsages(col.name);
                        return (
                          <View key={idx} style={[s.colRow, { backgroundColor: theme.background, borderColor: theme.border }]}>
                            <View style={{ flex: 1 }}>
                              <Text style={[s.colName, { color: theme.text, fontFamily: 'Inter_500Medium' }]}>{col.name}</Text>
                              {usages.length > 0 && (
                                <Text style={{ color: '#D97706', fontFamily: 'Inter_400Regular', fontSize: 11, marginTop: 2 }}>
                                  مستخدم في: {usages.join(' | ')}
                                </Text>
                              )}
                            </View>
                            <Switch
                              value={col.enabled}
                              onValueChange={(v) => handleSheetColumnToggle(cols, idx, v)}
                              trackColor={{ true: '#059669', false: theme.border }}
                              thumbColor="#fff"
                            />
                          </View>
                        );
                      })
                    )}
                  </>
                )}

              </ScrollView>

              {/* Save button — not shown for column/sheet sections (they save immediately or use footer) */}
              {activeSection !== 'salesStats' && activeSection !== 'serviceDetails' && (
                <View style={[s.modalFooter, { borderTopColor: theme.border, backgroundColor: theme.surface }]}>
                  <TouchableOpacity
                    style={[s.saveBtn, { backgroundColor: isSaving ? theme.border : '#059669' }]}
                    onPress={handleSaveSection}
                    disabled={isSaving}
                    activeOpacity={0.85}
                  >
                    {isSaving ? <ActivityIndicator color="#fff" size="small" /> : <Feather name="check" size={20} color="#fff" />}
                    <Text style={[s.saveBtnTxt, { fontFamily: 'Inter_700Bold' }]}>{isSaving ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      {/* ── Column Add/Edit Modal ── */}
      <Modal visible={showColumnModal} animationType="slide" transparent onRequestClose={() => setShowColumnModal(false)}>
        <View style={s.modalOverlay}>
          <KeyboardAvoidingView style={s.modalSheet} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
            <View style={[s.modalSheetInner, { backgroundColor: theme.surface }]}>
              <View style={[s.modalHeader, { borderBottomColor: theme.border }]}>
                <TouchableOpacity onPress={() => setShowColumnModal(false)} style={[s.modalCloseBtn, { backgroundColor: theme.background }]}>
                  <Feather name="x" size={20} color={theme.text} />
                </TouchableOpacity>
                <LinearGradient colors={['#DB2777', '#F472B6']} style={s.modalTitleIcon}>
                  <Feather name="layers" size={18} color="#fff" />
                </LinearGradient>
                <Text style={[s.modalTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
                  {editingColumn ? 'تعديل العمود' : 'إضافة عمود جديد'}
                </Text>
              </View>
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 14 }}>
                <Field label="اسم العمود (للعرض)" value={colForm.label || ''} onChange={(v) => setColForm({ ...colForm, label: v })} theme={theme} placeholder="مثال: الإير تايم" />
                <View style={{ gap: 8 }}>
                  <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>نوع العمود</Text>
                  <View style={s.optRow}>
                    {(['direct', 'formula', 'sum'] as const).map((t) => (
                      <TouchableOpacity key={t} style={[s.optBtn, { backgroundColor: (colForm.type || 'direct') === t ? theme.primary : theme.background, borderColor: theme.border }]}
                        onPress={() => setColForm({ ...colForm, type: t })}>
                        <Text style={[s.optTxt, { color: (colForm.type || 'direct') === t ? '#fff' : theme.textSecondary, fontFamily: 'Inter_500Medium', fontSize: 11 }]}>
                          {t === 'direct' ? 'مباشر' : t === 'formula' ? 'معادلة' : 'مجموع'}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
                {colForm.type !== 'formula' && (
                  <ColumnPickerField label="اسم العمود في Excel" value={colForm.sourceColumn || ''} onChange={(v) => setColForm({ ...colForm, sourceColumn: v })} theme={theme} placeholder="مثال: هوا و كروت-قيمة" availableColumns={settings.availableRawColumns || []} />
                )}
                {colForm.type === 'formula' && (
                  <FormulaBuilder
                    value={colForm.formula || ''}
                    onChange={(v) => setColForm({ ...colForm, formula: v })}
                    availableColumns={settings.availableRawColumns || []}
                    theme={theme}
                  />
                )}
                <Field label="الهدف الشهري (للسهم في الإحصائيات)" value={String(colForm.monthlyTarget ?? 0)} onChange={(v) => setColForm({ ...colForm, monthlyTarget: Number(v) || 0 })} theme={theme} keyboardType="numeric" placeholder="0" />
                <View style={{ gap: 8 }}>
                  <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>لون العمود</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    {COLUMN_COLORS.map((c) => (
                      <TouchableOpacity key={c} onPress={() => setColForm({ ...colForm, color: c })}
                        style={[s.colorDot, { backgroundColor: c, borderWidth: colForm.color === c ? 3 : 0, borderColor: '#fff', opacity: colForm.color === c ? 1 : 0.6 }]} />
                    ))}
                  </View>
                </View>
                <SwitchRow label="إظهار في القائمة" value={colForm.isVisible !== false} onChange={(v) => setColForm({ ...colForm, isVisible: v })} theme={theme} />
                <View style={[s.switchRow, { backgroundColor: (colForm.showInSalesStats ? '#FFF0F8' : '#EBF0FF'), borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 }]}>
                  <Feather name={colForm.showInSalesStats ? 'layers' : 'bar-chart-2'} size={14} color={colForm.showInSalesStats ? '#DB2777' : '#1A56DB'} />
                  <Text style={[s.switchLabel, { color: colForm.showInSalesStats ? '#DB2777' : '#1A56DB', fontFamily: 'Inter_600SemiBold', marginRight: 6 }]}>
                    {colForm.showInSalesStats ? 'ضمن تفاصيل الخدمات' : 'ضمن إحصائيات المبيعات'}
                  </Text>
                </View>
              </ScrollView>
              <View style={[s.modalFooter, { borderTopColor: theme.border, backgroundColor: theme.surface }]}>
                <TouchableOpacity style={[s.saveBtn, { backgroundColor: '#059669' }]} onPress={handleSaveColumn} activeOpacity={0.85}>
                  <Feather name="check" size={20} color="#fff" />
                  <Text style={[s.saveBtnTxt, { fontFamily: 'Inter_700Bold' }]}>
                    {editingColumn ? 'حفظ التعديلات' : 'إضافة العمود'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </View>
  );
}

// ─────────────────────────────────────────────────────────
//  Formula Builder
// ─────────────────────────────────────────────────────────
function FormulaBuilder({
  value, onChange, availableColumns, theme,
}: {
  value: string; onChange: (v: string) => void; availableColumns: string[]; theme: any;
}) {
  const add = (text: string) => onChange(value + text);

  const mathOps = [
    { label: '+', val: ' + ', desc: 'جمع' },
    { label: '−', val: ' - ', desc: 'طرح' },
    { label: '×', val: ' * ', desc: 'ضرب' },
    { label: '÷', val: ' / ', desc: 'قسمة' },
    { label: '(', val: '(', desc: 'قوس يفتح' },
    { label: ')', val: ')', desc: 'قوس يغلق' },
    { label: '%', val: ' % ', desc: 'باقي القسمة' },
    { label: '^', val: ' ** ', desc: 'أس' },
  ];
  const compareOps = [
    { label: '>', val: ' > ' }, { label: '<', val: ' < ' },
    { label: '≥', val: ' >= ' }, { label: '≤', val: ' <= ' },
    { label: '=', val: ' == ' }, { label: '≠', val: ' != ' },
  ];
  const logicOps = [
    { label: 'AND', val: ' && ', color: '#059669' },
    { label: 'OR', val: ' || ', color: '#059669' },
    { label: 'IF( شرط , صح , خطأ )', val: 'IF( 0 , 0 , 0 )', color: '#7C3AED' },
    { label: 'MAX( أ , ب )', val: 'MAX( 0 , 0 )', color: '#0891B2' },
    { label: 'MIN( أ , ب )', val: 'MIN( 0 , 0 )', color: '#0891B2' },
    { label: 'ABS( قيمة )', val: 'ABS( 0 )', color: '#D97706' },
  ];
  const nums = ['0','1','2','3','4','5','6','7','8','9','.'];

  return (
    <View style={{ gap: 12 }}>
      {/* ── Formula Display ── */}
      <View style={[fb.formulaBox, { borderColor: '#1A56DB', backgroundColor: theme.background }]}>
        <View style={fb.formulaHeader}>
          <Feather name="code" size={13} color="#1A56DB" />
          <Text style={[fb.formulaHeaderTxt, { color: '#1A56DB', fontFamily: 'Inter_700Bold' }]}>المعادلة</Text>
          <View style={{ flex: 1 }} />
          <TouchableOpacity onPress={() => onChange(value.length > 0 ? value.slice(0, -1) : '')} style={fb.smallBtn}>
            <Text style={{ color: '#DC2626', fontFamily: 'Inter_700Bold', fontSize: 14 }}>⌫</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => onChange('')} style={[fb.smallBtn, { backgroundColor: '#FEE2E2' }]}>
            <Text style={{ color: '#DC2626', fontFamily: 'Inter_600SemiBold', fontSize: 11 }}>مسح</Text>
          </TouchableOpacity>
        </View>
        <TextInput
          value={value}
          onChangeText={onChange}
          multiline
          style={[fb.formulaInput, { color: theme.text, fontFamily: 'Inter_400Regular' }]}
          placeholder="اضغط على الأعمدة والعمليات أدناه لبناء المعادلة..."
          placeholderTextColor={theme.textTertiary}
          textAlign="left"
          textAlignVertical="top"
        />
      </View>

      {/* ── Available Columns ── */}
      <View style={fb.section}>
        <View style={[fb.secHdr, { backgroundColor: '#EBF0FF' }]}>
          <Feather name="database" size={13} color="#1A56DB" />
          <Text style={[fb.secHdrTxt, { color: '#1A56DB', fontFamily: 'Inter_700Bold' }]}>الأعمدة المتاحة من الشيت</Text>
        </View>
        {availableColumns.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 6 }}>
            <View style={{ flexDirection: 'row', gap: 7, paddingBottom: 4, paddingRight: 4 }}>
              {availableColumns.map((col) => (
                <TouchableOpacity key={col} onPress={() => add(col)} activeOpacity={0.75} style={fb.colChip}>
                  <Text style={fb.colChipTxt} numberOfLines={1}>{col}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
        ) : (
          <View style={[fb.emptyMsg, { backgroundColor: theme.background }]}>
            <Feather name="upload-cloud" size={16} color={theme.textTertiary} />
            <Text style={[fb.emptyTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
              ارفع ملف البيانات أولاً لتظهر أعمدة الشيت هنا
            </Text>
          </View>
        )}
      </View>

      {/* ── Math Operators ── */}
      <View style={fb.section}>
        <View style={[fb.secHdr, { backgroundColor: '#FEF3C7' }]}>
          <Text style={[fb.secHdrTxt, { color: '#D97706', fontFamily: 'Inter_700Bold' }]}>➕ العمليات الحسابية</Text>
        </View>
        <View style={[fb.opsGrid, { marginTop: 6 }]}>
          {mathOps.map((op) => (
            <TouchableOpacity key={op.label} onPress={() => add(op.val)} activeOpacity={0.75}
              style={[fb.opBtn, { backgroundColor: '#FEF3C7', borderColor: '#D97706' + '60' }]}>
              <Text style={[fb.opBtnSymbol, { color: '#D97706', fontFamily: 'Inter_700Bold' }]}>{op.label}</Text>
              <Text style={[fb.opBtnDesc, { color: '#D97706', fontFamily: 'Inter_400Regular' }]}>{op.desc}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* ── Comparison Operators ── */}
      <View style={fb.section}>
        <View style={[fb.secHdr, { backgroundColor: '#F3E8FF' }]}>
          <Text style={[fb.secHdrTxt, { color: '#7C3AED', fontFamily: 'Inter_700Bold' }]}>🔍 عمليات المقارنة</Text>
        </View>
        <View style={[fb.opsGrid, { marginTop: 6 }]}>
          {compareOps.map((op) => (
            <TouchableOpacity key={op.label} onPress={() => add(op.val)} activeOpacity={0.75}
              style={[fb.opBtn, { backgroundColor: '#F3E8FF', borderColor: '#7C3AED' + '60' }]}>
              <Text style={[fb.opBtnSymbol, { color: '#7C3AED', fontFamily: 'Inter_700Bold', fontSize: 17 }]}>{op.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* ── Logic / Condition ── */}
      <View style={fb.section}>
        <View style={[fb.secHdr, { backgroundColor: '#ECFDF5' }]}>
          <Text style={[fb.secHdrTxt, { color: '#059669', fontFamily: 'Inter_700Bold' }]}>🔗 المنطق والشرط (IF / AND / OR)</Text>
        </View>
        <View style={[fb.opsGrid, { marginTop: 6 }]}>
          {logicOps.map((op) => (
            <TouchableOpacity key={op.label} onPress={() => add(op.val)} activeOpacity={0.75}
              style={[fb.logicBtn, { backgroundColor: op.color + '15', borderColor: op.color + '50' }]}>
              <Text style={[fb.logicBtnTxt, { color: op.color, fontFamily: 'Inter_700Bold' }]}>{op.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* ── Numbers ── */}
      <View style={fb.section}>
        <View style={[fb.secHdr, { backgroundColor: theme.background, borderWidth: 1, borderColor: theme.border }]}>
          <Text style={[fb.secHdrTxt, { color: theme.textSecondary, fontFamily: 'Inter_700Bold' }]}>🔢 الأرقام</Text>
        </View>
        <View style={[fb.opsGrid, { marginTop: 6 }]}>
          {nums.map((n) => (
            <TouchableOpacity key={n} onPress={() => add(n)} activeOpacity={0.75}
              style={[fb.numBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[fb.numBtnTxt, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>{n}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity onPress={() => add(' ')} activeOpacity={0.75}
            style={[fb.numBtn, { backgroundColor: theme.surface, borderColor: theme.border, minWidth: 60 }]}>
            <Text style={[fb.numBtnTxt, { color: theme.textSecondary, fontFamily: 'Inter_400Regular', fontSize: 11 }]}>مسافة</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* ── Hint ── */}
      <View style={[fb.hint, { backgroundColor: theme.background, borderColor: theme.border }]}>
        <Feather name="info" size={12} color={theme.textTertiary} />
        <Text style={[fb.hintTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
          اضغط على أي عمود أو عملية لإضافتها للمعادلة. يمكنك أيضاً الكتابة مباشرة في مربع المعادلة. مثال: {'IF( مبيعات > 1000 , مبيعات , 0 )'}
        </Text>
      </View>
    </View>
  );
}

const fb = StyleSheet.create({
  formulaBox: { borderRadius: 14, borderWidth: 2, padding: 12, gap: 8 },
  formulaHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  formulaHeaderTxt: { fontSize: 13 },
  smallBtn: { borderRadius: 7, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: 'rgba(220,38,38,0.08)', marginLeft: 4 },
  formulaInput: { fontSize: 13, minHeight: 64, textAlignVertical: 'top', lineHeight: 20 },
  section: { gap: 4 },
  secHdr: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10 },
  secHdrTxt: { fontSize: 13 },
  colChip: { backgroundColor: '#1A56DB', paddingHorizontal: 11, paddingVertical: 8, borderRadius: 9, maxWidth: 180 },
  colChipTxt: { color: '#fff', fontSize: 12, fontFamily: 'Inter_500Medium' },
  emptyMsg: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10, marginTop: 6 },
  emptyTxt: { flex: 1, fontSize: 12 },
  opsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  opBtn: { paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, borderWidth: 1, alignItems: 'center', minWidth: 44 },
  opBtnSymbol: { fontSize: 20 },
  opBtnDesc: { fontSize: 9, marginTop: 1 },
  logicBtn: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, borderWidth: 1 },
  logicBtnTxt: { fontSize: 13 },
  numBtn: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10, borderWidth: 1, alignItems: 'center', minWidth: 44 },
  numBtnTxt: { fontSize: 17 },
  hint: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, borderRadius: 10, borderWidth: 1, padding: 10 },
  hintTxt: { flex: 1, fontSize: 11, lineHeight: 17 },
});

function Field({ label, value, onChange, theme, placeholder, keyboardType }: {
  label: string; value: string; onChange: (v: string) => void;
  theme: any; placeholder?: string; keyboardType?: any;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>{label}</Text>
      <TextInput
        style={[s.fieldInput, { backgroundColor: theme.background, color: theme.text, borderColor: theme.border, textAlign: 'right', fontFamily: 'Inter_400Regular' }]}
        value={value} onChangeText={onChange} placeholder={placeholder}
        placeholderTextColor={theme.textTertiary} keyboardType={keyboardType || 'default'}
      />
    </View>
  );
}

function SwitchRow({ label, value, onChange, theme }: {
  label: string; value: boolean; onChange: (v: boolean) => void; theme: any;
}) {
  return (
    <View style={s.switchRow}>
      <Text style={[s.switchLabel, { color: theme.text, fontFamily: 'Inter_500Medium' }]}>{label}</Text>
      <Switch value={value} onValueChange={onChange} trackColor={{ false: theme.border, true: theme.primary }} thumbColor="#fff" />
    </View>
  );
}

function NoteBox({ text, theme }: any) {
  return (
    <View style={[s.noteBox, { backgroundColor: theme.primaryLight, borderColor: theme.primary + '30' }]}>
      <Feather name="info" size={14} color={theme.primary} />
      <Text style={[s.noteTxt, { color: theme.primary, fontFamily: 'Inter_400Regular' }]}>{text}</Text>
    </View>
  );
}

function ColumnPickerField({
  label, value, onChange, theme, placeholder, availableColumns,
}: {
  label?: string; value: string; onChange: (v: string) => void;
  theme: any; placeholder?: string; availableColumns: string[];
}) {
  const [open, setOpen] = useState(false);
  const hasCols = availableColumns.length > 0;
  return (
    <View style={{ gap: label ? 6 : 0 }}>
      {!!label && <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>{label}</Text>}
      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
        <TextInput
          style={[s.fieldInput, { flex: 1, backgroundColor: theme.background, color: theme.text, borderColor: open ? '#1A56DB' : theme.border, textAlign: 'right', fontFamily: 'Inter_400Regular' }]}
          value={value} onChangeText={onChange} placeholder={placeholder}
          placeholderTextColor={theme.textTertiary}
        />
        {hasCols && (
          <TouchableOpacity onPress={() => setOpen(!open)}
            style={[cp.toggleBtn, { backgroundColor: open ? '#1A56DB' : '#EBF0FF' }]}>
            <Feather name={open ? 'chevron-up' : 'list'} size={16} color={open ? '#fff' : '#1A56DB'} />
          </TouchableOpacity>
        )}
      </View>
      {open && hasCols && (
        <ScrollView
          style={[cp.list, { backgroundColor: theme.surface, borderColor: '#1A56DB' + '50' }]}
          nestedScrollEnabled showsVerticalScrollIndicator={false}
        >
          {availableColumns.map((col) => (
            <TouchableOpacity key={col} onPress={() => { onChange(col); setOpen(false); }}
              style={[cp.item, { borderBottomColor: theme.border, backgroundColor: value === col ? '#EBF0FF' : 'transparent' }]}>
              <Feather name="columns" size={12} color={value === col ? '#1A56DB' : theme.textTertiary} />
              <Text style={[cp.itemTxt, { color: value === col ? '#1A56DB' : theme.text, fontFamily: value === col ? 'Inter_600SemiBold' : 'Inter_400Regular' }]} numberOfLines={1}>{col}</Text>
              {value === col && <Feather name="check" size={14} color="#059669" />}
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const cp = StyleSheet.create({
  toggleBtn: { width: 44, height: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  list: { maxHeight: 200, borderRadius: 12, borderWidth: 1.5, marginTop: 4, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  itemTxt: { flex: 1, fontSize: 13, textAlign: 'right' },
});

const s = StyleSheet.create({
  root: { flex: 1 },
  denied: { fontSize: 16, marginTop: 12 },
  // Page header
  pageHeader: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 4 },
  pageIconWrap: { width: 52, height: 52, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },
  pageTitle: { fontSize: 22 },
  pageSub: { fontSize: 13, marginTop: 2 },
  // Section cards
  sectionCard: {
    flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 18,
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  secIcon: { width: 48, height: 48, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  secBody: { flex: 1, gap: 4 },
  secTitle: { fontSize: 15 },
  secSummary: { fontSize: 12 },
  // Section modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalSheet: { maxHeight: '92%' },
  modalSheetInner: { borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden', maxHeight: '100%' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 20, borderBottomWidth: 1 },
  modalCloseBtn: { width: 36, height: 36, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  modalTitleIcon: { width: 36, height: 36, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  modalTitle: { flex: 1, fontSize: 18 },
  modalFooter: { padding: 16, borderTopWidth: 1 },
  // Save button
  saveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: 16, height: 56 },
  saveBtnTxt: { color: '#fff', fontSize: 17 },
  // Form elements
  fieldLabel: { fontSize: 13 },
  fieldInput: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  switchLabel: { flex: 1, fontSize: 14 },
  optRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  optBtn: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1 },
  optTxt: { fontSize: 12 },
  noteBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderRadius: 12, borderWidth: 1, padding: 12 },
  noteTxt: { flex: 1, fontSize: 12, lineHeight: 18 },
  // List rows
  tagRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tagItem: { flex: 1, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  tagDel: { backgroundColor: '#FEE2E2', borderRadius: 8, padding: 8 },
  addRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  addInput: { flex: 1, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8, fontSize: 13, textAlign: 'right', fontFamily: 'Inter_400Regular' },
  addBtn: { borderRadius: 8, padding: 10 },
  addColBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: 14, height: 52, marginTop: 4 },
  // Column row
  colRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, borderWidth: 1, padding: 12 },
  colDot: { width: 12, height: 12, borderRadius: 4 },
  colName: { fontSize: 14 },
  colToggle: { width: 34, height: 34, borderRadius: 9, justifyContent: 'center', alignItems: 'center', borderWidth: 1 },
  colorDot: { width: 30, height: 30, borderRadius: 8 },
  emptyState: { borderWidth: 1, borderRadius: 14, borderStyle: 'dashed', padding: 24, alignItems: 'center', gap: 12 },
});
