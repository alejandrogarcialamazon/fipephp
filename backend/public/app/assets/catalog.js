import {request, ApiError} from './api.js';
import {formatMoney, minorUnits} from './money.js';

const $ = id => document.getElementById(id);
const types = {bank: 'Banco', cash: 'Efectivo', wallet: 'Billetera'};
const kinds = {expense: 'Gasto', income: 'Ingreso'};
const invalid = () => new ApiError('La respuesta del listado no es válida.', {code: 'INVALID_RESPONSE'});
function node(tag, text, className) {
  const value = document.createElement(tag);
  if (text !== undefined) value.textContent = text;
  if (className) value.className = className;
  return value;
}

export function createCatalog({getSession, onUnauthorized, onChanged}) {
  let resource = null, generation = 0, readRevision = 0;
  let readController, writeController;
  let working = false, loading = false, uncertain = false;
  let page = 1, pages = 1;
  let editor = null, intent = null, conflict = null;
  const isAccount = () => resource === 'accounts';
  const noun = () => isAccount() ? 'cuenta' : 'categoría';
  function message(text = '', tone = 'success') {
    $('catalog-message').textContent = text;
    $('catalog-message').dataset.tone = tone;
    $('catalog-message').hidden = !text;
  }
  function validRow(row) {
    if (!row || typeof row.id !== 'string' || !/^[1-9]\d*$/.test(row.id) || typeof row.version !== 'string' || !/^[1-9]\d*$/.test(row.version) || typeof row.name !== 'string' || typeof row.archived !== 'boolean') throw invalid();
    if (isAccount()) {
      if (!Object.hasOwn(types, row.type) || !['ARS', 'USD'].includes(row.currency)) throw invalid();
      try { minorUnits(row.balance); } catch { throw invalid(); }
    } else if (!Object.hasOwn(kinds, row.kind)) throw invalid();
    return row;
  }
  function lock() {
    for (const control of $('catalog-form').querySelectorAll('input,select,button')) control.disabled = working;
    for (const field of ['type', 'currency', 'kind']) $(`catalog-${field}`).disabled = working || editor !== null;
    $('catalog-save').disabled = working || uncertain || conflict !== null;
    $('catalog-cancel').disabled = working || uncertain;
    for (const id of ['catalog-archived', 'catalog-filter-kind', 'catalog-refresh', 'catalog-reload', 'catalog-discard', 'catalog-review', 'catalog-dialog-confirm', 'catalog-dialog-cancel']) $(id).disabled = working;
    for (const button of $('catalog-rows').querySelectorAll('button')) button.disabled = working || uncertain;
    $('catalog-previous').disabled = working || loading || page <= 1;
    $('catalog-next').disabled = working || loading || page >= pages;
    $('catalog-form').setAttribute('aria-busy', String(working));
  }
  function errors(fields = {}) {
    for (const name of ['name', 'type', 'currency', 'kind']) {
      const list = fields[name];
      const text = Array.isArray(list) ? list.filter(value => typeof value === 'string').join(' ') : '';
      $(`catalog-${name}`).setAttribute('aria-invalid', String(!!text));
      $(`catalog-${name}-error`).textContent = text;
      $(`catalog-${name}-error`).hidden = !text;
    }
  }
  function resetEditor() {
    editor = null; conflict = null; intent = null;
    $('catalog-form').reset();
    $('catalog-conflict').hidden = true;
    $('catalog-cancel').hidden = true;
    $('catalog-form-title').textContent = `Crear ${noun()}`;
    $('catalog-save').textContent = `Crear ${noun()}`;
    $('catalog-form-help').textContent = 'Elegí un nombre para reconocerla fácilmente.';
    errors(); lock();
  }
  function edit(row) {
    if (working || uncertain) return;
    conflict = null; intent = null;
    $('catalog-conflict').hidden = true;
    editor = {...row};
    $('catalog-name').value = row.name;
    if (isAccount()) { $('catalog-type').value = row.type; $('catalog-currency').value = row.currency; }
    else $('catalog-kind').value = row.kind;
    $('catalog-form-title').textContent = `Editar ${noun()}`;
    $('catalog-save').textContent = 'Guardar nombre';
    $('catalog-form-help').textContent = isAccount() ? 'Solo cambia el nombre. El tipo y la moneda se conservan.' : 'Solo cambia el nombre. El tipo de categoría se conserva.';
    $('catalog-cancel').hidden = false;
    errors(); lock(); $('catalog-name').focus();
  }
  function confirm(row, action) {
    if (working || uncertain) return;
    conflict = null;
    $('catalog-conflict').hidden = true;
    intent = {row: {...row}, action};
    const verb = action === 'archive' ? 'Archivar' : 'Restaurar';
    $('catalog-dialog-title').textContent = `${verb} ${noun()}`;
    $('catalog-dialog-name').textContent = row.name;
    $('catalog-dialog-description').textContent = action === 'archive'
      ? `Se conserva la historia${isAccount() ? ' y el saldo' : ''}. Dejará de estar disponible para nuevos movimientos.`
      : 'Volverá a estar disponible para nuevos movimientos.';
    $('catalog-dialog-confirm').textContent = `${verb} ${noun()}`;
    lock(); $('catalog-dialog').showModal(); $('catalog-dialog-cancel').focus();
  }
  function render(rows) {
    const fragment = document.createDocumentFragment();
    for (const row of rows) {
      const tr = node('tr'); tr.dataset.id = row.id;
      const name = node('th', row.name); name.scope = 'row';
      const type = node('td', isAccount() ? types[row.type] : kinds[row.kind]); type.dataset.label = 'Tipo';
      tr.append(name, type);
      if (isAccount()) {
        const balance = node('td', `${formatMoney(row.balance)} ${row.currency}`, 'catalog-balance'); balance.dataset.label = 'Saldo actual'; tr.append(balance);
      }
      const state = node('td'); state.dataset.label = 'Estado';
      state.append(node('span', row.archived ? 'Archivada' : 'Activa', `catalog-state ${row.archived ? 'is-archived' : ''}`));
      const actions = node('td', undefined, 'catalog-row-actions'); actions.dataset.label = 'Acciones';
      const rename = node('button', 'Editar', 'text-button'); rename.type = 'button'; rename.dataset.action = 'edit'; rename.setAttribute('aria-label', `Editar ${row.name}`); rename.addEventListener('click', () => edit(row));
      const archive = node('button', row.archived ? 'Restaurar' : 'Archivar', 'text-button'); archive.type = 'button'; archive.dataset.action = row.archived ? 'restore' : 'archive'; archive.setAttribute('aria-label', `${row.archived ? 'Restaurar' : 'Archivar'} ${row.name}`); archive.addEventListener('click', () => confirm(row, row.archived ? 'restore' : 'archive'));
      actions.append(rename, archive); tr.append(state, actions); fragment.append(tr);
    }
    $('catalog-rows').replaceChildren(fragment);
    $('catalog-table').hidden = !rows.length;
    $('catalog-empty').hidden = !!rows.length;
  }
  async function load(target = page) {
    if (!resource || working) return false;
    readController?.abort();
    readController = new AbortController();
    const requestRevision = ++readRevision, owner = generation;
    const token = getSession()?.token;
    if (!token) return false;
    const valid = () => owner === generation && requestRevision === readRevision && getSession()?.token === token;
    page = target === 'last' ? 1 : target;
    const query = new URLSearchParams({page: String(page), per_page: '10', archived: $('catalog-archived').value});
    if (!isAccount() && $('catalog-filter-kind').value) query.set('kind', $('catalog-filter-kind').value);
    loading = true; lock();
    $('catalog-list').setAttribute('aria-busy', 'true');
    $('catalog-status').textContent = 'Consultando tu listado…';
    $('catalog-page').textContent = '';
    $('catalog-rows').replaceChildren(); $('catalog-table').hidden = true; $('catalog-empty').hidden = true;
    try {
      const {data, meta} = await request(`/${resource}?${query}`, {token, signal: readController.signal, withMeta: true});
      if (!valid()) return false;
      if (!Array.isArray(data) || data.length > 10 || meta.page !== page || meta.per_page !== 10 || !Number.isSafeInteger(meta.total) || meta.total < 0) throw invalid();
      data.forEach(validRow);
      if (new Set(data.map(row => row.id)).size !== data.length) throw invalid();
      pages = Math.max(1, Math.ceil(meta.total / 10));
      if (page > pages || (target === 'last' && pages > 1)) { loading = false; return await load(pages); }
      render(data);
      const label = isAccount() ? (meta.total === 1 ? 'cuenta' : 'cuentas') : (meta.total === 1 ? 'categoría' : 'categorías');
      $('catalog-status').textContent = `${meta.total} ${label} · Lista actualizada.`;
      $('catalog-page').textContent = `Página ${page} de ${pages}`;
      return true;
    } catch (error) {
      if (!valid() || error.code === 'CANCELLED') return false;
      if (error.status === 401) { onUnauthorized(); return false; }
      $('catalog-status').textContent = 'No se pudo cargar el listado. Usá Actualizar lista para reintentar.';
      message(error.status >= 500 ? 'El servicio no está disponible en este momento.' : error.message, 'error');
      return false;
    } finally {
      if (valid()) { loading = false; $('catalog-list').setAttribute('aria-busy', 'false'); lock(); }
    }
  }
  async function mutate(action, row, body) {
    if (working || uncertain || conflict || !getSession()) return;
    const owner = generation, token = getSession().token;
    const valid = () => generation === owner && getSession()?.token === token;
    const creating = action === 'create';
    const path = `/${resource}${creating ? '' : '/' + row.id}`;
    const options = {method: creating ? 'POST' : action === 'archive' ? 'DELETE' : 'PATCH', token,
      headers: creating ? {} : {'X-Expected-Version': row.version}};
    if (action === 'restore') options.body = {archived: false};
    else if (action !== 'archive') options.body = body;
    writeController = new AbortController(); options.signal = writeController.signal;
    working = true; lock(); message('Guardando cambios…'); errors();
    onChanged();
    try {
      const result = await request(path, options);
      if (!valid()) return;
      if (action === 'archive') { if (result.id !== row.id) throw invalid(); }
      else { validRow(result); if (!creating && result.id !== row.id) throw invalid(); }
      $('catalog-dialog').close();
      working = false; uncertain = false;
      $('catalog-uncertain').hidden = true;
      resetEditor();
      const text = {create: 'Creaste', edit: 'Actualizaste', archive: 'Archivaste', restore: 'Restauraste'}[action];
      message(`${text} “${creating ? result.name : action === 'edit' ? result.name : row.name}”.`);
      if (creating) { $('catalog-archived').value = 'false'; $('catalog-filter-kind').value = ''; }
      load(creating ? 'last' : page);
    } catch (error) {
      if (!valid() || error.code === 'CANCELLED') return;
      $('catalog-dialog').close();
      if (error.status === 401) { onUnauthorized(); return; }
      if (error.status === 409 && error.code === 'VERSION_CONFLICT') {
        conflict = {row, action}; $('catalog-conflict').hidden = false;
        message('El recurso cambió. Revisá la versión actual antes de continuar.', 'error');
      } else if (error.status === 404) {
        resetEditor(); message('El recurso ya no está disponible. Actualizá la lista.', 'error');
      } else if (error.status === 0 || error.status >= 500) {
        uncertain = true; $('catalog-uncertain').hidden = false;
        message('El resultado del guardado no está confirmado.', 'error');
      } else { message(error.message, 'error'); errors(error.fields); }
    } finally { if (valid()) { working = false; lock(); } }
  }
  async function reloadConflict() {
    if (working || !conflict || !getSession()) return;
    const selected = conflict, token = getSession().token, owner = generation;
    writeController = new AbortController(); working = true; lock();
    try {
      const row = validRow(await request(`/${resource}/${selected.row.id}`, {token, signal: writeController.signal}));
      if (owner !== generation || getSession()?.token !== token) return;
      if (row.id !== selected.row.id) throw invalid();
      working = false; conflict = null; $('catalog-conflict').hidden = true;
      message('Cargaste la versión actual. Revisá los datos antes de guardar.');
      if (selected.action === 'edit') edit(row);
      else if (row.archived === (selected.action === 'archive')) {
        intent = null; message(`La ${noun()} ya estaba ${row.archived ? 'archivada' : 'activa'}.`); load();
      } else confirm(row, selected.action);
    } catch (error) {
      if (owner !== generation || error.code === 'CANCELLED') return;
      if (error.status === 401) onUnauthorized();
      else if (error.status === 404) { resetEditor(); message('El recurso ya no está disponible.', 'error'); }
      else message(error.message, 'error');
    } finally { if (owner === generation) { working = false; lock(); } }
  }
  function clear() {
    generation++; readRevision++; readController?.abort(); writeController?.abort();
    working = false; loading = false; uncertain = false; resource = null; page = 1; pages = 1;
    $('catalog-dialog').close(); $('catalog-dialog-name').textContent = '';
    $('catalog-rows').replaceChildren(); $('catalog-table').hidden = true; $('catalog-empty').hidden = true;
    $('catalog-status').textContent = ''; $('catalog-page').textContent = '';
    $('catalog-uncertain').hidden = true; $('catalog-list').setAttribute('aria-busy', 'false');
    message(); resetEditor();
  }
  $('catalog-form').addEventListener('submit', event => {
    event.preventDefault();
    if (working || uncertain || conflict) return;
    const name = $('catalog-name').value.trim();
    if (!name || Array.from(name).length > 100 || /[\x00-\x1f\x7f]/.test(name)) {
      errors({name: ['Usá entre 1 y 100 caracteres, sin controles.']}); $('catalog-name').focus(); return;
    }
    const body = {name};
    if (!editor) {
      if (isAccount()) { body.type = $('catalog-type').value; body.currency = $('catalog-currency').value; }
      else body.kind = $('catalog-kind').value;
    }
    mutate(editor ? 'edit' : 'create', editor, body);
  });
  $('catalog-cancel').addEventListener('click', () => { if (!working && !uncertain) { resetEditor(); message(); } });
  $('catalog-dialog-confirm').addEventListener('click', () => { if (intent) mutate(intent.action, intent.row); });
  $('catalog-dialog-cancel').addEventListener('click', () => { intent = null; });
  $('catalog-dialog').addEventListener('cancel', event => { if (working) event.preventDefault(); else intent = null; });
  $('catalog-refresh').addEventListener('click', () => load());
  $('catalog-previous').addEventListener('click', () => { if (page > 1) load(page - 1); });
  $('catalog-next').addEventListener('click', () => { if (page < pages) load(page + 1); });
  for (const id of ['catalog-archived', 'catalog-filter-kind']) $(id).addEventListener('change', () => load(1));
  $('catalog-reload').addEventListener('click', reloadConflict);
  $('catalog-discard').addEventListener('click', () => { if (!working) { resetEditor(); message('Cancelaste la operación.'); load(); } });
  $('catalog-review').addEventListener('click', async () => {
    if (working || !uncertain) return;
    const owner = generation;
    $('catalog-archived').value = 'all'; $('catalog-filter-kind').value = '';
    const loaded = await load('last');
    if (loaded && owner === generation) {
      uncertain = false; $('catalog-uncertain').hidden = true; resetEditor();
      message('Lista actualizada. Revisá el resultado antes de cargar otra operación.');
    }
  });
  return {
    clear,
    canLeave() {
      if (working) message('Esperá a que termine la operación en curso.');
      else if (uncertain) message('Revisá el estado de la operación antes de cambiar de sección.', 'error');
      return !working && !uncertain;
    },
    open(selected) {
      if (!['accounts', 'categories'].includes(selected)) return;
      if (resource !== selected) {
        clear(); resource = selected;
        $('catalog-archived').value = 'false'; $('catalog-filter-kind').value = '';
        $('catalog-title').textContent = isAccount() ? 'Tus cuentas.' : 'Tus categorías.';
        $('catalog-description').textContent = isAccount() ? 'Organizá dónde está tu dinero, sin mezclar monedas.' : 'Dale un lugar a cada ingreso y a cada gasto.';
        $('catalog-caption').textContent = isAccount() ? 'Cuentas propias y sus saldos actuales' : 'Categorías propias';
        $('catalog-empty-description').textContent = `Podés crear una ${noun()} o elegir otros filtros.`;
        for (const id of ['catalog-type-field', 'catalog-currency-field', 'catalog-balance-heading']) $(id).hidden = !isAccount();
        for (const id of ['catalog-kind-field', 'catalog-filter-kind-field']) $(id).hidden = isAccount();
        resetEditor();
      }
      load();
    },
  };
}
