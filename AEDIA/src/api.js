const API_URL = (process.env.EXPO_PUBLIC_API_URL || "").replace(/\/$/, "");
async function request(path, { token, method = "GET", body } = {}) {
  if(!/^https?:\/\//.test(API_URL)) throw new Error("Endereço da API não configurado.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  let response, data;
  try { response = await fetch(`${API_URL}${path}`, {
    signal: controller.signal,
    method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }); data = await response.json().catch(error=>{if(error?.name === "AbortError")throw error;return {};}); } catch (error) { throw new Error(error?.name === "AbortError" ? "O servidor demorou para responder. Tente novamente." : "Não foi possível conectar ao servidor."); } finally { clearTimeout(timeout); }

  if (!response.ok) {
    const error = new Error(data.message || `Erro na comunicação com o servidor (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export const api = {
  verify: (email,password,code)=>request("/api/auth/verify",{method:"POST",body:{email,password,code}}),
  logout: token=>request("/api/auth/logout",{token,method:"POST"}),
  exportData: (token,password)=>request("/api/privacy/export",{token,method:"POST",body:{password}}),
  deleteAccount: (token,password)=>request("/api/privacy/delete",{token,method:"POST",body:{password,confirm:true}}),
  getVerification: token=>request("/api/professional/verification",{token}),
  submitVerification: (token,body)=>request("/api/professional/verification",{token,method:"PATCH",body}),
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
  getProgress: async (token, patientId, cursor=null) => {
    const progress=[];let stats=null,lastCursor=cursor;
    do {const result=await request(`/api/progress/${encodeURIComponent(patientId)}${cursor?`?cursor=${encodeURIComponent(cursor)}`:''}`,{token});progress.push(...result.progress);stats=result.stats;lastCursor=result.progress.at(-1)?.id||lastCursor;cursor=result.nextCursor;}while(cursor);
    return {progress,stats,lastCursor};
  },
  getNotifications: (token) => request("/api/notifications", { token }),
  registerPushToken: (token, expoPushToken) => request("/api/push-token", { token, method: "POST", body: { expoPushToken } }),
  unregisterPushToken: (token, expoPushToken) => request("/api/push-token", { token, method: "DELETE", body: { expoPushToken } }),
  markNotificationRead: (token, id) => request(`/api/notifications/${id}/read`, { token, method: "PATCH" }),
};
