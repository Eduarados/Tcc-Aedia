import AsyncStorage from "@react-native-async-storage/async-storage";

const KEYS = {
  session: "aedia.session.v1",
  progress: "aedia.progress.v1",
  settings: "aedia.settings.v1",
  requests: "aedia.requests.v1",
  notifications: "aedia.notifications.v1",
};

const accountKey = (key, userId) => `${key}:${userId || "anonymous"}`;

async function readJSON(key, fallback) {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (error) {
    console.warn(`Não foi possível ler ${key}:`, error);
    return fallback;
  }
}

async function writeJSON(key, value) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.warn(`Não foi possível salvar ${key}:`, error);
    return false;
  }
}

export const localStore = {
  loadSession: () => readJSON(KEYS.session, null),
  saveSession: (value) => writeJSON(KEYS.session, value),
  clearSession: () => AsyncStorage.removeItem(KEYS.session),
  loadProgress: (userId) => readJSON(accountKey(KEYS.progress, userId), []),
  saveProgress: (value, userId) => writeJSON(accountKey(KEYS.progress, userId), value),
  loadSettings: (userId) => readJSON(accountKey(KEYS.settings, userId), {}),
  saveSettings: (value, userId) => writeJSON(accountKey(KEYS.settings, userId), value),
  loadRequests: () => readJSON(KEYS.requests, []),
  saveRequests: (value) => writeJSON(KEYS.requests, value),
  loadNotifications: () => readJSON(KEYS.notifications, []),
  saveNotifications: (value) => writeJSON(KEYS.notifications, value),
};

export function createId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
