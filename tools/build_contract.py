"""Genera el contrato OpenAPI 3.1; revisión actual: etapa 2.6."""
import json
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / 'docs' / 'openapi.json'
def ref(name):
    return {'$ref': '#/components/schemas/' + name}
def string(**kwargs):
    # En algunos motores `$` admite un salto de línea final; exigir fin absoluto.
    if kwargs.get('pattern', '').endswith('$'):
        kwargs['pattern'] += r'(?![\s\S])'
    return {'type': 'string', **kwargs}
def obj(props, required=None, **kwargs):
    return {'type': 'object', 'properties': props, 'required': list(props) if required is None else required, 'additionalProperties': False, **kwargs}
def array(item):
    return {'type': 'array', 'items': item}
def enum(*values):
    return string(enum=list(values))
def nullable_id():
    return {'anyOf': [ref('Id'), {'type': 'null'}]}

S = {}
def bounded_positive_integer_pattern(limit):
    text = str(limit)
    alternatives = [rf'[1-9][0-9]{{0,{len(text) - 2}}}']
    for index, digit in enumerate(text):
        minimum = 1 if index == 0 else 0
        if int(digit) > minimum:
            suffix = rf'[0-9]{{{len(text) - index - 1}}}'
            alternatives.append(text[:index] + f'[{minimum}-{int(digit) - 1}]' + suffix)
    alternatives.append(text)
    return '^(' + '|'.join(alternatives) + ')$'

S['Id'] = string(pattern=bounded_positive_integer_pattern(9223372036854775807), description='Entero decimal positivo en texto, máximo 9223372036854775807.')
S['Version'] = ref('Id')
S['MoneyInput'] = string(pattern=r'^(0|[1-9][0-9]{0,16})\.[0-9]{2}$')
S['MoneyInput']['not'] = {'const': '0.00'}
S['MoneyInput']['description'] = 'Importe positivo exacto de hasta 17 enteros y dos decimales.'
S['Money'] = string(pattern=r'^-?(0|[1-9][0-9]*)\.[0-9]{2}$', description='Decimal exacto; las sumas agregadas pueden superar el máximo de una entrada.')
S['Currency'] = enum('ARS', 'USD')
S['Date'] = string(format='date', pattern=r'^(19[0-9]{2}|[2-9][0-9]{3})-[0-9]{2}-[0-9]{2}$', description='Fecha contable 1900–9999; validar calendario y reglas temporales.')
S['Month'] = string(pattern=r'^(19[0-9]{2}|[2-9][0-9]{3})-(0[1-9]|1[0-2])$', description='Mes 1900–9999.')
S['Timestamp'] = string(format='date-time', pattern='Z$')
S['Name'] = string(minLength=1, maxLength=100, pattern=r'\S')
S['Email'] = string(format='email', maxLength=254, description='Email ASCII válido; el servidor normaliza espacios extremos y minúsculas.')
S['Password'] = string(minLength=12, maxLength=128, pattern=r'^[^\u0000]+$', writeOnly=True, description='Caracteres Unicode, sin NUL; sin trim ni truncado.')
S['Meta'] = obj({'request_id': string(minLength=1)})
S['PageMeta'] = obj({'request_id': string(minLength=1), 'page': {'type': 'integer', 'minimum': 1, 'maximum': 2147483647}, 'per_page': {'type': 'integer', 'minimum': 1, 'maximum': 100}, 'total': {'type': 'integer', 'minimum': 0}})
S['Error'] = obj({'code': string(), 'message': string(), 'fields': {'type': 'object', 'additionalProperties': array(string())}})
S['ErrorResponse'] = obj({'data': {'type': 'null'}, 'error': ref('Error'), 'meta': ref('Meta')})
S['IdResult'] = obj({'id': ref('Id')})
S['Logout'] = obj({'revoked': {'const': True}})
S['CurrencyInfo'] = obj({'code': ref('Currency'), 'minor_units': {'const': 2}})
S['User'] = obj({'id': ref('Id'), 'name': ref('Name'), 'email': ref('Email'), 'timezone': string(), 'created_at': ref('Timestamp'), 'updated_at': ref('Timestamp')})
S['RegisterInput'] = obj({'name': ref('Name'), 'email': ref('Email'), 'password': ref('Password')})
S['LoginInput'] = obj({'email': ref('Email'), 'password': string(minLength=1, maxLength=128, pattern=r'^[^\u0000]+$', writeOnly=True)})
S['Session'] = obj({'token': string(pattern=r'^[A-Za-z0-9_-]{43}$'), 'token_type': {'const': 'Bearer'}, 'expires_at': ref('Timestamp'), 'user': ref('User')})
common = {'id': ref('Id'), 'version': ref('Version'), 'created_at': ref('Timestamp'), 'updated_at': ref('Timestamp')}
account_input = {'name': ref('Name'), 'type': enum('cash', 'bank', 'wallet'), 'currency': ref('Currency')}
S['AccountInput'] = obj(account_input)
S['AccountPatch'] = obj({'name': ref('Name'), 'archived': {'type': 'boolean'}}, [], minProperties=1)
S['Account'] = obj({**common, **account_input, 'balance': ref('Money'), 'archived': {'type': 'boolean'}})
cat_input = {'name': ref('Name'), 'kind': enum('income', 'expense')}
S['CategoryInput'] = obj(cat_input)
S['CategoryPatch'] = ref('AccountPatch')
S['Category'] = obj({**common, **cat_input, 'archived': {'type': 'boolean'}})
tx_props = {'kind': enum('income', 'expense', 'transfer'), 'account_id': ref('Id'), 'destination_account_id': nullable_id(), 'category_id': nullable_id(), 'currency': ref('Currency'), 'amount': ref('MoneyInput'), 'occurred_on': ref('Date'), 'description': string(maxLength=500, pattern=r'^[^\u0000]*$', default='')}
S['TransactionInput'] = obj(tx_props, ['kind', 'account_id', 'currency', 'amount', 'occurred_on'])
S['TransactionInput']['allOf'] = [
    {'if': {'properties': {'kind': {'const': 'transfer'}}}, 'then': {'required': ['destination_account_id'], 'properties': {'destination_account_id': ref('Id'), 'category_id': {'type': 'null'}}}, 'else': {'required': ['category_id'], 'properties': {'category_id': ref('Id'), 'destination_account_id': {'type': 'null'}}}}
]
S['TransactionPatch'] = obj({k: v for k, v in tx_props.items() if k not in ('kind', 'currency')}, [], minProperties=1, description='Validar invariantes sobre el recurso completo después de aplicar el patch.')
S['TransactionPatch']['properties']['description'] = {k: v for k, v in tx_props['description'].items() if k != 'default'}
S['Transaction'] = obj({**common, **tx_props})
S['Transaction']['allOf'] = S['TransactionInput']['allOf']
budget_input = {'category_id': ref('Id'), 'currency': ref('Currency'), 'month': ref('Month'), 'amount': ref('MoneyInput')}
S['BudgetInput'] = obj(budget_input)
S['BudgetPatch'] = obj({'amount': ref('MoneyInput')})
S['Budget'] = obj({**common, **budget_input, 'spent': ref('Money'), 'remaining': ref('Money')})
S['CategoryTotal'] = obj({'category_id': ref('Id'), 'kind': enum('income', 'expense'), 'total': ref('Money')})
S['CurrencySummary'] = obj({'currency': ref('Currency'), **{k: ref('Money') for k in ('opening_balance', 'income', 'expense', 'net', 'closing_balance')}, 'categories': array(ref('CategoryTotal'))})
S['Summary'] = obj({'from': ref('Date'), 'to': ref('Date'), 'currencies': array(ref('CurrencySummary'))})
S['HealthLive'] = obj({'status': {'const': 'ok'}})
S['HealthReady'] = obj({'status': {'const': 'ready'}})

headers = {'Cache-Control': {'schema': {'const': 'no-store'}}, 'X-Request-Id': {'schema': string()}}
def envelope(item, paginated=False):
    return obj({'data': item, 'error': {'type': 'null'}, 'meta': ref('PageMeta' if paginated else 'Meta')})
def response(data, status='200', paginated=False, versioned=False):
    h = dict(headers)
    if status == '201':
        h['Location'] = {'schema': string(format='uri-reference')}
    if versioned:
        h['X-Resource-Version'] = {'schema': ref('Version'), 'description': 'Versión de los campos persistidos; coincide con data.version. No versiona agregados calculados.'}
    return {status: {'description': 'Éxito', 'headers': h, 'content': {'application/json': {'schema': envelope(data, paginated)}}}, 'default': {'description': 'Error estandarizado; ver tabla HTTP de api-v1.md.', 'headers': headers, 'content': {'application/json': {'schema': ref('ErrorResponse')}}}}
def param(name, schema, required=False, location='query', description=None):
    d = {'name': name, 'in': location, 'required': required, 'schema': schema}
    if description:
        d['description'] = description
    return d
page_params = [param('page', {'type': 'integer', 'minimum': 1, 'maximum': 2147483647, 'default': 1}), param('per_page', {'type': 'integer', 'minimum': 1, 'maximum': 100, 'default': 20})]
match = param('X-Expected-Version', ref('Version'), True, 'header', 'Versión persistida sin comillas. Ausente 428; desactualizada 409 VERSION_CONFLICT. No es una condición HTTP If-Match.')
paths = {}
def operation(path, method, name, data, *, body=None, status='200', params=None, public=False, paginated=False, versioned=False, description=''):
    op = {'operationId': name, 'summary': name, 'description': description, 'responses': response(data, status, paginated, versioned)}
    if public:
        op['security'] = []
    if params:
        op['parameters'] = params
    if body:
        op['requestBody'] = {'required': True, 'content': {'application/json': {'schema': ref(body)}}}
    paths.setdefault(path, {})[method] = op
    return op

operation('/auth/register', 'post', 'register', ref('User'), body='RegisterInput', status='201', public=True, description='Implementado. Crea usuario sin sesión. Location /api/v1/me, accesible tras login. Máximo 5 intentos válidos en forma por IP directa/3600s; 429 con Retry-After. No admite query params.')
operation('/auth/login', 'post', 'login', ref('Session'), body='LoginInput', public=True, description='Implementado. Token opaco de 24 horas. 401 genérico con WWW-Authenticate Bearer. Máximo 20 intentos válidos en forma por IP directa/900s; 429 con Retry-After. No admite query params.')
operation('/auth/logout', 'post', 'logout', ref('Logout'), description='Implementado. Revoca solo token actual; repetición con token revocado/vencido: 401. No admite cuerpo ni query params.')
operation('/me', 'get', 'getMe', ref('User'), description='Implementado. Usuario derivado exclusivamente de Authorization. HEAD soportado. No admite query params.')
operation('/currencies', 'get', 'listCurrencies', array(ref('CurrencyInfo')), description='Implementado. Requiere token, sin paginación ni query params. Orden por code. HEAD soportado.')
operation('/health/live', 'get', 'getLiveness', ref('HealthLive'), public=True, description='Proceso HTTP disponible, independiente de PostgreSQL. GET y HEAD; sin datos internos.')
operation('/health/ready', 'get', 'getReadiness', ref('HealthReady'), public=True, description='Verifica extensiones requeridas, conexión PDO y presencia de tablas/vistas iniciales. GET y HEAD; 503 si DB/esquema no disponible, 500 si configuración/runtime inválido.')

filter_sets = {
    'Account': [param('archived', string(enum=['false', 'true', 'all'], default='false'))],
    'Category': [param('archived', string(enum=['false', 'true', 'all'], default='false')), param('kind', enum('income', 'expense'))],
    'Transaction': [param('from', ref('Date')), param('to', ref('Date')), param('kind', enum('income', 'expense', 'transfer')), param('account_id', ref('Id'), description='Origen o destino en transferencias.'), param('category_id', ref('Id')), param('currency', ref('Currency'))],
    'Budget': [param('month', ref('Month')), param('category_id', ref('Id')), param('currency', ref('Currency'))]
}
for plural, model in [('accounts', 'Account'), ('categories', 'Category'), ('transactions', 'Transaction'), ('budgets', 'Budget')]:
    path = '/' + plural
    operation(path, 'get', 'list' + plural.title(), array(ref(model)), params=page_params + filter_sets[model], paginated=True)
    creation_params = []
    if model == 'Transaction':
        creation_params = [param('Idempotency-Key', string(format='uuid', pattern=r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'), True, 'header', 'Reproduce 201 original para mismo cuerpo normalizado; 409 si cambia el cuerpo.')]
    op = operation(path, 'post', 'create' + model, ref(model), body=model + 'Input', status='201', params=creation_params, versioned=True)
    if model == 'Transaction':
        op['responses']['201']['headers']['Idempotency-Replayed'] = {'schema': {'type': 'boolean'}, 'description': 'true si se reprodujo un recibo.'}
    detail = path + '/{id}'
    id_param = param('id', ref('Id'), True, 'path')
    operation(detail, 'get', 'get' + model, ref(model), params=[id_param], versioned=True)
    operation(detail, 'patch', 'update' + model, ref(model), body=model + 'Patch', params=[id_param, match], versioned=True)
    operation(detail, 'delete', 'delete' + model, ref('IdResult'), params=[id_param, match], description={'Account': 'Archiva sin eliminar historia.', 'Category': 'Archiva sin eliminar historia.', 'Transaction': 'Baja lógica con reversión de efectos sobre saldos.', 'Budget': 'Elimina presupuesto sin cambiar movimientos.'}[model])
    if model in ('Account', 'Category'):
        for method, op in paths[path].items():
            op['description'] = 'Implementado. Propietario derivado del token; validación estricta. ' + ('Paginación y filtro de archivo; nombre de query repetido/desconocido: 422. HEAD soportado.' if method == 'get' else 'Sin query params; nombre normalizado. Devuelve Location y X-Resource-Version.')
        for method, op in paths[detail].items():
            op['description'] = 'Implementado. Recurso ajeno/inexistente: 404, sin query params. ' + ({'get': 'Incluye archivados; HEAD soportado.', 'patch': 'Solo name y archived; X-Expected-Version obligatorio. Versión obsoleta: 409 VERSION_CONFLICT.', 'delete': 'Sin cuerpo. Archiva; X-Expected-Version obligatorio. Repetición exige versión vigente.'}[method])
    if model == 'Transaction':
        paths[path]['get']['description'] = 'Implementado. Listado propio paginado, fechas inclusivas y account_id como origen o destino. Snapshot consistente de lista/total. HEAD soportado.'
        paths[path]['post']['description'] = 'Implementado. Idempotency-Key UUID v4 obligatorio, normalizado a minúsculas. Recibo y movimiento atómicos; reintento devuelve el data original y 201. Referencias propias activas y compatibles; fecha no futura en zona del usuario. Sin query params.'
        for method, op in paths[detail].items():
            op['description'] = 'Implementado. Sin query params; ajeno/inexistente/borrado: 404. ' + {'get': 'HEAD soportado.', 'patch': 'X-Expected-Version obligatorio. Kind/currency inmutables; valida recurso resultante y bloquea referencias anteriores/nuevas.', 'delete': 'Sin cuerpo; X-Expected-Version obligatorio. Baja lógica atómica; permite referencias archivadas; recibo original conservado.'}[method]
    if model == 'Budget':
        paths[path]['get']['description'] = 'Implementado. Listado propio paginado; filtros month/category_id/currency. Lista y total comparten snapshot. Incluye categorías archivadas; HEAD soportado.'
        paths[path]['post']['description'] = 'Implementado. Categoría propia de gasto activa. Único por usuario/categoría/moneda/mes; duplicado 409. Permite meses pasados/futuros 1900-01 a 9999-12. Sin query params.'
        for method, op in paths[detail].items():
            op['description'] = 'Implementado. Sin query params; ajeno/inexistente: 404. ' + {'get': 'Spent/remaining calculados en un solo SELECT; incluye categorías archivadas; HEAD soportado.', 'patch': 'Solo amount; X-Expected-Version obligatorio. Categoría archivada: 409. Versión obsoleta: 409 VERSION_CONFLICT.', 'delete': 'Elimina físicamente solo el presupuesto; no altera movimientos. Sin cuerpo; X-Expected-Version obligatorio. Permite categoría archivada.'}[method]

operation('/summary', 'get', 'getSummary', ref('Summary'), params=[param('from', ref('Date'), True), param('to', ref('Date'), True), param('currency', ref('Currency'))], description='Implementado. From/to inclusivos obligatorios, from<=to; currency opcional. Monedas de cuentas propias incluso archivadas; sin cuentas devuelve []. Transferencias excluidas de ingresos/gastos, borrados excluidos de todo cálculo. Apertura, flujos, cierre y categorías en un único SELECT/snapshot. HEAD soportado; sin paginación ni filtros adicionales.')
spec = {'openapi': '3.1.0', 'info': {'title': 'fipephp API', 'version': '1.0.0-draft.8', 'description': 'Fase 2 completa: salud, auth, /me, monedas, CRUD de cuentas/categorías/movimientos/presupuestos y resumen por período. Reglas normativas adicionales en api-v1.md.'}, 'servers': [{'url': '/api/v1'}], 'security': [{'bearerAuth': []}], 'paths': paths, 'components': {'securitySchemes': {'bearerAuth': {'type': 'http', 'scheme': 'bearer', 'description': 'Token opaco de 32 bytes; sesión absoluta de 24 horas. Solo Authorization; no cookies, query ni cuerpo.'}}, 'schemas': S}}
OUT.write_text(json.dumps(spec, ensure_ascii=False, indent=2) + '\n')
print(f'Contrato generado: {len(paths)} rutas, {sum(len(v) for v in paths.values())} operaciones, {len(S)} esquemas.')
