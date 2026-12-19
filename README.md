# fipephp

Sistema de finanzas personales con API REST PHP/PDO y frontend web vanilla en desarrollo.
El cliente Android Kotlin comparte el contrato `/api/v1`. El backend se prepara para
su despliegue dockerizado en una VM OCI.

Repositorio: [alejandrogarcialamazon/fipephp](https://github.com/alejandrogarcialamazon/fipephp).
Licencia: ver [LICENSE](LICENSE), conservada del repositorio original.

Estado actual: **Fase 4, etapa 4.3 completada**. Backend PHP con salud HTTP,
auth, cuentas/categorías, monedas y movimientos/transferencias con idempotencia.
Resumen/balance y presupuestos mensuales implementados. Web responsive en `/app/`
con registro, acceso, sesión, perfil y dashboard de balance/categorías por período
y moneda, gestión de cuentas/categorías y CRUD de movimientos con filtros/versiones.
Android incorpora acceso/sesión, dashboard y consulta de movimientos con filtros/paginación;
ver [guía Android actual](docs/android-etapa-4.3.md), [acceso](docs/android-etapa-4.2.md)
y [preparación](docs/android-etapa-4.1.md).
Ver [edición y baja web](docs/frontend-etapa-3.5.md) para ejecutar y probar esta
entrega, [registro e historial](docs/frontend-etapa-3.4.md), [gestión](docs/frontend-etapa-3.3.md), [dashboard](docs/frontend-etapa-3.2.md)
y [acceso](docs/frontend-etapa-3.1.md).

| Componente | Estado |
|---|---|
| Modelo SQL y contrato REST | Implementados y validados |
| Backend PHP | Funcionalidad REST completa: auth, catálogos, movimientos, resumen y presupuestos |
| Frontend web HTML/CSS/JS | Etapa 3.5: acceso, dashboard, catálogos y CRUD de movimientos |
| Android Kotlin/MVVM | Etapa 4.3: sesión, dashboard e historial filtrado; formulario financiero pendiente |
| Integración final, seguridad, OCI y mantenimiento | Pendiente, fase 5 |

El identificador técnico de Compose y los nombres de base de desarrollo se conservan
para reutilizar los volúmenes existentes. El nombre del sistema/repositorio es fipephp.

## Fase 1 — etapa 1.1

Entregables: esquema PostgreSQL 18, verificaciones SQL con rollback y contrato
REST `/api/v1` en Markdown y OpenAPI 3.1. Esta entrega inicial de diseño precedió
al backend de etapa 2.1. Web, Android y despliegue siguen pendientes.
OCI es el destino futuro del backend PHP dockerizado;
no se requiere Oracle Database por alojar la API en OCI. PostgreSQL podrá residir
en un contenedor con volumen persistente dentro de la VM, accesible solo por red
interna. La topología, recursos, secretos y respaldos se resolverán en fase 5.

### Archivos

- `database/001_initial.sql`: migración inicial transaccional para base vacía.
- `database/002_auth_rate_limits.sql`: límites de intentos de registro/login.
- `database/verify.sql`: pruebas de integridad y aritmética; revierte sus datos.
- `database/verify_use_cases.sql`: escenarios financieros de etapa 1.2 con rollback.
- `docs/api-v1.md`: contrato, ejemplos, reglas y decisiones.
- `docs/openapi.json`: contrato estructurado para documentación y clientes.
- `tools/build_contract.py`: regenera OpenAPI desde su definición estructurada.
- `tools/validate_design.py`: verifica sintaxis SQL/PLpgSQL, OpenAPI y ejemplos.
- `tools/run_database_checks.py`: ejecuta las pruebas en un clúster PostgreSQL desechable.
- `docs/casos-de-uso.md`: escenarios, resultados y revisión del contrato de etapa 1.2.
- `backend/`: base modular PHP, Dockerfile y pruebas de etapa 2.1.
- `compose.yaml`, `.env.example`: entorno Docker de desarrollo.
- `docs/backend-etapa-2.1.md`: guía de arranque, arquitectura y evidencia de pruebas.
- `docs/backend-etapa-2.2.md`: autenticación, migración nueva y flujo completo de sesión.
- `docs/backend-etapa-2.3.md`: CRUD de cuentas/categorías, catálogo de monedas y autorización.
- `docs/backend-etapa-2.4.md`: movimientos, transferencias, idempotencia y consistencia.
- `docs/backend-etapa-2.5.md`: resumen/balance por período, monedas y categorías.
- `docs/backend-etapa-2.6.md`: presupuestos mensuales, gasto acumulado y disponible.
- `docs/frontend-etapa-3.1.md`: acceso web responsive, sesión y pruebas de navegador.
- `docs/frontend-etapa-3.2.md`: dashboard de balance, período, monedas y categorías.
- `docs/frontend-etapa-3.3.md`: altas, edición, archivo/restauración y concurrencia de catálogos web.
- `docs/frontend-etapa-3.4.md`: ingresos, gastos, transferencias, reintentos seguros e historial filtrado.
- `docs/frontend-etapa-3.5.md`: edición, baja, conflictos y consulta de estados inciertos de movimientos.
- `android/`: cliente nativo Kotlin con módulos core/app y Gradle Wrapper.
- `docs/android-etapa-4.1.md`: preparación, endpoint, sesión cifrada y pruebas Android.
- `docs/android-etapa-4.2.md`: registro/login, perfil, restauración, logout y pruebas de sesión.
- `docs/android-etapa-4.3.md`: balance por moneda, categorías e historial Android con filtros/paginación.
- `backend/public/app/`, `backend/resources/web/`: módulos JS, CSS y plantilla HTML locales.

### Modelo

```mermaid
erDiagram
    users ||--o{ accounts : posee
    users ||--o{ categories : define
    users ||--o{ auth_tokens : autentica
    users ||--o{ transaction_requests : deduplica
    accounts ||--o{ transactions : origen
    accounts o|--o{ transactions : destino
    categories o|--o{ transactions : clasifica
    categories ||--o{ budgets : limita
    currencies ||--o{ accounts : denomina
    currencies ||--o{ transactions : denomina
    currencies ||--o{ budgets : denomina
```

Los presupuestos y movimientos tienen también FK directa a users; las referencias
compuestas a cuentas/categorías impiden referencias cruzadas entre propietarios.
`money_amount` usa NUMERIC exacto sin coerción de escala, con CHECK de hasta dos
decimales y 17 dígitos enteros. Una columna NUMERIC(19,2) redondearía previamente
una entrada con decimales adicionales; aquí se rechaza. Las respuestas formatean
siempre dos decimales sin convertir a float. No se almacena un saldo mutable:
`account_entries` proyecta efectos y `account_balances` agrega saldos, lo que evita
desincronización al editar/borrar movimientos. Recalcular en vez de cachear es
suficiente para el volumen inicial de finanzas personales.

### Cómo probar

En una máquina con Docker, desde este directorio (solo entorno desechable local):

```bash
# Sin publicar puertos. La contraseña siguiente es exclusivamente de prueba.
docker run --name finanzas-db-test --rm -d \
  -e POSTGRES_DB=finanzas_test -e POSTGRES_USER=finanzas_test \
  -e POSTGRES_PASSWORD=solo-pruebas-locales postgres:18

# Repetir hasta que indique que acepta conexiones.
docker exec finanzas-db-test pg_isready -U finanzas_test -d finanzas_test

docker exec -i finanzas-db-test psql -X -v ON_ERROR_STOP=1 \
  -U finanzas_test -d finanzas_test < database/001_initial.sql
docker exec -i finanzas-db-test psql -X -v ON_ERROR_STOP=1 \
  -U finanzas_test -d finanzas_test < database/002_auth_rate_limits.sql
docker exec -i finanzas-db-test psql -X -v ON_ERROR_STOP=1 \
  -U finanzas_test -d finanzas_test < database/verify.sql
docker exec -i finanzas-db-test psql -X -v ON_ERROR_STOP=1 \
  -U finanzas_test -d finanzas_test < database/verify_use_cases.sql

python3 -m json.tool docs/openapi.json > /dev/null
docker stop finanzas-db-test
```

Con PostgreSQL 18 instalado, alternativa sin Docker:

```bash
# Base local vacía y desechable; autenticación mediante configuración local de psql.
createdb finanzas_test
psql -X -v ON_ERROR_STOP=1 -d finanzas_test -f database/001_initial.sql
psql -X -v ON_ERROR_STOP=1 -d finanzas_test -f database/002_auth_rate_limits.sql
psql -X -v ON_ERROR_STOP=1 -d finanzas_test -f database/verify.sql
psql -X -v ON_ERROR_STOP=1 -d finanzas_test -f database/verify_use_cases.sql
```

Resultado esperado de verify.sql: NOTICE `OK: precisión, saldos, transferencias,
aislamiento referencial, presupuestos y baja lógica`, seguido de ROLLBACK.
Las pruebas usan emails `.invalid`, nunca usuarios reales. Las secuencias pueden
avanzar aunque la transacción revierta; esto es normal. La migración no es idempotente:
no ejecutarla otra vez sobre la misma base. Futuros cambios requieren nuevas migraciones.

Validación estática adicional, sin base de datos:

```bash
python3 -m venv /tmp/finanzas-validation
/tmp/finanzas-validation/bin/pip install -r tools/requirements-validation.txt
python3 tools/build_contract.py
/tmp/finanzas-validation/bin/python tools/validate_design.py
```

Esta validación no ejecuta constraints, triggers ni consultas; para eso se necesita
la prueba con PostgreSQL anterior. No se deben confundir ambos resultados.

### Fase 1 — etapa 1.2 completada

Se ejecutó el esquema y ambos scripts de prueba en PostgreSQL 18.7: todas las
verificaciones pasaron. Además, 45 casos JSON y la estructura OpenAPI pasaron.
El contrato revisado `1.0.0-draft.2` exige entradas canónicas y usa
`X-Expected-Version` para evitar sobrescribir versiones persistidas.
Ver decisiones, escenario numérico y límites de evidencia en `docs/casos-de-uso.md`.

Para repetir todas las pruebas de base sin tocar una base existente, con los
binarios PostgreSQL 18 instalados (ejecutar como usuario normal):

```bash
python3 tools/run_database_checks.py --bin-dir /usr/lib/postgresql/18/bin
```

Si los binarios están en PATH, omitir `--bin-dir`. El script crea y elimina un
clúster en `/tmp`, sin abrir TCP. Solo usa autenticación trust dentro de un socket
privado protegido por permisos del directorio temporal; es un entorno de prueba.
No instala paquetes ni descarga dependencias. `--share-dir` permite indicar los
archivos auxiliares cuando se usan binarios extraídos en una ubicación alternativa.

La fase 1 quedó validada y se continuó, con confirmación, a etapa 2.1.

### Fase 2 — etapa 2.1 completada

Se implementaron `/api/v1/health/live` y `/api/v1/health/ready`, conexión PDO,
respuesta/error JSON común y Docker Compose de desarrollo. Los importes conservan
su representación decimal exacta. Pasaron 64 aserciones PHP con PDO real, 145
aserciones HTTP y la validación de Compose; ver detalles y límites en la guía
de esta etapa. La imagen Docker/Apache aún requiere ejecución en un host con Engine.

Arranque desde esta raíz, después de asignar una clave local a DB_PASSWORD:

```bash
cp .env.example .env
# Editar DB_PASSWORD en .env antes de iniciar.
docker compose config --quiet
docker compose up --build -d --wait
curl -i http://127.0.0.1:8080/api/v1/health/ready
```

Esta base se extendió, con confirmación, en etapa 2.2.

### Fase 2 — etapa 2.2 completada

Se implementaron registro, login, logout y `/me`, con Argon2id, tokens opacos de
24 horas (solo su digest persistido), sesiones independientes, middleware y límites
atómicos de intentos. El contrato vigente es `1.0.0-draft.4`.
Pasaron 77 aserciones PHP, 606 aserciones HTTP y 49 casos JSON.
La guía de etapa 2.2 incluye flujo manual y límites de evidencia.

Una instalación nueva aplica 001 y 002 al inicializar el volumen. Para una base
existente de etapa 2.1, aplicar **solo 002**, una vez, antes de iniciar la versión
nueva. Ver comandos exactos en `docs/backend-etapa-2.2.md`; no reinicializar el
volumen ni volver a ejecutar 001.

Esta base se extendió, con confirmación, en etapa 2.3.

### Fase 2 — etapa 2.3 completada

Se implementaron cuentas, categorías y monedas, con listas paginadas, propietario
derivado del token, archivo/restauración y control de versiones. No requiere nueva
migración si ya se aplicaron 001+002. Contrato vigente: `1.0.0-draft.5`.

Pasaron 77 aserciones PHP, 1236 aserciones HTTP (606 base/auth y 630 catálogo) y
49 casos JSON. Los listados no mezclan usuarios, los cambios simultáneos no se
sobrescriben y el archivo conserva saldos e historia. La guía de etapa 2.3 incluye
comandos manuales y el runner de pruebas desechables.

Esta base se extendió, con confirmación, en etapa 2.4.

### Fase 2 — etapa 2.4 completada

Se implementaron ingreso, gasto y transferencia, listado con filtros, edición y
baja lógica. POST exige Idempotency-Key y confirma movimiento/recibo en un mismo
commit. El replay conserva el data original sin recrear movimientos borrados.
No requiere nueva migración sobre 001+002. Contrato: `1.0.0-draft.6`.

Pasaron 87 aserciones PHP con PDO, 2004 HTTP (606 base/auth, 630 catálogo y 768
movimientos), OpenAPI, 49 casos JSON y las pruebas SQL. Se verificaron rollback ante
fallo al guardar recibo, operaciones simultáneas, fechas por zona y precisión exacta.
La guía de etapa 2.4 incluye ejemplos manuales y ejecución del runner desechable.

Esta base se extendió, con confirmación, en etapa 2.5.

### Fase 2 — etapa 2.5 completada

Se implementó `/api/v1/summary` con apertura, ingresos, gastos, neto, cierre y
categorías por moneda. Un único SELECT mantiene el snapshot de todo el resumen;
las transferencias no alteran flujos y el archivo conserva el patrimonio.
No requiere migraciones adicionales sobre 001+002. Contrato: `1.0.0-draft.7`.

Pasaron 87 aserciones PHP con PDO, 3048 HTTP (1044 nuevas de resumen), OpenAPI,
49 casos JSON y las pruebas SQL. Se comprobaron precisión, aislamiento, ediciones,
bajas y lecturas concurrentes durante escrituras atómicas.

Esta base se extendió, con confirmación, en etapa 2.6.

### Fase 2 — etapa 2.6 completada

Se implementaron presupuestos mensuales propios por categoría de gasto/moneda,
con listas filtradas, gasto real y disponible exactos, versiones y borrado sin
afectar movimientos. No requiere nueva migración sobre 001+002.
Contrato vigente: `1.0.0-draft.8`; todas las operaciones REST previstas implementadas.

Pasaron 87 aserciones PHP con PDO, 3777 HTTP (729 nuevas de presupuestos), OpenAPI,
49 casos JSON y verificaciones SQL. Se comprobaron aislamiento, importes grandes,
meses extremos, archivo, duplicados y concurrencia.

La fase 2 funcional queda completa. Esta base se extendió, con confirmación, en etapa 3.1.
Docker/Apache aún requiere prueba con Engine; integración final y OCI siguen en fase 5.

### Fase 3 — etapa 3.1 completada

Web HTML/CSS/JavaScript sin dependencias de producción ni compilación. Registro,
acceso, validación de sesión al recargar, perfil real y cierre de sesión conectados
a la API existente. La raíz redirige a `/app/`; API y web comparten origen.
El token se conserva en sessionStorage con vencimiento, sin contraseñas ni perfil
persistidos. La web informa los errores de validación, límites y fallos de red.

No hay migraciones ni cambios al contrato REST `1.0.0-draft.8`. Playwright es una
dependencia exclusiva de desarrollo para probar los flujos con Chrome y una base
desechable. La guía incluye comandos y límites de la verificación.

Esta base se extendió, con confirmación, en etapa 3.2.

### Fase 3 — etapa 3.2 completada

El acceso abre Resumen; Mi cuenta conserva perfil y cierre de sesión. El dashboard
consulta apertura, ingresos, gastos, neto y cierre por moneda, con fechas inclusivas,
desglose y proporciones de categorías. Las categorías archivadas conservan su nombre
e identificación. Se consultan todas las páginas del catálogo, incluyendo archivadas.

Los importes siguen siendo strings; el formato agrupa dígitos sin convertir a float
y las verificaciones/proporciones usan BigInt de centavos. ARS y USD permanecen
separados. El mes inicial usa la zona del usuario. Los cambios de filtro cancelan
la consulta anterior y eliminan sus resultados; 401/logout limpian los datos.

No hay migraciones ni cambios al contrato REST `1.0.0-draft.8`. Pasaron las pruebas
SQL/OpenAPI, 87 aserciones PHP, 3777 HTTP, las cinco pruebas Node de dinero/fechas y
las suites Chrome de autenticación y dashboard. La guía registra alcance y evidencia.

Esta base se extendió, con confirmación, en etapa 3.3.

### Fase 3 — etapa 3.3 completada

Se incorporaron Cuentas y Categorías a la navegación: creación, edición del nombre,
archivo y restauración, con listados paginados y filtros de estado/tipo. Los saldos
mantienen formato exacto y moneda; no se modifican directamente desde las cuentas.

PATCH/DELETE envían la versión leída y los conflictos requieren revisar o cancelar
la operación. Ante un guardado de resultado incierto se bloquea el reenvío hasta
revisar el estado. Las mutaciones invalidan el dashboard para actualizarlo al volver.
No hay migraciones ni cambios al contrato REST `1.0.0-draft.8`.

La guía incluye pruebas de navegador sobre PHP/PostgreSQL reales y datos desechables,
con regresión SQL/OpenAPI/PHP/HTTP. La web sigue sin dependencias de producción.

Esta base se extendió, con confirmación, en etapa 3.4.

### Fase 3 — etapa 3.4 completada

Se incorporó Movimientos con registro de ingresos, gastos y transferencias propias
en la misma moneda. La entrada admite coma o punto decimal sin redondear; envía
strings canónicos. El historial tiene filtros inclusivos de fechas, tipo, moneda,
cuenta (origen o destino) y categoría, con paginación real y referencias archivadas.

Cada alta usa un UUID v4 y un cuerpo fijo. Ante una respuesta incierta, el usuario
puede reintentar exactamente esa solicitud o consultar el historial; no se reenvía
automáticamente. La vista se limpia al cerrar sesión y los cambios invalidan Resumen.
No hay migraciones ni cambios al contrato `1.0.0-draft.8`.

Las fechas se comparten mediante dates.js y se ampliaron las pruebas de dinero.
El runner permite SQL+web focalizado con --web-only y selección WEB_TEST_SUITES;
la entrega también pasa por la regresión completa. Ver evidencia y límites en la guía.

Esta base se extendió, con confirmación, en etapa 3.5.

### Fase 3 — etapa 3.5 completada

El historial incorpora Editar y Dar de baja. Editar consulta el detalle actual y
permite corregir cuenta, destino/categoría, importe, fecha y descripción sin cambiar
tipo ni moneda. La baja requiere confirmación y revierte efectos en cuentas/resumen.
PATCH/DELETE envían X-Expected-Version; un conflicto exige releer o cancelar.

Las escrituras inciertas se resuelven mediante GET, sin reintentar PATCH/DELETE.
Se pueden sustituir referencias archivadas al editar o dar de baja su movimiento
sin restaurarlas. Se conserva precisión exacta, filtro/página, limpieza de sesión y
la idempotencia de creación. No hay migraciones ni cambios a `1.0.0-draft.8`.

Esta etapa completa el alcance web previsto. Con confirmación, se continuó a
**Fase 4, etapa 4.1**, estructura Android Kotlin, DTO, red y almacenamiento seguro
del token. OCI y mantenimiento conservan la fase 5. Docker/Apache sigue pendiente
de prueba con Engine; la guía registra evidencia y límites.


### Fase 4 — etapa 4.1 completada

Proyecto Android nativo con núcleo Kotlin/JVM, DTO de las 28 operaciones REST,
Retrofit/OkHttp, repositorio de sesión y persistencia AES-GCM con Android Keystore.
Los importes siguen siendo strings y los cálculos usan BigDecimal exacto.
La pantalla inicial consulta disponibilidad real de la API mediante MVVM/StateFlow.

HTTPS obligatorio en release, HTTP debug restringido a loopback/emulador, tokens
vinculados al endpoint y protección ante respuestas tardías de login/logout/401.
No hay migraciones ni cambios al contrato `1.0.0-draft.8`. Ver la guía Android para
compilar, ejecutar las pruebas y consultar los límites de la evidencia.

Con confirmación, se continuó a **Fase 4, etapa 4.2**, pantallas de registro/login y
restauración/cierre de sesión. OCI, Docker/Apache y mantenimiento siguen pendientes.


### Fase 4 — etapa 4.2 completada

Pantallas Android nativas de registro y acceso, validación local y del servidor,
perfil real y restauración mediante /me. Registrar vuelve al login sin crear sesión.
Al volver al primer plano se confirma la sesión antes de mostrar el perfil; el
vencimiento y los 401 retiran la identidad anterior. Logout limpia la vista y la
sesión local, e informa si no se pudo confirmar la revocación remota.

Controlador de presentación comprobable en JVM, ViewModel/StateFlow, contraseñas
sin persistencia de estado de vistas y protección ante respuestas tardías.
No hay migraciones ni cambios al contrato `1.0.0-draft.8`. La guía de 4.2 incluye
compilación, prueba manual, integración real y límites de verificación en Android.

Con confirmación, se continuó a **Fase 4, etapa 4.3**, dashboard y consulta de
movimientos. OCI, Docker/Apache y mantenimiento siguen pendientes.


### Fase 4 — etapa 4.3 completada

Dashboard Android con apertura, ingresos, gastos, neto, cierre y categorías por
moneda/período. Historial con filtros inclusivos, tipo, cuenta, categoría y páginas
reales de 20 movimientos, incluyendo referencias archivadas. Las transferencias
conservan origen/destino y quedan fuera de ingresos/gastos del resumen.

Modelos de dominio y repositorio financiero, MVVM/StateFlow y formato monetario
exacto. Los resultados se retiran al revalidar o invalidar sesión; las respuestas
tardías no sustituyen filtros ni identidades. No hay persistencia financiera offline
ni cambios al contrato `1.0.0-draft.8`. Ver guía de esta etapa para pruebas y límites.

Siguiente, tras confirmación: **Fase 4, etapa 4.4**, formulario rápido de gasto e
ingreso. OCI, Docker/Apache y mantenimiento siguen pendientes.
