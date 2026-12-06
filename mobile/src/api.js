import * as SecureStore from 'expo-secure-store';

// Change to your machine's LAN IP when running on a real device
// iOS Simulator: localhost works. Android emulator: use 10.0.2.2
export const API_BASE = 'http://192.168.1.134:3001';
export const WS_URL = 'ws://192.168.1.134:3001';

// Must match STUNTCOCK_API_TOKEN in the backend .env. Entered in Settings.
const TOKEN_KEY = 'stuntcock_api_token';
let apiToken = null;

export async function getApiToken() {
  if (apiToken === null) apiToken = (await SecureStore.getItemAsync(TOKEN_KEY)) || '';
  return apiToken;
}

export async function setApiToken(token) {
  apiToken = token.trim();
  if (apiToken) await SecureStore.setItemAsync(TOKEN_KEY, apiToken);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export async function getWsUrl() {
  const token = await getApiToken();
  return token ? `${WS_URL}/?token=${encodeURIComponent(token)}` : WS_URL;
}

async function req(path, opts = {}) {
  const token = await getApiToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-StuntCock-Token': token } : {}), ...opts.headers },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

export const api = {
  // Settings
  getSettings: () => req('/api/settings'),
  setSetting: (key, value) => req('/api/settings', { method: 'POST', body: { key, value } }),
  bulkSettings: (kv) => req('/api/settings/bulk', { method: 'POST', body: kv }),

  // Rules
  getRules: () => req('/api/rules'),
  createRule: (data) => req('/api/rules', { method: 'POST', body: data }),
  updateRule: (id, data) => req(`/api/rules/${id}`, { method: 'PUT', body: data }),
  deleteRule: (id) => req(`/api/rules/${id}`, { method: 'DELETE' }),
  reorderRules: (ids) => req('/api/rules/reorder', { method: 'POST', body: { ids } }),

  // Messages
  getMessages: (limit = 50) => req(`/api/messages?limit=${limit}`),

  // Analytics
  getAnalytics: (days = 7) => req(`/api/analytics?days=${days}`),

  // Contacts
  getContacts: () => req('/api/contacts'),
  setContactName: (sender, name) =>
    req(`/api/contacts/${encodeURIComponent(sender)}/name`, { method: 'PUT', body: { name } }),

  // Signal
  getSignalStatus: () => req('/api/signal/status'),
  enableSignal: () => req('/api/signal/enable', { method: 'POST' }),
  disableSignal: () => req('/api/signal/disable', { method: 'POST' }),

  // WhatsApp
  getWhatsappStatus: () => req('/api/whatsapp/status'),
  enableWhatsapp: () => req('/api/whatsapp/enable', { method: 'POST' }),
  disableWhatsapp: () => req('/api/whatsapp/disable', { method: 'POST' }),

  // Personas
  getPersonas: () => req('/api/personas'),
  getPersonaGroups: () => req('/api/personas/groups'),
  createPersona: (data) => req('/api/personas', { method: 'POST', body: data }),
  updatePersona: (id, data) => req(`/api/personas/${id}`, { method: 'PUT', body: data }),
  deletePersona: (id) => req(`/api/personas/${id}`, { method: 'DELETE' }),
  generatePersonaPrompt: (name, description) =>
    req('/api/personas/generate', { method: 'POST', body: { name, description } }),

  // Health
  health: () => req('/api/health'),
};
