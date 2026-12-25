import { Platform } from 'react-native';
import { nativeDeviceRequest } from '@/src/services/api';

const KEY = 'device_grant_v1';
const options = { requireAuthentication: true, authenticationPrompt: 'Conferma lo sblocco',
  keychainService: 'colors_device_grant_v1' };

export async function removeLegacySecrets() {
  if (Platform.OS === 'web') return;
  const store = await import('expo-secure-store');
  for (const key of ['master_password', 'user_email']) await store.deleteItemAsync(key);
}

export async function enrollDevice(master: string) {
  const store = await import('expo-secure-store');
  if (!store.canUseBiometricAuthentication()) throw new Error('Biometria forte non disponibile.');
  const result = await nativeDeviceRequest('enroll', { master_password: master });
  if (!result?.token) throw new Error('Sblocco non disponibile.');
  try {
    await store.setItemAsync(KEY, result.token, {
      ...options, keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  } catch (error) {
    await nativeDeviceRequest('revoke').catch(() => undefined);
    throw error;
  }
}

export async function forgetDevice(revoke: boolean) {
  if (revoke) await nativeDeviceRequest('revoke');
  const store = await import('expo-secure-store');
  await store.deleteItemAsync(KEY, options);
}

export async function unlockDevice(): Promise<string | null> {
  const store = await import('expo-secure-store');
  const token = await store.getItemAsync(KEY, options);
  if (!token) return null;
  const data = await nativeDeviceRequest('unlock', { token });
  return data?.email ?? null;
}
