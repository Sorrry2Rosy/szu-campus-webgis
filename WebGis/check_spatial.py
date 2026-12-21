"""只读检查导出的校园 GeoJSON，失败时返回非零退出码。"""
import json
from pathlib import Path
from itertools import combinations
from shapely import union_all
from shapely.geometry import shape
from build_zone_units import read_layer, build
from shp2geojson import LAYERS

DATA = Path(__file__).resolve().parent / "data"


def load(name):
    return json.loads((DATA / (name + ".geojson")).read_text(encoding="utf-8"))["features"]


def check():
    total = 0
    for name in LAYERS:
        features = load(name)
        ids = set()
        for row, f in enumerate(features, 1):
            g, p = shape(f["geometry"]), f["properties"]
            if not g.is_valid or g.is_empty or p["ID"] is None or p["ID"] in ids:
                raise ValueError(f"{name} 第 {row} 条几何或编号异常")
            ids.add(p["ID"])
            if name == "rd_attach_line" and (p["source_row"] != row or "source_id" not in p or p["ID"] <= 0):
                raise ValueError(f"道路附属线第 {row} 条缺少可追溯编号")
        total += len(features)
    units = read_layer("zone_units")
    if any(g.is_empty or not g.is_valid for _, g in units):
        raise ValueError("无效统计单元")
    if any((a & b).area > 1e-6 for (_, a), (_, b) in combinations(units, 2)):
        raise ValueError("统计单元重叠")
    campus = union_all([g for _, g in read_layer("detail_area")])
    difference = campus.symmetric_difference(union_all([g for _, g in units])).area
    if difference > 0.01:
        raise ValueError(f"校界差异 {difference} 平方米")
    expected = {f["properties"]["unit_id"]: f for f in build()["features"]}
    if len(units) != len(expected) or len({p["unit_id"] for p, _ in units}) != len(units):
        raise ValueError("统计单元数或编号异常")
    for f in load("zone_units"):
        p = f["properties"]
        ref = expected[p["unit_id"]]
        if p != ref["properties"] or not shape(f["geometry"]).equals_exact(
                shape(ref["geometry"]), 1e-10, normalize=True):
            raise ValueError("统计单元与源数据不一致，请重新生成")
    print(f"通过：{total} 个源要素，{len(units)} 个统计单元，校界差异 {difference:.7f} 平方米")


if __name__ == "__main__":
    check()
