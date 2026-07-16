import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, setDoc } from 'firebase/firestore';
import { db } from '@/constants/firebase';
import { useAuth } from '@/context/AuthContext';

const LOCATION_TASK = 'bg-location-task';
const INTERVAL_MS = 5 * 60 * 1000;

// ─── Background Task ─────────────────────────────────────────────────────────
TaskManager.defineTask(LOCATION_TASK, async ({ data, error }: any) => {
  if (error) {
    console.warn('[LocationTask] error:', error.message);
    return;
  }
  if (!data) return;

  const locations: Location.LocationObject[] = data.locations ?? [];
  const loc = locations[0];
  if (!loc) return;

  try {
    const saved = await AsyncStorage.getItem('currentUser');
    if (!saved) return;
    const user = JSON.parse(saved);
    if (!user?.id) return;

    await setDoc(doc(db, 'repLocations', user.id), {
      lat: loc.coords.latitude,
      lng: loc.coords.longitude,
      updatedAt: Date.now(),
      displayName: user.displayName || user.username || '',
      username: user.username || '',
    });
  } catch (err) {
    console.warn('[LocationTask] firestore error:', err);
  }
});

// ─── Helper: stop tracking safely ─────────────────────────────────────────────
async function stopTracking() {
  try {
    const isRunning = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false);
    if (isRunning) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
  } catch (_) {}
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function LocationTracker() {
  const { currentUser } = useAuth();

  // ── وقف التتبع عند تسجيل الخروج ──────────────────────────────────────────
  useEffect(() => {
    if (currentUser === null) {
      stopTracking();
    }
  }, [currentUser]);

  // ── بدء / تحديث التتبع عند تسجيل الدخول ─────────────────────────────────
  useEffect(() => {
    if (!currentUser?.id || Platform.OS === 'web') return;
    if (
      currentUser.role !== 'representative' &&
      currentUser.role !== 'teamLeader' &&
      currentUser.role !== 'supervisor' &&
      currentUser.role !== 'areaManager' &&
      currentUser.role !== 'regionalManager'
    ) return;

    let stopped = false;

    const start = async () => {
      const { status: fgStatus } = await Location.requestForegroundPermissionsAsync();
      if (fgStatus !== 'granted') return;

      try {
        const loc = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (!stopped) {
          await setDoc(doc(db, 'repLocations', currentUser.id), {
            lat: loc.coords.latitude,
            lng: loc.coords.longitude,
            updatedAt: Date.now(),
            displayName: currentUser.displayName || currentUser.username || '',
            username: currentUser.username || '',
          });
        }
      } catch (_) {}

      await Location.requestBackgroundPermissionsAsync();
      if (stopped) return;

      await stopTracking();
      if (stopped) return;

      await Location.startLocationUpdatesAsync(LOCATION_TASK, {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: INTERVAL_MS,
        distanceInterval: 0,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: 'تقارير الاهلى ممكن',
          notificationBody: 'يتم تحديث البيانات دائما',
          notificationColor: '#1A56DB',
          killServiceOnDestroy: false,
        },
      });
    };

    start().catch((err) => console.warn('[LocationTracker] start error:', err));

    return () => {
      stopped = true;
    };
  }, [currentUser?.id]);

  return null;
}
