from dataclasses import dataclass, field
import json
import os
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict
from psycopg.rows import DictRow, dict_row

DatabaseConnection = psycopg.Connection[DictRow]


@dataclass(frozen=True)
class Databases:
    business: str = field(repr=False)
    accounts: str = field(repr=False)

    @classmethod
    def from_environment(cls) -> "Databases":
        business = os.getenv("CAMPUS_DB_DSN", "").strip()
        accounts = os.getenv("CAMPUS_ACCOUNTS_DSN", "").strip()
        if not business or not accounts:
            raise RuntimeError("请先设置 CAMPUS_DB_DSN 和 CAMPUS_ACCOUNTS_DSN")
        return cls(business, accounts)


def connection(dsn: str) -> DatabaseConnection:
    options = conninfo_to_dict(dsn).get("options", "")
    return psycopg.connect(
        dsn, row_factory=dict_row, connect_timeout=5, options=f"{options} -c timezone=UTC"
    )


def initialize(databases: Databases) -> None:
    for dsn, filename in (
        (databases.business, "schema.sql"),
        (databases.accounts, "accounts.sql"),
    ):
        schema = Path(__file__).with_name(filename).read_text(encoding="utf-8")
        with connection(dsn) as db:
            # 多个服务进程同时启动时，按数据库串行建表。
            db.execute("SELECT pg_advisory_xact_lock(328317, 1)")
            db.execute(schema)
            if filename == "schema.sql":
                catalog = Path(__file__).with_name("building_name_supplements.json")
                names = json.loads(catalog.read_text(encoding="utf-8"))
                with db.cursor() as cursor:
                    cursor.executemany(
                        "INSERT INTO building_name_supplements (building_key, name, annotation_id, source, verification_status) "
                        "VALUES (%s, %s, %s, %s, %s) ON CONFLICT (building_key) DO UPDATE SET "
                        "name=EXCLUDED.name, annotation_id=EXCLUDED.annotation_id, source=EXCLUDED.source, "
                        "verification_status=EXCLUDED.verification_status",
                        [(key, row["name"], row.get("annotation_id"), row.get("source") or "shapefile",
                          row.get("verification_status", "pending")) for key, row in names.items()],
                    )
    assign_demo_workers(databases)


def assign_demo_workers(databases: Databases) -> None:
    """将历史教学班组分配给演示账号，保留原始上报人和状态。"""
    with connection(databases.accounts) as accounts:
        workers = accounts.execute("SELECT id, username FROM accounts WHERE role='user' AND username IN ('demo_user_one','demo_user_two') ORDER BY username").fetchall()
    if not workers:
        return
    with connection(databases.business) as db:
        for index, worker in enumerate(workers):
            db.execute("""UPDATE issues SET assignee_id=%s, assignee=%s
                WHERE is_mock AND assignee_id IS NULL AND status IN ('pending','processing','resolved')
                AND mod(id,%s)=%s""", (worker['id'], worker['username'], len(workers), index))
