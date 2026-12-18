import {chromium} from 'playwright';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';

const base = process.argv[2], prefix = process.env.WEB_TEST_PREFIX;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base || '') || !/^auth_[a-f0-9]{32}_$/.test(prefix || '') || process.env.AUTH_TEST_MODE !== '1') throw new Error('Usar run_database_checks.py --web-tests y su base desechable.');
let checks = 0;
function check(condition, text) { checks++; if (!condition) throw new Error(text); }
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath: process.env.CHROME_BIN} : {channel: 'chrome'});
const context = await browser.newContext({viewport: {width: 1440, height: 1100}, reducedMotion: 'reduce', locale: 'es-AR'});
const page = await context.newPage(), errors = [], writes = [];
page.on('pageerror', () => errors.push('JS'));
page.on('console', value => { if (value.type() === 'error' && /Content Security Policy|Refused to/.test(value.text())) errors.push('CSP'); });
page.on('request', req => { if (/\/api\/v1\/transactions\/\d+$/.test(req.url()) && ['PATCH', 'DELETE'].includes(req.method())) writes.push({method: req.method(), version: req.headers()['x-expected-version'], key: req.headers()['idempotency-key'], body: req.postData()}); });
const email = prefix + 'actions@example.invalid', otherEmail = prefix + 'actions_other@example.invalid', password = 'contraseña-edición-2026';
let token, otherToken;
async function api(path, {method = 'GET', body, auth = token, status = 200, headers = {}} = {}) {
  const response = await context.request.fetch(base + '/api/v1' + path, {method, ...(body === undefined ? {} : {data: body}), headers: {...headers, ...(auth ? {Authorization: `Bearer ${auth}`} : {})}});
  if (response.status() !== status) throw new Error(`Fixture falló: ${method} ${path.split('?')[0]} (${response.status()}).`);
  return (await response.json()).data;
}
async function move(kind, account, category, amount, date = '2026-11-10', destination, auth = token) {
  return api('/transactions', {method: 'POST', status: 201, auth, headers: {'Idempotency-Key': randomUUID()}, body: {kind, account_id: account.id, currency: account.currency, amount, occurred_on: date, description: labels[kind], ...(kind === 'transfer' ? {destination_account_id: destination.id} : {category_id: category.id})}});
}
const labels = {income: 'Sueldo', expense: 'Compra', transfer: 'Mover a reserva'};
const row = id => page.locator(`#movement-rows tr[data-id="${id}"]`);
async function ready() {
  await page.waitForFunction(() => document.querySelector('#movement-status').textContent.includes('Listado actualizado.') && document.querySelector('#movement-list').getAttribute('aria-busy') === 'false' && document.querySelector('#movement-form').getAttribute('aria-busy') === 'false');
  check(true, 'Historial listo.');
}
async function editorReady() {
  await page.waitForFunction(() => document.querySelector('#movement-form-title').textContent === 'Editar movimiento' && document.querySelector('#movement-form').getAttribute('aria-busy') === 'false' && !document.querySelector('#movement-save').disabled);
  check(true, 'Editor listo.');
}
async function edit(id) { await row(id).locator('[data-action="edit"]').click(); await editorReady(); }
async function refresh() { await page.locator('#movement-refresh').click(); await ready(); }
async function save(id) {
  const before = writes.length;
  const reply = page.waitForResponse(res => res.url() === `${base}/api/v1/transactions/${id}` && res.request().method() === 'PATCH');
  await page.locator('#movement-form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  check((await reply).status() === 200, 'No guardó la edición.');
  await page.waitForFunction(() => document.querySelector('#movement-message').textContent.startsWith('Cambios guardados.'));
  await ready(); check(writes.length === before + 1, 'La edición duplicó el PATCH.');
}
async function askDelete(id) { await row(id).locator('[data-action="delete"]').click(); await page.locator('#movement-delete-dialog').waitFor({state: 'visible'}); }
async function confirmDelete() { await page.locator('#movement-delete-confirm').click(); await page.locator('#movement-delete-dialog').waitFor({state: 'hidden'}); }
async function login(address) {
  await page.locator('#login-email').fill(address); await page.locator('#login-password').fill(password); await page.locator('#login-submit').click();
  await page.locator('#account').waitFor({state: 'visible'}); await page.locator('#nav-movements').click(); await ready();
}
async function summary(from = '2026-11-01', to = '2026-11-30') { return (await api(`/summary?from=${from}&to=${to}&currency=ARS`)).currencies[0]; }
async function balance(account) { return (await api(`/accounts/${account.id}`)).balance; }
async function screenshot(name) {
  if (process.env.WEB_SCREENSHOTS === '1') {
    await mkdir('.artifacts', {recursive: true});
    const modal = await page.locator('#movement-delete-dialog').isVisible();
    if (!modal) await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({path: `.artifacts/${name}.png`, fullPage: !modal});
  }
}
try {
  for (const address of [email, otherEmail]) await api('/auth/register', {method: 'POST', auth: null, status: 201, body: {name: 'Álex Pérez', email: address, password}});
  token = (await api('/auth/login', {method: 'POST', auth: null, body: {email, password}})).token;
  otherToken = (await api('/auth/login', {method: 'POST', auth: null, body: {email: otherEmail, password}})).token;
  const accounts = [];
  for (const [name, currency] of [['Banco', 'ARS'], ['Billetera', 'ARS'], ['Reserva', 'ARS'], ['Dólares', 'USD']]) accounts.push(await api('/accounts', {method: 'POST', status: 201, body: {name, currency, type: 'bank'}}));
  const [bank, wallet, reserve, dollars] = accounts;
  const food = await api('/categories', {method: 'POST', status: 201, body: {name: 'Comida', kind: 'expense'}});
  const travel = await api('/categories', {method: 'POST', status: 201, body: {name: 'Viajes', kind: 'expense'}});
  const salaryCategory = await api('/categories', {method: 'POST', status: 201, body: {name: 'Trabajo', kind: 'income'}});
  const salary = await move('income', bank, salaryCategory, '1000.20', '2026-11-01');
  const expense = await move('expense', bank, food, '100.05');
  const transfer = await move('transfer', bank, null, '50.01', '2026-11-12', wallet);
  const foreignAccount = await api('/accounts', {method: 'POST', status: 201, auth: otherToken, body: {name: 'Cuenta ajena', currency: 'ARS', type: 'cash'}});
  const foreignCategory = await api('/categories', {method: 'POST', status: 201, auth: otherToken, body: {name: 'Categoría ajena', kind: 'expense'}});
  const foreignMovement = await move('expense', foreignAccount, foreignCategory, '3.33', '2026-11-10', null, otherToken);
  await page.goto(base + '/app/'); await page.locator('#auth').waitFor({state: 'visible'}); await login(email);
  check(await row(foreignMovement.id).count() === 0, 'Se muestra un movimiento ajeno.');
  await edit(expense.id);
  check(await page.locator('#movement-kind').isDisabled() && await page.locator('#movement-currency').textContent() === '(ARS)', 'La edición no conserva tipo/moneda.');
  check(await page.locator(`#movement-account_id option[value="${dollars.id}"]`).count() === 0, 'Ofrece cuentas de otra moneda al editar.');
  const beforeInvalid = writes.length;
  await page.locator('#movement-amount').fill('1.001'); await page.locator('#movement-save').click();
  check(await page.locator('#movement-amount-error').isVisible() && writes.length === beforeInvalid, 'La edición redondeó una tercera posición.');
  await page.locator('#movement-account_id').selectOption(reserve.id); await page.locator('#movement-category_id').selectOption(travel.id);
  await page.locator('#movement-amount').fill('120,10'); await page.locator('#movement-occurred_on').fill('2026-11-11'); await page.locator('#movement-description').fill('Compra corregida\n sin redondeo');
  await screenshot('editar-movimiento-escritorio');
  for (const width of [320, 390, 768, 1440]) { await page.setViewportSize({width, height: 1000}); check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Editor con desborde horizontal.'); if (width === 390) await screenshot('editar-movimiento-movil'); }
  await save(expense.id);
  const patch = JSON.parse(writes.at(-1).body);
  check(!Object.hasOwn(patch, 'kind') && !Object.hasOwn(patch, 'currency') && patch.amount === '120.10' && writes.at(-1).version === expense.version, 'PATCH incumple tipos/campos/versiones.');
  check(await balance(bank) === '950.19' && await balance(reserve) === '-120.10', 'No revirtió la cuenta anterior al editar.');
  check((await summary()).expense === '120.10', 'El resumen no recalcula gastos.');
  await edit(expense.id); await page.locator('#movement-amount').fill('9007199254740993,01'); await save(expense.id);
  check(await balance(reserve) === '-9007199254740993.01', 'La edición grande perdió centavos.');
  await edit(expense.id); await page.locator('#movement-amount').fill('120,10'); await page.locator('#movement-occurred_on').fill('2026-12-01'); await save(expense.id);
  check((await summary()).expense === '0.00' && (await summary('2026-12-01', '2026-12-31')).expense === '120.10', 'La edición de fecha no cambia el período del gasto.');
  await edit(expense.id); await page.locator('#movement-occurred_on').fill('2026-11-11'); await save(expense.id);
  await edit(salary.id); await page.locator('#movement-description').fill('Sueldo confirmado'); await save(salary.id);
  check((await api(`/transactions/${salary.id}`)).kind === 'income', 'La edición de ingreso cambió el tipo.');
  await edit(transfer.id); await page.locator('#movement-destination_account_id').selectOption(reserve.id); await page.locator('#movement-amount').fill('75,02'); await save(transfer.id);
  check(await balance(bank) === '925.18' && await balance(wallet) === '0.00' && await balance(reserve) === '-45.08', 'No revirtió/actualizó ambas patas de la transferencia.');
  check((await summary()).net === '880.10', 'Editar transferencia cambió los flujos.');
  await askDelete(transfer.id); await screenshot('confirmar-baja-movimiento'); await page.locator('#movement-delete-cancel').click();
  check((await api(`/transactions/${transfer.id}`)).id === transfer.id, 'Cancelar dio de baja el movimiento.');
  await askDelete(transfer.id); await page.keyboard.press('Escape');
  check(await page.locator('#movement-delete-dialog').isHidden(), 'Escape no cancela el dialog.');
  await askDelete(transfer.id);
  const currentTransfer = await api(`/transactions/${transfer.id}`);
  await api(`/transactions/${transfer.id}`, {method: 'PATCH', headers: {'X-Expected-Version': currentTransfer.version}, body: {description: 'Transferencia actualizada afuera'}});
  await confirmDelete(); await page.locator('#movement-conflict').waitFor({state: 'visible'});
  check(await balance(bank) === '925.18', 'DELETE obsoleto alteró el saldo.');
  await page.locator('#movement-reload-current').click(); await page.locator('#movement-delete-dialog').waitFor({state: 'visible'});
  check(await page.locator('#movement-delete-description').textContent() === 'Transferencia actualizada afuera', 'No revisa el movimiento actual antes de la baja.');
  await page.locator('#movement-delete-cancel').click(); await ready();
  await edit(expense.id); await page.locator('#movement-description').fill('Mi borrador');
  const currentExpense = await api(`/transactions/${expense.id}`);
  await api(`/transactions/${expense.id}`, {method: 'PATCH', headers: {'X-Expected-Version': currentExpense.version}, body: {amount: '130.10'}});
  await page.locator('#movement-save').click(); await page.locator('#movement-conflict').waitFor({state: 'visible'});
  check(await page.locator('#movement-save').isDisabled() && (await api(`/transactions/${expense.id}`)).amount === '130.10', 'PATCH obsoleto sobrescribe datos.');
  await page.locator('#movement-reload-current').click(); await editorReady();
  check(await page.locator('#movement-amount').inputValue() === '130.10', 'No reemplaza el borrador con la versión actual.');
  await page.locator('#movement-amount').fill('120,10'); await save(expense.id);
  await edit(expense.id); await page.locator('#movement-description').fill('Descartar borrador');
  const beforeDiscard = await api(`/transactions/${expense.id}`);
  await api(`/transactions/${expense.id}`, {method: 'PATCH', headers: {'X-Expected-Version': beforeDiscard.version}, body: {description: 'Cambio externo'}});
  await page.locator('#movement-save').click(); await page.locator('#movement-conflict').waitFor({state: 'visible'});
  const discardedCount = writes.length; await page.locator('#movement-discard-action').click(); await ready();
  check(writes.length === discardedCount && await page.locator('#movement-cancel-edit').isHidden(), 'Cancelar conflicto volvió a escribir.');
  for (const [resource, item] of [['accounts', reserve], ['categories', travel]]) await api(`/${resource}/${item.id}`, {method: 'PATCH', headers: {'X-Expected-Version': item.version}, body: {archived: true}});
  await edit(expense.id);
  check(await page.locator('#movement-account_id').inputValue() === reserve.id && await page.locator('#movement-category_id').inputValue() === travel.id, 'Se perdió una referencia histórica archivada al editar.');
  const archivedWrites = writes.length; await page.locator('#movement-save').click();
  check(await page.locator('#movement-account_id-error').isVisible() && await page.locator('#movement-category_id-error').isVisible() && writes.length === archivedWrites, 'Edita con referencias archivadas sin corregir.');
  await page.locator('#movement-account_id').selectOption(bank.id); await page.locator('#movement-category_id').selectOption(food.id); await save(expense.id);
  check(await balance(reserve) === '75.02' && await balance(bank) === '805.08', 'Sustituir referencias no revirtió su saldo anterior.');
  await askDelete(transfer.id); await confirmDelete(); await ready();
  check(await balance(bank) === '880.10' && await balance(reserve) === '0.00', 'Baja con destino archivado no revierte ambas patas.');
  check(writes.at(-1).method === 'DELETE' && writes.at(-1).body === null, 'DELETE envió cuerpo.');
  await api(`/transactions/${transfer.id}`, {status: 404});
  // PATCH confirmado y respuesta perdida: resolver solo con GET, sin reescritura.
  const expensePath = new RegExp(`/api/v1/transactions/${expense.id}$`);
  await edit(expense.id); await page.locator('#movement-amount').fill('135,15');
  await page.route(expensePath, async route => { if (route.request().method() !== 'PATCH') { await route.continue(); return; } await route.fetch(); await route.abort(); });
  await page.locator('#movement-save').click(); await page.locator('#movement-uncertain').waitFor({state: 'visible'});
  check(await page.locator('#movement-save').isDisabled(), 'Un PATCH incierto permite reenvío.');
  const uncertainCount = writes.length; await page.unroute(expensePath); await page.locator('#movement-check-current').click(); await editorReady(); await ready();
  check(writes.length === uncertainCount && await page.locator('#movement-amount').inputValue() === '135.15', 'Consultar estado repitió el PATCH o ignoró la confirmación.');
  check(await balance(bank) === '865.05', 'La respuesta perdida duplicó el efecto del gasto.');
  await page.locator('#movement-cancel-edit').click();
  const failure = {data: null, error: {code: 'UNAVAILABLE', message: 'No disponible.', fields: {}}, meta: {request_id: 'a'.repeat(32)}};
  await edit(expense.id); await page.locator('#movement-amount').fill('140');
  await page.route(expensePath, route => route.request().method() === 'PATCH' ? route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify(failure)}) : route.continue());
  await page.locator('#movement-save').click(); await page.locator('#movement-uncertain').waitFor({state: 'visible'}); await page.unroute(expensePath);
  const noCommitCount = writes.length; await page.locator('#movement-check-current').click(); await editorReady(); await ready();
  check(writes.length === noCommitCount && await page.locator('#movement-amount').inputValue() === '135.15', 'Un 503 recuperó el borrador en vez del estado actual.');
  await page.locator('#movement-amount').fill('140'); await save(expense.id);
  // DELETE confirmado con respuesta perdida; GET 404 resuelve sin otra baja.
  const removable = await move('expense', bank, food, '10.01', '2026-11-20'); await refresh();
  const removablePath = new RegExp(`/api/v1/transactions/${removable.id}$`);
  await page.route(removablePath, async route => { if (route.request().method() !== 'DELETE') { await route.continue(); return; } await route.fetch(); await route.abort(); });
  await askDelete(removable.id); await confirmDelete(); await page.locator('#movement-uncertain').waitFor({state: 'visible'}); await page.unroute(removablePath);
  const deletedCount = writes.length; await page.locator('#movement-check-current').click(); await page.locator('#movement-uncertain').waitFor({state: 'hidden'}); await ready();
  check(writes.length === deletedCount && await row(removable.id).count() === 0 && await balance(bank) === '860.20', 'Resolver una baja incierta volvió a borrar o alteró el saldo.');
  const notRemoved = await move('expense', bank, food, '2.02', '2026-11-20'); await refresh();
  const notRemovedPath = new RegExp(`/api/v1/transactions/${notRemoved.id}$`);
  await page.route(notRemovedPath, route => route.request().method() === 'DELETE' ? route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify(failure)}) : route.continue());
  await askDelete(notRemoved.id); await confirmDelete(); await page.locator('#movement-uncertain').waitFor({state: 'visible'}); await page.unroute(notRemovedPath);
  const stillExistsCount = writes.length; await page.locator('#movement-check-current').click(); await page.locator('#movement-delete-dialog').waitFor({state: 'visible'});
  check(writes.length === stillExistsCount && (await api(`/transactions/${notRemoved.id}`)).id === notRemoved.id, 'GET repitió automáticamente la baja.');
  await page.locator('#movement-delete-confirm').click(); await page.locator('#movement-delete-dialog').waitFor({state: 'hidden'}); await ready();
  const externallyRemoved = await move('expense', bank, food, '0.01', '2026-11-21'); await refresh();
  await api(`/transactions/${externallyRemoved.id}`, {method: 'DELETE', headers: {'X-Expected-Version': externallyRemoved.version}});
  await row(externallyRemoved.id).locator('[data-action="edit"]').click(); await ready();
  check(await row(externallyRemoved.id).count() === 0 && (await page.locator('#movement-message').textContent()).includes('ya no está disponible'), '404 al editar dejó un editor obsoleto.');
  const paged = await api('/categories', {method: 'POST', status: 201, body: {name: 'Páginas', kind: 'expense'}});
  for (let i = 0; i < 11; i++) await move('expense', bank, paged, '0.01', '2026-11-25');
  await page.locator('#movement-references').click(); await page.waitForFunction(() => !document.querySelector('#movement-save').disabled);
  await page.locator('#movement-filter-category_id').selectOption(paged.id); await page.locator('#movement-apply').click(); await ready();
  await page.locator('#movement-next').click(); await ready();
  const lastId = await page.locator('#movement-rows tr').getAttribute('data-id');
  await askDelete(lastId); await confirmDelete(); await ready();
  check(await page.locator('#movement-page').textContent() === 'Página 1 de 1' && await page.locator('#movement-rows tr').count() === 10, 'Baja en última página no ajusta la paginación conservando filtros.');
  await page.locator('#movement-reset').click(); await ready();
  await page.locator('#nav-dashboard').click(); await page.waitForFunction(() => document.querySelector('#summary-status').textContent.includes('Consulta actualizada.'));
  check((await page.locator('.currency-card[data-currency="ARS"]').textContent()).includes('860,10'), 'Resumen conservó un saldo anterior a las ediciones/bajas.');
  await page.locator('#nav-movements').click(); await ready();
  // Traer el gasto principal mediante su categoría para que no quede fuera de página.
  await page.locator('#movement-filter-category_id').selectOption(food.id); await page.locator('#movement-apply').click(); await ready(); await edit(expense.id);
  const hostile = '<img src=x onerror=alert(1)>'; await page.locator('#movement-description').fill(hostile); await save(expense.id);
  check(await row(expense.id).locator('img').count() === 0 && await row(expense.id).locator('.movement-description').textContent() === hostile, 'La edición interpretó descripción como HTML.');
  let release, enter, complete;
  const hold = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { enter = resolve; }), done = new Promise(resolve => { complete = resolve; });
  await edit(expense.id); await page.locator('#movement-description').fill('Actualización tardía');
  await page.route(expensePath, async route => { if (route.request().method() !== 'PATCH') { await route.continue(); return; } const response = await route.fetch(); enter(); await hold; try { await route.fulfill({response}); } catch {} complete(); });
  await page.locator('#movement-save').click(); await started; await page.locator('#logout').click(); await page.locator('#auth').waitFor({state: 'visible'}); release(); await done; await page.unroute(expensePath);
  check(await page.locator('#movement-edit-info').textContent() === '' && await page.locator('#movement-description').inputValue() === '', 'Logout conservó el borrador.');
  await login(otherEmail); check(await page.locator('#movement-rows tr').count() === 1 && await row(foreignMovement.id).count() === 1, 'Una respuesta tardía contaminó otra sesión.');
  await edit(foreignMovement.id); await page.locator('#movement-description').fill('Sesión vencida');
  const browserToken = await page.evaluate(() => JSON.parse(sessionStorage.getItem('fipephp.session.v1')).token);
  await api('/auth/logout', {method: 'POST', auth: browserToken}); await page.locator('#movement-save').click(); await page.locator('#auth').waitFor({state: 'visible'});
  check(await page.locator('#movement-rows tr').count() === 0 && await page.locator('#movement-delete-description').textContent() === '', '401 no limpió editor/dialog/historial.');
  check(writes.every(item => /^[1-9]\d*$/.test(item.version || '') && item.key === undefined), 'Una edición/baja perdió versión o usó idempotencia de creación.');
  check(errors.length === 0, 'Hubo errores JavaScript o violaciones CSP.');
  console.log(`OK edición/baja Chrome: ${checks} comprobaciones; versiones, saldos, archivo, incertidumbre sin reescrituras, filtros, sesiones y responsive.`);
} finally { await context.close(); await browser.close(); }
