"""按 Only_ID 保存网页中已有的补充名称；不推断或新编名称。"""
import csv
import json
from shapely.geometry import shape
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
web = ROOT / 'WebGis'
features = json.loads((web / 'data/building_area.geojson').read_text(encoding='utf-8'))['features']
catalog = ROOT / 'ldz-backend/app/building_name_supplements.json'
names = json.loads(catalog.read_text(encoding='utf-8'))
for feature in features:
    props = feature['properties']
    if not props.get('Name'):
        continue
    key = props['Only_ID']
    row = dict(names.get(key, {}))
    if row and row['name'] != props['Name']:
        row.setdefault('previous_name', row['name'])
    row.update(name=props['Name'], source=props.get('name_source'),
               verification_status='pending', evidence='保留现有网页人工补充；官方来源待 C 核实')
    names[key] = row
catalog.write_text(json.dumps(names, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
target = ROOT / 'docs/建筑名称核验表.csv'
with target.open('w', encoding='utf-8-sig', newline='') as stream:
    writer = csv.writer(stream)
    writer.writerow(['Only_ID', '名称', '来源', '核实状态', '核实日期', '证据链接', '代表点经度_WGS84', '代表点纬度_WGS84'])
    for feature in features:
        p = feature['properties']
        if not p.get('Name') or p.get('name_source') == 'manual_verify_2026':
            point=shape(feature['geometry']).representative_point()
            writer.writerow([p['Only_ID'], p.get('Name', ''), p.get('name_source', ''), '待核实', '', '',point.x,point.y])
print(json.dumps({'buildings': len(features), 'named': sum(bool(f['properties'].get('Name')) for f in features),
                  'supplements': len(names)}, ensure_ascii=False))
