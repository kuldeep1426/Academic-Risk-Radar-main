import secrets
from typing import Optional, Literal, List
from fastapi import APIRouter, Depends, HTTPException, Request, BackgroundTasks
from fastapi.responses import Response
from pydantic import BaseModel, Field, EmailStr, ConfigDict, model_validator
from core import (db, new_id, now_iso, get_current_user, require_roles, student_scope, allowed_student_ids,
                  ensure_student_access, scope_filter, paginate, enrich, audit, diff_summary, regex, to_csv,
                  hash_password, notify_faculty)
import risk_engine

router = APIRouter()
INT_FILTERS = {"year"}


class Base(BaseModel):
    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True)


Date = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")


class Department(Base):
    code: str = Field(min_length=2, max_length=10)
    name: str = Field(min_length=2, max_length=120)
    description: Optional[str] = Field(default="", max_length=500)


class Course(Base):
    code: str = Field(min_length=2, max_length=12)
    name: str = Field(min_length=2, max_length=120)
    department_id: str
    credits: int = Field(default=3, ge=1, le=10)
    semester_id: Optional[str] = None


class Semester(Base):
    name: str = Field(min_length=2, max_length=60)
    academic_year: str = Field(pattern=r"^\d{4}-\d{2}$")
    start_date: str = Date
    end_date: str = Date
    is_current: bool = False

    @model_validator(mode="after")
    def check(self):
        if self.end_date <= self.start_date:
            raise ValueError("End date must be after start date")
        return self


class Section(Base):
    name: str = Field(min_length=1, max_length=20)
    department_id: str
    year: int = Field(ge=1, le=6)
    academic_year: str = Field(pattern=r"^\d{4}-\d{2}$")


class Faculty(Base):
    employee_id: str = Field(min_length=2, max_length=20)
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    department_id: str
    designation: str = Field(default="Assistant Professor", max_length=80)
    active: bool = True
    password: Optional[str] = Field(default=None, max_length=100)


class Student(Base):
    student_code: str = Field(min_length=2, max_length=20)
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    department_id: str
    program: str = Field(min_length=2, max_length=80)
    year: int = Field(ge=1, le=6)
    semester_id: Optional[str] = None
    section: str = Field(min_length=1, max_length=20)
    mentor_id: Optional[str] = None
    status: Literal["active", "inactive", "on_leave", "graduated"] = "active"
    academic_year: str = Field(pattern=r"^\d{4}-\d{2}$")
    enrollment_date: str = Date
    course_ids: List[str] = []
    password: Optional[str] = Field(default=None, max_length=100)


class Attendance(Base):
    student_id: str
    course_id: str
    date: str = Date
    status: Literal["present", "absent", "late", "excused"]
    session: str = Field(default="1", max_length=20)


class Assessment(Base):
    title: str = Field(min_length=2, max_length=120)
    course_id: str
    type: Literal["quiz", "test", "midterm", "final", "lab", "project", "other"] = "quiz"
    max_marks: float = Field(gt=0, le=1000)
    date: str = Date
    semester_id: Optional[str] = None


class AssessmentResult(Base):
    assessment_id: str
    student_id: str
    score: float = Field(ge=0)


class Assignment(Base):
    title: str = Field(min_length=2, max_length=120)
    course_id: str
    due_date: str = Date
    max_marks: float = Field(default=10, gt=0, le=1000)
    description: Optional[str] = Field(default="", max_length=1000)


class Submission(Base):
    assignment_id: str
    student_id: str
    status: Literal["submitted", "late", "missing", "pending"]
    submitted_at: Optional[str] = None
    score: Optional[float] = Field(default=None, ge=0)


class Lms(Base):
    student_id: str
    course_id: str
    date: str = Date
    logins: int = Field(default=0, ge=0, le=1000)
    resource_views: int = Field(default=0, ge=0, le=10000)
    quiz_attempts: int = Field(default=0, ge=0, le=1000)
    discussion_posts: int = Field(default=0, ge=0, le=1000)
    activity_minutes: int = Field(default=0, ge=0, le=100000)
    source: str = "manual"


class MentoringSession(Base):
    student_id: str
    intervention_id: Optional[str] = None
    date: str = Date
    mode: Literal["in_person", "online", "phone"] = "in_person"
    summary: str = Field(min_length=2, max_length=2000)
    private_notes: Optional[str] = Field(default="", max_length=4000)
    shared_notes: Optional[str] = Field(default="", max_length=2000)
    next_steps: Optional[str] = Field(default="", max_length=1000)
    shared_with_student: bool = False


async def create_account(email, name, role, password, link_field, link_id, actor):
    email = email.lower()
    if await db.users.find_one({"email": email}, {"_id": 1}):
        raise HTTPException(409, "A user with this email already exists")
    pw = password or secrets.token_urlsafe(16)
    uid = new_id()
    await db.users.insert_one({"id": uid, "email": email, "name": name, "role": role, "password_hash": hash_password(pw),
                               "active": True, link_field: link_id, "created_at": now_iso()})
    await audit(actor, "create", "user", uid, f"Created {role} account for {email}")


async def sync_account(link_field, doc, active):
    await db.users.update_one({link_field: doc["id"]}, {"$set": {"name": doc["name"], "email": doc["email"].lower(), "active": active}})


async def pre_student(data, user, old):
    if await db.users.find_one({"email": data["email"].lower(), "student_id": {"$ne": (old or {}).get("id")}}, {"_id": 1}):
        raise HTTPException(409, "A user with this email already exists")
    data["email"] = data["email"].lower()
    if not old:
        data.update({"risk": {"level": "insufficient", "score": None, "signals": []}, "metrics": {}, "risk_history": []})
    return data


async def post_student(doc, user, old, password):
    if not old:
        await create_account(doc["email"], doc["name"], "student", password, "student_id", doc["id"], user)
    else:
        await sync_account("student_id", doc, doc["status"] == "active")
        if password:
            await db.users.update_one({"student_id": doc["id"]}, {"$set": {"password_hash": hash_password(password)}})
    if doc.get("mentor_id") and doc.get("mentor_id") != (old or {}).get("mentor_id"):
        await audit(user, "mentor_assign", "student", doc["id"], f"Assigned mentor to {doc['name']}")
        await notify_faculty(doc["mentor_id"], "New student assigned", f"{doc['name']} has been assigned to you.", f"/students/{doc['id']}", "assignment")
        await db.risk_alerts.update_many({"student_id": doc["id"], "status": {"$in": ["new", "acknowledged", "intervention_planned", "monitoring"]}},
                                         {"$set": {"mentor_id": doc["mentor_id"]}})
    if not old:
        await risk_engine.evaluate_student(doc["id"])


async def pre_faculty(data, user, old):
    data["email"] = data["email"].lower()
    if await db.users.find_one({"email": data["email"], "faculty_id": {"$ne": (old or {}).get("id")}}, {"_id": 1}):
        raise HTTPException(409, "A user with this email already exists")
    return data


async def post_faculty(doc, user, old, password):
    if not old:
        await create_account(doc["email"], doc["name"], "mentor", password, "faculty_id", doc["id"], user)
    else:
        await sync_account("faculty_id", doc, doc["active"])
        if password:
            await db.users.update_one({"faculty_id": doc["id"]}, {"$set": {"password_hash": hash_password(password)}})


async def pre_result(data, user, old):
    a = await db.assessments.find_one({"id": data["assessment_id"]}, {"_id": 0})
    if not a:
        raise HTTPException(400, "Assessment not found")
    if data["score"] > a["max_marks"]:
        raise HTTPException(400, f"Score cannot exceed maximum marks ({a['max_marks']})")
    data.update({"course_id": a["course_id"], "date": a["date"], "max_marks": a["max_marks"],
                 "pct": round(data["score"] / a["max_marks"] * 100, 1)})
    return data


async def pre_submission(data, user, old):
    a = await db.assignments.find_one({"id": data["assignment_id"]}, {"_id": 0})
    if not a:
        raise HTTPException(400, "Assignment not found")
    if data.get("score") is not None and data["score"] > a["max_marks"]:
        raise HTTPException(400, f"Score cannot exceed maximum marks ({a['max_marks']})")
    data.update({"course_id": a["course_id"], "due_date": a["due_date"]})
    return data


async def pre_session(data, user, old):
    st = await db.students.find_one({"id": data["student_id"]}, {"_id": 0, "mentor_id": 1})
    if not st:
        raise HTTPException(400, "Student not found")
    data["mentor_id"] = user.get("faculty_id") if user["role"] == "mentor" else (old or {}).get("mentor_id") or st.get("mentor_id")
    return data


async def pre_semester(data, user, old):
    if data.get("is_current"):
        await db.semesters.update_many({}, {"$set": {"is_current": False}})
    return data


def make_crud(prefix, coll, Model, *, read=("admin",), write=("admin",), search=(), filters=(), date_field=None,
              scoped=None, unique=None, soft_delete=None, pre=None, post=None, sort="created_at", label=None,
              recompute=False, export_cols=None, private_fields=()):
    rtype = label or coll

    async def build_query(request: Request, user):
        qp = request.query_params
        q = {}
        for f in filters:
            param, field = f if isinstance(f, tuple) else (f, f)
            v = qp.get(param)
            if v in (None, "", "all"):
                continue
            if param in INT_FILTERS and v.isdigit():
                v = int(v)
            elif v in ("true", "false"):
                v = v == "true"
            q[field] = {"$in": [v]} if field.endswith("_ids") else v
        s = qp.get("q")
        if s and search:
            ors = [{f: regex(s)} for f in search if not f.startswith("@")]
            if "@student" in search:
                sids = await db.students.find({"$or": [{"name": regex(s)}, {"student_code": regex(s)}]}, {"_id": 0, "id": 1}).to_list(500)
                ors.append({"student_id": {"$in": [x["id"] for x in sids]}})
            q["$or"] = ors
        if date_field and (qp.get("date_from") or qp.get("date_to")):
            rng = {}
            if qp.get("date_from"):
                rng["$gte"] = qp["date_from"]
            if qp.get("date_to"):
                rng["$lte"] = qp["date_to"]
            q[date_field] = rng
        if scoped == "self":
            q.update(student_scope(user))
        elif scoped:
            scope_filter(q, scoped, await allowed_student_ids(user))
        return q

    def strip(items, user):
        if user["role"] != "admin" and private_fields:
            for i in items:
                if user["role"] == "student" or i.get("mentor_id") != user.get("faculty_id"):
                    for f in private_fields:
                        i.pop(f, None)
        return items

    async def check_scope(user, data):
        if scoped and scoped != "self" and data.get(scoped):
            await ensure_student_access(user, data[scoped])

    async def check_unique(data, exclude_id=None):
        if not unique:
            return
        q = {k: data.get(k) for k in unique}
        if exclude_id:
            q["id"] = {"$ne": exclude_id}
        if await db[coll].find_one(q, {"_id": 1}):
            nice = [u.replace("_id", "").replace("_", " ") for u in unique]
            raise HTTPException(409, f"A record with the same {', '.join(nice)} already exists")

    @router.get(f"/{prefix}", tags=[prefix], dependencies=[Depends(require_roles(*read))])
    async def list_items(request: Request, page: int = 1, page_size: int = 20, sort_by: str = sort, order: str = "desc",
                         user=Depends(get_current_user)):
        q = await build_query(request, user)
        res = await paginate(coll, q, page, page_size, sort_by, order)
        res["items"] = strip(await enrich(res["items"]), user)
        return res

    @router.get(f"/{prefix}/export", tags=[prefix], dependencies=[Depends(require_roles(*[r for r in read if r != "student"]))])
    async def export_items(request: Request, sort_by: str = sort, order: str = "desc", user=Depends(get_current_user)):
        q = await build_query(request, user)
        items = await db[coll].find(q, {"_id": 0}).sort(sort_by, -1 if order == "desc" else 1).to_list(20000)
        items = strip(await enrich(items), user)
        cols = export_cols or [(k, k) for k in Model.model_fields if k != "password"]
        await audit(user, "export", rtype, None, f"Exported {len(items)} {rtype} records")
        return Response(to_csv(items, cols), media_type="text/csv",
                        headers={"Content-Disposition": f'attachment; filename="{prefix}.csv"'})

    @router.get(f"/{prefix}/{{item_id}}", tags=[prefix], dependencies=[Depends(require_roles(*read))])
    async def get_item(item_id: str, user=Depends(get_current_user)):
        doc = await db[coll].find_one({"id": item_id}, {"_id": 0})
        if not doc:
            raise HTTPException(404, "Record not found")
        if scoped == "self":
            await ensure_student_access(user, doc["id"])
        await check_scope(user, doc)
        return strip(await enrich([doc]), user)[0]

    @router.post(f"/{prefix}", tags=[prefix], status_code=201, dependencies=[Depends(require_roles(*write))])
    async def create_item(body: Model, user=Depends(get_current_user)):
        data = body.model_dump()
        password = data.pop("password", None)
        await check_scope(user, data)
        if pre:
            data = await pre(data, user, None)
        await check_unique(data)
        doc = {"id": new_id(), **data, "created_by": user["id"], "created_at": now_iso(), "updated_at": now_iso()}
        await db[coll].insert_one(doc)
        doc.pop("_id", None)
        await audit(user, "create", rtype, doc["id"], f"Created {rtype} record")
        if post:
            await post(doc, user, None, password)
        if recompute and doc.get("student_id"):
            await risk_engine.evaluate_student(doc["student_id"])
        return doc

    @router.put(f"/{prefix}/{{item_id}}", tags=[prefix], dependencies=[Depends(require_roles(*write))])
    async def update_item(item_id: str, payload: dict, user=Depends(get_current_user)):
        old = await db[coll].find_one({"id": item_id}, {"_id": 0})
        if not old:
            raise HTTPException(404, "Record not found")
        if scoped == "self":
            await ensure_student_access(user, old["id"])
        await check_scope(user, old)
        merged = Model(**{**old, **payload})
        data = merged.model_dump()
        password = data.pop("password", None)
        await check_scope(user, data)
        if pre:
            data = await pre(data, user, old)
        await check_unique(data, item_id)
        data["updated_at"] = now_iso()
        data["updated_by"] = user["id"]
        changes = diff_summary(old, data)
        await db[coll].update_one({"id": item_id}, {"$set": data})
        new = {**old, **data}
        await audit(user, "update", rtype, item_id, f"Updated {rtype} record ({', '.join(changes) or 'no field changes'})", changes)
        if post:
            await post(new, user, old, password)
        if recompute and new.get("student_id"):
            await risk_engine.evaluate_student(new["student_id"])
        return new

    @router.delete(f"/{prefix}/{{item_id}}", tags=[prefix], dependencies=[Depends(require_roles(*write))])
    async def delete_item(item_id: str, user=Depends(get_current_user)):
        old = await db[coll].find_one({"id": item_id}, {"_id": 0})
        if not old:
            raise HTTPException(404, "Record not found")
        await check_scope(user, old)
        if soft_delete:
            field, value = soft_delete
            await db[coll].update_one({"id": item_id}, {"$set": {field: value, "updated_at": now_iso()}})
            link = {"students": "student_id", "faculty": "faculty_id"}.get(coll)
            if link:
                await db.users.update_one({link: item_id}, {"$set": {"active": False}})
            await audit(user, "deactivate", rtype, item_id, f"Deactivated {rtype} record")
            return {"ok": True, "deactivated": True}
        await db[coll].delete_one({"id": item_id})
        await audit(user, "delete", rtype, item_id, f"Deleted {rtype} record")
        if recompute and old.get("student_id"):
            await risk_engine.evaluate_student(old["student_id"])
        return {"ok": True}


ALL = ("admin", "mentor", "student")
STAFF = ("admin", "mentor")
make_crud("departments", "departments", Department, read=ALL, search=("name", "code"), unique=("code",), sort="code")
make_crud("courses", "courses", Course, read=ALL, search=("name", "code"), filters=("department_id", "semester_id"), unique=("code",), sort="code")
make_crud("semesters", "semesters", Semester, read=ALL, search=("name",), filters=("academic_year",), pre=pre_semester, sort="start_date")
make_crud("sections", "sections", Section, read=ALL, search=("name",), filters=("department_id", "year", "academic_year"), unique=("name", "department_id", "year", "academic_year"), sort="name")
make_crud("faculty", "faculty", Faculty, read=STAFF, search=("name", "email", "employee_id"), filters=("department_id", "active"),
          unique=("employee_id",), soft_delete=("active", False), pre=pre_faculty, post=post_faculty, sort="name")
make_crud("students", "students", Student, read=STAFF, search=("name", "student_code", "email"),
          filters=("department_id", "mentor_id", "status", "section", "year", "semester_id", "academic_year", "program", ("risk_level", "risk.level"), ("course_id", "course_ids")),
          scoped="self", unique=("student_code",), soft_delete=("status", "inactive"), pre=pre_student, post=post_student, sort="name",
          export_cols=[("student_code", "Student ID"), ("name", "Name"), ("email", "Email"), ("department_name", "Department"), ("program", "Program"),
                       ("year", "Year"), ("section", "Section"), ("mentor_name", "Mentor"), ("status", "Status"), ("metrics.attendance_pct", "Attendance %"),
                       ("metrics.assessment_avg", "Assessment avg %"), ("metrics.assignment_completion", "Assignment completion %"),
                       ("metrics.engagement", "Engagement (weekly)"), ("risk.level", "Risk level"), ("risk.score", "Risk score")])
make_crud("attendance", "attendance", Attendance, read=STAFF, write=STAFF, search=("@student",), filters=("student_id", "course_id", "status"),
          date_field="date", scoped="student_id", unique=("student_id", "course_id", "date", "session"), sort="date", recompute=True,
          export_cols=[("student_code", "Student ID"), ("student_name", "Student"), ("course_name", "Course"), ("date", "Date"), ("session", "Session"), ("status", "Status")])
make_crud("assessments", "assessments", Assessment, read=STAFF, write=STAFF, search=("title",), filters=("course_id", "type", "semester_id"), date_field="date", sort="date")
make_crud("assessment-results", "assessment_results", AssessmentResult, read=STAFF, write=STAFF, search=("@student",), filters=("student_id", "assessment_id", "course_id"),
          date_field="date", scoped="student_id", unique=("assessment_id", "student_id"), pre=pre_result, sort="date", recompute=True, label="assessment_result",
          export_cols=[("student_code", "Student ID"), ("student_name", "Student"), ("assessment_name", "Assessment"), ("course_name", "Course"), ("date", "Date"), ("score", "Score"), ("max_marks", "Max"), ("pct", "Percent")])
make_crud("assignments", "assignments", Assignment, read=STAFF, write=STAFF, search=("title",), filters=("course_id",), date_field="due_date", sort="due_date")
make_crud("submissions", "submissions", Submission, read=STAFF, write=STAFF, search=("@student",), filters=("student_id", "assignment_id", "course_id", "status"),
          date_field="due_date", scoped="student_id", unique=("assignment_id", "student_id"), pre=pre_submission, sort="due_date", recompute=True, label="submission",
          export_cols=[("student_code", "Student ID"), ("student_name", "Student"), ("assignment_name", "Assignment"), ("course_name", "Course"), ("due_date", "Due"), ("status", "Status"), ("submitted_at", "Submitted"), ("score", "Score")])
make_crud("lms-engagement", "lms_engagement", Lms, read=STAFF, write=STAFF, search=("@student",), filters=("student_id", "course_id", "source"), date_field="date",
          scoped="student_id", unique=("student_id", "course_id", "date"), sort="date", recompute=True, label="lms_engagement")
make_crud("mentoring-sessions", "mentoring_sessions", MentoringSession, read=STAFF, write=STAFF, search=("@student", "summary"), filters=("student_id", "mentor_id", "intervention_id", "mode"),
          date_field="date", scoped="student_id", pre=pre_session, sort="date", label="mentoring_session", private_fields=("private_notes",))


class AssignMentorIn(BaseModel):
    student_ids: List[str] = Field(min_length=1, max_length=500)
    mentor_id: str


@router.post("/students-assign-mentor", tags=["students"])
async def assign_mentor(body: AssignMentorIn, user=Depends(require_roles("admin"))):
    mentor = await db.faculty.find_one({"id": body.mentor_id, "active": True}, {"_id": 0})
    if not mentor:
        raise HTTPException(400, "Mentor not found or inactive")
    res = await db.students.update_many({"id": {"$in": body.student_ids}}, {"$set": {"mentor_id": body.mentor_id, "updated_at": now_iso()}})
    await db.risk_alerts.update_many({"student_id": {"$in": body.student_ids}, "status": {"$in": ["new", "acknowledged", "intervention_planned", "monitoring"]}},
                                     {"$set": {"mentor_id": body.mentor_id}})
    await audit(user, "mentor_assign", "student", None, f"Assigned {res.modified_count} student(s) to {mentor['name']}", {"student_ids": body.student_ids})
    await notify_faculty(body.mentor_id, "Students assigned", f"{res.modified_count} student(s) have been assigned to you.", "/students", "assignment")
    return {"updated": res.modified_count}


class BulkAttendanceIn(BaseModel):
    course_id: str
    date: str = Date
    session: str = "1"
    records: List[dict] = Field(min_length=1, max_length=500)


@router.post("/attendance-bulk", tags=["attendance"])
async def bulk_attendance(body: BulkAttendanceIn, user=Depends(require_roles(*STAFF))):
    ids = await allowed_student_ids(user)
    inserted = updated = 0
    touched = []
    for r in body.records:
        sid, status = r.get("student_id"), r.get("status")
        if status not in ("present", "absent", "late", "excused") or (ids is not None and sid not in ids):
            continue
        key = {"student_id": sid, "course_id": body.course_id, "date": body.date, "session": body.session}
        ex = await db.attendance.find_one(key, {"_id": 0})
        if ex:
            if ex["status"] != status:
                await db.attendance.update_one({"id": ex["id"]}, {"$set": {"status": status, "updated_at": now_iso(), "updated_by": user["id"]}})
                await audit(user, "update", "attendance", ex["id"], "Bulk attendance update", {"status": {"from": ex["status"], "to": status}})
                updated += 1
        else:
            await db.attendance.insert_one({"id": new_id(), **key, "status": status, "created_by": user["id"], "created_at": now_iso(), "updated_at": now_iso()})
            inserted += 1
        touched.append(sid)
    await audit(user, "bulk_create", "attendance", None, f"Bulk attendance {body.date}: {inserted} new, {updated} updated")
    for sid in set(touched):
        await risk_engine.evaluate_student(sid)
    return {"inserted": inserted, "updated": updated}


@router.get("/options", tags=["meta"])
async def options(user=Depends(get_current_user)):
    async def opts(coll, label, q=None, extra=()):
        docs = await db[coll].find(q or {}, {"_id": 0, "id": 1, label: 1, **{e: 1 for e in extra}}).sort(label, 1).to_list(2000)
        return [{"value": d["id"], "label": d[label], **{e: d.get(e) for e in extra}} for d in docs]
    out = {
        "departments": await opts("departments", "name", extra=("code",)),
        "courses": await opts("courses", "code", extra=("name", "department_id")),
        "semesters": await opts("semesters", "name", extra=("academic_year", "is_current")),
        "sections": sorted({s["name"] for s in await db.sections.find({}, {"_id": 0, "name": 1}).to_list(500)}),
    }
    if user["role"] != "student":
        out["mentors"] = await opts("faculty", "name", {"active": True}, extra=("department_id",))
        out["students"] = await opts("students", "name", student_scope(user), extra=("student_code", "course_ids"))
        out["assessments"] = await opts("assessments", "title", extra=("course_id", "max_marks", "date"))
        out["assignments"] = await opts("assignments", "title", extra=("course_id", "due_date"))
        out["academic_years"] = sorted({s for s in await db.students.distinct("academic_year")})
    return out
