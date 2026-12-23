from datetime import datetime, timedelta
from collections import Counter
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException
from .api import Database, CategoryFilter
from .auth import CurrentUser
from .models import Status

router = APIRouter(prefix='/api/statistics', tags=['空间统计'])
CAMPUS_TIMEZONE = ZoneInfo('Asia/Shanghai')


def filtered(db, user, category, status, start, end):
    if user['role'] != 'admin':
        raise HTTPException(403, '空间分析仅管理员可访问')
    if (start and start.tzinfo is None) or (end and end.tzinfo is None):
        raise HTTPException(422, '时间必须包含时区')
    if start and end and start >= end:
        raise HTTPException(422, '开始时间必须早于结束时间')
    if db.execute("SELECT to_regclass('campus_features') AS t").fetchone()['t'] is None:
        raise HTTPException(503, '空间图层尚未导入')
    # 一次查询完成全部工单的空间归属，避免逐条查询最近建筑等无关信息。
    return db.execute('''
        SELECT i.*, EXISTS (
            SELECT 1 FROM campus_features c WHERE c.layer='detail_area' AND ST_Covers(c.geom,p.geom)
        ) AS in_campus,
        CASE WHEN z.hits>1 OR z.review THEN 'REVIEW' ELSE coalesce(z.unit_id,'U0') END AS stat_unit
        FROM issues i
        CROSS JOIN LATERAL (SELECT ST_SetSRID(ST_Point(i.longitude,i.latitude),4326) AS geom) p
        LEFT JOIN LATERAL (
            SELECT count(*) AS hits,min(feature_key) AS unit_id,
                   coalesce(bool_or(properties->>'status'='review'),false) AS review
            FROM campus_features WHERE layer='zone_units' AND ST_Covers(geom,p.geom)
        ) z ON true
        WHERE (%s OR owner_id=%s)
          AND (%s::text IS NULL OR (
                CASE WHEN service_category NOT IN ('facility','light','road','other') THEN service_category
                     WHEN category NOT IN ('light','road','facility') THEN 'other'
                     WHEN service_category='other' THEN 'other'
                     WHEN category='light' THEN 'campus_lighting'
                     WHEN category='road' THEN 'campus_road'
                     ELSE 'public_facility' END
              ) = %s)
          AND (%s::text IS NULL OR status=%s)
          AND (%s::timestamptz IS NULL OR created_at>=%s)
          AND (%s::timestamptz IS NULL OR created_at<%s)
        ORDER BY id''', (
            user['role']=='admin',user['id'],category,category,status,status,start,start,end,end
        )).fetchall()


@router.get('/zones')
def zones(db: Database, user: CurrentUser, category: CategoryFilter | None=None,
          status: Status | None=None, start: datetime | None=None, end: datetime | None=None):
    rows = filtered(db,user,category,status,start,end)
    counts = Counter(r['stat_unit'] for r in rows if r['in_campus'])
    outside = sum(not r['in_campus'] for r in rows)
    units = db.execute("SELECT feature_key AS unit_id, properties->>'name' AS name, properties->>'status' AS status, ST_Area(geom::geography)/10000 AS area_ha FROM campus_features WHERE layer='zone_units' ORDER BY feature_key").fetchall()
    for unit in units:
        unit['count'] = counts[unit['unit_id']]
        unit['density_per_ha'] = unit['count']/unit['area_ha'] if unit['area_ha']>0 else None
    if counts['REVIEW']:
        units.append({'unit_id':'REVIEW','name':'归属待核','status':'review',
                      'area_ha':None,'count':counts['REVIEW'],'density_per_ha':None})
    return {'items':units,'total':sum(counts.values()),'outside_count':outside,
            'visible_total':len(rows),'crs':'EPSG:4326'}


@router.get('/heatmap')
def heatmap(db: Database, user: CurrentUser, category: CategoryFilter | None=None,
            status: Status | None=None, start: datetime | None=None, end: datetime | None=None):
    rows = filtered(db,user,category,status,start,end)
    items = [{'id':r['id'],'longitude':r['longitude'],'latitude':r['latitude'],'weight':1}
             for r in rows if r['in_campus']]
    return {'items':items,'total':len(items),'crs':'EPSG:4326'}


@router.get('/timeline')
def timeline(db: Database, user: CurrentUser, category: CategoryFilter | None=None,
             status: Status | None=None, start: datetime | None=None, end: datetime | None=None):
    rows = filtered(db,user,category,status,start,end)
    counts = Counter(r['created_at'].astimezone(CAMPUS_TIMEZONE).strftime('%Y-%m')
                     for r in rows if r['in_campus'])
    cumulative = 0
    items = []
    if counts or (start and end):
        first = start.astimezone(CAMPUS_TIMEZONE).strftime('%Y-%m') if start else min(counts)
        last = (end-timedelta(microseconds=1)).astimezone(CAMPUS_TIMEZONE).strftime('%Y-%m') if end else max(counts)
        year,month = map(int,first.split('-'))
        last_year,last_month = map(int,last.split('-'))
        if (last_year-year)*12+last_month-month >= 240:
            raise HTTPException(422, '请将统计时间范围限制在 20 年以内')
        while f'{year:04d}-{month:02d}' <= last:
            key = f'{year:04d}-{month:02d}'
            cumulative += counts[key]
            items.append({'month':key,'new_count':counts[key],'cumulative_count':cumulative})
            year,month = (year+1,1) if month==12 else (year,month+1)
    return {'items':items,'timezone':'Asia/Shanghai',
            'note':'按创建时间回放；状态是当前状态，不代表历史处置状态'}
