import { enrollDevice, forgetDevice, unlockDevice, removeLegacySecrets } from '@/src/utils/deviceUnlock';
import { currentUser, revokeSession, onExpiry } from '@/src/services/api';
import React, {
  createContext,
  useContext,
  useMemo,
  useState,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { api } from '@/src/services/api';
import {
  enablePushNotifications,
  detachBrowserPush,
  registerServiceWorker,
  type PushEnableResult,
} from '@/src/services/push';
import { cleanOldSession, clearPending } from '@/src/lib/vaultSession';
import { storage } from '@/src/utils/storage';

type AuthCtx = {
  userEmail: string | null;
  isAuthenticated: boolean;
  isReady: boolean;
  isBiometricEnabled: boolean;
  login: (email: string, password: string) => Promise<void>;
  setup: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  bootstrap: () => Promise<{ setupDone: boolean }>;
  enableNotifications: () => Promise<PushEnableResult>;
  enableBiometric: () => Promise<void>;
  disableBiometric: () => Promise<void>;
  authenticateWithBiometric: () => Promise<void>;
};

const Ctx = createContext<AuthCtx | null>(null);
const EMAIL_KEY = 'mm_email';
const BIO_FLAG = 'mm_biometric_enabled_v2';

const EXIT_MARK = 'mm_exit_pending';
async function finishExit() {
  await revokeSession();
  await AsyncStorage.removeItem(EXIT_MARK);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [userEmail, setUserEmail] = useState<string | null>(null);
  // The opt-in native biometric flow uses the OS keychain. Browsers only get an HttpOnly cookie.
  const nativeSecret = useRef<string | null>(null);
  useEffect(() => {
    onExpiry(() => {
      nativeSecret.current = null;
      clearPending();
      setUserEmail(null);
      setIsAuthenticated(false);
    });
    if (Platform.OS !== 'web' || typeof window === 'undefined') return () => onExpiry(undefined);
    const retry = () => {
      void AsyncStorage.getItem(EXIT_MARK).then(flag => { if (flag) return finishExit(); }).catch(() => undefined);
    };
    window.addEventListener('online', retry);
    return () => { window.removeEventListener('online', retry); onExpiry(undefined); };
  }, []);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isBiometricEnabled, setIsBiometricEnabled] = useState(false);
  const biometricAuthInFlight = useRef<Promise<void> | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await AsyncStorage.multiRemove([EMAIL_KEY, 'mm_biometric_enabled']);
      await removeLegacySecrets();
      const enabled = (await storage.getItem(BIO_FLAG, 'false')) === 'true';
      if (!cancelled) setIsBiometricEnabled(enabled);

      if (Platform.OS === 'web') {
        cleanOldSession();
        setIsBiometricEnabled(false);
        await AsyncStorage.multiRemove(['sec_master_password', 'sec_user_email', BIO_FLAG]);
        registerServiceWorker().catch(() => undefined);
        if (await AsyncStorage.getItem(EXIT_MARK)) {
          await finishExit();
        }
        const email = await currentUser();
        if (email && !cancelled) {
          setUserEmail(email);
          setIsAuthenticated(true);
        }
      }
      if (!cancelled) setIsReady(true);
    })().catch(() => {
      if (!cancelled) setIsReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const enableNotifications = useCallback(async (): Promise<PushEnableResult> => {
    if (Platform.OS !== 'web') {
      return {
        ok: false,
        reason: 'unsupported',
        message: 'Le notifiche push sono disponibili nella versione web / PWA.',
      };
    }
    if (!userEmail || !isAuthenticated) {
      return {
        ok: false,
        reason: 'no-auth',
        message: 'Effettua il login prima di attivare le notifiche.',
      };
    }
    return enablePushNotifications(userEmail);
  }, [userEmail, isAuthenticated]);

  const bootstrap = useCallback(async () => {
    const check = await api.checkSetup();
    setIsReady(true);
    return { setupDone: check.setup_done };
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      if (Platform.OS === 'web' && await AsyncStorage.getItem(EXIT_MARK)) await finishExit();
      const e = email.trim().toLowerCase();
      await api.login(e, password);
      setUserEmail(e);
      nativeSecret.current = Platform.OS === 'web' ? null : password;
      setIsAuthenticated(true);
    },
    [],
  );

  const setup = useCallback(
    async (email: string, password: string) => {
      if (Platform.OS === 'web' && await AsyncStorage.getItem(EXIT_MARK)) await finishExit();
      const e = email.trim().toLowerCase();
      await api.setup(e, password);
      setUserEmail(e);
      nativeSecret.current = Platform.OS === 'web' ? null : password;
      setIsAuthenticated(true);
    },
    [],
  );

  const logout = useCallback(async () => {
    clearPending();
    setUserEmail(null);
    nativeSecret.current = null;
    setIsAuthenticated(false);
    if (Platform.OS === 'web') {
      // Unsubscribe independently of API reachability.
      const detach = detachBrowserPush().catch(() => undefined);
      await AsyncStorage.setItem(EXIT_MARK, '1').catch(() => undefined);
      await finishExit();
      await Promise.race([detach, new Promise(resolve => setTimeout(resolve, 1500))]);
      return;
    }
    await revokeSession();
  }, []);

  const enableBiometric = useCallback(async () => {
    if (!isAuthenticated || !userEmail) {
      throw new Error('Accedi prima di abilitare la biometrica');
    }

    if (Platform.OS === 'web' || !nativeSecret.current) {
      throw new Error('Sul web usa il gestore password del browser. Lo sblocco biometrico è disponibile nell’app nativa.');
    }
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const isEnrolled = await LocalAuthentication.isEnrolledAsync();

    if (hasHardware && isEnrolled) {
      await enrollDevice(nativeSecret.current);
      nativeSecret.current = null;
      await storage.setItem(BIO_FLAG, 'true');
      setIsBiometricEnabled(true);
      return;
    }

    throw new Error('Biometria non disponibile sul dispositivo.');
  }, [isAuthenticated, userEmail]);

  const disableBiometric = useCallback(async () => {
    await forgetDevice(true);
    await storage.setItem(BIO_FLAG, 'false');
    setIsBiometricEnabled(false);
    try {
      const { clearWebPlatformAuth } = await import('@/src/utils/webBiometric');
      clearWebPlatformAuth();
    } catch {
      /* ignore */
    }
  }, []);

  const authenticateWithBiometric = useCallback(async () => {
    if (biometricAuthInFlight.current) {
      return biometricAuthInFlight.current;
    }

    const authPromise = (async () => {
      if (Platform.OS === 'web') throw new Error('Usa il metodo web disponibile.');
      const email = await unlockDevice();
      if (!email) {
        await forgetDevice(false);
        await storage.setItem(BIO_FLAG, 'false');
        setIsBiometricEnabled(false);
        throw new Error('Credenziale salvata scaduta o revocata. Usa la password master.');
      }
      nativeSecret.current = null;
      setUserEmail(email);
      setIsAuthenticated(true);
    })();

    biometricAuthInFlight.current = authPromise;
    try {
      await authPromise;
    } finally {
      if (biometricAuthInFlight.current === authPromise) {
        biometricAuthInFlight.current = null;
      }
    }
  }, []);

  const value = useMemo(
    () => ({
      userEmail,
      isAuthenticated,
      isReady,
      isBiometricEnabled,
      login,
      setup,
      logout,
      bootstrap,
      enableNotifications,
      enableBiometric,
      disableBiometric,
      authenticateWithBiometric,
    }),
    [
      userEmail,
      isAuthenticated,
      isReady,
      isBiometricEnabled,
      login,
      setup,
      logout,
      bootstrap,
      enableNotifications,
      enableBiometric,
      disableBiometric,
      authenticateWithBiometric,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside provider');
  return v;
}
