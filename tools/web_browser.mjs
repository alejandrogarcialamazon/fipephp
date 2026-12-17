import {chromium} from 'playwright';
import {spawnSync} from 'node:child_process';
import {mkdir} from 'node:fs/promises';

const base = process.argv[2];
const prefix = process.env.WEB_TEST_PREFIX;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base || '') || !/^auth_[a-f0-9]{32}_$/.test(prefix || '') || process.env.AUTH_TEST_MODE !== '1') {
  throw new Error('Ejecutar mediante tools/run_database_checks.py --web-tests sobre su base desechable.');
}
let checks = 0;
function check(condition, message) { checks++; if (!condition) throw new Error(message); }
function db(action, parameters = {}) {
  const result = spawnSync(process.env.PHP_TEST_BIN, ['backend/tests/auth_db.php'], {
    input: JSON.stringify({action, ...parameters}), encoding: 'utf8', env: process.env,
  });
  check(result.status === 0, 'Falló el auxiliar CLI de la base desechable.');
}
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath: process.env.CHROME_BIN} : {channel: 'chrome'});
const context = await browser.newContext({viewport: {width: 1440, height: 1000}, reducedMotion: 'reduce'});
const page = await context.newPage();
const jsErrors = [];
page.on('pageerror', error => jsErrors.push(error.name));
page.on('console', message => { if (message.type() === 'error' && /Content Security Policy|Refused to/.test(message.text())) jsErrors.push('CSP'); });
const email = prefix + 'web@example.invalid';
const password = ' ' + '🔐'.repeat(126) + ' '; // 128 caracteres Unicode, sin truncar espacios.
async function visible(id) {
  await page.locator('#' + id).waitFor({state: 'visible'});
  if (id === 'account') await page.locator('#nav-profile').click();
  check(true, id);
}
async function login() {
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(password);
  await page.locator('#login-submit').click();
  await visible('account');
}
async function sessionToken() { return page.evaluate(() => JSON.parse(sessionStorage.getItem('fipephp.session.v1')).token); }
async function cleanUi() {
  check(await page.locator('#login-password').inputValue() === '', 'Quedó una contraseña en el formulario de acceso.');
  check(await page.locator('#register-password').inputValue() === '', 'Quedó una contraseña en el formulario de registro.');
}
async function screenshot(name) {
  if (process.env.WEB_SCREENSHOTS === '1') {
    await mkdir('.artifacts', {recursive: true});
    await page.screenshot({path: `.artifacts/${name}.png`, fullPage: true});
  }
}
try {
  const html = await context.request.get(base + '/app/');
  check(html.status() === 200 && html.headers()['content-type'].startsWith('text/html'), 'No sirve HTML.');
  check(html.headers()['cache-control'] === 'no-store', 'HTML sin no-store.');
  check(html.headers()['content-security-policy'].includes("script-src 'self'") && html.headers()['content-security-policy'].includes("frame-ancestors 'none'"), 'Falta CSP restrictiva.');
  const head = await context.request.head(base + '/app/');
  check(head.status() === 200 && (await head.body()).length === 0, 'HEAD de HTML no es correcto.');
  const root = await context.request.get(base + '/', {maxRedirects: 0});
  check(root.status() === 302 && root.headers().location === '/app/', 'La raíz no lleva a /app/.');
  for (const file of ['app.js', 'api.js', 'session.js', 'styles.css', 'favicon.svg']) {
    const response = await context.request.get(base + '/app/assets/' + file);
    check(response.status() === 200, 'No se sirve un recurso web.');
  }
  for (const path of ['/app/no-existe', '/resources/web/app.html', '/.env', '/tests/auth_db.php', '/app/assets/../../bootstrap.php']) {
    check((await context.request.get(base + path)).status() === 404, 'Se expuso un archivo interno.');
  }
  check((await context.request.post(base + '/app/')).status() === 405, 'HTML acepta POST.');
  await page.goto(base + '/app/');
  await visible('auth');
  await screenshot('acceso-escritorio');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({width, height: 900});
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Hay desborde horizontal en acceso.');
    if (width === 390) await screenshot('acceso-movil');
  }
  await page.locator('#login-tab').focus();
  await page.keyboard.press('ArrowRight');
  check(await page.locator('#register-tab').getAttribute('aria-selected') === 'true', 'Las pestañas no se manejan con teclado.');
  await page.locator('#register-submit').click();
  check(await page.locator('#register-email').getAttribute('aria-invalid') === 'true', 'No hay validación accesible de email.');
  await page.locator('#register-name').fill('🔐'.repeat(101));
  await page.locator('#register-email').fill(email);
  await page.locator('#register-password').fill('🔐'.repeat(129));
  await page.locator('#register-submit').click();
  check(await page.locator('#register-name-error').isVisible() && await page.locator('#register-password-error').isVisible(), 'No valida límites Unicode.');
  await page.locator('#register-name').fill('Álex Pérez');
  await page.locator('#register-password').fill(password);
  await page.locator('[data-password="register-password"]').click();
  check(await page.locator('#register-password').getAttribute('type') === 'text', 'No muestra contraseña.');
  await page.locator('[data-password="register-password"]').click();
  await page.locator('#register-submit').click();
  await page.waitForFunction(() => document.querySelector('#auth-message').textContent.includes('Tu cuenta está creada'));
  check(await page.locator('#login-panel').isVisible() && await page.locator('#account').isHidden(), 'El registro inició sesión automáticamente.');
  check(await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), 'El registro guardó una sesión.');
  await cleanUi();
  await page.locator('#login-password').fill('incorrecta');
  await page.locator('#login-submit').click();
  await page.waitForFunction(() => document.querySelector('#auth-message').textContent.includes('no son correctos'));
  await cleanUi();
  let loginCalls = 0;
  await page.route('**/api/v1/auth/login', async route => {
    loginCalls++;
    await new Promise(resolve => setTimeout(resolve, 180));
    await route.continue();
  });
  await page.locator('#login-password').fill(password);
  await page.locator('#login-form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
  await visible('account');
  check(loginCalls === 1, 'El formulario repitió el POST.');
  await page.unroute('**/api/v1/auth/login');
  await cleanUi();
  check(await page.locator('#profile-name').textContent() === 'Álex Pérez', 'No muestra usuario real.');
  let token = await sessionToken();
  check(!await page.content().then(content => content.includes(token) || content.includes(password)), 'Token o contraseña en HTML.');
  check(!page.url().includes(token), 'Token en URL.');
  check(await page.evaluate(() => localStorage.length === 0), 'Se usó localStorage.');
  check(await page.evaluate(() => Object.keys(JSON.parse(sessionStorage.getItem('fipephp.session.v1'))).sort().join(',') === 'expires_at,token'), 'Se persistieron datos personales adicionales.');
  const second = await browser.newContext();
  const otherPage = await second.newPage();
  await otherPage.goto(base + '/app/');
  await otherPage.locator('#auth').waitFor({state: 'visible'});
  check(await otherPage.locator('#account').isHidden(), 'La sesión se filtró a un contexto independiente.');
  await second.close();
  let meCalls = 0;
  page.on('request', req => { if (req.url().endsWith('/api/v1/me')) meCalls++; });
  await page.reload();
  await visible('account');
  check(meCalls === 1, 'La recarga no validó /me.');
  await screenshot('cuenta-escritorio');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({width, height: 900});
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Hay desborde horizontal en cuenta.');
    if (width === 390) await screenshot('cuenta-movil');
  }
  await page.locator('#refresh').click();
  await page.waitForFunction(() => document.querySelector('#account-message').textContent.includes('actualizados'));
  await page.route('**/api/v1/me', route => route.abort());
  await page.reload();
  await visible('recovery');
  check(await page.locator('#account').isHidden(), 'Se mostró un perfil sin validación al fallar /me.');
  check(await sessionToken() === token, 'Un fallo de red borró la sesión.');
  await page.unroute('**/api/v1/me');
  await page.locator('#retry').click();
  await visible('account');
  await page.locator('#logout').click();
  await visible('auth');
  check(await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), 'Logout no limpió storage.');
  check(await page.locator('#profile-email').textContent() === '', 'Logout dejó datos en DOM.');
  const revoked = await context.request.get(base + '/api/v1/me', {headers: {Authorization: 'Bearer ' + token}});
  check(revoked.status() === 401, 'Logout no revocó token en servidor.');
  await login();
  token = await sessionToken();
  db('expire', {token});
  await page.locator('#refresh').click();
  await visible('auth');
  check(await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), '401 no limpió sesión.');
  await login();
  await page.route('**/api/v1/auth/logout', route => route.abort());
  await page.locator('#logout').click();
  await visible('auth');
  check((await page.locator('#auth-message').textContent()).includes('No pudimos confirmar'), 'Logout de red afirmó revocación no confirmada.');
  check(await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), 'Logout de red no limpió sesión local.');
  await page.unroute('**/api/v1/auth/logout');
  await login();
  await page.evaluate(() => {
    const session = JSON.parse(sessionStorage.getItem('fipephp.session.v1'));
    session.expires_at = new Date(Date.now() - 1000).toISOString();
    sessionStorage.setItem('fipephp.session.v1', JSON.stringify(session));
  });
  await page.reload();
  await visible('auth');
  check(await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), 'Un vencimiento local no eliminó la sesión.');
  await page.evaluate(() => sessionStorage.setItem('fipephp.session.v1', '{invalido'));
  await page.reload();
  await visible('auth');
  check(await page.evaluate(() => sessionStorage.getItem('fipephp.session.v1') === null), 'Storage corrupto no se eliminó.');
  await page.route('**/api/v1/auth/login', route => route.fulfill({status: 429, headers: {'Content-Type': 'application/json', 'Retry-After': '90'}, body: JSON.stringify({data: null, error: {code: 'TOO_MANY_REQUESTS', message: 'Límite.', fields: {}}, meta: {request_id: 'a'.repeat(32)}})}));
  await page.locator('#login-email').fill(email);
  await page.locator('#login-password').fill(password);
  await page.locator('#login-submit').click();
  await page.waitForFunction(() => document.querySelector('#auth-message').textContent.includes('2 minuto'));
  check(await page.locator('#auth').isVisible(), '429 abandonó acceso.');
  await page.unroute('**/api/v1/auth/login');
  const blocked = await browser.newContext();
  await blocked.addInitScript(() => {
    for (const method of ['getItem', 'setItem', 'removeItem']) Storage.prototype[method] = () => { throw new DOMException('Bloqueado', 'SecurityError'); };
  });
  const blockedPage = await blocked.newPage();
  await blockedPage.goto(base + '/app/');
  await blockedPage.locator('#auth').waitFor({state: 'visible'});
  await blockedPage.locator('#login-email').fill(email);
  await blockedPage.locator('#login-password').fill(password);
  await blockedPage.locator('#login-submit').click();
  await blockedPage.locator('#account').waitFor({state: 'visible'});
  check(await blockedPage.locator('#profile-email').textContent() === email, 'Storage bloqueado impidió sesión en memoria.');
  await blockedPage.reload();
  await blockedPage.locator('#auth').waitFor({state: 'visible'});
  check(await blockedPage.locator('#account').isHidden(), 'La sesión en memoria sobrevivió a una recarga.');
  await blocked.close();
  // Un nombre con HTML se presenta como texto, nunca como un nodo ejecutable.
  await page.locator('#register-tab').click();
  const hostileName = '<img src=x onerror=alert(1)>';
  await page.locator('#register-name').fill(hostileName);
  await page.locator('#register-email').fill(prefix + 'markup@example.invalid');
  await page.locator('#register-password').fill(password);
  await page.locator('#register-submit').click();
  await page.waitForFunction(() => document.querySelector('#auth-message').textContent.includes('Tu cuenta está creada'));
  await page.locator('#login-password').fill(password);
  await page.locator('#login-submit').click();
  await visible('account');
  check(await page.locator('#profile-name').textContent() === hostileName && await page.locator('#profile-name img').count() === 0, 'Nombre interpretado como HTML.');
  check(jsErrors.length === 0, 'Errores JS o violaciones CSP durante el flujo.');
  await page.locator('#logout').click();
  await visible('auth');
  console.log(`OK navegador Chrome: ${checks} verificaciones; registro/login/sesión/logout, red, Unicode, aislamiento, CSP y responsive.`);
} finally { await context.close(); await browser.close(); }
