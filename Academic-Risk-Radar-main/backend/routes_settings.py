from typing import Optional, Literal, Dict
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, model_validator
from core import (db, require_roles, get_config, get_university, audit, diff_summary, paginate, regex, now_iso)
from routes_auth import issue_reset, app_origin
import risk_engine

router = APIRouter()


class Weights(BaseModel):
    attendance: int = Field(ge=0, le=100)
    assessment: int = Field(ge=0, le=100)
    assignment: int = Field(ge=0, le=100)
    lms: int = Field(ge=0, le=100)


class Bands(BaseModel):
    low: int = Field(ge=1, le=97)
    moderate: int = Field(ge=2, le=98)
    high: int = Field(ge=3, le=99)


class MinSamples(BaseModel):
    attendance: int = Field(ge=1, le=100)
    assessment: int = Field(ge=1, le=50)
    assignment: int = Field(ge=1, le=50)
    lms: int = Field(ge=1, le=50)


class RiskConfigIn(BaseModel):
    weights: Weights
    bands: Bands
    observation_days: int = Field(ge=7, le=90)
    baseline_days: int = Field(ge=14, le=365)
    min_samples: MinSamples
    min_signals: int = Field(ge=1, le=4)
    signal_threshold_pct: float = Field(ge=1, le=80)
    max_drop_pct: float = Field(ge=10, le=100)
    multi_signal_boost_pct: float = Field(ge=0, le=50)
    alert_min_level: Literal["moderate", "high", "critical"]
    suppress_duplicates: bool
    cooldown_days: int = Field(ge=0, le=180)
    escalation_delta: int = Field(ge=1, le=50)

    @model_validator(mode="after")
    def check(self):
        w = self.weights
        if w.attendance + w.assessment + w.assignment + w.lms != 100:
            raise ValueError("Signal weights must add up to 100")
        b = self.bands
        if not (b.low < b.moderate < b.high < 100):
            raise ValueError("Risk bands must be ascending: low < moderate < high < 100")
        if self.max_drop_pct <= self.signal_threshold_pct:
            raise ValueError("Maximum drop must be greater than the detection threshold")
        if self.baseline_days < self.observation_days:
            raise ValueError("Baseline window should be at least as long as the observation window")
        return self


class UniversityIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    academic_year: str = Field(pattern=r"^\d{4}-\d{2}$")
    current_semester_id: Optional[str] = None
    timezone: str = Field(default="UTC", max_length=60)


@router.get("/settings/risk", tags=["settings"])
async def get_risk(user=Depends(require_roles("admin", "mentor"))):
    return await get_config()


@router.put("/settings/risk", tags=["settings"])
async def put_risk(body: RiskConfigIn, user=Depends(require_roles("admin"))):
    old = await get_config()
    new = body.model_dump()
    await db.settings.update_one({"id": "risk_config"}, {"$set": {**new, "id": "risk_config", "updated_at": now_iso(), "updated_by": user["id"]}}, upsert=True)
    await audit(user, "update", "risk_configuration", "risk_config", "Updated risk configuration", diff_summary(old, new))
    return new


@router.get("/settings/university", tags=["settings"])
async def get_uni(user=Depends(require_roles("admin", "mentor", "student"))):
    return await get_university()


@router.put("/settings/university", tags=["settings"])
async def put_uni(body: UniversityIn, user=Depends(require_roles("admin"))):
    old = await get_university()
    new = body.model_dump()
    if new["current_semester_id"]:
        if not await db.semesters.find_one({"id": new["current_semester_id"]}, {"_id": 1}):
            raise HTTPException(400, "Semester not found")
        await db.semesters.update_many({}, {"$set": {"is_current": False}})
        await db.semesters.update_one({"id": new["current_semester_id"]}, {"$set": {"is_current": True}})
    await db.settings.update_one({"id": "university"}, {"$set": {**new, "id": "university"}}, upsert=True)
    await audit(user, "update", "settings", "university", "Updated university configuration", diff_summary(old, new))
    return new


@router.post("/risk/run", tags=["risk"])
async def run_risk(user=Depends(require_roles("admin"))):
    summary = await risk_engine.run_all()
    await audit(user, "risk_run", "risk_engine", None, f"Ran risk engine: {summary}")
    return summary


@router.get("/risk/preview/{sid}", tags=["risk"])
async def preview_risk(sid: str, user=Depends(require_roles("admin"))):
    st = await db.students.find_one({"id": sid}, {"_id": 0})
    if not st:
        raise HTTPException(404, "Student not found")
    risk, metrics = await risk_engine.compute(st, await get_config())
    return {"risk": risk, "metrics": metrics}


@router.get("/audit-logs", tags=["audit"])
async def audit_logs(request: Request, page: int = 1, page_size: int = 25, user=Depends(require_roles("admin"))):
    qp = request.query_params
    q = {}
    for f in ("action", "resource_type", "actor_id"):
        if qp.get(f) not in (None, "", "all"):
            q[f] = qp[f]
    if qp.get("q"):
        q["$or"] = [{"summary": regex(qp["q"])}, {"actor_name": regex(qp["q"])}]
    rng = {}
    if qp.get("date_from"):
        rng["$gte"] = qp["date_from"]
    if qp.get("date_to"):
        rng["$lte"] = qp["date_to"] + "T23:59:59"
    if rng:
        q["created_at"] = rng
    res = await paginate("audit_logs", q, page, page_size)
    res["resource_types"] = sorted(await db.audit_logs.distinct("resource_type"))
    res["actions"] = sorted(await db.audit_logs.distinct("action"))
    return res


@router.get("/users", tags=["users"])
async def list_users(request: Request, page: int = 1, page_size: int = 20, user=Depends(require_roles("admin"))):
    qp = request.query_params
    q = {}
    if qp.get("role") not in (None, "", "all"):
        q["role"] = qp["role"]
    if qp.get("q"):
        q["$or"] = [{"name": regex(qp["q"])}, {"email": regex(qp["q"])}]
    return await paginate("users", q, page, page_size, "name", "asc", {"password_hash": 0})


class ActiveIn(BaseModel):
    active: bool


@router.patch("/users/{uid}/active", tags=["users"])
async def set_active(uid: str, body: ActiveIn, user=Depends(require_roles("admin"))):
    if uid == user["id"]:
        raise HTTPException(400, "You cannot deactivate your own account")
    u = await db.users.find_one({"id": uid}, {"_id": 0})
    if not u:
        raise HTTPException(404, "User not found")
    await db.users.update_one({"id": uid}, {"$set": {"active": body.active}})
    if u.get("faculty_id"):
        await db.faculty.update_one({"id": u["faculty_id"]}, {"$set": {"active": body.active}})
    if u.get("student_id"):
        await db.students.update_one({"id": u["student_id"]}, {"$set": {"status": "active" if body.active else "inactive"}})
    await audit(user, "activate" if body.active else "deactivate", "user", uid, f"{'Activated' if body.active else 'Deactivated'} account {u['email']}")
    return {"ok": True}


class SendLinkIn(BaseModel):
    student_id: Optional[str] = None
    faculty_id: Optional[str] = None


@router.post("/users/send-setup-link", tags=["users"])
async def send_setup(body: SendLinkIn, request: Request, user=Depends(require_roles("admin"))):
    q = {"student_id": body.student_id} if body.student_id else {"faculty_id": body.faculty_id} if body.faculty_id else None
    if not q:
        raise HTTPException(400, "student_id or faculty_id required")
    u = await db.users.find_one(q, {"_id": 0})
    if not u or not u.get("active"):
        raise HTTPException(404, "Active account not found")
    ok = await issue_reset(u, app_origin(request), "setup")
    await audit(user, "send_setup_link", "user", u["id"], f"Sent password setup link to {u['email']}")
    if not ok:
        raise HTTPException(502, "Email could not be sent right now")
    return {"ok": True, "message": f"Password setup link sent to {u['email']}"}
