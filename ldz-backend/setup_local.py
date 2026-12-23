"""创建项目独立本机开发库。凭据留在仓库外 .local 文件夹，不输出。"""
import json
import os
from pathlib import Path
import secrets
import subprocess

import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parent.parent
from local_paths import LOCAL
_pg_candidates = [
    os.environ.get('CAMPUS_PG_BIN'),
    r'C:\Program Files\PostgreSQL\16\bin',
    r'C:\Program Files\PostgreSQL\17\bin',
    r'C:\PostgreSQL\17\pgsql\bin',
    r'C:\PostgreSQL\16\pgsql\bin',
]
BIN = next((Path(p) for p in _pg_candidates if p and all((Path(p) / exe).is_file() for exe in ('initdb.exe', 'pg_ctl.exe', 'postgres.exe'))), Path(r'C:\Program Files\PostgreSQL\16\bin'))
PORT = 55432
LOCAL.mkdir(exist_ok=True)
config = LOCAL / 'connection.json'
if config.exists():
    settings = json.loads(config.read_text())
else:
    settings = {'host': '127.0.0.1', 'port': PORT, 'user': 'campus_dev', 'password': secrets.token_urlsafe(32)}
    config.write_text(json.dumps(settings), encoding='utf-8')
data = LOCAL / 'pgdata'
if not (data / 'PG_VERSION').exists():
    pw = LOCAL / 'init-password.tmp'
    pw.write_text(settings['password'], encoding='utf-8')
    try:
        subprocess.run([str(BIN / 'initdb.exe'), '-D', str(data), '-U', settings['user'],
                        '--pwfile', str(pw), '-A', 'scram-sha-256', '--encoding=UTF8', '--locale=C'], check=True)
    finally:
        pw.unlink(missing_ok=True)
status = subprocess.run([str(BIN / 'pg_ctl.exe'), '-D', str(data), 'status'], capture_output=True)
if status.returncode:
    subprocess.run([str(BIN / 'pg_ctl.exe'), '-D', str(data), '-l', str(LOCAL / 'postgres.log'),
                    '-o', f'-h 127.0.0.1 -p {PORT}', '-w', 'start'], check=True)
with psycopg.connect(**settings, dbname='postgres', autocommit=True) as db:
    for name in ('campus_webgis', 'campus_accounts', 'campus_test_webgis', 'campus_test_accounts'):
        if not db.execute('SELECT 1 FROM pg_database WHERE datname=%s', (name,)).fetchone():
            db.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(name)))
for name in ('campus_webgis', 'campus_test_webgis'):
    with psycopg.connect(**settings, dbname=name) as db:
        db.execute('CREATE EXTENSION IF NOT EXISTS postgis')
        print(name, db.execute('SELECT postgis_lib_version()').fetchone()[0])
print('独立开发库已就绪；仅监听本机 55432。')
