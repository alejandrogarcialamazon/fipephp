"""Contrato Android JVM contra PHP/PostgreSQL desechables, sin SDK/emulador en ejecución."""
import os
import subprocess
import uuid
from http_support import ROOT, args, db_action, server

prefix = 'auth_' + uuid.uuid4().hex + '_'
try:
    db_action('reset_limits')
    with server() as base:
        subprocess.run([str(ROOT / 'android/gradlew'), ':core:test', '--no-daemon', '--max-workers=2'], cwd=ROOT / 'android', check=True,
                       env={**os.environ, 'FIPEPHP_TEST_BASE_URL': base + '/api/v1/', 'FIPEPHP_TEST_PREFIX': prefix})
finally:
    db_action('cleanup', prefix=prefix)
