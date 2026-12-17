import {request, ApiError} from './api.js';
import {formatMoney, minorUnits, normalizeAmount} from './money.js';
import {todayInTimezone, validDate} from './dates.js';

const $ = id => document.getElementById(id);
const labels = {income: 'Ingreso', expense: 'Gasto', transfer: 'Transferencia'};
const identifier = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);
const invalid = () => new ApiError('No pudimos interpretar la respuesta de movimientos.', {code: 'INVALID_RESPONSE'});
function node(tag, text, className) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}
function key() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function validRow(row) {
  try {
    if (!row || !identifier(row.id) || !identifier(row.version) || !identifier(row.account_id) || !Object.hasOwn(labels, row.kind) || !['ARS', 'USD'].includes(row.currency) || !validDate(row.occurred_on) || typeof row.description !== 'string' || minorUnits(row.amount) <= 0n) throw invalid();
    if (row.kind === 'transfer' ? !identifier(row.destination_account_id) || row.destination_account_id === row.account_id || row.category_id !== null : row.destination_account_id !== null || !identifier(row.category_id)) throw invalid();
    return row;
  } catch { throw invalid(); }
}

export function createMovements({getSession, onUnauthorized, onChanged}) {
  let generation = 0, listRevision = 0, referenceRevision = 0;
  let listController, referenceController, writeController;
  let accounts = new Map(), categories = new Map(), rows = [];
  let initialized = false, timezone = 'UTC', referencesReady = false;
  let working = false, pending = null, listLoading = false, hasList = false;
  let page = 1, pages = 1, applied = null;
  function message(text = '', tone = 'success') {
    $('movement-message').textContent = text; $('movement-message').hidden = !text; $('movement-message').dataset.tone = tone;
  }
  function lock() {
    for (const input of $('movement-form').querySelectorAll('input,textarea,select,button')) input.disabled = working || !!pending || !referencesReady;
    const transfer = $('movement-kind').value === 'transfer';
    $('movement-category_id').disabled ||= transfer;
    $('movement-destination_account_id').disabled ||= !transfer;
    $('movement-form').setAttribute('aria-busy', String(working));
    $('movement-references').disabled = working || !!pending;
    $('movement-retry').disabled = working;
    $('movement-review').disabled = working;
    for (const input of $('movement-filters').querySelectorAll('input,select,button')) input.disabled = working;
    $('movement-refresh').disabled = working;
    $('movement-previous').disabled = working || listLoading || !hasList || page <= 1;
    $('movement-next').disabled = working || listLoading || !hasList || page >= pages;
  }
  function errors(fields = {}, filter = false) {
    const names = filter ? ['from', 'to'] : ['account_id', 'destination_account_id', 'category_id', 'amount', 'occurred_on', 'description'];
    for (const name of names) {
      const prefix = filter ? 'movement-filter-' : 'movement-';
      const text = Array.isArray(fields[name]) ? fields[name].filter(value => typeof value === 'string').join(' ') : '';
      $(prefix + name).setAttribute('aria-invalid', String(!!text));
      $(prefix + name + '-error').textContent = text; $(prefix + name + '-error').hidden = !text;
    }
  }
  function options(id, items, placeholder, selected = $(id).value) {
    const fragment = document.createDocumentFragment();
    const first = node('option', placeholder); first.value = ''; fragment.append(first);
    for (const [value, text] of items) { const option = node('option', text); option.value = value; fragment.append(option); }
    $(id).replaceChildren(fragment);
    $(id).value = items.some(([value]) => value === selected) ? selected : '';
  }
  function formOptions() {
    const account = accounts.get($('movement-account_id').value);
    const kind = $('movement-kind').value;
    $('movement-currency').textContent = account ? `(${account.currency})` : '';
    $('movement-category-field').hidden = kind === 'transfer'; $('movement-destination-field').hidden = kind !== 'transfer';
    options('movement-category_id', [...categories.values()].filter(item => !item.archived && item.kind === kind).map(item => [item.id, item.name]), 'Elegí una categoría');
    options('movement-destination_account_id', [...accounts.values()].filter(item => !item.archived && item.id !== account?.id && item.currency === account?.currency).map(item => [item.id, `${item.name} · ${item.currency}`]), 'Elegí una cuenta de destino');
    if (referencesReady) $('movement-setup').textContent = ![...accounts.values()].some(item => !item.archived)
      ? 'Creá una cuenta activa en Cuentas para empezar.'
      : kind === 'transfer' ? 'El destino debe ser otra cuenta activa de la misma moneda.'
      : [...categories.values()].some(item => !item.archived && item.kind === kind) ? '' : `Creá una categoría de ${kind === 'expense' ? 'gasto' : 'ingreso'} en Categorías para registrar este movimiento.`;
    lock();
  }
  async function collection(resource, signal, token) {
    const result = new Map(); let count;
    for (let index = 1; count === undefined || index <= count; index++) {
      const {data, meta} = await request(`/${resource}?archived=all&per_page=100&page=${index}`, {token, signal, withMeta: true});
      if (!Array.isArray(data) || data.length > 100 || meta.page !== index || meta.per_page !== 100 || !Number.isSafeInteger(meta.total) || meta.total < 0) throw invalid();
      count ??= Math.max(1, Math.ceil(meta.total / 100));
      for (const item of data) {
        if (!identifier(item.id) || result.has(item.id) || typeof item.name !== 'string' || typeof item.archived !== 'boolean') throw invalid();
        if (resource === 'accounts' ? !['ARS', 'USD'].includes(item.currency) : !['income', 'expense'].includes(item.kind)) throw invalid();
        result.set(item.id, item);
      }
    }
    return result;
  }
  async function refreshReferences() {
    if (working || pending || !getSession()) return;
    referenceController?.abort(); referenceController = new AbortController();
    const owner = generation, revision = ++referenceRevision, token = getSession().token;
    const valid = () => owner === generation && revision === referenceRevision && getSession()?.token === token;
    referencesReady = false; lock(); $('movement-setup').textContent = 'Cargando cuentas y categorías…';
    try {
      const signal = referenceController.signal;
      const [accountMap, categoryMap] = await Promise.all([collection('accounts', signal, token), collection('categories', signal, token)]);
      if (!valid()) return;
      accounts = accountMap; categories = categoryMap; referencesReady = true;
      options('movement-account_id', [...accounts.values()].filter(item => !item.archived).map(item => [item.id, `${item.name} · ${item.currency}`]), 'Elegí una cuenta');
      options('movement-filter-account_id', [...accounts.values()].map(item => [item.id, `${item.name} · ${item.currency}${item.archived ? ' · Archivada' : ''}`]), 'Todas las cuentas');
      options('movement-filter-category_id', [...categories.values()].map(item => [item.id, `${item.name} · ${item.kind === 'expense' ? 'Gasto' : 'Ingreso'}${item.archived ? ' · Archivada' : ''}`]), 'Todas las categorías');
      formOptions(); if (hasList) render();
    } catch (error) {
      if (!valid() || error.code === 'CANCELLED') return;
      if (error.status === 401) { onUnauthorized(); return; }
      $('movement-setup').textContent = 'No pudimos actualizar cuentas y categorías. Usá Actualizar cuentas y categorías para reintentar. Los nombres del historial pueden estar sin actualizar o mostrarse por ID.';
    } finally { if (valid()) lock(); }
  }
  function reference(map, id, noun) {
    const item = map.get(id);
    return item ? `${item.name}${item.archived ? ' (archivada)' : ''}` : `${noun} #${id}`;
  }
  function render() {
    const fragment = document.createDocumentFragment();
    for (const row of rows) {
      const tr = node('tr'); tr.dataset.id = row.id; tr.dataset.kind = row.kind;
      const date = node('th', row.occurred_on.split('-').reverse().join('/')); date.scope = 'row';
      const kind = node('td', labels[row.kind]); kind.dataset.label = 'Tipo';
      const detail = node('td'); detail.dataset.label = 'Detalle';
      detail.append(node('p', row.description || 'Sin descripción', 'movement-description'));
      const source = reference(accounts, row.account_id, 'Cuenta');
      detail.append(node('p', row.kind === 'transfer' ? `De ${source} a ${reference(accounts, row.destination_account_id, 'Cuenta')}` : `${source} · ${reference(categories, row.category_id, 'Categoría')}`, 'movement-reference'));
      const amount = node('td', `${formatMoney(row.amount)} ${row.currency}`, 'movement-amount'); amount.dataset.label = 'Importe';
      tr.append(date, kind, detail, amount); fragment.append(tr);
    }
    $('movement-rows').replaceChildren(fragment); $('movement-table').hidden = !rows.length; $('movement-empty').hidden = !!rows.length;
  }
  function clearList() {
    listRevision++; listController?.abort(); rows = []; hasList = false; listLoading = false; applied = null;
    $('movement-rows').replaceChildren(); $('movement-table').hidden = true; $('movement-empty').hidden = true;
    $('movement-page').textContent = ''; $('movement-list').setAttribute('aria-busy', 'false'); lock();
  }
  function filters() {
    const fields = Object.fromEntries(new FormData($('movement-filters'))), problems = {};
    for (const field of ['from', 'to']) if (fields[field] && !validDate(fields[field])) problems[field] = ['Elegí una fecha válida entre 1900 y 9999.'];
    if (!Object.keys(problems).length && fields.from && fields.to && fields.from > fields.to) problems.from = ['Desde debe ser anterior o igual a Hasta.'];
    errors(problems, true);
    if (Object.keys(problems).length) { $('movement-filter-' + Object.keys(problems)[0]).focus(); return null; }
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ''));
  }
  async function loadList(target = 1, selected = filters()) {
    if (working || !getSession()) return;
    clearList();
    if (!selected) { $('movement-status').textContent = 'Revisá los filtros indicados.'; return; }
    const owner = generation, revision = listRevision, token = getSession().token;
    const valid = () => owner === generation && revision === listRevision && getSession()?.token === token;
    listController = new AbortController(); page = target; listLoading = true; lock();
    $('movement-list').setAttribute('aria-busy', 'true'); $('movement-status').textContent = 'Consultando movimientos…';
    try {
      const query = new URLSearchParams({...selected, page: String(page), per_page: '10'});
      const {data, meta} = await request(`/transactions?${query}`, {token, signal: listController.signal, withMeta: true});
      if (!valid()) return;
      if (!Array.isArray(data) || data.length > 10 || meta.page !== page || meta.per_page !== 10 || !Number.isSafeInteger(meta.total) || meta.total < 0) throw invalid();
      data.forEach(validRow);
      if (new Set(data.map(row => row.id)).size !== data.length) throw invalid();
      pages = Math.max(1, Math.ceil(meta.total / 10));
      if (page > pages) { listLoading = false; loadList(pages, selected); return; }
      rows = data; applied = {...selected}; hasList = true; render();
      $('movement-page').textContent = `Página ${page} de ${pages}`;
      $('movement-status').textContent = `${meta.total} ${meta.total === 1 ? 'movimiento' : 'movimientos'} · Listado actualizado.`;
    } catch (error) {
      if (!valid() || error.code === 'CANCELLED') return;
      if (error.status === 401) { onUnauthorized(); return; }
      errors(error.fields, true);
      $('movement-status').textContent = error.status >= 500 ? 'El servicio no está disponible. Usá Actualizar listado para reintentar.' : `${error.message} Usá Actualizar listado para reintentar.`;
    } finally { if (valid()) { listLoading = false; $('movement-list').setAttribute('aria-busy', 'false'); lock(); } }
  }
  function body() {
    const fields = Object.fromEntries(new FormData($('movement-form'))), problems = {};
    const account = accounts.get(fields.account_id), category = categories.get(fields.category_id), destination = accounts.get(fields.destination_account_id);
    if (!account || account.archived) problems.account_id = ['Elegí una cuenta activa.'];
    if (!Object.hasOwn(labels, fields.kind)) problems.account_id = ['Elegí un tipo de movimiento válido.'];
    if (fields.kind === 'transfer') {
      if (!destination || destination.archived || destination.id === account?.id || destination.currency !== account?.currency) problems.destination_account_id = ['Elegí otra cuenta activa de la misma moneda.'];
    } else if (!category || category.archived || category.kind !== fields.kind) problems.category_id = ['Elegí una categoría activa del mismo tipo.'];
    let amount;
    try { amount = normalizeAmount(fields.amount); } catch { problems.amount = ['Usá un importe positivo, sin miles, con hasta dos decimales y 17 enteros.']; }
    const today = todayInTimezone(timezone);
    $('movement-occurred_on').max = today;
    if (!validDate(fields.occurred_on) || fields.occurred_on > today) problems.occurred_on = ['Elegí una fecha válida, hasta hoy en tu zona horaria.'];
    if (Array.from(fields.description).length > 500 || fields.description.includes('\0')) problems.description = ['Usá hasta 500 caracteres, sin NUL.'];
    errors(problems);
    if (Object.keys(problems).length) { $('movement-' + Object.keys(problems)[0]).focus(); return null; }
    return {kind: fields.kind, account_id: account.id, destination_account_id: fields.kind === 'transfer' ? destination.id : null,
      category_id: fields.kind === 'transfer' ? null : category.id, currency: account.currency, amount, occurred_on: fields.occurred_on, description: fields.description};
  }
  function resetForm() {
    $('movement-form').reset(); $('movement-occurred_on').value = todayInTimezone(timezone); errors(); formOptions();
  }
  async function send() {
    if (working || !pending || !getSession()) return;
    const snapshot = pending, owner = generation, token = getSession().token;
    const valid = () => owner === generation && getSession()?.token === token;
    working = true; lock(); message('Registrando movimiento…'); onChanged();
    writeController = new AbortController();
    try {
      const result = validRow(await request('/transactions', {method: 'POST', token, signal: writeController.signal, headers: {'Idempotency-Key': snapshot.key}, body: snapshot.body}));
      if (!valid()) return;
      if (Object.keys(snapshot.body).some(field => result[field] !== snapshot.body[field])) throw invalid();
      pending = null; working = false; $('movement-pending').hidden = true; resetForm();
      message('Registro confirmado. El historial muestra el estado actual de tus movimientos.');
      $('movement-filters').reset(); loadList(1);
    } catch (error) {
      if (!valid() || error.code === 'CANCELLED') return;
      if (error.status === 401) { onUnauthorized(); return; }
      if (error.status === 0 || error.status >= 500) {
        $('movement-pending').hidden = false;
        message('El registro está pendiente de confirmación. El reintento conserva el mismo movimiento.', 'error');
      } else {
        pending = null; $('movement-pending').hidden = true; errors(error.fields);
        message(error.status === 409 ? `${error.message} Actualizá cuentas y categorías antes de corregir el formulario.` : error.message, 'error');
      }
    } finally { if (valid()) { working = false; lock(); } }
  }
  function clear() {
    generation++; referenceRevision++; referenceController?.abort(); writeController?.abort(); pending = null; working = false; referencesReady = false; initialized = false;
    accounts.clear(); categories.clear(); clearList();
    $('movement-form').reset(); $('movement-filters').reset(); $('movement-occurred_on').value = ''; $('movement-currency').textContent = '';
    for (const id of ['movement-account_id', 'movement-destination_account_id', 'movement-category_id', 'movement-filter-account_id', 'movement-filter-category_id']) $(id).replaceChildren();
    $('movement-pending').hidden = true; $('movement-setup').textContent = ''; $('movement-status').textContent = ''; message(); errors(); errors({}, true); lock();
  }
  $('movement-form').addEventListener('submit', event => {
    event.preventDefault(); if (working || pending || !referencesReady) return;
    const data = body(); if (!data) return;
    try { pending = Object.freeze({key: key(), body: Object.freeze(data)}); send(); }
    catch { message('No pudimos preparar el registro seguro. Actualizá el navegador e intentá de nuevo.', 'error'); }
  });
  for (const id of ['movement-kind', 'movement-account_id']) $(id).addEventListener('change', () => { errors(); formOptions(); });
  $('movement-references').addEventListener('click', refreshReferences);
  $('movement-retry').addEventListener('click', send);
  $('movement-review').addEventListener('click', () => {
    if (working) return;
    pending = null; $('movement-pending').hidden = true; resetForm(); $('movement-filters').reset();
    message('Dejaste de reintentar. Revisá el historial antes de registrar otro movimiento.'); loadList();
  });
  $('movement-filters').addEventListener('submit', event => { event.preventDefault(); loadList(); });
  $('movement-filters').addEventListener('input', () => { clearList(); errors({}, true); $('movement-status').textContent = 'Aplicá los filtros para consultar esta selección.'; });
  $('movement-reset').addEventListener('click', () => { $('movement-filters').reset(); loadList(); });
  $('movement-refresh').addEventListener('click', () => loadList());
  $('movement-previous').addEventListener('click', () => { if (hasList && page > 1) loadList(page - 1, applied); });
  $('movement-next').addEventListener('click', () => { if (hasList && page < pages) loadList(page + 1, applied); });
  window.addEventListener('beforeunload', event => { if (pending) { event.preventDefault(); event.returnValue = ''; } });
  return {
    clear,
    canLeave() { if (working || pending) message('Resolvé el registro pendiente o elegí Consultar historial antes de cambiar de sección.', 'error'); return !working && !pending; },
    open(zone) {
      timezone = zone;
      if (!initialized) { initialized = true; resetForm(); $('movement-occurred_on').max = todayInTimezone(timezone); }
      refreshReferences(); loadList();
    },
  };
}
