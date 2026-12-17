"""Navegador real sobre PHP y PostgreSQL desechables; nunca sobre datos del usuario."""
import os
import subprocess
import uuid
from http_support import ROOT, args, db_action, server

prefix = 'auth_' + uuid.uuid4().hex + '_'
try:
    db_action('reset_limits')
    with server() as base:
        subprocess.run(['node', '--test', str(ROOT / 'tools/money.test.mjs')], check=True, cwd=ROOT)
        subprocess.run(['node', str(ROOT / 'tools/web_browser.mjs'), base], check=True, cwd=ROOT,
                       env={**os.environ, 'WEB_TEST_PREFIX': prefix, 'PHP_TEST_BIN': args.php_bin})
        db_action('reset_limits')
        subprocess.run(['node', str(ROOT / 'tools/dashboard_browser.mjs'), base], check=True, cwd=ROOT,
                       env={**os.environ, 'WEB_TEST_PREFIX': prefix, 'PHP_TEST_BIN': args.php_bin})
        db_action('reset_limits')
        subprocess.run(['node', str(ROOT / 'tools/catalog_browser.mjs'), base], check=True, cwd=ROOT,
                       env={**os.environ, 'WEB_TEST_PREFIX': prefix, 'PHP_TEST_BIN': args.php_bin})
finally:
    db_action('cleanup', prefix=prefix)
