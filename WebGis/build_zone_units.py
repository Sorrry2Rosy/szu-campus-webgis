"""从校界和功能区生成统计单元，保留归属不明确的区域。"""
from collections import defaultdict
from pathlib import Path
import json
from pyproj import Transformer
from shapely import polygonize, union_all
from shapely.geometry import mapping, shape
from shapely import transform

DATA = Path(__file__).resolve().parent / "data"
PROJ = Transformer.from_crs(4326, 32649, always_xy=True)


BACK = Transformer.from_crs(32649, 4326, always_xy=True)


def read_layer(name):
    path = DATA / (name + ".geojson")
    return [(f["properties"], transform(shape(f["geometry"]), PROJ.transform, interleaved=False))
            for f in json.loads(path.read_text(encoding="utf-8"))["features"]]


def build():
    campus = union_all([g for _, g in read_layer("detail_area")])
    zones = read_layer("funct_area")
    names = {p["ID"]: p["Name"] for p, _ in zones}
    if len(names) != len(zones) or not campus.is_valid or any(not g.is_valid for _, g in zones):
        raise ValueError("请先核对分区编号、校界与分区几何")
    # 在统一的米制投影中共享节点。每个最小面内部的分区归属一致。
    network = union_all([campus.boundary] + [g.boundary for _, g in zones])
    groups = defaultdict(list)
    for cell in polygonize([network]).geoms:
        point = cell.representative_point()
        if campus.covers(point):
            ids = tuple(sorted(p["ID"] for p, g in zones if g.covers(point)))
            groups[ids].append(cell)
    features, parts = [], []
    for ids, cells in sorted(groups.items()):
        geom = union_all(cells)
        if geom.is_empty or not geom.is_valid:
            raise ValueError(f"分区 {ids} 几何异常")
        key = "-".join(map(str, ids))
        if len(ids) == 1:
            code, label, state = "Z" + key, names[ids[0]], "assigned"
        elif ids:
            code, label, state = "R" + key, "归属待核", "review"
        else:
            code, label, state = "U0", "公共服务与开放空间", "unassigned"
        props = dict(unit_id=code, status=state, name=label, source_ids=key,
                     zone_id=ids[0] if len(ids) == 1 else None, area_m2=round(geom.area, 4))
        features.append(dict(type="Feature", properties=props, geometry=mapping(transform(geom, BACK.transform, interleaved=False))))
        parts.append(geom)
    merged = union_all(parts)
    # 比较面积和与并集，检查重复计数。容差单位为平方米。
    if abs(sum(g.area for g in parts) - merged.area) > 0.01 or merged.symmetric_difference(campus).area > 0.01:
        raise ValueError("统计单元存在面积重叠或与校园范围不一致")
    return dict(type="FeatureCollection", features=features)


if __name__ == "__main__":
    data = build()
    output = DATA / "zone_units.geojson"
    output.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    print(output.name, len(data["features"]))

