# Fase 2 — etapa 2.3: cuentas, categorías y monedas

Registro histórico de etapa 2.3. La entrega vigente agrega movimientos y está
documentada en `backend-etapa-2.4.md`; el contrato vigente está en `api-v1.md`.

El contrato vigente es `1.0.0-draft.5`. Se implementaron los catálogos financieros
con autorización por propietario y control de versiones. No se agregan migraciones:
esta etapa usa las tablas/vistas de 001 y autenticación de 002.

## Endpoints disponibles

Todos requieren Authorization Bearer:

| Método | Ruta bajo /api/v1 | Resultado |
|---|---|---|
| GET | /currencies | Monedas ARS/USD, sin paginación |
| GET, POST | /accounts | Lista paginada / creación con saldo cero |
| GET, PATCH, DELETE | /accounts/{id} | Detalle / cambio / archivo |
| GET, POST | /categories | Lista paginada / creación |
| GET, PATCH, DELETE | /categories/{id} | Detalle / cambio / archivo |

GET admite HEAD. Los recursos individuales incluyen archivados. DELETE devuelve
200 con el ID y conserva filas e historia. PATCH con archived=false restaura.
Las cuentas permiten nombres repetidos. Las categorías activas exigen nombre único
por propietario y tipo, normalizado por trim y lower según la collation de la base.
Se permiten categorías de ingreso/gasto con el mismo nombre.

## Diseño y consistencia

El nuevo módulo `Modules/Catalog` agrupa cuentas/categorías y el catálogo de monedas:

```text
Catalog/Domain/           Enum de recursos y errores sin dependencia HTTP
Catalog/Application/     Servicio y puerto CatalogRepository
Catalog/Infrastructure/  Adaptador PDO
Catalog/Http/            Validación, presentación y controladores
Shared/Domain/Identifier Valida IDs/versiones BIGINT como texto
```

Solo el enum del código decide la tabla SQL; valores, filtros e identidad se envían
como parámetros. Las consultas individuales, listados y escrituras filtran siempre
por el user_id del token. La vista de saldos se une por propietario, cuenta y moneda.
El catálogo de monedas es global y de solo lectura.

Una escritura abre transacción, bloquea la fila propia con SELECT FOR UPDATE,
verifica la versión y actualiza con predicado de propietario+ID+versión. El trigger
existente incrementa versión y actualiza el instante. Se hace commit únicamente si
toda la operación termina bien. Conflictos de nombres de categoría revierten la
transacción antes de responder 409. Cambiar saldo, tipo, moneda, kind, propietario
o versión mediante PATCH no está permitido.

Los listados leen count y página en una transacción REPEATABLE READ READ ONLY,
para conservar el mismo snapshot dentro de esa respuesta. No hay snapshot entre
páginas de distintas peticiones. Las lecturas de saldo siguen usando NUMERIC y
strings; no se convierte dinero a float ni se guarda un saldo acumulado mutable.
Archivar conserva el saldo y los movimientos existentes.

## Validación y filtros

- Nombre: trim Unicode, 1–100 caracteres; sin controles ASCII internos.
- Cuenta: type cash/bank/wallet, currency ARS/USD.
- Categoría: kind income/expense.
- PATCH: al menos uno de name/archived; archived debe ser booleano JSON.
- IDs/versiones: strings canónicos positivos dentro de BIGINT, sin ceros iniciales.
- X-Expected-Version obligatorio en PATCH/DELETE; falta 428, inválido 422, obsoleto 409.
- Colecciones: page 1–2147483647, per_page 1–100, archived false/true/all.
  Categorías admiten además kind. Defaults 1/20/false; orden por ID ascendente.
- Parámetros repetidos, desconocidos, arrays, escapes o UTF-8 inválidos: 422.
- Monedas y rutas individuales no admiten query params. DELETE no admite cuerpo.

Con entradas válidas, una cuenta o categoría ajena responde el mismo 404 que una
inexistente. Esta regla se aplica también a PATCH/DELETE con versión válida.
Una operación rechazada no incrementa versión. Un PATCH/DELETE aceptado sí la
incrementa aunque no cambie el valor, por ejemplo al rearchivar una fila.

## Arranque y prueba manual

Si la base ya tiene 001+002, no hay SQL nuevo que aplicar. Desde la raíz:

```bash
docker compose config --quiet
docker compose up --build -d --wait
```

Para una instalación nueva o una base anterior a 002, seguir primero la guía
`backend-etapa-2.2.md`. Con un token de login guardado en FINANZAS_DEMO_TOKEN:

```bash
curl -i http://127.0.0.1:8080/api/v1/currencies \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN"

curl -i -X POST http://127.0.0.1:8080/api/v1/accounts \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Banco","type":"bank","currency":"ARS"}'

curl -i -X POST http://127.0.0.1:8080/api/v1/categories \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Comida","kind":"expense"}'

curl -i 'http://127.0.0.1:8080/api/v1/accounts?page=1&per_page=20&archived=false' \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN"
```

Usar el ID y versión reales devueltos al crear; los siguientes valores son ejemplo:

```bash
FINANZAS_CUENTA_ID=1
FINANZAS_CUENTA_VERSION=1
curl -i -X PATCH "http://127.0.0.1:8080/api/v1/accounts/$FINANZAS_CUENTA_ID" \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" \
  -H "X-Expected-Version: $FINANZAS_CUENTA_VERSION" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Banco principal"}'
```

PATCH devuelve la nueva versión en JSON y X-Resource-Version. Reutilizar la anterior
produce 409 VERSION_CONFLICT. Tras volver a leer la versión vigente:

```bash
FINANZAS_CUENTA_VERSION=2
curl -i -X DELETE "http://127.0.0.1:8080/api/v1/accounts/$FINANZAS_CUENTA_ID" \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" \
  -H "X-Expected-Version: $FINANZAS_CUENTA_VERSION"
```

GET del ID sigue disponible y muestra archived=true. Para restaurar, leer primero
su nueva versión y enviar PATCH con `{"archived":false}`. Categorías usan el mismo
flujo. Restaurar una categoría cuyo nombre/tipo ya esté ocupado devuelve 409.

## Pruebas y evidencia

La suite se separó en soporte HTTP común, pruebas base/auth y pruebas de catálogo.
Las respuestas exitosas y de error se contrastan con OpenAPI, incluidos IDs en ruta,
paginación, booleanos y decimales como texto. Ejecutar con la base desechable del runner:

```bash
python3 -m venv /tmp/finanzas-validation
/tmp/finanzas-validation/bin/pip install -r tools/requirements-validation.txt
python3 tools/build_contract.py
/tmp/finanzas-validation/bin/python tools/validate_design.py
/tmp/finanzas-validation/bin/python tools/run_database_checks.py \
  --bin-dir /usr/lib/postgresql/18/bin --php-bin /usr/bin/php
```

Requiere PHP 8.5 con pdo_pgsql/bcmath/mbstring y PostgreSQL 18. El auxiliar CLI de
prueba inserta un ingreso artificial para comprobar saldo exacto y archivo de cuenta;
no se implementa todavía ningún endpoint de movimientos. Los datos y procesos se
eliminan al terminar. No se debe ejecutar la suite HTTP contra datos personales.

Verificado el 11/12/2026 con PHP 8.5.4 y PostgreSQL 18.7:

- 46 archivos PHP con sintaxis válida.
- 77 aserciones PHP con PDO real.
- 606 aserciones HTTP de base/auth y 630 de catálogo: **1236 en total**.
- Aislamiento entre dos usuarios en listados, detalle, edición y archivo.
- ID/versiones fuera de rango, parámetros duplicados/arrays/desconocidos y booleanos incorrectos.
- Orden, paginación, total, archivos, restauración y colisiones de nombre.
- Saldo `9007199254740993.01` conservado como texto exacto y preservado al archivar.
- Dos PATCH simultáneos con igual versión: uno 200 y uno 409; versión incrementada una vez.
- Dos categorías activas iguales creadas a la vez: una 201 y una 409.
- SQL financiero anterior, OpenAPI y 49 casos JSON aprobados.

La construcción de la imagen y ejecución de Apache/Docker siguen pendientes en un
host con Engine. Las pruebas HTTP usaron servidores PHP locales, con dos workers
en las pruebas concurrentes. OCI no fue modificado. Movimientos, presupuestos y
resumen continúan pendientes de sus etapas.

## Siguiente etapa

Tras confirmación: **Fase 2, etapa 2.4**, CRUD de movimientos y transferencias,
validación monetaria/fechas/referencias e idempotencia de creación.

## Referencias

- [PostgreSQL: snapshots y aislamiento REPEATABLE READ](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-REPEATABLE-READ).
- [PostgreSQL: bloqueos de filas](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS).
