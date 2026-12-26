# Academic Risk Radar - iteration 2 retests: lockout, 422 on PUT, alert reopen/cancel, import audit
import os
import uuid
import requests
import pytest

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
ADMIN = ("admin@riskradar.edu", "Admin@123")
STU0001 = "22cc528d-9dc1-43c5-a980-2c23faf02595"
CS201 = "38a8ebcc-5de7-448b-b14c-d00a9a1b4c1d"


@pytest.fixture(scope="module")
def admin():
    s = requests.Session()
    r = s.post(f"{API}/auth/login", json={"email": ADMIN[0], "password": ADMIN[1]})
    if r.status_code != 200:
        pytest.skip(f"admin login failed {r.status_code}")
    return s


# Lockout keyed on XFF IP + email
def test_lockout_6th_attempt_429():
    email = f"test_lock_{uuid.uuid4().hex[:6]}@nowhere.edu"
    codes = [requests.post(f"{API}/auth/login", json={"email": email, "password": "x"}).status_code for _ in range(6)]
    assert codes[:5] == [401] * 5, codes
    assert codes[5] == 429, codes


# Invalid PUT payload -> 422
def test_put_student_invalid_422(admin):
    r = admin.put(f"{API}/students/{STU0001}", json={"year": 99})
    assert r.status_code == 422, r.text
    assert "year" in r.json()["detail"]
    # verify unchanged
    assert admin.get(f"{API}/students/{STU0001}").json()["year"] != 99


def test_put_intervention_bad_type_422(admin):
    items = admin.get(f"{API}/interventions", params={"page_size": 1}).json()["items"]
    if not items:
        pytest.skip("no interventions")
    r = admin.put(f"{API}/interventions/{items[0]['id']}", json={"type": "bogus_type"})
    assert r.status_code == 422, r.text
    assert "type" in r.json()["detail"]


# Alert reopen clears dismiss_reason; intervention cancel -> alert acknowledged
def test_alert_reopen_and_cancel(admin):
    lst = admin.get(f"{API}/alerts", params={"status": "new", "page_size": 1}).json()
    if not lst["items"]:
        pytest.skip("no new alerts")
    a = lst["items"][0]
    aid = a["id"]
    try:
        r = admin.patch(f"{API}/alerts/{aid}/status", json={"status": "dismissed", "dismiss_reason": "TEST_reason"})
        assert r.status_code == 200 and r.json()["dismiss_reason"] == "TEST_reason"
        r = admin.patch(f"{API}/alerts/{aid}/status", json={"status": "new"})
        assert r.status_code == 200
        d = admin.get(f"{API}/alerts/{aid}").json()
        assert d["status"] == "new" and not d.get("dismiss_reason"), d.get("dismiss_reason")
        iv = admin.post(f"{API}/interventions", json={"student_id": a["student_id"], "alert_id": aid, "type": "study_planning",
                                                     "description": "TEST_cancel_flow", "follow_up_date": "2026-12-05"})
        assert iv.status_code == 201, iv.text
        assert admin.get(f"{API}/alerts/{aid}").json()["status"] == "intervention_planned"
        assert admin.put(f"{API}/interventions/{iv.json()['id']}", json={"status": "cancelled"}).status_code == 200
        d = admin.get(f"{API}/alerts/{aid}").json()
        assert d["status"] == "acknowledged", d["status"]
        assert any("cancelled" in (h.get("note") or "") for h in d.get("history", []))
    finally:
        admin.patch(f"{API}/alerts/{aid}/status", json={"status": "new", "note": "TEST restore"})


# CSV import commit: insert then update; update writes audit log
def test_import_insert_update_audit(admin):
    sess = f"TEST{uuid.uuid4().hex[:4]}"
    csv1 = ("student_code,course_code,date,status,session\n"
            f"STU0001,CS201,2026-11-26,present,{sess}\n"
            f"STU0001,CS201,2026-11-25,absent,{sess}\n")
    csv2 = ("student_code,course_code,date,status,session\n"
            f"STU0001,CS201,2026-11-26,late,{sess}\n"
            f"STU0001,CS201,2026-11-25,absent,{sess}\n")
    ids = []
    try:
        c1 = admin.post(f"{API}/imports/commit", data={"type": "attendance"}, files={"file": ("TEST_a.csv", csv1, "text/csv")})
        assert c1.status_code == 200, c1.text
        assert c1.json()["inserted"] == 2 and c1.json()["updated"] == 0, c1.json()
        items = admin.get(f"{API}/attendance", params={"student_id": STU0001, "date_from": "2026-11-25", "date_to": "2026-11-26", "page_size": 100}).json()["items"]
        mine = [i for i in items if i["session"] == sess]
        ids = [i["id"] for i in mine]
        assert len(mine) == 2 and all(i["course_id"] == CS201 for i in mine)
        c2 = admin.post(f"{API}/imports/commit", data={"type": "attendance"}, files={"file": ("TEST_b.csv", csv2, "text/csv")})
        assert c2.status_code == 200, c2.text
        assert c2.json()["updated"] == 2 and c2.json()["inserted"] == 0, c2.json()
        upd = next(i for i in mine if i["date"] == "2026-11-26")
        assert admin.get(f"{API}/attendance/{upd['id']}").json()["status"] == "late"
        logs = admin.get(f"{API}/audit-logs", params={"resource_type": "attendance", "action": "update", "page_size": 50}).json()["items"]
        assert any(l["resource_id"] == upd["id"] for l in logs), "no audit log for import update"
    finally:
        for i in ids:
            admin.delete(f"{API}/attendance/{i}")
