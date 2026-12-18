# fipephp — Fase 3, etapa 3.3: cuentas y categorías web

Registro histórico de etapa 3.3. La entrega vigente completa edición/baja de movimientos:
[frontend-etapa-3.5.md](frontend-etapa-3.5.md).

Esta etapa permite gestionar cuentas y categorías desde `/app/`, manteniendo
Resumen y Mi cuenta. Los formularios de movimientos quedan para etapa 3.4.
No requiere migraciones sobre 001+002 ni cambios al contrato `1.0.0-draft.8`.

## Comportamiento y contrato

| Acción | Endpoint bajo /api/v1 | Datos |
|---|---|---|
| Listar cuentas | GET /accounts | page, per_page=10, archived=false/true/all |
| Listar categorías | GET /categories | Igual, más kind opcional income/expense |
| Crear cuenta | POST /accounts | name, type=cash/bank/wallet, currency=ARS/USD |
| Crear categoría | POST /categories | name, kind=income/expense |
| Editar nombre | PATCH /accounts/{id} o /categories/{id} | name; X-Expected-Version |
| Archivar | DELETE /accounts/{id} o /categories/{id} | Sin cuerpo; X-Expected-Version |
| Restaurar | PATCH /accounts/{id} o /categories/{id} | archived:false booleano; X-Expected-Version |
| Revisar un conflicto | GET /accounts/{id} o /categories/{id} | Recupera la versión actual para revisión explícita |

Todas las rutas requieren Bearer. El backend obtiene el propietario del token;
la web nunca envía user_id. Nombres, IDs y versiones mantienen los tipos definidos
en la API. Las cuentas conservan tipo y moneda; las categorías conservan su tipo.
Al editar, estos selectores quedan deshabilitados y solo se transmite name.

Los nombres se validan en cliente y servidor: entre 1 y 100 caracteres Unicode,
sin controles ASCII y con extremos recortados. No se usa maxlength de UTF-16 que
trunque nombres con emojis. Los mensajes de validación se asocian a cada campo.
La API conserva la autoridad sobre todas las reglas y restricciones.

Los listados usan paginación real de diez filas, muestran su página y permiten
Anterior/Siguiente. Cambiar el estado/tipo vuelve a página 1. Una página que quedó
fuera de rango tras archivar se ajusta a la última disponible. Un alta confirmada
restablece el filtro activo/sin tipo y abre la última página para mostrar lo nuevo.

Las cuentas muestran su saldo vigente con moneda, formateado como cadena decimal
exacta. No hay suma entre monedas ni edición directa del saldo. Crear una cuenta
produce saldo cero; los movimientos modificarán el saldo mediante la API existente.
Archivar conserva el saldo y la historia. En categorías se permite reutilizar un
nombre archivado; restaurarlo puede fallar si ya existe una activa del mismo tipo
con ese nombre, sin distinguir mayúsculas. Se puede editar el nombre de la archivada
y restaurarla después. El error 409 del servidor se muestra sin omitir la regla.

## Versiones y guardados

Cada fila conserva la versión string recibida. PATCH/DELETE envían ese valor sin
comillas en X-Expected-Version. La web no sustituye una versión obsoleta antes de
escribir ni reintenta la operación automáticamente.

Un 409 VERSION_CONFLICT bloquea el guardado. **Cargar versión actual** hace GET,
reemplaza el borrador de nombre y permite revisar antes de guardar. Para archivo o
restauración, vuelve a presentar la confirmación con los datos actuales. Si el
estado solicitado ya se alcanzó en otra sesión, se informa y actualiza el listado
sin volver a escribir. **Cancelar operación** descarta el intento y relee la lista.

Archivar/restaurar requieren confirmación en un dialog nativo, con el nombre y el
efecto de la acción. Cancelar no escribe. Durante un guardado se deshabilitan los
controles afectados y se evita cambiar de sección; el cierre de sesión sigue
disponible fuera del dialog. Los eventos de envío repetidos no crean varios POST.

Si una escritura termina con fallo de red, respuesta inesperada o error del servidor,
su resultado puede ser incierto. La web bloquea otro envío y la navegación entre
secciones hasta **Revisar estado**. Esta acción hace GET con todos los estados y tipos,
abre la última página y limpia el formulario solamente si pudo obtener el listado.
El usuario revisa el resultado antes de cargar otra operación. No se anuncia que
un alta falló definitivamente ni se vuelve a enviar un POST automáticamente.
Este bloqueo vive en memoria; una recarga vuelve a consultar el servidor. Las altas
de catálogo no tienen replay de idempotencia en la API.

Los cambios y los guardados inciertos invalidan el dashboard. Volver a Resumen
consulta el período seleccionado, conservando los filtros y recuperando nombres
actuales. Los cambios hechos externamente pueden consultarse con Actualizar lista
o Aplicar filtros del resumen.

## Sesión, seguridad y diseño

Cambiar de catálogo cancela lecturas anteriores. Las respuestas solo pueden
actualizar la generación y el usuario actuales. Logout/vencimiento cancelan
peticiones pendientes y limpian nombres, formularios, tablas y dialog. Un POST
cancelado por logout puede haber sido confirmado en el servidor; nunca se repite
ni se conserva su respuesta en una sesión posterior. Un 401 vuelve al acceso.

Un fallo de lectura limpia la tabla y ofrece Actualizar lista; no presenta el
resultado previo como si fuera actual. Los datos del catálogo no se guardan en
storage. Solo permanecen token/vencimiento según etapa 3.1. Las consultas y
escrituras usan el mismo cliente fetch, timeout y envelope JSON de la API.

Se crean nodos de texto para nombres, saldos y errores: no hay innerHTML de datos
del usuario. La CSP se conserva y los recursos son locales. El módulo nuevo está
incluido en la lista cerrada del router de desarrollo y en el COPY del backend
para Docker. No se añadieron dependencias de producción ni frameworks.

Los formularios tienen etiquetas, descripciones, errores asociados y foco visible.
El dialog conserva foco modal y permite cancelar; mientras escribe evita un cierre
accidental. En móvil, las filas se representan como tarjetas con etiquetas por
campo. Se conserva el HTML semántico de tabla y sus encabezados accesibles.

## Archivos

| Archivo | Cambio |
|---|---|
| backend/public/app/assets/catalog.js | Controlador compartido de cuentas/categorías, formularios, páginas, versiones y conflictos |
| backend/public/app/assets/api.js | Soporte de cabeceras adicionales para X-Expected-Version |
| backend/public/app/assets/app.js | Navegación, limpieza de sesión e invalidación de resumen |
| backend/public/app/assets/dashboard.js | Actualización conservando el período elegido |
| backend/resources/web/app.html | Pantalla de gestión y dialog de confirmación |
| backend/public/app/assets/styles.css | Formularios, tablas/tarjetas y estados responsive |
| tools/catalog_browser.mjs | Suite Chrome con API y datos sintéticos reales |
| backend/tests/web_browser.py | Añade el catálogo a la orquestación existente |

## Cómo ejecutar y probar

Con el entorno configurado según las guías anteriores:

```bash
docker compose up --build -d --wait
```

Abrir [http://127.0.0.1:8080/app/](http://127.0.0.1:8080/app/) e ingresar. Una base
de etapa 3.2 no necesita SQL nuevo ni reinicialización de volúmenes. La web no
requiere npm para funcionar. El arranque nativo con PHP 8.5/PostgreSQL 18 y variables
DB_* sigue documentado en [etapa 3.1](frontend-etapa-3.1.md).

1. En Cuentas, crear Banco ARS y Billetera USD. Cada una debe aparecer con saldo
   0,00 en su moneda. Editar un nombre y comprobar que tipo/moneda se conservan.
2. Archivar una cuenta; cancelar primero para comprobar que no cambia. Confirmar
   después, elegir Archivadas y restaurarla. Con movimientos, el saldo se conserva.
3. En Categorías, crear Comida/Gasto y Trabajo/Ingreso. Filtrar por tipo y estado.
   Un nombre activo duplicado del mismo tipo debe mostrar error por campo.
4. Archivar una categoría, crear otra con su mismo nombre/tipo y tratar de restaurar
   la primera: debe informar conflicto. Renombrar la archivada permite restaurarla.
5. Con dos pestañas autenticadas, cargar una fila en ambas; editar en una y tratar
   de editar/archivar con la otra. Revisar la versión actual o cancelar la operación.
   Las pestañas no sincronizan listas automáticamente.
6. Crear más de diez recursos y recorrer páginas. Probar a 320/390 px y con teclado.
   Cerrar sesión debe limpiar el catálogo; otra persona solo verá sus propios datos.

Pruebas reproducibles con las dependencias de las etapas anteriores:

```bash
npm ci --ignore-scripts --no-audit --no-fund
python3 tools/run_database_checks.py --php-bin /ruta/a/php --web-tests
```

Agregar --bin-dir y --share-dir para PostgreSQL 18 si corresponde. Se requieren
Node >=20, Chrome (o CHROME_BIN) y las dependencias Python fijadas en
tools/requirements-validation.txt. WEB_SCREENSHOTS=1 guarda capturas de datos
ficticios en `.artifacts/`, excluido de Git y Docker. El runner elimina su clúster,
procesos y usuarios sintéticos; no apuntarlo a una base de producción.

La suite de catálogo verifica altas sin POST duplicados, límites Unicode, cambios
de nombre, campos inmutables, conflictos reales, cancelación, archivo/restauración,
duplicados, filtros, paginación, saldo agregado `199999999999999999.98` exacto,
nombres con HTML, error de lectura y un POST confirmado cuya respuesta se pierde.
También comprueba respuestas tardías tras cambiar de catálogo/logout, 401,
aislamiento entre usuarios, CSP y anchos 320/390/768/1440.

Se mantiene la regresión SQL/OpenAPI, 49 casos JSON, 87 aserciones PHP y 3777 HTTP,
las cinco pruebas Node de dinero/fechas y las suites Chrome previas.
Verificado el 17/12/2026: 96 comprobaciones Chrome de catálogo, 75 de autenticación
y 59 de dashboard, 230 en total. Pasaron la revisión sintáctica de los 70 archivos
PHP y todos los módulos JS, y la inspección de capturas de escritorio/móvil.
La evidencia
corresponde a PHP/PostgreSQL nativos y Chrome headless. Docker Engine no está
disponible: la ejecución bajo Apache en contenedor, otros navegadores y dispositivos
móviles reales siguen pendientes. No se desplegó en OCI.

Siguiente etapa, tras confirmación: **3.4, registro y listado de movimientos con filtros**.
