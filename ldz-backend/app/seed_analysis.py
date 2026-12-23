"""按用户幂等导入原有 72 条教学样本，不推断历史状态变化。"""
import json
from datetime import datetime
from pathlib import Path
from .db import Databases, connection, assign_demo_workers

def seed_samples(databases, username='demo_user_one'):
    with connection(databases.accounts) as accounts:
        account=accounts.execute('SELECT id FROM accounts WHERE username=%s',(username,)).fetchone()
    if account is None: raise ValueError('请先创建目标演示账户')
    data=json.loads((Path(__file__).resolve().parents[2]/'WebGis/data/demo_issues.json').read_text(encoding='utf-8'))
    tag='analysis_demo_72_v1_'+str(account['id'])
    with connection(databases.business) as db:
        db.execute('SELECT pg_advisory_xact_lock(hashtext(%s))',(tag,))
        if db.execute('SELECT 1 FROM seed_runs WHERE name=%s',(tag,)).fetchone(): return False
        for item in data:
            created=datetime.fromisoformat(item['created_at']+'+08:00')
            db.execute('''INSERT INTO issues(category,title,description,longitude,latitude,location_description,
                status,source,is_mock,owner_id,service_category,created_at,updated_at,assignee)
                VALUES(%s,%s,%s,%s,%s,%s,%s,%s,true,%s,%s,%s,%s,%s)''',
                (item['category'],item['title'],item.get('description') or f"{item['location_desc']}发现{item['title']}，请现场检查处理。",item['lng'],item['lat'],
                 item['location_desc'],item['status'],item['source'],account['id'],item['service_category'],created,created,item['assignee']))
        db.execute('INSERT INTO seed_runs VALUES(%s)',(tag,))
    return True

if __name__=='__main__':
    databases = Databases.from_environment()
    print('教学样本已导入' if seed_samples(databases) else '教学样本已存在，未重复导入')
    assign_demo_workers(databases)
