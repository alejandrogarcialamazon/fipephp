import {request, ApiError} from './api.js';
import {formatMoney, minorUnits, share} from './money.js';

const $ = id => document.getElementById(id);
const codes = {ARS: 'Pesos argentinos', USD: 'Dólares estadounidenses'};
const invalidResponse = () => new ApiError('No pudimos interpretar el resumen recibido.', {code: 'INVALID_RESPONSE'});

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1900 || year > 9999) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function monthPeriod(timezone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone: timezone, calendar: 'gregory', numberingSystem: 'latn', year: 'numeric', month: '2-digit'}).formatToParts(now);
  const year = parts.find(part => part.type === 'year').value;
  const month = parts.find(part => part.type === 'month').value;
  const last = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  const period = {from: `${year}-${month}-01`, to: `${year}-${month}-${last}`};
  if (!validDate(period.from) || !validDate(period.to)) throw new Error('INVALID_PERIOD');
  return period;
}

function displayDate(value) { return value.split('-').reverse().join('/'); }
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function moneyElement(tag, value, className) {
  const node = element(tag, undefined, className);
  const groups = formatMoney(value).split('.');
  groups.forEach((group, index) => {
    if (index) node.append(document.createElement('wbr'));
    node.append(document.createTextNode(group + (index < groups.length - 1 ? '.' : '')));
  });
  return node;
}

function validateSummary(data, filters) {
  try {
    if (!data || data.from !== filters.from || data.to !== filters.to || !Array.isArray(data.currencies)) throw invalidResponse();
    const currencies = new Set();
    for (const row of data.currencies) {
      if (!Object.hasOwn(codes, row.currency) || currencies.has(row.currency) || (filters.currency && row.currency !== filters.currency)) throw invalidResponse();
      currencies.add(row.currency);
      const amounts = Object.fromEntries(['opening_balance', 'income', 'expense', 'net', 'closing_balance'].map(key => [key, minorUnits(row[key])]));
      if (amounts.income < 0n || amounts.expense < 0n || amounts.net !== amounts.income - amounts.expense || amounts.closing_balance !== amounts.opening_balance + amounts.net || !Array.isArray(row.categories)) throw invalidResponse();
      const sums = {income: 0n, expense: 0n};
      const ids = new Set();
      for (const category of row.categories) {
        if (typeof category.category_id !== 'string' || !/^[1-9]\d*$/.test(category.category_id) || ids.has(category.category_id) || !['income', 'expense'].includes(category.kind)) throw invalidResponse();
        ids.add(category.category_id);
        const amount = minorUnits(category.total);
        if (amount < 0n) throw invalidResponse();
        sums[category.kind] += amount;
      }
      if (sums.income !== amounts.income || sums.expense !== amounts.expense) throw invalidResponse();
    }
    return data;
  } catch { throw invalidResponse(); }
}

async function categoryNames(options) {
  const names = new Map();
  let pages;
  for (let page = 1; pages === undefined || page <= pages; page++) {
    const {data, meta} = await request(`/categories?archived=all&per_page=100&page=${page}`, {...options, withMeta: true});
    if (!Array.isArray(data) || meta.page !== page || meta.per_page !== 100 || !Number.isSafeInteger(meta.total) || meta.total < 0 || data.length > 100) throw invalidResponse();
    pages ??= Math.max(1, Math.ceil(meta.total / 100));
    if (pages > 2147483647) throw invalidResponse();
    for (const row of data) {
      if (typeof row.id !== 'string' || !/^[1-9]\d*$/.test(row.id) || names.has(row.id) || typeof row.name !== 'string' || !['income', 'expense'].includes(row.kind) || typeof row.archived !== 'boolean') throw invalidResponse();
      names.set(row.id, row);
    }
  }
  return names;
}

function categoryTable(row, kind, names) {
  const scope = element('section', undefined, 'category-scope');
  scope.dataset.kind = kind;
  const label = kind === 'expense' ? 'Gastos por categoría' : 'Ingresos por categoría';
  scope.append(element('h3', label));
  const categories = row.categories.filter(item => item.kind === kind).sort((a, b) => {
    const left = minorUnits(a.total), right = minorUnits(b.total);
    return left > right ? -1 : left < right ? 1 : BigInt(a.category_id) < BigInt(b.category_id) ? -1 : 1;
  });
  if (!categories.length) {
    scope.append(element('p', kind === 'expense' ? 'Sin gastos en este período.' : 'Sin ingresos en este período.', 'category-empty'));
    return scope;
  }
  const table = element('table', undefined, 'category-table');
  table.append(element('caption', `${label} en ${row.currency}`, 'visually-hidden'));
  const head = element('thead');
  const headers = element('tr');
  for (const text of ['Categoría', `Importe (${row.currency})`, 'Proporción']) {
    const th = element('th', text); th.scope = 'col'; headers.append(th);
  }
  head.append(headers);
  table.append(head);
  const body = element('tbody');
  for (const category of categories) {
    const reference = names.get(category.category_id);
    const known = reference?.kind === category.kind;
    const name = known ? reference.name : `Categoría #${category.category_id}`;
    const tr = element('tr');
    tr.dataset.categoryId = category.category_id;
    const heading = element('th', name); heading.scope = 'row';
    if (known && reference.archived) heading.append(element('span', 'Archivada', 'archived-badge'));
    const amount = moneyElement('td', category.total, 'category-amount');
    const percentage = share(category.total, row[kind]);
    const portion = element('td', undefined, 'category-portion');
    const meter = element('meter');
    meter.min = 0; meter.max = 1000;
    meter.setAttribute('value', percentage.value);
    meter.setAttribute('aria-label', `${name}: ${percentage.label} del total de ${kind === 'expense' ? 'gastos' : 'ingresos'}`);
    portion.append(element('span', percentage.label), meter);
    tr.append(heading, amount, portion);
    body.append(tr);
  }
  table.append(body);
  scope.append(table);
  return scope;
}

function currencyCard(row, data, names) {
  const section = element('section', undefined, 'currency-card');
  section.dataset.currency = row.currency;
  section.setAttribute('aria-labelledby', `currency-${row.currency}-title`);
  const header = element('header', undefined, 'currency-heading');
  const identity = element('div');
  const title = element('h2', row.currency); title.id = `currency-${row.currency}-title`;
  identity.append(title, element('p', codes[row.currency]));
  header.append(identity, element('span', `${displayDate(data.from)} al ${displayDate(data.to)}`, 'currency-period'));
  const closing = element('div', undefined, 'closing-balance');
  const balance = moneyElement('p', row.closing_balance, 'balance-amount');
  balance.dataset.field = 'closing_balance';
  closing.append(element('p', 'Saldo al cierre', 'balance-label'), balance, element('p', `Al ${displayDate(data.to)} · ${row.currency}`, 'balance-date'));
  if (minorUnits(row.closing_balance) < 0n) closing.classList.add('negative-balance');
  const metrics = element('dl', undefined, 'balance-metrics');
  for (const [field, label] of [['opening_balance', 'Saldo de apertura'], ['income', 'Ingresos'], ['expense', 'Gastos'], ['net', 'Neto del período']]) {
    const item = element('div'); item.dataset.metric = field;
    const amount = moneyElement('dd', row[field]); amount.dataset.field = field;
    item.append(element('dt', label), amount);
    metrics.append(item);
  }
  const flows = element('div', undefined, 'category-flows');
  flows.append(categoryTable(row, 'expense', names), categoryTable(row, 'income', names));
  section.append(header, closing, metrics, flows);
  return section;
}

export function createDashboard({getSession, onUnauthorized}) {
  let revision = 0;
  let controller;
  let pendingKey = null;
  function clear() {
    revision++;
    controller?.abort();
    controller = null;
    pendingKey = null;
    $('summary-currencies').replaceChildren();
    $('summary-empty').hidden = true;
    $('summary-error').hidden = true;
    $('summary-error-text').textContent = '';
    $('summary-warning').textContent = '';
    $('summary-warning').hidden = true;
    $('summary-status').textContent = '';
    $('summary-output').setAttribute('aria-busy', 'false');
  }
  function fieldErrors(fields = {}) {
    for (const field of ['from', 'to', 'currency']) {
      const input = $(`summary-${field}`);
      const messages = fields[field];
      const text = Array.isArray(messages) ? messages.filter(item => typeof item === 'string').join(' ') : '';
      input.setAttribute('aria-invalid', String(!!text));
      $(`summary-${field}-error`).textContent = text;
      $(`summary-${field}-error`).hidden = !text;
    }
  }
  function filters() {
    const values = Object.fromEntries(new FormData($('summary-form')));
    const errors = {};
    for (const key of ['from', 'to']) if (!validDate(values[key])) errors[key] = ['Elegí una fecha válida entre 1900 y 9999.'];
    if (!Object.keys(errors).length && values.from > values.to) errors.from = ['Desde debe ser anterior o igual a Hasta.'];
    if (values.currency && !Object.hasOwn(codes, values.currency)) errors.currency = ['Elegí ARS, USD o Todas.'];
    fieldErrors(errors);
    if (Object.keys(errors).length) { $(`summary-${Object.keys(errors)[0]}`).focus(); return null; }
    return values;
  }
  async function load() {
    const selected = filters();
    if (!selected) { clear(); return; }
    const query = new URLSearchParams({from: selected.from, to: selected.to});
    if (selected.currency) query.set('currency', selected.currency);
    const key = query.toString();
    if (key === pendingKey) return;
    clear();
    const session = getSession();
    if (!session) return;
    const attempt = revision;
    const token = session.token;
    const valid = () => attempt === revision && getSession()?.token === token;
    controller = new AbortController();
    const options = {token, signal: controller.signal};
    pendingKey = key;
    $('summary-output').setAttribute('aria-busy', 'true');
    $('summary-status').textContent = 'Consultando tu resumen…';
    try {
      const data = validateSummary(await request(`/summary?${query}`, options), selected);
      let names = new Map();
      let incompleteNames = false;
      if (data.currencies.some(row => row.categories.length)) {
        try { names = await categoryNames(options); }
        catch (error) { if (error.status === 401 || error.code === 'CANCELLED') throw error; incompleteNames = true; }
      }
      if (!valid()) return;
      incompleteNames ||= data.currencies.some(row => row.categories.some(item => names.get(item.category_id)?.kind !== item.kind));
      if (incompleteNames) {
        $('summary-warning').textContent = 'Los importes están actualizados. No pudimos cargar todos los nombres de categorías; las referencias faltantes se muestran por su ID. Volvé a aplicar los filtros para reintentar.';
        $('summary-warning').dataset.tone = 'warning';
        $('summary-warning').hidden = false;
      }
      const fragment = document.createDocumentFragment();
      for (const row of data.currencies) fragment.append(currencyCard(row, data, names));
      $('summary-currencies').replaceChildren(fragment);
      $('summary-empty').hidden = data.currencies.length !== 0;
      $('summary-status').textContent = `Del ${displayDate(data.from)} al ${displayDate(data.to)} · ${selected.currency || 'Todas las monedas'} · Consulta actualizada.`;
    } catch (error) {
      if (!valid() || error.code === 'CANCELLED') return;
      if (error.status === 401) { onUnauthorized(); return; }
      fieldErrors(error.fields);
      $('summary-status').textContent = 'No se pudo consultar el resumen.';
      $('summary-error-text').textContent = error.status >= 500 ? 'El servicio no está disponible en este momento. Intentá de nuevo más tarde.' : error.message;
      $('summary-error').hidden = false;
    } finally {
      if (valid()) { pendingKey = null; $('summary-output').setAttribute('aria-busy', 'false'); }
    }
  }
  $('summary-form').addEventListener('submit', event => { event.preventDefault(); load(); });
  $('summary-retry').addEventListener('click', load);
  $('summary-form').addEventListener('input', () => {
    clear();
    fieldErrors();
    $('summary-status').textContent = 'Aplicá los filtros para consultar este período.';
  });
  return {
    clear,
    refresh: load,
    start(timezone) {
      clear();
      fieldErrors();
      $('summary-currency').value = '';
      try {
        const period = monthPeriod(timezone);
        $('summary-from').value = period.from;
        $('summary-to').value = period.to;
        load();
      } catch {
        $('summary-from').value = '';
        $('summary-to').value = '';
        $('summary-status').textContent = 'Elegí un período y aplicá los filtros para consultar tu resumen.';
      }
    },
  };
}
