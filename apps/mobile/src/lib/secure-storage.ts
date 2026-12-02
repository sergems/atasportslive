import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';

const KEYS = {
  access: 'ata_access_token',
  refresh: 'ata_refresh_token',
  biometrics: 'ata_biometric_enabled',
} as const;

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
}

/** True when this device can protect secrets behind biometrics + device PIN. */
export async function canUseBiometrics(): Promise<boolean> {
  try {
    const [hasHardware, enrolled] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
    ]);
    return hasHardware && enrolled;
  } catch {
    return false;
  }
}

/** Plain (unprotected) flag — safe to read on app start before any prompt. */
export async function isBiometricEnabled(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(KEYS.biometrics)) === 'true';
  } catch {
    return false;
  }
}

/**
 * Save tokens in device secure storage (Keychain/Keystore).
 * Biometric gating is handled at the app layer via LocalAuthentication,
 * not via SecureStore requireAuthentication, to avoid double prompts and
 * Android requireAuthentication quirks.
 */
export async function saveTokens(tokens: StoredTokens, protectWithBiometrics: boolean): Promise<void> {
  await SecureStore.setItemAsync(KEYS.access, tokens.accessToken);
  await SecureStore.setItemAsync(KEYS.refresh, tokens.refreshToken);
  await SecureStore.setItemAsync(KEYS.biometrics, protectWithBiometrics ? 'true' : 'false');
}

/**
 * Reads tokens. If legacy tokens were stored with requireAuthentication,
 * attempt a legacy read and migrate them to normal secure storage.
 */
export async function readTokens(): Promise<StoredTokens | null> {
  try {
    const accessToken = await SecureStore.getItemAsync(KEYS.access);
    const refreshToken = await SecureStore.getItemAsync(KEYS.refresh);
    if (accessToken && refreshToken) return { accessToken, refreshToken };
  } catch {
    // fall through to legacy migration
  }

  // Legacy migration: older builds saved tokens with requireAuthentication.
  try {
    const protect = await isBiometricEnabled();
    if (!protect) return null;
    const legacyOpts = { requireAuthentication: true as const, authenticationPrompt: 'Unlock ATA Sports Live' };
    const accessToken = await SecureStore.getItemAsync(KEYS.access, legacyOpts);
    const refreshToken = await SecureStore.getItemAsync(KEYS.refresh, legacyOpts);
    if (!accessToken || !refreshToken) return null;
    // Migrate to normal storage so future reads don't trigger OS auth prompt.
    await SecureStore.setItemAsync(KEYS.access, accessToken);
    await SecureStore.setItemAsync(KEYS.refresh, refreshToken);
    return { accessToken, refreshToken };
  } catch {
    return null;
  }
}

export async function clearTokens(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(KEYS.access),
    SecureStore.deleteItemAsync(KEYS.refresh),
    SecureStore.deleteItemAsync(KEYS.biometrics),
  ]);
}

/**
 * Reads the stored access token without a biometric prompt. Used only so the
 * lock screen's "Use email instead" can revoke the session on the server; it
 * is never exposed to screens while the app is locked.
 */
export async function readAccessTokenRaw(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(KEYS.access);
  } catch {
    return null;
  }
}

/** Explicit biometric gate used by the lock screen before reading tokens. */
export async function promptBiometrics(): Promise<boolean> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock ATA Sports Live',
      fallbackLabel: 'Use device passcode',
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    return result.success;
  } catch {
    return false;
  }
}
