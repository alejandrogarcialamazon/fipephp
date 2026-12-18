"""Ejecuta SQL en PostgreSQL 18 desechable, por socket privado y sin TCP."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--bin-dir', type=Path, help='Directorio con postgres, initdb, psql y pg_isready.')
parser.add_argument('--share-dir', type=Path, help='Archivos de PostgreSQL, solo si initdb no los encuentra.')
parser.add_argument('--php-bin', type=Path, help='Ejecutar además pruebas PHP/HTTP del backend con este binario.')
parser.add_argument('--web-tests', action='store_true', help='Añadir pruebas de navegador; requiere --php-bin, npm ci y Chrome.')
parser.add_argument('--web-only', action='store_true', help='Ejecutar SQL y web sin repetir PHP/HTTP; requiere --php-bin.')
parser.add_argument('--android-tests', action='store_true', help='Añadir integración Android JVM; requiere --php-bin, JDK17 y Gradle Wrapper.')
parser.add_argument('--android-only', action='store_true', help='Ejecutar SQL e integración Android sin repetir PHP/HTTP.')
args = parser.parse_args()
if args.web_only:
    args.web_tests = True
if args.android_only:
    args.android_tests = True
if (args.web_tests or args.android_tests) and not args.php_bin:
    parser.error('Las pruebas web/Android requieren --php-bin')

def binary(name):
    path = str(args.bin_dir / name) if args.bin_dir else shutil.which(name)
    if not path or not Path(path).is_file():
        raise SystemExit(f'Falta {name}: instalar PostgreSQL 18 o indicar --bin-dir.')
    return path

bins = {name: binary(name) for name in ('postgres', 'initdb', 'psql', 'pg_isready')}
env = {k: v for k, v in os.environ.items() if not k.startswith('PG')}
version = subprocess.check_output([bins['postgres'], '--version'], env=env, text=True).strip()
if ' 18.' not in version:
    raise SystemExit(f'Se requiere PostgreSQL 18; encontrado {version}')
print(version, flush=True)

with tempfile.TemporaryDirectory(prefix='finanzas-check-', dir='/tmp') as temporary:
    base = Path(temporary)
    data, socket, log = base / 'data', base / 'socket', base / 'postgres.log'
    socket.mkdir(mode=0o700)
    init = [bins['initdb'], '-D', str(data), '-U', 'finanzas_test', '-A', 'trust',
            '--no-locale', '-E', 'UTF8', '--no-instructions']
    if args.share_dir:
        init += ['-L', str(args.share_dir)]
    subprocess.run(init, check=True, env=env, capture_output=True, text=True)
    with log.open('w+') as log_file:
        process = subprocess.Popen(
            [bins['postgres'], '-D', str(data), '-c', 'listen_addresses=',
             '-c', f'unix_socket_directories={socket}', '-c', 'unix_socket_permissions=0700',
             '-c', 'shared_buffers=16MB', '-c', 'max_connections=10', '-c', 'timezone=UTC'],
            stdout=log_file, stderr=subprocess.STDOUT, env=env,
        )
        connection = ['-h', str(socket), '-U', 'finanzas_test', '-d', 'postgres']
        try:
            deadline = time.monotonic() + 20
            while True:
                if process.poll() is not None:
                    raise RuntimeError('PostgreSQL terminó antes de estar disponible.')
                ready = subprocess.run([bins['pg_isready'], *connection], env=env, capture_output=True)
                if ready.returncode == 0:
                    break
                if time.monotonic() >= deadline:
                    raise TimeoutError('PostgreSQL no inició en 20 segundos.')
                time.sleep(0.1)
            for filename in ('001_initial.sql', '002_auth_rate_limits.sql', 'verify.sql', 'verify_use_cases.sql'):
                result = subprocess.run(
                    [bins['psql'], '-X', '-v', 'ON_ERROR_STOP=1', *connection,
                     '-f', str(ROOT / 'database' / filename)], env=env, capture_output=True, text=True,
                )
                if result.returncode:
                    raise RuntimeError(result.stdout + result.stderr)
                print(f'OK ejecución {filename}', flush=True)
                for line in result.stderr.splitlines():
                    if 'NOTICE:' in line:
                        print(line.split('NOTICE:', 1)[1].strip(), flush=True)
            counts = subprocess.check_output(
                [bins['psql'], '-X', '-At', *connection, '-c',
                 'SELECT (SELECT count(*) FROM users) + (SELECT count(*) FROM transactions) + (SELECT count(*) FROM budgets)'],
                env=env, text=True,
            ).strip()
            if counts != '0':
                raise AssertionError('Las pruebas dejaron filas persistidas.')
            print('OK rollback: sin usuarios, movimientos ni presupuestos de prueba.', flush=True)
            if args.php_bin:
                subprocess.run([bins['psql'], '-X', '-v', 'ON_ERROR_STOP=1', *connection,
                                '-c', 'CREATE DATABASE finanzas_empty'], env=env, check=True, capture_output=True)
                backend_env = {**env, 'RUN_DATABASE_CHECKS': '1', 'DB_HOST': str(socket),
                               'DB_PORT': '5432', 'DB_NAME': 'postgres', 'DB_USER': 'finanzas_test',
                               'DB_PASSWORD': 'local-test-only', 'DB_SSLMODE': 'disable',
                               'AUTH_TEST_MODE': '1'}
                if not args.web_only and not args.android_only:
                    subprocess.run([str(args.php_bin), str(ROOT / 'backend/tests/run.php')], env=backend_env, check=True)
                    for suite in ['http_smoke.py', 'catalog_http.py', 'transactions_http.py', 'summary_http.py', 'budgets_http.py']:
                        command = [sys.executable, str(ROOT / 'backend/tests' / suite), '--php-bin', str(args.php_bin)]
                        if suite == 'http_smoke.py':
                            command += ['--empty-db', 'finanzas_empty']
                        subprocess.run(command, env=backend_env, check=True)
                if args.web_tests:
                    subprocess.run([sys.executable, str(ROOT / 'backend/tests/web_browser.py'),
                                    '--php-bin', str(args.php_bin)], env=backend_env, check=True)
                if args.android_tests:
                    subprocess.run([sys.executable, str(ROOT / 'backend/tests/android_integration.py'),
                                    '--php-bin', str(args.php_bin)], env=backend_env, check=True)
        except Exception:
            log_file.flush()
            print(log.read_text())
            raise
        finally:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)
print('OK cluster de prueba detenido y directorio temporal eliminado.')
