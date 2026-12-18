"""Navegador real sobre PHP y PostgreSQL desechables; nunca sobre datos del usuario."""
import os
import subprocess
import uuid
from http_support import ROOT, args, db_action, server

prefix = 'auth_' + uuid.uuid4().hex + '_'
suites = {'auth': 'web_browser.mjs', 'dashboard': 'dashboard_browser.mjs',
          'catalog': 'catalog_browser.mjs', 'movements': 'movements_browser.mjs',
          'movement_actions': 'movement_actions_browser.mjs'}
selected = os.environ.get('WEB_TEST_SUITES', ','.join(suites)).split(',')
if not selected or any(name not in suites for name in selected):
    raise SystemExit('WEB_TEST_SUITES admite auth,dashboard,catalog,movements,movement_actions separados por comas.')
try:
    db_action('reset_limits')
    with server() as base:
        subprocess.run(['node', '--test', str(ROOT / 'tools/money.test.mjs')], check=True, cwd=ROOT)
        for suite in selected:
            db_action('reset_limits')
            subprocess.run(['node', str(ROOT / 'tools' / suites[suite]), base], check=True, cwd=ROOT,
                           env={**os.environ, 'WEB_TEST_PREFIX': prefix, 'PHP_TEST_BIN': args.php_bin})
finally:
    db_action('cleanup', prefix=prefix)
