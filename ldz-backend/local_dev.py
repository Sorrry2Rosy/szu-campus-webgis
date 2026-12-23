"""启动本机独立数据库、API 和前端。Ctrl+C 结束本次启动的服务。"""
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import time
import socket
import hashlib
from urllib.request import urlopen
import psycopg
from psycopg.conninfo import make_conninfo
from pwdlib import PasswordHash
from local_paths import ROOT, LOCAL

os.chdir(Path(__file__).resolve().parent)

def already_running():
    try:
        with urlopen('http://127.0.0.1:8000/api/health', timeout=2) as response:
            healthy=json.load(response).get('status')=='ok'
        with urlopen('http://127.0.0.1:5500/index.html', timeout=2) as response:
            same_page=hashlib.sha256(response.read()).digest()==hashlib.sha256((ROOT/'WebGis/index.html').read_bytes()).digest()
        return healthy and same_page
    except (OSError, ValueError):
        return False

if already_running():
    print('网站已经运行，无需重复启动。', flush=True)
    print('打开：http://127.0.0.1:5500/dashboard.html', flush=True)
    raise SystemExit(0)

def run(*args): subprocess.run([sys.executable,*args],check=True)
run('setup_local.py'); run('run_local.py','init'); run('run_local.py','spatial')
settings=json.loads((LOCAL/'connection.json').read_text())
os.environ['CAMPUS_DB_DSN']=make_conninfo(**settings,dbname='campus_webgis')
os.environ['CAMPUS_ACCOUNTS_DSN']=make_conninfo(**settings,dbname='campus_accounts')
amap_key_file=LOCAL/'amap-key.txt'
if not os.environ.get('CAMPUS_AMAP_KEY') and amap_key_file.exists():
    os.environ['CAMPUS_AMAP_KEY']=amap_key_file.read_text(encoding='utf-8').strip()
credential_file=LOCAL/'demo-accounts.json'
credentials=json.loads(credential_file.read_text()) if credential_file.exists() else {
    name:secrets.token_urlsafe(18) for name in ('demo_user_one','demo_user_two','demo_admin')}
hasher=PasswordHash.recommended()
with psycopg.connect(**settings,dbname='campus_accounts') as db:
    for name,password in credentials.items():
        db.execute('INSERT INTO accounts(username,password_hash,role) VALUES(%s,%s,%s) ON CONFLICT(username) DO NOTHING',
                   (name,hasher.hash(password),'admin' if name=='demo_admin' else 'user'))
credential_file.write_text(json.dumps(credentials,indent=2),encoding='utf-8')
run('run_local.py','samples')
children=[]; logs=[]
try:
    for port,args in ((8000,['-m','uvicorn','app.main:app','--host','127.0.0.1','--port','8000']), (5500,['-m','http.server','5500','--bind','127.0.0.1','--directory',str(ROOT/'WebGis')])):
        with socket.socket() as sock:
            if sock.connect_ex(('127.0.0.1',port))==0:
                raise RuntimeError(f'端口 {port} 已被占用，请先关闭原服务后重试。')
        log=(LOCAL/f'service-{port}.log').open('a',encoding='utf-8'); logs.append(log)
        child=subprocess.Popen([sys.executable,*args],stdout=log,stderr=log);children.append(child)
    print('工作台：http://127.0.0.1:5500/dashboard.html\n地图：http://127.0.0.1:5500/index.html\n工单：http://127.0.0.1:5500/issues.html\n接口：http://127.0.0.1:8000/docs',flush=True)
    print('本机运行目录：'+str(LOCAL),flush=True)
    print('演示账号凭据仅在本机文件：'+str(credential_file),flush=True)
    if not os.environ.get('CAMPUS_AMAP_KEY'):
        print('提示：未检测到高德 Web服务 Key。可设置环境变量 CAMPUS_AMAP_KEY 或在上述运行目录放置 amap-key.txt；未配置时导航/在线搜索返回 503，本地地图与校园搜索不受影响。',flush=True)
    print('保持本窗口运行；Ctrl+C 停止 API 和前端。',flush=True)
    while all(c.poll() is None for c in children): time.sleep(1)
    raise RuntimeError('子服务已退出，请检查本机服务日志。')
except KeyboardInterrupt:
    pass
finally:
    for child in children:
        if child.poll() is None: child.terminate()
    for child in children: child.wait(timeout=10)
    for log in logs: log.close()
