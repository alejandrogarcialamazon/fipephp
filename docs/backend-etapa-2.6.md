# fipephp — Fase 2, etapa 2.6: presupuestos mensuales

Contrato vigente: `1.0.0-draft.8`. CRUD de presupuestos y consumo calculado completan
la funcionalidad REST de fase 2. No hay migraciones nuevas sobre 001+002.

## Contrato y reglas

Todas las rutas requieren Authorization Bearer:

| Método | Ruta bajo /api/v1 | Resultado |
|---|---|---|
| GET, POST | /budgets | Lista paginada / creación |
| GET, PATCH, DELETE | /budgets/{id} | Detalle / cambio de importe / baja física |

GET admite HEAD. POST recibe category_id, currency, month y amount; requiere una
categoría propia de gasto activa. La combinación usuario+categoría+moneda+mes es
única, sin importar el importe. Duplicado: 409 CONFLICT.

month es YYYY-MM entre 1900-01 y 9999-12; se permiten meses pasados y futuros.
amount es texto positivo con dos decimales y hasta 17 dígitos enteros. currency es
ARS/USD. Los IDs/versiones mantienen formato string canónico dentro de BIGINT.
Tipos erróneos, null, campos faltantes/desconocidos o importes inválidos: 422.
Una referencia ajena/inexistente: 404; categoría propia de ingreso: 422;
categoría archivada: 409 al crear/editar.

La respuesta incluye id, category_id, currency, month, amount, spent, remaining,
version, created_at y updated_at. Todas las cantidades monetarias e IDs son strings;
los instantes de auditoría son UTC. POST devuelve Location y X-Resource-Version.

PATCH solo permite amount. PATCH/DELETE requieren X-Expected-Version:
falta 428, formato inválido 422, obsoleto 409 VERSION_CONFLICT. Los campos
category_id, currency, month y los valores calculados son inmutables. Para otra
combinación se crea otro presupuesto. DELETE no admite cuerpo y devuelve 200 con ID;
elimina exclusivamente ese presupuesto, por lo que una repetición o GET devuelve 404.
El importe se puede reducir por debajo de lo gastado; se informa el exceso.

## Consumo y consistencia

spent suma gastos vigentes de la misma categoría/moneda/usuario en el mes contable,
sobre todas las cuentas. remaining=amount-spent. Incluye cuentas archivadas y
excluye movimientos borrados, ingresos, transferencias y otros meses o monedas.
No hay arrastre ni prorrateo. Un gasto registrado no incrementa la versión del
presupuesto; los valores calculados reflejan los movimientos actuales.

El adaptador PDO usa una subconsulta LATERAL que calcula ambos valores dentro de
un SELECT. SUM y resta se ejecutan como NUMERIC; PHP los formatea sin float.
El mes se persiste como su primer día y el extremo superior exclusivo se calcula
en PostgreSQL como month+interval '1 month', incluyendo diciembre de 9999.

El módulo `Modules/Budgets` separa puerto/servicio/vista de aplicación, errores de
dominio, controlador/validación HTTP y adaptador PDO. Las escrituras bloquean la
categoría antes del presupuesto; esto coordina creación, edición y archivo sin
invertir el orden de bloqueos. UNIQUE más ON CONFLICT evita duplicados concurrentes.

El detalle mantiene un snapshot para importe, consumo y disponible. El listado
lee total y página dentro de REPEATABLE READ READ ONLY. Puede filtrar month,
category_id y currency, además de page/per_page; orden por ID ascendente.
Un filtro de categoría ajena/inexistente responde 404, pero una propia archivada
o de ingreso es válida para consultar el historial o una lista vacía.

Categorías archivadas conservan los presupuestos consultables. Editarlos requiere
restaurar la categoría; borrarlos está permitido y no modifica movimientos/saldos.
No se aceptan query params en detalle/escrituras ni filtros desconocidos/repetidos
o arrays en colecciones. POST de presupuestos no tiene replay de idempotencia.

## Cómo probar

Con 001+002 aplicadas y un token de login, desde la raíz:

```bash
docker compose up --build -d --wait
curl -i -X POST http://127.0.0.1:8080/api/v1/budgets \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"category_id":"2","currency":"ARS","month":"2026-11","amount":"100.00"}'
curl -i 'http://127.0.0.1:8080/api/v1/budgets?month=2026-11&currency=ARS' \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN"
```

Usar un category_id de gasto propio real. Con gastos de 60.05 y 50.00, el consumo
será 110.05 y el disponible -10.05. Gastos de otro mes o moneda no participan.
Editar o borrar un gasto recalcula esos valores.

Con ID y versión actuales del presupuesto (valores de ejemplo):

```bash
FINANZAS_BUDGET_ID=1
curl -i -X PATCH "http://127.0.0.1:8080/api/v1/budgets/$FINANZAS_BUDGET_ID" \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" \
  -H 'X-Expected-Version: 1' -H 'Content-Type: application/json' \
  -d '{"amount":"150.00"}'
curl -i -X DELETE "http://127.0.0.1:8080/api/v1/budgets/$FINANZAS_BUDGET_ID" \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN" -H 'X-Expected-Version: 2'
```

Leer la versión real antes de cada escritura. Una versión obsoleta devuelve 409.
Borrar conserva todos los movimientos y los saldos de cuentas.

## Pruebas y evidencia

```bash
python3 -m venv /tmp/finanzas-validation
/tmp/finanzas-validation/bin/pip install -r tools/requirements-validation.txt
python3 tools/build_contract.py
/tmp/finanzas-validation/bin/python tools/validate_design.py
/tmp/finanzas-validation/bin/python tools/run_database_checks.py \
  --bin-dir /usr/lib/postgresql/18/bin --php-bin /usr/bin/php
```

La suite exige PHP 8.5 con pdo_pgsql/bcmath/mbstring y PostgreSQL 18. Crea una base
desechable y servidores PHP en localhost; no usar sobre datos personales.
La nueva suite es `backend/tests/budgets_http.py` y reutiliza la infraestructura
existente para verificar todos los cuerpos contra OpenAPI.

Verificado el 16/12/2026 con PHP 8.5.4 y PostgreSQL 18.7:

- 68 archivos PHP con sintaxis válida y 87 aserciones PHP con PDO real.
- 729 aserciones HTTP de presupuestos; **3777 HTTP totales** con las regresiones.
- OpenAPI, 49 casos JSON y scripts financieros SQL aprobados.
- Duplicados, autorización en lectura/escritura, tipos, filtros y paginación.
- Consumo entre cuentas, límites de mes, monedas separadas, bajas/ediciones de gastos.
- Presupuesto excedido, archivo de cuenta/categoría y borrado sin efecto en saldos.
- Meses 1900-01, febrero bisiesto y 9999-12.
- spent=199999999999999999.98 y remaining=-199999999999999998.98 exactos.
- Creaciones simultáneas de una combinación: 201 y 409; PATCH de misma versión:
  un 200 y un 409, conservando una sola actualización.
- Veinte lecturas de consumo/disponible durante cien transacciones de escritura:
  remaining=amount-spent y versión de presupuesto estable.

Los datos y procesos temporales se eliminaron al finalizar. La construcción y
ejecución de Docker/Apache siguen pendientes en un host con Engine; no se desplegó
en OCI. Las comprobaciones finales de integración/seguridad permanecen en fase 5.

## Cierre de fase 2 y siguiente etapa

Las 28 operaciones previstas en las 16 rutas OpenAPI están implementadas. El backend
funcional queda preparado para consumirlo desde web y Android con el mismo contrato.
Tras confirmación: **Fase 3, etapa 3.1**, estructura responsive y autenticación del
frontend HTML/CSS/JavaScript vanilla. Dashboard y formularios avanzarán después.
