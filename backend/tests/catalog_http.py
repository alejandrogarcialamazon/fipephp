"""Cuentas/categorías/monedas: suite de etapa 2.3, solo en clúster desechable."""
import json
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import http_support as support
from http_support import check, db_action, post, send, server

prefix = 'auth_' + uuid.uuid4().hex + '_'
password = 'contraseña-de-catálogo-123'

def mutation(base, route, method, token, version=None, payload=None):
    headers = {} if version is None else {'X-Expected-Version': str(version)}
    return send(base, '/api/v1'+route, method=method, token=token, extra_headers=headers,
                body=None if payload is None else json.dumps(payload).encode(),
                content_type=None if payload is None else 'application/json')

try:
    db_action('reset_limits')
    with server(workers=2) as base:
        sessions = []
        for suffix in ['owner', 'other']:
            email = prefix + suffix + '@example.invalid'
            check(post(base, '/auth/register', {'name': suffix, 'email': email, 'password': password})[0] == 201, 'No creó usuario de prueba.')
            sessions.append(post(base, '/auth/login', {'email': email, 'password': password})[2]['data'])
        token, other = sessions[0]['token'], sessions[1]['token']
        for route in ['/accounts', '/categories', '/currencies', '/accounts/1', '/categories/1']:
            check(send(base, '/api/v1'+route)[0] == 401, 'Catálogo accesible sin sesión.')
        status, _, data = send(base, '/api/v1/currencies', token=token)
        check(status == 200 and data['data'] == [{'code': 'ARS', 'minor_units': 2}, {'code': 'USD', 'minor_units': 2}], 'Catálogo de monedas incorrecto.')
        check('page' not in data['meta'], 'Monedas no debe paginar.')
        check(send(base, '/api/v1/currencies?page=1', token=token)[0] == 422, 'Monedas acepta filtro desconocido.')
        check(send(base, '/api/v1/accounts', token=token)[2]['data'] == [], 'Cuenta nueva contiene registros ajenos.')
        invalid_accounts = [
            {}, {'name': '   ', 'type': 'cash', 'currency': 'ARS'},
            {'name': 'N'*101, 'type': 'cash', 'currency': 'ARS'},
            {'name': 'N\u0000ulo', 'type': 'cash', 'currency': 'ARS'},
            {'name': 'Banco', 'type': 'credit', 'currency': 'ARS'},
            {'name': 'Banco', 'type': 'bank', 'currency': 'EUR'},
            {'name': 'Banco', 'type': 'bank', 'currency': 'ARS', 'balance': '10.00'},
            {'name': 'Banco', 'type': 'bank', 'currency': 'ARS', 'user_id': sessions[1]['user']['id']},
        ]
        for payload in invalid_accounts:
            check(post(base, '/accounts', payload, token=token)[0] == 422, 'Cuenta inválida aceptada.')
        status, headers, data = post(base, '/accounts', {'name': '  Banco  ', 'type': 'bank', 'currency': 'ARS'}, token=token)
        check(status == 201 and data['data']['name'] == 'Banco' and data['data']['balance'] == '0.00', 'Cuenta inicial incorrecta.')
        account = data['data']; account_path = '/accounts/' + account['id']
        check(headers['Location'] == '/api/v1'+account_path and headers['X-Resource-Version'] == '1', 'Cabeceras de creación incorrectas.')
        check('user_id' not in account and account['archived'] is False, 'Exposición de campos internos.')
        # El nombre de cuenta no es único; el tipo y moneda quedan fijos.
        second_account = post(base, '/accounts', {'name': 'Banco', 'type': 'cash', 'currency': 'USD'}, token=token)[2]['data']
        foreign_account = post(base, '/accounts', {'name': 'Ajena', 'type': 'wallet', 'currency': 'ARS'}, token=other)[2]['data']
        for route, owner_token in [(account_path, other), ('/accounts/'+foreign_account['id'], token)]:
            check(send(base, '/api/v1'+route, token=owner_token)[0] == 404, 'Lectura de cuenta ajena.')
            check(mutation(base, route, 'PATCH', owner_token, '1', {'name': 'Intrusión'})[0] == 404, 'Modificó cuenta ajena.')
            check(mutation(base, route, 'DELETE', owner_token, '1')[0] == 404, 'Archivó cuenta ajena.')
        first_page = send(base, '/api/v1/accounts?page=1&per_page=1', token=token)[2]
        second_page = send(base, '/api/v1/accounts?page=2&per_page=1', token=token)[2]
        check(first_page['meta']['total'] == 2 and first_page['data'][0]['id'] == account['id'], 'Paginación/total de cuentas incorrectos.')
        check(second_page['data'][0]['id'] == second_account['id'], 'Orden de cuentas no estable.')
        check(send(base, '/api/v1/accounts?page=2147483647', token=token)[2]['data'] == [], 'Página fuera de rango no vacía.')
        for query in ['page=0', 'page=01', 'page=1.0', 'page=2147483648', 'per_page=101', 'per_page=0',
                      'page=1&page=2', '%70age=1&page=2', 'page[]=1', 'archived=0', 'archived=',
                      'user_id=1', 'kind=expense', 'currency=ARS', 'page=%GG', 'page=%00', 'page=%FF']:
            check(send(base, '/api/v1/accounts?'+query, token=token)[0] == 422, 'Filtro de cuenta inválido aceptado.')
        for invalid_id in ['0', '01', '-1', '1e1', '9223372036854775808', 'abc', '1%2F2']:
            check(send(base, '/api/v1/accounts/'+invalid_id, token=token)[0] == 422, 'ID inválido aceptado.')
        check(send(base, '/api/v1/accounts/9223372036854775807', token=token)[0] == 404, 'ID inexistente no retorna 404.')
        check(mutation(base, account_path, 'PATCH', token, payload={'name': 'Cambio'})[0] == 428, 'PATCH sin versión aceptado.')
        check(mutation(base, account_path, 'DELETE', token)[0] == 428, 'DELETE sin versión aceptado.')
        for version in ['0', '01', '"1"', '*', '1,2', '9223372036854775808']:
            check(mutation(base, account_path, 'PATCH', token, version, {'name': 'Cambio'})[0] == 422, 'Versión inválida aceptada.')
        for patch in [{}, {'name': None}, {'archived': 'false'}, {'archived': 0}, {'type': 'cash'}, {'currency': 'USD'}, {'balance': '1.00'}]:
            check(mutation(base, account_path, 'PATCH', token, '1', patch)[0] == 422, 'PATCH inválido aceptado.')
        renamed = mutation(base, account_path, 'PATCH', token, '1', {'name': 'Banco actualizado'})
        check(renamed[0] == 200 and renamed[2]['data']['version'] == renamed[1]['X-Resource-Version'] == '2', 'PATCH no incrementa versión.')
        stale = mutation(base, account_path, 'PATCH', token, '1', {'name': 'Obsoleto'})
        check(stale[0] == 409 and stale[2]['error']['code'] == 'VERSION_CONFLICT', 'Versión obsoleta sobrescribió cambio.')

        expense = post(base, '/categories', {'name': '  Comida  ', 'kind': 'expense'}, token=token)[2]['data']
        cat_path = '/categories/'+expense['id']
        check(post(base, '/categories', {'name': 'comida', 'kind': 'expense'}, token=token)[0] == 409, 'Categoría duplicada por case/trim.')
        income = post(base, '/categories', {'name': 'Comida', 'kind': 'income'}, token=token)[2]['data']
        foreign_cat = post(base, '/categories', {'name': 'Comida', 'kind': 'expense'}, token=other)[2]['data']
        check(foreign_cat['id'] != expense['id'], 'Categoría compartida entre usuarios.')
        for payload in [{'name': 'X', 'kind': 'transfer'}, {'name': 'X'}, {'name': 'X', 'kind': 'expense', 'user_id': '1'}]:
            check(post(base, '/categories', payload, token=token)[0] == 422, 'Categoría inválida aceptada.')
        check(mutation(base, cat_path, 'PATCH', token, '1', {'kind': 'income'})[0] == 422, 'Tipo de categoría mutable.')
        for method in ['GET', 'PATCH', 'DELETE']:
            if method == 'GET':
                result = send(base, '/api/v1'+cat_path, token=other)
            else:
                result = mutation(base, cat_path, method, other, '1', {'name': 'Ajena'} if method == 'PATCH' else None)
            check(result[0] == 404, 'Acceso a categoría ajena.')
        categories = send(base, '/api/v1/categories?kind=expense', token=token)[2]
        check(categories['meta']['total'] == 1 and categories['data'][0]['id'] == expense['id'], 'Filtro kind o aislamiento incorrecto.')
        check(send(base, '/api/v1/categories?kind=transfer', token=token)[0] == 422, 'Filtro kind inválido aceptado.')
        check(mutation(base, cat_path, 'DELETE', token, '1')[0] == 200, 'No archiva categoría.')
        check(send(base, '/api/v1/categories?kind=expense', token=token)[2]['data'] == [], 'Categoría archivada visible por defecto.')
        archived_cat = send(base, '/api/v1'+cat_path, token=token)[2]['data']
        check(archived_cat['archived'] is True and archived_cat['version'] == '2', 'GET de categoría archivada incorrecto.')
        replacement = post(base, '/categories', {'name': 'Comida', 'kind': 'expense'}, token=token)[2]['data']
        failed_restore = mutation(base, cat_path, 'PATCH', token, '2', {'archived': False})
        check(failed_restore[0] == 409 and failed_restore[2]['error']['code'] == 'CONFLICT', 'Restauró categoría duplicada.')
        check(send(base, '/api/v1'+cat_path, token=token)[2]['data']['version'] == '2', 'Restauración fallida alteró versión.')
        check(mutation(base, '/categories/'+replacement['id'], 'DELETE', token, '1')[0] == 200, 'No archivó reemplazo.')
        restored = mutation(base, cat_path, 'PATCH', token, '2', {'archived': False})[2]['data']
        check(restored['archived'] is False and restored['version'] == '3', 'Restauración válida falló.')

        # Saldo derivado de fixture SQL, no un endpoint de movimientos prematuro.
        db_action('seed_balance', email=prefix+'owner@example.invalid', account_id=account['id'],
                  category_id=income['id'], currency='ARS', amount='9007199254740993.01')
        funded = send(base, '/api/v1'+account_path, token=token)[2]['data']
        check(funded['balance'] == '9007199254740993.01' and funded['version'] == '2', 'Saldo inexacto o cambió versión de metadatos.')
        check(mutation(base, account_path, 'DELETE', token, '2')[0] == 200, 'Archivo de cuenta falló.')
        archived = send(base, '/api/v1'+account_path, token=token)[2]['data']
        check(archived['archived'] is True and archived['balance'] == funded['balance'], 'Archivo perdió saldo/historia.')
        check(send(base, '/api/v1/accounts', token=token)[2]['meta']['total'] == 1, 'Archivo no filtra cuentas.')
        check(send(base, '/api/v1/accounts?archived=true', token=token)[2]['data'][0]['id'] == account['id'], 'Filtro archived=true incorrecto.')
        check(send(base, '/api/v1/accounts?archived=all', token=token)[2]['meta']['total'] == 2, 'Filtro archived=all incorrecto.')
        restored_account = mutation(base, account_path, 'PATCH', token, '3', {'archived': False})[2]['data']
        check(restored_account['version'] == '4' and restored_account['balance'] == funded['balance'], 'Restaurar cuenta alteró saldo.')

        barrier = threading.Barrier(2)
        def concurrent_patch(index):
            barrier.wait()
            return mutation(base, account_path, 'PATCH', token, '4', {'name': 'Edición '+str(index)})[0]
        with ThreadPoolExecutor(max_workers=2) as pool:
            check(sorted(pool.map(concurrent_patch, range(2))) == [200, 409], 'Dos escrituras con misma versión tuvieron éxito.')
        check(send(base, '/api/v1'+account_path, token=token)[2]['data']['version'] == '5', 'Carrera incrementó versión más de una vez.')
        barrier = threading.Barrier(2)
        def concurrent_category(_):
            barrier.wait()
            return post(base, '/categories', {'name': 'Concurrente', 'kind': 'expense'}, token=token)[0]
        with ThreadPoolExecutor(max_workers=2) as pool:
            check(sorted(pool.map(concurrent_category, range(2))) == [201, 409], 'Creación concurrente duplicó categoría.')
        # DELETE repetido requiere versión vigente; nunca borra físicamente.
        check(mutation(base, account_path, 'DELETE', token, '5')[0] == 200, 'DELETE inicial falló.')
        check(mutation(base, account_path, 'DELETE', token, '5')[0] == 409, 'DELETE obsoleto aceptado.')
        check(mutation(base, account_path, 'DELETE', token, '6')[0] == 200, 'DELETE repetido vigente no permitido.')
        check(send(base, '/api/v1'+account_path, method='HEAD', token=token)[0] == 200, 'HEAD detalle falló.')
        check(send(base, '/api/v1'+account_path, method='PUT', token=token)[0] == 405, 'PUT no permitido aceptado.')
finally:
    db_action('cleanup', prefix=prefix)

print(f'OK HTTP catálogo: {support.checks} aserciones; respuestas contrastadas contra OpenAPI.')
