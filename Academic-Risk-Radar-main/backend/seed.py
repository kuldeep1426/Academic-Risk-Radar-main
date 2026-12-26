import asyncio
import os
import random
import sys
from datetime import date, timedelta, datetime, timezone
from core import db, new_id, now_iso, hash_password, DEFAULT_RISK_CONFIG, DEFAULT_UNIVERSITY, notify, notify_admins
import risk_engine

DEPTS = [("CSE", "Computer Science & Engineering", "B.Tech Computer Science"), ("ECE", "Electronics & Communication", "B.Tech Electronics"),
         ("ME", "Mechanical Engineering", "B.Tech Mechanical"), ("BBA", "Business Administration", "Bachelor of Business Administration"),
         ("MATH", "Mathematics & Statistics", "B.Sc Mathematics")]
COURSES = [("CS201", "Data Structures", "CSE"), ("CS305", "Database Systems", "CSE"), ("EC210", "Digital Electronics", "ECE"), ("EC320", "Signals & Systems", "ECE"),
           ("ME220", "Thermodynamics", "ME"), ("ME330", "Fluid Mechanics", "ME"), ("BA201", "Principles of Management", "BBA"), ("BA310", "Financial Accounting", "BBA"),
           ("MA201", "Linear Algebra", "MATH"), ("MA305", "Probability & Statistics", "MATH")]
MENTORS = [("Dr. Anita Sharma", "CSE"), ("Dr. Marcus Webb", "CSE"), ("Dr. Leela Krishnan", "ECE"), ("Dr. Omar Haddad", "ECE"),
           ("Dr. Sofia Martins", "ME"), ("Dr. Daniel Okafor", "BBA"), ("Dr. Hannah Kim", "BBA"), ("Dr. Rajiv Menon", "MATH")]
FIRST = ["Aarav", "Maya", "Liam", "Zara", "Noah", "Ishita", "Ethan", "Chloe", "Arjun", "Amara", "Lucas", "Priya", "Mateo", "Sana", "Oliver", "Leah",
         "Kabir", "Nora", "Ravi", "Elena", "Samuel", "Aisha", "Daniel", "Mei", "Felix", "Tara", "Hugo", "Anika", "Jonah", "Riya"]
LAST = ["Patel", "Johnson", "Nguyen", "Garcia", "Iyer", "Chen", "Okoye", "Silva", "Kapoor", "Brown", "Reddy", "Müller", "Rossi", "Das", "Khan",
        "Fernandes", "Taylor", "Ahmed", "Singh", "Lopez"]
DAYS = 84
# pattern -> (baseline, recent) for attendance prob, assessment mean %, completion prob, lms weekly logins
PATTERNS = {
    "stable": ((0.9, 76, 0.93, 6), (0.9, 76, 0.93, 6)),
    "multi": ((0.92, 80, 0.95, 7), (0.66, 55, 0.55, 2)),
    "attendance": ((0.93, 74, 0.92, 6), (0.62, 72, 0.9, 6)),
    "assessment": ((0.9, 82, 0.92, 6), (0.88, 56, 0.9, 5)),
    "assignment": ((0.9, 75, 0.96, 6), (0.88, 73, 0.5, 5)),
    "improving": ((0.7, 58, 0.68, 3), (0.93, 76, 0.97, 7)),
    "insufficient": ((0.85, 70, 0.9, 0), (0.85, 70, 0.9, 0)),
}


def pattern_for(i):
    order = ["stable"] * 40 + ["multi"] * 18 + ["attendance"] * 6 + ["assessment"] * 6 + ["assignment"] * 5 + ["improving"] * 15 + ["insufficient"] * 10
    return order[i]


async def seed(force=False):
    if await db.users.count_documents({}) and not force:
        print("Database already contains users; skipping seed (use --reset with ALLOW_DEMO_RESET=true).")
        return False
    rnd = random.Random(42)
    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=DAYS)
    mid = today - timedelta(days=DEFAULT_RISK_CONFIG["observation_days"])
    ts = now_iso()
    pw = {r: hash_password(p) for r, p in (("admin", "Admin@123"), ("mentor", "Mentor@123"), ("student", "Student@123"))}

    sems = [{"id": new_id(), "name": "Fall 2025", "academic_year": "2025-26", "start_date": "2025-08-04", "end_date": "2025-12-19", "is_current": False},
            {"id": new_id(), "name": "Spring 2026", "academic_year": "2025-26", "start_date": "2026-01-12", "end_date": "2026-05-22", "is_current": False},
            {"id": new_id(), "name": "Fall 2026", "academic_year": "2026-27", "start_date": (start - timedelta(days=14)).isoformat(),
             "end_date": (today + timedelta(days=21)).isoformat(), "is_current": True}]
    cur = sems[-1]
    for s in sems:
        s["created_at"] = ts
    await db.semesters.insert_many([dict(s) for s in sems])
    depts = {}
    for code, name, prog in DEPTS:
        depts[code] = {"id": new_id(), "code": code, "name": name, "description": f"Department of {name}", "program": prog, "created_at": ts}
    await db.departments.insert_many([dict(d) for d in depts.values()])
    courses = {}
    for code, name, dc in COURSES:
        courses[code] = {"id": new_id(), "code": code, "name": name, "department_id": depts[dc]["id"], "credits": 4 if code.endswith("1") else 3, "semester_id": cur["id"], "created_at": ts}
    await db.courses.insert_many([dict(c) for c in courses.values()])
    sections = [{"id": new_id(), "name": n, "department_id": d["id"], "year": y, "academic_year": "2026-27", "created_at": ts}
                for d in depts.values() for y in (2, 3) for n in ("A", "B")]
    await db.sections.insert_many(sections)

    admin_id = new_id()
    users = [{"id": admin_id, "email": "admin@riskradar.edu", "name": "Grace Thompson", "role": "admin", "password_hash": pw["admin"], "active": True, "created_at": ts}]
    faculty = []
    for i, (name, dc) in enumerate(MENTORS, start=1):
        fid = new_id()
        faculty.append({"id": fid, "employee_id": f"FAC{100 + i}", "name": name, "email": f"mentor{i}@riskradar.edu", "department_id": depts[dc]["id"],
                        "designation": rnd.choice(["Assistant Professor", "Associate Professor", "Professor"]), "active": True, "created_at": ts})
        users.append({"id": new_id(), "email": f"mentor{i}@riskradar.edu", "name": name, "role": "mentor", "faculty_id": fid, "password_hash": pw["mentor"], "active": True, "created_at": ts})
    await db.faculty.insert_many([dict(f) for f in faculty])
    mentors_by_dept = {}
    for f, (_, dc) in zip(faculty, MENTORS):
        mentors_by_dept.setdefault(dc, []).append(f["id"])

    students, att, results, subs, lms, assessments, assignments = [], [], [], [], [], [], []
    for c in courses.values():
        for k, day in enumerate((10, 24, 38, 52, 66, 80), start=1):
            t = ["quiz", "test", "midterm", "quiz", "test", "quiz"][k - 1]
            assessments.append({"id": new_id(), "title": f"{c['code']} {t.title()} {k}", "course_id": c["id"], "type": t, "max_marks": 50 if t == "midterm" else 20,
                                "date": (start + timedelta(days=day)).isoformat(), "semester_id": cur["id"], "created_at": ts})
        for k, day in enumerate((5, 17, 29, 41, 53, 65, 77, DAYS + 6), start=1):
            assignments.append({"id": new_id(), "title": f"{c['code']} Assignment {k}", "course_id": c["id"], "due_date": (start + timedelta(days=day)).isoformat(),
                                "max_marks": 10, "description": "", "created_at": ts})
    await db.assessments.insert_many([dict(a) for a in assessments])
    await db.assignments.insert_many([dict(a) for a in assignments])

    dept_codes = [d[0] for d in DEPTS]
    for i in range(100):
        dc = dept_codes[i % 5]
        pat = pattern_for(i)
        sid = new_id()
        code = f"STU{i + 1:04d}"
        name = f"{FIRST[i % 30]} {LAST[(i * 7) % 20]}"
        own = [c["id"] for c in courses.values() if c["department_id"] == depts[dc]["id"]]
        cids = own + ([courses["MA201"]["id"]] if dc in ("CSE", "ECE", "ME") else [])
        first_day = (DAYS - 18) if pat == "insufficient" else 0
        enrol = start + timedelta(days=first_day - 7)
        mlist = mentors_by_dept[dc]
        students.append({"id": sid, "student_code": code, "name": name, "email": f"student{i + 1:03d}@riskradar.edu", "department_id": depts[dc]["id"],
                         "program": depts[dc]["program"], "year": 2 + (i % 2), "semester_id": cur["id"], "section": "A" if i % 4 < 2 else "B",
                         "mentor_id": mlist[i % len(mlist)], "status": "active", "academic_year": "2026-27", "enrollment_date": enrol.isoformat(),
                         "course_ids": cids, "risk": {"level": "insufficient", "score": None, "signals": []}, "metrics": {}, "risk_history": [], "created_at": ts})
        users.append({"id": new_id(), "email": f"student{i + 1:03d}@riskradar.edu", "name": name, "role": "student", "student_id": sid,
                      "password_hash": pw["student"], "active": True, "created_at": ts})
        (b_att, b_ass, b_comp, b_lms), (r_att, r_ass, r_comp, r_lms) = PATTERNS[pat]
        jitter = rnd.uniform(-4, 4)
        no_lms = pat == "insufficient" or (pat == "stable" and i % 8 == 0)
        for cid in cids:
            for d in range(first_day, DAYS + 1):
                day = start + timedelta(days=d)
                if day.weekday() not in (0, 3) or day > today:
                    continue
                pa = r_att if day > mid else b_att
                if rnd.random() < pa:
                    st = "late" if rnd.random() < 0.08 else "present"
                else:
                    st = "excused" if rnd.random() < 0.15 else "absent"
                att.append({"id": new_id(), "student_id": sid, "course_id": cid, "date": day.isoformat(), "session": "1", "status": st, "created_at": ts, "updated_at": ts})
            for a in [x for x in assessments if x["course_id"] == cid]:
                if a["date"] < (start + timedelta(days=first_day)).isoformat() or a["date"] > today.isoformat():
                    continue
                mean = (r_ass if a["date"] > mid.isoformat() else b_ass) + jitter
                pct = max(5, min(100, rnd.gauss(mean, 7)))
                score = round(pct / 100 * a["max_marks"] * 2) / 2
                results.append({"id": new_id(), "assessment_id": a["id"], "student_id": sid, "score": score, "course_id": cid, "date": a["date"],
                                "max_marks": a["max_marks"], "pct": round(score / a["max_marks"] * 100, 1), "created_at": ts, "updated_at": ts})
            for a in [x for x in assignments if x["course_id"] == cid]:
                if a["due_date"] < (start + timedelta(days=first_day)).isoformat():
                    continue
                if a["due_date"] > today.isoformat():
                    st, sub_at, sc = "pending", None, None
                else:
                    pc = r_comp if a["due_date"] > mid.isoformat() else b_comp
                    if rnd.random() < pc:
                        st = "late" if rnd.random() < 0.12 else "submitted"
                        due = date.fromisoformat(a["due_date"])
                        sub_at = (due + timedelta(days=rnd.randint(1, 3)) if st == "late" else due - timedelta(days=rnd.randint(0, 2))).isoformat()
                        sc = rnd.randint(5, 10)
                    else:
                        st, sub_at, sc = "missing", None, None
                subs.append({"id": new_id(), "assignment_id": a["id"], "student_id": sid, "status": st, "submitted_at": sub_at, "score": sc, "course_id": cid,
                             "due_date": a["due_date"], "created_at": ts, "updated_at": ts})
            if not no_lms:
                for k in range(12):
                    day = start + timedelta(days=7 * k + 6)
                    base = r_lms if day > mid else b_lms
                    lg = max(0, int(rnd.gauss(base, 1.2)))
                    lms.append({"id": new_id(), "student_id": sid, "course_id": cid, "date": day.isoformat(), "logins": lg, "resource_views": max(0, int(lg * rnd.uniform(1.5, 3))),
                                "quiz_attempts": max(0, int(lg / 3)), "discussion_posts": max(0, int(rnd.gauss(lg / 4, 0.7))), "activity_minutes": lg * rnd.randint(15, 30),
                                "source": "csv", "created_at": ts, "updated_at": ts})
    await db.students.insert_many([dict(s) for s in students])
    await db.users.insert_many(users)
    for coll, docs in (("attendance", att), ("assessment_results", results), ("submissions", subs), ("lms_engagement", lms)):
        if docs:
            await db[coll].insert_many(docs)
    await db.settings.update_one({"id": "risk_config"}, {"$set": {"id": "risk_config", **DEFAULT_RISK_CONFIG}}, upsert=True)
    await db.settings.update_one({"id": "university"}, {"$set": {"id": "university", **DEFAULT_UNIVERSITY, "current_semester_id": cur["id"]}}, upsert=True)

    for back in (28, 14):
        await risk_engine.run_all(today - timedelta(days=back))
    summary = await risk_engine.run_all()

    alerts = await db.risk_alerts.find({}, {"_id": 0}).sort("created_at", 1).to_list(1000)
    types = ["academic_counselling", "attendance_follow_up", "assignment_support", "study_planning", "faculty_discussion", "peer_learning_support"]
    for n, a in enumerate(alerts):
        st = next(s for s in students if s["id"] == a["student_id"])
        bucket = n % 6
        if bucket == 0:
            continue
        status = ["new", "acknowledged", "intervention_planned", "monitoring", "resolved", "dismissed"][bucket]
        upd = {"status": status}
        if status == "dismissed":
            upd["dismiss_reason"] = "Student was on approved medical leave during the observation period."
        await db.risk_alerts.update_one({"id": a["id"]}, {"$set": upd, "$push": {"history": {"at": ts, "by": "Demo seed", "action": f"status:{status}", "note": upd.get("dismiss_reason", "")}}})
        if status in ("intervention_planned", "monitoring", "resolved"):
            istatus = {"intervention_planned": rnd.choice(["planned", "in_progress"]), "monitoring": "follow_up_required", "resolved": "completed"}[status]
            fu = today + timedelta(days=rnd.choice([-6, -3, 2, 5, 9, 12]))
            iid = new_id()
            itype = types[n % len(types)]
            await db.interventions.insert_one({
                "id": iid, "student_id": st["id"], "mentor_id": st["mentor_id"], "alert_id": a["id"], "type": itype,
                "description": f"Follow-up on {', '.join(a['detected_keys'])} changes highlighted by the early-warning alert.",
                "action_plan": "1. Meet to review recent coursework. 2. Agree on weekly goals. 3. Check progress at follow-up.",
                "meeting_date": (today - timedelta(days=rnd.randint(2, 10))).isoformat(), "follow_up_date": fu.isoformat(), "status": istatus,
                "outcome": "Student re-engaged with coursework; attendance improving." if istatus == "completed" else "",
                "notes": "Student was receptive and agreed to the plan.", "shared_with_student": n % 2 == 0,
                "shared_recommendation": "Let's aim to attend every class this fortnight and submit pending work by Friday. Drop by during office hours anytime.",
                "risk_score_at_creation": a["score"] + (10 if istatus == "completed" else 0), "metrics_at_creation": st.get("metrics"), "follow_ups": [],
                "history": [{"at": ts, "by": "Demo seed", "action": "created", "note": istatus}], "created_by": admin_id,
                "created_at": (datetime.now(timezone.utc) - timedelta(days=rnd.randint(3, 12))).isoformat(), "updated_at": ts})
            await db.mentoring_sessions.insert_one({
                "id": new_id(), "student_id": st["id"], "mentor_id": st["mentor_id"], "intervention_id": iid, "date": (today - timedelta(days=rnd.randint(1, 9))).isoformat(),
                "mode": rnd.choice(["in_person", "online"]), "summary": "Discussed recent attendance and assessment results; identified time-management challenges.",
                "private_notes": "Mentioned part-time job commitments affecting evening study time.", "shared_notes": "Great conversation — keep using the weekly planner we discussed.",
                "next_steps": "Review planner at next meeting.", "shared_with_student": n % 2 == 0, "created_at": ts, "updated_at": ts})
    await notify_admins("Demo environment ready", f"Seeded 100 students; risk engine evaluated {summary['evaluated']} students.", "/dashboard", "admin")
    for s in students[:100:9]:
        u = next(x for x in users if x.get("student_id") == s["id"])
        await notify(u["id"], "Welcome to Academic Risk Radar", "Track your attendance, coursework and progress here.", "/dashboard", "info")
    print(f"Seed complete: {len(students)} students, {len(att)} attendance, {len(results)} results, {len(subs)} submissions, {len(lms)} LMS rows, {len(alerts)} alerts")
    return True


async def ensure_indexes():
    idx = {
        "users": [("email", True), ("id", True), ("faculty_id", False), ("student_id", False)],
        "students": [("id", True), ("student_code", True), ("mentor_id", False), ("department_id", False), ("risk.level", False)],
        "faculty": [("id", True), ("employee_id", True)], "departments": [("id", True), ("code", True)], "courses": [("id", True), ("code", True)],
        "semesters": [("id", True)], "sections": [("id", True)], "assessments": [("id", True), ("course_id", False)], "assignments": [("id", True), ("course_id", False)],
        "risk_alerts": [("id", True), ("student_id", False), ("status", False), ("created_at", False)],
        "interventions": [("id", True), ("student_id", False), ("follow_up_date", False)], "mentoring_sessions": [("id", True), ("student_id", False)],
        "notifications": [("id", True), ("user_id", False)], "audit_logs": [("id", True), ("created_at", False)],
        "password_resets": [("token_hash", True)], "login_attempts": [("key", True)],
    }
    for coll, fields in idx.items():
        for f, uniq in fields:
            await db[coll].create_index(f, unique=uniq)
    await db.attendance.create_index([("student_id", 1), ("course_id", 1), ("date", 1), ("session", 1)], unique=True)
    await db.assessment_results.create_index([("assessment_id", 1), ("student_id", 1)], unique=True)
    await db.submissions.create_index([("assignment_id", 1), ("student_id", 1)], unique=True)
    await db.lms_engagement.create_index([("student_id", 1), ("course_id", 1), ("date", 1)], unique=True)
    for coll in ("attendance", "assessment_results", "submissions", "lms_engagement"):
        await db[coll].create_index("id", unique=True)


DEMO_COLLECTIONS = ["users", "students", "faculty", "departments", "courses", "semesters", "sections", "attendance", "assessments", "assessment_results",
                    "assignments", "submissions", "lms_engagement", "risk_alerts", "interventions", "mentoring_sessions", "notifications", "audit_logs",
                    "settings", "imports", "password_resets", "login_attempts"]


async def main():
    reset = "--reset" in sys.argv
    if reset:
        if os.environ.get("ALLOW_DEMO_RESET") != "true":
            print("Refusing to reset: set ALLOW_DEMO_RESET=true (never in production).")
            return
        for c in DEMO_COLLECTIONS:
            await db[c].delete_many({})
    await ensure_indexes()
    await seed(force=reset)


if __name__ == "__main__":
    asyncio.run(main())
