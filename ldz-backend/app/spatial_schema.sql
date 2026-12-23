-- WGS84 经度/纬度；geometry 用于点面关系，geography 用于米制距离和面积。
CREATE TABLE IF NOT EXISTS campus_features (
    layer TEXT NOT NULL,
    feature_key TEXT NOT NULL,
    properties JSONB NOT NULL,
    geom geometry(Geometry, 4326) NOT NULL,
    PRIMARY KEY (layer, feature_key),
    CHECK (ST_IsValid(geom) AND NOT ST_IsEmpty(geom))
);
CREATE INDEX IF NOT EXISTS campus_features_geom_gist ON campus_features USING gist(geom);
CREATE INDEX IF NOT EXISTS campus_features_geog_gist ON campus_features USING gist((geom::geography));
