import os
import re
import io
import csv
import uuid
import jwt
import bcrypt
from pathlib import Path
from datetime import datetime, timezone, timedelta
from dotenv import load_dotenv
from fastapi import Request, HTTPException, Depends
from motor.motor_asyncio import AsyncIOMotorClient

load_dotenv(Path(__file__).parent / ".env")

client = AsyncIOMotorClient(os.environ["MONGO_URL"])
db = client[os.environ["DB_NAME"]]
JWT_SECRET = os.environ["JWT_SECRET"]
ACCESS_MINUTES = int(os.environ["ACCESS_TOKEN_MINUTES"])
REFRESH_DAYS = int(os.environ["REFRESH_TOKEN_DAYS"])
COOKIE_SECURE = os.environ["COOKIE_SECURE"].lower() == "true"

ROLES = ("admin", "mentor", "student")
OPEN_ALERT = ["new", "acknowledged", "intervention_planned", "monitoring"]
ACTIVE_INTERVENTION = ["planned", "in_progress", "follow_up_required"]
LEVEL_RANK = {"insufficient": -1, "low": 0, "moderate": 1, "high": 2, "critical": 3}

DEFAULT_RISK_CONFIG = {
    "weights": {"attendance": 30, "assessment": 30, "assignment": 20, "lms": 20},
    "bands": {"low": 29, "moderate": 59, "high": 79},
    "observation_days": 21,
    "baseline_days": 63,
    "min_samples": {"attendance": 4, "assessment": 2, "assignment": 2, "lms": 2},
    "min_signals": 2,
    "signal_threshold_pct": 10,
    "max_drop_pct": 40,
    "multi_signal_boost_pct": 10,
    "alert_min_level": "moderate",
    "suppress_duplicates": True,
    "cooldown_days": 14,
    "escalation_delta": 10,
}
DEFAULT_UNIVERSITY = {"name": "Northbridge University", "academic_year": "2026-27", "current_semester_id": None, "timezone": "UTC"}


def new_id():
    return str(uuid.uuid4())


def now_utc():
    return datetime.now(timezone.utc)


def now_iso():
    return now_utc().isoformat()


def today_str():
    return now_utc().date().isoformat()


def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode(), bcrypt.gensalt()).decode()


def verify_password(pw: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pw.encode(), hashed.encode())
    except ValueError:
        return False


def make_token(user_id: str, kind: str):
    exp = now_utc() + (timedelta(minutes=ACCESS_MINUTES) if kind == "access" else timedelta(days=REFRESH_DAYS))
    return jwt.encode({"sub": user_id, "type": kind, "exp": exp}, JWT_SECRET, algorithm="HS256")


def set_auth_cookies(response, user_id: str):
    opts = dict(httponly=True, secure=COOKIE_SECURE, samesite="none" if COOKIE_SECURE else "lax", path="/")
    response.set_cookie("access_token", make_token(user_id, "access"), max_age=ACCESS_MINUTES * 60, **opts)
    response.set_cookie("refresh_token", make_token(user_id, "refresh"), max_age=REFRESH_DAYS * 86400, **opts)


def clear_auth_cookies(response):
    for c in ("access_token", "refresh_token"):
        response.delete_cookie(c, path="/", secure=COOKIE_SECURE, samesite="none" if COOKIE_SECURE else "lax")


def decode_token(token: str, kind: str):
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        raise HTTPException(401, "Session expired")
    except jwt.InvalidTokenError:
        raise HTTPException(401, "Invalid session")
    if payload.get("type") != kind:
        raise HTTPException(401, "Invalid session")
    return payload


async def get_current_user(request: Request):
    token = request.cookies.get("access_token")
    auth = request.headers.get("Authorization", "")
    if not token and auth.startswith("Bearer "):
        token = auth[7:]
    if not token:
        raise HTTPException(401, "Not authenticated")
    payload = decode_token(token, "access")
    user = await db.users.find_one({"id": payload["sub"]}, {"_id": 0, "password_hash": 0})
    if not user or not user.get("active"):
        raise HTTPException(401, "Account inactive or not found")
    return user


def require_roles(*roles):
    async def dep(user=Depends(get_current_user)):
        if user["role"] not in roles:
            raise HTTPException(403, "You do not have permission for this action")
        return user
    return dep


def student_scope(user):
    if user["role"] == "admin":
        return {}
    if user["role"] == "mentor":
        return {"mentor_id": user.get("faculty_id") or "__none__"}
    return {"id": user.get("student_id") or "__none__"}


async def allowed_student_ids(user):
    if user["role"] == "admin":
        return None
    docs = await db.students.find(student_scope(user), {"_id": 0, "id": 1}).to_list(10000)
    return [d["id"] for d in docs]


async def ensure_student_access(user, student_id):
    ids = await allowed_student_ids(user)
    if ids is not None and student_id not in ids:
        raise HTTPException(403, "You are not authorised to access this student")


def scope_filter(query: dict, field: str, ids):
    if ids is None:
        return query
    if field in query and isinstance(query[field], str):
        if query[field] not in ids:
            query[field] = "__none__"
    else:
        query[field] = {"$in": ids}
    return query


async def paginate(coll, query, page=1, page_size=20, sort="created_at", order="desc", projection=None):
    page = max(int(page), 1)
    page_size = min(max(int(page_size), 1), 200)
    total = await db[coll].count_documents(query)
    proj = {"_id": 0, **(projection or {})}
    cur = db[coll].find(query, proj).sort(sort, -1 if order == "desc" else 1).skip((page - 1) * page_size).limit(page_size)
    items = await cur.to_list(page_size)
    return {"items": items, "total": total, "page": page, "page_size": page_size, "pages": max(1, -(-total // page_size))}


REF_MAP = {
    "student_id": ("students", "name"),
    "course_id": ("courses", "code"),
    "department_id": ("departments", "name"),
    "mentor_id": ("faculty", "name"),
    "assessment_id": ("assessments", "title"),
    "assignment_id": ("assignments", "title"),
    "semester_id": ("semesters", "name"),
}


async def enrich(items):
    for field, (coll, label) in REF_MAP.items():
        ids = list({i.get(field) for i in items if i.get(field)})
        if not ids:
            continue
        docs = await db[coll].find({"id": {"$in": ids}}, {"_id": 0, "id": 1, label: 1, "student_code": 1}).to_list(len(ids))
        m = {d["id"]: d for d in docs}
        base = field[:-3]
        for i in items:
            ref = m.get(i.get(field))
            if ref:
                i[f"{base}_name"] = ref.get(label)
                if field == "student_id":
                    i["student_code"] = ref.get("student_code")
    return items


SENSITIVE = {"password", "password_hash", "token", "refresh_token", "access_token"}


def diff_summary(old: dict, new: dict):
    changes = {}
    for k, v in new.items():
        if k in SENSITIVE or k in ("updated_at", "history"):
            continue
        if old.get(k) != v:
            changes[k] = {"from": old.get(k), "to": v}
    return changes


async def audit(user, action, resource_type, resource_id, summary, changes=None):
    await db.audit_logs.insert_one({
        "id": new_id(),
        "actor_id": user.get("id") if user else None,
        "actor_name": user.get("name") if user else "System",
        "actor_role": user.get("role") if user else "system",
        "action": action,
        "resource_type": resource_type,
        "resource_id": resource_id,
        "summary": summary,
        "changes": changes or {},
        "created_at": now_iso(),
    })


async def notify(user_id, title, message, link=None, ntype="info", key=None):
    if not user_id:
        return
    if key and await db.notifications.find_one({"user_id": user_id, "key": key}, {"_id": 1}):
        return
    await db.notifications.insert_one({
        "id": new_id(), "user_id": user_id, "title": title, "message": message, "link": link,
        "type": ntype, "key": key, "read": False, "created_at": now_iso(),
    })


async def notify_faculty(faculty_id, *args, **kwargs):
    if not faculty_id:
        return
    u = await db.users.find_one({"faculty_id": faculty_id}, {"_id": 0, "id": 1})
    if u:
        await notify(u["id"], *args, **kwargs)


async def notify_student(student_id, *args, **kwargs):
    u = await db.users.find_one({"student_id": student_id}, {"_id": 0, "id": 1})
    if u:
        await notify(u["id"], *args, **kwargs)


async def notify_admins(*args, **kwargs):
    async for u in db.users.find({"role": "admin", "active": True}, {"_id": 0, "id": 1}):
        await notify(u["id"], *args, **kwargs)


async def get_config():
    doc = await db.settings.find_one({"id": "risk_config"}, {"_id": 0}) or {}
    cfg = {**DEFAULT_RISK_CONFIG, **{k: v for k, v in doc.items() if k in DEFAULT_RISK_CONFIG}}
    return cfg


async def get_university():
    doc = await db.settings.find_one({"id": "university"}, {"_id": 0}) or {}
    return {**DEFAULT_UNIVERSITY, **{k: v for k, v in doc.items() if k in DEFAULT_UNIVERSITY}}


def to_csv(rows, columns):
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([c[1] for c in columns])
    for r in rows:
        out = []
        for key, _ in columns:
            v = r
            for part in key.split("."):
                v = v.get(part) if isinstance(v, dict) else None
            if isinstance(v, list):
                v = "; ".join(str(x) for x in v)
            val = "" if v is None else str(v)
            if val[:1] in ("=", "+", "-", "@") and not re.match(r"^-?\d", val):
                val = "'" + val
            out.append(val)
        w.writerow(out)
    return buf.getvalue()


def regex(s: str):
    return {"$regex": re.escape(s.strip()[:100]), "$options": "i"}


def week_start(d: str) -> str:
    dt = datetime.fromisoformat(d[:10]).date()
    return (dt - timedelta(days=dt.weekday())).isoformat()
