"""仅在空业务库导入可移植的教学工单快照，账号通过用户名关联。"""
import json
from pathlib import Path

from .db import Databases, connection

SNAPSHOT = Path(__file__).resolve().parents[2] / 'WebGis/data/workflow_snapshot.json'


def seed_snapshot(databases: Databases) -> bool:
    data = json.loads(SNAPSHOT.read_text(encoding='utf-8'))
    with connection(databases.accounts) as accounts:
        ids = {row['username']: row['id'] for row in accounts.execute('SELECT username,id FROM accounts')}
    with connection(databases.business) as db:
        db.execute('SELECT pg_advisory_xact_lock(328317, 2)')
        if db.execute('SELECT 1 FROM issues LIMIT 1').fetchone() or db.execute('SELECT 1 FROM facilities LIMIT 1').fetchone():
            return False
        for facility in data['facilities']:
            db.execute('''INSERT INTO facilities(id,name,category,longitude,latitude,source,is_mock)
                VALUES(%(id)s,%(name)s,%(category)s,%(longitude)s,%(latitude)s,%(source)s,%(is_mock)s)''', facility)
        for issue in data['issues']:
            values = dict(issue)
            values['owner_id'] = ids[issue['owner_username']] if issue['owner_username'] else None
            values['assignee_id'] = ids[issue['assignee_username']] if issue['assignee_username'] else None
            values['assignee'] = issue['assignee_username'] or ''
            db.execute('''INSERT INTO issues(id,category,title,description,longitude,latitude,location_description,
                status,source,note,created_at,updated_at,is_mock,facility_id,owner_id,service_category,priority,
                assignee_id,assignee,reporter_contact) VALUES(%(id)s,%(category)s,%(title)s,%(description)s,
                %(longitude)s,%(latitude)s,%(location_description)s,%(status)s,%(source)s,%(note)s,%(created_at)s,
                %(updated_at)s,%(is_mock)s,%(facility_id)s,%(owner_id)s,%(service_category)s,%(priority)s,
                %(assignee_id)s,%(assignee)s,%(reporter_contact)s)''', values)
        for table in ('facilities', 'issues'):
            db.execute(f"SELECT setval(pg_get_serial_sequence('{table}','id'), (SELECT max(id) FROM {table}))")
    return True


if __name__ == '__main__':
    print('已导入当前教学工单快照' if seed_snapshot(Databases.from_environment()) else '业务库已有数据，保留现有记录')
