const KEY = 'fipephp.session.v1';
let memory = null;

export function validSession(value) {
  return value && typeof value.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value.token)
    && typeof value.expires_at === 'string' && Number.isFinite(Date.parse(value.expires_at))
    && Date.parse(value.expires_at) > Date.now();
}

export function saveSession(value) {
  if (!validSession(value)) throw new Error('INVALID_SESSION');
  memory = {token: value.token, expires_at: value.expires_at};
  try { sessionStorage.setItem(KEY, JSON.stringify(memory)); } catch { /* Sesión solo en memoria. */ }
  return memory;
}

export function clearSession() {
  memory = null;
  try { sessionStorage.removeItem(KEY); } catch { /* El navegador puede bloquear storage. */ }
}

export function loadSession() {
  let value = memory;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw !== null) value = JSON.parse(raw);
  } catch { /* JSON corrupto o storage inaccesible: usar memoria si existe. */ }
  if (!validSession(value)) { clearSession(); return null; }
  memory = {token: value.token, expires_at: value.expires_at};
  return memory;
}
