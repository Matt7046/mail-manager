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
  registerServiceWorker,
  type PushEnableResult,
} from '@/src/services/push';
import { cleanOldSession } from '@/src/lib/vaultSession';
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
const BIO_FLAG = 'mm_biometric_enabled';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [userEmail, setUserEmail] = useState<string | null>(null);
  // The opt-in native biometric flow uses the OS keychain. Browsers only get an HttpOnly cookie.
  const nativeSecret = useRef<string | null>(null);
  useEffect(() => {
    onExpiry(() => {
      nativeSecret.current = null;
      setIsAuthenticated(false);
    });
    return () => onExpiry(undefined);
  }, []);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [isBiometricEnabled, setIsBiometricEnabled] = useState(false);
  const biometricAuthInFlight = useRef<Promise<void> | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const enabled = (await storage.getItem(BIO_FLAG, 'false')) === 'true';
      if (!cancelled) setIsBiometricEnabled(enabled);

      if (Platform.OS === 'web') {
        cleanOldSession();
        setIsBiometricEnabled(false);
        await AsyncStorage.multiRemove(['sec_master_password', 'sec_user_email', BIO_FLAG]);
        registerServiceWorker().catch(() => undefined);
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
    const saved =
      (await AsyncStorage.getItem(EMAIL_KEY));
    const check = await api.checkSetup();
    setIsReady(true);
    return { setupDone: check.setup_done, savedEmail: saved || '' } as any;
  }, []);

  const afterAuth = useCallback(async (email: string) => {
    await AsyncStorage.setItem(EMAIL_KEY, email);
    if (Platform.OS === 'web') {
      enablePushNotifications(email).catch(() => undefined);
    }
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const e = email.trim().toLowerCase();
      await api.login(e, password);
      setUserEmail(e);
      nativeSecret.current = Platform.OS === 'web' ? null : password;
      setIsAuthenticated(true);
      await afterAuth(e);
    },
    [afterAuth],
  );

  const setup = useCallback(
    async (email: string, password: string) => {
      const e = email.trim().toLowerCase();
      await api.setup(e, password);
      setUserEmail(e);
      nativeSecret.current = Platform.OS === 'web' ? null : password;
      setIsAuthenticated(true);
      await afterAuth(e);
    },
    [afterAuth],
  );

  const logout = useCallback(async () => {
    await revokeSession();
    nativeSecret.current = null;
    setIsAuthenticated(false);
    // tieni email per prefill login / biometrica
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
      await storage.secureSet('master_password', nativeSecret.current);
      await storage.secureSet('user_email', userEmail);
      await storage.setItem(BIO_FLAG, 'true');
      setIsBiometricEnabled(true);
      return;
    }

    throw new Error('Biometria non disponibile sul dispositivo.');
  }, [isAuthenticated, userEmail]);

  const disableBiometric = useCallback(async () => {
    await storage.secureSet('master_password', '');
    await storage.secureSet('user_email', '');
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
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const isEnrolled = await LocalAuthentication.isEnrolledAsync();

      let verified = false;

      if (hasHardware && isEnrolled) {
        const result = await LocalAuthentication.authenticateAsync({
          promptMessage: 'Sblocca Mail Manager',
          fallbackLabel: 'Usa Password Master',
        });
        verified = result.success;
      } else {
        const { authenticateWebPlatformAuth } = await import('@/src/utils/webBiometric');
        verified = await authenticateWebPlatformAuth();
      }

      if (!verified) {
        throw new Error('Autenticazione biometrica fallita o annullata');
      }

      const savedPassword = await storage.secureGet('master_password', null);
      const savedEmail = await storage.secureGet('user_email', null);
      if (savedPassword && savedEmail) {
        try {
          await login(savedEmail, savedPassword);
        } catch {
          await storage.secureSet('master_password', '');
          await storage.secureSet('user_email', '');
          await storage.setItem(BIO_FLAG, 'false');
          setIsBiometricEnabled(false);
          try {
            const { clearWebPlatformAuth } = await import('@/src/utils/webBiometric');
            clearWebPlatformAuth();
          } catch {
            /* ignore */
          }
          throw new Error(
            'La password è stata cambiata. Accedi con la nuova password master e ri-abilita la biometrica.',
          );
        }
      } else {
        await storage.setItem(BIO_FLAG, 'false');
        setIsBiometricEnabled(false);
        throw new Error('Nessuna credenziale salvata. Accedi con la password master.');
      }
    })();

    biometricAuthInFlight.current = authPromise;
    try {
      await authPromise;
    } finally {
      if (biometricAuthInFlight.current === authPromise) {
        biometricAuthInFlight.current = null;
      }
    }
  }, [login]);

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
