from datetime import timedelta
from collections import defaultdict
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from core import (db, now_utc, today_str, get_current_user, require_roles, student_scope, allowed_student_ids,
                  ensure_student_access, enrich, regex, to_csv, week_start, audit, ACTIVE_INTERVENTION, OPEN_ALERT, get_university)
from risk_engine import ATT_VAL, lms_value

router = APIRouter()
STAFF = ("admin", "mentor")
LEVELS = ["low", "moderate", "high", "critical", "insufficient"]
STUDENT_TIPS = {
    "attendance": "Your attendance in recent weeks is lower than your usual pattern. Attending regularly makes it easier to keep up — consider talking to your mentor if something is getting in the way.",
    "assessment": "Recent assessment results are below your earlier average. A short revision plan for the upcoming topics can help you get back on track.",
    "assignment": "A few recent assignments are outstanding. Planning submissions a few days before the due date can make deadlines easier to manage.",
    "lms": "You have been using the course materials less than usual. Regularly reviewing resources and quizzes on the LMS can reinforce your learning.",
}


def p(v, nd=1):
    return None if v is None else round(v, nd)


def avg(xs):
    return sum(xs) / len(xs) if xs else None


async def filtered_students(request: Request, user, proj=None):
    qp = request.query_params
    q = {"status": {"$ne": "inactive"}, **student_scope(user)}
    for param, field in [("department_id", "department_id"), ("section", "section"), ("semester_id", "semester_id"),
                         ("academic_year", "academic_year"), ("course_id", "course_ids"), ("risk_level", "risk.level"), ("program", "program")]:
        if qp.get(param) not in (None, "", "all"):
            q[field] = qp[param]
    if user["role"] == "admin" and qp.get("mentor_id") not in (None, "", "all"):
        q["mentor_id"] = qp["mentor_id"]
    return await db.students.find(q, proj or {"_id": 0, "risk_history": 0, "risk.signals": 0}).to_list(10000)


async def weekly_series(sids, since, until=None, course_id=None):
    until = until or today_str()
    base = {"student_id": {"$in": sids}}
    if course_id:
        base["course_id"] = course_id
    rng = {"$gte": since, "$lte": until}
    weeks = defaultdict(lambda: {"att": [], "res": [], "sub": [], "lms": 0.0, "lms_students": set()})
    async for a in db.attendance.find({**base, "date": rng}, {"_id": 0, "date": 1, "status": 1}):
        v = ATT_VAL.get(a["status"])
        if v is not None:
            weeks[week_start(a["date"])]["att"].append(v)
    async for r in db.assessment_results.find({**base, "date": rng}, {"_id": 0, "date": 1, "pct": 1}):
        weeks[week_start(r["date"])]["res"].append(r["pct"])
    async for s in db.submissions.find({**base, "due_date": rng, "status": {"$ne": "pending"}}, {"_id": 0, "due_date": 1, "status": 1}):
        weeks[week_start(s["due_date"])]["sub"].append(1 if s["status"] in ("submitted", "late") else 0)
    async for e in db.lms_engagement.find({**base, "date": rng}, {"_id": 0}):
        w = weeks[week_start(e["date"])]
        w["lms"] += lms_value(e)
        w["lms_students"].add(e["student_id"])
    out = []
    for wk in sorted(weeks):
        w = weeks[wk]
        out.append({"week": wk, "attendance": p(avg(w["att"]) * 100) if w["att"] else None,
                    "assessment": p(avg(w["res"])), "completion": p(avg(w["sub"]) * 100) if w["sub"] else None,
                    "engagement": p(w["lms"] / len(w["lms_students"])) if w["lms_students"] else None})
    return out


@router.get("/analytics/overview", tags=["analytics"])
async def overview(request: Request, user=Depends(require_roles(*STAFF))):
    qp = request.query_params
    students = await filtered_students(request, user)
    sids = [s["id"] for s in students]
    t = today_str()
    since = qp.get("date_from") or (now_utc() - timedelta(days=84)).date().isoformat()
    levels = defaultdict(int)
    for s in students:
        levels[(s.get("risk") or {}).get("level", "insufficient")] += 1
    ints = await db.interventions.find({"student_id": {"$in": sids}}, {"_id": 0, "status": 1, "follow_up_date": 1}).to_list(20000)
    int_status = defaultdict(int)
    for i in ints:
        int_status[i["status"]] += 1
    overdue = sum(1 for i in ints if i["status"] in ACTIVE_INTERVENTION and i.get("follow_up_date") and i["follow_up_date"] < t)
    depts = {d["id"]: d for d in await db.departments.find({}, {"_id": 0}).to_list(100)}
    dept = defaultdict(lambda: {lv: 0 for lv in LEVELS} | {"scores": []})
    for s in students:
        r = s.get("risk") or {}
        d = dept[s.get("department_id")]
        d[r.get("level", "insufficient")] += 1
        if r.get("score") is not None:
            d["scores"].append(r["score"])
    dept_rows = [{"department": depts.get(k, {}).get("code", "—"), "department_name": depts.get(k, {}).get("name", "Unassigned"),
                  **{lv: v[lv] for lv in LEVELS}, "avg_score": p(avg(v["scores"]))} for k, v in dept.items()]
    buckets = ["<40", "40-49", "50-59", "60-69", "70-79", "80-89", "90+"]
    perf = {b: 0 for b in buckets}
    for s in students:
        a = (s.get("metrics") or {}).get("assessment_avg")
        if a is None:
            continue
        perf[buckets[0] if a < 40 else buckets[min(6, int(a // 10) - 3)]] += 1
    eng = {"Increasing": 0, "Stable": 0, "Declining": 0, "No data": 0}
    for s in students:
        m = s.get("metrics") or {}
        c = m.get("engagement_change")
        eng["No data" if c is None else "Increasing" if c >= 10 else "Declining" if c <= -10 else "Stable"] += 1
    alerts = await db.risk_alerts.find({"student_id": {"$in": sids}, "created_at": {"$gte": since}}, {"_id": 0, "created_at": 1, "level": 1}).to_list(20000)
    aot = defaultdict(lambda: {"moderate": 0, "high": 0, "critical": 0})
    for a in alerts:
        aot[week_start(a["created_at"])][a["level"]] += 1
    kpis = {
        "total_students": len(students),
        "total_faculty": await db.faculty.count_documents({"active": True}),
        "total_departments": await db.departments.count_documents({}),
        "total_courses": await db.courses.count_documents({}),
        "high_risk": levels["high"] + levels["critical"], "critical_risk": levels["critical"],
        "moderate_risk": levels["moderate"], "low_risk": levels["low"], "insufficient_data": levels["insufficient"],
        "active_interventions": sum(int_status[s] for s in ACTIVE_INTERVENTION), "overdue_interventions": overdue,
        "risk_increased": sum(1 for s in students if (s.get("risk") or {}).get("trend") == "increasing"),
        "improving": sum(1 for s in students if (s.get("risk") or {}).get("improving") or (s.get("risk") or {}).get("trend") == "decreasing"),
        "open_alerts": await db.risk_alerts.count_documents({"student_id": {"$in": sids}, "status": {"$in": OPEN_ALERT}}),
        "new_alerts": await db.risk_alerts.count_documents({"student_id": {"$in": sids}, "status": "new"}),
    }
    return {
        "kpis": kpis,
        "risk_distribution": [{"level": lv, "count": levels[lv]} for lv in LEVELS],
        "department_comparison": sorted(dept_rows, key=lambda r: r["department"]),
        "weekly": await weekly_series(sids, since, qp.get("date_to"), qp.get("course_id") or None),
        "alerts_over_time": [{"week": k, **v} for k, v in sorted(aot.items())],
        "intervention_status": [{"status": k, "count": int_status[k]} for k in ACTIVE_INTERVENTION + ["completed", "cancelled"]],
        "performance_distribution": [{"bucket": b, "count": perf[b]} for b in buckets],
        "engagement_overview": [{"label": k, "count": v} for k, v in eng.items()],
    }


@router.get("/analytics/caseload", tags=["analytics"])
async def caseload(request: Request, user=Depends(require_roles(*STAFF))):
    students = await filtered_students(request, user)
    sids = [s["id"] for s in students]
    t = today_str()
    soon = (now_utc() + timedelta(days=14)).date().isoformat()
    ints = await db.interventions.find({"student_id": {"$in": sids}, "status": {"$in": ACTIVE_INTERVENTION}}, {"_id": 0, "history": 0}).to_list(5000)
    open_alerts = {a["student_id"]: a for a in await db.risk_alerts.find({"student_id": {"$in": sids}, "status": {"$in": OPEN_ALERT}}, {"_id": 0, "history": 0, "signals": 0}).to_list(5000)}
    overdue_by = defaultdict(int)
    for i in ints:
        if i.get("follow_up_date") and i["follow_up_date"] < t:
            overdue_by[i["student_id"]] += 1

    def priority(s):
        r = s.get("risk") or {}
        return (r.get("score") or 0) + (15 if s["id"] in open_alerts and open_alerts[s["id"]]["status"] == "new" else 0) + 10 * overdue_by[s["id"]]
    pri = sorted([s for s in students if s["id"] in open_alerts or overdue_by[s["id"]]], key=priority, reverse=True)[:10]
    lite = lambda s: {"id": s["id"], "name": s["name"], "student_code": s["student_code"], "risk": {k: (s.get("risk") or {}).get(k) for k in ("score", "level", "trend", "explanation")},
                      "metrics": s.get("metrics"), "alert": {k: open_alerts[s["id"]].get(k) for k in ("id", "status", "level")} if s["id"] in open_alerts else None,
                      "overdue": overdue_by[s["id"]]}
    upcoming = await enrich(sorted([i for i in ints if i.get("follow_up_date") and t <= i["follow_up_date"] <= soon], key=lambda i: i["follow_up_date"]))
    overdue = await enrich(sorted([i for i in ints if i.get("follow_up_date") and i["follow_up_date"] < t], key=lambda i: i["follow_up_date"]))
    improved = [lite(s) for s in students if (s.get("risk") or {}).get("improving") or (s.get("risk") or {}).get("trend") == "decreasing"][:10]
    return {"priority": [lite(s) for s in pri], "upcoming": upcoming[:15], "overdue": overdue[:15], "improved": improved,
            "pending_interventions": len(ints)}


def course_breakdown(att, res, courses):
    out = defaultdict(lambda: {"att": [], "res": [], "absent": 0, "sessions": 0})
    for a in att:
        c = out[a["course_id"]]
        c["sessions"] += 1
        if a["status"] == "absent":
            c["absent"] += 1
        v = ATT_VAL.get(a["status"])
        if v is not None:
            c["att"].append(v)
    for r in res:
        out[r["course_id"]]["res"].append(r["pct"])
    return [{"course_id": k, "course": courses.get(k, {}).get("code"), "course_name": courses.get(k, {}).get("name"),
             "attendance": p(avg(v["att"]) * 100) if v["att"] else None, "sessions": v["sessions"], "absences": v["absent"],
             "assessment_avg": p(avg(v["res"]))} for k, v in out.items()]


async def build_profile(sid, user):
    s = await db.students.find_one({"id": sid}, {"_id": 0})
    if not s:
        raise HTTPException(404, "Student not found")
    s = (await enrich([s]))[0]
    courses = {c["id"]: c for c in await db.courses.find({}, {"_id": 0, "id": 1, "code": 1, "name": 1}).to_list(500)}
    att = await db.attendance.find({"student_id": sid}, {"_id": 0}).sort("date", -1).to_list(5000)
    res = await enrich(await db.assessment_results.find({"student_id": sid}, {"_id": 0}).sort("date", -1).to_list(2000))
    subs = await enrich(await db.submissions.find({"student_id": sid}, {"_id": 0}).sort("due_date", -1).to_list(2000))
    lms = await db.lms_engagement.find({"student_id": sid}, {"_id": 0}).sort("date", 1).to_list(2000)
    since = (now_utc() - timedelta(days=120)).date().isoformat()
    weekly = await weekly_series([sid], since)
    is_student = user["role"] == "student"
    sess_q = {"student_id": sid}
    int_q = {"student_id": sid}
    if is_student:
        sess_q["shared_with_student"] = True
        int_q["shared_with_student"] = True
    sessions = await enrich(await db.mentoring_sessions.find(sess_q, {"_id": 0}).sort("date", -1).to_list(200))
    ints = await enrich(await db.interventions.find(int_q, {"_id": 0}).sort("created_at", -1).to_list(200))
    alerts = [] if is_student else await db.risk_alerts.find({"student_id": sid}, {"_id": 0}).sort("created_at", -1).to_list(100)
    for x in sessions:
        if is_student or (user["role"] == "mentor" and x.get("mentor_id") != user.get("faculty_id")):
            x.pop("private_notes", None)
    if is_student:
        ints = [{k: i.get(k) for k in ("id", "type", "shared_recommendation", "meeting_date", "follow_up_date", "status", "mentor_name", "created_at")} for i in ints]
    sub_stats = defaultdict(int)
    for x in subs:
        sub_stats[x["status"]] += 1
    due = [x for x in subs if x["status"] != "pending"]
    lms_weekly = defaultdict(lambda: {"logins": 0, "resource_views": 0, "quiz_attempts": 0, "discussion_posts": 0, "activity_minutes": 0})
    for e in lms:
        w = lms_weekly[e["date"]]
        for k in w:
            w[k] += e.get(k, 0)
    history = [{"date": a["created_at"][:10], "kind": "alert", "title": f"{a['level'].title()} risk alert ({a['status']})", "detail": a["explanation"]} for a in alerts]
    history += [{"date": i["created_at"][:10], "kind": "intervention", "title": f"Intervention: {(i.get('type') or '').replace('_', ' ')}", "detail": i.get("description") or i.get("shared_recommendation") or ""} for i in ints]
    history += [{"date": x["date"], "kind": "session", "title": f"Mentoring session ({x['mode'].replace('_', ' ')})", "detail": x.get("shared_notes") if is_student else x.get("summary")} for x in sessions]
    history += [{"date": r["date"], "kind": "assessment", "title": f"{r.get('assessment_name')} — {r['pct']}%", "detail": r.get("course_name")} for r in res[:30]]
    history += [{"date": a["date"], "kind": "absence", "title": f"Absent — {courses.get(a['course_id'], {}).get('code')}", "detail": ""} for a in att if a["status"] == "absent"][:30]
    history.sort(key=lambda h: h["date"], reverse=True)
    risk = s.get("risk") or {}
    out = {
        "student": {k: v for k, v in s.items() if k not in ("risk", "risk_history")},
        "metrics": s.get("metrics") or {},
        "attendance": {"records": att[:60], "by_course": course_breakdown(att, [], courses), "recent_absences": [a | {"course": courses.get(a["course_id"], {}).get("code")} for a in att if a["status"] == "absent"][:10],
                       "counts": {k: sum(1 for a in att if a["status"] == k) for k in ("present", "absent", "late", "excused")}},
        "assessments": {"records": res, "by_course": [c for c in course_breakdown([], res, courses) if c["assessment_avg"] is not None]},
        "assignments": {"records": subs, "stats": {"total": len(subs), "submitted": sub_stats["submitted"], "late": sub_stats["late"], "missing": sub_stats["missing"], "pending": sub_stats["pending"],
                                                   "completion_rate": p((sub_stats["submitted"] + sub_stats["late"]) / len(due) * 100) if due else None}},
        "lms": {"available": bool(lms), "weekly": [{"week": k, **v} for k, v in sorted(lms_weekly.items())]},
        "weekly": weekly, "sessions": sessions, "interventions": ints, "history": history[:100],
    }
    sig = {x["key"]: x for x in risk.get("signals", [])}
    if is_student:
        out["guidance"] = [STUDENT_TIPS[k] for k, v in sig.items() if v.get("detected")] or [
            "You are keeping a steady pace compared with your own earlier weeks — keep it up!" if risk.get("level") != "insufficient"
            else "As more of your coursework is recorded, you will see personalised progress insights here."]
        out["progress"] = [{"key": k, "label": v["label"], "earlier": v.get("baseline"), "recent": v.get("recent"), "change_pct": v.get("change_pct"), "available": v.get("available")} for k, v in sig.items()]
    else:
        out["risk"] = risk
        out["risk_history"] = s.get("risk_history") or []
        out["alerts"] = alerts
    return out


@router.get("/students/{sid}/profile", tags=["students"])
async def student_profile(sid: str, user=Depends(get_current_user)):
    if sid == "me" or user["role"] == "student":
        if user["role"] != "student" or (sid not in ("me", user.get("student_id"))):
            raise HTTPException(403, "You are not authorised to access this student")
        sid = user["student_id"]
    else:
        await ensure_student_access(user, sid)
    return await build_profile(sid, user)


@router.get("/analytics/me", tags=["analytics"])
async def student_dashboard(user=Depends(require_roles("student"))):
    prof = await build_profile(user["student_id"], user)
    uni = await get_university()
    sem = await db.semesters.find_one({"id": prof["student"].get("semester_id")}, {"_id": 0}) or await db.semesters.find_one({"is_current": True}, {"_id": 0})
    courses = await db.courses.find({"id": {"$in": prof["student"].get("course_ids", [])}}, {"_id": 0}).to_list(50)
    notes = await db.notifications.find({"user_id": user["id"]}, {"_id": 0}).sort("created_at", -1).to_list(5)
    upcoming = [x for x in prof["assignments"]["records"] if x["status"] == "pending"]
    return {**prof, "semester": sem, "courses": courses, "notifications": notes, "upcoming_assignments": upcoming, "university": uni["name"]}


@router.get("/search", tags=["search"])
async def global_search(q: str, user=Depends(get_current_user)):
    if len(q.strip()) < 2:
        return {"students": [], "faculty": [], "courses": [], "alerts": [], "interventions": []}
    r = regex(q)
    out = {"courses": await db.courses.find({"$or": [{"name": r}, {"code": r}]}, {"_id": 0, "id": 1, "code": 1, "name": 1}).to_list(5)}
    if user["role"] == "student":
        return {**out, "students": [], "faculty": [], "alerts": [], "interventions": []}
    scope = student_scope(user)
    out["students"] = await db.students.find({**scope, "$or": [{"name": r}, {"student_code": r}, {"email": r}]}, {"_id": 0, "id": 1, "name": 1, "student_code": 1, "risk.level": 1}).to_list(6)
    out["faculty"] = await db.faculty.find({"$or": [{"name": r}, {"email": r}, {"employee_id": r}]}, {"_id": 0, "id": 1, "name": 1, "designation": 1}).to_list(5) if user["role"] == "admin" else []
    ids = await allowed_student_ids(user)
    match = [s["id"] for s in await db.students.find({**scope, "$or": [{"name": r}, {"student_code": r}]}, {"_id": 0, "id": 1}).to_list(50)]
    if ids is not None:
        match = [m for m in match if m in ids]
    out["alerts"] = await enrich(await db.risk_alerts.find({"student_id": {"$in": match}}, {"_id": 0, "id": 1, "student_id": 1, "level": 1, "status": 1}).sort("created_at", -1).to_list(5))
    out["interventions"] = await enrich(await db.interventions.find({"student_id": {"$in": match}}, {"_id": 0, "id": 1, "student_id": 1, "type": 1, "status": 1}).sort("created_at", -1).to_list(5))
    return out


# ---------------- Reports ----------------
REPORTS = {
    "risk-distribution": "Academic risk distribution", "attendance": "Attendance report", "assessment": "Assessment performance report",
    "assignment": "Assignment completion report", "department-risk": "Department risk comparison", "mentor-interventions": "Mentor intervention report",
    "intervention-outcomes": "Intervention outcome report", "academic-trend": "Academic trend report",
}


def col(*pairs):
    return [{"key": k, "label": l} for k, l in pairs]


async def build_report(rtype, request, user):
    qp = request.query_params
    students = await filtered_students(request, user)
    sids = [s["id"] for s in students]
    df, dt = qp.get("date_from"), qp.get("date_to")
    rng = {}
    if df:
        rng["$gte"] = df
    if dt:
        rng["$lte"] = dt
    base = {"student_id": {"$in": sids}}
    if qp.get("course_id") not in (None, "", "all"):
        base["course_id"] = qp["course_id"]
    courses = {c["id"]: c for c in await db.courses.find({}, {"_id": 0}).to_list(500)}
    if rtype == "risk-distribution":
        cnt = defaultdict(int)
        for s in students:
            cnt[(s.get("risk") or {}).get("level", "insufficient")] += 1
        rows = [{"level": lv, "students": cnt[lv], "share_pct": p(cnt[lv] / len(students) * 100) if students else 0} for lv in LEVELS]
        return col(("level", "Risk level"), ("students", "Students"), ("share_pct", "Share %")), rows
    if rtype == "attendance":
        agg = defaultdict(lambda: defaultdict(int))
        q = {**base, **({"date": rng} if rng else {})}
        async for a in db.attendance.find(q, {"_id": 0, "course_id": 1, "status": 1}):
            agg[a["course_id"]][a["status"]] += 1
        rows = []
        for cid, c in agg.items():
            counted = c["present"] + c["late"] + c["absent"]
            rows.append({"course": courses.get(cid, {}).get("code"), "course_name": courses.get(cid, {}).get("name"), "present": c["present"], "late": c["late"],
                         "absent": c["absent"], "excused": c["excused"], "attendance_pct": p((c["present"] + 0.75 * c["late"]) / counted * 100) if counted else None})
        return col(("course", "Course"), ("course_name", "Name"), ("present", "Present"), ("late", "Late"), ("absent", "Absent"), ("excused", "Excused"), ("attendance_pct", "Attendance %")), sorted(rows, key=lambda r: r["course"] or "")
    if rtype == "assessment":
        q = {**base, **({"date": rng} if rng else {})}
        agg = defaultdict(list)
        async for r in db.assessment_results.find(q, {"_id": 0, "assessment_id": 1, "pct": 1}):
            agg[r["assessment_id"]].append(r["pct"])
        ass = {a["id"]: a for a in await db.assessments.find({"id": {"$in": list(agg)}}, {"_id": 0}).to_list(2000)}
        rows = [{"assessment": ass[k]["title"], "course": courses.get(ass[k]["course_id"], {}).get("code"), "type": ass[k]["type"], "date": ass[k]["date"],
                 "results": len(v), "avg_pct": p(avg(v)), "min_pct": p(min(v)), "max_pct": p(max(v))} for k, v in agg.items() if k in ass]
        return col(("assessment", "Assessment"), ("course", "Course"), ("type", "Type"), ("date", "Date"), ("results", "Results"), ("avg_pct", "Average %"), ("min_pct", "Min %"), ("max_pct", "Max %")), sorted(rows, key=lambda r: r["date"], reverse=True)
    if rtype == "assignment":
        q = {**base, **({"due_date": rng} if rng else {})}
        agg = defaultdict(lambda: defaultdict(int))
        async for s in db.submissions.find(q, {"_id": 0, "assignment_id": 1, "status": 1}):
            agg[s["assignment_id"]][s["status"]] += 1
        asg = {a["id"]: a for a in await db.assignments.find({"id": {"$in": list(agg)}}, {"_id": 0}).to_list(2000)}
        rows = []
        for k, c in agg.items():
            if k not in asg:
                continue
            due = c["submitted"] + c["late"] + c["missing"]
            rows.append({"assignment": asg[k]["title"], "course": courses.get(asg[k]["course_id"], {}).get("code"), "due_date": asg[k]["due_date"], "submitted": c["submitted"],
                         "late": c["late"], "missing": c["missing"], "pending": c["pending"], "completion_pct": p((c["submitted"] + c["late"]) / due * 100) if due else None})
        return col(("assignment", "Assignment"), ("course", "Course"), ("due_date", "Due"), ("submitted", "Submitted"), ("late", "Late"), ("missing", "Missing"), ("pending", "Pending"), ("completion_pct", "Completion %")), sorted(rows, key=lambda r: r["due_date"], reverse=True)
    if rtype == "department-risk":
        ov = await overview(request, user)
        return col(("department_name", "Department"), ("low", "Low"), ("moderate", "Moderate"), ("high", "High"), ("critical", "Critical"), ("insufficient", "Insufficient data"), ("avg_score", "Avg risk score")), ov["department_comparison"]
    if rtype in ("mentor-interventions", "intervention-outcomes"):
        q = {"student_id": {"$in": sids}}
        if rng:
            q["created_at"] = {k: v if k == "$gte" else v + "T23:59:59" for k, v in rng.items()}
        ints = await db.interventions.find(q, {"_id": 0, "history": 0}).to_list(20000)
        t = today_str()
        score_now = {s["id"]: (s.get("risk") or {}).get("score") for s in students}
        key = "mentor_id" if rtype == "mentor-interventions" else "type"
        agg = defaultdict(lambda: {"total": 0, "active": 0, "completed": 0, "cancelled": 0, "overdue": 0, "deltas": []})
        for i in ints:
            a = agg[i.get(key)]
            a["total"] += 1
            a["active"] += i["status"] in ACTIVE_INTERVENTION
            a["completed"] += i["status"] == "completed"
            a["cancelled"] += i["status"] == "cancelled"
            a["overdue"] += i["status"] in ACTIVE_INTERVENTION and bool(i.get("follow_up_date")) and i["follow_up_date"] < t
            if i["status"] == "completed" and i.get("risk_score_at_creation") is not None and score_now.get(i["student_id"]) is not None:
                a["deltas"].append(score_now[i["student_id"]] - i["risk_score_at_creation"])
        names = {f["id"]: f["name"] for f in await db.faculty.find({}, {"_id": 0, "id": 1, "name": 1}).to_list(500)}
        rows = [{"group": names.get(k, "—") if key == "mentor_id" else (k or "other").replace("_", " "), "total": v["total"], "active": v["active"], "completed": v["completed"],
                 "cancelled": v["cancelled"], "overdue": v["overdue"], "completion_pct": p(v["completed"] / v["total"] * 100) if v["total"] else None,
                 "avg_risk_change": p(avg(v["deltas"]))} for k, v in agg.items()]
        label = "Mentor" if key == "mentor_id" else "Intervention type"
        return col(("group", label), ("total", "Total"), ("active", "Active"), ("completed", "Completed"), ("cancelled", "Cancelled"), ("overdue", "Overdue"), ("completion_pct", "Completion %"), ("avg_risk_change", "Avg risk change after")), sorted(rows, key=lambda r: -r["total"])
    if rtype == "academic-trend":
        since = df or (now_utc() - timedelta(days=84)).date().isoformat()
        rows = await weekly_series(sids, since, dt, base.get("course_id"))
        return col(("week", "Week of"), ("attendance", "Attendance %"), ("assessment", "Assessment avg %"), ("completion", "Assignment completion %"), ("engagement", "LMS engagement / student")), rows
    raise HTTPException(404, "Unknown report")


@router.get("/reports", tags=["reports"])
async def list_reports(user=Depends(require_roles(*STAFF))):
    return [{"key": k, "title": v} for k, v in REPORTS.items()]


@router.get("/reports/{rtype}", tags=["reports"])
async def get_report(rtype: str, request: Request, format: str = "json", user=Depends(require_roles(*STAFF))):
    columns, rows = await build_report(rtype, request, user)
    if format == "csv":
        await audit(user, "export", "report", rtype, f"Exported report {rtype}")
        return Response(to_csv(rows, [(c["key"], c["label"]) for c in columns]), media_type="text/csv",
                        headers={"Content-Disposition": f'attachment; filename="{rtype}-report.csv"'})
    return {"key": rtype, "title": REPORTS.get(rtype), "columns": columns, "rows": rows, "generated_at": now_utc().isoformat()}
