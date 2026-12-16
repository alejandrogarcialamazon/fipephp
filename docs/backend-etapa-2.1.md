# Fase 2 — etapa 2.1: base ejecutable del backend

Registro histórico de etapa 2.1. La entrega vigente, sus migraciones y los
comandos/resultados actuales están en `backend-etapa-2.2.md`.

Implementados: carga de clases, entrada HTTP, router, respuestas/errores JSON,
lectura de configuración, PDO PostgreSQL, utilidades monetarias y salud del servicio.
El contrato `1.0.0-draft.3` conserva los campos JSON compartidos con los futuros
clientes web/Android. Autenticación y CRUD se implementarán en próximas etapas.

## Estructura y dependencias

```text
backend/
  public/index.php                 Entrada HTTP y único directorio público
  bootstrap.php                   Composición de dependencias
  autoload.php                    Carga PSR-4 del namespace Finanzas
  src/Modules/Health/
    Application/                  Caso de uso y puerto ReadinessProbe
    Infrastructure/               Verificación mediante PDO
    Http/                         Controlador
  src/Shared/
    Domain/Money.php              Validación y formato exacto de importes
    Http/                         Request, router, kernel y contrato JSON
    Infrastructure/               Configuración, conexión y logs
  docker/                         Configuración Apache/PHP
  tests/                          Pruebas PHP y servidor HTTP de prueba
  Dockerfile
compose.yaml                      API y PostgreSQL de desarrollo
```

El controlador usa el caso de uso; este depende de una interfaz, implementada por
el adaptador PDO. `bootstrap.php` conecta las piezas. La utilidad monetaria no
depende de HTTP y conserva importes como strings. El router de esta etapa registra
rutas fijas; los parámetros de recursos se agregarán al implementar CRUD.

No se requiere Composer ni un framework. PDO usa excepciones, prepares nativos,
resultados escalares como strings, sesiones UTC y límites de conexión/consulta/bloqueo.
Los SQL parametrizados se prueban con importes mayores al entero seguro de JavaScript.

## Arranque con Docker

Requisitos: Docker Engine y Docker Compose v2. Ejecutar desde la raíz del proyecto:

```bash
cp .env.example .env
# Editar DB_PASSWORD en .env: usar una contraseña exclusiva para desarrollo.
docker compose config --quiet
docker compose up --build -d --wait

curl -i http://127.0.0.1:8080/api/v1/health/live
curl -i http://127.0.0.1:8080/api/v1/health/ready
curl -I http://127.0.0.1:8080/api/v1/health/live
curl -i -X POST http://127.0.0.1:8080/api/v1/health/live
curl -i http://127.0.0.1:8080/api/v1/no-existe
```

Resultados: `200` en salud, `405` con Allow en POST, `404` en ruta inexistente.
Liveness responde `data.status=ok`; readiness responde `data.status=ready`.
Todos incluyen request_id generado por el servidor. El puerto puede cambiarse
con APP_PORT. El servicio db no publica puertos en el host.

La imagen copia el código: tras editar PHP se vuelve a ejecutar `docker compose up
--build -d --wait`. El contenedor usa Apache; el servidor incorporado de PHP se
reserva para pruebas locales.

En el primer arranque de un volumen vacío, PostgreSQL aplica únicamente
`database/001_initial.sql`. Los scripts de verificación no se ejecutan al iniciar.
Un volumen existente conserva sus datos y no vuelve a aplicar la migración.
Cambiar DB_PASSWORD en `.env` tampoco rota la contraseña de un rol ya creado.
Este Compose usa el rol inicial de PostgreSQL para desarrollo; separación de roles,
TLS, proxy HTTPS y configuración de la VM OCI se realizarán en fase 5.

Consultar el estado y detener, conservando el volumen:

```bash
docker compose ps
docker compose logs --tail=50 api db
docker compose down
```

Evitar publicar la salida expandida de `docker compose config`: contiene las
variables interpoladas. `--quiet` valida sin mostrarlas. `.env` se excluye de Git
y del contexto de construcción; no hay contraseñas reales en los archivos entregados.

## Configuración por entorno

PHP lee variables del proceso; no carga archivos `.env` directamente. Compose
interpola `.env` y entrega las variables al contenedor. Para ejecución sin Docker
hay que exportarlas en el proceso que inicia PHP.

| Variable | Función / valor |
|---|---|
| DB_HOST | Host o socket Unix; default `db` |
| DB_PORT | Puerto 1–65535; default `5432` |
| DB_NAME | Nombre requerido; letras, números y guion bajo, hasta 63 |
| DB_USER | Usuario requerido; mismo formato que DB_NAME |
| DB_PASSWORD | Contraseña requerida; nunca se incluye en el DSN o logs |
| DB_SSLMODE | `disable`, `prefer`, `require`, `verify-ca`, `verify-full`; default `prefer` |
| APP_PORT | Puerto local de Compose; default 8080 |
| APP_ENV | Marcador reservado para próximas etapas; no habilita errores públicos |

El DSN no permite separadores inyectados mediante host/nombre/puerto. La conexión
es perezosa: liveness funciona aunque PostgreSQL esté inaccesible. Readiness
verifica presencia de tablas/vistas, no una auditoría completa de columnas,
migraciones futuras, permisos ni integridad del esquema.

## Errores y entradas

El kernel devuelve el sobre `{data,error,meta}`. Un error inesperado produce un
mensaje genérico y un log con request_id, clase de excepción y SQLSTATE si aplica;
se omiten argumentos, cuerpo, Authorization, mensajes de excepciones y SQL.
Apache registra método, ruta sin query string, status y duración.

`Request::jsonObject()` impone `application/json`, máximo 64 KiB y un objeto no vacío.
JSON malformado o con claves repetidas, incluso Unicode escapado/anidado, devuelve
400. Un objeto vacío o una raíz de otro tipo devuelve 422. Un tipo de contenido
distinto devuelve 415 y un cuerpo excesivo 413. Los controladores de negocio
agregarán la validación de campos permitidos y tipos del contrato en sus etapas.
Las rutas de salud no requieren cuerpos ni autenticación.

## Cómo ejecutar las pruebas

Dentro de los contenedores iniciados:

```bash
docker compose exec -T api php tests/run.php
docker compose exec -T -e RUN_DATABASE_CHECKS=1 api php tests/run.php
```

Resultado esperado: 58 aserciones sin acceso a base y 64 con PDO real. Estas pruebas
solo consultan la base; los escenarios SQL financieros usan una base desechable.

Suite completa sin Docker, con PHP 8.5, extensiones pdo_pgsql/bcmath/mbstring y
PostgreSQL 18 instalados, ejecutando como usuario normal:

```bash
python3 -m venv /tmp/finanzas-validation
/tmp/finanzas-validation/bin/pip install -r tools/requirements-validation.txt
python3 tools/build_contract.py
/tmp/finanzas-validation/bin/python tools/validate_design.py
/tmp/finanzas-validation/bin/python tools/run_database_checks.py \
  --bin-dir /usr/lib/postgresql/18/bin --php-bin /usr/bin/php
```

El runner crea un clúster temporal por socket Unix privado, migra, verifica SQL,
ejecuta PHP y arranca servidores HTTP únicamente en 127.0.0.1 con puertos temporales.
Se comprueban errores 400/404/405/413/415/422/500/503, HEAD, cabeceras, precisión
de importes y el contrato OpenAPI. Los servidores y los datos temporales se eliminan
al terminar, también al fallar una aserción. Hace falta jsonschema en el Python
usado por el runner; está incluido en requirements-validation.txt.

`backend/tests/http_router.php` agrega rutas artificiales para probar el parser
y los errores. Esas rutas no se registran desde `public/index.php` y se comprueba
que respondan 404 en la aplicación real.

## Evidencia y límites de esta entrega

Ejecutado el 11/12/2026 con binarios temporales PHP 8.5.4 y PostgreSQL 18.7:

- Sintaxis válida de los 19 archivos PHP.
- PHP: 64 aserciones, incluidas consultas PDO reales.
- HTTP: 145 aserciones con respuestas contrastadas contra OpenAPI.
- SQL: migración y ambos scripts financieros aprobados.
- OpenAPI y 45 ejemplos JSON aprobados.
- Compose v2.40.3: `config --quiet` aprobado.

El entorno no dispone de Docker Engine: la construcción de la imagen y la ejecución
de Apache dentro de los contenedores quedan pendientes de verificar con los comandos
de arranque anteriores. Las pruebas HTTP ejecutadas usaron el servidor local de PHP.
No se modificó ni desplegó infraestructura OCI.

## Siguiente etapa

Tras confirmación: fase 2, etapa 2.2, registro/login/logout y `/me`, hash Argon2id,
tokens opacos y middleware de autenticación con pruebas de expiración/revocación.
CRUD financiero y frontend se mantienen en sus etapas posteriores.

## Referencias

- [Imagen PHP oficial y extensiones](https://hub.docker.com/_/php).
- [Imagen PostgreSQL oficial: volumen de PostgreSQL 18](https://hub.docker.com/_/postgres).
- [Docker Compose: espera de dependencias saludables](https://docs.docker.com/compose/how-tos/startup-order/).
- [PHP: atributos PDO](https://www.php.net/manual/en/pdo.setattribute.php).
