"""Resumen por moneda/período, categorías y snapshots; solo base desechable."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
import json
import threading
from urllib.parse import urlencode
import uuid

import http_support as support
from http_support import check, db_action, post, send, server

prefix = 'auth_' + uuid.uuid4().hex + '_'
period_from, period_to = '2026-11-01', '2026-11-30'
password = 'contraseña-resumen-123'

def register(base, suffix):
    email = prefix+suffix+'@example.invalid'
    check(post(base, '/auth/register', {'name': suffix, 'email': email, 'password': password})[0] == 201, 'No creó usuario de resumen.')
    return email, post(base, '/auth/login', {'email': email, 'password': password})[2]['data']['token']

def account(base, token, name, currency='ARS'):
    return post(base, '/accounts', {'name': name, 'type': 'bank', 'currency': currency}, token=token)[2]['data']

def category(base, token, name, kind):
    return post(base, '/categories', {'name': name, 'kind': kind}, token=token)[2]['data']

def movement(base, token, acct, kind, amount, date, cat=None, destination=None):
    payload = {'kind': kind, 'account_id': acct['id'], 'currency': acct['currency'], 'amount': amount,
               'occurred_on': date, 'category_id': None if cat is None else cat['id'],
               'destination_account_id': None if destination is None else destination['id']}
    result = post(base, '/transactions', payload, token=token, extra_headers={'Idempotency-Key': str(uuid.uuid4())})
    check(result[0] == 201, 'No creó fixture financiera por API.')
    return result[2]['data']

def summary(base, token, start=period_from, end=period_to, currency=None):
    query = {'from': start, 'to': end}
    if currency is not None:
        query['currency'] = currency
    result = send(base, '/api/v1/summary?'+urlencode(query), token=token)
    check(result[0] == 200, 'Resumen válido no responde 200.')
    check(set(result[2]['meta']) == {'request_id'}, 'Resumen incluye metadatos ajenos al contrato.')
    return result[2]['data']

def money_row(data, code):
    return next(row for row in data['currencies'] if row['currency'] == code)

def expect_totals(row, opening, income, expense, closing):
    expected = {'opening_balance': opening, 'income': income, 'expense': expense, 'closing_balance': closing}
    for field, value in expected.items():
        check(row[field] == value, f'Total {field} de {row["currency"]}: {row[field]} != {value}')
    check(Decimal(row['net']) == Decimal(income)-Decimal(expense), 'Neto inconsistente.')
    check(Decimal(closing) == Decimal(opening)+Decimal(row['net']), 'Identidad de cierre incorrecta.')
    check(Decimal(income) == sum((Decimal(x['total']) for x in row['categories'] if x['kind'] == 'income'), Decimal('0.00')), 'Categorías de ingreso no coinciden con flujo.')
    check(Decimal(expense) == sum((Decimal(x['total']) for x in row['categories'] if x['kind'] == 'expense'), Decimal('0.00')), 'Categorías de gasto no coinciden con flujo.')

def delete(base, token, row):
    result = send(base, '/api/v1/transactions/'+row['id'], method='DELETE', token=token,
                  extra_headers={'X-Expected-Version': row['version']})
    check(result[0] == 200, 'No borró fixture.')

try:
    db_action('reset_limits')
    with server(workers=2) as base:
        email, token = register(base, 'owner')
        other_email, other = register(base, 'other')
        valid_path = '/api/v1/summary?from='+period_from+'&to='+period_to
        check(send(base, valid_path)[0] == 401, 'Resumen accesible sin token.')
        for query in ['', 'from=2026-11-01', 'to=2026-11-30', 'from=2026-02-30&to=2026-11-30',
                      'from=1899-01-01&to=2026-11-30', 'from=2026-11-30&to=2026-11-01',
                      'from=2026-11-01&to=2026-11-30&currency=EUR', 'from=2026-11-01&to=2026-11-30&currency=usd',
                      'from=2026-11-01&to=2026-11-30&page=1', 'from=2026-11-01&to=2026-11-30&user_id=1',
                      'from=2026-11-01&from=2026-11-02&to=2026-11-30', 'from[]=2026-11-01&to=2026-11-30',
                      'from=%FF&to=2026-11-30', 'from=%GG&to=2026-11-30']:
            check(send(base, '/api/v1/summary?'+query, token=token)[0] == 422, 'Filtro de resumen inválido aceptado.')
        empty = summary(base, token)
        check(empty == {'from': period_from, 'to': period_to, 'currencies': []}, 'Sin cuentas debe devolver array vacío.')
        a = account(base, token, 'A')
        b = account(base, token, 'B')
        check(summary(base, token, currency='USD')['currencies'] == [], 'Filtro de moneda incorpora cuentas ajenas/inexistentes.')
        zeros = money_row(summary(base, token), 'ARS')
        expect_totals(zeros, '0.00', '0.00', '0.00', '0.00')
        check(zeros['categories'] == [], 'Sin movimientos no debe inventar categorías.')
        usd = account(base, token, 'USD', 'USD')
        check([x['currency'] for x in summary(base, token)['currencies']] == ['ARS', 'USD'], 'Orden/alcance de monedas incorrecto.')
        inc = category(base, token, 'Ingresos', 'income')
        food = category(base, token, 'Comida', 'expense')
        services = category(base, token, 'Servicios', 'expense')
        movement(base, token, a, 'income', '5000.10', '2026-10-31', inc)
        prior_transfer = movement(base, token, a, 'transfer', '50.01', '2026-10-31', destination=b)
        movement(base, token, a, 'income', '1000.20', '2026-11-01', inc)
        expense_a = movement(base, token, a, 'expense', '100.05', '2026-11-30', food)
        expense_b = movement(base, token, b, 'expense', '20.00', '2026-11-15', food)
        movement(base, token, b, 'expense', '30.10', '2026-11-15', services)
        transfer = movement(base, token, a, 'transfer', '400.03', '2026-11-10', destination=b)
        movement(base, token, a, 'expense', '20.01', '2026-12-01', food)
        movement(base, token, a, 'transfer', '5.00', '2026-12-03', destination=b)
        movement(base, token, usd, 'income', '75.50', '2026-11-02', inc)
        movement(base, token, usd, 'expense', '5.25', '2026-11-03', food)
        foreign_acct = account(base, other, 'Otra')
        foreign_inc = category(base, other, 'Ingresos', 'income')
        foreign_exp = category(base, other, 'Gastos', 'expense')
        movement(base, other, foreign_acct, 'income', '9999999.99', '2026-11-01', foreign_inc)
        movement(base, other, foreign_acct, 'expense', '10000000.00', '2026-11-01', foreign_exp)
        baseline = summary(base, token)
        ars, dollars = money_row(baseline, 'ARS'), money_row(baseline, 'USD')
        expect_totals(ars, '5000.10', '1000.20', '150.15', '5850.15')
        expect_totals(dollars, '0.00', '75.50', '5.25', '70.25')
        check(ars['categories'] == [
            {'category_id': inc['id'], 'kind': 'income', 'total': '1000.20'},
            {'category_id': food['id'], 'kind': 'expense', 'total': '120.05'},
            {'category_id': services['id'], 'kind': 'expense', 'total': '30.10'}], 'Agrupación por categoría/cuentas o orden incorrectos.')
        check(summary(base, token, currency='ARS')['currencies'] == [ars], 'Filtro de moneda incorrecto.')
        foreign_summary = summary(base, other)
        expect_totals(money_row(foreign_summary, 'ARS'), '0.00', '9999999.99', '10000000.00', '-0.01')
        check(summary(base, other, currency='USD')['currencies'] == [], 'Resumen cruzó monedas de usuarios.')
        expect_totals(money_row(summary(base, token, '2026-11-01', '2026-11-01'), 'ARS'), '5000.10', '1000.20', '0.00', '6000.30')
        expect_totals(money_row(summary(base, token, '1900-01-01', period_to), 'ARS'), '0.00', '6000.30', '150.15', '5850.15')
        current = money_row(summary(base, token, period_from, '9999-12-31'), 'ARS')
        expect_totals(current, '5000.10', '1000.20', '170.16', '5830.14')
        active_balances = send(base, '/api/v1/accounts?archived=all', token=token)[2]['data']
        check(sum((Decimal(x['balance']) for x in active_balances if x['currency'] == 'ARS'), Decimal('0.00')) == Decimal(current['closing_balance']), 'Cierre completo difiere del patrimonio actual.')
        future = money_row(summary(base, token, '2099-01-01', '2099-12-31'), 'ARS')
        expect_totals(future, '5830.14', '0.00', '0.00', '5830.14')
        check(future['categories'] == [], 'Rango sin flujos incluye categorías.')
        expect_totals(money_row(summary(base, token, '1900-01-01', '1900-01-01'), 'ARS'), '0.00', '0.00', '0.00', '0.00')
        check(send(base, valid_path, method='HEAD', token=token)[0] == 200, 'HEAD válido no funciona.')
        status, headers, _ = send(base, valid_path, method='POST', token=token)
        check(status == 405 and headers['Allow'] == 'GET, HEAD', 'Método no permitido sin Allow.')

        delete(base, token, transfer)
        delete(base, token, prior_transfer)
        check(summary(base, token) == baseline, 'Baja de transferencias alteró resumen.')
        result = send(base, '/api/v1/transactions/'+expense_a['id'], method='PATCH', token=token,
                      extra_headers={'X-Expected-Version': '1'}, content_type='application/json', body=b'{"amount":"110.05"}')
        check(result[0] == 200, 'No editó gasto de referencia.')
        expense_a = result[2]['data']
        expect_totals(money_row(summary(base, token), 'ARS'), '5000.10', '1000.20', '160.15', '5840.15')
        delete(base, token, expense_a)
        expect_totals(money_row(summary(base, token), 'ARS'), '5000.10', '1000.20', '50.10', '5950.20')
        prior_expense = movement(base, token, a, 'expense', '10.00', '2026-10-30', food)
        expect_totals(money_row(summary(base, token), 'ARS'), '4990.10', '1000.20', '50.10', '5940.20')
        delete(base, token, prior_expense)
        delete(base, token, expense_b)
        after_deletes = summary(base, token)
        expect_totals(money_row(after_deletes, 'ARS'), '5000.10', '1000.20', '30.10', '5970.20')
        check(food['id'] not in [x['category_id'] for x in money_row(after_deletes, 'ARS')['categories']], 'Categoría sin gastos vigentes permanece.')
        check(food['id'] in [x['category_id'] for x in money_row(after_deletes, 'USD')['categories']], 'Baja en ARS eliminó categoría USD.')
        for kind, rows in [('accounts', [a,b,usd]), ('categories', [inc,food,services])]:
            for row in rows:
                result = send(base, '/api/v1/'+kind+'/'+row['id'], method='DELETE', token=token,
                              extra_headers={'X-Expected-Version': row['version']})
                check(result[0] == 200, 'No archivó fixture.')
        check(summary(base, token) == after_deletes, 'Archivo ocultó patrimonio o categorías históricas.')

        big_email, big_token = register(base, 'big')
        big_acct = account(base, big_token, 'Dólares', 'USD')
        big_inc = category(base, big_token, 'Ingresos', 'income')
        for _ in range(2):
            movement(base, big_token, big_acct, 'income', '99999999999999999.99', period_from, big_inc)
        expect_totals(money_row(summary(base, big_token), 'USD'), '0.00', '199999999999999999.98', '0.00', '199999999999999999.98')

        snap_email, snap_token = register(base, 'snapshot')
        snap_acct = account(base, snap_token, 'Snapshot')
        snap_inc = category(base, snap_token, 'Ingresos', 'income')
        snap_exp = category(base, snap_token, 'Gastos', 'expense')
        income_row = movement(base, snap_token, snap_acct, 'income', '100.10', period_from, snap_inc)
        expense_row = movement(base, snap_token, snap_acct, 'expense', '40.05', period_from, snap_exp)
        barrier = threading.Barrier(2)
        def writer():
            barrier.wait()
            return db_action('summary_toggle', email=snap_email, income_id=income_row['id'], expense_id=expense_row['id'])
        with ThreadPoolExecutor(max_workers=1) as pool:
            writing = pool.submit(writer)
            barrier.wait()
            for _ in range(30):
                row = money_row(summary(base, snap_token), 'ARS')
                check((row['income'], row['expense']) in [('100.10','40.05'),('200.20','80.10')], 'Resumen mezcló transacciones no confirmadas juntas.')
                expect_totals(row, '0.00', row['income'], row['expense'], '60.05' if row['income'] == '100.10' else '120.10')
            check(writing.result()['commits'] == 100, 'No se ejercitaron escrituras simultáneas.')
finally:
    db_action('cleanup', prefix=prefix)

print(f'OK HTTP resumen: {support.checks} aserciones; períodos, monedas, categorías y snapshot verificados.')
