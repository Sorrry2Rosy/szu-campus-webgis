from collections.abc import Iterable
from typing import TypedDict

from pyproj import Geod

WGS84 = Geod(ellps="WGS84")


class Candidate(TypedDict):
    id: int
    category: str
    status: str
    longitude: float
    latitude: float


def find_nearby_postgis(db, longitude: float, latitude: float, radius_m: float, category: str) -> list[dict]:
    """PostGIS geography 球面米制距离查重；ST_DWithin 使用 issues 上的 GiST 表达式索引。"""
    rows = db.execute(
        """
        SELECT id, category, status, longitude, latitude, owner_id, assignee_id,
               ST_Distance(
                   ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography,
                   ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography
               ) AS distance_m
        FROM issues
        WHERE category = %s
          AND status IN ('unassigned', 'pending', 'processing')
          AND ST_DWithin(
              ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography,
              ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
              %s
          )
        ORDER BY distance_m, id
        """,
        (longitude, latitude, category, longitude, latitude, radius_m),
    )
    return [
        {
            "id": row["id"],
            "category": row["category"],
            "status": row["status"],
            "owner_id": row["owner_id"],
            "assignee_id": row["assignee_id"],
            "distance_m": round(float(row["distance_m"]), 2),
        }
        for row in rows.fetchall()
    ]


def find_nearby(
    longitude: float,
    latitude: float,
    radius_m: float,
    candidates: Iterable[Candidate],
) -> list[dict]:
    """接收已按类别和未解决状态筛选的工单，返回按距离升序排列的匹配。"""
    matches = []
    for candidate in candidates:
        _, _, distance = WGS84.inv(
            longitude, latitude, candidate["longitude"], candidate["latitude"]
        )
        # 纳米级容差处理浮点计算恰好落在阈值的情况。
        if distance <= radius_m + 1e-8:
            matches.append((distance, candidate))

    matches.sort(key=lambda match: (match[0], match[1]["id"]))
    return [
        {
            "id": candidate["id"],
            "category": candidate["category"],
            "status": candidate["status"],
            "distance_m": round(distance, 2),
        }
        for distance, candidate in matches
    ]
