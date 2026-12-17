import {chromium} from 'playwright';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';

const base = process.argv[2], prefix = process.env.WEB_TEST_PREFIX;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base || '') || !/^auth_[a-f0-9]{32}_$/.test(prefix || '') || process.env.AUTH_TEST_MODE !== '1') throw new Error('Usar run_database_checks.py --web-tests y su base desechable.');
let checks = 0;
function check(condition, message) { checks++; if (!condition) throw new Error(message); }
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath: process.env.CHROME_BIN} : {channel: 'chrome'});
const context = await browser.newContext({viewport: {width: 1440, height: 1100}, reducedMotion: 'reduce', locale: 'es-AR'});
const page = await context.newPage();
const errors = [];
page.on('pageerror', () => errors.push('JS'));
page.on('console', value => { if (value.type() === 'error' && /Content Security Policy|Refused to/.test(value.text())) errors.push('CSP'); });
const email = prefix + 'catalog@example.invalid', otherEmail = prefix + 'catalog_other@example.invalid';
const password = 'contraseña-catálogo-2026';
let token, otherToken;
const mutations = [];
page.on('request', req => {
  if (/\/api\/v1\/(accounts|categories)\/\d+$/.test(req.url()) && ['PATCH', 'DELETE'].includes(req.method())) mutations.push({method: req.method(), version: req.headers()['x-expected-version'], body: req.postData()});
});
async function api(path, {method = 'GET', body, auth = token, status = 200, headers = {}} = {}) {
  const response = await context.request.fetch(base + '/api/v1' + path, {method,
    ...(body === undefined ? {} : {data: body}), headers: {...headers, ...(auth ? {Authorization: `Bearer ${auth}`} : {})}});
  if (response.status() !== status) throw new Error(`Fixture falló: ${method} ${path.split('?')[0]} (${response.status()}).`);
  return (await response.json()).data;
}
async function login(address) {
  await page.locator('#login-email').fill(address); await page.locator('#login-password').fill(password); await page.locator('#login-submit').click();
  await page.locator('#account').waitFor({state: 'visible'});
}
async function ready() {
  await page.waitForFunction(() => document.querySelector('#catalog-status').textContent.includes('Lista actualizada.') && document.querySelector('#catalog-list').getAttribute('aria-busy') === 'false' && document.querySelector('#catalog-form').getAttribute('aria-busy') === 'false');
  check(true, 'Listado listo.');
}
async function open(resource) { await page.locator(`#nav-${resource}`).click(); await ready(); }
async function create(resource, name, details = {}) {
  await page.locator('#catalog-name').fill(name);
  for (const [field, value] of Object.entries(details)) await page.locator(`#catalog-${field}`).selectOption(value);
  const response = page.waitForResponse(res => res.url() === base + '/api/v1/' + resource && res.request().method() === 'POST');
  let calls = 0;
  const count = req => { if (req.url() === base + '/api/v1/' + resource && req.method() === 'POST') calls++; };
  page.on('request', count);
  await page.locator('#catalog-form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  const result = await response;
  check(result.status() === 201, 'No se creó el recurso desde la web.');
  await page.waitForFunction(() => document.querySelector('#catalog-message').textContent.startsWith('Creaste'));
  await ready();
  page.off('request', count);
  check(calls === 1, 'El formulario duplicó un POST.');
  return (await result.json()).data;
}
const row = id => page.locator(`#catalog-rows tr[data-id="${id}"]`);
async function action(id, verb) { await row(id).locator(`[data-action="${verb}"]`).click(); }
async function confirm() { await page.locator('#catalog-dialog-confirm').click(); await page.locator('#catalog-dialog').waitFor({state: 'hidden'}); }
async function screenshot(name) {
  if (process.env.WEB_SCREENSHOTS === '1') { await mkdir('.artifacts', {recursive: true}); await page.screenshot({path: `.artifacts/${name}.png`, fullPage: true}); }
}
try {
  for (const [address, name] of [[email, 'Álex Pérez'], [otherEmail, 'Otra persona']]) await api('/auth/register', {method: 'POST', auth: null, status: 201, body: {name, email: address, password}});
  token = (await api('/auth/login', {method: 'POST', auth: null, body: {email, password}})).token;
  otherToken = (await api('/auth/login', {method: 'POST', auth: null, body: {email: otherEmail, password}})).token;
  await api('/accounts', {method: 'POST', auth: otherToken, status: 201, body: {name: 'Cuenta ajena', type: 'bank', currency: 'ARS'}});
  await page.goto(base + '/app/'); await page.locator('#auth').waitFor({state: 'visible'}); await login(email);
  await open('accounts');
  check(await page.locator('#catalog-empty').isVisible(), 'Usuario nuevo no tiene listado vacío.');
  check(!(await page.locator('#catalog-panel').textContent()).includes('Cuenta ajena'), 'Se mostró una cuenta ajena.');
  await page.locator('#catalog-save').click();
  check(await page.locator('#catalog-name').getAttribute('aria-invalid') === 'true', 'No valida el nombre vacío.');
  await page.locator('#catalog-name').fill('🔐'.repeat(101)); await page.locator('#catalog-save').click();
  check(await page.locator('#catalog-name-error').isVisible(), 'No valida el límite Unicode.');
  const bank = await create('accounts', 'Banco principal', {type: 'bank', currency: 'ARS'});
  const wallet = await create('accounts', 'Ahorro en dólares', {type: 'wallet', currency: 'USD'});
  check((await row(wallet.id).textContent()).includes('0,00 USD'), 'Saldo/moneda inicial incorrectos.');
  await action(bank.id, 'edit');
  check(await page.locator('#catalog-type').isDisabled() && await page.locator('#catalog-currency').isDisabled(), 'Permite editar tipo o moneda de cuenta.');
  await page.locator('#catalog-name').fill('Banco editado'); await page.locator('#catalog-save').click(); await ready();
  await page.waitForFunction(() => document.querySelector('#catalog-message').textContent.startsWith('Actualizaste'));
  check((await api(`/accounts/${bank.id}`)).name === 'Banco editado', 'La edición no se guardó.');
  check(mutations.at(-1).version === bank.version && mutations.at(-1).body === JSON.stringify({name: 'Banco editado'}), 'PATCH no conserva el contrato de versión/campos.');
  // Una escritura externa vuelve obsoleta la versión que leyó la tabla.
  await action(bank.id, 'edit'); await page.locator('#catalog-name').fill('Borrador viejo');
  const current = await api(`/accounts/${bank.id}`);
  await api(`/accounts/${bank.id}`, {method: 'PATCH', headers: {'X-Expected-Version': current.version}, body: {name: 'Cambio desde otra sesión'}});
  await page.locator('#catalog-save').click(); await page.locator('#catalog-conflict').waitFor({state: 'visible'});
  check(await page.locator('#catalog-save').isDisabled(), 'Un conflicto permite sobrescribir sin releer.');
  check((await api(`/accounts/${bank.id}`)).name === 'Cambio desde otra sesión', 'El borrador pisó una versión más nueva.');
  await page.locator('#catalog-reload').click();
  await page.waitForFunction(() => document.querySelector('#catalog-name').value === 'Cambio desde otra sesión');
  await page.locator('#catalog-name').fill('Banco principal'); await page.locator('#catalog-save').click(); await ready();
  await action(bank.id, 'archive'); await page.locator('#catalog-dialog-cancel').click();
  check(!(await api(`/accounts/${bank.id}`)).archived, 'Cancelar archivó la cuenta.');
  await action(bank.id, 'archive');
  const beforeArchive = await api(`/accounts/${bank.id}`);
  await api(`/accounts/${bank.id}`, {method: 'PATCH', headers: {'X-Expected-Version': beforeArchive.version}, body: {name: 'Banco compartido'}});
  await confirm(); await page.locator('#catalog-conflict').waitFor({state: 'visible'});
  check(!(await api(`/accounts/${bank.id}`)).archived, 'DELETE sobrescribió una versión más nueva.');
  await page.locator('#catalog-reload').click(); await page.locator('#catalog-dialog').waitFor({state: 'visible'});
  check(await page.locator('#catalog-dialog-name').textContent() === 'Banco compartido', 'No revisó la versión nueva antes de archivar.');
  await confirm(); await ready();
  check((await api(`/accounts/${bank.id}`)).archived && await row(bank.id).count() === 0, 'Archivo no actualizó cuenta/filtro.');
  check(mutations.at(-1).method === 'DELETE' && mutations.at(-1).body === null, 'DELETE envió un cuerpo.');
  await page.locator('#catalog-archived').selectOption('true'); await ready();
  check(await row(bank.id).count() === 1, 'El filtro de archivadas perdió la cuenta.');
  await action(bank.id, 'restore'); await confirm(); await ready();
  check(!(await api(`/accounts/${bank.id}`)).archived && await page.locator('#catalog-empty').isVisible(), 'Restauración incorrecta.');
  check(mutations.at(-1).body === JSON.stringify({archived: false}), 'Restauración no usa booleano JSON.');
  await page.locator('#catalog-archived').selectOption('all'); await ready();
  for (let i = 0; i < 11; i++) await api('/accounts', {method: 'POST', status: 201, body: {name: `Cuenta ${i}`, type: 'cash', currency: 'ARS'}});
  await page.locator('#catalog-refresh').click(); await ready();
  check(await page.locator('#catalog-rows tr').count() === 10, 'Primera página no usa límite real.');
  await page.locator('#catalog-next').click(); await ready();
  check(await page.locator('#catalog-rows tr').count() === 3 && await page.locator('#catalog-next').isDisabled(), 'Segunda página incorrecta.');
  await page.locator('#catalog-previous').click(); await ready();
  await screenshot('cuentas-escritorio');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({width, height: 1000});
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Desborde horizontal en cuentas.');
    if (width === 390) {
      const heading = await row(bank.id).locator('th').boundingBox(), card = await row(bank.id).boundingBox();
      check(heading.width > card.width * 0.8, 'El nombre quedó restringido a una columna estrecha en móvil.');
      await screenshot('cuentas-movil');
    }
  }
  await open('categories');
  const food = await create('categories', 'Alimentación', {kind: 'expense'});
  await page.locator('#catalog-name').fill('alimentación'); await page.locator('#catalog-save').click();
  await page.waitForFunction(() => document.querySelector('#catalog-name-error').textContent.includes('duplicado'));
  check(await page.locator('#catalog-name').getAttribute('aria-invalid') === 'true', 'Duplicado no tiene error por campo.');
  const income = await create('categories', 'Alimentación', {kind: 'income'});
  await page.locator('#catalog-filter-kind').selectOption('income'); await ready();
  check(await page.locator('#catalog-rows tr').count() === 1 && await row(income.id).count() === 1, 'El filtro de tipo mezcla categorías.');
  await action(income.id, 'edit');
  check(await page.locator('#catalog-kind').isDisabled(), 'Permite cambiar tipo de categoría.');
  await page.locator('#catalog-name').fill('Trabajo'); await page.locator('#catalog-save').click(); await ready();
  const hundred = '🌿'.repeat(100);
  const unicode = await create('categories', hundred, {kind: 'expense'});
  check((await api('/categories?per_page=100')) .some(item => item.name === hundred), 'Se truncó un nombre Unicode válido.');
  await action(unicode.id, 'edit'); await page.locator('#catalog-name').fill('Compras'); await page.locator('#catalog-save').click(); await ready();
  await page.locator('#catalog-filter-kind').selectOption('expense'); await ready();
  await action(food.id, 'archive'); await confirm(); await ready();
  const duplicate = await create('categories', 'Alimentación', {kind: 'expense'});
  await page.locator('#catalog-archived').selectOption('true'); await ready();
  await action(food.id, 'restore'); await confirm();
  await page.waitForFunction(() => document.querySelector('#catalog-message').textContent.includes('nombre y tipo'));
  check((await api(`/categories/${food.id}`)).archived, 'Restauración duplicada ignoró la restricción del servidor.');
  await action(food.id, 'edit'); await page.locator('#catalog-name').fill('Comida histórica'); await page.locator('#catalog-save').click(); await ready();
  await action(food.id, 'restore'); await confirm(); await ready();
  check(!(await api(`/categories/${food.id}`)).archived, 'No restauró después de resolver el duplicado.');
  await page.locator('#catalog-archived').selectOption('all'); await ready();
  const hostile = '<img src=x onerror=alert(1)>';
  await action(duplicate.id, 'edit'); await page.locator('#catalog-name').fill(hostile); await page.locator('#catalog-save').click(); await ready();
  check((await row(duplicate.id).locator('th').textContent()) === hostile && await row(duplicate.id).locator('img').count() === 0, 'Nombre de categoría interpretado como HTML.');
  await action(duplicate.id, 'edit'); await page.locator('#catalog-name').fill('Viajes'); await page.locator('#catalog-save').click(); await ready();
  // Dinero real en dos movimientos: el saldo agregado supera el entero seguro.
  for (let i = 0; i < 2; i++) await api('/transactions', {method: 'POST', status: 201, headers: {'Idempotency-Key': randomUUID()}, body: {kind: 'income', account_id: bank.id, category_id: income.id, currency: 'ARS', amount: '99999999999999999.99', occurred_on: '2026-11-05'}});
  await open('accounts');
  check((await row(bank.id).textContent()).includes('199.999.999.999.999.999,98 ARS'), 'Saldo grande perdió centavos.');
  await action(bank.id, 'archive'); await confirm(); await ready();
  check((await api(`/accounts/${bank.id}`)).balance === '199999999999999999.98', 'Archivar alteró el saldo.');
  await page.locator('#nav-dashboard').click();
  await page.waitForFunction(() => document.querySelector('#summary-status').textContent.includes('Consulta actualizada.'));
  check(await page.locator('.currency-card[data-currency="ARS"]').count() === 1, 'Dashboard no se refrescó tras cambiar cuentas.');
  await open('categories'); await screenshot('categorias-escritorio');
  await page.setViewportSize({width: 390, height: 1000});
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Desborde horizontal en categorías.');
  await screenshot('categorias-movil'); await page.setViewportSize({width: 1440, height: 1100});
  // POST confirmado en servidor y respuesta perdida: revisar sin repetir el alta.
  await open('accounts');
  const delayedList = /\/api\/v1\/accounts\?/;
  let releaseList, enterList, completeList;
  const listHold = new Promise(resolve => { releaseList = resolve; }), listStarted = new Promise(resolve => { enterList = resolve; }), listDone = new Promise(resolve => { completeList = resolve; });
  await page.route(delayedList, async route => {
    const response = await route.fetch(); enterList(); await listHold;
    try { await route.fulfill({response}); } catch { /* Cambiar de catálogo cancela la consulta. */ }
    completeList();
  });
  await page.locator('#catalog-refresh').click(); await listStarted; await open('categories'); releaseList(); await listDone;
  check(await page.locator('#catalog-balance-heading').isHidden() && (await page.locator('#catalog-rows').textContent()).includes('Trabajo'), 'Una lista tardía reemplazó el catálogo nuevo.');
  await page.unroute(delayedList); await open('accounts');
  let postCalls = 0;
  const postPattern = /\/api\/v1\/accounts$/;
  await page.route(postPattern, async route => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    postCalls++; await route.fetch(); await route.abort();
  });
  await page.locator('#catalog-name').fill('Alta confirmada sin respuesta'); await page.locator('#catalog-save').click();
  await page.locator('#catalog-uncertain').waitFor({state: 'visible'});
  check(await page.locator('#catalog-save').isDisabled() && postCalls === 1, 'Un alta incierta permite reenvío automático.');
  await page.locator('#nav-dashboard').click();
  check(await page.locator('#catalog-panel').isVisible(), 'El cambio de sección olvidó un resultado incierto.');
  await page.unroute(postPattern); await page.locator('#catalog-review').click(); await ready();
  await page.locator('#catalog-uncertain').waitFor({state: 'hidden'});
  check((await api('/accounts?per_page=100&archived=all')).filter(item => item.name === 'Alta confirmada sin respuesta').length === 1, 'Revisar duplicó el alta.');
  check(await page.locator('#catalog-name').inputValue() === '', 'Revisión dejó el formulario listo para repetir datos antiguos.');
  const listPattern = /\/api\/v1\/accounts\?/;
  await page.route(listPattern, route => route.abort()); await page.locator('#catalog-refresh').click();
  await page.waitForFunction(() => document.querySelector('#catalog-status').textContent.includes('No se pudo cargar'));
  check(await page.locator('#catalog-rows tr').count() === 0, 'Un fallo de red dejó una lista vieja como actual.');
  await page.unroute(listPattern); await page.locator('#catalog-refresh').click(); await ready();
  // Alta tardía, seguida de logout: nunca se conserva el resultado en otra sesión.
  let release, entered, complete;
  const hold = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { entered = resolve; }), done = new Promise(resolve => { complete = resolve; });
  await page.route(postPattern, async route => {
    const response = await route.fetch(); entered(); await hold;
    try { await route.fulfill({response}); } catch { /* Logout canceló la petición. */ }
    complete();
  });
  await page.locator('#catalog-name').fill('Respuesta tardía'); await page.locator('#catalog-save').click(); await started;
  await page.locator('#logout').click(); await page.locator('#auth').waitFor({state: 'visible'}); release(); await done;
  check(await page.locator('#catalog-rows tr').count() === 0 && await page.locator('#catalog-name').inputValue() === '', 'Logout conservó datos del catálogo.');
  await page.unroute(postPattern); await login(otherEmail); await open('accounts');
  check(await page.locator('#catalog-rows tr').count() === 1 && (await page.locator('#catalog-rows').textContent()).includes('Cuenta ajena'), 'La sesión siguiente mezcló propietarios.');
  const sessionToken = await page.evaluate(() => JSON.parse(sessionStorage.getItem('fipephp.session.v1')).token);
  await api('/auth/logout', {method: 'POST', auth: sessionToken}); await page.locator('#catalog-refresh').click();
  await page.locator('#auth').waitFor({state: 'visible'});
  check(await page.locator('#catalog-rows tr').count() === 0 && await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), '401 no limpió catálogo/sesión.');
  check(mutations.every(item => /^[1-9]\d*$/.test(item.version || '')), 'Una mutación no envió versión canónica.');
  check(errors.length === 0, 'Hubo errores JS o violaciones CSP.');
  console.log(`OK catálogo Chrome: ${checks} comprobaciones; altas, edición/versiones, archivo/restauración, duplicados, precisión, red, sesiones y responsive.`);
} finally { await context.close(); await browser.close(); }
