"""生成可复核的数据交接表，不修改原始空间文件。"""
import csv
import json
from pathlib import Path
from shapely.geometry import shape, Point, mapping

ROOT=Path(__file__).resolve().parent.parent
DATA=ROOT/'WebGis/data'; DOCS=ROOT/'docs'
def read(name): return json.loads((DATA/(name+'.geojson')).read_text(encoding='utf-8'))['features']
def table(name, headers, rows):
    with (DOCS/name).open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f);writer.writerow(headers);writer.writerows(rows)
layers={p.stem:json.loads(p.read_text(encoding='utf-8'))['features'] for p in DATA.glob('*.geojson')}
invalid=[(layer,index) for layer,rows in layers.items() for index,f in enumerate(rows) if not shape(f['geometry']).is_valid or shape(f['geometry']).is_empty]
assert not invalid, invalid
zones=read('zone_units'); boundary=read('detail_area')
points=[shape(f['geometry']).representative_point() for f in zones]+[Point(f['geometry']['coordinates'][0][0]) for f in boundary]+[Point(113.8,22.4),Point(114,23)]
table('空间联调18点.csv',['编号','经度_WGS84','纬度_WGS84','预期校内','预期统计单元'],[
    [i,p.x,p.y,any(shape(f['geometry']).covers(p) for f in boundary),'|'.join(f['properties']['unit_id'] for f in zones if shape(f['geometry']).covers(p))]
    for i,p in enumerate(points,1)])
table('功能分区核验表.csv',['单元编号','名称','几何状态','面积_m2','核验依据','物业责任范围'],[
    [f['properties']['unit_id'],f['properties']['name'],f['properties']['status'],f['properties']['area_m2'],'原实验数据与生成脚本；官方边界依据待 C 补充','未核实，不能等同功能分区'] for f in zones])
issues=[f for f in zones if f['properties']['status'] in ('review','unassigned')]
(DOCS/'分区空隙与待核图层.geojson').write_text(json.dumps({'type':'FeatureCollection','features':issues},ensure_ascii=False),encoding='utf-8')
report={'layers':{k:len(v) for k,v in layers.items()},'invalid_geometry_count':len(invalid),'sample_points':len(points)}
(DOCS/'空间数据检查.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(report,ensure_ascii=False))
