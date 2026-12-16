# Contrato REST — revisado en etapa 2.6

Estado: implementados salud, registro/login/logout, `/me`, monedas y CRUD de
cuentas/categorías/movimientos, con transferencias e idempotencia.
Resumen por período y presupuestos implementados. Fase 2 funcional completada.
Prefijo `/api/v1`.
Este documento y `openapi.json` definen el mismo contrato. Cambios incompatibles
posteriores requieren `/api/v2`; los clientes deben tolerar nuevos campos de respuesta.
Mientras sea un borrador sin desplegar, las correcciones se registran en la revisión
del contrato; esta entrega es `1.0.0-draft.8`.

## Convenciones compartidas

- HTTPS en despliegue. Peticiones y respuestas JSON UTF-8. `Content-Type: application/json`.
- IDs: cadenas de enteros positivos de hasta `9223372036854775807`. Nunca números JSON.
- Dinero de entrada: cadena canónica `^(0|[1-9][0-9]{0,16})\.[0-9]{2}$`,
  aplicada a la cadena completa, sin espacios ni salto de línea final; mayor que
  cero en movimientos/presupuestos. Máximo `99999999999999999.99`.
  Importes de salida: cadenas con dos decimales, con signo negativo si corresponde.
  Sumas agregadas pueden superar el máximo de un movimiento; no se recortan a 17 dígitos.
- PHP: PDO `pgsql`, parámetros preparados, importes como strings, agregación SQL NUMERIC
  y BCMath para operaciones en PHP. JavaScript: strings y, si hay que calcular,
  centavos `BigInt`; evitar `Number`/`parseFloat`. Kotlin: DTO String y `BigDecimal`.
- `occurred_on`: fecha contable `YYYY-MM-DD`, sin conversión a UTC. Rango 1900–9999,
  fechas futuras rechazadas según la zona IANA del usuario. No hay movimientos programados.
- Instantes de auditoría/token: RFC 3339 UTC con sufijo `Z`. Zona por defecto
  `America/Argentina/Buenos_Aires`; validar contra las zonas IANA del runtime.
- Mes de presupuesto en API: `YYYY-MM`; persistir como primer día del mes.
- Campos desconocidos, tipos incorrectos y cuerpos vacíos: `422`. `null` solo donde
  el contrato lo permite. PATCH: ausente conserva valor, `null` no equivale a ausente.
- Todo acceso deriva `user_id` del token: no se acepta en cuerpos ni filtros.
  Consultas y escrituras siempre filtran por usuario, incluidas vistas y agregados.
  Las claves foráneas compuestas refuerzan integridad, no sustituyen autorización.
- Recursos de otro usuario y movimientos borrados responden `404`, igual que inexistentes.
- Colecciones: `page=1`, `per_page=20` por defecto, máximo 100 por página;
  page entre 1 y 2147483647, en decimal canónico sin ceros iniciales. Página fuera de rango:
  lista vacía. Totales y página se leen en un snapshot de lectura consistente.
  Orden movimientos: `occurred_on DESC, id DESC`; resto `id ASC`. Paginación por offset,
  sin garantía de snapshot entre peticiones ante escrituras concurrentes.

## Respuestas

Éxito individual (`200` o `201`):

```json
{"data":{"id":"1"},"error":null,"meta":{"request_id":"trace-123"}}
```

Éxito colección (`200`):

```json
{"data":[],"error":null,"meta":{"request_id":"trace-123","page":1,"per_page":20,"total":0}}
```

Error:

```json
{"data":null,"error":{"code":"VALIDATION_ERROR","message":"Revisá los campos indicados.","fields":{"amount":["Debe ser una cadena positiva con dos decimales."]}},"meta":{"request_id":"trace-123"}}
```

`fields` siempre es un objeto de arrays de mensajes; `{}` si no aplica. Los clientes
deciden por HTTP y `code`, no por el texto traducible de `message`.
`request_id` identifica la petición en logs sin exponer SQL, trazas, tokens o hashes.
No usar `204`: logout y DELETE devuelven `200` con `data: {"id":"…"}`;
logout devuelve `data: {"revoked":true}`.

| HTTP | Código estable | Uso |
|---|---|---|
| 400 | BAD_JSON | JSON malformado o claves repetidas |
| 401 | UNAUTHENTICATED | Credenciales inválidas o token ausente/vencido/revocado |
| 403 | FORBIDDEN | Operación autenticada sin permiso |
| 404 | NOT_FOUND | Recurso no visible o inexistente |
| 405 | METHOD_NOT_ALLOWED | Método no soportado; incluir Allow |
| 409 | CONFLICT | Email/categoría/presupuesto duplicado, recurso archivado o clave de idempotencia reutilizada con otro cuerpo |
| 409 | VERSION_CONFLICT | Versión persistida desactualizada |
| 413 | PAYLOAD_TOO_LARGE | Cuerpo superior a 64 KiB |
| 415 | UNSUPPORTED_MEDIA_TYPE | Cuerpo con tipo distinto de JSON |
| 422 | VALIDATION_ERROR | Campos/filtros/referencias incompatibles |
| 428 | PRECONDITION_REQUIRED | PATCH/DELETE sin X-Expected-Version |
| 429 | RATE_LIMITED | Límite de solicitudes; incluir Retry-After |
| 500 | INTERNAL_ERROR | Error inesperado, sin detalles internos |
| 503 | UNAVAILABLE | Dependencia temporalmente no disponible |

Cabeceras: `Cache-Control: no-store`, `X-Request-Id` coincidente con meta.
`201` incluye `Location` del recurso. GET individual, POST y PATCH de recursos
versionados incluyen `X-Resource-Version: 1`, coincidente con `data.version`.
PATCH/DELETE requieren `X-Expected-Version: 1`, un entero positivo en texto, sin
comillas y dentro de BIGINT; `*`, listas o formatos distintos son `422`.
UPDATE/DELETE condicional por usuario, ID y versión dentro de una
transacción; sin escrituras perdidas. Un DELETE repetido devuelve `404` para
movimientos/presupuestos; no vuelve a modificar saldos.

Esta versión protege campos persistidos de la entidad. `balance`, `spent` y
`remaining` son agregados que pueden cambiar por movimientos sin incrementar la
versión de cuenta/presupuesto. Tampoco se versiona `meta.request_id`.
Por eso no se usa esa versión como ETag fuerte de la representación HTTP completa
ni se implementa If-Match en v1. Tras `409 VERSION_CONFLICT`, el cliente vuelve a
leer y muestra los cambios antes de permitir un nuevo envío; no sobrescribe automáticamente.

## Endpoints

Todos requieren `Authorization: Bearer <token>` salvo registro, login y salud.
El recurso `currencies` también requiere autenticación.

| Método | Ruta bajo /api/v1 | Resultado |
|---|---|---|
| GET, HEAD | /health/live | 200: proceso HTTP disponible |
| GET, HEAD | /health/ready | 200: runtime, conexión y esquema disponibles; 503 si DB/esquema no disponible |
| POST | /auth/register | 201: usuario; no crea sesión |
| POST | /auth/login | 200: token y usuario |
| POST | /auth/logout | 200: revoca solo token actual |
| GET | /me | 200: usuario actual |
| GET | /currencies | 200: colección de monedas, sin paginación |
| GET, POST | /accounts | 200: lista / 201: cuenta |
| GET, PATCH, DELETE | /accounts/{id} | 200: detalle / cambio / archivo |
| GET, POST | /categories | 200: lista / 201: categoría |
| GET, PATCH, DELETE | /categories/{id} | 200: detalle / cambio / archivo |
| GET, POST | /transactions | 200: lista / 201: movimiento |
| GET, PATCH, DELETE | /transactions/{id} | 200: detalle / cambio / baja lógica |
| GET, POST | /budgets | 200: lista / 201: presupuesto |
| GET, PATCH, DELETE | /budgets/{id} | 200: detalle / cambio / eliminación |
| GET | /summary | 200: saldos y flujo por moneda |

Todos los endpoints de esta tabla están implementados al cierre de etapa 2.6.
Las verificaciones de contenedores, integración final y despliegue corresponden
a sus etapas posteriores.

### Salud — implementada en etapa 2.1

`GET /health/live` no abre conexión a base. Respuesta:

```json
{"data":{"status":"ok"},"error":null,"meta":{"request_id":"trace-123"}}
```

`GET /health/ready` comprueba extensiones PHP requeridas, Argon2id, conexión PDO
y existencia de las tablas/vistas iniciales. Respuesta exitosa:

```json
{"data":{"status":"ready"},"error":null,"meta":{"request_id":"trace-123"}}
```

Una base inaccesible o sin esquema devuelve `503 UNAVAILABLE` con `Retry-After: 5`.
Configuración inválida o extensiones faltantes devuelven `500 INTERNAL_ERROR`.
No se exponen versiones, hosts, credenciales, SQL ni nombres de tablas.
HEAD conserva status y cabeceras, omite el cuerpo. Métodos distintos: `405` con
`Allow: GET, HEAD`. Los endpoints aún no implementados responden `404` en esta etapa.
La base compartida de HTTP normaliza errores de aplicación; errores de protocolo
rechazados antes por Apache o un futuro proxy pertenecen a esa capa del servidor.

## Autenticación — implementada en etapa 2.2

Registro: `{"name":"Alejandro","email":"alejandro@example.com","password":"una-frase-larga-segura"}`.
Nombre 1–100 caracteres Unicode tras trim de espacios Unicode; no admite controles
ASCII internos. Email ASCII válido hasta 254, trim y minúsculas; IDN/EAI no admitidos
en v1. Contraseña 12–128 caracteres Unicode, sin NUL, sin trim ni truncado.
Login admite contraseña de 1–128 caracteres sin NUL, para responder 401 a una
credencial corta incorrecta. Campos ausentes, null, tipos incorrectos o desconocidos: 422.
Hash Argon2id en PHP, 65536 KiB, 3 pasadas, 1 hilo; actualización del hash en login
correcto si cambian los parámetros. No devolver contraseña/hash.
Usuario: `{id,name,email,timezone,created_at,updated_at}`.

Login: `{"email":"alejandro@example.com","password":"una-frase-larga-segura"}`.
Respuesta data: `{token,token_type:"Bearer",expires_at,user}`. Token opaco aleatorio
de 32 bytes, base64url sin padding; guardar solo SHA-256 binario de 32 bytes.
Duración absoluta de sesión: 24 horas, sin refresh en v1; nueva autenticación al
vencer. Logout marca `revoked_at`. No registrar Authorization ni cuerpos de auth.
401 de login genérico para no distinguir usuario inexistente/contraseña errónea.
Cuando el email no existe se ejecuta una verificación con un hash Argon2id artificial
del mismo costo. Esto evita omitir el trabajo criptográfico; no garantiza tiempos
de respuesta idénticos de extremo a extremo.

El token se acepta exclusivamente en `Authorization: Bearer <token>`. El nombre
del esquema no distingue mayúsculas y puede separarse del token con uno o más
espacios ASCII. No se acepta desde cookies, query ni cuerpo. Los 401 incluyen
`WWW-Authenticate: Bearer realm="finanzas"`. No hay rotación/refresh automático.
La identidad siempre proviene del token validado; `/me` no admite user_id ni otros
parámetros de consulta. Ninguna ruta de autenticación admite query params.
Logout no admite cuerpo, devuelve `{"data":{"revoked":true},...}` y solo afecta
al token actual. Repetirlo o usar un token vencido/revocado devuelve 401.
HEAD `/me` realiza la misma autenticación y omite el cuerpo.

### Límites de intentos

Registro y login consumen un intento después de validar cuerpo y campos, tanto
si la operación tiene éxito como si falla por credenciales/email duplicado:

| Operación | Máximo por IP directa | Ventana |
|---|---:|---|
| Registro | 5 | 3600 segundos desde primer intento |
| Login | 20 | 900 segundos desde primer intento |

Contadores atómicos en PostgreSQL, compartidos entre workers. El intento siguiente
al máximo responde `429 RATE_LIMITED`, con `Retry-After` entero positivo.
Rechazar un intento no extiende la ventana. Al vencer, el próximo intento inicia
una nueva ventana. Se usa REMOTE_ADDR, ignorando X-Forwarded-For y similares;
la configuración de proxies de confianza se resolverá al desplegar en fase 5.
Se guarda SHA-256 de la dirección en el contador, no el texto de IP. La migración
`002_auth_rate_limits.sql` es necesaria para esta etapa.

## Monedas — implementadas en etapa 2.3

`GET /currencies` requiere token y devuelve `data` como array ordenado por código:
`[{"code":"ARS","minor_units":2},{"code":"USD","minor_units":2}]`.
No admite query params ni paginación. HEAD soportado.

## Cuentas — implementadas en etapa 2.3

POST: `{"name":"Banco","type":"bank","currency":"ARS"}`.
Tipos `cash|bank|wallet`; nombre trim Unicode, 1–100 caracteres, sin controles
ASCII internos. Moneda debe existir en currencies. No hay unicidad de nombres
de cuentas: se distinguen por ID.
PATCH admite solo `name`, `archived` (booleano); cuerpo con al menos un campo.
Tipo y moneda inmutables. DELETE equivale a archivar; un segundo DELETE puede
archivar otra vez solo si lleva la versión vigente. GET individual incluye archivadas.

Cuenta: `{id,name,type,currency,balance,archived,version,created_at,updated_at}`.
`version` es string. `balance` incluye todos los movimientos vigentes de esa cuenta.
Ejemplo: `{"id":"1","name":"Banco","type":"bank","currency":"ARS","balance":"900.05","archived":false,"version":"1","created_at":"2026-12-11T15:00:00Z","updated_at":"2026-12-11T15:00:00Z"}`.

Filtro GET colección: `archived=false|true|all` (default false) y paginación.
Cuenta nueva inicia en cero; el saldo inicial se registra explícitamente como
ingreso o gasto con categoría propia y participa en los flujos de ese período.
Se permiten saldos negativos. No hay créditos, cuotas, conciliación ni divisas en v1.
Archivar no oculta su historia ni su saldo en el resumen patrimonial.

## Categorías — implementadas en etapa 2.3

POST: `{"name":"Comida","kind":"expense"}`. `kind=income|expense`.
PATCH solo `name`, `archived`; tipo inmutable. DELETE archiva.
Categoría: `{id,name,kind,archived,version,created_at,updated_at}`.
Nombres activos únicos por usuario y tipo, ignorando mayúsculas/espacios extremos
según collation de la base. Restaurar una categoría que colisiona: `409`.
Filtros: `kind`, `archived=false|true|all` (default false), paginación.
Nombre con las mismas reglas de cuentas. Una categoría archivada deja libre su
nombre; restaurarla puede colisionar con una nueva categoría activa del mismo tipo.

### Reglas comunes de cuentas y categorías

Todas las operaciones derivan el propietario del token. Con ID/entrada/cabecera
de versión válidos, un recurso ajeno e inexistente producen el mismo 404.
Formatos inválidos de ID/versiones/filtros se rechazan antes de consultar el recurso.
GET individual incluye archivados y X-Resource-Version; HEAD soportado.
POST devuelve Location y X-Resource-Version, y no admite query params.
PATCH y DELETE requieren X-Expected-Version; ausente 428, malformado 422,
desactualizado 409 VERSION_CONFLICT. PATCH admite exclusivamente name/archived;
DELETE no admite cuerpo y devuelve únicamente `data: {"id":"…"}`.
GET individual, PATCH y DELETE no admiten query params.

Un cambio aceptado, incluido rearchivar o enviar el mismo valor, incrementa la
versión exactamente una vez. Una operación rechazada no modifica datos ni versión.
Una restauración con nombre de categoría duplicado devuelve 409 CONFLICT y revierte
todo el cambio. No se eliminan físicamente cuentas/categorías.

Los filtros de colección solo admiten los nombres documentados, sin repeticiones
ni notación de arrays. Se rechazan, por ejemplo, `page=1&page=2`, `page[]=1`,
`user_id=2` y escapes URL/UTF-8 inválidos. `archived` usa literales minúsculos.
Lista y total comparten snapshot; el orden es id ascendente. Los saldos son strings
exactos y no forman parte de la versión de metadatos. Si una escritura no puede
completarse por timeout, deadlock o fallo transitorio de serialización, se responde
503 UNAVAILABLE con Retry-After, sin exponer SQL.

## Movimientos — implementados en etapa 2.4

POST ingreso/gasto:

```json
{"kind":"expense","account_id":"1","destination_account_id":null,"category_id":"2","currency":"ARS","amount":"100.05","occurred_on":"2026-12-11","description":"Supermercado"}
```

POST transferencia:

```json
{"kind":"transfer","account_id":"1","destination_account_id":"2","category_id":null,"currency":"ARS","amount":"200.02","occurred_on":"2026-12-11","description":"Retiro de efectivo"}
```

Obligatorios: `kind,account_id,currency,amount,occurred_on` y `category_id` en
ingreso/gasto, `destination_account_id` en transferencia. Los otros dos campos
de relación se normalizan a null cuando están ausentes. `description` opcional,
default vacío, hasta 500 caracteres Unicode, sin NUL; se conservan espacios y
saltos de línea. Kind y currency inmutables tras crear.
PATCH permite `account_id,destination_account_id,category_id,amount,occurred_on,description`;
validar el recurso resultante completo, con al menos un campo de cambio.

Referencias ajenas: `404`. Referencias propias con tipo/moneda incompatible: `422`.
Referencia del recurso resultante archivada al crear o editar: `409`; primero
desarchivar o sustituirla por una referencia propia activa en ese PATCH.
Se permite borrar movimientos históricos con referencias archivadas. Ingreso/gasto
requiere categoría de su mismo tipo. Transferencia requiere cuentas distintas de la
misma moneda y categoría null. Toda operación es atómica; no existen mitades de transferencia.

Movimiento: campos POST normalizados más `{id,version,created_at,updated_at}`.
DELETE establece `deleted_at`; desaparece de listas y saldos sin borrar su historial
de persistencia. No hay restauración en v1. PATCH modifica la fila y versión;
auditoría completa de revisiones y libro contable inmutable quedan fuera de v1.

Filtros: `from,to` inclusivos, `kind`, `account_id` (origen O destino), `category_id`,
`currency`, paginación. Fecha sin filtro no acota el historial. Si están ambas,
`from <= to`. Sin búsqueda libre ni orden configurable inicialmente.
Filtro account_id/category_id ajeno o inexistente: 404; propio archivado se permite.
GET de detalle, POST, PATCH y DELETE no admiten query params. DELETE no admite
cuerpo. GET soporta HEAD. PATCH/DELETE requieren X-Expected-Version con las reglas
compartidas; falta 428, formato inválido 422 y versión obsoleta 409 VERSION_CONFLICT.
Un movimiento borrado responde 404 en detalle, edición o una segunda baja.

Los listados se ordenan por occurred_on DESC, id DESC; lista y total se leen desde
un mismo snapshot. Los filtros de fecha admiten extremos futuros válidos; el
rechazo de fechas futuras se aplica al crear/editar, según timezone del usuario.

### Reintentos de creación

POST /transactions requiere `Idempotency-Key` UUID v4. Ausente/formato inválido: `422`.
Mismo usuario+clave+cuerpo normalizado: reproducir el `201`, JSON original, X-Resource-Version y
Location originales; `Idempotency-Replayed: true`. `meta.request_id` y X-Request-Id
son de la petición actual. Mismo usuario+clave con otro cuerpo: `409`.
El recibo original conserva su representación aunque el movimiento cambie o se borre.
El reintento devuelve JSON equivalente en data y no recrea un movimiento borrado.
No se garantiza el orden de propiedades del objeto JSON.

Normalizar la clave UUID a minúsculas antes de obtener bloqueos o consultar recibos.
Normalizar defaults y serializar campos en orden fijo antes de SHA-256; no depender
del orden de claves JSON. Dentro de una transacción: serializar por usuario+clave
(bloqueo advisory transaccional o mecanismo equivalente), consultar recibo, crear
movimiento y guardar recibo, commit. Fallos revierten ambas escrituras. Consultar
recibo antes de volver a validar estado mutable de referencias, tras validar token,
formato y normalización de petición. Recibos no caducan en v1. Otros POST no son
idempotentes: no reintentarlos automáticamente tras un resultado de red incierto.

La implementación bloquea un advisory lock transaccional derivado de un SHA-256
de namespace+usuario+UUID. La PK usuario+UUID y el digest completo del cuerpo
determinan la identidad real del recibo; una colisión del lock únicamente serializa
claves adicionales. El recibo guarda el data público original, sin token ni metadatos
de petición. Se reconstruyen Location/versión original y se genera request_id nuevo.

Al editar/borrar, se bloquea primero el movimiento propio y luego todas las cuentas
anteriores/nuevas por ID ascendente, seguidas de categorías en el mismo orden.
Al crear se bloquean las referencias finales después del recibo. La validación de
propietario, moneda, tipo, archivo y fecha se confirma dentro de la transacción.
Una edición rechazada no altera saldo ni versión. La baja lógica revierte efectos
de ambas patas de una transferencia dentro del mismo commit.

## Presupuestos — implementados en etapa 2.6

POST: `{"category_id":"2","currency":"ARS","month":"2026-12","amount":"500.00"}`.
Único por usuario+categoría+moneda+mes; solo categorías de gasto activas.
PATCH solo `amount`. DELETE elimina físicamente el presupuesto (no altera movimientos).
GET individual incluye el presupuesto aunque su categoría haya sido archivada.
PATCH de un presupuesto con categoría archivada: `409`; DELETE sí permitido.
Respuesta: `{id,category_id,currency,month,amount,spent,remaining,version,created_at,updated_at}`.
`spent` suma gastos vigentes de la categoría/moneda en ese mes, sobre todas las cuentas;
`remaining = amount - spent`, puede ser negativo. No hay arrastre entre meses.
Filtros: `month`, `category_id`, `currency`, paginación. No se permiten presupuestos
globales o solapamientos de períodos arbitrarios en v1.

GET de detalle y colecciones soportan HEAD. Detalle y escrituras no admiten query
params; DELETE no admite cuerpo. Colecciones: orden id ASC, page/per_page con las
reglas generales; lista y total comparten snapshot. Filtro category_id ajeno o
inexistente: 404; propio de ingreso o archivado es válido como filtro de lectura.

Se admiten meses entre 1900-01 y 9999-12, pasados o futuros. El consumo usa fechas
contables desde el primer día del mes inclusive hasta el primer día del siguiente
mes exclusive, incluyendo febrero bisiesto y diciembre de 9999. No convierte fechas
a UTC ni depende de la fecha de creación del presupuesto.

POST devuelve Location y X-Resource-Version. PATCH/DELETE exigen X-Expected-Version:
ausente 428, inválido 422, desactualizado 409 VERSION_CONFLICT. PATCH solo acepta
amount; category_id/currency/month, spent/remaining y versiones no se pueden enviar
como campos de cambio. El gasto registrado no incrementa la versión del presupuesto.
Un PATCH válido incrementa la versión aunque el importe coincida con el actual.

El detalle calcula spent y remaining en un solo SELECT mediante NUMERIC. Cuenta
gastos vigentes de todas las cuentas, incluidas archivadas; excluye transferencias,
ingresos, otros meses/monedas/categorías/usuarios y bajas lógicas. Puede superar el
importe planificado; remaining negativo no bloquea nuevos gastos. Editar o borrar
movimientos recalcula el consumo automáticamente.

Para crear/editar/borrar, se bloquea la categoría propia antes del presupuesto,
manteniendo el orden compatible con creación y archivo. Duplicados se resuelven
con UNIQUE y ON CONFLICT, respondiendo 409. La categoría archivada conserva las
lecturas; crear/editar requiere restaurarla, pero borrar el presupuesto se permite.
La baja física no modifica movimientos ni saldos y libera la combinación mensual;
un segundo DELETE o GET del presupuesto borrado responde 404. POST no tiene replay
de idempotencia: repetir una combinación existente responde 409.

## Resumen — implementado en etapa 2.5

`GET /summary?from=2026-12-01&to=2026-12-31`. Ambos filtros obligatorios,
`from <= to`; opcional `currency`. Un rango de resumen puede extenderse al futuro
para consultar un mes completo, aunque no se admitan movimientos futuros.
Resumen leído en una transacción de lectura con snapshot consistente.

```json
{"data":{"from":"2026-12-01","to":"2026-12-31","currencies":[{"currency":"ARS","opening_balance":"0.00","income":"1000.10","expense":"100.05","net":"900.05","closing_balance":"900.05","categories":[{"category_id":"1","kind":"income","total":"1000.10"},{"category_id":"2","kind":"expense","total":"100.05"}]}]},"error":null,"meta":{"request_id":"trace-123"}}
```

`opening_balance`: suma de efectos anteriores a from. `income/expense`: sumas
positivas del período excluyendo transferencias. `net=income-expense`;
`closing_balance=opening_balance+net`, al cierre de to, no necesariamente hoy.
Incluye cuentas/categorías archivadas y excluye movimientos borrados. Agrupar
categorías por ID y tipo, sin mezclar monedas. Orden monedas por código y categorías
por ID. Se incluyen monedas de las cuentas del usuario aunque no haya movimientos;
sin cuentas, array vacío. Un filtro currency válido pero sin cuentas produce array vacío.
Nunca sumar ARS con USD. La tabla de cuentas muestra saldo vigente; este resumen
muestra el cierre del rango solicitado. Calcular gastos e ingresos desde transactions,
no desde las dos patas de account_entries.

Requiere Bearer; admite HEAD con los mismos filtros. No tiene paginación ni acepta
parámetros adicionales, repetidos o arrays. Filtros faltantes, fecha inválida,
from>to o moneda no soportada: 422. No se admite filtrar por user_id o category_id;
las categorías se devuelven agrupadas dentro de cada moneda del usuario autenticado.

El cálculo usa un único SELECT con CTEs para compartir snapshot entre alcance de
monedas, apertura, flujos, cierre y categorías. Las transferencias se cancelan en
el patrimonio porque el modelo exige mismo propietario y moneda en ambas cuentas.
Se excluyen del agregado base; nunca se cuentan como ingreso/gasto o categoría.
Todas las sumas/restas se ejecutan en NUMERIC y se formatean como texto con dos
decimales. Se incluyen monedas de cuentas sin movimientos, con importes cero y
categories vacío; sin cuentas la lista de monedas es vacía.

## Límite entre base y servicio

La base verifica tipos de movimientos, escala/importes, referencias de mismo dueño
y moneda, categorías compatibles y unicidad. El servicio verifica sesión, dueño,
emails, contraseñas, campos permitidos, zona/fecha actual, archivo, X-Expected-Version e idempotencia.
Al crear/editar movimientos o presupuestos, bloquear las cuentas/categorías relevantes
con `SELECT ... FOR UPDATE` en orden estable (tabla y después ID), y verificar estado
activo dentro de la misma transacción. Archivar usa los mismos bloqueos de fila;
una escritura que se confirmó antes del archivo sigue siendo válida históricamente.
No hay borrado físico de usuarios, cuentas o categorías en la API inicial.

## Fuentes técnicas

- [PostgreSQL: NUMERIC exacto y coerción de escala](https://www.postgresql.org/docs/18/datatype-numeric.html).
- [PostgreSQL: restricciones y claves foráneas compuestas](https://www.postgresql.org/docs/18/ddl-constraints.html).
- [RFC 9110: validadores fuertes y débiles](https://www.rfc-editor.org/rfc/rfc9110.html#section-8.8.1).
