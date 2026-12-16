"""Validación estática, no sustituye database/verify.sql contra PostgreSQL."""
import json
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker
from openapi_spec_validator import validate
from pglast import parse_sql, parse_plpgsql

root = Path(__file__).resolve().parents[1]
for sql_file in sorted((root / 'database').glob('*.sql')):
    sql = sql_file.read_text()
    statements = parse_sql(sql)
    parse_plpgsql(sql)
    print(f'OK sintaxis SQL/PLpgSQL: {sql_file.name} ({len(statements)} sentencias)')

spec = json.loads((root / 'docs' / 'openapi.json').read_text())
validate(spec)
print('OK OpenAPI 3.1: estructura y referencias')

def validator(name):
    return Draft202012Validator(
        {'$ref': f'#/components/schemas/{name}', 'components': spec['components']},
        format_checker=FormatChecker(),
    )

income = {'kind': 'income', 'account_id': '1', 'category_id': '2', 'currency': 'ARS',
          'amount': '1000.10', 'occurred_on': '2026-12-01'}
transfer = {'kind': 'transfer', 'account_id': '1', 'destination_account_id': '2',
            'currency': 'ARS', 'amount': '200.02', 'occurred_on': '2026-12-02'}
stored = {**income, 'id': '1', 'version': '1', 'created_at': '2026-12-11T15:00:00Z',
          'updated_at': '2026-12-11T15:00:00Z', 'destination_account_id': None, 'description': ''}
valid_cases = [
    ('TransactionInput', income),
    ('TransactionInput', transfer),
    ('TransactionInput', {**income, 'kind': 'expense'}),
    ('MoneyInput', '99999999999999999.99'),
    ('Money', '-500.05'),
    ('Money', '100000000000000000.00'),
    ('BudgetInput', {'category_id': '2', 'currency': 'ARS', 'month': '2026-12', 'amount': '500.00'}),
    ('Id', '1'),
    ('Id', '9223372036854775807'),
    ('Date', '1900-01-01'),
    ('Date', '9999-12-31'),
    ('Transaction', stored),
    ('RegisterInput', {'name': 'Alejandro', 'email': 'user@example.invalid', 'password': '🔐'*128}),
]
invalid_cases = [
    ('TransactionInput', {**income, 'amount': 1000.10}),
    ('TransactionInput', {**income, 'account_id': 1}),
    ('TransactionInput', {**income, 'user_id': '99'}),
    ('TransactionInput', {**income, 'category_id': None}),
    ('TransactionInput', {**income, 'occurred_on': '2026-02-30'}),
    ('TransactionInput', {**transfer, 'category_id': '2'}),
    ('TransactionInput', {**transfer, 'destination_account_id': None}),
    ('MoneyInput', '0.00'),
    ('MoneyInput', '-1.00'),
    ('MoneyInput', '0.001'),
    ('MoneyInput', '1e2'),
    ('MoneyInput', '01.00'),
    ('MoneyInput', 'NaN'),
    ('MoneyInput', '100000000000000000.00'),
    ('AccountPatch', {}),
    ('AccountPatch', {'currency': 'USD'}),
    ('BudgetInput', {'category_id': '2', 'currency': 'ARS', 'month': '2026-13', 'amount': '500.00'}),
    ('MoneyInput', '1.00\n'),
    ('MoneyInput', '0.00\n'),
    ('MoneyInput', ' 1.00'),
    ('MoneyInput', '1.00 '),
    ('Money', '1.00\n'),
    ('Id', '0'),
    ('Id', '01'),
    ('Id', '1\n'),
    ('Id', '9223372036854775808'),
    ('Id', '9999999999999999999'),
    ('Date', '1899-12-31'),
    ('Month', '1899-12'),
    ('Month', '2026-12\n'),
    ('Transaction', {**stored, 'category_id': None}),
    ('Transaction', {**stored, 'destination_account_id': '2'}),
    ('Transaction', {**stored, 'kind': 'transfer'}),
    ('RegisterInput', {'name': 'Alejandro', 'email': 'user@example.invalid', 'password': '12-caracteres\u0000'}),
    ('RegisterInput', {'name': 'Alejandro', 'email': 'user@example.invalid', 'password': 'x'*129}),
    ('LoginInput', {'email': 'user@example.invalid', 'password': 'x', 'user_id': '2'}),
]
for name, value in valid_cases:
    validator(name).validate(value)
for name, value in invalid_cases:
    if validator(name).is_valid(value):
        raise AssertionError(f'{name} aceptó entrada inválida: {value!r}')
print(f'OK contrato: {len(valid_cases)} casos aceptados y {len(invalid_cases)} rechazados')
print('La ejecución real de restricciones y saldos se comprueba con tools/run_database_checks.py.')
