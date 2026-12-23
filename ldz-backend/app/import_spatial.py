"""事务内重复导入全部网页图层；失败回滚，不修改源 GeoJSON。"""
import json
from pathlib import Path
from psycopg.types.json import Jsonb
from .db import Databases, connection

ROOT = Path(__file__).resolve().parents[2]

def import_layers(db):
    db.execute(Path(__file__).with_name('spatial_schema.sql').read_text(encoding='utf-8'))
    counts = {}
    for path in sorted((ROOT / 'WebGis/data').glob('*.geojson')):
        rows = json.loads(path.read_text(encoding='utf-8'))['features']
        keys = set()
        db.execute('DELETE FROM campus_features WHERE layer=%s', (path.stem,))
        for index, feature in enumerate(rows):
            p = feature['properties']
            key = str(p.get('Only_ID') or p.get('unit_id') or p.get('ID') or index + 1)
            if key in keys:
                raise ValueError(f'{path.name} 重复编号 {key}')
            keys.add(key)
            db.execute('INSERT INTO campus_features VALUES (%s,%s,%s,ST_SetSRID(ST_GeomFromGeoJSON(%s),4326))',
                       (path.stem, key, Jsonb(p), json.dumps(feature['geometry'])))
        counts[path.stem] = len(rows)
    return counts

if __name__ == '__main__':
    with connection(Databases.from_environment().business) as db:
        print(json.dumps(import_layers(db), ensure_ascii=False))
