import json
from pathlib import Path
from shapely.geometry import shape, Point
from pyproj import Geod
import test_api
from app.db import connection
from app.import_spatial import import_layers

class SpatialTests(test_api.ApiTests):
    def import_and_point(self):
        with connection(self.databases.business) as db:
            import_layers(db)
            return db.execute("SELECT ST_X(ST_PointOnSurface(geom)) AS x,ST_Y(ST_PointOnSurface(geom)) AS y FROM campus_features WHERE layer='zone_units' AND properties->>'status'='assigned' LIMIT 1").fetchone()

    async def test_beijing_month_and_empty_months(self):
        point=self.import_and_point()
        a=await self.create_issue(longitude=point['x'],latitude=point['y'])
        b=await self.create_issue(longitude=point['x'],latitude=point['y'])
        with connection(self.databases.business) as db:
            db.execute("UPDATE issues SET created_at='2026-08-31T16:15:00Z' WHERE id=%s",(a['id'],))
            db.execute("UPDATE issues SET created_at='2026-09-30T16:15:00Z' WHERE id=%s",(b['id'],))
        params={'start':'2026-09-01T00:00:00+08:00','end':'2026-10-01T00:00:00+08:00'}
        timeline=await self.client.get('/api/statistics/timeline',params=params)
        self.assertEqual(timeline.status_code,200,timeline.text)
        self.assertEqual(timeline.json()['items'],[{'month':'2026-09','new_count':1,'cumulative_count':1}])
        self.assertEqual(timeline.json()['timezone'],'Asia/Shanghai')
        self.assertEqual((await self.client.get('/api/statistics/zones',params=params)).json()['total'],1)
        empty=await self.client.get('/api/statistics/timeline',params={'start':'2026-11-01T00:00:00+08:00','end':'2027-01-01T00:00:00+08:00'})
        self.assertEqual([i['month'] for i in empty.json()['items']],['2026-11','2026-12'])
        self.assertTrue(all(i['new_count']==0 for i in empty.json()['items']))

    async def test_other_categories_and_batched_queries(self):
        from app.statistics import filtered
        point=self.import_and_point()
        for category in ('water_leak','facility','light'):
            await self.create_issue(category=category,longitude=point['x'],latitude=point['y'])
        result=await self.client.get('/api/statistics/zones?category=other')
        self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(result.json()['total'],1)
        class CountingDb:
            def __init__(self, db): self.db=db; self.calls=0
            def execute(self,*args,**kwargs): self.calls+=1;return self.db.execute(*args,**kwargs)
        with connection(self.databases.business) as db:
            counter=CountingDb(db)
            rows=filtered(counter,{'role':'admin','id':0},None,None,None,None)
            self.assertEqual(len(rows),3)
            self.assertLessEqual(counter.calls,3)

    async def test_shared_boundary_counted_once_as_review(self):
        from psycopg.types.json import Jsonb
        point=self.import_and_point()
        with connection(self.databases.business) as db:
            for key,bounds in [('TEST_LEFT',(point['x']-.0001,point['y']-.0001,point['x'],point['y']+.0001)),('TEST_RIGHT',(point['x'],point['y']-.0001,point['x']+.0001,point['y']+.0001))]:
                db.execute("INSERT INTO campus_features VALUES('zone_units',%s,%s,ST_MakeEnvelope(%s,%s,%s,%s,4326))",(key,Jsonb({'status':'assigned','name':key}),*bounds))
        await self.create_issue(longitude=point['x'],latitude=point['y'])
        result=(await self.client.get('/api/statistics/zones')).json()
        self.assertEqual(result['total'],1)
        self.assertEqual(sum(i['count'] for i in result['items']),1)
        self.assertEqual(next(i['count'] for i in result['items'] if i['unit_id']=='REVIEW'),1)

    async def test_repeatable_72_samples(self):
        from app.seed_analysis import seed_samples
        credentials={'username':'demo_user_one','password':'test-only-password!'}
        await self.client.post('/api/auth/register',json=credentials)
        self.assertTrue(seed_samples(self.databases))
        self.assertFalse(seed_samples(self.databases))
        self.assertEqual((await self.client.get('/api/stats/issues')).json()['total'],72)

    async def test_spatial_18_points_and_repeat_import(self):
        with connection(self.databases.business) as db:
            first=import_layers(db); second=import_layers(db)
            self.assertEqual(first,second)
        root=Path(__file__).resolve().parents[2] / 'WebGis/data'
        zones=json.loads((root/'zone_units.geojson').read_text(encoding='utf-8'))['features']
        boundaries=json.loads((root/'detail_area.geojson').read_text(encoding='utf-8'))['features']
        points=[shape(f['geometry']).representative_point() for f in zones]
        points += [Point(f['geometry']['coordinates'][0][0]) for f in boundaries]
        points += [Point(113.8,22.4),Point(114,23)]
        self.assertEqual(len(points),18)
        for point in points:
            response=await self.client.get('/api/spatial/location',params={'lng':point.x,'lat':point.y})
            self.assertEqual(response.status_code,200,response.text)
            actual=response.json()
            inside=any(shape(f['geometry']).covers(point) for f in boundaries)
            matches=sorted(f['properties']['unit_id'] for f in zones if shape(f['geometry']).covers(point))
            self.assertEqual(actual['in_campus'],inside)
            self.assertEqual(sorted(f['unit_id'] for f in actual['zones']),matches)
        bad=await self.client.get('/api/spatial/location?lng=181&lat=22')
        self.assertEqual(bad.status_code,422)
        outside=await self.client.post('/api/issues',json=self.issue_data(longitude=113.8,latitude=22.4))
        self.assertEqual(outside.status_code,422)

    async def test_postgis_distance_and_statistics_consistency(self):
        with connection(self.databases.business) as db:
            import_layers(db)
            point=db.execute("SELECT ST_X(ST_PointOnSurface(geom)) AS x,ST_Y(ST_PointOnSurface(geom)) AS y FROM campus_features WHERE layer='zone_units' AND properties->>'status'='assigned' LIMIT 1").fetchone()
            if point is None:
                point=db.execute("SELECT ST_X(ST_PointOnSurface(geom)) AS x,ST_Y(ST_PointOnSurface(geom)) AS y FROM campus_features WHERE layer='zone_units' AND feature_key<>'U0' LIMIT 1").fetchone()
            geod=Geod(ellps='WGS84')
            for distance in (19.99,20,20.01):
                x,y,_=geod.fwd(point['x'],point['y'],0,distance)
                measured=db.execute('SELECT ST_Distance(ST_SetSRID(ST_Point(%s,%s),4326)::geography,ST_SetSRID(ST_Point(%s,%s),4326)::geography) AS d',(point['x'],point['y'],x,y)).fetchone()['d']
                self.assertAlmostEqual(measured,distance,places=5)
        for _ in range(3): await self.create_issue(longitude=point['x'],latitude=point['y'])
        zones=(await self.client.get('/api/statistics/zones')).json()
        heat=(await self.client.get('/api/statistics/heatmap')).json()
        timeline=(await self.client.get('/api/statistics/timeline')).json()
        self.assertEqual(zones['total'],3)
        self.assertEqual(sum(item['count'] for item in zones['items']),3)
        self.assertEqual(heat['total'],3)
        self.assertEqual(sum(item['new_count'] for item in timeline['items']),3)
        guide=(await self.client.get('/api/repair-routes/match',params={'lng':point['x'],'lat':point['y'],'service_category':'campus_lighting'})).json()
        self.assertEqual(guide['decision'],'fallback')
        self.assertFalse(guide['is_dispatch'])

def load_tests(loader, tests, pattern):
    import unittest
    return unittest.TestSuite(SpatialTests(name) for name in ('test_spatial_18_points_and_repeat_import','test_postgis_distance_and_statistics_consistency','test_repeatable_72_samples','test_beijing_month_and_empty_months','test_other_categories_and_batched_queries','test_shared_boundary_counted_once_as_review'))
