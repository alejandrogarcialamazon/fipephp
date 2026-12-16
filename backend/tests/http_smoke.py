"""Suite HTTP de infraestructura y autenticación; ejecutar mediante el runner."""
import json
import re
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
import http_support as support
from http_support import args, check, db_action, post, send, server

with server(fixture=True) as base:
    status, _, live = send(base, '/api/v1/health/live')
    check(status == 200 and live['data']['status'] == 'ok', 'Liveness inválido.')
    status, _, ready = send(base, '/api/v1/health/ready')
    check(status == 200 and ready['data']['status'] == 'ready', 'Readiness no verifica la base migrada.')
    check(send(base, '/api/v1/health/live', method='HEAD')[0] == 200, 'HEAD falló.')
    status, headers, data = send(base, '/api/v1/health/live', method='POST')
    check(status == 405 and headers['Allow'] == 'GET, HEAD', 'Método no permitido sin Allow.')
    for path in ['/api/v1/missing', '/bootstrap.php', '/src/Shared/Infrastructure/Environment.php', '/.env']:
        check(send(base, path)[0] == 404, 'Archivo interno expuesto o ruta desconocida aceptada.')
    payload = b'{"amount":"9007199254740993.01","id":"9223372036854775807"}'
    status, _, data = send(base, '/_test/echo', method='POST', body=payload, content_type='application/json; charset=utf-8')
    check(status == 200 and data['data']['amount'] == '9007199254740993.01' and isinstance(data['data']['id'], str), 'Pérdida de precisión en HTTP.')
    cases = [
        (b'{', 400, 'BAD_JSON'),
        (b'{"x":1,"x":2}', 400, 'BAD_JSON'),
        (br'{"x":1,"\u0078":2}', 400, 'BAD_JSON'),
        (b'{"items":[{"x":1,"x":2}]}', 400, 'BAD_JSON'),
        (b'', 422, 'VALIDATION_ERROR'),
        (b'{}', 422, 'VALIDATION_ERROR'),
        (b'[]', 422, 'VALIDATION_ERROR'),
        (b'x' * 65537, 413, 'PAYLOAD_TOO_LARGE'),
    ]
    for body, expected_status, expected_code in cases:
        status, _, data = send(base, '/_test/echo', method='POST', body=body, content_type='application/json')
        check(status == expected_status and data['error']['code'] == expected_code, 'Estado/código JSON incorrecto.')
    status, _, data = send(base, '/_test/echo', method='POST', body=payload, content_type='text/plain')
    check(status == 415 and data['error']['code'] == 'UNSUPPORTED_MEDIA_TYPE', 'Tipo de contenido aceptado indebidamente.')
    status, _, data = send(base, '/_test/error')
    check(status == 500 and data['error']['code'] == 'INTERNAL_ERROR', 'No se normalizó el error inesperado.')
    check('sentinel' not in json.dumps(data), 'Se filtró una excepción al cliente.')

with server(overrides={'DB_NAME': 'missing_' + uuid.uuid4().hex}) as base:
    check(send(base, '/api/v1/health/live')[0] == 200, 'Liveness depende de la base.')
    status, headers, data = send(base, '/api/v1/health/ready')
    check(status == 503 and headers['Retry-After'] == '5' and data['error']['code'] == 'UNAVAILABLE', 'Fallo DB no normalizado.')
    check(send(base, '/_test/echo', method='POST')[0] == 404, 'Ruta de prueba presente en aplicación real.')

with server(overrides={'DB_HOST': 'localhost;dbname=private'}) as base:
    status, _, data = send(base, '/api/v1/health/ready')
    check(status == 500 and data['error']['code'] == 'INTERNAL_ERROR', 'Configuración inválida no controlada.')
    check('private' not in json.dumps(data), 'Se filtró configuración.')

if args.empty_db:
    with server(overrides={'DB_NAME': args.empty_db}) as base:
        check(send(base, '/api/v1/health/ready')[0] == 503, 'Readiness acepta una base sin esquema.')

prefix = 'auth_' + uuid.uuid4().hex + '_'
email = prefix + 'main@example.invalid'
other_email = prefix + 'other@example.invalid'
password = '  frase-segura-á-1234  '
try:
    db_action('reset_limits')
    with server(workers=2) as base:
        check(send(base, '/api/v1/me')[0] == 401, 'Usuario actual accesible sin token.')
        check(send(base, '/api/v1/auth/logout', method='POST')[0] == 401, 'Logout accesible sin token.')
        invalid_payloads = [
            {}, {'name': 'Nombre', 'email': email, 'password': 'corta'},
            {'name': 'Nombre', 'email': email, 'password': 'x'*129},
            {'name': 'Nombre', 'email': email, 'password': 'válida-123456\u0000'},
            {'name': 'Nombre', 'email': 'no-es-email', 'password': password},
            {'name': '   ', 'email': email, 'password': password},
            {'name': 'N\u0000ulo', 'email': email, 'password': password},
            {'name': 'Nombre', 'email': email, 'password': 123456789012},
            {'name': 'Nombre', 'email': email, 'password': password, 'user_id': '999'},
            {'name': 'Nombre', 'email': email, 'password': password, 'timezone': 'UTC'},
            {'name': 'N'*101, 'email': email, 'password': password},
            {'name': 'Nombre', 'email': None, 'password': password},
        ]
        for payload in invalid_payloads:
            check(post(base, '/auth/register', payload)[0] == 422, 'Registro inválido aceptado.')
        status, headers, data = post(base, '/auth/register', {'name': '  Alejandro  ', 'email': email.upper(), 'password': password})
        check(status == 201 and headers['Location'] == '/api/v1/me', 'Registro no devuelve 201/Location.')
        user = data['data']
        check(user['name'] == 'Alejandro' and user['email'] == email and isinstance(user['id'], str), 'Normalización incorrecta.')
        check('password_hash' not in user and 'token' not in user, 'Registro expone hash o crea sesión.')
        check(db_action('tokens_count', email=email)['count'] == 0, 'Registro creó token.')
        check(post(base, '/auth/register', {'name': 'Otro', 'email': email, 'password': password})[0] == 409, 'Email duplicado aceptado.')
        wrong = post(base, '/auth/login', {'email': email, 'password': 'contraseña-incorrecta'})
        unknown = post(base, '/auth/login', {'email': prefix+'unknown@example.invalid', 'password': 'contraseña-incorrecta'})
        check(wrong[0] == unknown[0] == 401 and wrong[2]['error'] == unknown[2]['error'], 'Login enumera existencia por respuesta.')
        check(wrong[1]['WWW-Authenticate'] == 'Bearer realm="finanzas"', 'Falta desafío Bearer.')
        check(post(base, '/auth/login', {'email': email, 'password': password.strip()})[0] == 401, 'La contraseña fue recortada.')
        status, _, data = post(base, '/auth/login', {'email': email.upper(), 'password': password})
        check(status == 200 and data['data']['user'] == user, 'Login correcto falló.')
        token = data['data']['token']
        check(bool(re.fullmatch(r'[A-Za-z0-9_-]{43}', token)), 'Formato de token inválido.')
        stored = db_action('inspect', email=email, password=password, token=token)
        check(stored['algorithm'] == 'argon2id' and stored['password_matches'], 'Hash de contraseña incorrecto.')
        check(stored['options'] == {'memory_cost': 65536, 'time_cost': 3, 'threads': 1}, 'Costo Argon2 inesperado.')
        check(stored['token']['bytes'] == '32' and stored['token']['digest_matches'] == '1', 'La base no guarda SHA-256 del token.')
        check(float(stored['token']['lifetime']) == 86400, 'La sesión no dura 24 horas.')
        check(send(base, '/api/v1/me', token=token)[2]['data'] == user, 'Identidad de sesión incorrecta.')
        check(send(base, '/api/v1/me', method='HEAD', token=token)[0] == 200, 'HEAD /me no autentica.')
        check(send(base, '/api/v1/me?user_id=999', token=token)[0] == 422, 'Query de identidad no permitida aceptada.')
        for authorization in ['Basic abc', 'Bearer bad', 'Bearer ' + token + ', ' + token]:
            check(send(base, '/api/v1/me', extra_headers={'Authorization': authorization})[0] == 401, 'Header inválido aceptado.')
        check(send(base, '/api/v1/me', token='A'*43)[0] == 401, 'Token desconocido aceptado.')
        check(send(base, '/api/v1/me', extra_headers={'Authorization': 'bearer   '+token})[0] == 200, 'Esquema Bearer case-insensitive/múltiples espacios.')
        check(send(base, '/api/v1/me', method='GET', body=json.dumps({'token': token}).encode(), content_type='application/json')[0] == 401, 'Token en cuerpo aceptado.')
        second = post(base, '/auth/login', {'email': email, 'password': password})[2]['data']['token']
        check(second != token, 'Dos sesiones comparten token.')
        check(post(base, '/auth/register', {'name': 'Otro', 'email': other_email, 'password': password})[0] == 201, 'Segundo usuario no creado.')
        other = post(base, '/auth/login', {'email': other_email, 'password': password})[2]['data']
        check(send(base, '/api/v1/me', token=other['token'])[2]['data']['id'] != user['id'], 'Se mezclaron usuarios.')
        check(post(base, '/auth/logout', {}, token=token)[0] == 422, 'Logout acepta cuerpo no definido.')
        check(send(base, '/api/v1/auth/logout', method='POST', token=token)[2]['data'] == {'revoked': True}, 'Logout no revocó.')
        check(send(base, '/api/v1/me', token=token)[0] == 401, 'Token revocado sigue activo.')
        check(send(base, '/api/v1/auth/logout', method='POST', token=token)[0] == 401, 'Logout repetido acepta token revocado.')
        check(send(base, '/api/v1/me', token=second)[0] == 200, 'Logout revocó otra sesión propia.')
        check(send(base, '/api/v1/me', token=other['token'])[0] == 200, 'Logout revocó otro usuario.')
        check(db_action('expire', token=second)['changed'] == 1, 'No se pudo simular vencimiento.')
        check(send(base, '/api/v1/me', token=second)[0] == 401, 'Token vencido aceptado.')
        check(send(base, '/api/v1/auth/logout', method='POST', token=second)[0] == 401, 'Logout con token vencido aceptado.')
        db_action('weaken_hash', email=email, password=password)
        refreshed = post(base, '/auth/login', {'email': email, 'password': password})[2]['data']['token']
        stored = db_action('inspect', email=email, password=password, token=refreshed)
        check(stored['options']['memory_cost'] == 65536 and stored['options']['time_cost'] == 3, 'Login no actualiza hash obsoleto.')

        for suffix, boundary_password in [('min', 'x'*12), ('max', '🔐'*128)]:
            boundary_email = prefix + suffix + '@example.invalid'
            check(post(base, '/auth/register', {'name': 'N'*100, 'email': boundary_email, 'password': boundary_password})[0] == 201,
                  'Límite válido de nombre/contraseña rechazado.')
            check(post(base, '/auth/login', {'email': boundary_email, 'password': boundary_password})[0] == 200,
                  'Contraseña de límite válido no permite login.')
        check(post(base, '/auth/login', {'email': prefix+'max@example.invalid', 'password': '🔐'*127})[0] == 401,
              'La contraseña Unicode de 128 caracteres fue truncada.')

        # Varias peticiones/varios workers: unicidad de email y revocación atómica.
        db_action('reset_limits')
        race_email = prefix + 'race@example.invalid'
        barrier = threading.Barrier(2)
        def simultaneous_register(_):
            barrier.wait()
            return post(base, '/auth/register', {'name': 'Carrera', 'email': race_email, 'password': password})[0]
        with ThreadPoolExecutor(max_workers=2) as pool:
            check(sorted(pool.map(simultaneous_register, range(2))) == [201, 409], 'Registro simultáneo duplicó usuario o devolvió 500.')
        barrier = threading.Barrier(2)
        def simultaneous_logout(_):
            barrier.wait()
            return send(base, '/api/v1/auth/logout', method='POST', token=refreshed)[0]
        with ThreadPoolExecutor(max_workers=2) as pool:
            check(sorted(pool.map(simultaneous_logout, range(2))) == [200, 401], 'Logout simultáneo revocó dos veces.')

        # Los límites cuentan solicitudes válidas en forma, incluyendo fallos.
        db_action('reset_limits')
        for _ in range(20):
            check(post(base, '/auth/login', {'email': email, 'password': 'incorrecta'})[0] == 401, 'Límite bloqueó antes de 20 intentos.')
        status, headers, data = post(base, '/auth/login', {'email': email, 'password': password}, extra_headers={'X-Forwarded-For': '203.0.113.55'})
        check(status == 429 and data['error']['code'] == 'RATE_LIMITED' and 1 <= int(headers['Retry-After']) <= 900, 'Límite de login omitido/falsificable.')
        db_action('expire_limits')
        check(post(base, '/auth/login', {'email': email, 'password': password})[0] == 200, 'Ventana vencida no reinicia límite.')
        db_action('reset_limits')
        for _ in range(5):
            check(post(base, '/auth/register', {'name': 'Duplicado', 'email': email, 'password': password})[0] == 409, 'Límite registro bloqueó antes de 5.')
        status, headers, data = post(base, '/auth/register', {'name': 'Duplicado', 'email': email, 'password': password})
        check(status == 429 and 1 <= int(headers['Retry-After']) <= 3600, 'Límite registro omitido.')
finally:
    db_action('cleanup', prefix=prefix)

print(f'OK HTTP base/auth: {support.checks} aserciones; respuestas validadas contra OpenAPI.')
