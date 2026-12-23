"""高德 Web服务代理；仅服务端环境变量保存 Key，输入输出统一 WGS84。"""
import os
import httpx
from fastapi import APIRouter, HTTPException, Query
from typing import Annotated
from .auth import CurrentUser
from .location import Lng, Lat
from .coordinates import wgs2gcj, gcj2wgs

router=APIRouter(prefix='/api/navigation', tags=['导航'])

async def call_amap(path, params):
    key=os.getenv('CAMPUS_AMAP_KEY')
    if not key:
        raise HTTPException(503, '尚未配置本人高德 Web服务 Key；本地地点搜索仍可使用')
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            response=await client.get('https://restapi.amap.com/v3/' + path, params={**params,'key':key})
            response.raise_for_status()
            data=response.json()
    except (httpx.HTTPError,ValueError):
        raise HTTPException(502,'高德服务暂不可用，请稍后重试') from None
    if data.get('status')!='1':
        raise HTTPException(502,'高德请求未成功，请检查服务端 Key 的权限和配额')
    return data

@router.get('/walking')
async def walking(user: CurrentUser, origin_lng: Lng, origin_lat: Lat, destination_lng: Lng, destination_lat: Lat):
    a=wgs2gcj(origin_lng,origin_lat); b=wgs2gcj(destination_lng,destination_lat)
    data=await call_amap('direction/walking',{'origin':f'{a[0]:.6f},{a[1]:.6f}','destination':f'{b[0]:.6f},{b[1]:.6f}'})
    paths=data.get('route',{}).get('paths',[])
    if not paths: raise HTTPException(404,'未找到可用步行路线')
    path=paths[0]; coordinates=[]
    try:
        for step in path.get('steps',[]):
            for pair in step.get('polyline','').split(';'):
                if pair: coordinates.append(list(gcj2wgs(*map(float,pair.split(',')))))
        if len(coordinates)<2: raise ValueError()
        return {'crs':'EPSG:4326','coordinates':coordinates,'distance_m':float(path['distance']),
                'duration_seconds':float(path['duration']),'provider':'高德地图','note':'路线以高德当前步行数据为准，校园通行限制需现场核实'}
    except (ValueError,TypeError,KeyError):
        raise HTTPException(502,'路线返回数据不完整') from None

@router.get('/places')
async def places(user: CurrentUser, keywords: Annotated[str,Query(min_length=1,max_length=80)]):
    data=await call_amap('place/text',{'keywords':keywords,'city':'深圳','citylimit':'true','offset':10})
    result=[]
    for item in data.get('pois',[]):
        try: point=list(gcj2wgs(*map(float,item['location'].split(','))))
        except (ValueError,KeyError,TypeError): continue
        result.append({'name':item['name'],'coordinates':point,'id':item['id']})
    return {'items':result,'crs':'EPSG:4326','provider':'高德地图'}
