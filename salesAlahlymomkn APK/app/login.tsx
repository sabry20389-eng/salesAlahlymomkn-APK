import React, { useState, useRef, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator,
  Animated, Alert,
} from 'react-native';
import { Ionicons, Feather } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';

const SAVED_CREDS_KEY = '@saved_creds';

export default function LoginScreen() {
  const { theme, isDark } = useTheme();
  const { login } = useAuth();
  const insets = useSafeAreaInsets();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const shakeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    AsyncStorage.getItem(SAVED_CREDS_KEY).then((json) => {
      if (json) {
        try {
          const { u, p } = JSON.parse(json);
          setUsername(u || '');
          setPassword(p || '');
          setRememberMe(true);
        } catch {}
      }
    });
  }, []);

  const shake = () => {
    Animated.sequence([
      Animated.timing(shakeAnim, { toValue: 10, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -10, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 10, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 60, useNativeDriver: true }),
    ]).start();
  };

  const handleLogin = async () => {
    if (!username.trim() || !password.trim()) {
      setError('يرجى إدخال اسم المستخدم وكلمة المرور');
      shake();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    setIsLoading(true);
    setError('');
    const result = await login(username.trim(), password.trim());
    setIsLoading(false);
    if (result.success) {
      if (rememberMe) {
        await AsyncStorage.setItem(SAVED_CREDS_KEY, JSON.stringify({ u: username.trim(), p: password.trim() }));
      } else {
        await AsyncStorage.removeItem(SAVED_CREDS_KEY);
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace('/(tabs)');
    } else {
      setError(result.error || 'فشل تسجيل الدخول');
      shake();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };

  return (
    <View style={[s.root, { backgroundColor: theme.background }]}>
      <LinearGradient
        colors={isDark ? ['#0F1117', '#1A56DB22'] : ['#EBF0FF', '#FFFFFF']}
        style={StyleSheet.absoluteFill}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={[s.scroll, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={s.logoArea}>
            <LinearGradient
              colors={['#1A56DB', '#3B82F6']}
              style={s.logoCircle}
            >
              <Ionicons name="bar-chart" size={40} color="#fff" />
            </LinearGradient>
            <Text style={[s.appName, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
              تقارير المبيعات
            </Text>
            <Text style={[s.subtitle, { color: theme.textSecondary, fontFamily: 'Inter_400Regular' }]}>
              نظام إدارة تقارير المبيعات
            </Text>
          </View>

          <Animated.View style={[s.card, { backgroundColor: theme.surface, transform: [{ translateX: shakeAnim }] }]}>
            <Text style={[s.title, { color: theme.text, fontFamily: 'Inter_700Bold' }]}>
              تسجيل الدخول
            </Text>

            {error ? (
              <View style={[s.errorBox, { backgroundColor: theme.dangerLight }]}>
                <Feather name="alert-circle" size={16} color={theme.danger} />
                <Text style={[s.errorText, { color: theme.danger, fontFamily: 'Inter_500Medium' }]}>
                  {error}
                </Text>
              </View>
            ) : null}

            <View style={s.fieldGroup}>
              <Text style={[s.label, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                اسم المستخدم
              </Text>
              <View style={[s.inputWrap, { borderColor: theme.border, backgroundColor: theme.background }]}>
                <Feather name="user" size={18} color={theme.textTertiary} style={s.inputIcon} />
                <TextInput
                  style={[s.input, { color: theme.text, fontFamily: 'Inter_400Regular' }]}
                  value={username}
                  onChangeText={setUsername}
                  placeholder="ادخل اسم المستخدم"
                  placeholderTextColor={theme.textTertiary}
                  autoCapitalize="none"
                  textAlign="right"
                  returnKeyType="next"
                />
              </View>
            </View>

            <View style={s.fieldGroup}>
              <Text style={[s.label, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                كلمة المرور
              </Text>
              <View style={[s.inputWrap, { borderColor: theme.border, backgroundColor: theme.background }]}>
                <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={s.inputIcon}>
                  <Feather name={showPassword ? 'eye-off' : 'eye'} size={18} color={theme.textTertiary} />
                </TouchableOpacity>
                <TextInput
                  style={[s.input, { color: theme.text, fontFamily: 'Inter_400Regular' }]}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="ادخل كلمة المرور"
                  placeholderTextColor={theme.textTertiary}
                  secureTextEntry={!showPassword}
                  textAlign="right"
                  returnKeyType="done"
                  onSubmitEditing={handleLogin}
                />
              </View>
            </View>

            {/* Remember me */}
            <TouchableOpacity
              style={s.rememberRow}
              onPress={() => setRememberMe(!rememberMe)}
              activeOpacity={0.7}
            >
              <View style={[s.checkbox, { borderColor: rememberMe ? '#1A56DB' : theme.border, backgroundColor: rememberMe ? '#1A56DB' : 'transparent' }]}>
                {rememberMe && <Feather name="check" size={12} color="#fff" />}
              </View>
              <Text style={[s.rememberTxt, { color: theme.textSecondary, fontFamily: 'Inter_500Medium' }]}>
                تذكر كلمة المرور
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[s.loginBtn, isLoading && s.loginBtnDisabled]}
              onPress={handleLogin}
              disabled={isLoading}
              activeOpacity={0.85}
            >
              <LinearGradient
                colors={['#1A56DB', '#3B82F6']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={s.loginBtnGrad}
              >
                {isLoading ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <>
                    <Feather name="log-in" size={18} color="#fff" />
                    <Text style={[s.loginBtnText, { fontFamily: 'Inter_700Bold' }]}>دخول</Text>
                  </>
                )}
              </LinearGradient>
            </TouchableOpacity>
          </Animated.View>

          <Text style={[s.footer, { color: theme.textTertiary, fontFamily: 'Inter_400Regular' }]}>
            نظام إدارة تقارير مبيعات الشركة
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 20, alignItems: 'center' },
  logoArea: { alignItems: 'center', marginBottom: 32 },
  logoCircle: {
    width: 88, height: 88, borderRadius: 28,
    justifyContent: 'center', alignItems: 'center',
    marginBottom: 16,
    shadowColor: '#1A56DB', shadowOpacity: 0.4, shadowRadius: 20, shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  appName: { fontSize: 26, marginBottom: 6 },
  subtitle: { fontSize: 14 },
  card: {
    width: '100%', maxWidth: 420,
    borderRadius: 24, padding: 28,
    shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 24, shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  title: { fontSize: 22, textAlign: 'center', marginBottom: 24 },
  errorBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    borderRadius: 12, padding: 12, marginBottom: 16,
  },
  errorText: { fontSize: 14, flex: 1, textAlign: 'right' },
  fieldGroup: { marginBottom: 16 },
  label: { fontSize: 14, marginBottom: 6, textAlign: 'right' },
  inputWrap: {
    flexDirection: 'row', alignItems: 'center',
    borderWidth: 1.5, borderRadius: 14, paddingHorizontal: 14, height: 52,
  },
  inputIcon: { marginLeft: 8 },
  input: { flex: 1, fontSize: 16, textAlign: 'right' },
  rememberRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16, justifyContent: 'flex-end' },
  checkbox: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, justifyContent: 'center', alignItems: 'center' },
  rememberTxt: { fontSize: 14 },
  loginBtn: { marginTop: 4, borderRadius: 14, overflow: 'hidden' },
  loginBtnDisabled: { opacity: 0.7 },
  loginBtnGrad: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 10, height: 54,
  },
  loginBtnText: { color: '#fff', fontSize: 17 },
  footer: { marginTop: 32, fontSize: 12, textAlign: 'center' },
});
