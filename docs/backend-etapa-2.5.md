# fipephp — Fase 2, etapa 2.5: resumen y balance

Registro histórico de etapa 2.5. La entrega vigente completa presupuestos y está
documentada en `backend-etapa-2.6.md`; el contrato vigente está en `api-v1.md`.

Contrato vigente: `1.0.0-draft.7`. Se implementó GET `/api/v1/summary` para obtener
apertura, ingresos, gastos, neto, cierre y categorías por moneda y período.
No requiere migraciones adicionales sobre 001+002.

## Contrato

```http
GET /api/v1/summary?from=2026-11-01&to=2026-11-30&currency=ARS
Authorization: Bearer <token>
```

from/to son fechas contables inclusivas obligatorias; currency es opcional.
También se admite HEAD. No hay paginación ni filtros de usuario/categoría.
La validación compartida rechaza parámetros repetidos, arrays y escapes inválidos.
Fechas imposibles, fuera de 1900–9999, orden invertido o moneda inválida: 422.
Una consulta sin token válido devuelve 401. Un método no soportado devuelve 405.

Cada moneda incluye:

| Campo | Cálculo |
|---|---|
| opening_balance | Ingresos menos gastos anteriores a from |
| income | Ingresos vigentes entre from y to |
| expense | Gastos vigentes entre from y to, como importe positivo |
| net | income - expense |
| closing_balance | opening_balance + net |
| categories | Sumas del período por ID/tipo de categoría, separadas por moneda |

Las transferencias internas no alteran patrimonio ni flujos de ingreso/gasto.
El modelo garantiza igual dueño y moneda en sus dos cuentas; por eso se pueden
excluir del agregado base sin afectar apertura ni cierre.

Se incluyen cuentas/categorías archivadas y se excluyen movimientos borrados.
Las monedas de cuentas sin movimientos aparecen con valores 0.00 y categories=[];
un usuario sin cuentas recibe currencies=[]. Un filtro de moneda válida sin cuentas
propias en esa moneda también devuelve []. Los arrays se ordenan por código de
moneda e ID de categoría. Todos los importes e IDs son strings JSON.

El cierre corresponde a to. El saldo vigente de GET /accounts puede ser distinto
si hay movimientos posteriores. Ediciones o bajas históricas recalculan también
los resúmenes anteriores: no se guarda un cierre inmutable de contabilidad.

## Implementación

```text
Modules/Summary/Application/     Servicio y puerto SummaryRepository
Modules/Summary/Infrastructure/  Adaptador PDO y summary.sql
Modules/Summary/Http/            Filtros y controlador
```

La consulta usa CTEs para definir parámetros, monedas propias, movimientos vigentes,
totales y agrupaciones. Todo el cálculo ocurre en **un solo SELECT**, por lo que
sus partes comparten el snapshot del mismo statement. No necesita una segunda
consulta o una caché mutable para calcular las categorías.

Todos los valores se parametrizan mediante PDO nativo. El dueño se toma de la
sesión, no del request. PostgreSQL realiza SUM y restas en NUMERIC; PHP solo formatea
los resultados a dos decimales mediante la utilidad monetaria existente. No se
crea JSON numérico en SQL ni se convierte dinero a float.

No se suma ARS con USD. Una categoría utilizada en dos monedas aparece de forma
independiente en cada moneda; varias cuentas de la misma moneda sí se agregan.
El intervalo puede extenderse al futuro para consultar un mes completo, aunque las
escrituras de movimientos futuros sigan rechazadas.

## Cómo probar

Con la base 001+002 y un token de login, reconstruir el backend:

```bash
docker compose up --build -d --wait
curl -i 'http://127.0.0.1:8080/api/v1/summary?from=2026-11-01&to=2026-11-30' \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN"
curl -i 'http://127.0.0.1:8080/api/v1/summary?from=2026-11-01&to=2026-11-30&currency=ARS' \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN"
```

Las guías anteriores explican instalación, login y creación de cuentas/movimientos.
El escenario de referencia de esta etapa, con datos ficticios, produce:

| Moneda | Apertura | Ingresos | Gastos | Cierre de noviembre |
|---|---:|---:|---:|---:|
| ARS | 5000.10 | 1000.20 | 150.15 | 5850.15 |
| USD | 0.00 | 75.50 | 5.25 | 70.25 |

Un gasto ARS posterior de 20.01 reduce el patrimonio vigente a 5830.14, conservando
el cierre de noviembre. Cambiar/borrar transferencias no modifica esos totales.

Suite completa en PostgreSQL desechable, como usuario normal:

```bash
python3 -m venv /tmp/finanzas-validation
/tmp/finanzas-validation/bin/pip install -r tools/requirements-validation.txt
python3 tools/build_contract.py
/tmp/finanzas-validation/bin/python tools/validate_design.py
/tmp/finanzas-validation/bin/python tools/run_database_checks.py \
  --bin-dir /usr/lib/postgresql/18/bin --php-bin /usr/bin/php
```

Requiere PHP 8.5 con extensiones y PostgreSQL 18, como en las etapas anteriores.
El runner ejecuta también `backend/tests/summary_http.py`. Los fixtures se crean por
la API, excepto un auxiliar CLI que alterna dos movimientos en una misma transacción
para comprobar lecturas concurrentes. Ese auxiliar solo opera en la base desechable
y no añade endpoints de prueba a la aplicación pública.

## Evidencia

Verificado el 16/12/2026 con PHP 8.5.4 y PostgreSQL 18.7:

- 61 archivos PHP con sintaxis válida.
- 87 aserciones PHP con PDO real.
- 1044 aserciones HTTP de resumen; 3048 HTTP en total, incluidas las etapas anteriores.
- OpenAPI válido, 49 casos JSON y scripts financieros SQL aprobados.
- Apertura/cierre, fechas inclusivas, extremos 1900/9999 y rangos sin movimientos.
- Usuario sin cuentas, monedas sin movimientos, filtros y aislamiento entre usuarios.
- Categorías entre varias cuentas y monedas; saldos negativos y sumas grandes.
- Ediciones/bajas del período y de apertura; archivo conserva historia y patrimonio.
- Transferencias anteriores, dentro y posteriores al período excluidas de flujos.
- Agregado USD 199999999999999999.98 exacto.
- Treinta lecturas durante cien transacciones de escritura: cada respuesta conservó
  apertura+neto=cierre y categorías consistentes con sus flujos confirmados.

Los datos sintéticos, procesos y clúster se eliminaron al finalizar. Docker/Apache
sigue pendiente de ejecución en un host con Engine. No se desplegó en OCI.

## Siguiente etapa

Tras confirmación: **Fase 2, etapa 2.6**, presupuestos mensuales por categoría y
moneda, antes de pasar al frontend web de fase 3.

## Referencias

- [PostgreSQL: snapshot de una consulta en READ COMMITTED](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED).
- [PostgreSQL: agregados y tipos de SUM](https://www.postgresql.org/docs/18/functions-aggregate.html).
