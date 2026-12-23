"""本机开发命令：setup / init / api / test / spatial。"""
import json
import os
from pathlib import Path
import subprocess
import sys
from psycopg.conninfo import make_conninfo

ROOT = Path(__file__).resolve().parent
os.chdir(ROOT)
from local_paths import LOCAL
settings = json.loads((LOCAL / 'connection.json').read_text())
for variable, name in (('CAMPUS_DB_DSN', 'campus_webgis'), ('CAMPUS_ACCOUNTS_DSN', 'campus_accounts'),
                       ('CAMPUS_TEST_DB_DSN', 'campus_test_webgis'), ('CAMPUS_TEST_ACCOUNTS_DSN', 'campus_test_accounts')):
    os.environ[variable] = make_conninfo(**settings, dbname=name)
snapshot_exists = (ROOT.parent / 'WebGis/data/workflow_snapshot.json').exists()
commands = {'init': ['-m', 'app.init_db'] + ([] if snapshot_exists else ['--demo']), 'api': ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
            'test': ['-m', 'unittest', 'discover', '-s', 'tests', '-v'], 'spatial': ['-m', 'app.import_spatial'], 'samples':['-m', 'app.seed_snapshot' if snapshot_exists else 'app.seed_analysis']}
if len(sys.argv) != 2 or sys.argv[1] not in commands:
    raise SystemExit('参数：init / api / test / spatial')
raise SystemExit(subprocess.call([sys.executable, *commands[sys.argv[1]]]))
