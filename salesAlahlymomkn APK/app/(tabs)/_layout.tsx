import { BlurView } from 'expo-blur';
import { Tabs, router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, View, Modal, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { collection, query, where, onSnapshot, doc, updateDoc, arrayUnion } from 'firebase/firestore';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { db } from '@/constants/firebase';
import LocationTracker from '@/components/LocationTracker';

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

const ROLE_LABELS_NOTIF: Record<string, string> = {
  superAdmin: 'سوبر أدمن',
  regionalManager: 'مدير إقليمي',
  areaManager: 'مدير منطقة',
  supervisor: 'مشرف',
  teamLeader: 'تيم ليدر',
  representative: 'مندوب',
};

export default function TabLayout() {
  const { theme, isDark } = useTheme();
  const { currentUser, isSuperAdmin, isAreaManager, isSupervisor, canManageUsers, canViewSettings } = useAuth();
  const insets = useSafeAreaInsets();
  const isIOS = Platform.OS === 'ios';
  const isWeb = Platform.OS === 'web';
  const isAndroid = Platform.OS === 'android';

  const [currentNotif, setCurrentNotif] = useState<AppNotification | null>(null);
  const [isDismissing, setIsDismissing] = useState(false);

  useEffect(() => {
    if (!currentUser) router.replace('/login');
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser?.id) return;
    const q = query(
      collection(db, 'notifications'),
      where('targetUserIds', 'array-contains', currentUser.id),
    );
    const unsub = onSnapshot(q, (snap) => {
      const notifs = snap.docs.map((d) => ({ id: d.id, ...d.data() } as AppNotification));
      notifs.sort((a, b) => b.createdAt - a.createdAt);
      const unread = notifs.filter((n) => !n.readBy.includes(currentUser.id));
      setCurrentNotif(unread[0] || null);
    });
    return () => unsub();
  }, [currentUser?.id]);

  const handleDismissNotif = async () => {
    if (!currentNotif || !currentUser) return;
    setIsDismissing(true);
    try {
      await updateDoc(doc(db, 'notifications', currentNotif.id), {
        readBy: arrayUnion(currentUser.id),
      });
      setCurrentNotif(null);
    } catch (_) {
    } finally {
      setIsDismissing(false);
    }
  };

  if (!currentUser) return null;

  const canUpload = isAreaManager;
  const canSeeUploadTab = isAreaManager || isSuperAdmin;

  const tabBarHeight = isWeb ? 84 : isAndroid ? 60 + (insets.bottom > 0 ? insets.bottom : 16) : 68;
  const tabBarPaddingBottom = isAndroid ? (insets.bottom > 0 ? insets.bottom : 16) : isIOS ? insets.bottom : 8;

  const senderRoleLabel = ROLE_LABELS_NOTIF[currentNotif?.senderRole || ''] || currentNotif?.senderRole || '';

  return (
    <>
      <LocationTracker />

      {/* ── Notification Modal ── */}
      <Modal
        visible={!!currentNotif}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={handleDismissNotif}
      >
        <View style={ns.overlay}>
          <View style={[ns.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            {/* Icon + Header */}
            <View style={ns.iconWrap}>
              <View style={[ns.iconCircle, { backgroundColor: '#1A56DB' }]}>
                <Feather name="bell" size={28} color="#fff" />
              </View>
            </View>
            <Text style={[ns.title, { color: theme.text }]}>إشعار جديد</Text>

            {/* Sender info */}
            <View style={[ns.senderRow, { backgroundColor: theme.background, borderColor: theme.border }]}>
              <Feather name="user" size={14} color={theme.textSecondary} />
              <Text style={[ns.senderText, { color: theme.textSecondary }]}>
                {currentNotif?.senderName}
                {senderRoleLabel ? ` · ${senderRoleLabel}` : ''}
              </Text>
            </View>

            {/* Message */}
            <Text style={[ns.message, { color: theme.text }]}>{currentNotif?.message}</Text>

            {/* Target label */}
            <Text style={[ns.target, { color: theme.textTertiary }]}>
              موجّه إلى: {currentNotif?.targetLabel}
            </Text>

            {/* Done button */}
            <TouchableOpacity
              style={[ns.doneBtn, { backgroundColor: '#1A56DB' }]}
              onPress={handleDismissNotif}
              disabled={isDismissing}
              activeOpacity={0.8}
            >
              {isDismissing
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={ns.doneBtnText}>تم</Text>
              }
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Tabs
        screenOptions={{
          tabBarActiveTintColor: theme.tabActive,
          tabBarInactiveTintColor: theme.tabInactive,
          headerShown: false,
          tabBarStyle: {
            position: 'absolute',
            backgroundColor: isIOS ? 'transparent' : theme.tabBar,
            borderTopWidth: 1,
            borderTopColor: theme.tabBarBorder,
            elevation: 0,
            height: tabBarHeight,
            paddingBottom: tabBarPaddingBottom,
            flexDirection: 'row-reverse',
          },
          tabBarLabelStyle: {
            fontFamily: 'Inter_500Medium',
            fontSize: 10,
          },
          tabBarBackground: () =>
            isIOS ? (
              <BlurView
                intensity={90}
                tint={isDark ? 'dark' : 'light'}
                style={StyleSheet.absoluteFill}
              />
            ) : isWeb ? (
              <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.tabBar }]} />
            ) : null,
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'الرئيسية',
            tabBarIcon: ({ color, size }) => <Feather name="home" size={size} color={color} />,
          }}
        />
        <Tabs.Screen
          name="report"
          options={{
            title: 'التقارير',
            tabBarIcon: ({ color, size }) => <Feather name="bar-chart-2" size={size} color={color} />,
          }}
        />
        <Tabs.Screen
          name="upload"
          options={{
            title: isSuperAdmin ? 'إدارة البيانات' : 'رفع ملفات',
            tabBarIcon: ({ color, size }) => <Feather name={isSuperAdmin ? 'database' : 'upload-cloud'} size={size} color={color} />,
            href: canSeeUploadTab ? '/(tabs)/upload' : null,
          }}
        />
        <Tabs.Screen
          name="targets"
          options={{
            title: 'تارجيت',
            tabBarIcon: ({ color, size }) => <Feather name="crosshair" size={size} color={color} />,
            href: (canUpload || isSupervisor) ? '/(tabs)/targets' : null,
          }}
        />
        <Tabs.Screen
          name="users"
          options={{
            title: 'المستخدمون',
            tabBarIcon: ({ color, size }) => <Feather name="users" size={size} color={color} />,
            href: canManageUsers ? '/(tabs)/users' : null,
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: 'الإعدادات',
            tabBarIcon: ({ color, size }) => <Feather name="sliders" size={size} color={color} />,
            href: canViewSettings ? '/(tabs)/settings' : null,
          }}
        />
        <Tabs.Screen
          name="about"
          options={{
            title: 'عن التطبيق',
            tabBarIcon: ({ color, size }) => <Feather name="info" size={size} color={color} />,
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: 'حسابي',
            tabBarIcon: ({ color, size }) => <Feather name="user" size={size} color={color} />,
          }}
        />
      </Tabs>
    </>
  );
}

const ns = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 24,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
  },
  iconWrap: { marginBottom: 16 },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    fontSize: 20,
    fontFamily: 'Inter_700Bold',
    marginBottom: 12,
    textAlign: 'center',
  },
  senderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginBottom: 16,
    alignSelf: 'center',
  },
  senderText: { fontSize: 13, fontFamily: 'Inter_500Medium' },
  message: {
    fontSize: 16,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 26,
    marginBottom: 12,
  },
  target: {
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    marginBottom: 24,
  },
  doneBtn: {
    width: '100%',
    height: 52,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  doneBtnText: {
    color: '#fff',
    fontSize: 17,
    fontFamily: 'Inter_700Bold',
  },
});
