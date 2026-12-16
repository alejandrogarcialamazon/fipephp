# Fase 2 — etapa 2.2: autenticación por token

Registro histórico de etapa 2.2. El estado y comandos actuales de catálogo están
en `backend-etapa-2.3.md`; el contrato vigente está en `api-v1.md`.

Implementados y probados: registro, login, logout, usuario actual, middleware de
autenticación y límites de intentos. El contrato vigente es `1.0.0-draft.4`.

## Diseño

`Modules/Auth` separa dominio, aplicación, HTTP y adaptadores PostgreSQL/Argon2id.
`AuthService` depende de interfaces UserRepository, TokenRepository, PasswordHasher
y AttemptLimiter. `bootstrap.php` inyecta sus implementaciones; HTTP traduce los
errores de dominio al contrato JSON común. RequireAuthentication envolverá también
los próximos controladores financieros.

| Método y ruta | Entrada | Respuesta |
|---|---|---|
| POST /api/v1/auth/register | name, email, password | 201 User; no inicia sesión |
| POST /api/v1/auth/login | email, password | 200 Session con token, expires_at y user |
| GET /api/v1/me | Authorization Bearer | 200 User del token |
| POST /api/v1/auth/logout | Authorization Bearer, sin cuerpo | 200 revoked=true |

Las rutas no admiten query params; campos desconocidos o tipos incorrectos se
rechazan con 422. `/me` también admite HEAD. Los errores mantienen el mismo sobre
JSON, request_id, no-store y códigos estables definidos en api-v1.md.

Las contraseñas conservan espacios y caracteres Unicode. Se almacenan con Argon2id
(64 MiB, 3 pasadas, 1 hilo) y salt generado por PHP. El login correcto actualiza
hashes con parámetros anteriores mediante UPDATE condicional. La respuesta de
usuario se construye con una lista explícita de campos públicos.

Cada login genera 32 bytes criptográficos y los codifica base64url sin padding
(43 caracteres). Solo el SHA-256 de esa cadena se guarda como BYTEA de 32 bytes.
PostgreSQL determina creación y vencimiento absoluto a 24 horas. Una consulta
atómica verifica digest, vencimiento y revocación. Logout hace un UPDATE condicional
por token y usuario; dos logout simultáneos producen 200 y 401. Revocar no afecta
otras sesiones, aunque pertenezcan al mismo usuario.

Las credenciales incorrectas y el email inexistente responden el mismo 401. El caso
de usuario inexistente verifica un hash artificial del costo actual. No se promete
igualdad de latencias de red/base. Los 401 incluyen el desafío WWW-Authenticate.

Un UPSERT atómico por IP directa y operación aplica límites de 5 registros/hora
y 20 login/15 minutos. Los fallos de login y duplicados de registro también cuentan;
un cuerpo inválido rechazado por validación no consume un intento. Los contadores
persisten entre procesos y reinicios del contenedor. X-Forwarded-For no permite
eludirlos. Al bloquear se incluye Retry-After; los rechazos no prolongan la ventana.
El hash de una IP no constituye anonimización frente a enumeración de direcciones.

## Actualización de una base existente de etapa 2.1

La migración inicial no cambió. La nueva tabla de límites está en
`database/002_auth_rate_limits.sql`. Aplicarla una sola vez, con la base anterior
ya inicializada, antes de esperar readiness del nuevo backend:

```bash
docker compose up -d db
docker compose exec -T db sh -c \
  'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < database/002_auth_rate_limits.sql
docker compose up --build -d --wait
```

Ejecutar desde la raíz del proyecto. Esta migración agrega una tabla y un índice;
no elimina usuarios, cuentas, movimientos o tokens. No volver a ejecutar 001 ni
eliminar el volumen para actualizar. Si 002 ya se aplicó, omitir el comando psql.
Readiness verifica ahora también la tabla auth_rate_limits.

## Instalación nueva

Para un volumen vacío, Compose monta 001 y 002 y PostgreSQL las ejecuta en orden:

```bash
cp .env.example .env
# Editar DB_PASSWORD con una contraseña de desarrollo antes de iniciar.
docker compose config --quiet
docker compose up --build -d --wait
curl -i http://127.0.0.1:8080/api/v1/health/ready
```

La API sigue publicada solo en 127.0.0.1 para desarrollo. No se desplegó en OCI.
Los parámetros de base y volumen son los descritos en backend-etapa-2.1.md.

## Prueba manual del flujo

Los datos siguientes son ficticios y exclusivamente de prueba local:

```bash
curl -i -X POST http://127.0.0.1:8080/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"name":"Alejandro","email":"demo@example.invalid","password":"frase-de-prueba-1234"}'

FINANZAS_DEMO_TOKEN="$(curl -fsS -X POST http://127.0.0.1:8080/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"demo@example.invalid","password":"frase-de-prueba-1234"}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["token"])')"

curl -i http://127.0.0.1:8080/api/v1/me \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN"
curl -i -X POST http://127.0.0.1:8080/api/v1/auth/logout \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN"
curl -i http://127.0.0.1:8080/api/v1/me \
  -H "Authorization: Bearer $FINANZAS_DEMO_TOKEN"
unset FINANZAS_DEMO_TOKEN
```

Esperado: registro 201, login 200, `/me` 200, logout 200, y luego `/me` 401.
Repetir el registro devuelve 409. Cada nuevo login crea una sesión independiente.
No incluir el token en una URL, archivo de proyecto, log o captura compartida.

## Pruebas automáticas

Pruebas PHP de utilidades y validación:

```bash
docker compose exec -T api php tests/run.php
docker compose exec -T -e RUN_DATABASE_CHECKS=1 api php tests/run.php
```

Esperado: 71 aserciones sin DB y 77 con PDO. Estos comandos no crean usuarios.
La suite HTTP completa sí crea identidades artificiales y exige el clúster
desechable gestionado por el runner, evitando ejecutarla contra datos personales:

```bash
python3 -m venv /tmp/finanzas-validation
/tmp/finanzas-validation/bin/pip install -r tools/requirements-validation.txt
python3 tools/build_contract.py
/tmp/finanzas-validation/bin/python tools/validate_design.py
/tmp/finanzas-validation/bin/python tools/run_database_checks.py \
  --bin-dir /usr/lib/postgresql/18/bin --php-bin /usr/bin/php
```

Requiere PHP 8.5 con pdo_pgsql/bcmath/mbstring, Argon2id y PostgreSQL 18 locales.
El runner migra 001+002, prueba SQL, ejecuta PHP y arranca servidores PHP únicamente
en localhost. Usa dos workers para probar carreras reales de registro y logout.
Vencimientos y ventanas se simulan modificando solo filas de la base de prueba;
no se espera 24 horas ni se cambia el reloj del sistema.
Los procesos, logs y clúster temporal se eliminan al terminar.

El auxiliar CLI `tests/auth_db.php` solo funciona con AUTH_TEST_MODE=1 y no se sirve
desde public/. No devuelve hashes ni tokens; recibe datos sintéticos por stdin para
verificar persistencia, expiración y rehash. La aplicación real no contiene rutas
de administración de prueba ni un modo de saltar autenticación.

## Evidencia y alcance

Verificado el 11/12/2026 con PHP 8.5.4 y PostgreSQL 18.7:

- 37 archivos PHP sin errores de sintaxis.
- 77 aserciones PHP con PDO real.
- 606 aserciones HTTP, con respuestas contrastadas contra OpenAPI.
- Registro normalizado y duplicado, límites de longitudes y tipos, rechazo de NUL
  y campos desconocidos, contraseñas Unicode de 128 caracteres sin truncado.
- Hash Argon2id, digest de token de 32 bytes, TTL exacto de 86400 segundos y rehash.
- Sesiones separadas, desconocidas, expiradas y revocadas; rechazo de identidad por
  query o token en cuerpo; carreras de registro/logout y límite de intentos.
- Migraciones y verificaciones financieras anteriores aprobadas.
- OpenAPI válido; 13 ejemplos JSON aceptados y 36 inválidos rechazados.

La construcción/ejecución de Docker/Apache sigue pendiente en un host con Engine;
las pruebas HTTP ejecutadas usaron el servidor local de PHP. Producción requerirá
HTTPS, recursos adecuados para Argon2/Apache y definición de proxies de confianza
en fase 5. No hay refresh, recuperación/verificación de email ni gestión de sesiones
desde clientes en esta etapa. La limpieza periódica de tokens vencidos y contadores
antiguos se incorporará al mantenimiento de fase 5.

## Siguiente etapa

Tras confirmación: **Fase 2, etapa 2.3**, CRUD de cuentas y categorías, catálogo de
monedas y autorización por propietario, reutilizando el middleware implementado.

## Referencias

- [PHP: password_hash y Argon2id](https://www.php.net/manual/en/function.password-hash.php).
- [PHP: actualización de hashes](https://www.php.net/manual/en/function.password-needs-rehash.php).
- [PHP: random_bytes](https://www.php.net/manual/en/function.random-bytes.php).
- [Bearer en Authorization, RFC 6750](https://www.rfc-editor.org/rfc/rfc6750.html#section-2.1).
