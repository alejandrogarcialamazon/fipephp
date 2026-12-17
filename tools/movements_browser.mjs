import {chromium} from 'playwright';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';

const base = process.argv[2], prefix = process.env.WEB_TEST_PREFIX;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base || '') || !/^auth_[a-f0-9]{32}_$/.test(prefix || '') || process.env.AUTH_TEST_MODE !== '1') throw new Error('Usar run_database_checks.py --web-tests y su base desechable.');
let checks = 0;
function check(condition, text) { checks++; if (!condition) throw new Error(text); }
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath: process.env.CHROME_BIN} : {channel: 'chrome'});
const context = await browser.newContext({viewport: {width: 1440, height: 1100}, reducedMotion: 'reduce', locale: 'es-AR'});
const page = await context.newPage(), jsErrors = [], posts = [];
page.on('pageerror', () => jsErrors.push('JS'));
page.on('console', value => { if (value.type() === 'error' && /Content Security Policy|Refused to/.test(value.text())) jsErrors.push('CSP'); });
page.on('request', req => { if (req.url() === base + '/api/v1/transactions' && req.method() === 'POST') posts.push({key: req.headers()['idempotency-key'], body: req.postData()}); });
const email = prefix + 'movements@example.invalid', otherEmail = prefix + 'movements_other@example.invalid', password = 'contraseña-movimientos-2026';
let token;
async function api(path, {method = 'GET', body, auth = token, status = 200, headers = {}} = {}) {
  const response = await context.request.fetch(base + '/api/v1' + path, {method, ...(body === undefined ? {} : {data: body}), headers: {...headers, ...(auth ? {Authorization: `Bearer ${auth}`} : {})}});
  if (response.status() !== status) throw new Error(`Fixture falló: ${method} ${path.split('?')[0]} (${response.status()}).`);
  return (await response.json()).data;
}
async function ready() {
  await page.waitForFunction(() => document.querySelector('#movement-status').textContent.includes('Listado actualizado.') && document.querySelector('#movement-list').getAttribute('aria-busy') === 'false' && document.querySelector('#movement-form').getAttribute('aria-busy') === 'false');
  check(true, 'Historial listo.');
}
async function references() {
  await page.locator('#movement-references').click();
  await page.waitForFunction(() => !document.querySelector('#movement-save').disabled);
}
async function login(address) {
  await page.locator('#login-email').fill(address); await page.locator('#login-password').fill(password); await page.locator('#login-submit').click();
  await page.locator('#account').waitFor({state: 'visible'}); await page.locator('#nav-movements').click(); await ready();
  await page.waitForFunction(() => !document.querySelector('#movement-save').disabled);
}
async function fill(kind, account, category, amount, description = '', date = '2026-11-05', destination) {
  await page.locator('#movement-kind').selectOption(kind); await page.locator('#movement-account_id').selectOption(account.id);
  await page.locator(kind === 'transfer' ? '#movement-destination_account_id' : '#movement-category_id').selectOption(kind === 'transfer' ? destination.id : category.id);
  await page.locator('#movement-amount').fill(amount); await page.locator('#movement-description').fill(description); await page.locator('#movement-occurred_on').fill(date);
}
async function create(...args) {
  await fill(...args);
  const before = posts.length;
  const response = page.waitForResponse(res => res.url() === base + '/api/v1/transactions' && res.request().method() === 'POST');
  await page.locator('#movement-form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  const result = await response;
  check(result.status() === 201, 'No creó el movimiento desde la web.');
  await page.waitForFunction(() => document.querySelector('#movement-message').textContent.startsWith('Registro confirmado.'));
  await ready();
  check(posts.length === before + 1, 'Un envío doble duplicó el POST.');
  check(typeof JSON.parse(posts.at(-1).body).amount === 'string', 'El importe viajó como JSON numérico.');
  return (await result.json()).data;
}
async function filters(values = {}) {
  await page.locator('#movement-filters').evaluate(form => { form.reset(); form.dispatchEvent(new Event('input', {bubbles: true})); });
  for (const [name, value] of Object.entries(values)) {
    const input = page.locator('#movement-filter-' + name);
    if (['from', 'to'].includes(name)) await input.fill(value); else await input.selectOption(value);
  }
  await page.locator('#movement-apply').click(); await ready();
}
async function screenshot(name) {
  if (process.env.WEB_SCREENSHOTS === '1') { await mkdir('.artifacts', {recursive: true}); await page.screenshot({path: `.artifacts/${name}.png`, fullPage: true}); }
}
const row = id => page.locator(`#movement-rows tr[data-id="${id}"]`);
const postPattern = /\/api\/v1\/transactions$/;
const listPattern = /\/api\/v1\/transactions\?/;
try {
  for (const address of [email, otherEmail]) await api('/auth/register', {method: 'POST', auth: null, status: 201, body: {name: 'Prueba movimientos', email: address, password}});
  token = (await api('/auth/login', {method: 'POST', auth: null, body: {email, password}})).token;
  await page.goto(base + '/app/'); await page.locator('#auth').waitFor({state: 'visible'}); await login(email);
  check(await page.locator('#movement-empty').isVisible(), 'El usuario nuevo no tiene historial vacío.');
  check((await page.locator('#movement-setup').textContent()).includes('Creá una cuenta'), 'No guía cuando faltan cuentas.');
  await page.locator('#movement-save').click();
  check(await page.locator('#movement-account_id').getAttribute('aria-invalid') === 'true', 'No valida las referencias vacías.');
  const accounts = [];
  for (const [name, currency] of [['Banco', 'ARS'], ['Billetera', 'ARS'], ['Dólares', 'USD'], ['Ahorro USD', 'USD'], ['Cuenta histórica', 'ARS']]) accounts.push(await api('/accounts', {method: 'POST', status: 201, body: {name, currency, type: 'bank'}}));
  const [bank, wallet, dollars, savings, historical] = accounts;
  for (let i = 0; i < 101; i++) await api('/categories', {method: 'POST', status: 201, body: {name: `Sin uso ${i}`, kind: 'expense'}});
  const expense = await api('/categories', {method: 'POST', status: 201, body: {name: 'Comida', kind: 'expense'}});
  const income = await api('/categories', {method: 'POST', status: 201, body: {name: 'Trabajo', kind: 'income'}});
  const historicCategory = await api('/categories', {method: 'POST', status: 201, body: {name: 'Categoría histórica', kind: 'expense'}});
  const historicMovement = await api('/transactions', {method: 'POST', status: 201, headers: {'Idempotency-Key': randomUUID()}, body: {kind: 'expense', account_id: historical.id, category_id: historicCategory.id, currency: 'ARS', amount: '5.50', occurred_on: '2026-10-01'}});
  for (const [resource, item] of [['accounts', historical], ['categories', historicCategory]]) await api(`/${resource}/${item.id}`, {method: 'PATCH', headers: {'X-Expected-Version': item.version}, body: {archived: true}});
  await references();
  check(await page.locator(`#movement-account_id option[value="${historical.id}"]`).count() === 0, 'Ofrece cuenta archivada para crear.');
  check(await page.locator(`#movement-filter-account_id option[value="${historical.id}"]`).count() === 1, 'No permite filtrar historia archivada.');
  check(await page.locator(`#movement-category_id option[value="${expense.id}"]`).count() === 1, 'No cargó la categoría de la segunda página.');
  check(await page.locator(`#movement-category_id option[value="${income.id}"]`).count() === 0, 'Mezcla categorías de ingreso con gasto.');
  await fill('income', bank, income, '1.001'); await page.locator('#movement-save').click();
  check(await page.locator('#movement-amount-error').isVisible(), 'Redondea un importe con tres decimales.');
  await page.locator('#movement-amount').fill('0'); await page.locator('#movement-save').click();
  check(await page.locator('#movement-amount').getAttribute('aria-invalid') === 'true', 'Aceptó importe cero.');
  await page.locator('#movement-amount').fill('1,00'); await page.locator('#movement-occurred_on').fill('9999-12-31'); await page.locator('#movement-save').click();
  check(await page.locator('#movement-occurred_on-error').isVisible(), 'Permite crear en una fecha futura.');
  check(posts.length === 0, 'Las entradas inválidas alcanzaron la API.');
  const temporary = await api('/accounts', {method: 'POST', status: 201, body: {name: 'Cuenta temporal', type: 'cash', currency: 'ARS'}});
  await references(); await fill('expense', temporary, expense, '1');
  await api(`/accounts/${temporary.id}`, {method: 'PATCH', headers: {'X-Expected-Version': temporary.version}, body: {archived: true}});
  await page.locator('#movement-save').click();
  await page.waitForFunction(() => document.querySelector('#movement-message').textContent.includes('archivada'));
  check(await page.locator('#movement-pending').isHidden(), 'Una referencia archivada se trató como resultado incierto.');
  check((await api(`/transactions?account_id=${temporary.id}`)).length === 0, 'Una referencia archivada creó un movimiento.');
  await references();
  const salary = await create('income', bank, income, '001000,2', ' Sueldo\n de noviembre ');
  check(salary.amount === '1000.20' && salary.description === ' Sueldo\n de noviembre ', 'No normaliza importe o altera descripción.');
  const food = await create('expense', bank, expense, '100.05', 'Supermercado');
  const transfer = await create('transfer', bank, null, '50,01', 'Para la semana', '2026-11-05', wallet);
  check(transfer.category_id === null && transfer.destination_account_id === wallet.id, 'Transferencia no respeta el contrato.');
  check((await api(`/accounts/${bank.id}`)).balance === '850.14' && (await api(`/accounts/${wallet.id}`)).balance === '50.01', 'Las patas de transferencia/saldos no coinciden.');
  await fill('transfer', bank, null, '1', '', '2026-11-05', wallet);
  check(await page.locator(`#movement-destination_account_id option[value="${dollars.id}"]`).count() === 0 && await page.locator(`#movement-destination_account_id option[value="${bank.id}"]`).count() === 0, 'Destino ofrece otra moneda o la misma cuenta.');
  await create('income', dollars, income, '25,50', 'Ingreso USD');
  await create('transfer', dollars, null, '5', 'Ahorro', '2026-11-05', savings);
  await screenshot('movimientos-escritorio');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({width, height: 1000});
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Movimientos desborda horizontalmente.');
    if (width === 390) await screenshot('movimientos-movil');
  }
  await filters({account_id: wallet.id, kind: 'transfer'});
  check(await row(transfer.id).count() === 1, 'Filtrar destino de transferencia perdió el movimiento.');
  await filters({currency: 'USD'});
  check(await page.locator('#movement-rows tr').count() === 2 && !(await page.locator('#movement-rows').textContent()).includes('ARS'), 'El filtro de moneda mezcla datos.');
  await filters({category_id: income.id});
  check(await page.locator('#movement-rows tr').count() === 2, 'El filtro de categoría mezcla tipos.');
  await filters({from: '2026-11-05', to: '2026-11-05', kind: 'expense'});
  check(await row(food.id).count() === 1 && await page.locator('#movement-rows tr').count() === 1, 'Fechas inclusivas/tipo incorrectos.');
  await filters({account_id: historical.id});
  check((await row(historicMovement.id).textContent()).includes('(archivada)'), 'La historia pierde referencias archivadas.');
  await page.locator('#movement-filter-from').fill('2026-12-01');
  check(await page.locator('#movement-rows tr').count() === 0, 'El cambio de filtro deja resultados anteriores.');
  await page.locator('#movement-filter-to').fill('2026-11-01'); await page.locator('#movement-apply').click();
  check(await page.locator('#movement-filter-from-error').isVisible(), 'No valida el rango invertido.');
  const long = '🌿'.repeat(500);
  await fill('expense', bank, expense, '0.01', long + 'x'); await page.locator('#movement-save').click();
  check(await page.locator('#movement-description-error').isVisible(), 'No valida 501 caracteres Unicode.');
  const unicode = await create('expense', bank, expense, '0,01', long);
  check(unicode.description === long, 'Se truncó descripción Unicode válida.');
  const hostile = '<img src=x onerror=alert(1)>';
  const markup = await create('expense', bank, expense, '0.01', hostile);
  check((await row(markup.id).locator('.movement-description').textContent()) === hostile && await row(markup.id).locator('img').count() === 0, 'La descripción se interpretó como HTML.');
  const big = await create('income', bank, income, '99999999999999999,99', 'Importe exacto');
  check((await row(big.id).textContent()).includes('99.999.999.999.999.999,99 ARS'), 'El listado pierde precisión monetaria.');
  for (let i = 0; i < 12; i++) await api('/transactions', {method: 'POST', status: 201, headers: {'Idempotency-Key': randomUUID()}, body: {kind: 'expense', account_id: bank.id, category_id: expense.id, currency: 'ARS', amount: '1.00', occurred_on: '2026-11-20', description: `Gasto ${i}`}});
  await filters();
  check(await page.locator('#movement-rows tr').count() === 10 && !(await page.locator('#movement-next').isDisabled()), 'Paginación inicial incorrecta.');
  await page.locator('#movement-next').click(); await ready();
  check(await page.locator('#movement-previous').isEnabled(), 'No permite regresar de página.');
  await page.locator('#movement-previous').click(); await ready();
  // POST confirmado, luego borrado y referencias archivadas: el replay no recrea nada.
  const retryAccount = await api('/accounts', {method: 'POST', status: 201, body: {name: 'Cuenta reintento', type: 'cash', currency: 'ARS'}});
  const retryCategory = await api('/categories', {method: 'POST', status: 201, body: {name: 'Reintento', kind: 'expense'}});
  await references();
  let committed;
  await page.route(postPattern, async route => { const response = await route.fetch(); committed = (await response.json()).data; await route.abort(); });
  await fill('expense', retryAccount, retryCategory, '12,34', 'Cuerpo congelado'); await page.locator('#movement-save').click();
  await page.locator('#movement-pending').waitFor({state: 'visible'});
  const first = posts.at(-1);
  check(await page.locator('#movement-amount').isDisabled(), 'Un registro incierto permite cambiar su cuerpo.');
  await page.locator('#nav-dashboard').click(); check(await page.locator('#movements-panel').isVisible(), 'Se olvidó el registro pendiente al navegar.');
  await api(`/transactions/${committed.id}`, {method: 'DELETE', headers: {'X-Expected-Version': committed.version}});
  for (const [resource, item] of [['accounts', retryAccount], ['categories', retryCategory]]) await api(`/${resource}/${item.id}`, {method: 'PATCH', headers: {'X-Expected-Version': item.version}, body: {archived: true}});
  await page.unroute(postPattern);
  await page.locator('#movement-amount').evaluate(input => { input.value = '999,99'; });
  const replay = page.waitForResponse(res => res.url() === base + '/api/v1/transactions' && res.request().method() === 'POST');
  await page.locator('#movement-retry').click(); const replayResponse = await replay;
  await page.locator('#movement-pending').waitFor({state: 'hidden'}); await ready();
  check(replayResponse.status() === 201 && replayResponse.headers()['idempotency-replayed'] === 'true', 'No usó el recibo original al reintentar.');
  check(first.key === posts.at(-1).key && first.body === posts.at(-1).body, 'El reintento cambió la clave o el cuerpo.');
  check(await row(committed.id).count() === 0, 'Un replay recreó un movimiento borrado.');
  await api(`/transactions/${committed.id}`, {status: 404});
  check(await page.evaluate(() => sessionStorage.length === 1 && localStorage.length === 0), 'Persistió datos del movimiento en storage.');
  await references();
  // Error antes de confirmar: consultar historial abandona el reintento de forma explícita.
  const failure = {data: null, error: {code: 'UNAVAILABLE', message: 'No disponible.', fields: {}}, meta: {request_id: 'a'.repeat(32)}};
  await page.route(postPattern, route => route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify(failure)}));
  await fill('expense', bank, expense, '1', 'Sin confirmar'); await page.locator('#movement-save').click(); await page.locator('#movement-pending').waitFor({state: 'visible'});
  const beforeReview = posts.length; await page.locator('#movement-review').click(); await ready();
  check(posts.length === beforeReview && await page.locator('#movement-pending').isHidden(), 'Consultar historial reenvió el POST.');
  await page.unroute(postPattern);
  await page.route(listPattern, route => route.abort()); await page.locator('#movement-refresh').click();
  await page.waitForFunction(() => document.querySelector('#movement-status').textContent.includes('reintentar'));
  check(await page.locator('#movement-rows tr').count() === 0, 'Un fallo de lectura conserva resultados antiguos.');
  await page.unroute(listPattern); await page.locator('#movement-refresh').click(); await ready();
  const categoryPattern = /\/api\/v1\/categories\?/;
  await page.route(categoryPattern, route => route.abort()); await page.locator('#movement-references').click();
  await page.waitForFunction(() => document.querySelector('#movement-setup').textContent.includes('No pudimos actualizar'));
  check(await page.locator('#movement-save').isDisabled(), 'Un fallo de referencias permite crear con datos sin validar.');
  check(await page.locator('#movement-rows tr').count() > 0, 'Un fallo de referencias descartó el historial confirmado.');
  await page.unroute(categoryPattern); await references();
  // Lectura tardía después de cambiar filtro: solo se muestra la selección vigente.
  let release, enter, complete;
  const hold = new Promise(resolve => { release = resolve; }), started = new Promise(resolve => { enter = resolve; }), done = new Promise(resolve => { complete = resolve; });
  await page.route(listPattern, async route => {
    if (new URL(route.request().url()).searchParams.get('currency') !== 'ARS') { await route.continue(); return; }
    const response = await route.fetch(); enter(); await hold;
    try { await route.fulfill({response}); } catch { /* Consulta cancelada. */ }
    complete();
  });
  await page.locator('#movement-filter-currency').selectOption('ARS'); await page.locator('#movement-apply').click(); await started;
  await page.locator('#movement-filter-currency').selectOption('USD'); await page.locator('#movement-apply').click(); await ready(); release(); await done;
  check(!(await page.locator('#movement-rows').textContent()).includes('ARS'), 'Una respuesta anterior reemplazó el filtro actual.');
  await page.unroute(listPattern);
  // Logout durante un POST: no aparecen sus datos en la sesión siguiente.
  let releasePost, enterPost, completePost;
  const holdPost = new Promise(resolve => { releasePost = resolve; }), startedPost = new Promise(resolve => { enterPost = resolve; }), donePost = new Promise(resolve => { completePost = resolve; });
  await page.route(postPattern, async route => { const response = await route.fetch(); enterPost(); await holdPost; try { await route.fulfill({response}); } catch {} completePost(); });
  await fill('expense', bank, expense, '1.23', 'Respuesta tardía'); await page.locator('#movement-save').click(); await startedPost;
  await page.locator('#logout').click(); await page.locator('#auth').waitFor({state: 'visible'}); releasePost(); await donePost; await page.unroute(postPattern);
  check(await page.locator('#movement-rows tr').count() === 0 && await page.locator('#movement-description').inputValue() === '', 'Logout no limpió los datos financieros.');
  await login(otherEmail); check(await page.locator('#movement-empty').isVisible(), 'Otra sesión mostró datos del usuario previo.');
  const browserToken = await page.evaluate(() => JSON.parse(sessionStorage.getItem('fipephp.session.v1')).token);
  await api('/auth/logout', {method: 'POST', auth: browserToken}); await page.locator('#movement-refresh').click(); await page.locator('#auth').waitFor({state: 'visible'});
  check(await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), '401 no limpió el token.');
  check(posts.every(item => /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(item.key)), 'Una alta no envió UUID v4.');
  check(jsErrors.length === 0, 'Hubo errores JavaScript o violaciones CSP.');
  console.log(`OK movimientos Chrome: ${checks} comprobaciones; altas exactas, transferencias, filtros, archivo, replay sin duplicados, red, sesiones y responsive.`);
} finally { await context.close(); await browser.close(); }
