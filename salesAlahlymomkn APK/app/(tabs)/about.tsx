import React, { useRef, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Linking,
  Image,
  Animated,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useTheme } from "@/context/ThemeContext";
import { BlurView } from "expo-blur";

const LOGO = require("../../assets/images/logo.jpg");
const PHONE = "+201067677607";
const WHATSAPP_NUMBER = "201067677607";

export default function AboutScreen() {
  const { theme, isDark } = useTheme();
  const insets = useSafeAreaInsets();

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.95)).current;
  const heartScale = useRef(new Animated.Value(1)).current;
  const cardAnimations = useRef(
    [...Array(3)].map(() => new Animated.Value(0)),
  ).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: 800, useNativeDriver: true }),
      Animated.spring(scaleAnim, { toValue: 1, tension: 50, friction: 7, useNativeDriver: true }),
    ]).start();

    Animated.stagger(
      150,
      cardAnimations.map((anim) =>
        Animated.spring(anim, { toValue: 1, tension: 40, friction: 6, useNativeDriver: true }),
      ),
    ).start();

    Animated.loop(
      Animated.sequence([
        Animated.timing(heartScale, { toValue: 1.18, duration: 700, useNativeDriver: true }),
        Animated.timing(heartScale, { toValue: 1, duration: 700, useNativeDriver: true }),
      ])
    ).start();
  }, []);

  const openPhone = () => Linking.openURL(`tel:${PHONE}`);
  const openWhatsApp = () => Linking.openURL(`https://wa.me/${WHATSAPP_NUMBER}`);

  const renderAnimatedCard = (index: number, children: React.ReactNode, style?: any) => (
    <Animated.View
      style={[{
        opacity: cardAnimations[index],
        transform: [{
          translateY: cardAnimations[index].interpolate({ inputRange: [0, 1], outputRange: [20, 0] }),
        }],
      }, style]}
    >
      {children}
    </Animated.View>
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: insets.top,
          paddingBottom: insets.bottom + 20,
        }}
      >
        {/* ── Header ── */}
        <LinearGradient
          colors={isDark ? ["#0A1E3C", "#1B3B4F"] : ["#4A6FA5", "#6B8EB2"]}
          start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
          style={styles.headerGradient}
        >
          <View style={styles.headerContent}>
            <Animated.View style={[styles.logoContainer, { opacity: fadeAnim, transform: [{ scale: scaleAnim }] }]}>
              <View style={styles.logoWrapper}>
                <Image source={LOGO} style={styles.logo} resizeMode="cover" />
              </View>
            </Animated.View>

            <Animated.Text style={[styles.appName, {
              opacity: fadeAnim,
              transform: [{ translateY: fadeAnim.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) }],
            }]}>
              تقارير المبيعات
            </Animated.Text>

            <Animated.View style={[styles.badgeContainer, { opacity: fadeAnim, transform: [{ scale: fadeAnim }] }]}>
              <BlurView intensity={20} tint="light" style={styles.badge}>
                <View style={styles.badgeDot} />
                <Text style={styles.badgeText}>الأهلي ممكن</Text>
              </BlurView>
            </Animated.View>
          </View>
        </LinearGradient>

        {/* ── Main Content ── */}
        <View style={styles.content}>

          {/* ── بطاقة المطور + الإهداء (مدمجة) ── */}
          {renderAnimatedCard(
            0,
            <LinearGradient
              colors={isDark ? ['#0A2E24', '#0D3B30'] : ['#ffffff', '#f7f9fc']}
              style={[styles.dedicationCard, { borderColor: isDark ? '#1a4d38' : '#e4e8ef' }]}
            >
              {/* قلب قبل */}
              <Animated.Text style={[styles.heartEmoji, { transform: [{ scale: heartScale }] }]}>❤️</Animated.Text>

              {/* اسم المطور */}
              <View style={styles.devCredit}>
                <Text style={[styles.devCreditLabel, { color: '#00896F' }]}>برمجة وتطوير</Text>
                <Text style={[styles.devCreditName, { color: '#006B5A' }]}>محمد غازي</Text>
              </View>

              {/* قلب بعد */}
              <Animated.Text style={[styles.heartEmoji, { transform: [{ scale: heartScale }] }]}>❤️</Animated.Text>

              {/* الإهداء */}
              <View style={styles.dedicationContent}>
                <Text style={[styles.dedicationLabel, { color: '#006B5A' }]}>إهداء</Text>
                <Text style={[styles.dedicationLine1, { color: '#006B5A' }]}>لشركة الأهلي ممكن</Text>
                <Text style={[styles.dedicationLine2, { color: '#00896F' }]}>من تيم كفر الشيخ</Text>
              </View>
            </LinearGradient>
          )}

          {/* ── تواصل معنا ── */}
          <View style={styles.contactSection}>
            <View style={styles.sectionHeader}>
              <Feather name="message-circle" size={18} color={theme.primary} />
              <Text style={[styles.sectionTitle, { color: theme.text }]}>تواصل معنا</Text>
            </View>

            {renderAnimatedCard(1,
              <TouchableOpacity activeOpacity={0.85} onPress={openPhone}>
                <LinearGradient colors={['#1A56DB', '#2563EB']} style={styles.contactBtn}>
                  <View style={styles.contactIconWrap}>
                    <Feather name="phone" size={20} color="#fff" />
                  </View>
                  <View style={styles.contactBody}>
                    <Text style={styles.contactTitle}>اتصل بنا</Text>
                    <Text style={styles.contactSub}>{PHONE}</Text>
                  </View>
                  <Feather name="arrow-left" size={17} color="rgba(255,255,255,0.65)" />
                </LinearGradient>
              </TouchableOpacity>
            )}

            {renderAnimatedCard(2,
              <TouchableOpacity activeOpacity={0.85} onPress={openWhatsApp}>
                <LinearGradient colors={['#128C7E', '#25D366']} style={styles.contactBtn}>
                  <View style={styles.contactIconWrap}>
                    <Feather name="message-circle" size={20} color="#fff" />
                  </View>
                  <View style={styles.contactBody}>
                    <Text style={styles.contactTitle}>واتساب</Text>
                    <Text style={styles.contactSub}>تواصل معنا مباشرة</Text>
                  </View>
                  <Feather name="arrow-left" size={17} color="rgba(255,255,255,0.65)" />
                </LinearGradient>
              </TouchableOpacity>
            )}
          </View>

          {/* ── Footer ── */}
          <Animated.View style={[styles.footer, { opacity: fadeAnim }]}>
            <Text style={[styles.copyright, { color: theme.textTertiary }]}>
              جميع الحقوق محفوظة © 2026
            </Text>
            <Text style={[styles.footerBrand, { color: theme.textSecondary }]}>
              الأهلي ممكن — كفر الشيخ
            </Text>
          </Animated.View>

        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },

  headerGradient: {
    paddingTop: 40, paddingBottom: 60,
    borderBottomLeftRadius: 32, borderBottomRightRadius: 32,
    shadowColor: "#000", shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1, shadowRadius: 12, elevation: 8,
  },
  headerContent: { alignItems: "center", gap: 16 },
  logoContainer: { alignItems: "center", justifyContent: "center" },
  logoWrapper: {
    width: 100, height: 100, borderRadius: 28,
    backgroundColor: "#FFF", padding: 3,
    shadowColor: "#000", shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2, shadowRadius: 16, elevation: 10,
  },
  logo: { width: "100%", height: "100%", borderRadius: 26 },
  appName: {
    fontSize: 28, fontFamily: "Inter_700Bold", color: "#FFF",
    letterSpacing: 0.5,
  },
  badgeContainer: { marginTop: 4 },
  badge: {
    flexDirection: "row", alignItems: "center", gap: 8,
    paddingHorizontal: 16, paddingVertical: 8, borderRadius: 30,
    overflow: "hidden", backgroundColor: "rgba(255,255,255,0.15)",
  },
  badgeDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#4ADE80" },
  badgeText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: "#FFF" },

  content: { flex: 1, marginTop: -30, paddingHorizontal: 20, gap: 16 },

  // Dedication card
  dedicationCard: {
    borderRadius: 24, padding: 28, alignItems: 'center', gap: 8,
    borderWidth: 1,
    shadowColor: '#006B5A', shadowOpacity: 0.15, shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 }, elevation: 5,
  },
  heartEmoji: { fontSize: 28, marginVertical: 2 },
  devCredit: { alignItems: 'center', gap: 4 },
  devCreditLabel: { fontSize: 13, fontFamily: 'Inter_400Regular', letterSpacing: 0.5, opacity: 0.85 },
  devCreditName: { fontSize: 22, fontFamily: 'Inter_700Bold', letterSpacing: 0.3 },
  dedicationContent: { alignItems: 'center', gap: 6 },
  dedicationLabel: { fontSize: 13, fontFamily: 'Inter_400Regular', letterSpacing: 1, opacity: 0.75 },
  dedicationLine1: { fontSize: 22, fontFamily: 'Inter_700Bold', letterSpacing: 0.4, textAlign: 'center' },
  dedicationLine2: { fontSize: 17, fontFamily: 'Inter_600SemiBold', letterSpacing: 0.3, textAlign: 'center', opacity: 0.9 },

  // Contact section
  contactSection: { gap: 12 },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 },
  sectionTitle: { fontSize: 16, fontFamily: "Inter_600SemiBold" },

  contactBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    borderRadius: 18, paddingHorizontal: 16, paddingVertical: 16,
    shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 }, elevation: 5,
  },
  contactIconWrap: {
    width: 46, height: 46, borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.18)',
    justifyContent: 'center', alignItems: 'center',
  },
  contactBody: { flex: 1, gap: 3 },
  contactTitle: { color: '#fff', fontSize: 16, fontFamily: 'Inter_700Bold' },
  contactSub: { color: 'rgba(255,255,255,0.7)', fontSize: 13, fontFamily: 'Inter_400Regular' },

  // Footer
  footer: { alignItems: "center", gap: 6, marginTop: 8, paddingTop: 16 },
  copyright: { fontSize: 12, fontFamily: "Inter_400Regular" },
  footerBrand: { fontSize: 13, fontFamily: "Inter_500Medium" },
});
