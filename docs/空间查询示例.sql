-- 只读示例，EPSG:4326，经度在前；实际 API 使用参数绑定。
-- 校园边界与统计单元（包含边界）
WITH p AS (SELECT ST_SetSRID(ST_Point(113.9301,22.5325),4326) AS geom)
SELECT layer,feature_key,properties FROM campus_features,p
WHERE layer IN ('detail_area','zone_units') AND ST_Covers(campus_features.geom,p.geom);

-- 最近有名称的建筑，距离单位为米
WITH p AS (SELECT ST_SetSRID(ST_Point(113.9301,22.5325),4326)::geography AS geog)
SELECT feature_key,properties->>'Name' AS name,ST_Distance(geom::geography,p.geog) AS distance_m
FROM campus_features,p WHERE layer='building_area' AND coalesce(properties->>'Name','')<>''
ORDER BY geom::geography <-> p.geog LIMIT 1;

-- 20 米同类未解决工单；接口还必须叠加当前账号可见范围
WITH p AS (SELECT ST_SetSRID(ST_Point(113.9301,22.5325),4326)::geography AS geog)
SELECT id,ST_Distance(ST_SetSRID(ST_Point(longitude,latitude),4326)::geography,p.geog) AS distance_m
FROM issues,p WHERE category='light' AND status IN ('pending','processing')
AND ST_DWithin(ST_SetSRID(ST_Point(longitude,latitude),4326)::geography,p.geog,20);

-- 分区面积（公顷）；数量必须先按唯一工单编号归属，不能直接累加多区命中
SELECT feature_key,ST_Area(geom::geography)/10000 AS area_ha
FROM campus_features WHERE layer='zone_units';
