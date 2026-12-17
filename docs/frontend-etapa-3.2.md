# fipephp — Fase 3, etapa 3.2: dashboard de balance y categorías

Registro histórico de etapa 3.2. La entrega vigente añade gestión web de catálogos:
[frontend-etapa-3.3.md](frontend-etapa-3.3.md).

El login y la recarga de una sesión válida abren **Resumen**. **Mi cuenta** mantiene
el perfil y su actualización. Esta entrega consulta datos financieros reales; los
formularios de gestión y movimientos corresponden a etapas posteriores.

## Diseño y contrato compartido

No hay migraciones sobre 001+002 ni cambios al contrato REST `1.0.0-draft.8`.
Web y API comparten origen y autenticación Bearer. Los endpoints usados son:

| Método/ruta bajo /api/v1 | Uso |
|---|---|
| GET /summary?from=YYYY-MM-DD&to=YYYY-MM-DD[&currency=ARS\|USD] | Apertura, flujos, neto, cierre y categorías por moneda |
| GET /categories?archived=all&per_page=100&page=N | Resolver nombres/tipo/archivo, recorriendo todas las páginas |
| Auth y GET /me | Se conserva el flujo de etapa 3.1 |

Los filtros Desde/Hasta son fechas contables inclusivas entre 1900 y 9999. El mes
inicial se calcula en la zona horaria del usuario, incluso cuando el mes UTC es
distinto. Todas consulta las monedas de las cuentas propias; ARS/USD permite
aislar una moneda. No se suman ni convierten monedas. No se usa el saldo vigente
de cuentas para representar un cierre histórico.
El selector nativo de fechas usa el formato del navegador; el encabezado del
resultado identifica explícitamente el período en DD/MM/AAAA.

Cada sección presenta apertura, ingresos, gastos positivos, neto y saldo al cierre.
El backend excluye transferencias internas y movimientos borrados, conserva cuentas
archivadas y calcula todos los importes del resumen en un único SELECT. Los nombres
y el estado de categorías se resuelven luego desde el catálogo; pueden reflejar
una edición posterior, sin alterar los importes del snapshot del resumen.

Los gastos e ingresos se desglosan por categoría y se ordenan por importe exacto,
de mayor a menor. Se incluyen las archivadas utilizadas en el período, con una
etiqueta visible. Las tablas tienen encabezados y los medidores proporcionales
incluyen nombre y porcentaje accesibles. No se calcula variación contra otro mes
ni se muestran indicadores o movimientos ficticios.

## Precisión monetaria

`money.js` acepta cadenas decimales con dos posiciones, sin exponentes ni coerción.
El formato `199.999.999.999.999.999,98` se construye agrupando caracteres, conservando
todos los dígitos. En pantallas pequeñas los importes pueden partirse entre grupos
de miles; no se truncan ni se reemplazan por abreviaturas.

Para comprobar identidades y calcular proporciones se convierten a centavos BigInt.
Nunca se usa Number/parseFloat para dinero. Los porcentajes se redondean con enteros
a una décima: `(parte * 1000 + total / 2) / total`; se muestra por ejemplo `66,7 %`.
Los medidores reciben un entero entre 0 y 1000, solo para representación visual.
El redondeo independiente puede hacer que porcentajes mostrados no sumen exactamente
100,0 %; los importes de cada categoría y los totales siempre conservan su precisión.

Se comprueba `net=income-expense`, `closing_balance=opening_balance+net` y que las
categorías sumen cada flujo. Si el servidor devuelve importes numéricos o un resumen
incoherente, se informa un error y no se presentan números dudosos.

## Carga, errores y sesión

- Al cambiar un filtro, se cancela la petición pendiente, se eliminan los importes
  anteriores y se pide Aplicar filtros. La consulta terminada identifica sus fechas
  y moneda. Repetir el mismo envío mientras está pendiente no duplica el GET.
- Si llegan respuestas fuera de orden, solo puede actualizar la vista la consulta
  vigente de la sesión actual. Logout y vencimiento cancelan pendientes y vacían
  los datos financieros del DOM.
- Un 401 en resumen o catálogo termina la sesión local. Un fallo de red/servicio
  del resumen muestra error y Reintentar consulta; no se convierte en un saldo cero.
- Si solo falla el catálogo, se conservan los importes válidos del resumen, se indica
  el problema y se identifican categorías faltantes por ID. Aplicar filtros reintenta
  también los nombres. No se presenta un nombre inventado.
- Sin cuentas para la selección, se muestra estado vacío. Una moneda con cuentas
  pero sin movimientos aparece con ceros; puede conservar apertura si hubo historia.
- Los datos financieros, filtros y nombres de categorías no se persisten en storage.
  El token/vencimiento mantienen exclusivamente sessionStorage según la etapa 3.1.

Todo texto de usuario se añade con nodos de texto. Se conserva la CSP sin scripts,
estilos inline ni recursos remotos. Los assets nuevos están en la lista cerrada de
WebPage para desarrollo y son archivos locales bajo el DocumentRoot de Apache.
No hay dependencias adicionales de producción ni compilación del frontend.

## Archivos de esta etapa

| Archivo | Responsabilidad |
|---|---|
| backend/public/app/assets/dashboard.js | Filtros, ciclo de consultas, catálogo paginado y representación |
| backend/public/app/assets/money.js | Parseo exacto, formato y proporciones |
| backend/public/app/assets/api.js | Cancelación mediante AbortSignal y acceso opcional al meta del envelope |
| backend/public/app/assets/app.js | Navegación y limpieza del dashboard al cambiar de sesión |
| backend/resources/web/app.html | Pantalla Resumen y navegación funcional |
| backend/public/app/assets/styles.css | Cards por moneda, tablas, medidores y adaptación desde 320 px |
| tools/money.test.mjs | Casos de precisión, redondeo, calendario y zona horaria |
| tools/dashboard_browser.mjs | Integración real y errores simulados en Chrome |
| backend/tests/web_browser.py | Orquestación de las suites Node/Chrome sobre base desechable |

`api.js` sigue devolviendo data por defecto para no cambiar los consumidores de
autenticación. Con withMeta devuelve `{data,meta}` al código que pagina el catálogo;
esto no modifica ninguna respuesta REST del servidor.

## Cómo ejecutar y comprobar

Con el entorno configurado de [etapa 3.1](frontend-etapa-3.1.md):

```bash
docker compose up --build -d --wait
```

Abrir [http://127.0.0.1:8080/app/](http://127.0.0.1:8080/app/), ingresar y consultar
Resumen. No se necesita npm para ejecutar la web. Una base de etapa 3.1 no necesita
SQL adicional ni reinicialización de volúmenes. Sin Docker, usar PHP 8.5 y PostgreSQL
18 como indica esa guía; no usar el servidor PHP de desarrollo en producción.

Comprobación manual:

1. Con un usuario nuevo, observar el estado vacío. Se necesita una cuenta propia
   para que aparezca su moneda. Hasta disponer de los formularios de gestión, las
   guías [catálogo](backend-etapa-2.3.md) y [movimientos](backend-etapa-2.4.md) permiten
   crear datos de prueba por API, utilizando el token del mismo usuario.
2. Seleccionar un rango que contenga movimientos y Aplicar filtros. Comparar cada
   moneda con GET /summary usando exactamente from/to/currency y el mismo usuario.
3. Elegir ARS y luego USD: no deben mezclarse ni sumarse. Cambiar las fechas limpia
   inmediatamente el resultado anterior. Un Desde posterior a Hasta marca el campo.
4. Consultar un período histórico y comprobar que un gasto posterior no cambia su
   cierre. Las transferencias entre cuentas propias no modifican los flujos.
5. Archivar una categoría utilizada: debe conservar su importe y aparecer Archivada.
   Simular un fallo de red: se debe poder reintentar y recuperar la consulta.
6. Probar a 320/390 px y con teclado. Navegar entre Resumen y Mi cuenta conserva la
   selección dentro de la sesión actual. Cerrar sesión elimina importes y token.

## Pruebas automatizadas

Node >=20, Chrome y dependencias de desarrollo fijadas en package-lock.json:

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm test
python3 tools/run_database_checks.py --php-bin /ruta/a/php --web-tests
```

Agregar `--bin-dir` y `--share-dir` si las herramientas PostgreSQL 18 no están en PATH.
Las dependencias Python se instalan desde tools/requirements-validation.txt, como en
las etapas anteriores. Opcionalmente CHROME_BIN selecciona el ejecutable compatible;
WEB_SCREENSHOTS=1 guarda capturas con datos sintéticos en `.artifacts/`, ignorado por
Git/Docker. No se generan trazas ni archivos con tokens o contraseñas.

El runner prepara y elimina su propio clúster sin TCP y usa un servidor PHP de puerto
aleatorio. Ejecuta SQL/PHP/HTTP, las pruebas Node y ambas suites Chrome; los fixtures
del dashboard se crean por API y se limpian con un prefijo sintético exclusivo.
Incluyen dos usuarios, más de 100 categorías, monedas independientes, archivo,
apertura histórica, transferencias, un gasto posterior al período y agregados grandes.
No ejecutar estas pruebas contra datos de producción.

Verificado el 17/12/2026: 87 aserciones PHP con PDO, 3777 HTTP, 49 casos JSON,
validaciones SQL/OpenAPI y las cinco pruebas Node de dinero/calendario/zona.
Pasaron 75 comprobaciones Chrome de autenticación y 59 del dashboard (134 en total).
Las suites cubren estados de error, paginación,
aislamiento, cancelación y cuatro anchos (320, 390, 768 y 1440 px). Se inspeccionaron
las capturas de escritorio y móvil.

Esta evidencia usa PHP/PostgreSQL nativos y Chrome headless. Docker Engine no está
disponible: build/ejecución Apache en contenedor siguen pendientes. No se desplegó
en OCI ni se verificó aún un dispositivo móvil real u otros navegadores.

La etapa se detiene aquí. Siguiente, tras confirmación: **3.3, gestión web de cuentas
y categorías**, antes del registro/listado de movimientos.
