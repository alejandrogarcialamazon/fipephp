# Fase 2 — etapa 2.4: movimientos, transferencias e idempotencia

Registro histórico de etapa 2.4. La entrega vigente agrega resumen/balance y está
documentada en `backend-etapa-2.5.md`; el contrato vigente está en `api-v1.md`.

Contrato vigente: `1.0.0-draft.6`. Implementados los movimientos financieros con
CRUD, validación del recurso resultante, transferencias atómicas y recibos de creación.
No hay migraciones nuevas: se utilizan transactions y transaction_requests de 001,
y la autenticación de 002. Resumen y presupuestos siguen pendientes.

## Diseño y código

```text
Modules/Transactions/
  Domain/          MovementRules, MovementProblem
  Application/     TransactionService, TransactionRepository, TransactionView
  Infrastructure/  PdoTransactionRepository
  Http/            TransactionInput, TransactionController
Shared/Domain/BusinessDate.php   Calendario y día local del usuario
Shared/Http/Values.php           IDs, versiones y paginación
```

La aplicación normaliza el cuerpo en un orden fijo y calcula SHA-256. El adaptador
PDO controla la transacción, referencias, bloqueos y recibos. TransactionView
define los datos públicos para HTTP y el snapshot inmutable del recibo. No hay
conversión de dinero a float: entrada positiva exacta y salida con dos decimales.

| Método | Ruta bajo /api/v1 | Comportamiento |
|---|---|---|
| GET | /transactions | Lista propia, filtros, paginación y total |
| POST | /transactions | Crea ingreso/gasto/transferencia y recibo juntos |
| GET | /transactions/{id} | Detalle propio vigente; admite HEAD |
| PATCH | /transactions/{id} | Edita campos permitidos con versión vigente |
| DELETE | /transactions/{id} | Baja lógica; revierte saldo, conserva recibo |

Todas las rutas requieren Bearer. No se aceptan user_id, version o deleted_at en
cuerpos. Un recurso ajeno, inexistente o borrado responde 404. GET de detalle y las
escrituras no admiten query params; DELETE no admite cuerpo.

## Validación financiera

- amount: string canónico positivo, dos decimales, hasta 17 dígitos enteros.
- kind: income/expense/transfer, inmutable; currency ARS/USD, también inmutable.
- IDs: strings canónicos dentro de BIGINT; no números JSON ni ceros iniciales.
- occurred_on: fecha real YYYY-MM-DD entre 1900 y 9999; no futura en la zona IANA
  guardada en users. El cliente no puede sustituir la zona en el cuerpo.
- description: hasta 500 caracteres Unicode, sin NUL, sin recortar espacios.
- Ingreso/gasto: categoría obligatoria y de su mismo tipo; destino null.
- Transferencia: dos cuentas distintas de la misma moneda y categoría null.
- Referencias propias y activas al crear/editar. Propias incompatibles: 422;
  archivadas: 409; ajenas/inexistentes: 404. Se valida primero el formato de entrada.
- PATCH acepta account_id, destination_account_id, category_id, amount,
  occurred_on y description. Ausente conserva valor; null solo donde corresponda.
- PATCH/DELETE requieren X-Expected-Version: falta 428, formato inválido 422,
  obsoleto 409. Una operación aceptada incrementa una sola vez la versión.

Editar valida el recurso final completo. Las referencias anteriores y nuevas se
bloquean para revertir/aplicar efectos sin interferir con otras operaciones. Se
puede sustituir una referencia archivada por una activa; si queda archivada en el
resultado, hay que desarchivarla primero. Borrar permite referencias archivadas.

La fecha contable no se convierte a UTC. Los instantes de auditoría sí se devuelven
en UTC; la sesión PDO fija DateStyle ISO/YMD. Las pruebas incluyen un instante en
que ya es día 15 UTC pero aún día 14 en Buenos Aires.

## Idempotencia y concurrencia

POST requiere Idempotency-Key UUID v4, normalizado a minúsculas. Defaults de
description y relaciones null se completan antes del hash; el orden de claves y
los escapes Unicode equivalentes de JSON no cambian el cuerpo canónico. La
descripción conserva sus espacios: textos diferentes son cuerpos diferentes.

En una misma transacción:

1. Tomar un advisory lock derivado de namespace, usuario y UUID.
2. Leer recibo por su PK usuario+UUID. Mismo digest: devolver snapshot original;
   distinto digest: 409. Todavía no se vuelven a validar referencias mutables.
3. Si no existe, bloquear cuentas/categorías propias en orden estable y validar.
4. Insertar una fila de movimiento y su snapshot público como recibo; hacer commit.

El recibo reproduce 201, data, Location y X-Resource-Version originales, con
Idempotency-Replayed:true y request_id nuevo. No vence ni se elimina al editar o
borrar el movimiento. El JSON es equivalente; su orden de propiedades puede variar.
No se recrea una fila borrada al reintentar. Un cuerpo inválido se rechaza antes
de buscar el recibo; una creación fallida no reserva la clave.

El hash parcial del advisory lock solo distribuye bloqueos: una colisión puede
serializar dos claves, pero nunca confundir sus recibos. La PK y el hash completo
del cuerpo se comprueban por separado. Los locks se liberan al commit/rollback.

Edición y baja bloquean primero el movimiento, después todas sus cuentas anteriores
y nuevas por ID ascendente, y después categorías por ID ascendente. Las creaciones
usan el mismo orden de referencias, compatible con archivo de catálogos. Versiones
obsoletas se rechazan. Fallos transitorios de bloqueo/serialización devuelven 503;
el cliente conserva clave/cuerpo para un reintento de creación.

Una transferencia es una sola fila: la vista existente proyecta dos patas y sus
efectos cambian en un único commit. No hay caché mutable de saldos. Se permiten
saldos negativos. Editar o eliminar recalcula el saldo desde los movimientos vigentes.

## Filtros y lecturas

`from` y `to` inclusivos; `kind`, `currency`, `category_id`, `account_id` (origen O
destino), page/per_page. Fecha sin extremo no acota ese lado. Si hay ambos,
from<=to. Los filtros pueden extenderse al futuro. Referencias propias archivadas
son válidas en filtros; ajenas o inexistentes responden 404.

Solo movimientos vigentes; orden occurred_on DESC, id DESC. Lista y count usan un
snapshot REPEATABLE READ READ ONLY. Los filtros usan la validación común de query:
sin campos desconocidos, repeticiones, arrays o escapes inválidos.

## Arranque y prueba manual

Con 001+002 ya aplicadas, actualizar código sin migraciones:

```bash
docker compose up --build -d --wait
```

La instalación y login iniciales están en backend-etapa-2.2.md. Crear previamente
cuentas ARS y una categoría de ingreso/gasto usando la guía 2.3. Emplear IDs reales
del usuario autenticado; los siguientes valores son ejemplos:

```bash
FINANZAS_MOV_KEY="$(python3 -c 'import uuid; print(uuid.uuid4())')"
FINANZAS_MOV_BODY='{"kind":"expense","account_id":"1","category_id":"2","currency":"ARS","amount":"100.05","occurred_on":"2026-12-15","description":"Compra de prueba"}'

curl -i -X POST http://127.0.0.1:8080/api/v1/transactions \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" \
  -H "Idempotency-Key: $FINANZAS_MOV_KEY" \
  -H 'Content-Type: application/json' -d "$FINANZAS_MOV_BODY"

# Repetir exactamente la misma petición: mismo ID, 201 y cabecera de replay.
curl -i -X POST http://127.0.0.1:8080/api/v1/transactions \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" \
  -H "Idempotency-Key: $FINANZAS_MOV_KEY" \
  -H 'Content-Type: application/json' -d "$FINANZAS_MOV_BODY"

curl -i 'http://127.0.0.1:8080/api/v1/transactions?kind=expense&page=1&per_page=20' \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN"
```

Un nuevo movimiento requiere una nueva clave. Una fecha futura se rechaza; ajustar
el ejemplo al día contable deseado. Cambiar amount con esa misma clave devuelve 409.
Para una transferencia, usar kind=transfer, destination_account_id de una cuenta
propia ARS distinta, y category_id=null.

Con el ID y versión actuales obtenidos de GET (valores de ejemplo):

```bash
FINANZAS_MOV_ID=1
curl -i -X PATCH "http://127.0.0.1:8080/api/v1/transactions/$FINANZAS_MOV_ID" \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" \
  -H 'X-Expected-Version: 1' -H 'Content-Type: application/json' \
  -d '{"amount":"120.05"}'

# Leer la nueva versión antes de borrar; aquí se muestra 2 como ejemplo.
curl -i -X DELETE "http://127.0.0.1:8080/api/v1/transactions/$FINANZAS_MOV_ID" \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" -H 'X-Expected-Version: 2'
```

GET del ID borrado devuelve 404. Repetir el POST original con su clave sigue
devolviendo el snapshot original, sin volver a afectar el saldo.

## Pruebas y resultados

```bash
python3 -m venv /tmp/finanzas-validation
/tmp/finanzas-validation/bin/pip install -r tools/requirements-validation.txt
python3 tools/build_contract.py
/tmp/finanzas-validation/bin/python tools/validate_design.py
/tmp/finanzas-validation/bin/python tools/run_database_checks.py \
  --bin-dir /usr/lib/postgresql/18/bin --php-bin /usr/bin/php
```

Requiere PHP 8.5 con pdo_pgsql/bcmath/mbstring, Argon2id y PostgreSQL 18, como usuario
normal. Dentro de Compose, `php tests/run.php` verifica utilidades y reglas sin DB;
con RUN_DATABASE_CHECKS=1 también prueba PDO. La suite HTTP usa exclusivamente el
clúster desechable del runner y dos workers; no ejecutarla sobre datos personales.

Verificado el 15/12/2026 con PHP 8.5.4 y PostgreSQL 18.7:

- 56 archivos PHP con sintaxis válida.
- 81 aserciones PHP sin DB y 87 con PDO real.
- 606 aserciones HTTP base/auth + 630 catálogo + 768 movimientos: **2004**.
- OpenAPI válido y 49 casos JSON aprobados; verificaciones SQL previas aprobadas.
- Importes inválidos/números JSON, fechas imposibles/futuras, fechas mínima/bisiesta,
  descripción Unicode de 500 caracteres, referencias ajenas/incompatibles/archivadas.
- Orden, filtros, paginación, aislamiento de usuarios y control de versiones.
- Reintento canónico, UUID en mayúsculas, otra clave por usuario y conflicto por cuerpo.
- Replay tras editar/borrar/archivar referencias, conservando saldo y snapshot.
- Agregado USD `199999999999999999.98` exacto, superior al máximo de una entrada.
- Fallo inducido en el recibo después del INSERT: rollback del movimiento y recibo;
  clave reutilizable tras corregir la causa.
- Creaciones simultáneas con misma clave: una fila y un replay; PATCH simultáneos
  con misma versión: un éxito y un conflicto; transferencias opuestas sin duplicados.
- Archivo concurrente de cuenta y creación: resultado serializado y saldo coherente.

El fallo de recibo se induce con un trigger artificial solo en la base de prueba,
instalado por un auxiliar CLI protegido con AUTH_TEST_MODE y eliminado al terminar.
No se añade a las migraciones ni a la aplicación pública. También se eliminan
usuarios sintéticos, procesos y clúster temporal.

Docker/Apache sigue pendiente de ejecución en un host con Docker Engine. Las pruebas
HTTP ejecutadas usaron PHP local. No se modificó ni desplegó infraestructura OCI.

## Siguiente etapa

Tras confirmación: **Fase 2, etapa 2.5**, endpoint de resumen/balance por período y
moneda, con agrupación por categorías y pruebas de consistencia financiera.

## Referencias

- [PostgreSQL: locks advisory y liberación transaccional](https://www.postgresql.org/docs/18/explicit-locking.html#ADVISORY-LOCKS).
- [PHP: cuidado con overflow al interpretar fechas](https://www.php.net/manual/en/datetimeimmutable.createfromformat.php).
