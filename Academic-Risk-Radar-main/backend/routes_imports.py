import csv
import io
import json
import re
import secrets
from datetime import date
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from fastapi.responses import Response
from core import db, new_id, now_iso, require_roles, allowed_student_ids, audit, hash_password, paginate
import risk_engine

router = APIRouter(prefix="/imports", tags=["imports"])
MAX_BYTES = 5 * 1024 * 1024
SPECS = {
    "students": {"fields": ["student_code", "name", "email", "department_code", "program", "year", "section", "mentor_email", "academic_year", "enrollment_date", "course_codes"],
                 "required": ["student_code", "name", "email", "department_code", "program", "year", "section", "academic_year", "enrollment_date"], "admin_only": True,
                 "example": ["STU9001", "Jordan Lee", "jordan.lee@example.edu", "CSE", "B.Tech Computer Science", "2", "A", "mentor1@riskradar.edu", "2026-27", "2026-08-03", "CS201;CS305"]},
    "faculty": {"fields": ["employee_id", "name", "email", "department_code", "designation"], "required": ["employee_id", "name", "email", "department_code"], "admin_only": True,
                "example": ["FAC9001", "Dr. Priya Raman", "priya.raman@example.edu", "CSE", "Associate Professor"]},
    "attendance": {"fields": ["student_code", "course_code", "date", "status", "session"], "required": ["student_code", "course_code", "date", "status"],
                   "example": ["STU0001", "CS201", "2026-11-20", "present", "1"]},
    "assessments": {"fields": ["student_code", "course_code", "assessment_title", "assessment_type", "max_marks", "date", "score"],
                    "required": ["student_code", "course_code", "assessment_title", "max_marks", "date", "score"],
                    "example": ["STU0001", "CS201", "Quiz 7", "quiz", "20", "2026-11-20", "15"]},
    "assignments": {"fields": ["student_code", "course_code", "assignment_title", "due_date", "status", "submitted_at", "score"],
                    "required": ["student_code", "course_code", "assignment_title", "due_date", "status"],
                    "example": ["STU0001", "CS201", "Assignment 8", "2026-11-22", "submitted", "2026-11-21", "8"]},
    "lms": {"fields": ["student_code", "course_code", "date", "logins", "resource_views", "quiz_attempts", "discussion_posts", "activity_minutes"],
            "required": ["student_code", "course_code", "date"], "example": ["STU0001", "CS201", "2026-11-23", "5", "12", "2", "1", "140"]},
}
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@router.get("/templates/{itype}")
async def template(itype: str, user=Depends(require_roles("admin", "mentor"))):
    spec = SPECS.get(itype) or (_ for _ in ()).throw(HTTPException(404, "Unknown import type"))
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(spec["fields"])
    w.writerow(spec["example"])
    return Response(buf.getvalue(), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{itype}-template.csv"'})


async def read_csv(file: UploadFile):
    raw = await file.read()
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "File too large (max 5 MB)")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(400, "File must be UTF-8 encoded CSV")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise HTTPException(400, "CSV has no header row")
    rows = list(reader)
    if len(rows) > 20000:
        raise HTTPException(400, "Too many rows (max 20,000)")
    return [h.strip() for h in reader.fieldnames], rows


def suggest(headers, fields):
    norm = {re.sub(r"[^a-z0-9]", "", h.lower()): h for h in headers}
    return {f: norm.get(re.sub(r"[^a-z0-9]", "", f)) for f in fields}


def is_date(v):
    try:
        date.fromisoformat(v)
        return True
    except ValueError:
        return False


def num(v, lo=0, hi=100000, integer=False):
    try:
        x = int(v) if integer else float(v)
    except (TypeError, ValueError):
        return None
    return x if lo <= x <= hi else None


async def lookups():
    return {
        "dept": {d["code"].upper(): d["id"] for d in await db.departments.find({}, {"_id": 0, "id": 1, "code": 1}).to_list(500)},
        "course": {c["code"].upper(): c["id"] for c in await db.courses.find({}, {"_id": 0, "id": 1, "code": 1}).to_list(1000)},
        "student": {s["student_code"].upper(): s["id"] for s in await db.students.find({}, {"_id": 0, "id": 1, "student_code": 1}).to_list(50000)},
        "mentor": {f["email"].lower(): f["id"] for f in await db.faculty.find({}, {"_id": 0, "id": 1, "email": 1}).to_list(2000)},
        "emails": {u["email"] for u in await db.users.find({}, {"_id": 0, "email": 1}).to_list(60000)},
        "fac_ids": {f["employee_id"].upper() for f in await db.faculty.find({}, {"_id": 0, "employee_id": 1}).to_list(2000)},
    }


def validate_row(itype, r, L, allowed):
    e = []
    g = lambda k: (r.get(k) or "").strip()
    for k in SPECS[itype]["required"]:
        if not g(k):
            e.append(f"{k} is required")
    if e:
        return None, e
    rec = {}
    if itype in ("students", "faculty"):
        if not EMAIL_RE.match(g("email")):
            e.append("invalid email")
        dep = L["dept"].get(g("department_code").upper())
        if not dep:
            e.append(f"unknown department {g('department_code')}")
        rec = {"name": g("name")[:100], "email": g("email").lower(), "department_id": dep}
        if itype == "students":
            yr = num(g("year"), 1, 6, True)
            if yr is None:
                e.append("year must be 1-6")
            if not is_date(g("enrollment_date")):
                e.append("enrollment_date must be YYYY-MM-DD")
            mentor = L["mentor"].get(g("mentor_email").lower()) if g("mentor_email") else None
            if g("mentor_email") and not mentor:
                e.append(f"unknown mentor {g('mentor_email')}")
            cids = [L["course"].get(c.strip().upper()) for c in g("course_codes").split(";") if c.strip()]
            if None in cids:
                e.append("unknown course code in course_codes")
            rec.update({"student_code": g("student_code").upper(), "program": g("program")[:80], "year": yr, "section": g("section")[:20], "mentor_id": mentor,
                        "academic_year": g("academic_year"), "enrollment_date": g("enrollment_date"), "course_ids": [c for c in cids if c], "status": "active"})
        else:
            rec.update({"employee_id": g("employee_id").upper(), "designation": g("designation")[:80] or "Assistant Professor", "active": True})
        return (rec if not e else None), e
    sid = L["student"].get(g("student_code").upper())
    cid = L["course"].get(g("course_code").upper())
    if not sid:
        e.append(f"unknown student {g('student_code')}")
    elif allowed is not None and sid not in allowed:
        e.append("student is not assigned to you")
    if not cid:
        e.append(f"unknown course {g('course_code')}")
    rec = {"student_id": sid, "course_id": cid}
    if itype == "attendance":
        st = g("status").lower()
        if st not in ("present", "absent", "late", "excused"):
            e.append("status must be present/absent/late/excused")
        if not is_date(g("date")):
            e.append("date must be YYYY-MM-DD")
        rec.update({"date": g("date"), "status": st, "session": g("session") or "1"})
    elif itype == "assessments":
        mx, sc = num(g("max_marks"), 0.01, 1000), num(g("score"), 0, 1000)
        if mx is None:
            e.append("max_marks must be 0-1000")
        if sc is None or (mx and sc > mx):
            e.append("score must be between 0 and max_marks")
        if not is_date(g("date")):
            e.append("date must be YYYY-MM-DD")
        t = (g("assessment_type") or "quiz").lower()
        if t not in ("quiz", "test", "midterm", "final", "lab", "project", "other"):
            e.append("invalid assessment_type")
        rec.update({"title": g("assessment_title")[:120], "type": t, "max_marks": mx, "date": g("date"), "score": sc})
    elif itype == "assignments":
        st = g("status").lower()
        if st not in ("submitted", "late", "missing", "pending"):
            e.append("status must be submitted/late/missing/pending")
        if not is_date(g("due_date")):
            e.append("due_date must be YYYY-MM-DD")
        if g("submitted_at") and not is_date(g("submitted_at")[:10]):
            e.append("submitted_at must be YYYY-MM-DD")
        sc = num(g("score"), 0, 1000) if g("score") else None
        rec.update({"title": g("assignment_title")[:120], "due_date": g("due_date"), "status": st, "submitted_at": g("submitted_at") or None, "score": sc})
    elif itype == "lms":
        if not is_date(g("date")):
            e.append("date must be YYYY-MM-DD")
        vals = {k: num(g(k) or "0", 0, 100000, True) for k in ("logins", "resource_views", "quiz_attempts", "discussion_posts", "activity_minutes")}
        if None in vals.values():
            e.append("engagement counts must be non-negative integers")
        rec.update({"date": g("date"), **vals})
    return (rec if not e else None), e


async def process(itype, file, mapping_json, user):
    if itype not in SPECS:
        raise HTTPException(404, "Unknown import type")
    if SPECS[itype].get("admin_only") and user["role"] != "admin":
        raise HTTPException(403, "Only administrators can import this data")
    headers, rows = await read_csv(file)
    mapping = suggest(headers, SPECS[itype]["fields"])
    if mapping_json:
        try:
            custom = json.loads(mapping_json)
        except ValueError:
            raise HTTPException(400, "Invalid column mapping")
        mapping.update({k: v for k, v in custom.items() if k in SPECS[itype]["fields"] and (v in headers or v in (None, ""))})
    L = await lookups()
    allowed = await allowed_student_ids(user)
    results, seen = [], set()
    for idx, raw in enumerate(rows, start=2):
        mapped = {f: (raw.get(h) if h else None) for f, h in mapping.items()}
        rec, errs = validate_row(itype, mapped, L, allowed)
        if rec:
            key = (rec.get("email") or rec.get("student_code") or rec.get("employee_id")) if itype in ("students", "faculty") else \
                (rec["student_id"], rec["course_id"], rec.get("date") or rec.get("title"), rec.get("session") or rec.get("title"))
            if itype == "students":
                if rec["student_code"] in L["student"] or rec["email"] in L["emails"]:
                    errs, rec = ["duplicate: student already exists"], None
            elif itype == "faculty":
                if rec["employee_id"] in L["fac_ids"] or rec["email"] in L["emails"]:
                    errs, rec = ["duplicate: faculty already exists"], None
            if rec and key in seen:
                errs, rec = ["duplicate row in file"], None
            seen.add(key)
        results.append({"row": idx, "data": mapped, "record": rec, "errors": errs})
    return headers, mapping, results


@router.post("/preview")
async def preview(type: str = Form(...), file: UploadFile = File(...), mapping: str = Form(None), user=Depends(require_roles("admin", "mentor"))):
    headers, mp, results = await process(type, file, mapping, user)
    return {"headers": headers, "mapping": mp, "fields": SPECS[type]["fields"], "required": SPECS[type]["required"], "total": len(results),
            "valid": sum(1 for r in results if r["record"]), "invalid": sum(1 for r in results if not r["record"]),
            "preview": [{"row": r["row"], "data": r["data"], "errors": r["errors"]} for r in results[:50]],
            "errors": [{"row": r["row"], "errors": r["errors"]} for r in results if r["errors"]][:200]}


async def upsert(coll, key, rec, user):
    ex = await db[coll].find_one(key, {"_id": 0})
    if ex:
        changes = {k: {"from": ex.get(k), "to": v} for k, v in rec.items() if ex.get(k) != v}
        await db[coll].update_one({"id": ex["id"]}, {"$set": {**rec, "updated_at": now_iso(), "updated_by": user["id"]}})
        if changes:
            await audit(user, "update", coll, ex["id"], f"Updated {coll} record via CSV import", changes)
        return "updated"
    await db[coll].insert_one({"id": new_id(), **key, **rec, "created_by": user["id"], "created_at": now_iso(), "updated_at": now_iso()})
    return "inserted"


async def parent(coll, key, extra):
    doc = await db[coll].find_one(key, {"_id": 0})
    if doc:
        return doc
    doc = {"id": new_id(), **key, **extra, "created_at": now_iso(), "updated_at": now_iso()}
    await db[coll].insert_one(doc)
    return doc


@router.post("/commit")
async def commit(type: str = Form(...), file: UploadFile = File(...), mapping: str = Form(None), user=Depends(require_roles("admin", "mentor"))):
    _, _, results = await process(type, file, mapping, user)
    summary = {"total": len(results), "inserted": 0, "updated": 0, "skipped": 0, "errors": []}
    touched = set()
    for r in results:
        rec = r["record"]
        if not rec:
            summary["skipped"] += 1
            summary["errors"].append({"row": r["row"], "errors": r["errors"]})
            continue
        if type == "students":
            sid = new_id()
            await db.students.insert_one({"id": sid, **rec, "semester_id": None, "risk": {"level": "insufficient", "score": None, "signals": []}, "metrics": {},
                                          "risk_history": [], "created_by": user["id"], "created_at": now_iso(), "updated_at": now_iso()})
            await db.users.insert_one({"id": new_id(), "email": rec["email"], "name": rec["name"], "role": "student", "student_id": sid,
                                       "password_hash": hash_password(secrets.token_urlsafe(16)), "active": True, "created_at": now_iso()})
            touched.add(sid)
            out = "inserted"
        elif type == "faculty":
            fid = new_id()
            await db.faculty.insert_one({"id": fid, **rec, "created_by": user["id"], "created_at": now_iso(), "updated_at": now_iso()})
            await db.users.insert_one({"id": new_id(), "email": rec["email"], "name": rec["name"], "role": "mentor", "faculty_id": fid,
                                       "password_hash": hash_password(secrets.token_urlsafe(16)), "active": True, "created_at": now_iso()})
            out = "inserted"
        elif type == "attendance":
            out = await upsert("attendance", {k: rec[k] for k in ("student_id", "course_id", "date", "session")}, {"status": rec["status"]}, user)
        elif type == "assessments":
            a = await parent("assessments", {"title": rec["title"], "course_id": rec["course_id"]}, {"type": rec["type"], "max_marks": rec["max_marks"], "date": rec["date"]})
            if rec["score"] > a["max_marks"]:
                summary["skipped"] += 1
                summary["errors"].append({"row": r["row"], "errors": ["score exceeds existing assessment max_marks"]})
                continue
            out = await upsert("assessment_results", {"assessment_id": a["id"], "student_id": rec["student_id"]},
                               {"score": rec["score"], "course_id": a["course_id"], "date": a["date"], "max_marks": a["max_marks"], "pct": round(rec["score"] / a["max_marks"] * 100, 1)}, user)
        elif type == "assignments":
            a = await parent("assignments", {"title": rec["title"], "course_id": rec["course_id"]}, {"due_date": rec["due_date"], "max_marks": 10, "description": ""})
            out = await upsert("submissions", {"assignment_id": a["id"], "student_id": rec["student_id"]},
                               {"status": rec["status"], "submitted_at": rec["submitted_at"], "score": rec["score"], "course_id": a["course_id"], "due_date": a["due_date"]}, user)
        else:
            out = await upsert("lms_engagement", {k: rec[k] for k in ("student_id", "course_id", "date")},
                               {k: rec[k] for k in ("logins", "resource_views", "quiz_attempts", "discussion_posts", "activity_minutes")} | {"source": "csv"}, user)
        summary[out] += 1
        if rec.get("student_id"):
            touched.add(rec["student_id"])
    summary["errors"] = summary["errors"][:200]
    cfg = None
    for sid in touched:
        await risk_engine.evaluate_student(sid, cfg=cfg)
    log = {"id": new_id(), "type": type, "filename": file.filename, "by": user["id"], "by_name": user["name"],
           **{k: summary[k] for k in ("total", "inserted", "updated", "skipped")}, "created_at": now_iso()}
    await db.imports.insert_one(log)
    await audit(user, "import", type, log["id"], f"Imported {type}: {summary['inserted']} new, {summary['updated']} updated, {summary['skipped']} skipped")
    summary["risk_recalculated"] = len(touched)
    return summary


@router.get("")
async def import_history(page: int = 1, page_size: int = 10, user=Depends(require_roles("admin", "mentor"))):
    q = {} if user["role"] == "admin" else {"by": user["id"]}
    return await paginate("imports", q, page, page_size)
