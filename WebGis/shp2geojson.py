import argparse
import json
import math
from pathlib import Path

import shapefile
from shapely import make_valid, union_all
from shapely.geometry import shape, mapping

PROJECT = Path(__file__).resolve().parent
SRC = PROJECT.parent / "实验数据（深大）" / "粤海校区"
OUT = PROJECT / "data"
LAYERS = ["building_area", "detail_area", "road_area", "green_area", "water_area",
          "ann_point", "funct_area", "fct_attach_area", "fct_attach_line", "rd_attach_line"]

# ---------------- GCJ-02 -> WGS84 ----------------
A = 6378245.0
EE = 0.00669342162296594323


def _tlat(x, y):
    r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    r += (20.0 * math.sin(y * math.pi) + 40.0 * math.sin(y / 3.0 * math.pi)) * 2.0 / 3.0
    r += (160.0 * math.sin(y / 12.0 * math.pi) + 320.0 * math.sin(y * math.pi / 30.0)) * 2.0 / 3.0
    return r


def _tlng(x, y):
    r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    r += (20.0 * math.sin(x * math.pi) + 40.0 * math.sin(x / 3.0 * math.pi)) * 2.0 / 3.0
    r += (150.0 * math.sin(x / 12.0 * math.pi) + 300.0 * math.sin(x / 30.0 * math.pi)) * 2.0 / 3.0
    return r


def wgs2gcj(lng, lat):
    dlat = _tlat(lng - 105.0, lat - 35.0)
    dlng = _tlng(lng - 105.0, lat - 35.0)
    rad = lat / 180.0 * math.pi
    magic = 1 - EE * math.sin(rad) ** 2
    sq = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((A * (1 - EE)) / (magic * sq) * math.pi)
    dlng = (dlng * 180.0) / (A / sq * math.cos(rad) * math.pi)
    return lng + dlng, lat + dlat


def gcj2wgs(lng, lat):
    wlng, wlat = lng, lat
    for _ in range(5):
        glng, glat = wgs2gcj(wlng, wlat)
        if abs(glng - lng) < 1e-9 and abs(glat - lat) < 1e-9:
            break
        wlng += lng - glng
        wlat += lat - glat
    return wlng, wlat


def fix_coords(coords, rounded=True):
    if isinstance(coords[0], (int, float)):
        lng, lat = gcj2wgs(coords[0], coords[1])
        return [round(lng, 6), round(lat, 6)] if rounded else [lng, lat]
    return [fix_coords(c, rounded) for c in coords]


def polygon_parts(geom):
    if geom.geom_type == "Polygon":
        yield geom
    elif hasattr(geom, "geoms"):
        for part in geom.geoms:
            yield from polygon_parts(part)


def convert_geometry(raw):
    # 保留原有六位小数输出。若面退化，从源顶点重新转换，避免对已压扁的线或点造面。
    result = dict(raw, coordinates=fix_coords(raw["coordinates"]))
    geom = shape(result)
    if geom.is_valid and not geom.is_empty:
        return result
    if geom.geom_type not in ("Polygon", "MultiPolygon"):
        raise ValueError("非面几何无效，请核对源数据")
    full = shape(dict(raw, coordinates=fix_coords(raw["coordinates"], rounded=False)))
    if not full.is_valid:
        full = union_all(list(polygon_parts(make_valid(full))))
    if full.is_empty or not full.is_valid or full.geom_type not in ("Polygon", "MultiPolygon"):
        raise ValueError("无法恢复有效面，请核对源数据")
    return mapping(full)


def normalize_road_ids(features):
    # 源文件顺序固定时可重复生成。保留首个正数 ID，并记录原编号和源记录序号。
    next_id = max((f["properties"]["ID"] or 0 for f in features), default=0) + 1
    seen = set()
    for row, feature in enumerate(features, 1):
        props = feature["properties"]
        old = props["ID"]
        props.update(source_id=old, source_row=row)
        if not old or old < 0 or old in seen:
            props["ID"] = next_id
            next_id += 1
        seen.add(props["ID"])


def export_layer(name):
    features = []
    supplements = {}
    if name == "building_area":
        catalog = PROJECT.parent / "ldz-backend" / "app" / "building_name_supplements.json"
        supplements = json.loads(catalog.read_text(encoding="utf-8"))
    with shapefile.Reader(str(SRC / (name + ".shp")), encoding="utf-8") as reader:
        for item in reader.iterShapeRecords():
            geometry = convert_geometry(item.shape.__geo_interface__)
            props = item.record.as_dict()
            match = supplements.get(props.get("Only_ID"))
            if match:
                props["Name"] = match["name"]
                if match.get("source"):
                    props["name_source"] = match["source"]
                if match.get("annotation_id") is not None:
                    props["name_source_id"] = match["annotation_id"]
            features.append({
                "type": "Feature",
                "properties": props,
                "geometry": geometry,
            })

    if name == "rd_attach_line":
        normalize_road_ids(features)
    target = OUT / (name + ".geojson")
    target.write_text(json.dumps({"type": "FeatureCollection", "features": features},
                                 ensure_ascii=False), encoding="utf-8")
    print(name, len(features), "->", target.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="导出粤海校区图层；不指定图层名时导出全部。")
    parser.add_argument("layers", nargs="*", metavar="LAYER")
    parser.add_argument("--output", type=Path, default=OUT, help="试导出目录，避免覆盖现有图层")
    args = parser.parse_args()
    OUT = args.output
    for name in args.layers:
        if name not in LAYERS:
            parser.error("未知图层：" + name)
    OUT.mkdir(parents=True, exist_ok=True)
    for name in args.layers or LAYERS:
        export_layer(name)
