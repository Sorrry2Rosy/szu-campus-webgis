import unittest
from unittest.mock import patch, AsyncMock
from fastapi import HTTPException
from app.amap import walking, call_amap
from app.coordinates import wgs2gcj,gcj2wgs

class NavigationTests(unittest.IsolatedAsyncioTestCase):
    async def test_roundtrip_and_mock_walking(self):
        point=(113.93,22.53)
        result=gcj2wgs(*wgs2gcj(*point))
        for a,b in zip(point,result): self.assertAlmostEqual(a,b,places=7)
        fixture={'status':'1','route':{'paths':[{'distance':'904','duration':'780','steps':[{'polyline':'113.935,22.532;113.936,22.533'}]}]}}
        with patch('app.amap.call_amap',new=AsyncMock(return_value=fixture)):
            route=await walking({},*point,113.931,22.531)
            self.assertEqual(route['distance_m'],904)
            self.assertEqual(route['crs'],'EPSG:4326')
            self.assertEqual(len(route['coordinates']),2)
        with patch('app.amap.call_amap',new=AsyncMock(return_value={'route':{'paths':[]}})):
            with self.assertRaises(HTTPException) as error: await walking({},*point,113.931,22.531)
            self.assertEqual(error.exception.status_code,404)
    async def test_missing_key(self):
        with patch.dict('os.environ',{},clear=True):
            with self.assertRaises(HTTPException) as error: await call_amap('direction/walking',{})
            self.assertEqual(error.exception.status_code,503)
