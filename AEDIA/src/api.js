import { Platform } from "react-native";

const configuredUrl = process.env.EXPO_PUBLIC_API_URL;
const webLocal = Platform.OS === "web" && typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname);
const localApi = !configuredUrl || /^http:\/\/(?:localhost|127\.0\.0\.1|(?:10|192\.168|172\.(?:1[6-9]|2[0-9]|3[01]))\.[\d.]+):3333\/?$/.test(configuredUrl);
export const API_URL = (webLocal && localApi ? "http://localhost:3333" : configuredUrl || "http://localhost:3333").replace(/\/$/, "");

async function request(path, { token, method = "GET", body } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  let response;
  try { response = await fetch(`${API_URL}${path}`, {
    signal: controller.signal,
    method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }); } catch (error) { throw new Error(error?.name === "AbortError" ? "O servidor demorou para responder. Tente novamente." : "Não foi possível conectar ao servidor."); } finally { clearTimeout(timeout); }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || `Erro na comunicação com o servidor (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export const api = {
  url: API_URL,
  platformHint: Platform.OS,
  register: (payload) => request("/api/auth/register", { method: "POST", body: payload }),
  forgot: email => request("/api/auth/forgot",{method:"POST",body:{email}}),
  reset: (email,code,password) => request("/api/auth/reset",{method:"POST",body:{email,code,password}}),
  recommendations: (token,id) => request(`/api/recommendations/${encodeURIComponent(id)}`,{token}),
  recommend: (token,id,domain,level) => request(`/api/recommendations/${encodeURIComponent(id)}`,{token,method:"POST",body:{domain,level}}),
  login: (payload) => request("/api/auth/login", { method: "POST", body: payload }),
  updateProfile: (token, data) => request("/api/profile", {token, method: "PATCH", body: data}),
  me: (token) => request("/api/auth/me", { token }),
  updateSettings: (token, settings) => request("/api/settings", { token, method: "PATCH", body: { settings } }),
  requestLink: (token, patientEmail) => request("/api/links", { token, method: "POST", body: { patientEmail } }),
  getLinks: (token) => request("/api/links", { token }),
  respondLink: (token, linkId, approved) => request(`/api/links/${linkId}`, { token, method: "PATCH", body: { approved } }),
  syncProgress: (token, entries) => request("/api/progress/sync", { token, method: "POST", body: { entries } }),
  getProgress: (token, patientId) => request(`/api/progress/${encodeURIComponent(patientId)}`, { token }),
  getNotifications: (token) => request("/api/notifications", { token }),
  registerPushToken: (token, expoPushToken, platform) => request("/api/push-token", { token, method: "POST", body: { expoPushToken, platform } }),
  unregisterPushToken: (token, expoPushToken) => request("/api/push-token", { token, method: "DELETE", body: { expoPushToken } }),
  markNotificationRead: (token, id) => request(`/api/notifications/${id}/read`, { token, method: "PATCH" }),
};
