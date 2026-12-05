const TOKEN_KEY = 'nova_itsm_portal_token';

// Pure per-realm in-memory sandbox session ID (prevents same-origin iframe from polluting parent!)
let ACTIVE_SANDBOX_SESSION = '';

export function initSandboxFromUrl() {
  const params = new URLSearchParams(window.location.search);
  ACTIVE_SANDBOX_SESSION = (params.get('sandboxSession') || '').trim();
  try { sessionStorage.removeItem('nova_itsm_portal_sandbox_session'); } catch {}
  return ACTIVE_SANDBOX_SESSION;
}

export function getSandboxSessionId() {
  return ACTIVE_SANDBOX_SESSION;
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch(path, { method = 'GET', body, formData } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const sbx = ACTIVE_SANDBOX_SESSION;
  if (sbx) headers['X-Sandbox-Session'] = sbx;

  let payload;
  if (formData) payload = formData;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const resp = await fetch(path, { method, headers, body: payload });
  if (resp.status === 410 && sbx) {
    ACTIVE_SANDBOX_SESSION = '';
    return apiFetch(path, { method, body, formData });
  }
  const text = await resp.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!resp.ok) {
    const err = new Error(data?.error || `请求失败 (${resp.status})`);
    err.status = resp.status;
    throw err;
  }
  return data;
}

export function applyThemeTokens(theme) {
  if (!theme) return;
  const root = document.documentElement;
  if (theme.primaryColor) root.style.setProperty('--brand-primary', theme.primaryColor);
  if (theme.primaryHoverColor) root.style.setProperty('--brand-primary-hover', theme.primaryHoverColor);
  if (theme.accentColor) root.style.setProperty('--brand-accent', theme.accentColor);
  if (theme.surfaceBg) root.style.setProperty('--surface-bg', theme.surfaceBg);
  if (theme.cardRadius) root.style.setProperty('--card-radius', theme.cardRadius);
  if (theme.portalTitle) document.title = theme.portalTitle;
}

export async function loadDynamicWidgets(version) {
  const sbx = ACTIVE_SANDBOX_SESSION;
  const qs = new URLSearchParams();
  if (version) qs.set('v', version);
  if (sbx) qs.set('sandboxSession', sbx);
  try {
    const resp = await fetch(`/api/extensions/widgets.js?${qs.toString()}`);
    if (!resp.ok) return {};
    const code = await resp.text();
    const fn = new Function(code);
    fn();
    return window.__ITSM_WIDGETS__ || {};
  } catch {
    return {};
  }
}

export function formatDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
