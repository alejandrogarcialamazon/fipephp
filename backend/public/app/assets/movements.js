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
  let editor = null, editorDirty = false, deleteTarget = null, conflict = null, uncertain = null, mutating = false;
  let actionController, actionRevision = 0;
  function message(text = '', tone = 'success') {
    $('movement-message').textContent = text; $('movement-message').hidden = !text; $('movement-message').dataset.tone = tone;
  }
  function lock() {
    for (const input of $('movement-form').querySelectorAll('input,textarea,select,button')) input.disabled = working || !!pending || !!conflict || !!uncertain || !referencesReady;
    $('movement-kind').disabled ||= editor !== null;
    $('movement-cancel-edit').disabled = working || !!pending || !!uncertain;
    const transfer = $('movement-kind').value === 'transfer';
    $('movement-category_id').disabled ||= transfer;
    $('movement-destination_account_id').disabled ||= !transfer;
    $('movement-form').setAttribute('aria-busy', String(working));
    $('movement-references').disabled = working || !!pending || !!conflict || !!uncertain;
    $('movement-retry').disabled = working;
    $('movement-review').disabled = working;
    for (const input of $('movement-filters').querySelectorAll('input,select,button')) input.disabled = working;
    $('movement-refresh').disabled = working;
    $('movement-previous').disabled = working || listLoading || !hasList || page <= 1;
    $('movement-next').disabled = working || listLoading || !hasList || page >= pages;
    for (const button of $('movement-rows').querySelectorAll('button')) button.disabled = working || !!pending || !!conflict || !!uncertain;
    for (const id of ['movement-reload-current', 'movement-discard-action', 'movement-check-current', 'movement-close-action', 'movement-delete-confirm', 'movement-delete-cancel']) $(id).disabled = working;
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
    $('movement-currency').textContent = editor ? `(${editor.currency})` : account ? `(${account.currency})` : '';
    $('movement-category-field').hidden = kind === 'transfer'; $('movement-destination-field').hidden = kind !== 'transfer';
    options('movement-category_id', [...categories.values()].filter(item => (!item.archived || item.id === editor?.category_id) && item.kind === kind).map(item => [item.id, `${item.name}${item.archived ? ' · Archivada' : ''}`]), 'Elegí una categoría');
    options('movement-destination_account_id', [...accounts.values()].filter(item => (!item.archived || item.id === editor?.destination_account_id) && item.id !== account?.id && item.currency === (editor?.currency || account?.currency)).map(item => [item.id, `${item.name} · ${item.currency}${item.archived ? ' · Archivada' : ''}`]), 'Elegí una cuenta de destino');
    if (referencesReady) $('movement-setup').textContent = ![...accounts.values()].some(item => !item.archived)
      ? 'Creá una cuenta activa en Cuentas para empezar.'
      : kind === 'transfer' ? 'El destino debe ser otra cuenta activa de la misma moneda.'
      : [...categories.values()].some(item => !item.archived && item.kind === kind) ? '' : `Creá una categoría de ${kind === 'expense' ? 'gasto' : 'ingreso'} en Categorías para registrar este movimiento.`;
    if (referencesReady && editor) {
      const archived = [accounts.get(editor.account_id), accounts.get(editor.destination_account_id), categories.get(editor.category_id)].some(item => item?.archived);
      $('movement-setup').textContent = archived ? 'Si una referencia está archivada, restaurala en su sección o elegí otra activa compatible.' : kind === 'transfer' ? 'El destino debe ser otra cuenta activa de la misma moneda.' : '';
    }
    lock();
  }
  function sourceOptions() {
    options('movement-account_id', [...accounts.values()].filter(item => (!item.archived || item.id === editor?.account_id) && (!editor || item.currency === editor.currency)).map(item => [item.id, `${item.name} · ${item.currency}${item.archived ? ' · Archivada' : ''}`]), 'Elegí una cuenta');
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
  async function refreshReferences(force = false) {
    if ((working && force !== true) || pending || !getSession()) return false;
    referenceController?.abort(); referenceController = new AbortController();
    const owner = generation, revision = ++referenceRevision, token = getSession().token;
    const valid = () => owner === generation && revision === referenceRevision && getSession()?.token === token;
    referencesReady = false; lock(); $('movement-setup').textContent = 'Cargando cuentas y categorías…';
    try {
      const signal = referenceController.signal;
      const [accountMap, categoryMap] = await Promise.all([collection('accounts', signal, token), collection('categories', signal, token)]);
      if (!valid()) return;
      accounts = accountMap; categories = categoryMap; referencesReady = true;
      sourceOptions();
      options('movement-filter-account_id', [...accounts.values()].map(item => [item.id, `${item.name} · ${item.currency}${item.archived ? ' · Archivada' : ''}`]), 'Todas las cuentas');
      options('movement-filter-category_id', [...categories.values()].map(item => [item.id, `${item.name} · ${item.kind === 'expense' ? 'Gasto' : 'Ingreso'}${item.archived ? ' · Archivada' : ''}`]), 'Todas las categorías');
      formOptions(); if (hasList) render(); return true;
    } catch (error) {
      if (!valid() || error.code === 'CANCELLED') return;
      if (error.status === 401) { onUnauthorized(); return; }
      $('movement-setup').textContent = 'No pudimos actualizar cuentas y categorías. Usá Actualizar cuentas y categorías para reintentar. Los nombres del historial pueden estar sin actualizar o mostrarse por ID.';
      return false;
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
      const actions = node('td', undefined, 'movement-actions'); actions.dataset.label = 'Acciones';
      for (const [action, text] of [['edit', 'Editar'], ['delete', 'Dar de baja']]) {
        const button = node('button', text, 'text-button'); button.type = 'button'; button.dataset.action = action;
        button.setAttribute('aria-label', `${text} ${labels[row.kind].toLowerCase()} del ${row.occurred_on.split('-').reverse().join('/')}`);
        button.addEventListener('click', () => action === 'edit' ? readCurrent(row, 'update') : confirmDelete(row)); actions.append(button);
      }
      tr.append(date, kind, detail, amount, actions); fragment.append(tr);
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
    if (editor) fields.kind = editor.kind;
    const account = accounts.get(fields.account_id), category = categories.get(fields.category_id), destination = accounts.get(fields.destination_account_id);
    if (!account || account.archived || (editor && account.currency !== editor.currency)) problems.account_id = ['Elegí una cuenta activa de la moneda del movimiento.'];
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
    editor = null; editorDirty = false; conflict = null;
    $('movement-conflict').hidden = true; $('movement-edit-info').hidden = true; $('movement-edit-info').textContent = '';
    $('movement-form-title').textContent = 'Registrar movimiento'; $('movement-save').textContent = 'Registrar movimiento'; $('movement-cancel-edit').hidden = true;
    $('movement-form-description').textContent = 'La moneda se toma de la cuenta de origen.';
    sourceOptions(); $('movement-form').reset(); $('movement-occurred_on').value = todayInTimezone(timezone); errors(); formOptions();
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
  function setEditor(row) {
    editor = {...row}; editorDirty = false;
    $('movement-kind').value = row.kind; sourceOptions(); $('movement-account_id').value = row.account_id;
    formOptions(); $('movement-category_id').value = row.category_id || ''; $('movement-destination_account_id').value = row.destination_account_id || '';
    $('movement-amount').value = row.amount; $('movement-occurred_on').value = row.occurred_on; $('movement-description').value = row.description;
    $('movement-form-title').textContent = 'Editar movimiento'; $('movement-save').textContent = 'Guardar cambios'; $('movement-cancel-edit').hidden = false;
    $('movement-form-description').textContent = 'El tipo y la moneda se conservan.';
    $('movement-edit-info').textContent = `${labels[row.kind]} en ${row.currency} · Fecha original: ${row.occurred_on.split('-').reverse().join('/')}`;
    $('movement-edit-info').hidden = false; errors(); lock(); $('movement-amount').focus();
  }
  function confirmDelete(row) {
    if (working || pending || conflict || uncertain) return;
    deleteTarget = {...row};
    $('movement-delete-name').textContent = `${labels[row.kind]} · ${formatMoney(row.amount)} ${row.currency} · ${row.occurred_on.split('-').reverse().join('/')}`;
    $('movement-delete-description').textContent = row.description || 'Sin descripción';
    lock(); $('movement-delete-dialog').showModal(); $('movement-delete-cancel').focus();
  }
  function closeAction() {
    conflict = null; uncertain = null; deleteTarget = null;
    $('movement-conflict').hidden = true; $('movement-uncertain').hidden = true; $('movement-delete-dialog').close();
  }
  function unavailable(row) {
    closeAction(); if (editor?.id === row.id) resetForm();
    message('El movimiento ya no está disponible. Se actualizó el historial.', 'error'); onChanged(); lock(); loadList(page);
  }
  async function readCurrent(row, operation, reviewing = false) {
    if (working || pending || (!reviewing && (conflict || uncertain)) || !getSession()) return;
    const owner = generation, revision = ++actionRevision, token = getSession().token;
    const valid = () => owner === generation && revision === actionRevision && getSession()?.token === token;
    actionController?.abort(); actionController = new AbortController(); working = true; lock();
    message('Consultando la versión actual del movimiento…');
    try {
      const [result, loaded] = await Promise.all([
        request(`/transactions/${row.id}`, {token, signal: actionController.signal}),
        operation === 'update' ? refreshReferences(true) : Promise.resolve(true),
      ]);
      if (!valid()) return;
      const current = validRow(result);
      if (current.id !== row.id) throw invalid();
      if (!loaded) throw new ApiError('No pudimos cargar las referencias para editar. Reintentá la consulta del movimiento.');
      working = false; closeAction();
      if (operation === 'update') setEditor(current); else confirmDelete(current);
      message('Se consultó el estado actual. Revisá los datos antes de confirmar otra operación.');
      if (reviewing) { onChanged(); loadList(page); }
    } catch (error) {
      if (!valid() || error.code === 'CANCELLED') return;
      if (error.status === 401) { onUnauthorized(); return; }
      working = false;
      if (error.status === 404) unavailable(row); else message(error.message, 'error');
    } finally { if (valid()) { working = false; lock(); } }
  }
  async function change(operation, row, payload) {
    if (working || pending || conflict || uncertain || !getSession()) return;
    const owner = generation, revision = ++actionRevision, token = getSession().token;
    const valid = () => owner === generation && revision === actionRevision && getSession()?.token === token;
    actionController?.abort(); actionController = new AbortController();
    const options = {method: operation === 'delete' ? 'DELETE' : 'PATCH', token, signal: actionController.signal, headers: {'X-Expected-Version': row.version}};
    if (operation === 'update') options.body = payload;
    working = true; mutating = true; lock(); message(operation === 'delete' ? 'Dando de baja el movimiento…' : 'Guardando cambios…'); onChanged();
    try {
      const result = await request(`/transactions/${row.id}`, options);
      if (!valid()) return;
      if (result.id !== row.id) throw invalid();
      if (operation === 'update') {
        validRow(result);
        if (result.kind !== row.kind || result.currency !== row.currency || Object.keys(payload).some(field => result[field] !== payload[field])) throw invalid();
      }
      working = false; closeAction();
      if (operation === 'update' || editor?.id === row.id) resetForm();
      message(operation === 'delete' ? 'Baja confirmada. Se revirtieron los efectos del movimiento.' : 'Cambios guardados. El historial muestra el estado actual.');
      lock(); if (operation === 'delete') $('movement-refresh').focus(); loadList(page);
    } catch (error) {
      if (!valid() || error.code === 'CANCELLED') return;
      $('movement-delete-dialog').close(); deleteTarget = null;
      if (error.status === 401) { onUnauthorized(); return; }
      if (error.status === 409 && error.code === 'VERSION_CONFLICT') {
        conflict = {operation, row: {...row}}; $('movement-conflict').hidden = false;
        message('El movimiento cambió. Cargá su versión actual o cancelá la operación.', 'error');
      } else if (error.status === 404) {
        working = false; unavailable(row);
      } else if (error.status === 0 || error.status >= 500) {
        uncertain = {operation, row: {...row}}; $('movement-uncertain').hidden = false;
        message('El resultado del cambio no está confirmado. No se volverá a escribir sin consultar.', 'error');
      } else {
        errors(error.fields);
        message(error.status === 409 ? `${error.message} Actualizá las referencias antes de corregir la edición.` : error.message, 'error');
      }
    } finally {
      if (valid()) {
        working = false; mutating = false; lock();
        if (conflict) $('movement-reload-current').focus(); else if (uncertain) $('movement-check-current').focus();
      }
    }
  }
  function clear() {
    generation++; referenceRevision++; actionRevision++; referenceController?.abort(); writeController?.abort(); actionController?.abort();
    pending = null; working = false; mutating = false; referencesReady = false; initialized = false; editor = null; editorDirty = false; closeAction();
    accounts.clear(); categories.clear(); clearList();
    $('movement-form').reset(); $('movement-filters').reset(); $('movement-occurred_on').value = ''; $('movement-currency').textContent = '';
    for (const id of ['movement-account_id', 'movement-destination_account_id', 'movement-category_id', 'movement-filter-account_id', 'movement-filter-category_id']) $(id).replaceChildren();
    $('movement-pending').hidden = true; $('movement-setup').textContent = ''; $('movement-status').textContent = ''; message(); errors(); errors({}, true);
    $('movement-edit-info').hidden = true; $('movement-edit-info').textContent = ''; $('movement-cancel-edit').hidden = true;
    $('movement-form-title').textContent = 'Registrar movimiento'; $('movement-save').textContent = 'Registrar movimiento';
    $('movement-form-description').textContent = 'La moneda se toma de la cuenta de origen.';
    $('movement-delete-name').textContent = ''; $('movement-delete-description').textContent = ''; lock();
  }
  $('movement-form').addEventListener('submit', event => {
    event.preventDefault(); if (working || pending || conflict || uncertain || !referencesReady) return;
    const data = body(); if (!data) return;
    if (editor) {
      const {kind, currency, ...patch} = data;
      change('update', {...editor}, patch); return;
    }
    try { pending = Object.freeze({key: key(), body: Object.freeze(data)}); send(); }
    catch { message('No pudimos preparar el registro seguro. Actualizá el navegador e intentá de nuevo.', 'error'); }
  });
  for (const id of ['movement-kind', 'movement-account_id']) $(id).addEventListener('change', () => { errors(); formOptions(); });
  $('movement-references').addEventListener('click', refreshReferences);
  $('movement-retry').addEventListener('click', send);
  $('movement-cancel-edit').addEventListener('click', () => { if (!working && !pending && !uncertain) { closeAction(); resetForm(); message('Cancelaste la edición.'); } });
  $('movement-form').addEventListener('input', () => { if (editor) editorDirty = true; });
  $('movement-delete-confirm').addEventListener('click', () => { if (deleteTarget) change('delete', {...deleteTarget}); });
  $('movement-delete-cancel').addEventListener('click', () => { deleteTarget = null; });
  $('movement-delete-dialog').addEventListener('cancel', event => { if (working) event.preventDefault(); else deleteTarget = null; });
  $('movement-reload-current').addEventListener('click', () => { if (conflict) readCurrent(conflict.row, conflict.operation, true); });
  $('movement-check-current').addEventListener('click', () => { if (uncertain) readCurrent(uncertain.row, uncertain.operation, true); });
  for (const id of ['movement-discard-action', 'movement-close-action']) $(id).addEventListener('click', () => {
    if (working) return;
    closeAction(); resetForm(); message('Cerraste la operación. Revisá el historial antes de volver a escribir.'); loadList(page);
  });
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
  window.addEventListener('beforeunload', event => { if (pending || uncertain || mutating || editorDirty) { event.preventDefault(); event.returnValue = ''; } });
  return {
    clear,
    canLeave() {
      if (working || pending || conflict || uncertain) message('Resolvé o cerrá la operación pendiente antes de cambiar de sección.', 'error');
      return !working && !pending && !conflict && !uncertain;
    },
    open(zone) {
      timezone = zone;
      if (!initialized) { initialized = true; resetForm(); $('movement-occurred_on').max = todayInTimezone(timezone); }
      refreshReferences(); loadList();
    },
  };
}
