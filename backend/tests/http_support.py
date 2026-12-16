"""Soporte de suites HTTP: procesos locales, contrato OpenAPI y base desechable."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import build_opener, ProxyHandler, Request
import uuid
import signal
import threading
from concurrent.futures import ThreadPoolExecutor

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / 'backend'
SPEC = json.loads((ROOT / 'docs/openapi.json').read_text())
opener = build_opener(ProxyHandler({}))
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--php-bin', default='php')
parser.add_argument('--empty-db', help='Base de prueba existente, sin migraciones.')
args = parser.parse_args()
checks = 0
check_lock = threading.Lock()

def check(condition, message):
    global checks
    with check_lock:
        checks += 1
    if not condition:
        raise AssertionError(message)

def schema_check(schema, data):
    Draft202012Validator({**schema, 'components': SPEC['components']}, format_checker=FormatChecker()).validate(data)

def send(base, path, *, method='GET', body=None, content_type=None, token=None, extra_headers=None):
    headers = {'X-Request-Id': 'untrusted-client-id'}
    headers.update(extra_headers or {})
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if content_type:
        headers['Content-Type'] = content_type
    request = Request(base + path, data=body, method=method, headers=headers)
    try:
        response = opener.open(request, timeout=8)
    except HTTPError as error:
        response = error
    with response:
        raw = response.read()
        status = response.status
        response_headers = response.headers
    check(response_headers.get_content_type() == 'application/json', 'Respuesta no JSON.')
    check(response_headers['Cache-Control'] == 'no-store', 'Falta no-store.')
    request_id = response_headers['X-Request-Id']
    check(bool(re.fullmatch(r'[a-f0-9]{32}', request_id or '')), 'Request ID no generado por servidor.')
    if method == 'HEAD':
        check(raw == b'', 'HEAD no debe devolver cuerpo.')
        return status, response_headers, None
    data = json.loads(raw)
    check(data['meta']['request_id'] == request_id, 'IDs de cuerpo y cabecera diferentes.')
    if status >= 400:
        schema_check({'$ref': '#/components/schemas/ErrorResponse'}, data)
        check(isinstance(data['error']['fields'], dict), 'fields no es un objeto.')
    else:
        contract_path = path.split('?', 1)[0].removeprefix('/api/v1')
        if contract_path not in SPEC['paths']:
            contract_path = re.sub(r'/(accounts|categories|transactions|budgets)/[^/]+$', r'/\1/{id}', contract_path)
        if contract_path in SPEC['paths']:
            schema_check(SPEC['paths'][contract_path][method.lower()]['responses'][str(status)]['content']['application/json']['schema'], data)
    return status, response_headers, data

@contextmanager
def server(*, fixture=False, overrides=None, workers=0):
    env = dict(os.environ)
    env.pop('PHP_CLI_SERVER_WORKERS', None)
    env.update(overrides or {})
    if workers:
        env['PHP_CLI_SERVER_WORKERS'] = str(workers)
    with socket.socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        port = reservation.getsockname()[1]
    entry = BACKEND / ('tests/http_router.php' if fixture else 'public/index.php')
    with tempfile.TemporaryFile(mode='w+') as log:
        process = subprocess.Popen([args.php_bin, '-S', f'127.0.0.1:{port}', '-t', str(BACKEND / 'public'), str(entry)],
                                   stdout=log, stderr=subprocess.STDOUT, env=env, start_new_session=True)
        try:
            base = f'http://127.0.0.1:{port}'
            deadline = time.monotonic() + 10
            while True:
                if process.poll() is not None:
                    raise RuntimeError('El servidor PHP terminó antes de iniciar.')
                try:
                    with opener.open(base + '/api/v1/health/live', timeout=1) as response:
                        if response.status == 200:
                            break
                except (URLError, TimeoutError):
                    if time.monotonic() >= deadline:
                        raise TimeoutError('PHP no inició en 10 segundos.')
                    time.sleep(0.1)
            yield base
        finally:
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait(timeout=5)
            log.seek(0)
            check('sentinel-private-password-do-not-expose' not in log.read(), 'Se filtró un mensaje privado a logs.')

def db_action(action, **parameters):
    if os.environ.get('AUTH_TEST_MODE') != '1':
        raise RuntimeError('Las pruebas de auth exigen la base desechable del runner y AUTH_TEST_MODE=1.')
    result = subprocess.run([args.php_bin, str(BACKEND / 'tests/auth_db.php')],
                            input=json.dumps({'action': action, **parameters}), capture_output=True, text=True, check=True)
    return json.loads(result.stdout)

def post(base, route, payload, **kwargs):
    return send(base, '/api/v1' + route, method='POST', body=json.dumps(payload).encode(),
                content_type='application/json', **kwargs)
