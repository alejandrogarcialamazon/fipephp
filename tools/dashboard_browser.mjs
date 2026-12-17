import {chromium} from 'playwright';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';

const base = process.argv[2];
const prefix = process.env.WEB_TEST_PREFIX;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base || '') || !/^auth_[a-f0-9]{32}_$/.test(prefix || '') || process.env.AUTH_TEST_MODE !== '1') throw new Error('Usar run_database_checks.py --web-tests y su base desechable.');
let checks = 0;
function check(condition, message) { checks++; if (!condition) throw new Error(message); }
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath: process.env.CHROME_BIN} : {channel: 'chrome'});
const context = await browser.newContext({viewport: {width: 1440, height: 1100}, reducedMotion: 'reduce', locale: 'es-AR'});
const page = await context.newPage();
const jsErrors = [];
page.on('pageerror', () => jsErrors.push('JS'));
page.on('console', message => { if (message.type() === 'error' && /Content Security Policy|Refused to/.test(message.text())) jsErrors.push('CSP'); });
const email = prefix + 'dashboard@example.invalid';
const otherEmail = prefix + 'empty@example.invalid';
const password = 'contraseña-dashboard-2026';
let token;
const summaryPattern = /\/api\/v1\/summary\?/;
const categoryPattern = /\/api\/v1\/categories\?/;
async function api(path, {method = 'GET', body, auth = token, status = 200, headers = {}} = {}) {
  const response = await context.request.fetch(base + '/api/v1' + path, {
    method, ...(body === undefined ? {} : {data: body}),
    headers: {...headers, ...(auth ? {Authorization: `Bearer ${auth}`} : {})},
  });
  if (response.status() !== status) throw new Error(`Falló fixture API ${method} ${path.split('?')[0]} (${response.status()}).`);
  return (await response.json()).data;
}
async function transaction(kind, account, category, amount, occurred_on, destination) {
  return api('/transactions', {method: 'POST', status: 201, headers: {'Idempotency-Key': randomUUID()}, body: {
    kind, account_id: account.id, currency: account.currency, amount, occurred_on,
    ...(kind === 'transfer' ? {destination_account_id: destination.id} : {category_id: category.id}),
  }});
}
async function ready() {
  await page.waitForFunction(() => document.querySelector('#summary-status').textContent.includes('Consulta actualizada.'));
  check(await page.locator('#summary-output').getAttribute('aria-busy') === 'false', 'El dashboard no termina la carga.');
}
async function apply(from = '2026-11-01', to = '2026-11-30', currency = '') {
  await page.locator('#summary-from').fill(from);
  await page.locator('#summary-to').fill(to);
  await page.locator('#summary-currency').selectOption(currency);
  await page.locator('#summary-submit').click();
}
async function login(address) {
  await page.locator('#login-email').fill(address);
  await page.locator('#login-password').fill(password);
  await page.locator('#login-submit').click();
  await page.locator('#account').waitFor({state: 'visible'});
  await ready();
}
async function screenshot(name) {
  if (process.env.WEB_SCREENSHOTS === '1') {
    await mkdir('.artifacts', {recursive: true});
    await page.screenshot({path: `.artifacts/${name}.png`, fullPage: true});
  }
}
const card = code => page.locator(`.currency-card[data-currency="${code}"]`);
const amount = (code, field) => card(code).locator(`[data-field="${field}"]`).textContent();
try {
  await api('/auth/register', {method: 'POST', status: 201, auth: null, body: {name: 'Álex Pérez', email, password}});
  token = (await api('/auth/login', {method: 'POST', auth: null, body: {email, password}})).token;
  // Más de una página: las categorías utilizadas quedan después del primer lote.
  for (let i = 0; i < 101; i++) await api('/categories', {method: 'POST', status: 201, body: {name: `Sin uso ${i}`, kind: 'expense'}});
  const work = await api('/categories', {method: 'POST', status: 201, body: {name: 'Trabajo', kind: 'income'}});
  const food = await api('/categories', {method: 'POST', status: 201, body: {name: 'Comida', kind: 'expense'}});
  const transport = await api('/categories', {method: 'POST', status: 201, body: {name: 'Transporte', kind: 'expense'}});
  const accounts = [];
  for (const [name, currency] of [['Banco', 'ARS'], ['Billetera', 'ARS'], ['Dólares', 'USD'], ['Ahorro USD', 'USD']]) {
    accounts.push(await api('/accounts', {method: 'POST', status: 201, body: {name, currency, type: 'bank'}}));
  }
  const [bank, wallet, dollars, savings] = accounts;
  await transaction('expense', bank, food, '21.00', '2026-08-01');
  await transaction('income', bank, work, '21.00', '2026-09-01');
  await transaction('income', bank, work, '5000.10', '2026-10-01');
  await transaction('income', bank, work, '1000.20', '2026-11-05');
  await transaction('expense', bank, food, '100.10', '2026-11-10');
  await transaction('expense', wallet, transport, '50.05', '2026-11-30');
  await transaction('transfer', bank, null, '40.00', '2026-11-12', wallet);
  await transaction('expense', bank, food, '20.01', '2026-12-01');
  await transaction('income', dollars, work, '99999999999999999.99', '2026-11-05');
  await transaction('income', savings, work, '99999999999999999.99', '2026-11-06');
  await transaction('expense', dollars, food, '0.01', '2026-11-10');
  await api(`/categories/${transport.id}`, {method: 'PATCH', headers: {'X-Expected-Version': transport.version}, body: {archived: true}});
  await api(`/accounts/${savings.id}`, {method: 'PATCH', headers: {'X-Expected-Version': savings.version}, body: {archived: true}});
  await api('/auth/register', {method: 'POST', status: 201, auth: null, body: {name: 'Otra persona', email: otherEmail, password}});
  const otherToken = (await api('/auth/login', {method: 'POST', auth: null, body: {email: otherEmail, password}})).token;
  let pageTwo = false;
  page.on('request', req => { if (req.url().includes('/categories?') && new URL(req.url()).searchParams.get('page') === '2') pageTwo = true; });
  await page.goto(base + '/app/');
  await page.locator('#auth').waitFor({state: 'visible'});
  await login(email);
  check(await page.locator('#nav-dashboard').getAttribute('aria-current') === 'page', 'Login no abre el resumen.');
  await apply();
  await ready();
  check(await page.locator('.currency-card').count() === 2, 'Se mezclaron u omitieron monedas.');
  check(await amount('ARS', 'opening_balance') === '5.000,10', 'Apertura ARS incorrecta.');
  check(await amount('ARS', 'income') === '1.000,20', 'Ingresos ARS incorrectos.');
  check(await amount('ARS', 'expense') === '150,15', 'Gastos ARS incorrectos.');
  check(await amount('ARS', 'net') === '850,05', 'Neto ARS incorrecto.');
  check(await amount('ARS', 'closing_balance') === '5.850,15', 'El cierre incluye transferencias o movimientos posteriores.');
  check(await amount('USD', 'income') === '199.999.999.999.999.999,98', 'El ingreso grande perdió precisión.');
  check(await amount('USD', 'closing_balance') === '199.999.999.999.999.999,97', 'El cierre grande perdió centavos o excluyó una cuenta archivada.');
  check(pageTwo, 'No se consultó la segunda página de categorías.');
  check((await card('ARS').locator(`[data-category-id="${transport.id}"]`).textContent()).includes('TransporteArchivada'), 'Se perdió la categoría archivada.');
  const foodRow = card('ARS').locator(`[data-category-id="${food.id}"]`);
  check((await foodRow.textContent()).includes('66,7 %'), 'Proporción de gastos incorrecta.');
  check(await foodRow.locator('meter').getAttribute('value') === '667', 'Medidor no coincide con el porcentaje.');
  await screenshot('dashboard-escritorio');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({width, height: 1000});
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Dashboard con desborde horizontal.');
    if (width === 390) await screenshot('dashboard-movil');
  }
  await page.locator('#nav-profile').click();
  check(await page.locator('#profile-panel').isVisible() && await page.locator('#dashboard-panel').isHidden(), 'Navegación a Mi cuenta incorrecta.');
  await page.locator('#nav-dashboard').click();
  check(await amount('ARS', 'closing_balance') === '5.850,15', 'Navegar cambió los filtros/resultados.');
  await page.locator('#summary-currency').selectOption('ARS');
  check(await page.locator('.currency-card').count() === 0, 'El cambio de filtros dejó saldos del período anterior.');
  await apply('2026-11-05', '2026-11-05', 'ARS');
  await ready();
  check(await page.locator('.currency-card').count() === 1, 'El filtro ARS no se aplicó.');
  check(await amount('ARS', 'closing_balance') === '6.000,30', 'Las fechas no son inclusivas.');
  await apply('2026-08-01', '2026-08-01', 'ARS');
  await ready();
  check(await amount('ARS', 'closing_balance') === '−21,00' && await card('ARS').locator('.negative-balance').count() === 1, 'No se representa el saldo negativo.');
  await apply('2020-01-01', '2020-01-31', 'ARS');
  await ready();
  check(await amount('ARS', 'closing_balance') === '0,00' && await page.locator('.category-empty').count() === 2, 'Una cuenta sin actividad no muestra cero y listas vacías.');
  await apply('1900-01-01', '9999-12-31', 'ARS');
  await ready();
  check(await amount('ARS', 'closing_balance') === '5.830,14', 'El rango extremo no conserva los datos.');
  let calls = 0;
  const countSummary = req => { if (summaryPattern.test(req.url())) calls++; };
  page.on('request', countSummary);
  await apply('2026-11-30', '2026-11-01');
  check(await page.locator('#summary-from-error').isVisible() && calls === 0, 'Un rango invertido consultó el backend.');
  await page.locator('#summary-from').fill('');
  await page.locator('#summary-submit').click();
  check(await page.locator('#summary-from').getAttribute('aria-invalid') === 'true' && calls === 0, 'Una fecha vacía no tiene validación accesible.');
  page.off('request', countSummary);
  await page.route(summaryPattern, route => route.fulfill({status: 503, contentType: 'application/json', body: JSON.stringify({data: null, error: {code: 'UNAVAILABLE', message: 'No disponible.', fields: {}}, meta: {request_id: 'a'.repeat(32)}})}));
  await apply();
  await page.locator('#summary-error').waitFor({state: 'visible'});
  check(await page.locator('.currency-card').count() === 0, 'Un 503 dejó valores anteriores visibles.');
  await page.unroute(summaryPattern);
  await page.locator('#summary-retry').click();
  await ready();
  check(await amount('ARS', 'closing_balance') === '5.850,15', 'No recuperó el resumen tras reintentar.');
  await page.route(summaryPattern, route => route.abort());
  await apply();
  await page.locator('#summary-error').waitFor({state: 'visible'});
  check((await page.locator('#summary-error-text').textContent()).includes('conectar'), 'No informa el fallo de red.');
  await page.unroute(summaryPattern);
  await page.route(categoryPattern, route => route.abort());
  await apply();
  await ready();
  check(await page.locator('#summary-warning').isVisible(), 'El fallo de categorías no está indicado.');
  check(await amount('ARS', 'closing_balance') === '5.850,15', 'Un fallo de nombres descartó importes válidos.');
  check((await foodRow.textContent()).includes(`Categoría #${food.id}`), 'No se identificó una categoría sin nombre.');
  await page.unroute(categoryPattern);
  await apply();
  await ready();
  check(await page.locator('#summary-warning').isHidden(), 'No recuperó los nombres de categorías.');
  const reference = await api('/summary?from=2026-11-01&to=2026-11-30&currency=ARS');
  reference.currencies[0].income = 1000.2;
  await page.route(summaryPattern, route => route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({data: reference, error: null, meta: {request_id: 'a'.repeat(32)}})}));
  await apply();
  await page.locator('#summary-error').waitFor({state: 'visible'});
  check(await page.locator('.currency-card').count() === 0, 'Se aceptó dinero JSON numérico fuera del contrato.');
  await page.unroute(summaryPattern);
  const hostile = '<img src=x onerror=alert(1)>';
  await api(`/categories/${food.id}`, {method: 'PATCH', headers: {'X-Expected-Version': food.version}, body: {name: hostile}});
  await apply();
  await ready();
  check((await foodRow.locator('th').textContent()) === hostile && await foodRow.locator('img').count() === 0, 'Un nombre de categoría se interpretó como HTML.');
  // Respuesta vieja retenida: cambiar de moneda cancela la petición y conserva solo la nueva.
  let release, entered, completed;
  const hold = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const done = new Promise(resolve => { completed = resolve; });
  await page.route(summaryPattern, async route => {
    if (new URL(route.request().url()).searchParams.get('currency') !== 'ARS') { await route.continue(); return; }
    const response = await route.fetch();
    entered();
    await hold;
    try { await route.fulfill({response}); } catch { /* El navegador ya canceló la petición. */ }
    completed();
  });
  await apply('2026-11-01', '2026-11-30', 'ARS');
  await started;
  const canceled = page.waitForEvent('requestfailed', {predicate: req => summaryPattern.test(req.url()) && new URL(req.url()).searchParams.get('currency') === 'ARS'});
  await page.locator('#summary-currency').selectOption('USD');
  await canceled;
  await page.locator('#summary-submit').click();
  await ready();
  release();
  await done;
  check(await page.locator('.currency-card').count() === 1 && await card('USD').count() === 1, 'Una respuesta anterior reemplazó el filtro nuevo.');
  await page.unroute(summaryPattern);
  // Revocación fuera de esta pestaña: el siguiente GET debe cerrar la sesión local.
  const browserToken = await page.evaluate(() => JSON.parse(sessionStorage.getItem('fipephp.session.v1')).token);
  await api('/auth/logout', {method: 'POST', auth: browserToken});
  await apply();
  await page.locator('#auth').waitFor({state: 'visible'});
  check(await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), '401 del resumen no limpió el token.');
  check(await page.locator('.currency-card').count() === 0, '401 dejó datos financieros en DOM.');
  await login(otherEmail);
  check(await page.locator('#summary-empty').isVisible() && await page.locator('.currency-card').count() === 0, 'Una cuenta nueva mostró datos de otra persona.');
  await api('/accounts', {method: 'POST', status: 201, auth: otherToken, body: {name: 'Solo USD', type: 'wallet', currency: 'USD'}});
  await apply('2026-11-01', '2026-11-30', 'ARS');
  await ready();
  check(await page.locator('#summary-empty').isVisible(), 'Una moneda sin cuentas inventó un saldo.');
  await apply('2026-11-01', '2026-11-30', 'USD');
  await ready();
  check(await amount('USD', 'closing_balance') === '0,00', 'Una cuenta nueva sin movimientos no muestra cero.');
  let releaseLogout, enterLogout, completeLogout;
  const logoutHold = new Promise(resolve => { releaseLogout = resolve; });
  const logoutStarted = new Promise(resolve => { enterLogout = resolve; });
  const logoutDone = new Promise(resolve => { completeLogout = resolve; });
  await page.route(summaryPattern, async route => {
    const response = await route.fetch();
    enterLogout();
    await logoutHold;
    try { await route.fulfill({response}); } catch { /* Logout cancela esta consulta. */ }
    completeLogout();
  });
  await apply('2026-11-01', '2026-11-30', 'USD');
  await logoutStarted;
  await page.locator('#logout').click();
  await page.locator('#auth').waitFor({state: 'visible'});
  releaseLogout();
  await logoutDone;
  check(await page.locator('.currency-card').count() === 0, 'Logout dejó importes en DOM.');
  check(await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), 'Una respuesta tardía restauró la sesión cerrada.');
  check(jsErrors.length === 0, 'Errores JS o violaciones CSP en dashboard.');
  console.log(`OK dashboard Chrome: ${checks} comprobaciones; precisión, filtros, categorías paginadas/archivadas, errores, aislamiento y responsive.`);
} finally { await context.close(); await browser.close(); }
