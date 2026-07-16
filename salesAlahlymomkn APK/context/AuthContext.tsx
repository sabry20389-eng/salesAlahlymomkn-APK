import React, { createContext, useContext, useState, useEffect } from 'react';
import {
  collection, getDocs, doc, setDoc, query, where,
} from 'firebase/firestore';
import { db } from '@/constants/firebase';
import { AppUser, UserRole } from '@/types';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface AuthContextType {
  currentUser: AppUser | null;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  updateCurrentUser: (updated: AppUser) => Promise<void>;
  isSuperAdmin: boolean;
  isRegionalManager: boolean;
  isAreaManager: boolean;
  isSupervisor: boolean;
  isTeamLeader: boolean;
  isRepresentative: boolean;
  canUploadData: boolean;
  canManageUsers: boolean;
  canViewSettings: boolean;
  canViewMap: boolean;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    AsyncStorage.getItem('currentUser').then((saved) => {
      if (saved) {
        try {
          const user = JSON.parse(saved) as AppUser;
          setCurrentUser(user);
        } catch {}
      }
      setIsLoading(false);
    });
  }, []);

  const login = async (
    username: string,
    password: string,
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      const q = query(collection(db, 'users'), where('username', '==', username.trim()));
      const snap = await getDocs(q);

      if (snap.empty) {
        return { success: false, error: 'اسم المستخدم أو كلمة المرور غير صحيحة' };
      }

      const found = snap.docs.map((d) => d.data() as AppUser).find(
        (u) => u.password === password,
      );

      if (!found) {
        return { success: false, error: 'اسم المستخدم أو كلمة المرور غير صحيحة' };
      }

      if (found.isActive === false) {
        return { success: false, error: 'هذا الحساب موقوف. تواصل مع المشرف' };
      }

      const updated: AppUser = { ...found, lastLogin: Date.now() };
      await setDoc(doc(db, 'users', found.id), updated);
      setCurrentUser(updated);
      await AsyncStorage.setItem('currentUser', JSON.stringify(updated));
      return { success: true };
    } catch (err: any) {
      return { success: false, error: 'حدث خطأ في الاتصال بالخادم' };
    }
  };

  const logout = async () => {
    setCurrentUser(null);
    await AsyncStorage.removeItem('currentUser');
  };

  const updateCurrentUser = async (updated: AppUser) => {
    setCurrentUser(updated);
    await AsyncStorage.setItem('currentUser', JSON.stringify(updated));
  };

  const role = currentUser?.role;

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        isLoading,
        login,
        logout,
        updateCurrentUser,
        isSuperAdmin: role === 'superAdmin',
        isRegionalManager: role === 'regionalManager',
        isAreaManager: role === 'areaManager',
        isSupervisor: role === 'supervisor',
        isTeamLeader: role === 'teamLeader',
        isRepresentative: role === 'representative',
        canUploadData: role === 'superAdmin' || role === 'areaManager',
        canManageUsers: role === 'superAdmin' || role === 'regionalManager' || role === 'areaManager' || role === 'supervisor',
        canViewSettings: role === 'superAdmin',
        canViewMap: role === 'superAdmin' || role === 'regionalManager' || role === 'areaManager',
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
};
