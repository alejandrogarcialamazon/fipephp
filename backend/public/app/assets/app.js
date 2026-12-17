import {request, ApiError} from './api.js';
import {clearSession, loadSession, saveSession, validSession} from './session.js';
import {createDashboard} from './dashboard.js';
import {createCatalog} from './catalog.js';
import {createMovements} from './movements.js';

const $ = id => document.getElementById(id);
let current = null;
let revision = 0;
let expiryTimer;
let busy = false;
let dashboardToken = null;
let dashboardDirty = false;
let activeSection = 'dashboard';
let userTimezone = 'UTC';
const titles = {dashboard: 'Resumen', profile: 'Mi cuenta', accounts: 'Cuentas', categories: 'Categorías', movements: 'Movimientos'};
const dashboard = createDashboard({
  getSession: () => current,
  onUnauthorized: () => endLocal('Tu sesión venció o fue cerrada. Ingresá de nuevo.', 'error'),
});
const catalog = createCatalog({
  getSession: () => current,
  onUnauthorized: () => endLocal('Tu sesión venció o fue cerrada. Ingresá de nuevo.', 'error'),
  onChanged: () => { dashboard.clear(); dashboardDirty = true; },
});
const movements = createMovements({
  getSession: () => current,
  onUnauthorized: () => endLocal('Tu sesión venció o fue cerrada. Ingresá de nuevo.', 'error'),
  onChanged: () => { dashboard.clear(); dashboardDirty = true; },
});

function section(name, focus = false) {
  if (!catalog.canLeave() || !movements.canLeave()) return;
  if (['accounts', 'categories'].includes(name)) catalog.open(name);
  if (name === 'movements') movements.open(userTimezone);
  activeSection = name;
  for (const item of ['dashboard', 'profile', 'catalog', 'movements']) $(`${item}-panel`).hidden = item !== (['accounts', 'categories'].includes(name) ? 'catalog' : name);
  for (const item of Object.keys(titles)) {
    if (item === name) $(`nav-${item}`).setAttribute('aria-current', 'page');
    else $(`nav-${item}`).removeAttribute('aria-current');
  }
  document.title = `${titles[name]} · fipephp`;
  if (name === 'dashboard' && dashboardDirty) { dashboardDirty = false; dashboard.refresh(); }
  if (focus) $(name === 'dashboard' ? 'dashboard-title' : name === 'profile' ? 'account-title' : name === 'movements' ? 'movements-title' : 'catalog-title').focus();
}

function notice(id, text = '', tone = 'success') {
  const element = $(id);
  element.textContent = text;
  element.dataset.tone = tone;
  element.hidden = !text;
}
function view(id) {
  for (const name of ['boot', 'auth', 'account']) $(name).hidden = name !== id;
  document.title = id === 'account' ? `${titles[activeSection]} · fipephp` : 'fipephp · Tus finanzas personales';
}
function clearPasswords() {
  for (const input of document.querySelectorAll('input[autocomplete$="password"]')) {
    input.value = '';
    input.type = 'password';
  }
  for (const button of document.querySelectorAll('[data-password]')) {
    button.textContent = 'Mostrar';
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', 'Mostrar contraseña');
  }
}
function errors(mode, fields = {}) {
  for (const input of $(`${mode}-form`).querySelectorAll('input')) {
    const list = fields[input.name];
    const message = Array.isArray(list) ? list.filter(value => typeof value === 'string').join(' ') : '';
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
    $(`${input.id}-error`).textContent = message;
    $(`${input.id}-error`).hidden = !message;
  }
}
function tab(mode, focus = false) {
  if (busy) return;
  clearPasswords();
  notice('auth-message');
  for (const name of ['login', 'register']) {
    $(`${name}-tab`).setAttribute('aria-selected', String(name === mode));
    $(`${name}-tab`).tabIndex = name === mode ? 0 : -1;
    $(`${name}-panel`).hidden = name !== mode;
    errors(name);
  }
  $('auth-title').textContent = mode === 'login' ? 'Qué bueno verte.' : 'Hacé lugar a tus planes.';
  $('auth-description').textContent = mode === 'login' ? 'Ingresá para acceder a tu cuenta.' : 'Creá tu cuenta y empezá a ordenar tus finanzas.';
  if (focus) $(`${mode}-tab`).focus();
}
function setBusy(value, mode) {
  busy = value;
  for (const button of document.querySelectorAll('.tabs button, #auth form button, #logout, #refresh, #retry, #recovery-logout')) button.disabled = value;
  for (const form of document.querySelectorAll('#auth form')) form.setAttribute('aria-busy', String(value));
  $('login-submit').textContent = value && mode === 'login' ? 'Ingresando…' : 'Ingresar';
  $('register-submit').textContent = value && mode === 'register' ? 'Creando cuenta…' : 'Crear mi cuenta';
}
function endLocal(message, tone = 'success') {
  revision++;
  clearTimeout(expiryTimer);
  clearSession();
  current = null;
  dashboard.clear();
  catalog.clear();
  movements.clear();
  userTimezone = 'UTC';
  dashboardDirty = false;
  dashboardToken = null;
  for (const id of ['user-name', 'profile-name', 'profile-email', 'profile-timezone']) $(id).textContent = '';
  clearPasswords();
  // El cambio de vista puede ocurrir mientras hay una petición pendiente.
  setBusy(false);
  tab('login');
  view('auth');
  notice('auth-message', message, tone);
}
function armExpiry() {
  clearTimeout(expiryTimer);
  if (current) expiryTimer = setTimeout(() => {
    endLocal('Tu sesión venció. Ingresá de nuevo para continuar.', 'error');
  }, Math.min(Math.max(0, Date.parse(current.expires_at) - Date.now()), 2147483647));
}
function validateUser(user) {
  if (!user || ['id', 'name', 'email', 'timezone'].some(key => typeof user[key] !== 'string')) {
    throw new ApiError('No pudimos leer los datos de tu cuenta.', {code: 'INVALID_RESPONSE'});
  }
}
function profile(user, focus = false) {
  validateUser(user);
  userTimezone = user.timezone;
  $('user-name').textContent = user.name;
  $('profile-name').textContent = user.name;
  $('profile-email').textContent = user.email;
  $('profile-timezone').textContent = user.timezone;
  notice('account-message');
  view('account');
  armExpiry();
  if (current && dashboardToken !== current.token) {
    dashboardToken = current.token;
    dashboardDirty = false;
    section('dashboard');
    dashboard.start(user.timezone);
  }
  if (focus) $($('dashboard-panel').hidden ? 'account-title' : 'dashboard-title').focus();
}
function errorText(error, mode) {
  if (error.status === 429) {
    const wait = error.retryAfter > 0 ? ` Esperá ${Math.ceil(error.retryAfter / 60)} minuto(s).` : ' Intentá más tarde.';
    return 'Se alcanzó el límite de intentos.' + wait;
  }
  if (mode === 'login' && error.status === 401) return 'El correo o la contraseña no son correctos.';
  if (error.status >= 500) return 'El servicio no está disponible en este momento. Intentá más tarde.';
  if (mode === 'register' && error.status === 0) return 'No pudimos confirmar el registro. Probá ingresar antes de volver a crear la cuenta.';
  return error.message;
}
function validate(mode) {
  const data = Object.fromEntries(new FormData($(`${mode}-form`)));
  data.email = data.email.trim().toLowerCase();
  const fields = {};
  const length = text => Array.from(text).length;
  if (!data.email || data.email.length > 254 || /[^\x21-\x7e]/.test(data.email) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email)) fields.email = ['Escribí un correo electrónico válido.'];
  const minimum = mode === 'register' ? 12 : 1;
  if (length(data.password) < minimum || length(data.password) > 128 || data.password.includes('\0')) fields.password = [`Usá entre ${minimum} y 128 caracteres.`];
  if (mode === 'register') {
    data.name = data.name.trim();
    if (length(data.name) < 1 || length(data.name) > 100 || /[\x00-\x1f\x7f]/.test(data.name)) fields.name = ['Escribí un nombre de entre 1 y 100 caracteres, sin controles.'];
  }
  errors(mode, fields);
  if (Object.keys(fields).length) {
    $(`${mode}-${Object.keys(fields)[0]}`).focus();
    return null;
  }
  return data;
}
async function submit(event, mode) {
  event.preventDefault();
  if (busy) return;
  notice('auth-message');
  const data = validate(mode);
  if (!data) return;
  setBusy(true, mode);
  const attempt = ++revision;
  try {
    const result = await request(`/auth/${mode}`, {method: 'POST', body: data});
    if (attempt !== revision) return;
    if (mode === 'register') {
      $('login-email').value = data.email;
      $('register-form').reset();
      setBusy(false);
      tab('login');
      notice('auth-message', 'Tu cuenta está creada. Ingresá con tu correo y contraseña.');
      $('login-password').focus();
    } else {
      if (result.token_type !== 'Bearer' || !validSession(result)) throw new ApiError('La sesión recibida no es válida.', {code: 'INVALID_RESPONSE'});
      // Validar el usuario antes de conservar el token.
      validateUser(result.user);
      current = saveSession(result);
      clearPasswords();
      profile(result.user, true);
    }
  } catch (error) {
    if (attempt !== revision) return;
    if (mode === 'login') clearPasswords();
    notice('auth-message', errorText(error, mode), 'error');
    errors(mode, error.fields);
    const invalid = $(`${mode}-form`).querySelector('[aria-invalid=true]');
    (invalid || $('auth-title')).focus();
  } finally { if (attempt === revision) setBusy(false); }
}
async function restore() {
  if (busy) return;
  current = loadSession();
  if (!current) { endLocal(''); return; }
  const attempt = ++revision;
  const token = current.token;
  dashboard.clear();
  catalog.clear();
  movements.clear();
  dashboardToken = null;
  view('boot');
  $('recovery').hidden = true;
  $('boot-message').textContent = 'Estamos comprobando tu sesión.';
  setBusy(true);
  armExpiry();
  try {
    const user = await request('/me', {token});
    if (attempt === revision) profile(user);
  } catch (error) {
    if (attempt !== revision) return;
    if (error.status === 401) endLocal('Tu sesión venció o fue cerrada. Ingresá de nuevo.', 'error');
    else {
      $('boot-message').textContent = errorText(error);
      $('recovery').hidden = false;
    }
  } finally { if (attempt === revision) setBusy(false); }
}
async function logout() {
  if (busy || !current) return;
  const attempt = ++revision;
  const token = current.token;
  dashboard.clear();
  catalog.clear();
  movements.clear();
  setBusy(true);
  let message = 'Cerraste tu sesión. Hasta la próxima.';
  let tone = 'success';
  try { await request('/auth/logout', {method: 'POST', token}); }
  catch (error) {
    if (error.status !== 401) {
      message = 'Saliste de esta pestaña. No pudimos confirmar el cierre en el servidor; la sesión remota vencerá a las 24 horas del ingreso.';
      tone = 'error';
    }
  }
  if (attempt === revision) { endLocal(message, tone); $('auth-title').focus(); }
}
async function refresh() {
  if (busy || !current) return;
  const attempt = revision;
  const token = current.token;
  setBusy(true);
  try {
    const user = await request('/me', {token});
    if (attempt === revision) { profile(user); notice('account-message', 'Tus datos están actualizados.'); }
  } catch (error) {
    if (attempt !== revision) return;
    if (error.status === 401) endLocal('Tu sesión venció o fue cerrada. Ingresá de nuevo.', 'error');
    else notice('account-message', errorText(error), 'error');
  } finally { if (attempt === revision) setBusy(false); }
}
for (const mode of ['login', 'register']) {
  $(`${mode}-form`).addEventListener('submit', event => submit(event, mode));
  $(`${mode}-tab`).addEventListener('click', () => tab(mode));
  $(`${mode}-tab`).addEventListener('keydown', event => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      tab(event.key === 'Home' ? 'login' : event.key === 'End' ? 'register' : mode === 'login' ? 'register' : 'login', true);
    }
  });
}
for (const button of document.querySelectorAll('[data-password]')) button.addEventListener('click', () => {
  const input = $(button.dataset.password);
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  button.textContent = show ? 'Ocultar' : 'Mostrar';
  button.setAttribute('aria-pressed', String(show));
  button.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
});
$('logout').addEventListener('click', logout);
$('recovery-logout').addEventListener('click', logout);
$('retry').addEventListener('click', restore);
$('refresh').addEventListener('click', refresh);
for (const name of Object.keys(titles)) $(`nav-${name}`).addEventListener('click', event => {
  event.preventDefault();
  section(name, true);
});
// Una página restaurada por el historial vuelve a consultar la sesión real.
window.addEventListener('pageshow', event => { if (event.persisted) { setBusy(false); restore(); } });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && current && !validSession(current)) endLocal('Tu sesión venció. Ingresá de nuevo.', 'error');
});
setBusy(false);
restore();
