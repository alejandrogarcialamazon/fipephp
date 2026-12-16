# Fase 1 — etapa 1.2: validación del modelo y contrato

Revisión de diseño: `1.0.0-draft.2`. El esquema de la etapa 1.1 se conserva;
la revisión ajusta la especificación y agrega escenarios ejecutables.
Este documento registra el cierre de etapa 1.2. La base HTTP entregada después
se describe en `backend-etapa-2.1.md`; el contrato vigente está en `api-v1.md`.

## Escenario financiero de referencia

Usuario con banco y efectivo ARS, billetera USD y categorías Ingresos/Comida.
Cada cuenta empieza en cero. Datos de prueba artificiales, independientes del día
actual; las restricciones de fechas futuras pertenecen al servicio HTTP.

| Fecha | Operación | Banco ARS | Efectivo ARS | Billetera USD |
|---|---|---:|---:|---:|
| 2026-11-30 | Ingreso ARS 5000.10 al banco | 5000.10 | 0.00 | 0.00 |
| 2026-12-01 | Ingreso ARS 1000.20 al banco | 6000.30 | 0.00 | 0.00 |
| 2026-12-02 | Ingreso USD 75.50 | 6000.30 | 0.00 | 75.50 |
| 2026-12-10 | Transferencia ARS 400.03 de banco a efectivo | 5600.27 | 400.03 | 75.50 |
| 2026-12-31 | Gasto Comida ARS 120.05 del banco | 5480.22 | 400.03 | 75.50 |
| 2027-01-01 | Gasto Comida ARS 20.01 de efectivo | 5480.22 | 380.02 | 75.50 |

Resumen de diciembre ARS: apertura `5000.10`, ingresos `1000.20`, gastos `120.05`,
neto `880.15`, cierre `5880.25`. Saldo vigente después del movimiento de enero:
`5860.24` ARS. USD permanece separado en `75.50`.
Con presupuesto Comida de diciembre `100.00` ARS: gastado `120.05`, disponible `-20.05`.
Superar un presupuesto informa el exceso; no bloquea el gasto.

Editar el gasto de diciembre a `130.05` reduce el saldo de banco a `5470.22`.
Eliminar ese gasto lo eleva a `5600.27` y libera el presupuesto de diciembre.
Archivar efectivo conserva su saldo en el patrimonio. Eliminar la transferencia
revierte ambas patas, mantiene el patrimonio total y deja efectivo en `-20.01`
por el gasto de enero. Esto es válido: v1 permite saldos negativos.

## Criterios y cobertura

| Caso | Comportamiento esperado | Evidencia de esta etapa |
|---|---|---|
| Decimales exactos | No hay diferencias binarias ni redondeo de entradas inválidas | PostgreSQL: verify.sql |
| Tercer decimal, NaN, infinito o exceso de importe | Rechazar en base | PostgreSQL: verify.sql |
| Cuenta ajena o moneda incompatible | FK rechaza la referencia | PostgreSQL: verify.sql |
| Categoría de tipo incorrecto | FK rechaza la referencia | PostgreSQL: verify.sql |
| Transferencia a la misma cuenta | CHECK rechaza la operación | PostgreSQL: verify.sql |
| Presupuesto repetido o mes inválido | UNIQUE/CHECK rechaza | PostgreSQL: verify.sql |
| Transferencia válida | Dos efectos y patrimonio sin cambios | PostgreSQL: ambos scripts |
| Apertura y cierre por período | Saldo anterior más flujo neto | PostgreSQL: verify_use_cases.sql |
| Cambio de mes | Enero no afecta cierre/presupuesto de diciembre | PostgreSQL: verify_use_cases.sql |
| Edición/baja de gasto | Saldos y consumo recalculados | PostgreSQL: verify_use_cases.sql |
| Archivo de cuenta | Historia y patrimonio conservados | PostgreSQL: verify_use_cases.sql |
| Versión obsoleta | UPDATE condicional no modifica filas | PostgreSQL: verify_use_cases.sql |
| Dinero/ID como números JSON | Rechazar | JSON Schema: validate_design.py |
| Importe con salto de línea o espacios | Rechazar | JSON Schema: regresiones de etapa 1.2 |
| ID superior a BIGINT | Rechazar | JSON Schema: regresiones de etapa 1.2 |
| Respuesta de movimiento con relaciones inválidas | Rechazar | JSON Schema: regresiones de etapa 1.2 |
| Sesión, archivos, referencias ajenas vía HTTP | 401, 409, 404 según contrato | Especificado; ejecución pendiente de backend |
| Reintento de POST con misma clave | Un movimiento y reproducción del resultado | Especificado; ejecución pendiente de backend |
| Dos peticiones simultáneas | Sin duplicados ni sobrescritura de cambios | Especificado; prueba concurrente pendiente de backend |

La FK de usuario no prueba autorización de lecturas. El UPDATE con versión obsoleta
prueba el predicado de concurrencia optimista; no sustituye pruebas simultáneas de
varias conexiones. Estas comprobaciones se incorporarán al backend y a integración.

## Correcciones del contrato

1. Los patrones de texto exigen fin absoluto; un salto de línea ya no permite
   eludir el formato ni la prohibición de `0.00`.
2. El rango BIGINT y el límite inferior del año 1900 se reflejan en OpenAPI.
3. Las respuestas de movimientos aplican las mismas reglas de relaciones que
   su creación; no pueden declarar un gasto sin categoría o con destino.
4. `X-Resource-Version` y `X-Expected-Version` reemplazan el ETag/If-Match del
   borrador anterior. Versionan la fila persistida. Un saldo calculado y el
   request_id pueden cambiar sin modificar esa fila, por lo que usar el contador
   como ETag fuerte de toda la representación sería incorrecto.
   Ver [RFC 9110, sección 8.8.1](https://www.rfc-editor.org/rfc/rfc9110.html#section-8.8.1).
   Conflicto de versión: `409 VERSION_CONFLICT`; cabecera ausente: `428`.
5. Las claves UUID de idempotencia se normalizan a minúsculas antes del bloqueo;
   un cambio de mayúsculas no debe crear una ruta de concurrencia distinta.

Como no existe API desplegada ni clientes publicados, estas correcciones de borrador
conservan `/api/v1`. Cuando exista una versión publicada, se aplica su política de
compatibilidad y versionado.

## Resultado de ejecución

Ejecutado el 11/12/2026 con PostgreSQL 18.7, paquetes oficiales de Ubuntu extraídos
en `/tmp`, sin instalación de servicios. Clúster aislado con socket Unix privado,
sin escucha TCP y eliminado al finalizar:

- `001_initial.sql`: creación completa exitosa.
- `verify.sql`: restricciones y aritmética aprobadas.
- `verify_use_cases.sql`: 17 aserciones financieras y 2 escrituras condicionales aprobadas.
- Rollback de pruebas: sin usuarios, movimientos ni presupuestos persistidos.
- OpenAPI 3.1 y sintaxis SQL/PLpgSQL válidos.
- Contrato JSON: 12 ejemplos válidos aceptados y 33 inválidos rechazados.

El comando reproducible está en README. Backend HTTP, sesiones reales, reintentos
simultáneos y pruebas web/Android siguen pendientes de sus fases correspondientes.

## Siguiente etapa, después de confirmación

Fase 2, etapa 2.1: estructura modular del backend PHP, configuración por entorno,
contenedores de desarrollo, conexión PDO y respuesta JSON/error común. Se diseñará
para su futura VM OCI; el despliegue se realizará en fase 5. Autenticación y CRUD
serán etapas posteriores para mantener un avance concreto por turno.
