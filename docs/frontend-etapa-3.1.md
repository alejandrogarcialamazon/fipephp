# fipephp — Fase 3, etapa 3.1: estructura web y autenticación

Registro histórico de etapa 3.1. La entrega vigente añade el dashboard y está
documentada en [frontend-etapa-3.2.md](frontend-etapa-3.2.md).

Esta entrega implementa acceso y cuenta en HTML5, CSS3 y módulos JavaScript vanilla.
Incluye registro, login, perfil real, recuperación de sesión y logout. Dashboard,
formularios financieros y filtros se implementarán en las siguientes etapas.

## Diseño y contrato

Web y API comparten origen: `/` redirige a `/app/`; la API conserva `/api/v1` y
su contrato `1.0.0-draft.8`. No hay migraciones nuevas sobre 001+002 ni cambios
al modelo financiero. La web no calcula importes en esta etapa; los importes de
las próximas pantallas deberán conservar las cadenas decimales del contrato.

| Acción web | Método y ruta | Resultado |
|---|---|---|
| Crear cuenta | POST /api/v1/auth/register | Vuelve al acceso, sin login automático |
| Ingresar | POST /api/v1/auth/login | Guarda token/vencimiento y presenta el usuario real |
| Recargar / actualizar perfil | GET /api/v1/me | Valida la sesión contra el servidor |
| Cerrar sesión | POST /api/v1/auth/logout, sin cuerpo | Revoca el token actual y limpia la pestaña |

`api.js` implementa fetch/async-await, Bearer, validación del envelope JSON,
timeout de 15 segundos y errores HTTP/red. No reintenta POST automáticamente.
`session.js` guarda exclusivamente token y expires_at bajo `fipephp.session.v1`
en sessionStorage. Si el navegador bloquea storage, la sesión funciona en memoria
hasta recargar. No usa cookies de sesión ni localStorage. Cerrar la pestaña elimina
su almacenamiento normal; algunos navegadores pueden restaurar pestañas/sesiones
y una pestaña abierta mediante opener puede recibir una copia inicial de sessionStorage.
Para terminar la sesión remota, usar **Cerrar sesión**.

Al recargar, solo se muestra el perfil después de que `/me` confirma la sesión.
Un 401 elimina el token y vuelve al acceso. Un fallo de red conserva el token y
permite reintentar, sin presentar un perfil sin verificar. El vencimiento local
también devuelve al acceso; el servidor decide siempre la validez real del token.
Logout limpia la sesión local incluso si falla la red y aclara que la revocación
remota no pudo confirmarse. El vencimiento absoluto del backend sigue siendo de
24 horas desde el login. No existe renovación automática.

El estado de cada petición evita que una respuesta anterior restaure una sesión
ya cerrada o vencida. Los formularios impiden envíos duplicados durante la petición.
La contraseña se transmite sin trim ni truncamiento y se limpia tras el acceso o
al cambiar de formulario. Se cuentan caracteres Unicode, igual que en el backend.
La validación cliente mejora la interacción; el servidor sigue validando entradas.
Los 422 muestran errores por campo y los 429 indican la espera de Retry-After.

La plantilla es estática: todos los datos del usuario se insertan con textContent.
No hay scripts inline, eval, CDN ni recursos de terceros. El HTML envía CSP
restrictiva, no-store, nosniff, Referrer-Policy y prohibición de framing.
Un token Bearer en sessionStorage es accesible al JavaScript del mismo origen;
esto requiere mantener la prevención de XSS. No se presenta como almacenamiento
inaccesible a scripts. HTTPS, políticas de producción y revisión final van en fase 5.

El diseño se adapta desde 320 px, con foco visible, etiquetas y errores asociados,
pestañas manejables con flechas/Home/End, estados anunciados y respeto de movimiento
reducido. La vista autenticada presenta exclusivamente datos reales del perfil;
no se simulan balances ni se agregan enlaces a funciones todavía pendientes.

## Archivos

| Archivo | Responsabilidad |
|---|---|
| backend/resources/web/app.html | Pantallas de acceso, comprobación de sesión y cuenta |
| backend/public/app/assets/styles.css | Diseño responsive y estados accesibles |
| backend/public/app/assets/app.js | Controlador de vistas, formularios y sesión |
| backend/public/app/assets/api.js | Cliente JSON compartido por las pantallas web |
| backend/public/app/assets/session.js | Almacenamiento y validación local del token |
| backend/src/Modules/Web/Http/WebPage.php | Rutas HTML, cabeceras y recursos para php -S |
| backend/public/app/index.php | DirectoryIndex de Apache compartiendo el router |
| backend/tests/web_browser.py | Servidor local y limpieza de datos de la suite |
| tools/web_browser.mjs | Flujos en Chrome con Playwright |

Apache sirve los recursos existentes desde su DocumentRoot public. El router de
desarrollo usa una lista cerrada de recursos; nunca resuelve rutas de archivos
arbitrarias. HTML admite GET/HEAD; otros métodos responden JSON 405. Las rutas API
siguen pasando por el kernel. Docker incluye plantilla y assets mediante el COPY
existente del backend; npm y node_modules no forman parte del runtime PHP.

## Cómo ejecutar y probar manualmente

Con Docker Engine disponible, desde la raíz del proyecto, configurar `.env`
según [la guía inicial](backend-etapa-2.1.md) y arrancar:

```bash
docker compose up --build -d --wait
```

Abrir [http://127.0.0.1:8080/app/](http://127.0.0.1:8080/app/).
Una base existente de etapa 2.6 no requiere SQL adicional. Conservar su volumen.
En una instalación nueva Compose aplica 001+002. No ejecutar down -v para actualizar.

Sin Docker, con PHP 8.5 y extensiones pdo_pgsql/bcmath/mbstring/Argon2, exportar las
variables DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD y DB_SSLMODE de una base
PostgreSQL 18 con 001+002 aplicadas. PHP no carga `.env` automáticamente. Luego:

```bash
php -S 127.0.0.1:8080 -t backend/public backend/public/index.php
```

No se necesita npm para usar la web. El servidor incorporado de PHP es solo para
desarrollo local. Para probar:

1. Abrir Crear cuenta; comprobar campos vacíos, correo inválido y contraseña corta.
2. Crear un usuario de prueba con contraseña de al menos 12 caracteres. Debe volver
   a Ingresar, sin abrir sesión automáticamente.
3. Probar contraseña incorrecta y después la correcta. Ver nombre/correo/zona
   provenientes de la API; las contraseñas deben quedar vacías en los formularios.
4. Recargar: debe validar `/me` y volver a Mi cuenta. Actualizar datos consulta `/me`.
5. Cerrar sesión y recargar: debe seguir en acceso. El token anterior debe responder 401.
6. Probar en 320/390 px y manejar las pestañas con teclado. En herramientas del
   navegador, simular red desconectada al recargar: debe ofrecer Reintentar.

## Pruebas reproducibles

Se requiere Node >=20, Chrome instalado (canal chrome de Playwright), PostgreSQL 18,
PHP 8.5 con sus extensiones y las dependencias Python de las guías del backend.
Puede indicarse otro binario compatible de Chrome con `CHROME_BIN=/ruta/al/binario`.
Playwright está fijado en package-lock.json y solo se usa en desarrollo:

```bash
npm ci --ignore-scripts --no-audit --no-fund
python3 tools/run_database_checks.py --php-bin /ruta/a/php --web-tests
```

Si las herramientas de PostgreSQL no están en PATH, agregar `--bin-dir` y,
si es necesario, `--share-dir`, como en las guías anteriores. El runner crea una
base desechable sin TCP, aplica SQL, corre PHP/API y finalmente abre Chrome contra
un servidor PHP local de puerto aleatorio. Borra los usuarios sintéticos y detiene
los procesos al terminar. Nunca apuntar esta suite a la base de producción.
`npm run test:web` es el ejecutor interno: requiere las variables privadas de prueba
que prepara el runner y no es un comando para probar datos reales.

Opcionalmente `WEB_SCREENSHOTS=1` genera capturas en `.artifacts/`, excluido de Git
y del contexto Docker, con formularios vacíos y un perfil sintético. La suite no
guarda trazas, cookies, tokens ni contraseñas en artefactos.

La verificación cubre registro sin login automático, contraseña Unicode de 128
caracteres con espacios intactos, duplicación de envíos, sesión/recarga, aislamiento
de contextos, expiración en servidor, revocación real, fallos de red, storage corrupto,
429, texto de usuario con HTML, CSP, rutas internas inaccesibles y cuatro anchos de
pantalla. Se mantiene además la regresión del contrato SQL/PHP/API existente.

Resultado verificado de esta entrega: 75 comprobaciones de navegador, 87 aserciones
PHP con PDO, 3777 aserciones HTTP, 49 casos JSON y validaciones SQL/OpenAPI correctas.
También pasaron la revisión sintáctica de los 70 archivos PHP y los módulos JS,
y la inspección visual de capturas de acceso/cuenta en escritorio y móvil.

La evidencia de esta etapa corresponde a PHP/PostgreSQL nativos y Chrome headless.
Docker Engine no está disponible en esta sesión: quedan pendientes el build y la
verificación bajo Apache en contenedor, otros navegadores y un dispositivo móvil
real. Las capturas responsive no sustituyen esas pruebas. No se desplegó en OCI.

Etapa siguiente, tras confirmación: 3.2, dashboard de balance y categorías.
