# fipephp — Fase 3, etapa 3.4: registro e historial de movimientos

Registro histórico de etapa 3.4. La entrega vigente está documentada en
[frontend-etapa-3.5.md](frontend-etapa-3.5.md).

La sección Movimientos permite registrar ingresos, gastos y transferencias entre
cuentas propias, y consultar el historial con filtros y páginas. Esta etapa no
añade edición ni baja de movimientos a la web; esos endpoints ya existen en el
backend y se propone integrarlos en etapa 3.5, tras confirmación.

No hay migraciones nuevas sobre 001+002 ni cambios al contrato `1.0.0-draft.8`.

## Formulario y contrato

| Operación bajo /api/v1 | Uso |
|---|---|
| GET /accounts?archived=all&per_page=100&page=N | Cuentas propias para selección y nombres históricos |
| GET /categories?archived=all&per_page=100&page=N | Categorías propias, recorriendo todas las páginas |
| POST /transactions | Registro con Bearer e Idempotency-Key UUID v4 |
| GET /transactions | Historial propio con filtros y metadatos de paginación |

El formulario transmite kind, account_id, destination_account_id, category_id,
currency, amount, occurred_on y description. IDs e importe son strings; relaciones
no usadas son null. La moneda se obtiene de la cuenta de origen, sin selector
independiente que permita una combinación incompatible.

Ingreso/gasto requiere cuenta activa y categoría activa del tipo correspondiente.
Transferencia requiere cuentas activas distintas, de la misma moneda, y categoría
null. Los selectores excluyen referencias archivadas para crear, pero las conservan
para filtros y nombres históricos. Las referencias se consultan al entrar y con
Actualizar cuentas y categorías. Si esa consulta falla, se bloquea el formulario
hasta actualizar; el historial puede seguir mostrándose con nombres anteriores o
referencias por ID, y se informa ese límite. El servidor revalida siempre el estado.

El importe usa input de texto con teclado decimal. Admite coma o punto, sin miles,
exponentes, signos ni más de dos posiciones decimales. Por ejemplo `001250,5` se
normaliza a `"1250.50"`. No se acepta `1.000` como mil ni se redondea una tercera
posición. El mínimo es 0,01 y el máximo 99999999999999999,99. money.js normaliza
cadenas y usa BigInt para validar positividad; nunca convierte dinero a Number.

La fecha inicial es hoy en la zona del usuario. La creación admite fechas reales
entre 1900 y hoy en esa zona; no compara el día UTC del navegador con el día
contable. El backend aplica su propia validación con reloj de servidor. dates.js
comparte calendario/mes/zona con Resumen, preservando los exports previos.
El selector nativo muestra el formato del navegador; las filas usan DD/MM/AAAA.

Descripción es opcional y admite hasta 500 caracteres Unicode, sin NUL. Conserva
espacios y saltos de línea. No se usa maxlength de UTF-16 para truncar emojis.
Los errores se asocian a los campos y el servidor mantiene la autoridad final.

## Confirmación y reintentos

Antes de enviar se genera un UUID v4 con crypto.getRandomValues y se congela una
copia del cuerpo. Un doble submit durante la petición no repite el POST. No hay
reintento automático de escrituras.

Ante fallo de red, error del servidor o respuesta inválida, no se sabe si el alta
se confirmó. El formulario conserva el snapshot en memoria y queda bloqueado.
**Reintentar este registro** envía el mismo UUID y el mismo cuerpo, aunque cambie
el DOM del formulario. La API reproduce el recibo original o confirma la primera
escritura, sin generar otro movimiento. Mientras esté pendiente, cambiar de sección
se bloquea para no perder el contexto. El cierre de sesión permanece disponible.

**Consultar historial** abandona explícitamente ese reintento, limpia el formulario
y consulta todo el historial. No reenvía el POST. El usuario debe revisar antes de
registrar otra operación. Los errores definitivos 4xx (excepto 401 que termina la
sesión) permiten corregir el formulario; no se repite automáticamente una petición.

Tras un 201 se verifica el movimiento devuelto contra el cuerpo enviado, se limpia
el formulario y se consulta el listado actual, restableciendo filtros a todo el
historial. Un registro antiguo puede aparecer en páginas posteriores por su fecha.
El mensaje confirma la solicitud; no presenta el recibo como una fila actual.
Si el movimiento original fue editado o borrado desde otra sesión, un replay conserva
el recibo original, pero el listado refleja el estado vigente. Un movimiento borrado
no se vuelve a crear, incluso si también se archivaron sus referencias.

La clave y el cuerpo pendiente viven solo en memoria. No se guardan movimientos,
descripciones o filtros en storage. El evento beforeunload solicita la protección
nativa del navegador ante una salida con un registro pendiente; el navegador decide
si muestra el aviso. Recargar, cerrar o terminar sesión puede perder el reintento.
Antes de volver a registrar manualmente, revisar el historial. No se promete
deduplicación para una nueva solicitud con una clave diferente tras perder el estado.

Logout/vencimiento cancelan peticiones y limpian formulario, relaciones, filas y
snapshot. Un POST puede haber llegado a confirmarse pese a esa cancelación, pero
su respuesta tardía no aparece en otra sesión. Un 401 devuelve al acceso.

## Historial, filtros e integración

El listado muestra fecha, tipo, descripción, cuentas/categoría e importe con moneda.
Los importes son positivos; el tipo identifica ingreso/gasto/transferencia. No se
suman monedas. Las transferencias se muestran una sola vez, con origen y destino.

Filtros opcionales: from/to inclusivos, kind, currency, account_id y category_id.
Cuenta incluye origen **o** destino de una transferencia. Las referencias archivadas
siguen disponibles. Sin fechas no se acota la historia; los filtros sí pueden usar
extremos futuros válidos. Un rango invertido se rechaza antes de consultar.

Cada página contiene hasta diez movimientos y usa meta.page/per_page/total. El
orden lo define el backend: occurred_on DESC, id DESC. Cambiar un filtro cancela la
lectura y elimina el resultado anterior; Aplicar filtros consulta la nueva selección.
Las páginas recorren la selección confirmada. Ver todo el historial elimina filtros.

Las respuestas anteriores solo pueden actualizar su generación y sesión. Un fallo
de lectura limpia filas e informa cómo actualizar; no lo convierte en saldo cero.
Los nombres usan textContent/nodos de texto. No hay innerHTML de descripciones ni
referencias y se conserva la CSP y todos los assets locales. En móvil se presentan
tarjetas con etiquetas, conservando la tabla semántica y encabezados accesibles.

Los intentos de registro invalidan Resumen para volver a consultar al entrar,
también si su confirmación fue incierta. Cuentas consulta saldos actuales al volver
a esa sección. El formulario no calcula ni modifica un saldo directamente.

## Archivos

| Archivo | Responsabilidad |
|---|---|
| backend/public/app/assets/movements.js | Referencias, registro, snapshot/reintento e historial filtrado |
| backend/public/app/assets/dates.js | Calendario, día y mes en zona del usuario |
| backend/public/app/assets/money.js | Normalización exacta de entrada decimal, además de formato existente |
| backend/public/app/assets/app.js | Navegación y ciclo de sesión de Movimientos |
| backend/resources/web/app.html | Formulario, recuperación e historial |
| backend/public/app/assets/styles.css | Diseño responsive y estados accesibles |
| tools/movements_browser.mjs | Pruebas reales de integración web/API |
| tools/money.test.mjs | Siete casos Node de dinero y fechas |
| tools/run_database_checks.py | Ejecución completa y opción focalizada --web-only |

No se añaden dependencias de producción, frameworks ni compilación del frontend.
El módulo y la utilidad de fechas están en la lista cerrada de WebPage para php -S
y quedan incluidos por el COPY existente del backend para Apache/Docker.

## Cómo ejecutar y probar

Con el entorno configurado como en [etapa 3.1](frontend-etapa-3.1.md):

```bash
docker compose up --build -d --wait
```

Abrir [http://127.0.0.1:8080/app/](http://127.0.0.1:8080/app/) e ingresar. No se
necesita npm para usar la web. Una instalación de etapa 3.3 no necesita SQL nuevo
ni reinicialización del volumen. El arranque PHP nativo conserva sus variables DB_*.

1. Crear dos cuentas ARS y una USD desde Cuentas, y categorías Trabajo/Ingreso y
   Comida/Gasto desde Categorías.
2. En Movimientos registrar ingreso ARS 1000,20 y gasto 100,05. Registrar transferencia
   ARS 50,01 entre las dos cuentas; USD no debe aparecer como destino de la ARS.
3. Consultar Cuentas: origen 850,14, destino 50,01. Resumen conserva ingreso 1000,20,
   gasto 100,05 y neto 900,15; la transferencia no cambia esos flujos.
4. Aplicar filtros de fecha, tipo, moneda, cuenta de destino y categoría. Comprobar
   páginas con más de diez filas y selección de referencias archivadas.
5. Probar 0, una tercera posición decimal, fecha futura y descripción larga. Los
   campos deben indicar el error sin enviar una alta inválida.
6. Simular un fallo de respuesta al guardar: reintentar el mismo registro debe
   conservar una sola alta. Esta condición se prueba de forma controlada en la
   suite automatizada; no interrumpir una base real para recrearla.

Pruebas completas con Node >=20, Chrome/CHROME_BIN, PHP 8.5, PostgreSQL 18 y las
dependencias Python de tools/requirements-validation.txt:

```bash
npm ci --ignore-scripts --no-audit --no-fund
python3 tools/run_database_checks.py --php-bin /ruta/a/php --web-tests
```

Agregar --bin-dir/--share-dir de PostgreSQL si corresponde. Para iterar solo esta
pantalla con una base nueva desechable, sin repetir las suites PHP/HTTP:

```bash
WEB_TEST_SUITES=movements python3 tools/run_database_checks.py \
  --php-bin /ruta/a/php --web-only
```

--web-only conserva las pruebas SQL y activa las de web. WEB_TEST_SUITES permite
auth,dashboard,catalog,movements o una selección separada por comas; por defecto
corren todas. Las siete pruebas Node siempre se ejecutan. Esta opción focalizada
no reemplaza la regresión completa usada para entregar. Los procesos y datos son
desechables. No apuntar las suites a datos de producción.

WEB_SCREENSHOTS=1 guarda capturas con datos ficticios en `.artifacts/`, excluido de
Git/Docker, sin trazas ni credenciales. La suite cubre importes grandes y Unicode,
referencias paginadas/archivadas, saldos de transferencias, filtros, páginas,
respuestas perdidas, replay tras baja/archivo, cancelación y aislamiento de usuarios.

La evidencia usa PHP/PostgreSQL nativos y Chrome headless. Docker Engine no está
disponible: ejecución bajo Apache en contenedor, otros navegadores y dispositivos
reales siguen pendientes. No se desplegó en OCI.

Verificado el 17/12/2026: 96 comprobaciones Chrome de movimientos, 75 de acceso,
59 de dashboard y 96 de catálogo (326 en total); 87 aserciones PHP, 3777 HTTP,
siete pruebas Node y 49 casos JSON, con SQL/OpenAPI aprobados. Pasaron las revisiones
sintácticas de los 70 archivos PHP, módulos JS y runners Python. Se inspeccionaron
capturas de escritorio y móvil; se probaron anchos 320/390/768/1440.

Siguiente etapa propuesta, tras confirmación: **3.5, edición y baja de movimientos**.
