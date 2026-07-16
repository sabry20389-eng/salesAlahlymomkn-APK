import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput,
  FlatList, Modal, Platform, ActivityIndicator, Alert, Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  collection, getDocs, doc, setDoc, deleteDoc, onSnapshot, getDoc,
  addDoc, query, where, arrayUnion, updateDoc,
} from 'firebase/firestore';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';

import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { db } from '@/constants/firebase';
import { AppUser, UserRole } from '@/types';

const ROLE_LABELS: Record<UserRole, string> = {
  superAdmin: 'سوبر أدمن',
  regionalManager: 'مدير إقليمي',
  areaManager: 'مدير منطقة',
  supervisor: 'مشرف',
  teamLeader: 'تيم ليدر',
  representative: 'مندوب',
};

const ROLE_COLORS: Record<UserRole, string> = {
  superAdmin: '#7C3AED',
  regionalManager: '#9333EA',
  areaManager: '#1A56DB',
  supervisor: '#0891B2',
  teamLeader: '#059669',
  representative: '#D97706',
};

const ALLOWED_ROLES_BY_CREATOR: Record<UserRole, UserRole[]> = {
  superAdmin: ['superAdmin', 'regionalManager', 'areaManager', 'supervisor', 'teamLeader', 'representative'],
  regionalManager: ['areaManager', 'supervisor', 'teamLeader', 'representative'],
  areaManager: ['supervisor', 'teamLeader', 'representative'],
  supervisor: ['teamLeader', 'representative'],
  teamLeader: [],
  representative: [],
};

// ─────────────────────────────────────────────────────────
//  Notifications
// ─────────────────────────────────────────────────────────
interface AppNotification {
  id: string;
  message: string;
  senderName: string;
  senderId: string;
  senderRole: string;
  targetUserIds: string[];
  targetLabel: string;
  createdAt: number;
  readBy: string[];
}

const NOTIF_TARGET_OPTIONS: Record<string, { role: string | null; label: string }[]> = {
  superAdmin: [
    { role: null, label: 'الكل' },
    { role: 'regionalManager', label: 'مديرو الإقليمي' },
    { role: 'areaManager', label: 'مديرو المناطق' },
    { role: 'supervisor', label: 'المشرفون' },
    { role: 'teamLeader', label: 'التيم ليدر' },
    { role: 'representative', label: 'المناديب' },
  ],
  regionalManager: [
    { role: null, label: 'الكل' },
    { role: 'areaManager', label: 'مديرو المناطق' },
    { role: 'supervisor', label: 'المشرفون' },
    { role: 'teamLeader', label: 'التيم ليدر' },
    { role: 'representative', label: 'المناديب' },
  ],
  areaManager: [
    { role: null, label: 'الكل' },
    { role: 'supervisor', label: 'المشرفون' },
    { role: 'teamLeader', label: 'التيم ليدر' },
    { role: 'representative', label: 'المناديب' },
  ],
  supervisor: [
    { role: null, label: 'الكل' },
    { role: 'teamLeader', label: 'التيم ليدر' },
    { role: 'representative', label: 'المناديب' },
  ],
};

function formatRelTime(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return 'الآن';
  if (mins < 60) return `منذ ${mins} دقيقة`;
  if (hours < 24) return `منذ ${hours} ساعة`;
  return `منذ ${days} يوم`;
}

// ─────────────────────────────────────────────────────────
//  Helper: strip undefined values before Firebase write
// ─────────────────────────────────────────────────────────
function cleanObj(obj: Record<string, any>): Record<string, any> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

export default function UsersScreen() {
  const { theme } = useTheme();
  const { currentUser, isSuperAdmin, isRegionalManager, isAreaManager, isSupervisor, canManageUsers, canViewMap } = useAuth();
  const insets = useSafeAreaInsets();
  const webTop = Platform.OS === 'web' ? 67 : 0;

  const [users, setUsers] = useState<AppUser[]>([]);
  const [allReps, setAllReps] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [editUser, setEditUser] = useState<AppUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [filterRole, setFilterRole] = useState<UserRole | null>(null);

  const [selectedAMId, setSelectedAMId] = useState<string | null>(null);

  const [supervisorsList, setSupervisorsList] = useState<AppUser[]>([]);
  const [supervisorRepsMap, setSupervisorRepsMap] = useState<Record<string, string[]>>({});
  const [repLocations, setRepLocations] = useState<Record<string, any>>({});

  const [form, setForm] = useState({
    username: '', password: '', displayName: '',
    role: 'representative' as UserRole,
    allowedReps: [] as string[],
    isActive: true,
    selectedSupervisorId: '',
    selectedAllowedAMs: [] as string[],
    selectedAMForRM: '',
  });
  const [isSaving, setIsSaving] = useState(false);

  // ── Notifications state ────────────────────────────────────────────────
  const [myNotifs, setMyNotifs] = useState<AppNotification[]>([]);
  const [notifMessage, setNotifMessage] = useState('');
  const [notifTarget, setNotifTarget] = useState<string | null>(null);
  const [notifSending, setNotifSending] = useState(false);
  const [showNotifCard, setShowNotifCard] = useState(true);
  const [notifDetail, setNotifDetail] = useState<AppNotification | null>(null);

  // ── area manager ID to load reps from ──────────────────────────────────
  const supId = currentUser?.role === 'areaManager' ? currentUser.id : currentUser?.supervisorId;

  useEffect(() => {
    if (!canManageUsers) return;

    const unsub = onSnapshot(collection(db, 'users'), (snap) => {
      const list: AppUser[] = snap.docs.map((d) => d.data() as AppUser);
      if (isSuperAdmin) {
        const sups = list.filter((u) => u.role === 'areaManager');
        setSupervisorsList(sups);
      } else if (isRegionalManager) {
        const allowedAMs = currentUser?.allowedAreaManagers || [];
        const sups = list.filter((u) => u.role === 'areaManager' && allowedAMs.includes(u.id));
        setSupervisorsList(sups);
      }
      const filtered = isSuperAdmin
        ? list
        : isRegionalManager
          ? list.filter((u) => {
              const allowedAMs = currentUser?.allowedAreaManagers || [];
              return allowedAMs.includes(u.id) || allowedAMs.includes(u.supervisorId || '') || u.createdBy === currentUser?.id;
            })
          : list.filter((u) => u.supervisorId === currentUser?.id || u.createdBy === currentUser?.id);
      setUsers(filtered);
      setIsLoading(false);
    });

    // Reps only from this supervisor's uploaded data (chunked format)
    const loadRepsFromChunks = async (sid: string): Promise<string[]> => {
      const metaSnap = await getDoc(doc(db, 'salesData', sid));
      if (!metaSnap.exists()) return [];
      const meta = metaSnap.data();
      let rows: any[] = [];
      if (meta?.rows) {
        rows = meta.rows; // legacy
      } else {
        const chunkDocs = await Promise.all(
          Array.from({ length: meta?.chunkCount || 0 }, (_, i) =>
            getDoc(doc(db, 'salesData', sid, 'chunks', String(i)))
          )
        );
        chunkDocs.forEach((c) => { if (c.exists()) rows.push(...(c.data()?.rows || [])); });
      }
      return Array.from(new Set(rows.map((r: any) => r.Rep).filter(Boolean))) as string[];
    };

    if (supId) {
      loadRepsFromChunks(supId).then((reps) => setAllReps(reps.sort()));
    } else if (isRegionalManager) {
      const allowedAMs = currentUser?.allowedAreaManagers || [];
      Promise.all(allowedAMs.map((amId) => loadRepsFromChunks(amId))).then((all) => {
        const repsMap: Record<string, string[]> = {};
        const allRepsSet = new Set<string>();
        allowedAMs.forEach((amId, i) => { repsMap[amId] = all[i]; all[i].forEach((r) => allRepsSet.add(r)); });
        setSupervisorRepsMap(repsMap);
        setAllReps(Array.from(allRepsSet).sort());
      });
    } else if (isSuperAdmin) {
      // superAdmin: load reps per area manager so modal shows correct reps per supervisor
      getDocs(collection(db, 'salesData')).then(async (snap) => {
        const repsMap: Record<string, string[]> = {};
        const allRepsSet = new Set<string>();
        for (const d of snap.docs) {
          const reps = await loadRepsFromChunks(d.id);
          repsMap[d.id] = reps;
          reps.forEach((r) => allRepsSet.add(r));
        }
        setSupervisorRepsMap(repsMap);
        setAllReps(Array.from(allRepsSet).sort());
      });
    }

    return () => unsub();
  }, [currentUser]);

  // Load rep locations for admin/areaManager only (new supervisor cannot see locations)
  useEffect(() => {
    if (!canManageUsers || isSupervisor) return;
    const unsub = onSnapshot(collection(db, 'repLocations'), (snap) => {
      const loc: Record<string, any> = {};
      snap.docs.forEach((d) => { loc[d.id] = d.data(); });
      setRepLocations(loc);
    });
    return () => unsub();
  }, [canManageUsers]);

  // ── Load my sent notifications ─────────────────────────────────────────
  useEffect(() => {
    if (!currentUser?.id) return;
    const q = query(collection(db, 'notifications'), where('senderId', '==', currentUser.id));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as AppNotification));
      list.sort((a, b) => b.createdAt - a.createdAt);
      setMyNotifs(list.slice(0, 30));
    });
    return () => unsub();
  }, [currentUser?.id]);

  const handleSendNotification = async () => {
    if (!notifMessage.trim()) { Alert.alert('خطأ', 'يجب كتابة رسالة الإشعار'); return; }
    const pool = users.filter((u) => u.id !== currentUser?.id);
    const targetUserIds = notifTarget === null
      ? pool.map((u) => u.id)
      : pool.filter((u) => u.role === notifTarget).map((u) => u.id);
    if (targetUserIds.length === 0) { Alert.alert('تنبيه', 'لا يوجد مستخدمون في هذه الفئة'); return; }
    const targetOpts = NOTIF_TARGET_OPTIONS[currentUser?.role || ''] || [];
    const targetLabel = targetOpts.find((o) => o.role === notifTarget)?.label || 'الكل';
    setNotifSending(true);
    try {
      await addDoc(collection(db, 'notifications'), {
        message: notifMessage.trim(),
        senderName: currentUser?.displayName || currentUser?.username || '',
        senderId: currentUser?.id || '',
        senderRole: currentUser?.role || '',
        targetUserIds,
        targetLabel,
        createdAt: Date.now(),
        readBy: [],
      });
      setNotifMessage('');
      Alert.alert('تم', `تم إرسال الإشعار إلى ${targetUserIds.length} مستخدم`);
    } catch (_) {
      Alert.alert('خطأ', 'فشل في إرسال الإشعار. تحقق من الاتصال');
    } finally {
      setNotifSending(false);
    }
  };

  const openAdd = () => {
    const allowedRoles = ALLOWED_ROLES_BY_CREATOR[currentUser?.role || 'areaManager'];
    const defaultRole = allowedRoles[allowedRoles.length - 1] || 'representative';
    setForm({ username: '', password: '', displayName: '', role: defaultRole, allowedReps: [], isActive: true, selectedSupervisorId: '', selectedAllowedAMs: [], selectedAMForRM: '' });
    setEditUser(null);
    setShowAddModal(true);
  };

  const openEdit = (user: AppUser) => {
    setForm({
      username: user.username,
      password: user.password,
      displayName: user.displayName || '',
      role: user.role,
      allowedReps: user.allowedReps || [],
      isActive: user.isActive !== false,
      selectedSupervisorId: user.supervisorId || '',
      selectedAllowedAMs: (user as any).allowedAreaManagers || [],
      selectedAMForRM: user.supervisorId || '',
    });
    setEditUser(user);
    setShowAddModal(true);
  };

  const handleSave = async () => {
    if (!form.username.trim()) {
      Alert.alert('خطأ', 'اسم المستخدم مطلوب');
      return;
    }
    if (!form.password.trim()) {
      Alert.alert('خطأ', 'كلمة المرور مطلوبة');
      return;
    }

    // Check for duplicate username globally across ALL users in Firebase
    if (!editUser) {
      try {
        const snap = await getDocs(collection(db, 'users'));
        const allUsers: AppUser[] = snap.docs.map((d) => d.data() as AppUser);
        const duplicate = allUsers.find(
          (u) => u.username.toLowerCase() === form.username.trim().toLowerCase()
        );
        if (duplicate) {
          Alert.alert('خطأ', 'اسم المستخدم موجود بالفعل — اختر اسماً آخر');
          return;
        }
      } catch (_) {
        // تجاهل خطأ الشبكة والسماح بالمتابعة — Firebase سيرفض التكرار لاحقاً
      }
    }

    setIsSaving(true);
    try {
      const userId = editUser?.id || `user_${Date.now()}`;

      // Area managers always see all reps from their own uploaded file
      const finalAllowedReps = form.role === 'areaManager' ? ['*'] : form.allowedReps;

      // Build user object — no undefined values (Firebase rejects them)
      const userData: Record<string, any> = {
        id: userId,
        username: form.username.trim(),
        password: form.password.trim(),
        displayName: form.displayName.trim() || form.username.trim(),
        role: form.role,
        allowedReps: finalAllowedReps,
        isActive: form.isActive,
        createdAt: editUser?.createdAt || Date.now(),
        createdBy: editUser?.createdBy || currentUser?.id || '',
      };

      // allowedAreaManagers: set when creating/editing a regionalManager
      if (form.role === 'regionalManager') {
        if (isSuperAdmin) {
          if (form.selectedAllowedAMs.length === 0) {
            Alert.alert('خطأ', 'يجب اختيار مدير منطقة واحد على الأقل للمدير الإقليمي');
            setIsSaving(false);
            return;
          }
          userData.allowedAreaManagers = form.selectedAllowedAMs;
        }
      }

      // supervisorId: set for supervisor / teamLeader / representative
      if (form.role === 'supervisor' || form.role === 'teamLeader' || form.role === 'representative') {
        if (currentUser?.role === 'superAdmin') {
          const sid = form.selectedSupervisorId || editUser?.supervisorId;
          if (!sid) {
            Alert.alert('خطأ', 'يجب اختيار مدير المنطقة المسؤول عن هذا المستخدم');
            setIsSaving(false);
            return;
          }
          userData.supervisorId = sid;
        } else if (currentUser?.role === 'regionalManager') {
          const sid = form.selectedAMForRM || form.selectedSupervisorId || editUser?.supervisorId;
          if (!sid) {
            Alert.alert('خطأ', 'يجب اختيار مدير المنطقة المسؤول عن هذا المستخدم');
            setIsSaving(false);
            return;
          }
          userData.supervisorId = sid;
        } else if (currentUser?.role === 'areaManager') {
          userData.supervisorId = editUser?.supervisorId || currentUser.id;
        } else if (currentUser?.role === 'supervisor') {
          // New supervisor creates teamLeader/representative → link to area manager
          userData.supervisorId = editUser?.supervisorId || currentUser.supervisorId || '';
        }
      }

      // Preserve lastLogin if editing an existing user
      if (editUser?.lastLogin) {
        userData.lastLogin = editUser.lastLogin;
      }

      await setDoc(doc(db, 'users', userId), cleanObj(userData));
      setShowAddModal(false);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err: any) {
      console.error('Save user error:', err);
      Alert.alert('خطأ في الحفظ', err?.message || 'تأكد من الاتصال بالإنترنت وحاول مجدداً');
    }
    setIsSaving(false);
  };

  const handleDelete = (user: AppUser) => {
    Alert.alert('حذف المستخدم', `هل أنت متأكد من حذف "${user.displayName || user.username}"؟`, [
      { text: 'إلغاء', style: 'cancel' },
      {
        text: 'حذف', style: 'destructive',
        onPress: async () => {
          await deleteDoc(doc(db, 'users', user.id));
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        },
      },
    ]);
  };

  const handleToggleActive = async (user: AppUser) => {
    const updated = { ...user, isActive: !user.isActive };
    await setDoc(doc(db, 'users', user.id), cleanObj(updated));
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const baseFiltered = users.filter((u) => {
    const q = search.toLowerCase();
    const matchSearch = !q || (u.username + (u.displayName || '')).toLowerCase().includes(q);
    const matchRole = !filterRole || u.role === filterRole;
    return matchSearch && matchRole;
  });

  // ── Build grouped flat list ───────────────────────────────────────────────
  type GroupItem =
    | { type: 'sup-header'; supervisor: AppUser; subCount: number }
    | { type: 'user'; user: AppUser; isSub: boolean };

  const buildGroupedList = (): GroupItem[] => {
    const nameOf = (u: AppUser) => (u.displayName || u.username).toLowerCase();
    const ROLE_ORDER: Record<string, number> = { areaManager: 0, supervisor: 0.5, teamLeader: 1, representative: 2, superAdmin: -1, regionalManager: -0.5 };

    if (isSuperAdmin || isRegionalManager) {
      const allAMs = users
        .filter((u) => u.role === 'areaManager')
        .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));

      if (selectedAMId === null) {
        // ── Top level: AM cards + ungrouped users (superAdmin, regionalManager, etc.) ──
        const amIds = new Set(allAMs.map((a) => a.id));
        const linkedIds = new Set(
          users
            .filter((u) => u.role !== 'areaManager' && allAMs.some((am) => u.supervisorId === am.id || u.createdBy === am.id))
            .map((u) => u.id)
        );
        const ungrouped = users
          .filter((u) => !amIds.has(u.id) && !linkedIds.has(u.id))
          .filter((u) => {
            const q = search.toLowerCase();
            return !q || (u.username + (u.displayName || '')).toLowerCase().includes(q);
          })
          .filter((u) => !filterRole || u.role === filterRole)
          .sort((a, b) => (ROLE_ORDER[a.role] ?? 2) - (ROLE_ORDER[b.role] ?? 2) || nameOf(a).localeCompare(nameOf(b)));

        const amCards: GroupItem[] = allAMs.map((am) => {
          const subCount = users.filter(
            (u) => (u.supervisorId === am.id || u.createdBy === am.id) && u.role !== 'areaManager'
          ).length;
          return { type: 'sup-header' as const, supervisor: am, subCount };
        });

        return [
          ...amCards,
          ...ungrouped.map((u) => ({ type: 'user' as const, user: u, isSub: false })),
        ];
      } else {
        // ── Drill-down: show all users under the selected AM ──
        const amUsers = users
          .filter((u) => (u.supervisorId === selectedAMId || u.createdBy === selectedAMId) && u.role !== 'areaManager')
          .filter((u) => {
            const q = search.toLowerCase();
            return !q || (u.username + (u.displayName || '')).toLowerCase().includes(q);
          })
          .filter((u) => !filterRole || u.role === filterRole)
          .sort((a, b) => (ROLE_ORDER[a.role] ?? 2) - (ROLE_ORDER[b.role] ?? 2) || nameOf(a).localeCompare(nameOf(b)));
        return amUsers.map((u) => ({ type: 'user' as const, user: u, isSub: false }));
      }
    } else {
      // AM / Supervisor: just sort by role then name (no headers needed)
      return baseFiltered
        .sort((a, b) => (ROLE_ORDER[a.role] ?? 2) - (ROLE_ORDER[b.role] ?? 2) || nameOf(a).localeCompare(nameOf(b)))
        .map((u) => ({ type: 'user' as const, user: u, isSub: false }));
    }
  };

  const groupedList = buildGroupedList();

  const allowedRolesForCreator = ALLOWED_ROLES_BY_CREATOR[currentUser?.role || 'areaManager'];

  // In modal: use supervisor-specific reps for superAdmin/regionalManager when supervisor is selected
  const modalReps: string[] = (isSuperAdmin || isRegionalManager) && (form.selectedSupervisorId || form.selectedAMForRM)
    ? (supervisorRepsMap[form.selectedSupervisorId || form.selectedAMForRM] || []).sort()
    : allReps;

  if (!canManageUsers) {
    return (
      <View style={[s.root, { backgroundColor: theme.background, justifyContent: 'center', alignItems: 'center' }]}>
        <Feather name="lock" size={48} color={theme.textTertiary} />
        <Text style={[s.denied, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
          ليس لديك صلاحية إدارة المستخدمين
        </Text>
      </View>
    );
  }

  return (
    <View style={[s.root, { backgroundColor: theme.background }]}>
      {/* ── Header ── */}
      <View style={[s.hdr, { paddingTop: insets.top + webTop + 8, backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <View style={s.hdrRow}>
          {(isSuperAdmin || isRegionalManager) && selectedAMId !== null ? (
            <TouchableOpacity
              style={[s.backBtn, { backgroundColor: theme.background, borderColor: theme.border }]}
              onPress={() => { setSelectedAMId(null); setSearch(''); setFilterRole(null); }}
            >
              <Feather name="arrow-right" size={18} color={theme.text} />
            </TouchableOpacity>
          ) : null}
          <Text style={[s.hdrTitle, { color: theme.text, fontFamily: 'Inter_700Bold', flex: 1 }]}>
            {(isSuperAdmin || isRegionalManager) && selectedAMId !== null
              ? (users.find((u) => u.id === selectedAMId)?.displayName || users.find((u) => u.id === selectedAMId)?.username || 'مستخدمو المدير')
              : 'إدارة المستخدمين'}
          </Text>
          <TouchableOpacity style={[s.addBtn, { backgroundColor: theme.primary }]} onPress={openAdd}>
            <Feather name="user-plus" size={16} color="#fff" />
            <Text style={[s.addBtnText, { fontFamily: 'Inter_600SemiBold' }]}>إضافة</Text>
          </TouchableOpacity>
        </View>

        <View style={[s.searchWrap, { backgroundColor: theme.background, borderColor: theme.border }]}>
          <Feather name="search" size={16} color={theme.textTertiary} />
          <TextInput
            style={[s.searchInput, { color: theme.text, fontFamily: 'Inter_400Regular' }]}
            placeholder="بحث عن مستخدم..."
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

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          <TouchableOpacity
            style={[s.roleChip, { backgroundColor: !filterRole ? theme.primary : theme.background, borderColor: theme.border }]}
            onPress={() => setFilterRole(null)}
          >
            <Text style={[s.roleChipText, { color: !filterRole ? '#fff' : theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>الكل</Text>
          </TouchableOpacity>
          {(Object.keys(ROLE_LABELS) as UserRole[])
            .filter((r) => isSuperAdmin ? true : ALLOWED_ROLES_BY_CREATOR[currentUser?.role || 'supervisor'].includes(r))
            .map((role) => (
            <TouchableOpacity
              key={role}
              style={[s.roleChip, { backgroundColor: filterRole === role ? ROLE_COLORS[role] : theme.background, borderColor: theme.border }]}
              onPress={() => setFilterRole(filterRole === role ? null : role)}
            >
              <Text style={[s.roleChipText, { color: filterRole === role ? '#fff' : theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                {ROLE_LABELS[role]}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {isLoading ? (
        <View style={s.center}><ActivityIndicator size="large" color={theme.primary} /></View>
      ) : (
        <FlatList
          data={groupedList}
          keyExtractor={(item) => item.type === 'sup-header' ? `sup-${item.supervisor.id}` : item.user.id}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 84 + 16, paddingTop: 12 }}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            (NOTIF_TARGET_OPTIONS[currentUser?.role || '']?.length ?? 0) > 0 ? (
              <View style={[ns.notifCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                {/* Card Header */}
                <TouchableOpacity style={ns.notifCardHeader} onPress={() => setShowNotifCard((v) => !v)} activeOpacity={0.7}>
                  <View style={ns.notifCardTitleRow}>
                    <View style={[ns.notifIconBg, { backgroundColor: '#1A56DB20' }]}>
                      <Feather name="bell" size={18} color="#1A56DB" />
                    </View>
                    <Text style={[ns.notifCardTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>الإشعارات</Text>
                    {myNotifs.length > 0 && (
                      <View style={[ns.notifBadge, { backgroundColor: '#1A56DB' }]}>
                        <Text style={ns.notifBadgeTxt}>{myNotifs.length}</Text>
                      </View>
                    )}
                  </View>
                  <Feather name={showNotifCard ? 'chevron-up' : 'chevron-down'} size={18} color={theme.textSecondary} />
                </TouchableOpacity>

                {showNotifCard && (
                  <>
                    {/* Message Input */}
                    <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
                      <TextInput
                        style={[ns.notifInput, { backgroundColor: theme.background, borderColor: theme.border, color: theme.text, fontFamily: 'Inter_400Regular' }]}
                        placeholder="اكتب رسالة الإشعار..."
                        placeholderTextColor={theme.textTertiary}
                        value={notifMessage}
                        onChangeText={setNotifMessage}
                        multiline
                        numberOfLines={3}
                        textAlign="right"
                        textAlignVertical="top"
                      />
                    </View>

                    {/* Target selector */}
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 10 }}>
                      {(NOTIF_TARGET_OPTIONS[currentUser?.role || ''] || []).map((opt) => (
                        <TouchableOpacity
                          key={String(opt.role)}
                          style={[ns.notifTargetChip, {
                            backgroundColor: notifTarget === opt.role ? '#1A56DB' : theme.background,
                            borderColor: notifTarget === opt.role ? '#1A56DB' : theme.border,
                          }]}
                          onPress={() => setNotifTarget(opt.role)}
                        >
                          <Text style={[ns.notifTargetTxt, { color: notifTarget === opt.role ? '#fff' : theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>

                    {/* Send button */}
                    <TouchableOpacity
                      style={[ns.notifSendBtn, { backgroundColor: '#1A56DB', opacity: notifSending ? 0.7 : 1, marginHorizontal: 16, marginBottom: 12 }]}
                      onPress={handleSendNotification}
                      disabled={notifSending}
                      activeOpacity={0.8}
                    >
                      {notifSending
                        ? <ActivityIndicator color="#fff" size="small" />
                        : <>
                            <Feather name="send" size={16} color="#fff" />
                            <Text style={[ns.notifSendTxt, { fontFamily: 'Inter_600SemiBold' }]}>إرسال الإشعار</Text>
                          </>
                      }
                    </TouchableOpacity>

                    {/* Sent history */}
                    {myNotifs.length > 0 && (
                      <View style={[ns.notifHistDivider, { borderTopColor: theme.border }]}>
                        <Text style={[ns.notifHistLabel, { color: theme.textSecondary, fontFamily: 'Inter_600SemiBold' }]}>الإشعارات المُرسلة</Text>
                        {myNotifs.map((n) => (
                          <TouchableOpacity
                            key={n.id}
                            style={[ns.notifHistItem, { backgroundColor: theme.background, borderColor: theme.border }]}
                            onPress={() => setNotifDetail(n)}
                            activeOpacity={0.75}
                          >
                            <View style={{ flex: 1 }}>
                              <Text style={[ns.notifHistMsg, { color: theme.text, fontFamily: 'Inter_500Medium' }]} numberOfLines={2}>
                                {n.message}
                              </Text>
                              <View style={ns.notifHistMeta}>
                                <View style={[ns.notifChipSmall, { backgroundColor: '#1A56DB18' }]}>
                                  <Text style={[ns.notifChipSmallTxt, { color: '#1A56DB', fontFamily: 'Inter_500Medium' }]}>{n.targetLabel}</Text>
                                </View>
                                <Text style={[ns.notifHistTime, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>{formatRelTime(n.createdAt)}</Text>
                              </View>
                            </View>
                            <View style={ns.notifReadWrap}>
                              <Feather name="eye" size={13} color="#059669" />
                              <Text style={[ns.notifReadTxt, { color: '#059669', fontFamily: 'Inter_600SemiBold' }]}>
                                {n.readBy.length}/{n.targetUserIds.length}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        ))}
                      </View>
                    )}
                  </>
                )}
              </View>
            ) : null
          }
          ListEmptyComponent={
            <View style={s.center}>
              <Feather name="users" size={48} color={theme.textTertiary} />
              <Text style={[s.emptyText, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
                لا يوجد مستخدمون
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            if (item.type === 'sup-header') {
              const sup = item.supervisor;
              return (
                <TouchableOpacity
                  style={[s.amCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
                  onPress={() => { setSelectedAMId(sup.id); setSearch(''); setFilterRole(null); }}
                  activeOpacity={0.75}
                >
                  <LinearGradient colors={['#1A56DB', '#3B82F6']} style={s.amCardAvatar}>
                    <Feather name="shield" size={18} color="#fff" />
                  </LinearGradient>
                  {(() => {
                    const amLoc = isSuperAdmin ? (repLocations[sup.id] || null) : null;
                    const amHasLoc = amLoc && amLoc.lat != null && amLoc.lng != null;
                    return (
                      <View style={{ flex: 1 }}>
                        <Text style={[s.amCardName, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
                          {sup.displayName || sup.username}
                        </Text>
                        <Text style={[s.amCardMeta, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
                          مدير منطقة · @{sup.username}
                        </Text>
                        <View style={[s.amCardBadge, { backgroundColor: '#1A56DB12' }]}>
                          <Feather name="users" size={12} color="#1A56DB" />
                          <Text style={[s.amCardBadgeTxt, { color: '#1A56DB', fontFamily: 'Inter_600SemiBold' }]}>
                            {item.subCount} مستخدم
                          </Text>
                        </View>
                        {isSuperAdmin && (
                          amHasLoc ? (
                            <View style={{ marginTop: 5, gap: 3 }}>
                              <View style={s.locRow}>
                                <Feather name="map-pin" size={11} color="#059669" />
                                <Text style={[s.locTxt, { color: '#059669', fontFamily: 'Inter_500Medium' }]}>
                                  {amLoc.lat.toFixed(5)}, {amLoc.lng.toFixed(5)}
                                </Text>
                              </View>
                              <View style={{ flexDirection: 'row', gap: 5 }}>
                                <TouchableOpacity
                                  style={s.locBtn}
                                  onPress={async () => {
                                    await Clipboard.setStringAsync(`${amLoc.lat.toFixed(6)},${amLoc.lng.toFixed(6)}`);
                                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                                  }}
                                  activeOpacity={0.75}
                                >
                                  <Feather name="copy" size={10} color="#059669" />
                                  <Text style={[s.locBtnTxt, { fontFamily: 'Inter_600SemiBold' }]}>نسخ</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={[s.locBtn, { backgroundColor: '#DBEAFE', borderColor: '#93C5FD' }]}
                                  onPress={() => Linking.openURL(`https://www.google.com/maps?q=${amLoc.lat},${amLoc.lng}`)}
                                  activeOpacity={0.75}
                                >
                                  <Feather name="external-link" size={10} color="#1A56DB" />
                                  <Text style={[s.locBtnTxt, { color: '#1A56DB', fontFamily: 'Inter_600SemiBold' }]}>خريطة</Text>
                                </TouchableOpacity>
                              </View>
                              {amLoc.updatedAt && (
                                <Text style={[s.locTime, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                                  آخر تحديث: {formatLastLogin(amLoc.updatedAt)}
                                </Text>
                              )}
                            </View>
                          ) : (
                            <View style={[s.metaRow, { marginTop: 4 }]}>
                              <Feather name="map-pin" size={11} color={theme.textTertiary} />
                              <Text style={[s.metaTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                                لا يوجد موقع بعد
                              </Text>
                            </View>
                          )
                        )}
                      </View>
                    );
                  })()}
                  <View style={s.amCardActions}>
                    <TouchableOpacity
                      style={[s.amCardEditBtn, { backgroundColor: theme.background, borderColor: theme.border }]}
                      onPress={() => openEdit(sup)}
                    >
                      <Feather name="edit-2" size={13} color={theme.textSecondary} />
                    </TouchableOpacity>
                    <Feather name="chevron-left" size={20} color={theme.textTertiary} />
                  </View>
                </TouchableOpacity>
              );
            }
            const u = item.user;
            return (
              <UserCard
                user={u} theme={theme}
                supervisorsList={supervisorsList}
                repLocations={repLocations}
                canViewMap={canViewMap}
                isSuperAdmin={isSuperAdmin}
                onEdit={() => openEdit(u)}
                onDelete={() => handleDelete(u)}
                onToggleActive={() => handleToggleActive(u)}
              />
            );
          }}
        />
      )}

      {/* ── Notification Detail Modal ── */}
      <Modal visible={!!notifDetail} transparent animationType="slide" onRequestClose={() => setNotifDetail(null)}>
        <View style={ns.detailOverlay}>
          <View style={[ns.detailCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={[ns.detailHeader, { borderBottomColor: theme.border }]}>
              <Text style={[ns.detailTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>تفاصيل الإشعار</Text>
              <TouchableOpacity onPress={() => setNotifDetail(null)}>
                <Feather name="x" size={22} color={theme.textSecondary} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} showsVerticalScrollIndicator={false}>
              {/* Message */}
              <View style={[ns.detailSection, { backgroundColor: theme.background, borderColor: theme.border }]}>
                <Text style={[ns.detailSectionLabel, { color: theme.textSecondary, fontFamily: 'Inter_600SemiBold' }]}>الرسالة</Text>
                <Text style={[ns.detailMsg, { color: theme.text, fontFamily: 'Inter_400Regular' }]}>{notifDetail?.message}</Text>
              </View>
              {/* Meta */}
              <View style={ns.detailMetaRow}>
                <View style={[ns.detailMetaBox, { backgroundColor: '#1A56DB12', borderColor: '#1A56DB30' }]}>
                  <Feather name="users" size={13} color="#1A56DB" />
                  <Text style={[ns.detailMetaTxt, { color: '#1A56DB', fontFamily: 'Inter_500Medium' }]}>
                    {notifDetail?.targetLabel}
                  </Text>
                </View>
                <View style={[ns.detailMetaBox, { backgroundColor: theme.background, borderColor: theme.border }]}>
                  <Feather name="clock" size={13} color={theme.textSecondary} />
                  <Text style={[ns.detailMetaTxt, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                    {notifDetail ? formatRelTime(notifDetail.createdAt) : ''}
                  </Text>
                </View>
              </View>
              {/* Read stats */}
              <View style={ns.detailReadStats}>
                <View style={[ns.detailStatBox, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
                  <Text style={[ns.detailStatNum, { color: '#059669', fontFamily: 'Inter_700Bold' }]}>{notifDetail?.readBy.length ?? 0}</Text>
                  <Text style={[ns.detailStatLabel, { color: '#059669', fontFamily: 'Inter_500Medium' }]}>قرأ الإشعار</Text>
                </View>
                <View style={[ns.detailStatBox, { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' }]}>
                  <Text style={[ns.detailStatNum, { color: '#D97706', fontFamily: 'Inter_700Bold' }]}>
                    {(notifDetail?.targetUserIds.length ?? 0) - (notifDetail?.readBy.length ?? 0)}
                  </Text>
                  <Text style={[ns.detailStatLabel, { color: '#D97706', fontFamily: 'Inter_500Medium' }]}>لم يقرأ</Text>
                </View>
              </View>
              {/* Read list */}
              {(notifDetail?.readBy.length ?? 0) > 0 && (
                <View>
                  <Text style={[ns.detailListLabel, { color: '#059669', fontFamily: 'Inter_600SemiBold' }]}>
                    <Feather name="check-circle" size={13} color="#059669" /> قرأ الإشعار ({notifDetail?.readBy.length})
                  </Text>
                  {notifDetail?.readBy.map((uid) => {
                    const u = users.find((x) => x.id === uid);
                    return (
                      <View key={uid} style={[ns.detailUserRow, { backgroundColor: '#ECFDF520', borderColor: '#A7F3D050' }]}>
                        <Feather name="check" size={14} color="#059669" />
                        <Text style={[ns.detailUserName, { color: theme.text, fontFamily: 'Inter_400Regular' }]}>
                          {u ? (u.displayName || u.username) : uid}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}
              {/* Unread list */}
              {notifDetail && notifDetail.targetUserIds.filter((id) => !notifDetail.readBy.includes(id)).length > 0 && (
                <View>
                  <Text style={[ns.detailListLabel, { color: '#D97706', fontFamily: 'Inter_600SemiBold' }]}>
                    <Feather name="clock" size={13} color="#D97706" /> لم يقرأ بعد ({notifDetail.targetUserIds.filter((id) => !notifDetail.readBy.includes(id)).length})
                  </Text>
                  {notifDetail.targetUserIds.filter((id) => !notifDetail.readBy.includes(id)).map((uid) => {
                    const u = users.find((x) => x.id === uid);
                    return (
                      <View key={uid} style={[ns.detailUserRow, { backgroundColor: '#FEF3C720', borderColor: '#FDE68A50' }]}>
                        <Feather name="clock" size={14} color="#D97706" />
                        <Text style={[ns.detailUserName, { color: theme.text, fontFamily: 'Inter_400Regular' }]}>
                          {u ? (u.displayName || u.username) : uid}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ── Add/Edit Modal ── */}
      <Modal visible={showAddModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowAddModal(false)}>
        <View style={[s.modal, { backgroundColor: theme.background }]}>
          <View style={[s.modalHeader, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.modalTitle, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
                {editUser ? 'تعديل المستخدم' : 'إضافة مستخدم جديد'}
              </Text>
              {form.role === 'areaManager' && !editUser && (
                <Text style={[s.modalSub, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
                  مدير المنطقة يرى جميع مناديبه من الملف المرفوع تلقائياً
                </Text>
              )}
            </View>
            <TouchableOpacity onPress={() => setShowAddModal(false)}>
              <Feather name="x" size={24} color={theme.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">

            {/* ── Role selector ── */}
            <View>
              <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>الدور الوظيفي</Text>
              <View style={s.rolesRow}>
                {allowedRolesForCreator.map((role) => (
                  <TouchableOpacity
                    key={role}
                    style={[s.roleOption, {
                      backgroundColor: form.role === role ? ROLE_COLORS[role] : theme.surface,
                      borderColor: ROLE_COLORS[role] + '60',
                    }]}
                    onPress={() => setForm({ ...form, role, allowedReps: [] })}
                  >
                    <Feather
                      name={role === 'superAdmin' ? 'shield' : role === 'regionalManager' ? 'map' : role === 'areaManager' ? 'briefcase' : role === 'supervisor' ? 'eye' : role === 'teamLeader' ? 'users' : 'user'}
                      size={14}
                      color={form.role === role ? '#fff' : ROLE_COLORS[role]}
                    />
                    <Text style={[s.roleOptionText, { color: form.role === role ? '#fff' : theme.textSecondary, fontFamily: 'Inter_600SemiBold' }]}>
                      {ROLE_LABELS[role]}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* ── Role info banner ── */}
            <RoleBanner role={form.role} theme={theme} />

            {/* ── allowedAreaManagers multi-select (superAdmin creating regionalManager) ── */}
            {isSuperAdmin && form.role === 'regionalManager' && (
              <View>
                <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                  مدراء المناطق التابعون <Text style={{ color: '#DC2626' }}>*</Text>
                </Text>
                {supervisorsList.length === 0 ? (
                  <View style={[s.noRepsBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    <Feather name="alert-circle" size={16} color={theme.textTertiary} />
                    <Text style={[s.noRepsTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>لا يوجد مدراء منطقة — أضف مدير منطقة أولاً</Text>
                  </View>
                ) : (
                  <View style={[s.repsBox, { borderColor: form.selectedAllowedAMs.length > 0 ? theme.primary : theme.border }]}>
                    <ScrollView nestedScrollEnabled style={{ maxHeight: 200 }}>
                      {supervisorsList.map((am) => {
                        const sel = form.selectedAllowedAMs.includes(am.id);
                        return (
                          <TouchableOpacity
                            key={am.id}
                            style={[s.repRow, { borderBottomColor: theme.border, backgroundColor: sel ? theme.primaryLight : 'transparent' }]}
                            onPress={() => setForm({ ...form, selectedAllowedAMs: sel ? form.selectedAllowedAMs.filter((id) => id !== am.id) : [...form.selectedAllowedAMs, am.id] })}
                          >
                            <Feather name={sel ? 'check-square' : 'square'} size={18} color={sel ? theme.primary : theme.textTertiary} />
                            <Text style={[s.repRowText, { color: theme.text, fontFamily: sel ? 'Inter_600SemiBold' : 'Inter_400Regular' }]}>{am.displayName || am.username}</Text>
                            <Text style={[{ color: theme.textTertiary, fontSize: 11, fontFamily: 'Inter_400Regular' }]}>@{am.username}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                )}
              </View>
            )}

            {/* ── Area manager selector (regionalManager creating sub-roles) ── */}
            {isRegionalManager && (form.role === 'supervisor' || form.role === 'teamLeader' || form.role === 'representative') && (
              <View>
                <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                  مدير المنطقة المسؤول <Text style={{ color: '#DC2626' }}>*</Text>
                </Text>
                {supervisorsList.length === 0 ? (
                  <View style={[s.noRepsBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    <Feather name="alert-circle" size={16} color={theme.textTertiary} />
                    <Text style={[s.noRepsTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>لا يوجد مدراء منطقة مرتبطون بك</Text>
                  </View>
                ) : (
                  <View style={[s.repsBox, { borderColor: form.selectedAMForRM ? theme.primary : theme.border }]}>
                    {supervisorsList.map((am) => {
                      const sel = form.selectedAMForRM === am.id;
                      return (
                        <TouchableOpacity
                          key={am.id}
                          style={[s.repRow, { borderBottomColor: theme.border, backgroundColor: sel ? theme.primaryLight : 'transparent' }]}
                          onPress={() => setForm({ ...form, selectedAMForRM: am.id, allowedReps: [] })}
                        >
                          <Feather name={sel ? 'check-circle' : 'circle'} size={18} color={sel ? theme.primary : theme.textTertiary} />
                          <Text style={[s.repRowText, { color: theme.text, fontFamily: sel ? 'Inter_600SemiBold' : 'Inter_400Regular' }]}>{am.displayName || am.username}</Text>
                          <Text style={[{ color: theme.textTertiary, fontSize: 11, fontFamily: 'Inter_400Regular' }]}>@{am.username}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>
            )}

            {/* ── Area manager selector (superAdmin only, for supervisor/teamLeader/rep) ── */}
            {isSuperAdmin && (form.role === 'supervisor' || form.role === 'teamLeader' || form.role === 'representative') && (
              <View>
                <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                  مدير المنطقة المسؤول <Text style={{ color: '#DC2626' }}>*</Text>
                </Text>
                {supervisorsList.length === 0 ? (
                  <View style={[s.noRepsBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    <Feather name="alert-circle" size={16} color={theme.textTertiary} />
                    <Text style={[s.noRepsTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                      لا يوجد مدراء منطقة — أضف مدير منطقة أولاً
                    </Text>
                  </View>
                ) : (
                  <View style={[s.repsBox, { borderColor: form.selectedSupervisorId ? theme.primary : theme.border }]}>
                    {supervisorsList.map((sup) => {
                      const selected = form.selectedSupervisorId === sup.id;
                      return (
                        <TouchableOpacity
                          key={sup.id}
                          style={[s.repRow, { borderBottomColor: theme.border, backgroundColor: selected ? theme.primaryLight : 'transparent' }]}
                          onPress={() => setForm({ ...form, selectedSupervisorId: sup.id, allowedReps: [] })}
                        >
                          <Feather name={selected ? 'check-circle' : 'circle'} size={18} color={selected ? theme.primary : theme.textTertiary} />
                          <Text style={[s.repRowText, { color: theme.text, fontFamily: selected ? 'Inter_600SemiBold' : 'Inter_400Regular' }]}>
                            {sup.displayName || sup.username}
                          </Text>
                          <Text style={[{ color: theme.textTertiary, fontSize: 11, fontFamily: 'Inter_400Regular' }]}>@{sup.username}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>
            )}

            {/* ── Basic fields ── */}
            <FormField label="اسم المستخدم (للدخول)" value={form.username} onChangeText={(v) => setForm({ ...form, username: v })} theme={theme} editable={!editUser} />
            <FormField label="كلمة المرور" value={form.password} onChangeText={(v) => setForm({ ...form, password: v })} theme={theme} secureTextEntry />
            <FormField label="الاسم الظاهر (اختياري)" value={form.displayName} onChangeText={(v) => setForm({ ...form, displayName: v })} theme={theme} />

            {/* ── Rep selection: for teamLeader / representative / new supervisor ── */}
            {(form.role === 'teamLeader' || form.role === 'representative' || form.role === 'supervisor') && (
              <View>
                <View style={s.repLabelRow}>
                  <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium', marginBottom: 0 }]}>
                    {form.role === 'representative' ? 'حدد اسم المندوب في الملف' : 'المناديب المسموح لهم بالمشاهدة'}
                  </Text>
                  {form.allowedReps.length > 0 && (
                    <View style={[s.selBadge, { backgroundColor: theme.primaryLight }]}>
                      <Text style={[s.selBadgeTxt, { color: theme.primary, fontFamily: 'Inter_600SemiBold' }]}>
                        {form.allowedReps.length} محدد
                      </Text>
                    </View>
                  )}
                </View>

                {modalReps.length > 0 ? (
                  <View style={[s.repsBox, { borderColor: theme.border }]}>
                    <ScrollView nestedScrollEnabled style={{ maxHeight: 220 }}>
                      {modalReps.map((rep) => {
                        const selected = form.allowedReps.includes(rep);
                        return (
                          <TouchableOpacity
                            key={rep}
                            style={[s.repRow, { borderBottomColor: theme.border, backgroundColor: selected ? theme.primaryLight : 'transparent' }]}
                            onPress={() => {
                              if (form.role === 'representative') {
                                // Rep can only map to ONE rep name
                                setForm({ ...form, allowedReps: selected ? [] : [rep] });
                              } else {
                                const curr = form.allowedReps;
                                setForm({ ...form, allowedReps: selected ? curr.filter((r) => r !== rep) : [...curr, rep] });
                              }
                            }}
                          >
                            <Feather
                              name={selected ? 'check-square' : 'square'}
                              size={18}
                              color={selected ? theme.primary : theme.textTertiary}
                            />
                            <Text style={[s.repRowText, { color: theme.text, fontFamily: selected ? 'Inter_600SemiBold' : 'Inter_400Regular' }]}>
                              {rep}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>

                    {/* Select all (for teamLeader and new supervisor) */}
                    {(form.role === 'teamLeader' || form.role === 'supervisor') && (
                      <TouchableOpacity
                        style={[s.selectAllBtn, { borderTopColor: theme.border }]}
                        onPress={() => setForm({ ...form, allowedReps: form.allowedReps.length === modalReps.length ? [] : [...modalReps] })}
                      >
                        <Feather
                          name={form.allowedReps.length === modalReps.length ? 'check-square' : 'square'}
                          size={16}
                          color={theme.primary}
                        />
                        <Text style={[s.selectAllTxt, { color: theme.primary, fontFamily: 'Inter_600SemiBold' }]}>
                          تحديد الكل
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : (
                  <View style={[s.noRepsBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    <Feather name="alert-circle" size={16} color={theme.textTertiary} />
                    <Text style={[s.noRepsTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                      {currentUser?.role === 'areaManager'
                        ? 'لا يوجد مناديب — ارفع ملف البيانات أولاً من تاب "رفع ملفات"'
                        : isRegionalManager && !form.selectedAMForRM
                          ? 'اختر مدير المنطقة أولاً لعرض مناديبه'
                          : isSuperAdmin && !form.selectedSupervisorId
                            ? 'اختر مدير المنطقة أولاً لعرض مناديبه'
                            : 'مدير المنطقة المختار لم يرفع ملف بيانات بعد'}
                    </Text>
                  </View>
                )}
              </View>
            )}

            {/* ── Area manager note (no rep selection needed) ── */}
            {form.role === 'areaManager' && (
              <View style={[s.supNoteBox, { backgroundColor: theme.primaryLight, borderColor: theme.primary + '30' }]}>
                <Feather name="info" size={14} color={theme.primary} />
                <Text style={[s.supNoteTxt, { color: theme.primary, fontFamily: 'Inter_400Regular' }]}>
                  مدير المنطقة يرى تلقائياً جميع مناديبه من الملف الذي يرفعه — لا حاجة لتحديد مناديب يدوياً
                </Text>
              </View>
            )}

            {/* ── Active toggle ── */}
            <View style={s.activeRow}>
              <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium', marginBottom: 0 }]}>
                الحساب نشط
              </Text>
              <TouchableOpacity
                style={[s.toggleSwitch, { backgroundColor: form.isActive ? theme.secondary : theme.border }]}
                onPress={() => setForm({ ...form, isActive: !form.isActive })}
              >
                <View style={[s.toggleThumb, { left: form.isActive ? 22 : 2 }]} />
              </TouchableOpacity>
            </View>

            {/* ── Save ── */}
            <TouchableOpacity
              style={[s.saveBtn, { backgroundColor: theme.primary, opacity: isSaving ? 0.7 : 1 }]}
              onPress={handleSave}
              disabled={isSaving}
            >
              {isSaving ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <>
                  <Feather name="save" size={18} color="#fff" />
                  <Text style={[s.saveBtnText, { fontFamily: 'Inter_700Bold' }]}>حفظ</Text>
                </>
              )}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

// ─────────────────────────────────────────
//  Role info banner
// ─────────────────────────────────────────
function RoleBanner({ role, theme }: { role: UserRole; theme: any }) {
  const info: Record<string, { icon: string; text: string; color: string }> = {
    regionalManager: { icon: 'map', color: '#9333EA', text: 'مدير إقليمي — يرى بيانات جميع مدراء المناطق المحددين له — يُنشئ حسابات مدراء المناطق والمشرفين والمناديب — لا يرفع ملفات' },
    areaManager: { icon: 'briefcase', color: '#1A56DB', text: 'يرفع الملف ويرى جميع تقارير مناديبه — يُنشئ حسابات المشرف والتيم ليدر والمناديب' },
    supervisor: { icon: 'eye', color: '#0891B2', text: 'يرى المناديب المحددين له — يُنشئ حسابات التيم ليدر والمناديب — يعدّل التارجيت — لا يرفع ملفات ولا يرى الخرائط' },
    teamLeader: { icon: 'users', color: '#059669', text: 'يرى تقارير المناديب المحددين له فقط' },
    representative: { icon: 'user', color: '#D97706', text: 'يرى تقريره الخاص فقط — حدد اسمه كما يظهر في ملف البيانات' },
  };
  const item = info[role];
  if (!item) return null;
  return (
    <View style={[s.banner, { backgroundColor: item.color + '12', borderColor: item.color + '30' }]}>
      <Feather name={item.icon as any} size={14} color={item.color} />
      <Text style={[s.bannerTxt, { color: item.color, fontFamily: 'Inter_400Regular' }]}>{item.text}</Text>
    </View>
  );
}

// ─────────────────────────────────────────
//  User card
// ─────────────────────────────────────────
function formatLastLogin(ts?: number): string {
  if (!ts) return '';
  const now = Date.now();
  const diff = now - ts;
  const mins = Math.floor(diff / 60000);
  const hrs = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return 'منذ لحظات';
  if (mins < 60) return `منذ ${mins} دقيقة`;
  if (hrs < 24) return `منذ ${hrs} ساعة`;
  if (days < 7) return `منذ ${days} يوم`;
  return new Date(ts).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short', year: 'numeric' });
}

function UserCard({ user, theme, supervisorsList, repLocations, canViewMap, isSuperAdmin, onEdit, onDelete, onToggleActive }: any) {
  const roleColor = ROLE_COLORS[user.role as UserRole] || '#6B7280';
  const supervisorName = (user.role === 'supervisor' || user.role === 'teamLeader' || user.role === 'representative') && user.supervisorId
    ? (() => {
        const sup = (supervisorsList || []).find((s: AppUser) => s.id === user.supervisorId);
        return sup ? (sup.displayName || sup.username) : null;
      })()
    : null;
  const loc = (repLocations || {})[user.id] || null;
  const hasLocation = loc && loc.lat != null && loc.lng != null;
  const isHighRole = user.role === 'supervisor' || user.role === 'areaManager' || user.role === 'regionalManager';
  const canSeeLocation = hasLocation && (isHighRole ? isSuperAdmin : canViewMap);

  const copyLocation = async () => {
    if (!hasLocation) return;
    const text = `${loc.lat.toFixed(6)},${loc.lng.toFixed(6)}`;
    await Clipboard.setStringAsync(text);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const openInMaps = () => {
    if (!hasLocation) return;
    const url = `https://www.google.com/maps?q=${loc.lat},${loc.lng}`;
    Linking.openURL(url);
  };

  return (
    <View style={[s.userCard, { backgroundColor: theme.surface }]}>
      <View style={s.userCardLeft}>
        <LinearGradient colors={[roleColor, roleColor + 'AA']} style={s.userAvatar}>
          <Text style={[s.userAvatarText, { fontFamily: 'Inter_700Bold' }]}>
            {(user.displayName || user.username).charAt(0).toUpperCase()}
          </Text>
        </LinearGradient>
        <View style={{ flex: 1 }}>
          <View style={s.userNameRow}>
            <Text style={[s.userName, { color: theme.text, fontFamily: 'Inter_600SemiBold' }]}>
              {user.displayName || user.username}
            </Text>
            {!user.isActive && (
              <View style={[s.inactiveBadge, { backgroundColor: theme.dangerLight }]}>
                <Text style={[s.inactiveTxt, { color: theme.danger, fontFamily: 'Inter_500Medium' }]}>موقوف</Text>
              </View>
            )}
          </View>
          <Text style={[s.userUsername, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>@{user.username}</Text>
          <View style={[s.roleBadge, { backgroundColor: roleColor + '18' }]}>
            <Text style={[s.roleLabel, { color: roleColor, fontFamily: 'Inter_600SemiBold' }]}>
              {ROLE_LABELS[user.role as UserRole]}
            </Text>
          </View>
          {user.allowedReps && user.allowedReps.length > 0 && user.allowedReps[0] !== '*' && (
            <Text style={[s.repCount, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
              {user.allowedReps.length} {user.allowedReps.length === 1 ? 'مندوب' : 'مناديب'}
            </Text>
          )}
          {supervisorName && (
            <View style={s.metaRow}>
              <Feather name="briefcase" size={11} color={theme.textTertiary} />
              <Text style={[s.metaTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                {supervisorName}
              </Text>
            </View>
          )}
          {user.lastLogin ? (
            <View style={s.metaRow}>
              <Feather name="clock" size={11} color={theme.textTertiary} />
              <Text style={[s.metaTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                {formatLastLogin(user.lastLogin)}
              </Text>
            </View>
          ) : (
            <View style={s.metaRow}>
              <Feather name="clock" size={11} color={theme.textTertiary} />
              <Text style={[s.metaTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                لم يسجل دخولاً بعد
              </Text>
            </View>
          )}
          {/* ── Location row ── */}
          {canSeeLocation ? (
            <View style={{ marginTop: 5 }}>
              <View style={s.locRow}>
                <Feather name="map-pin" size={11} color="#059669" />
                <Text style={[s.locTxt, { color: '#059669', fontFamily: 'Inter_500Medium' }]}>
                  {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 5, marginTop: 3 }}>
                <TouchableOpacity style={s.locBtn} onPress={copyLocation} activeOpacity={0.75}>
                  <Feather name="copy" size={10} color="#059669" />
                  <Text style={[s.locBtnTxt, { fontFamily: 'Inter_600SemiBold' }]}>نسخ</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.locBtn, { backgroundColor: '#DBEAFE', borderColor: '#93C5FD' }]} onPress={openInMaps} activeOpacity={0.75}>
                  <Feather name="external-link" size={10} color="#1A56DB" />
                  <Text style={[s.locBtnTxt, { color: '#1A56DB', fontFamily: 'Inter_600SemiBold' }]}>خريطة</Text>
                </TouchableOpacity>
              </View>
              {loc.updatedAt && (
                <Text style={[s.locTime, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                  آخر تحديث: {formatLastLogin(loc.updatedAt)}
                </Text>
              )}
            </View>
          ) : (canViewMap && (user.role === 'representative' || user.role === 'teamLeader')) || (isSuperAdmin && isHighRole) ? (
            <View style={s.metaRow}>
              <Feather name="map-pin" size={11} color={theme.textTertiary} />
              <Text style={[s.metaTxt, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
                لا يوجد موقع بعد
              </Text>
            </View>
          ) : null}
        </View>
      </View>
      <View style={s.userActions}>
        <TouchableOpacity style={[s.actionBtn, { backgroundColor: theme.background }]} onPress={onEdit}>
          <Feather name="edit-2" size={15} color={theme.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          style={[s.actionBtn, { backgroundColor: user.isActive ? theme.warningLight : theme.secondaryLight }]}
          onPress={onToggleActive}
        >
          <Feather name={user.isActive ? 'user-x' : 'user-check'} size={15} color={user.isActive ? theme.warning : theme.secondary} />
        </TouchableOpacity>
        <TouchableOpacity style={[s.actionBtn, { backgroundColor: theme.dangerLight }]} onPress={onDelete}>
          <Feather name="trash-2" size={15} color={theme.danger} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ─────────────────────────────────────────
//  Form field
// ─────────────────────────────────────────
function FormField({ label, value, onChangeText, theme, secureTextEntry, editable = true }: {
  label: string; value: string; onChangeText: (v: string) => void;
  theme: any; secureTextEntry?: boolean; editable?: boolean;
}) {
  return (
    <View>
      <Text style={[s.fieldLabel, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>{label}</Text>
      <TextInput
        style={[s.fieldInput, {
          backgroundColor: theme.surface, borderColor: theme.border,
          color: theme.text, fontFamily: 'Inter_400Regular',
          opacity: editable ? 1 : 0.55,
        }]}
        value={value}
        onChangeText={onChangeText}
        secureTextEntry={secureTextEntry}
        textAlign="right"
        editable={editable}
        autoCapitalize="none"
      />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  denied: { fontSize: 16, marginTop: 16 },
  hdr: { paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, gap: 12 },
  hdrRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  hdrTitle: { fontSize: 22 },
  backBtn: { width: 38, height: 38, borderRadius: 12, borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 },
  addBtnText: { color: '#fff', fontSize: 14 },
  searchWrap: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 44 },
  searchInput: { flex: 1, fontSize: 14 },
  roleChip: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 7 },
  roleChipText: { fontSize: 13 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 60, gap: 12 },
  emptyText: { fontSize: 16 },
  // AM card (drill-down)
  amCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderWidth: 1, borderRadius: 16, marginBottom: 10,
    paddingHorizontal: 14, paddingVertical: 14,
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  amCardAvatar: { width: 48, height: 48, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  amCardName: { fontSize: 15, lineHeight: 20, marginBottom: 2 },
  amCardMeta: { fontSize: 12, marginBottom: 6 },
  amCardBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  amCardBadgeTxt: { fontSize: 12 },
  amCardActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  amCardEditBtn: { width: 32, height: 32, borderRadius: 9, borderWidth: 1, justifyContent: 'center', alignItems: 'center' },
  // User card
  userCard: {
    flexDirection: 'row', alignItems: 'center', borderRadius: 16, marginBottom: 10, padding: 14,
    shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  userCardLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  userAvatar: { width: 46, height: 46, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  userAvatarText: { color: '#fff', fontSize: 18 },
  userNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  userName: { fontSize: 15 },
  inactiveBadge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  inactiveTxt: { fontSize: 11 },
  userUsername: { fontSize: 12, marginBottom: 4 },
  roleBadge: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  roleLabel: { fontSize: 11 },
  repCount: { fontSize: 11, marginTop: 2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 },
  metaTxt: { fontSize: 11 },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 3, paddingHorizontal: 7, backgroundColor: '#ECFDF5', borderRadius: 8, alignSelf: 'flex-start', borderWidth: 1, borderColor: '#A7F3D0' },
  locTxt: { fontSize: 11 },
  locBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingVertical: 3, paddingHorizontal: 8, backgroundColor: '#D1FAE5', borderRadius: 7, borderWidth: 1, borderColor: '#6EE7B7' },
  locBtnTxt: { fontSize: 10, color: '#059669' },
  locTime: { fontSize: 10, marginTop: 2 },
  userActions: { flexDirection: 'column', gap: 6 },
  actionBtn: { width: 32, height: 32, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  // Modal
  modal: { flex: 1 },
  modalHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', padding: 20, borderBottomWidth: 1, gap: 12 },
  modalTitle: { fontSize: 20, marginBottom: 2 },
  modalSub: { fontSize: 13 },
  // Form
  fieldLabel: { fontSize: 14, marginBottom: 8 },
  fieldInput: { borderWidth: 1.5, borderRadius: 12, padding: 12, fontSize: 15 },
  rolesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  roleOption: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9 },
  roleOptionText: { fontSize: 14 },
  // Banner
  banner: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderWidth: 1, borderRadius: 12, padding: 12 },
  bannerTxt: { flex: 1, fontSize: 13, lineHeight: 19 },
  // Reps box
  repLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  selBadge: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 3 },
  selBadgeTxt: { fontSize: 12 },
  repsBox: { borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  repRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderBottomWidth: 0.5 },
  repRowText: { fontSize: 14, flex: 1, textAlign: 'right' },
  selectAllBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderTopWidth: 1 },
  selectAllTxt: { fontSize: 14 },
  noRepsBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, padding: 14 },
  noRepsTxt: { flex: 1, fontSize: 13, lineHeight: 18 },
  // Supervisor note
  supNoteBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, borderWidth: 1, borderRadius: 12, padding: 14 },
  supNoteTxt: { flex: 1, fontSize: 13, lineHeight: 19 },
  // Active toggle
  activeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  toggleSwitch: { width: 48, height: 28, borderRadius: 14, justifyContent: 'center' },
  toggleThumb: { position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: '#fff' },
  // Save
  saveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 14, height: 52, marginTop: 8 },
  saveBtnText: { color: '#fff', fontSize: 17 },
});

const ns = StyleSheet.create({
  // Notifications card
  notifCard: { borderRadius: 16, borderWidth: 1, marginBottom: 16, overflow: 'hidden' },
  notifCardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 14 },
  notifCardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  notifIconBg: { width: 36, height: 36, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  notifCardTitle: { fontSize: 16 },
  notifBadge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, minWidth: 22, alignItems: 'center' },
  notifBadgeTxt: { color: '#fff', fontSize: 11, fontFamily: 'Inter_700Bold' },
  notifInput: { borderWidth: 1.5, borderRadius: 12, padding: 12, fontSize: 14, minHeight: 80, textAlignVertical: 'top' },
  notifTargetChip: { borderWidth: 1.5, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 7 },
  notifTargetTxt: { fontSize: 13 },
  notifSendBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 46, borderRadius: 12 },
  notifSendTxt: { color: '#fff', fontSize: 15 },
  notifHistDivider: { borderTopWidth: 1, marginTop: 4, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16, gap: 10 },
  notifHistLabel: { fontSize: 13, marginBottom: 4 },
  notifHistItem: { borderWidth: 1, borderRadius: 12, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  notifHistMsg: { fontSize: 14, marginBottom: 6 },
  notifHistMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  notifChipSmall: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  notifChipSmallTxt: { fontSize: 11 },
  notifHistTime: { fontSize: 11 },
  notifReadWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  notifReadTxt: { fontSize: 13 },
  // Detail modal
  detailOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  detailCard: { borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, maxHeight: '85%' },
  detailHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20, borderBottomWidth: 1 },
  detailTitle: { fontSize: 18 },
  detailSection: { borderWidth: 1, borderRadius: 12, padding: 14 },
  detailSectionLabel: { fontSize: 12, marginBottom: 6 },
  detailMsg: { fontSize: 15, lineHeight: 24 },
  detailMetaRow: { flexDirection: 'row', gap: 10 },
  detailMetaBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  detailMetaTxt: { fontSize: 13 },
  detailReadStats: { flexDirection: 'row', gap: 12 },
  detailStatBox: { flex: 1, borderWidth: 1, borderRadius: 12, padding: 14, alignItems: 'center' },
  detailStatNum: { fontSize: 28, marginBottom: 2 },
  detailStatLabel: { fontSize: 13 },
  detailListLabel: { fontSize: 14, marginBottom: 8 },
  detailUserRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 6 },
  detailUserName: { fontSize: 14, flex: 1 },
});
