"""点面判定：边界包含，多区命中仅记入一次待核。"""
from fastapi import APIRouter, HTTPException, Query
from typing import Annotated
from .api import Database

router = APIRouter(prefix='/api/spatial', tags=['空间'])
Lng = Annotated[float, Query(ge=-180, le=180, allow_inf_nan=False)]
Lat = Annotated[float, Query(ge=-90, le=90, allow_inf_nan=False)]

def locate(db, lng, lat):
    if db.execute("SELECT to_regclass('campus_features') AS t").fetchone()['t'] is None:
        raise HTTPException(503, '空间图层尚未导入，请运行空间入库命令')
    matches = db.execute('''SELECT layer, feature_key, properties FROM campus_features
        WHERE layer IN ('detail_area','zone_units')
        AND ST_Covers(geom, ST_SetSRID(ST_Point(%s,%s),4326)) ORDER BY feature_key''', (lng, lat)).fetchall()
    campus = [r for r in matches if r['layer'] == 'detail_area']
    zones = [r for r in matches if r['layer'] == 'zone_units']
    status = 'outside' if not campus else 'unassigned'
    unit = 'OUTSIDE' if not campus else 'U0'
    if campus and zones:
        if len(zones) > 1 or any(r['properties'].get('status') == 'review' for r in zones):
            status, unit = 'review', 'REVIEW'
        else:
            status = zones[0]['properties'].get('status', 'assigned')
            unit = zones[0]['feature_key']
    nearest = None
    if campus:
        nearest = db.execute('''SELECT feature_key, properties->>'Name' AS name,
            ST_Distance(geom::geography,ST_SetSRID(ST_Point(%s,%s),4326)::geography) AS distance_m
            FROM campus_features WHERE layer='building_area' AND coalesce(properties->>'Name','')<>''
            ORDER BY geom::geography <-> ST_SetSRID(ST_Point(%s,%s),4326)::geography LIMIT 1''',
            (lng, lat, lng, lat)).fetchone()
    return {'crs': 'EPSG:4326', 'longitude': lng, 'latitude': lat, 'in_campus': bool(campus),
            'campus_code': 'yuehai' if campus else None, 'zone_status': status, 'unit_id': unit,
            'zones': [{'unit_id': r['feature_key'], **r['properties']} for r in zones], 'nearest_building': nearest}

@router.get('/location')
def location(db: Database, lng: Lng, lat: Lat):
    return locate(db, lng, lat)
