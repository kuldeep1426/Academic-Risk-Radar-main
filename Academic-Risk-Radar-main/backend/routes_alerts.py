from typing import Optional, Literal
from datetime import timedelta
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from core import (db, new_id, now_iso, now_utc, today_str, get_current_user, require_roles, allowed_student_ids,
                  ensure_student_access, scope_filter, paginate, enrich, audit, regex, to_csv, notify, notify_faculty,
                  notify_student, OPEN_ALERT, ACTIVE_INTERVENTION, diff_summary)

router = APIRouter()
STAFF = ("admin", "mentor")
ALERT_STATUSES = ["new", "acknowledged", "intervention_planned", "monitoring", "resolved", "dismissed"]


async def alert_query(request: Request, user):
    qp = request.query_params
    q = {}
    for f in ("status", "level", "department_id", "mentor_id", "student_id"):
        if qp.get(f) not in (None, "", "all"):
            q[f] = qp[f]
    if qp.get("open") == "true":
        q["status"] = {"$in": OPEN_ALERT}
    if qp.get("course_id") not in (None, "", "all"):
        q["course_ids"] = qp["course_id"]
    rng = {}
    if qp.get("date_from"):
        rng["$gte"] = qp["date_from"]
    if qp.get("date_to"):
        rng["$lte"] = qp["date_to"] + "T23:59:59"
    if rng:
        q["created_at"] = rng
    if qp.get("q"):
        sids = await db.students.find({"$or": [{"name": regex(qp["q"])}, {"student_code": regex(qp["q"])}]}, {"_id": 0, "id": 1}).to_list(500)
        q["student_id"] = {"$in": [s["id"] for s in sids]}
    ids = await allowed_student_ids(user)
    if ids is not None:
        if isinstance(q.get("student_id"), dict):
            q["student_id"] = {"$in": [i for i in q["student_id"]["$in"] if i in ids]}
        else:
            scope_filter(q, "student_id", ids)
    return q


@router.get("/alerts", tags=["alerts"])
async def list_alerts(request: Request, page: int = 1, page_size: int = 20, sort_by: str = "created_at", order: str = "desc",
                      user=Depends(require_roles(*STAFF))):
    q = await alert_query(request, user)
    res = await paginate("risk_alerts", q, page, page_size, sort_by, order, {"history": 0})
    res["items"] = await enrich(res["items"])
    return res


@router.get("/alerts/export", tags=["alerts"])
async def export_alerts(request: Request, user=Depends(require_roles(*STAFF))):
    q = await alert_query(request, user)
    items = await enrich(await db.risk_alerts.find(q, {"_id": 0}).sort("created_at", -1).to_list(10000))
    cols = [("student_code", "Student ID"), ("student_name", "Student"), ("department_name", "Department"), ("mentor_name", "Mentor"),
            ("score", "Risk score"), ("level", "Risk level"), ("confidence", "Confidence"), ("detected_keys", "Signals"),
            ("status", "Status"), ("created_at", "Detected"), ("explanation", "Explanation")]
    await audit(user, "export", "risk_alert", None, f"Exported {len(items)} alerts")
    return Response(to_csv(items, cols), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="alerts.csv"'})


async def load_alert(alert_id, user):
    a = await db.risk_alerts.find_one({"id": alert_id}, {"_id": 0})
    if not a:
        raise HTTPException(404, "Alert not found")
    await ensure_student_access(user, a["student_id"])
    return a


@router.get("/alerts/{alert_id}", tags=["alerts"])
async def get_alert(alert_id: str, user=Depends(require_roles(*STAFF))):
    a = (await enrich([await load_alert(alert_id, user)]))[0]
    a["student"] = await db.students.find_one({"id": a["student_id"]}, {"_id": 0, "id": 1, "name": 1, "student_code": 1, "program": 1,
                                                                        "year": 1, "section": 1, "metrics": 1, "risk": 1, "risk_history": 1})
    a["interventions"] = await db.interventions.find({"alert_id": alert_id}, {"_id": 0, "history": 0}).sort("created_at", -1).to_list(50)
    return a


class AlertStatusIn(BaseModel):
    status: Literal["new", "acknowledged", "intervention_planned", "monitoring", "resolved", "dismissed"]
    note: Optional[str] = Field(default="", max_length=1000)
    dismiss_reason: Optional[str] = Field(default=None, max_length=1000)


@router.patch("/alerts/{alert_id}/status", tags=["alerts"])
async def alert_status(alert_id: str, body: AlertStatusIn, user=Depends(require_roles(*STAFF))):
    a = await load_alert(alert_id, user)
    if body.status == "dismissed" and not (body.dismiss_reason or "").strip():
        raise HTTPException(400, "A documented reason is required to dismiss an alert")
    entry = {"at": now_iso(), "by": user["name"], "action": f"status:{body.status}", "note": body.dismiss_reason or body.note or ""}
    upd = {"status": body.status, "updated_at": now_iso()}
    upd["dismiss_reason"] = body.dismiss_reason.strip() if body.status == "dismissed" else None
    await db.risk_alerts.update_one({"id": alert_id}, {"$set": upd, "$push": {"history": entry}})
    await audit(user, "status_change", "risk_alert", alert_id, f"Alert status {a['status']} → {body.status}", {"status": {"from": a["status"], "to": body.status}})
    return {**a, **upd}


class AlertAssignIn(BaseModel):
    mentor_id: str


@router.patch("/alerts/{alert_id}/assign", tags=["alerts"])
async def alert_assign(alert_id: str, body: AlertAssignIn, user=Depends(require_roles("admin"))):
    a = await load_alert(alert_id, user)
    m = await db.faculty.find_one({"id": body.mentor_id, "active": True}, {"_id": 0})
    if not m:
        raise HTTPException(400, "Mentor not found")
    await db.risk_alerts.update_one({"id": alert_id}, {"$set": {"mentor_id": body.mentor_id, "updated_at": now_iso()},
                                                       "$push": {"history": {"at": now_iso(), "by": user["name"], "action": "assigned", "note": f"Assigned to {m['name']}"}}})
    await audit(user, "assign", "risk_alert", alert_id, f"Alert assigned to {m['name']}", {"mentor_id": {"from": a.get("mentor_id"), "to": body.mentor_id}})
    st = await db.students.find_one({"id": a["student_id"]}, {"_id": 0, "name": 1})
    await notify_faculty(body.mentor_id, "Alert assigned to you", f"An academic alert for {st['name']} ({a['level']}) was assigned to you.", f"/alerts/{alert_id}", "alert")
    return {"ok": True}


# ---------------- Interventions ----------------
INT_TYPES = Literal["academic_counselling", "attendance_follow_up", "assignment_support", "study_planning", "faculty_discussion", "peer_learning_support", "other"]
INT_STATUS = Literal["planned", "in_progress", "follow_up_required", "completed", "cancelled"]


class InterventionIn(BaseModel):
    student_id: str
    alert_id: Optional[str] = None
    mentor_id: Optional[str] = None
    type: INT_TYPES
    description: str = Field(min_length=3, max_length=2000)
    action_plan: Optional[str] = Field(default="", max_length=3000)
    meeting_date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    follow_up_date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    status: INT_STATUS = "planned"
    outcome: Optional[str] = Field(default="", max_length=2000)
    notes: Optional[str] = Field(default="", max_length=4000)
    shared_with_student: bool = False
    shared_recommendation: Optional[str] = Field(default="", max_length=1000)


async def int_query(request: Request, user):
    qp = request.query_params
    q = {}
    for f in ("status", "type", "mentor_id", "student_id", "alert_id"):
        if qp.get(f) not in (None, "", "all"):
            q[f] = qp[f]
    t = today_str()
    view = qp.get("view")
    if view == "overdue":
        q["follow_up_date"] = {"$lt": t}
        q["status"] = {"$in": ACTIVE_INTERVENTION}
    elif view == "upcoming":
        q["follow_up_date"] = {"$gte": t, "$lte": (now_utc() + timedelta(days=14)).date().isoformat()}
        q["status"] = {"$in": ACTIVE_INTERVENTION}
    elif view == "active":
        q["status"] = {"$in": ACTIVE_INTERVENTION}
    if qp.get("q"):
        sids = await db.students.find({"$or": [{"name": regex(qp["q"])}, {"student_code": regex(qp["q"])}]}, {"_id": 0, "id": 1}).to_list(500)
        q["$or"] = [{"student_id": {"$in": [s["id"] for s in sids]}}, {"description": regex(qp["q"])}]
    scope_filter(q, "student_id", await allowed_student_ids(user))
    return q


@router.get("/interventions", tags=["interventions"])
async def list_interventions(request: Request, page: int = 1, page_size: int = 20, sort_by: str = "created_at", order: str = "desc",
                             user=Depends(require_roles(*STAFF))):
    q = await int_query(request, user)
    res = await paginate("interventions", q, page, page_size, sort_by, order, {"history": 0})
    res["items"] = await enrich(res["items"])
    return res


@router.get("/interventions/export", tags=["interventions"])
async def export_interventions(request: Request, user=Depends(require_roles(*STAFF))):
    q = await int_query(request, user)
    items = await enrich(await db.interventions.find(q, {"_id": 0}).to_list(10000))
    cols = [("student_code", "Student ID"), ("student_name", "Student"), ("mentor_name", "Mentor"), ("type", "Type"), ("status", "Status"),
            ("meeting_date", "Meeting"), ("follow_up_date", "Follow-up"), ("description", "Description"), ("outcome", "Outcome"), ("created_at", "Created")]
    await audit(user, "export", "intervention", None, f"Exported {len(items)} interventions")
    return Response(to_csv(items, cols), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="interventions.csv"'})


async def load_int(iid, user):
    i = await db.interventions.find_one({"id": iid}, {"_id": 0})
    if not i:
        raise HTTPException(404, "Intervention not found")
    await ensure_student_access(user, i["student_id"])
    return i


@router.get("/interventions/{iid}", tags=["interventions"])
async def get_intervention(iid: str, user=Depends(require_roles(*STAFF))):
    i = (await enrich([await load_int(iid, user)]))[0]
    i["sessions"] = await db.mentoring_sessions.find({"intervention_id": iid}, {"_id": 0}).sort("date", -1).to_list(100)
    st = await db.students.find_one({"id": i["student_id"]}, {"_id": 0, "risk.score": 1, "risk.level": 1, "metrics": 1})
    i["current_risk"] = st.get("risk") if st else None
    i["current_metrics"] = st.get("metrics") if st else None
    return i


@router.post("/interventions", tags=["interventions"], status_code=201)
async def create_intervention(body: InterventionIn, user=Depends(require_roles(*STAFF))):
    await ensure_student_access(user, body.student_id)
    st = await db.students.find_one({"id": body.student_id}, {"_id": 0})
    data = body.model_dump()
    data["mentor_id"] = user["faculty_id"] if user["role"] == "mentor" else (data.get("mentor_id") or st.get("mentor_id"))
    if not data["mentor_id"]:
        raise HTTPException(400, "Student has no mentor assigned; select a mentor")
    if data.get("alert_id"):
        a = await db.risk_alerts.find_one({"id": data["alert_id"], "student_id": body.student_id}, {"_id": 0})
        if not a:
            raise HTTPException(400, "Alert does not belong to this student")
    doc = {"id": new_id(), **data, "risk_score_at_creation": (st.get("risk") or {}).get("score"),
           "metrics_at_creation": st.get("metrics"), "follow_ups": [],
           "history": [{"at": now_iso(), "by": user["name"], "action": "created", "note": data["status"]}],
           "created_by": user["id"], "created_at": now_iso(), "updated_at": now_iso()}
    await db.interventions.insert_one(doc)
    doc.pop("_id", None)
    if data.get("alert_id"):
        await db.risk_alerts.update_one({"id": data["alert_id"], "status": {"$in": ["new", "acknowledged"]}},
                                        {"$set": {"status": "intervention_planned", "updated_at": now_iso()}})
        await db.risk_alerts.update_one({"id": data["alert_id"]}, {"$push": {"history": {"at": now_iso(), "by": user["name"], "action": "intervention_created", "note": data["type"]}}})
    await audit(user, "create", "intervention", doc["id"], f"Created {data['type']} intervention for {st['name']}")
    if user["role"] == "admin":
        await notify_faculty(data["mentor_id"], "New intervention assigned", f"{data['type'].replace('_', ' ').title()} for {st['name']}.", f"/interventions/{doc['id']}", "intervention")
    if data["shared_with_student"]:
        await notify_student(body.student_id, "New support plan shared", "Your mentor shared a support recommendation with you.", "/dashboard", "intervention")
    return doc


@router.put("/interventions/{iid}", tags=["interventions"])
async def update_intervention(iid: str, payload: dict, user=Depends(require_roles(*STAFF))):
    old = await load_int(iid, user)
    merged = InterventionIn(**{**old, **{k: v for k, v in payload.items() if k not in ("student_id", "mentor_id") or user["role"] == "admin"}})
    data = merged.model_dump()
    changes = diff_summary(old, data)
    entry = {"at": now_iso(), "by": user["name"], "action": "updated", "note": ", ".join(changes)}
    if "status" in changes:
        entry = {"at": now_iso(), "by": user["name"], "action": f"status:{data['status']}", "note": payload.get("status_note", "")}
    await db.interventions.update_one({"id": iid}, {"$set": {**data, "updated_at": now_iso()}, "$push": {"history": entry}})
    await audit(user, "update", "intervention", iid, f"Updated intervention ({', '.join(changes) or 'no changes'})", changes)
    st = await db.students.find_one({"id": old["student_id"]}, {"_id": 0, "name": 1})
    if user["role"] == "admin" and changes:
        await notify_faculty(data["mentor_id"], "Intervention updated", f"An intervention for {st['name']} was updated.", f"/interventions/{iid}", "intervention")
    elif changes:
        await notify_admins_safe("Intervention updated", f"{user['name']} updated an intervention for {st['name']}.", f"/interventions/{iid}")
    if data["shared_with_student"] and not old.get("shared_with_student"):
        await notify_student(old["student_id"], "New support plan shared", "Your mentor shared a support recommendation with you.", "/dashboard", "intervention")
    if data["status"] == "completed" and old.get("alert_id"):
        await db.risk_alerts.update_one({"id": old["alert_id"], "status": "intervention_planned"}, {"$set": {"status": "monitoring", "updated_at": now_iso()},
                                        "$push": {"history": {"at": now_iso(), "by": user["name"], "action": "status:monitoring", "note": "Intervention completed"}}})
    if data["status"] == "cancelled" and old.get("alert_id"):
        await db.risk_alerts.update_one({"id": old["alert_id"], "status": "intervention_planned"}, {"$set": {"status": "acknowledged", "updated_at": now_iso()},
                                        "$push": {"history": {"at": now_iso(), "by": user["name"], "action": "status:acknowledged", "note": "Linked intervention cancelled"}}})
    return {**old, **data}


async def notify_admins_safe(title, msg, link):
    async for u in db.users.find({"role": "admin", "active": True}, {"_id": 0, "id": 1}):
        await notify(u["id"], title, msg, link, "intervention")


class FollowUpIn(BaseModel):
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: str = Field(min_length=2, max_length=1000)
    next_follow_up_date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    status: Optional[INT_STATUS] = None


@router.post("/interventions/{iid}/follow-ups", tags=["interventions"])
async def add_follow_up(iid: str, body: FollowUpIn, user=Depends(require_roles(*STAFF))):
    old = await load_int(iid, user)
    fu = {"id": new_id(), **body.model_dump(), "by": user["name"], "created_at": now_iso()}
    upd = {"updated_at": now_iso()}
    if body.next_follow_up_date:
        upd["follow_up_date"] = body.next_follow_up_date
    if body.status:
        upd["status"] = body.status
    await db.interventions.update_one({"id": iid}, {"$set": upd, "$push": {"follow_ups": fu, "history": {"at": now_iso(), "by": user["name"], "action": "follow_up", "note": body.note}}})
    await audit(user, "follow_up", "intervention", iid, "Recorded intervention follow-up")
    return {**old, **upd}


# ---------------- Notifications ----------------
_last_check = {"at": None}


async def check_followups():
    t = today_str()
    if _last_check["at"] and (now_utc() - _last_check["at"]).total_seconds() < 600:
        return
    _last_check["at"] = now_utc()
    soon = (now_utc() + timedelta(days=2)).date().isoformat()
    async for i in db.interventions.find({"status": {"$in": ACTIVE_INTERVENTION}, "follow_up_date": {"$ne": None, "$lte": soon}}, {"_id": 0}):
        st = await db.students.find_one({"id": i["student_id"]}, {"_id": 0, "name": 1})
        name = st["name"] if st else "a student"
        if i["follow_up_date"] < t:
            await notify_faculty(i["mentor_id"], "Follow-up overdue", f"Follow-up for {name} was due on {i['follow_up_date']}.", f"/interventions/{i['id']}", "overdue", key=f"overdue:{i['id']}:{i['follow_up_date']}")
        else:
            await notify_faculty(i["mentor_id"], "Follow-up due soon", f"Follow-up for {name} is due on {i['follow_up_date']}.", f"/interventions/{i['id']}", "due", key=f"due:{i['id']}:{i['follow_up_date']}")


@router.get("/notifications", tags=["notifications"])
async def list_notifications(page: int = 1, page_size: int = 20, unread: Optional[bool] = None, user=Depends(get_current_user)):
    q = {"user_id": user["id"]}
    if unread:
        q["read"] = False
    return await paginate("notifications", q, page, page_size, "created_at", "desc")


@router.get("/notifications/unread-count", tags=["notifications"])
async def unread_count(user=Depends(get_current_user)):
    await check_followups()
    return {"count": await db.notifications.count_documents({"user_id": user["id"], "read": False})}


@router.patch("/notifications/{nid}/read", tags=["notifications"])
async def mark_read(nid: str, user=Depends(get_current_user)):
    await db.notifications.update_one({"id": nid, "user_id": user["id"]}, {"$set": {"read": True}})
    return {"ok": True}


@router.post("/notifications/read-all", tags=["notifications"])
async def mark_all(user=Depends(get_current_user)):
    r = await db.notifications.update_many({"user_id": user["id"], "read": False}, {"$set": {"read": True}})
    return {"updated": r.modified_count}
