"""Presupuestos mensuales: gasto real, aislamiento, versiones y concurrencia."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
import json
import threading
import uuid

import http_support as support
from http_support import check, db_action, post, send, server

prefix = 'auth_' + uuid.uuid4().hex + '_'
password = 'contraseña-presupuestos-123'

def mutation(base, token, budget_id, method, version=None, payload=None):
    return send(base, '/api/v1/budgets/'+budget_id, method=method, token=token,
                extra_headers={} if version is None else {'X-Expected-Version': str(version)},
                body=None if payload is None else json.dumps(payload).encode(),
                content_type=None if payload is None else 'application/json')

def get(base, token, row):
    result = send(base, '/api/v1/budgets/'+row['id'], token=token)
    check(result[0] == 200, 'Presupuesto existente no devuelve 200.')
    return result[2]['data']

def expense(base, token, account, category, amount, date):
    payload = {'kind': 'expense', 'account_id': account['id'], 'category_id': category['id'],
               'currency': account['currency'], 'amount': amount, 'occurred_on': date}
    result = post(base, '/transactions', payload, token=token, extra_headers={'Idempotency-Key': str(uuid.uuid4())})
    check(result[0] == 201, 'No creó gasto de referencia.')
    return result[2]['data']

def remove_expense(base, token, row):
    result = send(base, '/api/v1/transactions/'+row['id'], method='DELETE', token=token,
                  extra_headers={'X-Expected-Version': row['version']})
    check(result[0] == 200, 'No borró gasto de referencia.')

try:
    db_action('reset_limits')
    with server(workers=2) as base:
        sessions = []
        for suffix in ['owner', 'other']:
            email = prefix+suffix+'@example.invalid'
            check(post(base, '/auth/register', {'name': suffix, 'email': email, 'password': password})[0] == 201, 'No creó usuario.')
            sessions.append(post(base, '/auth/login', {'email': email, 'password': password})[2]['data']['token'])
        token, other = sessions
        a,b,usd = [post(base, '/accounts', {'name': name, 'type': 'bank', 'currency': currency}, token=token)[2]['data']
                   for name,currency in [('A','ARS'),('B','ARS'),('USD','USD')]]
        food = post(base, '/categories', {'name': 'Comida', 'kind': 'expense'}, token=token)[2]['data']
        inc = post(base, '/categories', {'name': 'Ingresos', 'kind': 'income'}, token=token)[2]['data']
        foreign = post(base, '/categories', {'name': 'Ajena', 'kind': 'expense'}, token=other)[2]['data']
        payload = {'category_id': food['id'], 'currency': 'ARS', 'month': '2026-11', 'amount': '100.00'}
        check(send(base, '/api/v1/budgets')[0] == 401 and post(base, '/budgets', payload)[0] == 401, 'Presupuestos sin token accesibles.')
        check(send(base, '/api/v1/budgets', token=token)[2]['data'] == [], 'Lista inicial no vacía.')
        invalid = [{**payload, 'amount': value} for value in ['0.00','-1.00','1','1.001','01.00','1.00\n',1,1.5,'100000000000000000.00']]
        invalid += [{**payload, 'month': value} for value in ['1899-12','2026-00','2026-13','2026-1','2026-11-01','2026-11\n',None]]
        invalid += [{**payload, 'category_id': int(food['id'])}, {**payload, 'currency':'EUR'},
                    {**payload, 'user_id':'1'}, {**payload, 'spent':'0.00'}, {**payload, 'remaining':'100.00'}, {}]
        for candidate in invalid:
            check(post(base, '/budgets', candidate, token=token)[0] == 422, 'Presupuesto inválido aceptado.')
        check(post(base, '/budgets', {**payload, 'category_id':inc['id']}, token=token)[0] == 422, 'Categoría de ingreso aceptada.')
        check(post(base, '/budgets', {**payload, 'category_id':foreign['id']}, token=token)[0] == 404, 'Categoría ajena aceptada.')
        check(post(base, '/budgets', {**payload, 'category_id':'9223372036854775807'}, token=token)[0] == 404, 'Categoría inexistente no responde 404.')
        status, headers, body = post(base, '/budgets', payload, token=token)
        budget = body['data']
        check(status == 201 and headers['Location'] == '/api/v1/budgets/'+budget['id'] and headers['X-Resource-Version'] == '1', 'Creación/cabeceras incorrectas.')
        check(budget['spent'] == '0.00' and budget['remaining'] == '100.00' and budget['month'] == '2026-11', 'Presupuesto vacío incorrecto.')
        check(post(base, '/budgets', {**payload, 'amount':'200.00'}, token=token)[0] == 409, 'Duplicado con otro importe aceptado.')
        dollar = post(base, '/budgets', {**payload, 'currency':'USD'}, token=token)[2]['data']
        december = post(base, '/budgets', {**payload, 'month':'2026-12'}, token=token)[2]['data']
        other_plan = post(base, '/budgets', {**payload, 'category_id':foreign['id']}, token=other)[2]['data']
        for method in ['GET','PATCH','DELETE']:
            result = send(base, '/api/v1/budgets/'+budget['id'], token=other) if method=='GET' else mutation(base, other, budget['id'], method, '1', {'amount':'1.00'} if method=='PATCH' else None)
            check(result[0] == 404, 'Recurso ajeno accesible.')
        listing = send(base, '/api/v1/budgets?page=1&per_page=1', token=token)[2]
        check(listing['meta']['total'] == 3 and listing['data'][0]['id'] == budget['id'], 'Orden/paginación/aislamiento incorrectos.')
        check(send(base, '/api/v1/budgets?month=2026-11&currency=USD&category_id='+food['id'], token=token)[2]['data'][0]['id'] == dollar['id'], 'Filtros combinados incorrectos.')
        check(send(base, '/api/v1/budgets?category_id='+foreign['id'], token=token)[0] == 404, 'Filtro ajeno no responde 404.')
        check(send(base, '/api/v1/budgets?category_id='+inc['id'], token=token)[2]['data'] == [], 'Filtro propio de ingreso no debería devolver presupuestos.')
        for query in ['page=0','page=01','per_page=101','month=2026-13','currency=usd','category_id=01','user_id=1','month=2026-11&month=2026-12','month[]=2026-11','archived=true']:
            check(send(base, '/api/v1/budgets?'+query, token=token)[0] == 422, 'Filtro inválido aceptado.')

        spent_a = expense(base, token, a, food, '60.05', '2026-11-01')
        spent_b = expense(base, token, b, food, '50.00', '2026-11-30')
        expense(base, token, a, food, '9.99', '2026-10-31')
        expense(base, token, a, food, '7.00', '2026-12-01')
        expense(base, token, usd, food, '3.25', '2026-11-01')
        transfer = {'kind':'transfer','account_id':a['id'],'destination_account_id':b['id'],'category_id':None,'currency':'ARS','amount':'5.00','occurred_on':'2026-11-15'}
        check(post(base, '/transactions', transfer, token=token, extra_headers={'Idempotency-Key':str(uuid.uuid4())})[0] == 201, 'No creó transferencia.')
        current = get(base, token, budget)
        check(current['spent'] == '110.05' and current['remaining'] == '-10.05' and current['version'] == '1', 'Consumo mensual/cuentas/exceso o versión incorrectos.')
        check(get(base, token, dollar)['spent'] == '3.25' and get(base, token, december)['spent'] == '7.00', 'Se mezclaron monedas o meses.')
        changed = send(base, '/api/v1/transactions/'+spent_a['id'], method='PATCH', token=token,
                       extra_headers={'X-Expected-Version':'1'}, content_type='application/json', body=b'{"amount":"65.05"}')[2]['data']
        check(get(base, token, budget)['spent'] == '115.05', 'Edición de gasto no se refleja.')
        remove_expense(base, token, spent_b)
        check(get(base, token, budget)['spent'] == '65.05', 'Baja de gasto no libera presupuesto.')
        check(mutation(base, token, budget['id'], 'PATCH', payload={'amount':'150.00'})[0] == 428, 'PATCH sin versión aceptado.')
        check(mutation(base, token, budget['id'], 'DELETE')[0] == 428, 'DELETE sin versión aceptado.')
        for patch in [{},{'amount':None},{'amount':'0.00'},{'month':'2026-12'},{'category_id':foreign['id']},{'spent':'0.00'},{'currency':'USD'}]:
            check(mutation(base, token, budget['id'], 'PATCH', '1', patch)[0] == 422, 'PATCH inválido aceptado.')
        updated = mutation(base, token, budget['id'], 'PATCH', '1', {'amount':'150.00'})[2]['data']
        check(updated['version']=='2' and updated['remaining']=='84.95', 'Edición de importe/versión incorrecta.')
        check(mutation(base, token, budget['id'], 'PATCH', '1', {'amount':'1.00'})[2]['error']['code']=='VERSION_CONFLICT', 'Versión obsoleta no rechazada.')
        check(send(base, '/api/v1/budgets/'+budget['id'], method='HEAD', token=token)[0] == 200, 'HEAD no funciona.')

        # Fechas extremas y cantidades mayores al máximo de una entrada.
        for month in ['1900-01','2024-02','9999-12']:
            row = post(base, '/budgets', {**payload,'month':month}, token=token)[2]['data']
            check(row['month']==month and row['spent']=='0.00', 'Mes extremo/bisiesto falló.')
        big_cat = post(base, '/categories', {'name':'Importes grandes','kind':'expense'}, token=token)[2]['data']
        big = post(base, '/budgets', {**payload,'category_id':big_cat['id'],'amount':'1.00'}, token=token)[2]['data']
        for _ in range(2):
            expense(base, token, usd, big_cat, '99999999999999999.99', '2026-11-15')
        big_usd = post(base, '/budgets', {**payload,'category_id':big_cat['id'],'currency':'USD','amount':'1.00'}, token=token)[2]['data']
        check(big_usd['spent']=='199999999999999999.98' and big_usd['remaining']=='-199999999999999998.98', 'Se perdió precisión en agregado o disponible negativo.')

        # Archivo de cuenta conserva consumo; archivo de categoría conserva lectura.
        check(send(base, '/api/v1/accounts/'+a['id'], method='DELETE', token=token, extra_headers={'X-Expected-Version':'1'})[0] == 200, 'No archivó cuenta.')
        check(get(base, token, budget)['spent']=='65.05', 'Cuenta archivada dejó de consumir presupuesto.')
        check(send(base, '/api/v1/categories/'+food['id'], method='DELETE', token=token, extra_headers={'X-Expected-Version':'1'})[0] == 200, 'No archivó categoría.')
        check(get(base, token, budget)['remaining']=='84.95', 'Archivo de categoría alteró lectura.')
        check(mutation(base, token, budget['id'], 'PATCH', '2', {'amount':'200.00'})[0] == 409, 'Editó plan con categoría archivada.')
        check(post(base, '/budgets', {**payload,'month':'2026-09'}, token=token)[0] == 409, 'Creó plan de categoría archivada.')
        balances_before = send(base, '/api/v1/accounts?archived=all', token=token)[2]['data']
        check(mutation(base, token, budget['id'], 'DELETE', '2')[0] == 200, 'No borra plan de categoría archivada.')
        check(send(base, '/api/v1/budgets/'+budget['id'], token=token)[0] == 404 and mutation(base, token, budget['id'], 'DELETE', '2')[0] == 404, 'Baja física no se refleja.')
        check(send(base, '/api/v1/accounts?archived=all', token=token)[2]['data']==balances_before, 'Borrar presupuesto alteró cuentas o saldos.')

        race_cat = post(base, '/categories', {'name':'Concurrente','kind':'expense'}, token=token)[2]['data']
        race_payload = {**payload,'category_id':race_cat['id']}
        barrier = threading.Barrier(2)
        def concurrent_create(_):
            barrier.wait()
            return post(base, '/budgets', race_payload, token=token)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(concurrent_create, range(2)))
        check(sorted(x[0] for x in results)==[201,409], 'Creación simultánea duplicó presupuesto.')
        race = next(x[2]['data'] for x in results if x[0]==201)
        barrier = threading.Barrier(2)
        def concurrent_patch(index):
            barrier.wait()
            return mutation(base, token, race['id'], 'PATCH', '1', {'amount':'110.00' if index==0 else '120.00'})[0]
        with ThreadPoolExecutor(max_workers=2) as pool:
            check(sorted(pool.map(concurrent_patch, range(2)))==[200,409], 'Dos ediciones con misma versión aceptadas.')

        # Cada detalle conserva remaining=amount-spent durante escrituras.
        snap_cat = post(base, '/categories', {'name':'Snapshot','kind':'expense'}, token=token)[2]['data']
        snap = post(base, '/budgets', {**payload,'category_id':snap_cat['id']}, token=token)[2]['data']
        income_payload = {'kind':'income','account_id':b['id'],'category_id':inc['id'],'currency':'ARS','amount':'100.10','occurred_on':'2026-11-01'}
        income_row = post(base, '/transactions', income_payload, token=token, extra_headers={'Idempotency-Key':str(uuid.uuid4())})[2]['data']
        expense_row = expense(base, token, b, snap_cat, '40.05', '2026-11-01')
        barrier = threading.Barrier(2)
        def writer():
            barrier.wait()
            return db_action('summary_toggle', email=prefix+'owner@example.invalid', income_id=income_row['id'], expense_id=expense_row['id'])
        with ThreadPoolExecutor(max_workers=1) as pool:
            writing=pool.submit(writer)
            barrier.wait()
            for _ in range(20):
                row=get(base, token, snap)
                check(row['spent'] in ['40.05','80.10'] and Decimal(row['remaining'])==Decimal(row['amount'])-Decimal(row['spent']) and row['version']=='1', 'Detalle mezcló consumo/disponible o versión.')
            check(writing.result()['commits']==100, 'No ejercitó cambios concurrentes.')
finally:
    db_action('cleanup', prefix=prefix)

print(f'OK HTTP presupuestos: {support.checks} aserciones; consumo, propiedad, períodos y versiones verificados.')
