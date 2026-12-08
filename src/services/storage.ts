import * as SecureStore from 'expo-secure-store';

const KEY_NAME = 'livingpage_gemini_api_key';

export async function loadApiKey(): Promise<string> {
  const envKey = process.env.EXPO_PUBLIC_GEMINI_API_KEY;
  if (envKey && envKey.trim()) {
    return envKey.trim();
  }
  try {
    return (await SecureStore.getItemAsync(KEY_NAME)) || '';
  } catch {
    return '';
  }
}

export async function saveApiKey(key: string): Promise<void> {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      await SecureStore.setItemAsync(KEY_NAME, trimmed);
    } else {
      await SecureStore.deleteItemAsync(KEY_NAME);
    }
  } catch {
    // ignore storage errors on unsupported environments
  }
}
