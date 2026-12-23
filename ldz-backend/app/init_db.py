import argparse

from .db import Databases, connection, initialize


def seed_demo(dsn: str) -> bool:
    with connection(dsn) as db, db.cursor() as cursor:
        inserted = db.execute("INSERT INTO seed_runs (name) VALUES ('demo-v1') ON CONFLICT DO NOTHING")
        if inserted.rowcount == 0:
            return False

        light = db.execute(
            """
            INSERT INTO facilities (name, category, longitude, latitude, source, is_mock)
            VALUES (%s, %s, %s, %s, %s, TRUE) RETURNING id
            """,
            ("教学演示路灯 A", "light", 113.9301, 22.5325, "课程示例点位"),
        ).fetchone()["id"]
        cursor.executemany(
            """
            INSERT INTO facilities (name, category, longitude, latitude, source, is_mock)
            VALUES (%s, %s, %s, %s, %s, TRUE)
            """,
            [
                ("教学演示道路点 B", "road", 113.9302, 22.5325, "课程示例点位"),
                ("教学演示公共座椅 C", "facility", 113.9306, 22.5325, "课程示例点位"),
            ],
        )

        cursor.executemany(
            """
            INSERT INTO issues (
                category, title, description, longitude, latitude, status, source,
                note, is_mock, facility_id, assignee
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, TRUE, %s, %s)
            """,
            [
                ("light", "路灯不亮", "晚上经过荔园文山湖酒店附近时，地图标记处的路灯没有亮，周围步道照明不足。麻烦检查灯具、电源及控制线路。", 113.9301, 22.53258, "unassigned", "student", "", light, ""),
                ("light", "路灯闪烁", "巡查至荔园文山湖酒店附近时，发现标记路灯反复闪烁，亮度时有时无。请检查灯具驱动及线路接头是否松动。", 113.9301, 22.53265, "processing", "inspection", "已登记", light, "照明维修组"),
                ("light", "远处路灯不亮", "荔园文山湖酒店附近较远一处步道路灯夜间不亮，同行其他路灯可提供照明，但这个位置明显偏暗，请现场排查。", 113.9301, 22.53285, "unassigned", "student", "", None, ""),
                ("light", "已修复路灯", "此前在荔园文山湖酒店附近发现一盏路灯故障，影响夜间步行照明，需要检查灯具和供电情况并恢复正常使用。", 113.9301, 22.53254, "resolved", "inspection", "已修复", light, "照明维修组"),
                ("road", "路面破损", "海青楼附近地图标记路段的路面有破损和不平整情况，步行、骑车经过时容易颠簸，请查看破损范围并修补。", 113.93013, 22.5325, "pending", "student", "", None, "道路维修组"),
            ],
        )
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description="初始化校园 WebGIS 的 PostgreSQL 业务库与账户库")
    parser.add_argument("--demo", action="store_true", help="导入一次课程模拟设施及工单")
    args = parser.parse_args()
    databases = Databases.from_environment()
    initialize(databases)
    print("业务库和账户库已就绪。")
    if args.demo:
        print("模拟数据已写入。" if seed_demo(databases.business) else "该业务库已导入过模拟数据。")


if __name__ == "__main__":
    main()
