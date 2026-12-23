from collections import Counter
import base64
import binascii
from collections.abc import Iterator
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from psycopg.errors import ForeignKeyViolation
from psycopg.types.json import Jsonb

from . import spatial
from .db import DatabaseConnection, connection
from .auth import CurrentUser, AccountsDb
from .models import (
    CATEGORY_PATTERN,
    MAX_RECORD_ID,
    Facility,
    Issue,
    IssueCreate,
    IssuePatch,
    IssueStats,
    NearbyResult,
    Status,
)

router = APIRouter(prefix="/api")

NEXT_STATUS = {"unassigned": "pending", "pending": "processing", "processing": "resolved"}
STATUSES = ("unassigned", "pending", "processing", "resolved")
CategoryFilter = Annotated[str, Query(pattern=CATEGORY_PATTERN)]
IssueId = Annotated[int, Path(gt=0, le=MAX_RECORD_ID)]


def get_db(request: Request) -> Iterator[DatabaseConnection]:
    with connection(request.app.state.databases.business) as db:
        yield db


Database = Annotated[DatabaseConnection, Depends(get_db)]


def issue_by_id(db: DatabaseConnection, issue_id: int, *, for_update: bool = False) -> dict:
    query = "SELECT * FROM issues WHERE id = %s"
    if for_update:
        query += " FOR UPDATE"
    row = db.execute(query, (issue_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="工单不存在")
    return row


@router.get("/health", tags=["服务"])
def health(request: Request, db: Database) -> dict[str, str]:
    db.execute("SELECT 1 FROM issues LIMIT 1").fetchone()
    with connection(request.app.state.databases.accounts) as accounts_db:
        accounts_db.execute("SELECT 1 FROM accounts LIMIT 1").fetchone()
    return {"status": "ok"}


def photo_bytes(encoded):
    if encoded is None:
        return None
    try:
        jpeg = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error) as error:
        raise HTTPException(422, "现场照片格式错误") from error
    if not (4 <= len(jpeg) <= 1048576 and jpeg.startswith(b"\xff\xd8\xff") and jpeg.endswith(b"\xff\xd9")):
        raise HTTPException(422, "仅接受不超过 1 MB 的 JPEG 现场照片")
    return jpeg


def enrich_issue(db, row, spatial_available=None):
    row["has_photo"] = bool(db.execute("SELECT 1 FROM issue_photos WHERE issue_id=%s", (row["id"],)).fetchone())
    row["has_completion_photo"] = bool(db.execute("SELECT 1 FROM issue_completion_photos WHERE issue_id=%s", (row["id"],)).fetchone())
    if spatial_available is None:
        spatial_available = db.execute("SELECT to_regclass('campus_features') AS t").fetchone()["t"] is not None
    if spatial_available:
        from .location import locate
        row["location_context"] = locate(db, row["longitude"], row["latitude"])
    return row


@router.get("/issues", response_model=list[Issue], tags=["工单"])
def list_issues(db: Database, user: CurrentUser, status: Status | None = None, category: CategoryFilter | None = None,
                scope: Literal['assigned', 'reported'] = 'assigned'):
    conditions = []
    params = []
    if user['role'] != 'admin':
        conditions.append('owner_id = %s' if scope == 'reported' else 'assignee_id = %s')
        params.append(user['id'])
    if status is not None:
        conditions.append("status = %s")
        params.append(status)
    if category is not None:
        conditions.append("category = %s")
        params.append(category)

    where = " WHERE " + " AND ".join(conditions) if conditions else ""
    rows = db.execute("SELECT * FROM issues" + where + " ORDER BY id DESC", params)
    records = rows.fetchall()
    spatial_available = db.execute("SELECT to_regclass('campus_features') AS t").fetchone()["t"] is not None
    return [enrich_issue(db, row, spatial_available) for row in records]


@router.get('/workers', tags=['账户'])
def list_workers(user: CurrentUser, accounts: AccountsDb):
    if user['role'] != 'admin':
        raise HTTPException(403, '仅管理员可查看维修员名单')
    return accounts.execute("SELECT id, username FROM accounts WHERE role='user' ORDER BY username").fetchall()


@router.post("/issues", response_model=Issue, status_code=201, tags=["工单"])
def create_issue(payload: IssueCreate, db: Database, user: CurrentUser):
    try:
        with db.transaction():
            db.execute('SELECT pg_advisory_xact_lock(hashtext(%s))', (payload.category,))
            duplicates = spatial.find_nearby_postgis(db, payload.longitude, payload.latitude, 20, payload.category)
            if duplicates and not payload.duplicate_confirmed:
                raise HTTPException(409, {'code': 'duplicate_confirmation_required', 'count': len(duplicates)})
            jpeg = photo_bytes(payload.photo_jpeg)
            values = payload.model_dump(exclude={'duplicate_confirmed', 'photo_jpeg'})
            values['owner_id'] = user['id']
            from .repair import match_route
            if db.execute("SELECT to_regclass('campus_features') AS t").fetchone()['t'] is not None:
                recommendation=match_route(db,payload.longitude,payload.latitude,payload.service_category)
                if recommendation['decision']=='out_of_scope':
                    raise HTTPException(422,'请在已导入的校园服务边界内选择报修位置')
                values['recommendation'] = Jsonb(recommendation)
            else:
                values['recommendation'] = None
            row = db.execute(
                """
                INSERT INTO issues (
                    category, title, description, longitude, latitude, location_description,
                    source, is_mock, facility_id, owner_id, service_category, recommendation, priority, reporter_contact
                ) VALUES (
                    %(category)s, %(title)s, %(description)s, %(longitude)s, %(latitude)s,
                    %(location_description)s, %(source)s, %(is_mock)s, %(facility_id)s, %(owner_id)s, %(service_category)s, %(recommendation)s, %(priority)s, %(reporter_contact)s
                )
                RETURNING *
                """,
                values,
            ).fetchone()
            if jpeg is not None:
                db.execute("INSERT INTO issue_photos(issue_id,jpeg) VALUES(%s,%s)", (row["id"], jpeg))
            return enrich_issue(db, row)
    except ForeignKeyViolation as error:
        raise HTTPException(status_code=422, detail="关联设施不存在") from error


# 注册静态路径后再注册 /issues/{id}。
@router.get("/issues/nearby", response_model=NearbyResult, tags=["工单"])
def nearby_issues(
    db: Database,
    user: CurrentUser,
    lng: Annotated[float, Query(ge=-180, le=180, allow_inf_nan=False)],
    lat: Annotated[float, Query(ge=-90, le=90, allow_inf_nan=False)],
    category: CategoryFilter,
    radius: Annotated[float, Query(gt=0, allow_inf_nan=False)] = 20,
):
    matches = spatial.find_nearby_postgis(db, lng, lat, radius, category)
    visible_ids = {r['id'] for r in matches if can_view(r, user)}
    items = [
        {key: r[key] for key in ('id', 'category', 'status', 'distance_m')}
        for r in matches if r['id'] in visible_ids
    ]
    return {"items": items, "count": len(matches), "radius_m": radius}


@router.get("/issues/{id}", response_model=Issue, tags=["工单"])
def get_issue(id: IssueId, db: Database, user: CurrentUser):
    row = issue_by_id(db, id)
    check_owner(row, user)
    return enrich_issue(db, row)


@router.get("/issues/{id}/photo", tags=["工单"])
def get_issue_photo(id: IssueId, db: Database, user: CurrentUser):
    check_owner(issue_by_id(db, id), user)
    row = db.execute("SELECT jpeg FROM issue_photos WHERE issue_id=%s", (id,)).fetchone()
    if not row:
        raise HTTPException(404, "没有现场照片")
    return Response(content=bytes(row["jpeg"]), media_type="image/jpeg",
                    headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


@router.get('/issues/{id}/completion-photo', tags=['工单'])
def get_completion_photo(id: IssueId, db: Database, user: CurrentUser):
    check_owner(issue_by_id(db, id), user)
    row = db.execute('SELECT jpeg FROM issue_completion_photos WHERE issue_id=%s', (id,)).fetchone()
    if not row:
        raise HTTPException(404, '没有完工照片')
    return Response(content=bytes(row['jpeg']), media_type='image/jpeg', headers={'Cache-Control': 'private, no-store'})


def can_view(row, user):
    return user['role'] == 'admin' or user['id'] in (row['owner_id'], row['assignee_id'])


def check_owner(row, user):
    if not can_view(row, user):
        raise HTTPException(404, '工单不存在')


@router.patch("/issues/{id}", response_model=Issue, tags=["工单"])
def update_issue(id: IssueId, payload: IssuePatch, db: Database, user: CurrentUser, accounts: AccountsDb):
    values = payload.model_dump(exclude_unset=True)
    expected_status = values.pop('expected_status', None)
    try:
        with db.transaction():
            current = issue_by_id(db, id, for_update=True)
            check_owner(current, user)
            old_status = current["status"]
            if expected_status is not None and old_status != expected_status:
                raise HTTPException(409, '工单状态已发生变化，请刷新后重新操作')
            if user['role'] != 'admin':
                assigned = current['assignee_id'] == user['id'] and old_status in ('pending', 'processing')
                reporter = current['owner_id'] == user['id'] and old_status in ('unassigned', 'pending')
                allowed_fields = set()
                if assigned:
                    allowed_fields.update({'status', 'note', 'completion_photo_jpeg'})
                if reporter:
                    allowed_fields.update({'title', 'description', 'location_description'})
                if set(values) - allowed_fields:
                    raise HTTPException(403, '只能处理分配给自己的工单或修改本人尚未开工的上报')
            assignee_id = values.get('assignee_id', current['assignee_id'])
            if 'assignee_id' in values:
                if old_status in ('processing', 'resolved') and current['assignee_id'] is not None and assignee_id != current['assignee_id']:
                    raise HTTPException(409, '维修中或已完成的工单不能重新分配')
                worker = accounts.execute("SELECT username FROM accounts WHERE id=%s AND role='user'", (assignee_id,)).fetchone() if assignee_id else None
                if assignee_id and not worker:
                    raise HTTPException(422, '请选择有效的维修员账号')
                values['assignee'] = worker['username'] if worker else ''
            new_status = payload.status
            if new_status is None:
                # 待分配工单指定负责人后进入待处理；未开工可撤回分配。
                if old_status == "unassigned" and assignee_id:
                    new_status = "pending"
                elif old_status == "pending" and not assignee_id:
                    new_status = "unassigned"
                else:
                    new_status = old_status
            allowed = {old_status, NEXT_STATUS.get(old_status)}
            if old_status == "pending" and user['role'] == 'admin':
                allowed.add("unassigned")
            if new_status not in allowed:
                raise HTTPException(409, "请按待分配、待处理、处理中、已完成的顺序流转")
            if new_status == "unassigned" and assignee_id:
                raise HTTPException(409, "已分配负责人的工单应进入待处理")
            if new_status != "unassigned" and not assignee_id and (
                new_status != old_status or "assignee_id" in values or "status" in values
            ):
                raise HTTPException(409, "请先分配维修负责人，方可开始或完成维修")
            if new_status != old_status:
                values["status"] = new_status

            completion_jpeg = values.pop('completion_photo_jpeg', None)
            if completion_jpeg is not None and (old_status != 'processing' or new_status != 'resolved'):
                raise HTTPException(409, '请在提交完工时上传完工照片')
            if new_status == 'resolved' and old_status != 'resolved' and not values.get('note', current['note']).strip():
                raise HTTPException(422, '请填写维修结果')
            if completion_jpeg is not None:
                db.execute('INSERT INTO issue_completion_photos(issue_id,jpeg) VALUES(%s,%s) ON CONFLICT(issue_id) DO UPDATE SET jpeg=EXCLUDED.jpeg', (id, photo_bytes(completion_jpeg)))

            # 列名来自 IssuePatch 的字段定义，输入值通过参数绑定。
            assignments = ", ".join(f"{column} = %s" for column in values)
            row = db.execute(
                f"UPDATE issues SET {assignments}, updated_at = statement_timestamp() WHERE id = %s RETURNING *",
                (*values.values(), id),
            ).fetchone()
            return enrich_issue(db, row)
    except ForeignKeyViolation as error:
        raise HTTPException(status_code=422, detail="关联设施不存在") from error


@router.delete("/issues/{id}", status_code=204, tags=["工单"])
def delete_issue(id: IssueId, db: Database, user: CurrentUser) -> Response:
    with db.transaction():
        row = issue_by_id(db, id, for_update=True)
        check_owner(row, user)
        if user['role'] != 'admin':
            raise HTTPException(403, '仅管理员可删除工单')
        if not row["is_mock"]:
            raise HTTPException(status_code=403, detail="仅允许删除教学样本工单")
        db.execute("DELETE FROM issues WHERE id = %s", (id,))
    return Response(status_code=204)


@router.get("/building-name-supplements", tags=["建筑"])
def building_name_supplements(db: Database):
    return db.execute(
        "SELECT building_key, name, annotation_id FROM building_name_supplements ORDER BY building_key"
    ).fetchall()


@router.get("/facilities", response_model=list[Facility], tags=["设施"])
def list_facilities(db: Database, category: CategoryFilter | None = None):
    sql = "SELECT * FROM facilities"
    params = ()
    if category is not None:
        sql += " WHERE category = %s"
        params = (category,)
    return db.execute(sql + " ORDER BY id", params).fetchall()


@router.get("/stats/issues", response_model=IssueStats, tags=["统计"])
def issue_stats(db: Database, user: CurrentUser):
    by_status = {status: 0 for status in STATUSES}
    by_category = Counter()
    rows = db.execute(
        "SELECT status, category, COUNT(*) AS count FROM issues WHERE (%s OR assignee_id=%s) GROUP BY status, category",
        (user['role'] == 'admin', user['id']),
    )
    for row in rows:
        by_status[row["status"]] += row["count"]
        by_category[row["category"]] += row["count"]
    return {
        "total": sum(by_status.values()),
        "by_status": by_status,
        "by_category": dict(sorted(by_category.items())),
    }
