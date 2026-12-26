# Academic Risk Radar - backend regression suite (auth, RBAC, CRUD, risk/alerts, interventions, imports, reports, settings)
import os
import uuid
import requests
import pytest

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
ADMIN = ("admin@riskradar.edu", "Admin@123")
MENTOR = ("mentor1@riskradar.edu", "Mentor@123")
STUDENT = ("student001@riskradar.edu", "Student@123")
STU0009 = "236861d3-a703-4c5e-830e-eea836f3b68a"
STU0001 = "22cc528d-9dc1-43c5-a980-2c23faf02595"
CS201 = "38a8ebcc-5de7-448b-b14c-d00a9a1b4c1d"
CSE = "da974fcd-2634-4bd7-929a-09ef8e30f543"
MENTOR1_FAC = "efe45a3a-effb-45cd-b4c5-881598c3a1df"


def login(creds):
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"email": creds[0], "password": creds[1]})
    if r.status_code != 200:
        pytest.skip(f"login failed {creds[0]}: {r.status_code} {r.text}")
    return s


@pytest.fixture(scope="module")
def admin():
    return login(ADMIN)


@pytest.fixture(scope="module")
def mentor():
    return login(MENTOR)


@pytest.fixture(scope="module")
def student():
    return login(STUDENT)


# ---------- Auth ----------
class TestAuth:
    def test_login_sets_httponly_cookies(self):
        r = requests.post(f"{API}/auth/login", json={"email": ADMIN[0], "password": ADMIN[1]})
        assert r.status_code == 200
        assert r.json()["role"] == "admin"
        sc = r.headers.get("set-cookie", "").lower()
        assert "access_token" in sc and "refresh_token" in sc and "httponly" in sc
        assert "password_hash" not in r.json()

    def test_me_refresh_logout(self):
        s = login(MENTOR)
        assert s.get(f"{API}/auth/me").json()["role"] == "mentor"
        r = s.post(f"{API}/auth/refresh")
        assert r.status_code == 200 and r.json()["email"] == MENTOR[0]
        assert s.post(f"{API}/auth/logout").status_code == 200
        assert s.get(f"{API}/auth/me").status_code == 401

    def test_wrong_password_401(self):
        r = requests.post(f"{API}/auth/login", json={"email": STUDENT[0], "password": "Wrong@999"})
        assert r.status_code == 401

    def test_lockout_after_5(self):
        email = f"test_lock_{uuid.uuid4().hex[:6]}@nowhere.edu"
        codes = [requests.post(f"{API}/auth/login", json={"email": email, "password": "x"}).status_code for _ in range(6)]
        assert codes[:5] == [401] * 5, codes
        assert codes[5] == 429, codes

    def test_forgot_generic_and_reset_invalid(self):
        r1 = requests.post(f"{API}/auth/forgot-password", json={"email": "nobody_test@nowhere.edu"})
        assert r1.status_code == 200 and "reset link" in r1.json()["message"]
        r2 = requests.post(f"{API}/auth/reset-password", json={"token": "invalidtoken12345", "password": "Newpass123"})
        assert r2.status_code == 400


# ---------- RBAC ----------
class TestRBAC:
    def test_mentor_student_scope(self, mentor):
        r = mentor.get(f"{API}/students", params={"page_size": 100})
        assert r.status_code == 200
        d = r.json()
        assert d["total"] == 10, d["total"]
        assert all(i["mentor_id"] == MENTOR1_FAC for i in d["items"])

    def test_mentor_forbidden_other_student(self, mentor):
        assert mentor.get(f"{API}/students/{STU0009}").status_code == 403
        assert mentor.get(f"{API}/students/{STU0009}/profile").status_code == 403

    def test_mentor_forbidden_admin_endpoints(self, mentor):
        assert mentor.post(f"{API}/faculty", json={}).status_code == 403
        assert mentor.put(f"{API}/settings/risk", json={}).status_code in (403, 422)
        assert mentor.get(f"{API}/audit-logs").status_code == 403

    def test_mentor_settings_put_403_with_valid_body(self, mentor, admin):
        cfg = admin.get(f"{API}/settings/risk").json()
        assert mentor.put(f"{API}/settings/risk", json=cfg).status_code == 403

    def test_student_forbidden(self, student):
        assert student.get(f"{API}/students").status_code == 403
        assert student.get(f"{API}/alerts").status_code == 403
        assert student.get(f"{API}/interventions").status_code == 403

    def test_student_profile_no_risk(self, student):
        r = student.get(f"{API}/students/me/profile")
        assert r.status_code == 200
        d = r.json()
        assert "risk" not in d and "alerts" not in d and "risk_history" not in d
        assert "risk" not in d["student"]
        for s in d["sessions"]:
            assert "private_notes" not in s
        dash = student.get(f"{API}/analytics/me").json()
        assert "risk" not in dash and "alerts" not in dash and "guidance" in dash


# ---------- Students CRUD ----------
class TestStudents:
    def test_list_filters_search_sort(self, admin):
        allr = admin.get(f"{API}/students").json()
        assert allr["total"] >= 100
        dep = admin.get(f"{API}/students", params={"department_id": CSE}).json()
        assert 0 < dep["total"] < allr["total"]
        hi = admin.get(f"{API}/students", params={"risk_level": "high"}).json()
        assert all(i["risk"]["level"] == "high" for i in hi["items"])
        q = admin.get(f"{API}/students", params={"q": "STU0001"}).json()
        assert q["items"][0]["student_code"] == "STU0001"
        p2 = admin.get(f"{API}/students", params={"page": 2, "page_size": 10}).json()
        assert p2["page"] == 2 and len(p2["items"]) == 10
        srt = admin.get(f"{API}/students", params={"sort_by": "risk.score", "order": "desc", "page_size": 5}).json()["items"]
        scores = [i["risk"].get("score") or 0 for i in srt]
        assert scores == sorted(scores, reverse=True)

    def test_create_edit_deactivate_student(self, admin):
        code = f"TST{uuid.uuid4().hex[:5].upper()}"
        email = f"test_{code.lower()}@test.edu"
        body = {"student_code": code, "name": "TEST_Student One", "email": email, "department_id": CSE, "program": "B.Tech CS",
                "year": 2, "section": "A", "academic_year": "2026-27", "enrollment_date": "2026-08-01", "password": "Testpass123"}
        r = admin.post(f"{API}/students", json=body)
        assert r.status_code == 201, r.text
        sid = r.json()["id"]
        try:
            assert admin.get(f"{API}/students/{sid}").json()["name"] == "TEST_Student One"
            s = requests.Session()
            assert s.post(f"{API}/auth/login", json={"email": email, "password": "Testpass123"}).status_code == 200
            assert admin.post(f"{API}/students", json=body).status_code == 409
            u = admin.put(f"{API}/students/{sid}", json={"name": "TEST_Student Edited", "mentor_id": MENTOR1_FAC})
            assert u.status_code == 200
            assert admin.get(f"{API}/students/{sid}").json()["mentor_id"] == MENTOR1_FAC
        finally:
            admin.put(f"{API}/students/{sid}", json={"mentor_id": None})
            d = admin.delete(f"{API}/students/{sid}")
            assert d.status_code == 200 and d.json().get("deactivated")
        assert admin.get(f"{API}/students/{sid}").json()["status"] == "inactive"
        assert requests.post(f"{API}/auth/login", json={"email": email, "password": "Testpass123"}).status_code == 403

    def test_put_invalid_payload_not_500(self, admin):
        r = admin.put(f"{API}/students/{STU0001}", json={"year": 99})
        assert r.status_code in (400, 422), f"got {r.status_code}: {r.text}"

    def test_export_csv(self, admin):
        r = admin.get(f"{API}/students/export")
        assert r.status_code == 200 and "text/csv" in r.headers["content-type"]
        assert r.text.startswith("Student ID,Name")


# ---------- Attendance / assessments ----------
class TestAttendance:
    def test_create_dup_edit_audit_delete(self, admin):
        body = {"student_id": STU0001, "course_id": CS201, "date": "2026-11-27", "status": "present", "session": "TEST_S1"}
        r = admin.post(f"{API}/attendance", json=body)
        assert r.status_code == 201, r.text
        aid = r.json()["id"]
        try:
            assert admin.post(f"{API}/attendance", json=body).status_code == 409
            assert admin.put(f"{API}/attendance/{aid}", json={"status": "absent"}).status_code == 200
            logs = admin.get(f"{API}/audit-logs", params={"resource_type": "attendance", "action": "update"}).json()["items"]
            assert any(l["resource_id"] == aid for l in logs)
            st = admin.get(f"{API}/students/{STU0001}").json()
            assert st.get("risk", {}).get("evaluated_at") or st.get("metrics") is not None
        finally:
            assert admin.delete(f"{API}/attendance/{aid}").status_code == 200

    def test_bulk_attendance(self, admin):
        r = admin.post(f"{API}/attendance-bulk", json={"course_id": CS201, "date": "2026-11-27", "session": "TEST_B1",
                                                       "records": [{"student_id": STU0001, "status": "late"}]})
        assert r.status_code == 200 and r.json()["inserted"] == 1
        items = admin.get(f"{API}/attendance", params={"student_id": STU0001, "date_from": "2026-11-27", "date_to": "2026-11-27", "page_size": 50}).json()["items"]
        for i in items:
            if i["session"] == "TEST_B1":
                admin.delete(f"{API}/attendance/{i['id']}")

    def test_mentor_attendance_other_student_403(self, mentor):
        r = mentor.post(f"{API}/attendance", json={"student_id": STU0009, "course_id": CS201, "date": "2026-11-27", "status": "present", "session": "TEST_X"})
        assert r.status_code == 403

    def test_score_exceeds_max(self, admin):
        a = admin.get(f"{API}/options").json()["assessments"][0]
        r = admin.post(f"{API}/assessment-results", json={"assessment_id": a["value"], "student_id": STU0001, "score": a["max_marks"] + 5})
        assert r.status_code == 400


# ---------- Alerts / interventions ----------
class TestAlerts:
    def test_alert_flow(self, admin):
        lst = admin.get(f"{API}/alerts", params={"status": "new", "page_size": 1}).json()
        if not lst["items"]:
            pytest.skip("no new alerts")
        a = lst["items"][0]
        aid = a["id"]
        orig_mentor = a.get("mentor_id")
        det = admin.get(f"{API}/alerts/{aid}").json()
        assert det["explanation"] and "signals" in det and "student" in det
        assert admin.get(f"{API}/alerts", params={"level": a["level"]}).json()["total"] >= 1
        try:
            for stt in ("acknowledged", "monitoring", "resolved"):
                r = admin.patch(f"{API}/alerts/{aid}/status", json={"status": stt})
                assert r.status_code == 200 and r.json()["status"] == stt
            assert admin.patch(f"{API}/alerts/{aid}/status", json={"status": "dismissed"}).status_code == 400
            assert admin.patch(f"{API}/alerts/{aid}/status", json={"status": "dismissed", "dismiss_reason": "TEST_reason"}).status_code == 200
            admin.patch(f"{API}/alerts/{aid}/status", json={"status": "new"})
            if orig_mentor:
                assert admin.patch(f"{API}/alerts/{aid}/assign", json={"mentor_id": orig_mentor}).status_code == 200
            iv = admin.post(f"{API}/interventions", json={"student_id": a["student_id"], "alert_id": aid, "type": "study_planning",
                                                         "description": "TEST_intervention from alert", "follow_up_date": "2026-12-05"})
            assert iv.status_code == 201, iv.text
            iid = iv.json()["id"]
            assert admin.get(f"{API}/alerts/{aid}").json()["status"] == "intervention_planned"
            fu = admin.post(f"{API}/interventions/{iid}/follow-ups", json={"date": "2026-11-29", "note": "TEST_follow", "status": "in_progress"})
            assert fu.status_code == 200
            sess = admin.post(f"{API}/mentoring-sessions", json={"student_id": a["student_id"], "intervention_id": iid, "date": "2026-11-29",
                                                                 "summary": "TEST_session", "private_notes": "TEST_private"})
            assert sess.status_code == 201
            d = admin.get(f"{API}/interventions/{iid}").json()
            assert d["status"] == "in_progress" and len(d["follow_ups"]) == 1 and len(d["sessions"]) == 1
            assert admin.put(f"{API}/interventions/{iid}", json={"status": "cancelled"}).status_code == 200
            admin.delete(f"{API}/mentoring-sessions/{sess.json()['id']}")
            for view in ("active", "upcoming", "overdue"):
                assert admin.get(f"{API}/interventions", params={"view": view}).status_code == 200
        finally:
            admin.patch(f"{API}/alerts/{aid}/status", json={"status": "new", "note": "TEST restore"})


# ---------- Imports ----------
class TestImports:
    def test_template_preview_commit(self, admin):
        t = admin.get(f"{API}/imports/templates/attendance")
        assert t.status_code == 200 and t.text.startswith("student_code,course_code")
        csv_text = ("student_code,course_code,date,status,session\n"
                    "STU0001,CS201,2026-11-26,present,TEST_I1\n"
                    "STU0001,CS201,2026-11-25,absent,TEST_I1\n"
                    "BADCODE,CS201,2026-11-25,present,TEST_I1\n"
                    "STU0001,CS201,notadate,maybe,TEST_I1\n")
        files = {"file": ("TEST_att.csv", csv_text, "text/csv")}
        p = admin.post(f"{API}/imports/preview", data={"type": "attendance"}, files=files)
        assert p.status_code == 200, p.text
        d = p.json()
        assert d["total"] == 4 and d["valid"] == 2 and d["invalid"] == 2
        c = admin.post(f"{API}/imports/commit", data={"type": "attendance"}, files={"file": ("TEST_att.csv", csv_text, "text/csv")})
        assert c.status_code == 200
        s = c.json()
        assert s["inserted"] + s["updated"] == 2 and s["skipped"] == 2
        hist = admin.get(f"{API}/imports").json()["items"]
        assert hist[0]["filename"] == "TEST_att.csv"
        items = admin.get(f"{API}/attendance", params={"student_id": STU0001, "date_from": "2026-11-25", "date_to": "2026-11-26", "page_size": 50}).json()["items"]
        for i in items:
            if i["session"] == "TEST_I1":
                admin.delete(f"{API}/attendance/{i['id']}")


# ---------- Reports / analytics / search / notifications ----------
class TestReports:
    @pytest.mark.parametrize("rtype", ["risk-distribution", "attendance", "assessment", "assignment", "department-risk",
                                       "mentor-interventions", "intervention-outcomes", "academic-trend"])
    def test_reports(self, admin, rtype):
        r = admin.get(f"{API}/reports/{rtype}")
        assert r.status_code == 200, r.text
        assert isinstance(r.json()["rows"], list) and r.json()["columns"]
        c = admin.get(f"{API}/reports/{rtype}", params={"format": "csv"})
        assert c.status_code == 200 and "text/csv" in c.headers["content-type"]

    def test_overview_filters(self, admin):
        a = admin.get(f"{API}/analytics/overview").json()
        b = admin.get(f"{API}/analytics/overview", params={"department_id": CSE}).json()
        assert a != b

    def test_caseload_mentor(self, mentor):
        assert mentor.get(f"{API}/analytics/caseload").status_code == 200

    def test_search(self, admin, mentor):
        d = admin.get(f"{API}/search", params={"q": "STU00"}).json()
        assert len(d["students"]) > 0
        m = mentor.get(f"{API}/search", params={"q": "STU0009"}).json()
        assert m["students"] == [] and m["alerts"] == []

    def test_notifications(self, mentor):
        assert "count" in mentor.get(f"{API}/notifications/unread-count").json()
        assert mentor.get(f"{API}/notifications").status_code == 200


# ---------- Settings ----------
class TestSettings:
    def test_risk_config(self, admin):
        cfg = admin.get(f"{API}/settings/risk").json()
        bad = {**cfg, "weights": {**cfg["weights"], "lms": cfg["weights"]["lms"] + 5}}
        assert admin.put(f"{API}/settings/risk", json=bad).status_code == 422
        assert admin.put(f"{API}/settings/risk", json=cfg).status_code == 200

    def test_university_roundtrip(self, admin):
        u = admin.get(f"{API}/settings/university").json()
        assert admin.put(f"{API}/settings/university", json=u).status_code == 200

    def test_run_engine(self, admin):
        r = admin.post(f"{API}/risk/run", timeout=120)
        assert r.status_code == 200 and isinstance(r.json(), dict)

    def test_users_list(self, admin):
        r = admin.get(f"{API}/users", params={"role": "student"}).json()
        assert r["total"] >= 100 and "password_hash" not in r["items"][0]
