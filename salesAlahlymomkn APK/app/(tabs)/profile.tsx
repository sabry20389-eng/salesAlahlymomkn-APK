import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Platform, Alert, ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { doc, setDoc } from 'firebase/firestore';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';

import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { db } from '@/constants/firebase';

const ROLE_LABELS: Record<string, string> = {
  superAdmin: 'سوبر أدمن',
  regionalManager: 'مدير إقليمي',
  areaManager: 'مدير منطقة',
  supervisor: 'مشرف',
  teamLeader: 'تيم ليدر',
  representative: 'مندوب',
};

// Light pastel accent per role
const ROLE_ACCENT: Record<string, string> = {
  superAdmin:      '#7C3AED',
  regionalManager: '#9333EA',
  areaManager:     '#1A56DB',
  supervisor:      '#0891B2',
  teamLeader:      '#059669',
  representative:  '#D97706',
};

// Very light gradient (top banner)
const ROLE_LIGHT_GRAD: Record<string, [string, string]> = {
  superAdmin:      ['#EDE9FE', '#F5F3FF'],
  regionalManager: ['#EDE9FE', '#F5F3FF'],
  areaManager:     ['#DBEAFE', '#EFF6FF'],
  supervisor:      ['#CFFAFE', '#ECFEFF'],
  teamLeader:      ['#D1FAE5', '#ECFDF5'],
  representative:  ['#FEF3C7', '#FFFBEB'],
};

function formatLastLogin(ts?: number): string {
  if (!ts) return 'لم يسجل بعد';
  const now = Date.now();
  const diff = now - ts;
  const mins = Math.floor(diff / 60000);
  const hrs  = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1)  return 'منذ لحظات';
  if (mins < 60) return `منذ ${mins} دقيقة`;
  if (hrs  < 24) return `منذ ${hrs} ساعة`;
  if (days < 7)  return `منذ ${days} يوم`;
  return new Date(ts).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ProfileScreen() {
  const { theme, isDark, mode, setMode } = useTheme();
  const { currentUser, logout, updateCurrentUser } = useAuth();
  const insets = useSafeAreaInsets();
  const webTop = Platform.OS === 'web' ? 67 : 0;

  const [newPassword, setNewPassword]     = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSavingPwd, setIsSavingPwd]     = useState(false);
  const [showPwdSection, setShowPwdSection] = useState(false);

  const role       = currentUser?.role || 'representative';
  const accent     = ROLE_ACCENT[role]     || '#1A56DB';
  const lightGrad  = ROLE_LIGHT_GRAD[role] || ROLE_LIGHT_GRAD.areaManager;
  const initials   = (currentUser?.displayName || currentUser?.username || 'U').charAt(0).toUpperCase();

  const handleChangePassword = async () => {
    if (!newPassword.trim() || newPassword.length < 4) {
      Alert.alert('خطأ', 'يجب أن تكون كلمة المرور 4 أحرف على الأقل');
      return;
    }
    if (newPassword !== confirmPassword) {
      Alert.alert('خطأ', 'كلمتا المرور غير متطابقتين');
      return;
    }
    setIsSavingPwd(true);
    try {
      if (!currentUser?.id) throw new Error();
      const updated = { ...currentUser, password: newPassword };
      await setDoc(doc(db, 'users', currentUser.id), updated);
      await updateCurrentUser(updated);
      setNewPassword('');
      setConfirmPassword('');
      setShowPwdSection(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert('تم ✓', 'تم تغيير كلمة المرور بنجاح');
    } catch {
      Alert.alert('خطأ', 'فشل تغيير كلمة المرور');
    }
    setIsSavingPwd(false);
  };

  const handleLogout = () => {
    Alert.alert('تسجيل الخروج', 'هل تريد تسجيل الخروج من حسابك؟', [
      { text: 'إلغاء', style: 'cancel' },
      { text: 'خروج', style: 'destructive', onPress: async () => { await logout(); router.replace('/login'); } },
    ]);
  };

  const themeModes: { value: 'light' | 'dark' | 'system'; label: string; icon: 'sun' | 'moon' | 'monitor' }[] = [
    { value: 'light',  label: 'فاتح',   icon: 'sun'     },
    { value: 'dark',   label: 'داكن',   icon: 'moon'    },
    { value: 'system', label: 'تلقائي', icon: 'monitor' },
  ];

  // ── 3×3 info tiles ──────────────────────────────────────────────────────────
  const createdAt = currentUser?.createdAt
    ? new Date(currentUser.createdAt).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';
  const repsCount = (currentUser?.allowedReps && !currentUser.allowedReps.includes('*'))
    ? `${currentUser.allowedReps.length} مندوب`
    : currentUser?.allowedReps?.includes('*') ? 'الكل' : '—';

  const infoTiles: { icon: any; label: string; value: string }[] = [
    { icon: 'at-sign',  label: 'المستخدم',   value: currentUser?.username || '—'    },
    { icon: 'shield',   label: 'الصلاحية',   value: ROLE_LABELS[role]               },
    { icon: 'users',    label: 'المناديب',   value: repsCount                       },
    { icon: 'calendar', label: 'الإنشاء',    value: createdAt                       },
    { icon: 'clock',    label: 'آخر دخول',   value: formatLastLogin(currentUser?.lastLogin) },
    { icon: 'check-circle', label: 'الحالة', value: currentUser?.isActive !== false ? 'نشط' : 'موقوف' },
  ];

  return (
    <View style={[s.root, { backgroundColor: theme.background }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 84 + 24 }}
      >

        {/* ── Compact Hero Banner ── */}
        <LinearGradient
          colors={isDark ? [accent + '30', accent + '10'] : lightGrad}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={[s.hero, { paddingTop: insets.top + webTop + 16, borderBottomColor: accent + '20' }]}
        >
          <View style={[s.avatarCircle, { backgroundColor: accent + '20', borderColor: accent + '35' }]}>
            <Text style={[s.avatarText, { color: accent, fontFamily: 'Inter_700Bold' }]}>{initials}</Text>
          </View>

          <View style={s.heroInfo}>
            <Text style={[s.heroName, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
              {currentUser?.displayName || currentUser?.username}
            </Text>
            <Text style={[s.heroSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
              @{currentUser?.username}
            </Text>
          </View>

          <View style={[s.roleBadge, { backgroundColor: accent + '18', borderColor: accent + '35' }]}>
            <View style={[s.roleDot, { backgroundColor: accent }]} />
            <Text style={[s.roleBadgeTxt, { color: accent, fontFamily: 'Inter_700Bold' }]}>
              {ROLE_LABELS[role]}
            </Text>
          </View>
        </LinearGradient>

        <View style={{ paddingHorizontal: 16, gap: 14, marginTop: 16 }}>

          {/* ── Info Grid 3×2 ── */}
          <View style={[s.card, { backgroundColor: theme.surface }]}>
            <View style={[s.cardHeader, { borderBottomColor: theme.border }]}>
              <View style={[s.cardIconBg, { backgroundColor: accent + '15' }]}>
                <Feather name="grid" size={14} color={accent} />
              </View>
              <Text style={[s.cardTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
                معلومات الحساب
              </Text>
            </View>
            <View style={s.tileGrid}>
              {infoTiles.map((tile, i) => (
                <View
                  key={i}
                  style={[
                    s.tile,
                    { backgroundColor: isDark ? theme.background : accent + '08', borderColor: accent + '20' },
                    i % 3 !== 2 && s.tileBorderEnd,
                    i < 3       && s.tileBorderBottom,
                  ]}
                >
                  <View style={[s.tileIconWrap, { backgroundColor: accent + '15' }]}>
                    <Feather name={tile.icon} size={13} color={accent} />
                  </View>
                  <Text style={[s.tileLabel, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                    {tile.label}
                  </Text>
                  <Text style={[s.tileValue, { color: theme.text, fontFamily: 'Inter_700Bold' }]} numberOfLines={2}>
                    {tile.value}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          {/* ── Appearance Card ── */}
          <View style={[s.card, { backgroundColor: theme.surface }]}>
            <View style={[s.cardHeader, { borderBottomColor: theme.border }]}>
              <View style={[s.cardIconBg, { backgroundColor: '#F59E0B15' }]}>
                <Feather name="sun" size={14} color="#F59E0B" />
              </View>
              <Text style={[s.cardTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>المظهر</Text>
            </View>
            <View style={s.themeRow}>
              {themeModes.map((m) => {
                const active = mode === m.value;
                return (
                  <TouchableOpacity
                    key={m.value}
                    style={[
                      s.themeBtn,
                      {
                        backgroundColor: active ? accent : theme.background,
                        borderColor: active ? accent : theme.border,
                      },
                    ]}
                    onPress={() => { setMode(m.value); Haptics.selectionAsync(); }}
                    activeOpacity={0.75}
                  >
                    <View style={[s.themeIconWrap, { backgroundColor: active ? 'rgba(255,255,255,0.25)' : accent + '12' }]}>
                      <Feather name={m.icon} size={16} color={active ? '#fff' : accent} />
                    </View>
                    <Text style={[s.themeBtnTxt, { color: active ? '#fff' : theme.textSecondary, fontFamily: active ? 'Inter_700Bold' : 'Inter_400Regular' }]}>
                      {m.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* ── Security Card ── */}
          <View style={[s.card, { backgroundColor: theme.surface }]}>
            <TouchableOpacity
              style={[s.cardHeader, {
                borderBottomColor: showPwdSection ? theme.border : 'transparent',
                marginBottom: showPwdSection ? 0 : -4,
              }]}
              onPress={() => { setShowPwdSection(!showPwdSection); Haptics.selectionAsync(); }}
              activeOpacity={0.7}
            >
              <View style={[s.cardIconBg, { backgroundColor: '#DC262615' }]}>
                <Feather name="lock" size={14} color="#DC2626" />
              </View>
              <Text style={[s.cardTitle, { color: theme.text, fontFamily: 'Inter_700Bold', flex: 1 }]}>
                تغيير كلمة المرور
              </Text>
              <Feather
                name={showPwdSection ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={theme.textTertiary}
              />
            </TouchableOpacity>

            {showPwdSection && (
              <View style={{ gap: 12, padding: 16 }}>
                <PwdField label="كلمة المرور الجديدة" value={newPassword} onChangeText={setNewPassword} theme={theme} accent={accent} />
                <PwdField label="تأكيد كلمة المرور"  value={confirmPassword} onChangeText={setConfirmPassword} theme={theme} accent={accent} />
                <TouchableOpacity
                  style={[s.saveBtn, { backgroundColor: accent, opacity: isSavingPwd ? 0.7 : 1 }]}
                  onPress={handleChangePassword}
                  disabled={isSavingPwd}
                  activeOpacity={0.85}
                >
                  {isSavingPwd
                    ? <ActivityIndicator color="#fff" size="small" />
                    : <><Feather name="check" size={16} color="#fff" /><Text style={[s.saveBtnTxt, { fontFamily: 'Inter_700Bold' }]}>حفظ</Text></>
                  }
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* ── Logout ── */}
          <TouchableOpacity
            style={[s.logoutBtn, { backgroundColor: isDark ? '#2D1515' : '#FEF2F2', borderColor: '#DC262628' }]}
            onPress={handleLogout}
            activeOpacity={0.8}
          >
            <View style={s.logoutIconWrap}>
              <Feather name="log-out" size={17} color="#DC2626" />
            </View>
            <Text style={[s.logoutTxt, { fontFamily: 'Inter_700Bold' }]}>تسجيل الخروج</Text>
          </TouchableOpacity>

          {/* ── Version ── */}
          <View style={s.versionRow}>
            <View style={[s.versionDot, { backgroundColor: theme.border }]} />
            <Text style={[s.versionTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
              تطبيق تقارير المبيعات
            </Text>
            <View style={[s.versionChip, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Text style={[s.versionChipTxt, { color: theme.textTertiary, fontFamily: 'Inter_500Medium' }]}>v 1.0.0</Text>
            </View>
            <View style={[s.versionDot, { backgroundColor: theme.border }]} />
          </View>

        </View>
      </ScrollView>
    </View>
  );
}

function PwdField({ label, value, onChangeText, theme, accent }: any) {
  const [show, setShow] = useState(false);
  return (
    <View style={{ gap: 7 }}>
      <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>{label}</Text>
      <View style={[s.pwdWrap, {
        borderColor: value.length > 0 ? accent : theme.border,
        backgroundColor: theme.background,
      }]}>
        <TextInput
          style={[s.pwdInput, { color: theme.text, fontFamily: 'Inter_400Regular' }]}
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={!show}
          textAlign="right"
          placeholder="••••••••"
          placeholderTextColor={theme.textTertiary}
        />
        <TouchableOpacity onPress={() => setShow(!show)} style={s.eyeBtn}>
          <Feather name={show ? 'eye-off' : 'eye'} size={16} color={value.length > 0 ? accent : theme.textTertiary} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },

  // ── Hero (compact horizontal) ──
  hero: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingHorizontal: 20, paddingBottom: 16,
    borderBottomWidth: 1,
  },
  avatarCircle: {
    width: 56, height: 56, borderRadius: 18,
    borderWidth: 1.5, justifyContent: 'center', alignItems: 'center',
  },
  avatarText: { fontSize: 24 },
  heroInfo: { flex: 1 },
  heroName: { fontSize: 18, marginBottom: 2 },
  heroSub:  { fontSize: 13 },
  roleBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    borderWidth: 1, borderRadius: 20,
    paddingHorizontal: 10, paddingVertical: 5,
  },
  roleDot: { width: 6, height: 6, borderRadius: 3 },
  roleBadgeTxt: { fontSize: 12 },

  // ── Card ──
  card: {
    borderRadius: 20, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 16, paddingVertical: 13,
    borderBottomWidth: 1,
  },
  cardIconBg: { width: 30, height: 30, borderRadius: 9, justifyContent: 'center', alignItems: 'center' },
  cardTitle:  { fontSize: 14 },

  // ── Info Grid ──
  tileGrid: {
    flexDirection: 'row', flexWrap: 'wrap',
  },
  tile: {
    width: '33.333%', padding: 14, gap: 5,
    borderWidth: 0,
  },
  tileBorderEnd:    { borderEndWidth: 0.5 },
  tileBorderBottom: { borderBottomWidth: 0.5 },
  tileIconWrap: {
    width: 28, height: 28, borderRadius: 8,
    justifyContent: 'center', alignItems: 'center',
    marginBottom: 2,
  },
  tileLabel: { fontSize: 11 },
  tileValue: { fontSize: 13, lineHeight: 18 },

  // ── Theme ──
  themeRow:    { flexDirection: 'row', gap: 10, padding: 14 },
  themeBtn:    { flex: 1, alignItems: 'center', gap: 7, borderWidth: 1.5, borderRadius: 14, paddingVertical: 12 },
  themeIconWrap: { width: 36, height: 36, borderRadius: 11, justifyContent: 'center', alignItems: 'center' },
  themeBtnTxt: { fontSize: 12 },

  // ── Save ──
  saveBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    borderRadius: 12, height: 46,
  },
  saveBtnTxt: { color: '#fff', fontSize: 15 },

  // ── Logout ──
  logoutBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    borderRadius: 18, height: 54, borderWidth: 1,
  },
  logoutIconWrap: {
    width: 34, height: 34, borderRadius: 10,
    backgroundColor: '#DC262615',
    justifyContent: 'center', alignItems: 'center',
  },
  logoutTxt: { color: '#DC2626', fontSize: 15 },

  // ── Version ──
  versionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 4 },
  versionDot: { width: 4, height: 4, borderRadius: 2 },
  versionTxt: { fontSize: 12 },
  versionChip: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 3 },
  versionChipTxt: { fontSize: 11 },

  // ── Password ──
  fieldLabel: { fontSize: 13 },
  pwdWrap: {
    flexDirection: 'row', alignItems: 'center',
    borderWidth: 1.5, borderRadius: 12,
    paddingHorizontal: 12, height: 48,
  },
  pwdInput: { flex: 1, fontSize: 15 },
  eyeBtn:   { padding: 4 },
});
