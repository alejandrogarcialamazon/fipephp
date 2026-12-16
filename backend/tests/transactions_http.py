"""Etapa 2.4: movimientos y recibos atómicos en la base desechable del runner."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from decimal import Decimal
import json
import threading
import uuid
from zoneinfo import ZoneInfo

import http_support as support
from http_support import check, db_action, post, send, server

prefix = 'auth_' + uuid.uuid4().hex + '_'
email = prefix + 'owner@example.invalid'
today = datetime.now(ZoneInfo('America/Argentina/Buenos_Aires')).date()
date = today.isoformat()

def create(base, token, payload, key=None):
    return post(base, '/transactions', payload, token=token,
                extra_headers={'Idempotency-Key': key or str(uuid.uuid4())})

def mutate(base, token, tx_id, method, version=None, payload=None):
    return send(base, '/api/v1/transactions/'+tx_id, method=method, token=token,
                extra_headers={} if version is None else {'X-Expected-Version': str(version)},
                body=None if payload is None else json.dumps(payload).encode(),
                content_type=None if payload is None else 'application/json')

def catalog_patch(base, token, kind, row, archived):
    return send(base, '/api/v1/'+kind+'/'+row['id'], method='PATCH', token=token,
                extra_headers={'X-Expected-Version': row['version']}, content_type='application/json',
                body=json.dumps({'archived': archived}).encode())[2]['data']

def balance(base, token, account):
    return send(base, '/api/v1/accounts/'+account['id'], token=token)[2]['data']['balance']

try:
    db_action('reset_limits')
    with server(workers=2) as base:
        tokens = []
        for suffix in ['owner', 'other']:
            registration = {'name': suffix, 'email': prefix+suffix+'@example.invalid', 'password': 'contraseña-movimientos-123'}
            check(post(base, '/auth/register', registration)[0] == 201, 'No creó usuario de prueba.')
            tokens.append(post(base, '/auth/login', {k: registration[k] for k in ['email', 'password']})[2]['data']['token'])
        token, other = tokens
        accounts = [post(base, '/accounts', {'name': name, 'type': 'bank', 'currency': currency}, token=owner)[2]['data']
                    for name, currency, owner in [('A', 'ARS', token), ('B', 'ARS', token), ('C', 'ARS', token),
                                                 ('USD', 'USD', token), ('Ajena', 'ARS', other)]]
        a,b,c,usd,foreign = accounts
        income_cat = post(base, '/categories', {'name': 'Ingresos', 'kind': 'income'}, token=token)[2]['data']
        expense_cat = post(base, '/categories', {'name': 'Gastos', 'kind': 'expense'}, token=token)[2]['data']
        foreign_cat = post(base, '/categories', {'name': 'Ajena', 'kind': 'income'}, token=other)[2]['data']
        income = {'kind': 'income', 'account_id': a['id'], 'category_id': income_cat['id'],
                  'currency': 'ARS', 'amount': '1000.10', 'occurred_on': date}
        expense = {**income, 'kind': 'expense', 'category_id': expense_cat['id'], 'amount': '100.05'}
        transfer = {**income, 'kind': 'transfer', 'category_id': None, 'destination_account_id': b['id'], 'amount': '200.02'}
        check(send(base, '/api/v1/transactions')[0] == 401, 'Lista sin sesión accesible.')
        check(post(base, '/transactions', income)[0] == 401, 'Creación sin sesión accesible.')
        check(post(base, '/transactions', income, token=token)[0] == 422, 'Creación sin clave aceptada.')
        for invalid_key in ['bad', str(uuid.uuid1()), '00000000-0000-0000-0000-000000000000']:
            check(create(base, token, income, invalid_key)[0] == 422, 'UUID distinto de v4 aceptado.')
        invalid = [
            {**income, 'amount': value} for value in ['0.00', '-1.00', '1', '01.00', '1.001', '1e2', 'NaN', '1.00\n', '100000000000000000.00', 1, 1.5]
        ] + [
            {**income, 'occurred_on': value} for value in ['2026-02-30', '2025-02-29', '1899-12-31', '2026-1-01', '2026-12-01\n']
        ] + [{**income, 'account_id': int(a['id'])}, {**income, 'category_id': None},
             {**income, 'category_id': '9223372036854775808'}, {**income, 'description': None},
             {**income, 'description': 'x'*501}, {**income, 'description': '\u0000'},
             {**income, 'destination_account_id': b['id']}, {**income, 'user_id': '1'},
             {**transfer, 'destination_account_id': a['id']}, {**transfer, 'category_id': income_cat['id']},
             {**transfer, 'destination_account_id': None}, {**income, 'kind': 'adjustment'}]
        for payload in invalid:
            check(create(base, token, payload)[0] == 422, 'Movimiento inválido aceptado.')
        for payload in [{**income, 'account_id': foreign['id']}, {**income, 'category_id': foreign_cat['id']},
                        {**income, 'account_id': '9223372036854775807'}, {**transfer, 'destination_account_id': foreign['id']}]:
            check(create(base, token, payload)[0] == 404, 'Referencia ajena/inexistente no devuelve 404.')
        check(create(base, token, {**income, 'category_id': expense_cat['id']})[0] == 422, 'Categoría incompatible aceptada.')
        check(create(base, token, {**transfer, 'destination_account_id': usd['id']})[0] == 422, 'Transferencia entre monedas aceptada.')

        key = str(uuid.uuid4())
        status, headers, body = create(base, token, income, key)
        check(status == 201, 'Creación válida falló.')
        original = body['data']; tx_id = original['id']
        check(headers['Location'] == '/api/v1/transactions/'+tx_id and headers['X-Resource-Version'] == '1', 'Cabeceras de creación incorrectas.')
        normalized = {**dict(reversed(list(income.items()))), 'description': '', 'destination_account_id': None}
        replay = create(base, token, normalized, key.upper())
        check(replay[0] == 201 and replay[2]['data'] == original and replay[1]['Idempotency-Replayed'] == 'true', 'Reintento canónico duplicó/cambió resultado.')
        check(replay[2]['meta']['request_id'] != body['meta']['request_id'], 'Reintento reutilizó request_id original.')
        check(create(base, token, {**income, 'amount': '1000.11'}, key)[0] == 409, 'Clave reutilizada con cuerpo distinto aceptada.')
        expense_row = create(base, token, expense)[2]['data']
        transfer_row = create(base, token, transfer)[2]['data']
        check(balance(base, token, a) == '700.03' and balance(base, token, b) == '200.02', 'Saldo de ingreso/gasto/transferencia incorrecto.')
        for method in ['GET', 'PATCH', 'DELETE']:
            result = send(base, '/api/v1/transactions/'+tx_id, token=other) if method == 'GET' else mutate(base, other, tx_id, method, '1', {'amount': '1.00'} if method == 'PATCH' else None)
            check(result[0] == 404, 'Acceso a movimiento de otro usuario.')
        foreign_income = {**income, 'account_id': foreign['id'], 'category_id': foreign_cat['id'], 'amount': '2.00'}
        check(create(base, other, foreign_income, key)[0] == 201, 'Idempotency-Key no está aislada por usuario.')
        listing = send(base, '/api/v1/transactions', token=token)[2]
        check(listing['meta']['total'] == 3 and [x['id'] for x in listing['data']] == [transfer_row['id'], expense_row['id'], tx_id], 'Orden/listado cruza usuarios o duplica reintento.')
        check(send(base, '/api/v1/transactions?account_id='+b['id'], token=token)[2]['data'][0]['id'] == transfer_row['id'], 'Filtro de cuenta no incluye destino.')
        check(send(base, '/api/v1/transactions?category_id='+expense_cat['id'], token=token)[2]['meta']['total'] == 1, 'Filtro categoría incorrecto.')
        check(send(base, '/api/v1/transactions?from='+date+'&to='+date+'&kind=income&currency=ARS', token=token)[2]['meta']['total'] == 1, 'Fechas inclusivas/filtros incorrectos.')
        check(len(send(base, '/api/v1/transactions?page=2&per_page=1', token=token)[2]['data']) == 1, 'Paginación incorrecta.')
        for query in ['from=2026-02-30', 'from=2026-12-02&to=2026-12-01', 'kind=bad', 'currency=EUR',
                      'page=0', 'per_page=101', 'account_id=01', 'page=1&page=2', 'user_id=1', 'deleted=true']:
            check(send(base, '/api/v1/transactions?'+query, token=token)[0] == 422, 'Filtro inválido aceptado.')
        check(send(base, '/api/v1/transactions?account_id='+foreign['id'], token=token)[0] == 404, 'Filtro de cuenta ajena permitido.')
        check(send(base, '/api/v1/transactions?category_id='+foreign_cat['id'], token=token)[0] == 404, 'Filtro de categoría ajena permitido.')

        check(mutate(base, token, tx_id, 'PATCH', payload={'description': 'x'})[0] == 428, 'PATCH sin versión aceptado.')
        check(mutate(base, token, tx_id, 'DELETE')[0] == 428, 'DELETE sin versión aceptado.')
        for patch in [{'kind': 'expense'}, {'currency': 'USD'}, {'category_id': None}, {'amount': 1}, {'occurred_on': '2026-02-30'}]:
            check(mutate(base, token, tx_id, 'PATCH', '1', patch)[0] == 422, 'PATCH inválido aceptado.')
        changed = mutate(base, token, tx_id, 'PATCH', '1', {'description': "Nota '; DROP TABLE transactions; --"})[2]['data']
        check(changed['version'] == '2', 'Edición no incrementa versión.')
        check(mutate(base, token, tx_id, 'PATCH', '1', {'amount': '1.00'})[0] == 409, 'Versión obsoleta sobrescribió movimiento.')
        check(create(base, token, income, key)[2]['data'] == original, 'Recibo dejó de reproducir resultado original tras editar.')
        changed_transfer = mutate(base, token, transfer_row['id'], 'PATCH', '1', {'amount': '300.02', 'destination_account_id': c['id']})[2]['data']
        check(changed_transfer['version'] == '2' and balance(base, token, a) == '600.03' and balance(base, token, b) == '0.00' and balance(base, token, c) == '300.02', 'Cambiar transferencia dejó efectos viejos.')
        check(mutate(base, token, transfer_row['id'], 'DELETE', '2')[0] == 200, 'Baja de transferencia falló.')
        check(balance(base, token, a) == '900.05' and balance(base, token, c) == '0.00', 'Baja de transferencia no revirtió ambas patas.')
        expense_cat = catalog_patch(base, token, 'categories', expense_cat, True)
        check(mutate(base, token, expense_row['id'], 'PATCH', '1', {'description': 'x'})[0] == 409, 'Editó referencia archivada.')
        check(mutate(base, token, expense_row['id'], 'DELETE', '1')[0] == 200, 'No permite borrar con referencia archivada.')
        check(balance(base, token, a) == '1000.10', 'Baja de gasto no restauró saldo.')
        income_cat = catalog_patch(base, token, 'categories', income_cat, True)
        check(create(base, token, income, key)[0] == 201, 'Replay depende de estado mutable de referencias.')
        check(create(base, token, income)[0] == 409, 'Creó movimiento en categoría archivada.')
        income_cat = catalog_patch(base, token, 'categories', income_cat, False)
        check(mutate(base, token, tx_id, 'DELETE', '2')[0] == 200, 'Baja de ingreso falló.')
        check(send(base, '/api/v1/transactions/'+tx_id, token=token)[0] == 404 and mutate(base, token, tx_id, 'DELETE', '2')[0] == 404, 'Movimiento borrado sigue accesible.')
        check(create(base, token, income, key)[2]['data'] == original, 'Reintento de borrado restauró o alteró el recibo.')
        check(balance(base, token, a) == '0.00', 'Reintento tras borrar volvió a sumar el ingreso.')

        future_key = str(uuid.uuid4())
        dollar_income = {**income, 'account_id': usd['id'], 'currency': 'USD', 'amount': '1.00'}
        future = {**dollar_income, 'occurred_on': (today+timedelta(days=1)).isoformat()}
        before = db_action('transaction_counts', email=email)
        check(create(base, token, future, future_key)[0] == 422, 'Fecha futura aceptada.')
        check(db_action('transaction_counts', email=email) == before, 'Fallo de creación dejó movimiento o recibo.')
        corrected = create(base, token, dollar_income, future_key)[2]['data']
        check(mutate(base, token, corrected['id'], 'DELETE', '1')[0] == 200, 'Clave de intento fallido no puede reutilizarse.')
        for occurred_on in ['1900-01-01', '2024-02-29']:
            row = create(base, token, {**dollar_income, 'occurred_on': occurred_on, 'description': '🔐'*500})[2]['data']
            check(row['occurred_on'] == occurred_on, 'Fecha mínima/bisiesta válida no funciona.')
            check(mutate(base, token, row['id'], 'DELETE', '1')[0] == 200, 'No borró fixture de fecha.')
        for _ in range(2):
            check(create(base, token, {**dollar_income, 'amount': '99999999999999999.99'})[0] == 201, 'Importe máximo exacto no admitido.')
        check(balance(base, token, usd) == '199999999999999999.98', 'Agregado grande se desbordó o convirtió a float.')

        # Un error DESPUÉS del INSERT de movimiento debe revertir ambas escrituras.
        failure_key = '00000000-0000-4000-8000-000000000001'
        db_action('install_receipt_failure')
        before = db_action('transaction_counts', email=email)
        failed = create(base, token, {**income, 'amount': '0.01'}, failure_key)
        check(failed[0] == 500 and failed[2]['error']['code'] == 'INTERNAL_ERROR', 'Fallo de recibo no normalizado.')
        check(db_action('transaction_counts', email=email) == before and balance(base, token, a) == '0.00', 'Fallo al guardar recibo dejó un ingreso confirmado.')
        db_action('remove_receipt_failure')
        succeeded = create(base, token, {**income, 'amount': '0.01'}, failure_key)[2]['data']
        check(mutate(base, token, succeeded['id'], 'DELETE', '1')[0] == 200, 'Clave fallida quedó reservada.')

        simultaneous_key = str(uuid.uuid4())
        simultaneous_payload = {**transfer, 'amount': '5.00'}
        barrier = threading.Barrier(2)
        def concurrent_create(_):
            barrier.wait()
            return create(base, token, simultaneous_payload, simultaneous_key)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(concurrent_create, range(2)))
        check(all(x[0] == 201 for x in results) and results[0][2]['data'] == results[1][2]['data'], 'Creación simultánea duplicó/alteró movimiento.')
        check(sorted(x[1].get('Idempotency-Replayed', 'false') for x in results) == ['false', 'true'], 'No se serializó la clave.')
        concurrent_row = results[0][2]['data']
        check(balance(base, token, a) == '-5.00' and balance(base, token, b) == '5.00', 'Reintento simultáneo contó dos veces.')
        barrier = threading.Barrier(2)
        def concurrent_update(index):
            barrier.wait()
            return mutate(base, token, concurrent_row['id'], 'PATCH', '1', {'amount': '6.00' if index == 0 else '7.00'})[0]
        with ThreadPoolExecutor(max_workers=2) as pool:
            check(sorted(pool.map(concurrent_update, range(2))) == [200, 409], 'Dos PATCH con misma versión fueron aceptados.')
        check(Decimal(balance(base, token, a))+Decimal(balance(base, token, b)) == Decimal('0.00'), 'Edición de transferencia alteró patrimonio.')
        check(mutate(base, token, concurrent_row['id'], 'DELETE', '2')[0] == 200, 'Baja tras carrera falló.')

        # Transferencias opuestas toman las cuentas en el mismo orden de bloqueo.
        barrier = threading.Barrier(2)
        def opposite(index):
            barrier.wait()
            payload = {**transfer, 'amount': '1.00', 'account_id': a['id'] if index == 0 else b['id'],
                       'destination_account_id': b['id'] if index == 0 else a['id']}
            return create(base, token, payload)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(opposite, range(2)))
        check(all(x[0] == 201 for x in results) and balance(base, token, a) == balance(base, token, b) == '0.00', 'Transferencias opuestas se bloquearon o alteraron saldos.')
        check(send(base, '/api/v1/transactions/'+results[0][2]['data']['id'], method='HEAD', token=token)[0] == 200, 'HEAD de movimiento falló.')

        # Archivo y creación compiten por el mismo bloqueo de cuenta.
        archive_key = str(uuid.uuid4())
        archive_payload = {**income, 'account_id': c['id'], 'amount': '0.01'}
        barrier = threading.Barrier(2)
        def against_archive(index):
            barrier.wait()
            if index == 0:
                return create(base, token, archive_payload, archive_key)
            return send(base, '/api/v1/accounts/'+c['id'], method='DELETE', token=token,
                        extra_headers={'X-Expected-Version': c['version']})
        with ThreadPoolExecutor(max_workers=2) as pool:
            created, archived = list(pool.map(against_archive, range(2)))
        check(archived[0] == 200 and created[0] in [201, 409], 'Archivo/creación no se serializó.')
        check(balance(base, token, c) == ('0.01' if created[0] == 201 else '0.00'), 'Carrera de archivo dejó un efecto inconsistente.')
        c = send(base, '/api/v1/accounts/'+c['id'], token=token)[2]['data']
        c = catalog_patch(base, token, 'accounts', c, False)
        retry = create(base, token, archive_payload, archive_key)
        check(retry[0] == 201 and balance(base, token, c) == '0.01', 'Reintento tras desarchivar duplica o pierde ingreso.')
finally:
    db_action('remove_receipt_failure')
    db_action('cleanup', prefix=prefix)

print(f'OK HTTP movimientos: {support.checks} aserciones; idempotencia, saldos y referencias verificadas.')
