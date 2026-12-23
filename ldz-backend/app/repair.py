"""先提供有官方来源的服务指南兜底；责任片区未核实前不推定责任单位。"""
from fastapi import APIRouter, Query
from typing import Annotated
from .api import Database, CategoryFilter
from .location import Lng, Lat, locate

router=APIRouter(prefix='/api/repair-routes', tags=['报修渠道'])
GUIDE='https://hqb.szu.edu.cn/bxfw.htm'

def match_route(db, lng, lat, service_category, campus_code='yuehai'):
    context=locate(db,lng,lat)
    if not context['in_campus'] or campus_code not in ('yuehai', 'canghai'):
        return {'decision':'out_of_scope','items':[],'location':context,'reason':'目前仅有粤海／沧海校园边界数据，其他校区不得套用规则'}
    channel=db.execute("SELECT * FROM repair_channels WHERE code='official_guide' AND active").fetchone()
    if channel is None:
        return {'decision':'no_match','items':[],'location':context,'reason':'尚无已启用渠道'}
    # 功能分区不是物业责任片区；只返回指南入口，不虚构部门或受理电话。
    return {'decision':'fallback','location':context,'items':[{
        'name':channel['name'],'department_name':'后勤保障部官方服务指南',
        'online_url':channel['online_url'],'online_channel_note':'请打开官方服务指南核对所在楼宇及故障的受理渠道',
        'service_area':'功能分区已识别；物业责任范围需人工核实','source_url':GUIDE,
        'verification_status':'official_page_verified_scope_pending','is_mock':False}],
        'reason':'暂未建立已核实的责任片区规则，返回学校官方指南入口',
        'service_category':service_category,'is_dispatch':False}

@router.get('/match')
def match(db: Database, lng: Lng, lat: Lat, service_category: CategoryFilter,
          campus_code: Annotated[str,Query(pattern=r'^[a-z_]{1,30}$')]='yuehai'):
    return match_route(db,lng,lat,service_category,campus_code)
