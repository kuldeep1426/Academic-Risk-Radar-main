from datetime import date, timedelta, datetime, timezone
from core import db, get_config, new_id, now_iso, notify_faculty, OPEN_ALERT, LEVEL_RANK

SIGNALS = [("attendance", "Attendance"), ("assessment", "Assessment performance"),
           ("assignment", "Assignment completion"), ("lms", "LMS engagement")]
ATT_VAL = {"present": 1.0, "late": 0.75, "absent": 0.0}
MENTOR_ACTIONS = {
    "attendance": "Hold an attendance follow-up conversation and agree on an attendance plan.",
    "assessment": "Review recent assessment results together and plan targeted revision.",
    "assignment": "Check outstanding assignments and agree on a realistic submission schedule.",
    "lms": "Encourage regular use of course materials and activities on the LMS.",
}


def _avg(xs):
    return sum(xs) / len(xs) if xs else None


def lms_value(r):
    return (r.get("logins", 0) + 0.5 * r.get("resource_views", 0) + 2 * r.get("quiz_attempts", 0)
            + 2 * r.get("discussion_posts", 0))


async def gather(sid, start, end):
    rng = {"$gt": start, "$lte": end}
    att = await db.attendance.find({"student_id": sid, "date": rng}, {"_id": 0, "date": 1, "status": 1}).to_list(10000)
    res = await db.assessment_results.find({"student_id": sid, "date": rng}, {"_id": 0, "date": 1, "pct": 1}).to_list(5000)
    subs = await db.submissions.find({"student_id": sid, "due_date": rng, "status": {"$ne": "pending"}},
                                     {"_id": 0, "due_date": 1, "status": 1}).to_list(5000)
    lms = await db.lms_engagement.find({"student_id": sid, "date": rng}, {"_id": 0}).to_list(5000)
    return att, res, subs, lms


def split(rows, key, mid, fn):
    b, r = [], []
    for row in rows:
        v = fn(row)
        if v is None:
            continue
        (b if row[key] <= mid else r).append(v)
    return b, r


def lms_weeks(rows, mid):
    weeks = {}
    for row in rows:
        weeks[row["date"]] = weeks.get(row["date"], 0) + lms_value(row)
    b = [v for d, v in weeks.items() if d <= mid]
    r = [v for d, v in weeks.items() if d > mid]
    return b, r


def build_signal(key, label, b, r, cfg):
    mn = cfg["min_samples"][key]
    s = {"key": key, "label": label, "n_baseline": len(b), "n_recent": len(r),
         "baseline": None if not b else round(_avg(b), 1), "recent": None if not r else round(_avg(r), 1),
         "available": len(b) >= mn and len(r) >= mn, "detected": False, "change_pct": None, "score": 0}
    if s["available"] and s["baseline"]:
        change = (_avg(r) - _avg(b)) / _avg(b) * 100
        s["change_pct"] = round(change, 1)
        drop = max(0.0, -change)
        if drop >= cfg["signal_threshold_pct"]:
            s["detected"] = True
            s["score"] = round(min(100.0, drop / cfg["max_drop_pct"] * 100), 1)
    elif s["available"]:
        s["change_pct"] = 0.0
    return s


def level_for(score, cfg):
    b = cfg["bands"]
    if score <= b["low"]:
        return "low"
    if score <= b["moderate"]:
        return "moderate"
    if score <= b["high"]:
        return "high"
    return "critical"


def phrase(s, cfg):
    if s["key"] == "attendance":
        return f"recent attendance declined from {s['baseline']}% (historical average) to {s['recent']}%"
    if s["key"] == "assessment":
        return f"assessment performance decreased from an average of {s['baseline']}% to {s['recent']}%"
    if s["key"] == "assignment":
        return f"assignment completion fell from {s['baseline']}% to {s['recent']}%"
    return f"LMS engagement dropped {abs(s['change_pct'])}% below the student's usual weekly activity"


def explain(signals, level, cfg):
    avail = [s for s in signals if s["available"]]
    missing = [s["label"] for s in signals if not s["available"]]
    tail = f" Insufficient data for: {', '.join(missing)}." if missing else ""
    if level == "insufficient":
        return (f"Not enough recent and historical data to assess academic risk reliably "
                f"({len(avail)} of {len(signals)} signals have the minimum sample size).{tail}")
    det = [phrase(s, cfg) for s in signals if s["detected"]]
    if not det:
        return "No meaningful deterioration detected relative to the student's own historical baseline." + tail
    joined = det[0] if len(det) == 1 else ", ".join(det[:-1]) + " and " + det[-1]
    return (f"Academic risk increased because {joined} during the recent {cfg['observation_days']}-day observation period, "
            f"compared with the preceding {cfg['baseline_days']}-day baseline. This is an indicator for human review, "
            f"not a diagnosis.{tail}")


async def compute(student, cfg, ref: date = None):
    ref = ref or datetime.now(timezone.utc).date()
    mid = ref - timedelta(days=cfg["observation_days"])
    start = mid - timedelta(days=cfg["baseline_days"])
    att, res, subs, lms = await gather(student["id"], start.isoformat(), ref.isoformat())
    m = mid.isoformat()
    series = {
        "attendance": [[x * 100 for x in part] for part in split(att, "date", m, lambda r: ATT_VAL.get(r["status"]))],
        "assessment": list(split(res, "date", m, lambda r: r.get("pct"))),
        "assignment": [[x * 100 for x in part] for part in split(subs, "due_date", m, lambda r: 1.0 if r["status"] in ("submitted", "late") else 0.0)],
        "lms": list(lms_weeks(lms, m)),
    }
    signals = [build_signal(k, label, *series[k], cfg) for k, label in SIGNALS]
    avail = [s for s in signals if s["available"]]
    w = cfg["weights"]
    detected = [s for s in signals if s["detected"]]
    if len(avail) < cfg["min_signals"]:
        score, level = None, "insufficient"
    else:
        wsum = sum(w[s["key"]] for s in avail) or 1
        raw = sum(w[s["key"]] * s["score"] for s in avail) / wsum
        if len(detected) >= 2:
            raw *= 1 + cfg["multi_signal_boost_pct"] * (len(detected) - 1) / 100
        score = int(round(min(100.0, raw)))
        level = level_for(score, cfg)
    conf_score = round(sum(w[s["key"]] for s in avail) / (sum(w.values()) or 1) * 100)
    confidence = "insufficient" if level == "insufficient" else ("high" if conf_score >= 80 else "medium" if conf_score >= 50 else "low")
    changes = [s["change_pct"] for s in avail if s["change_pct"] is not None]
    improving = bool(changes) and not detected and _avg(changes) >= 5

    def overall(k):
        vals = series[k][0] + series[k][1]
        return None if not vals else round(_avg(vals), 1)

    lms_sig = signals[3]
    metrics = {
        "attendance_pct": overall("attendance"), "assessment_avg": overall("assessment"),
        "assignment_completion": overall("assignment"),
        "engagement": lms_sig["recent"] if lms_sig["n_recent"] else None,
        "engagement_change": lms_sig["change_pct"],
        "lms_available": bool(lms),
    }
    recs = [MENTOR_ACTIONS[s["key"]] for s in detected]
    if len(detected) >= 2:
        recs.insert(0, "Schedule an academic counselling session soon to discuss the combined changes.")
    return {
        "score": score, "level": level, "confidence": confidence, "confidence_score": conf_score,
        "signals": signals, "explanation": explain(signals, level, cfg), "improving": improving,
        "recommended_actions": recs, "computed_at": now_iso(), "reference_date": ref.isoformat(),
        "observation_days": cfg["observation_days"], "baseline_days": cfg["baseline_days"],
    }, metrics


async def evaluate_student(sid, create_alerts=True, ref: date = None, cfg=None):
    student = await db.students.find_one({"id": sid}, {"_id": 0})
    if not student:
        return None
    cfg = cfg or await get_config()
    risk, metrics = await compute(student, cfg, ref)
    hist = student.get("risk_history") or []
    day = risk["reference_date"]
    entry = {"date": day, "score": risk["score"], "level": risk["level"]}
    if hist and hist[-1]["date"] == day:
        hist[-1] = entry
    else:
        hist.append(entry)
    hist = hist[-20:]
    prev = next((h for h in reversed(hist[:-1]) if h.get("score") is not None), None)
    trend = "stable"
    if prev and risk["score"] is not None:
        delta = risk["score"] - prev["score"]
        trend = "increasing" if delta >= 10 else "decreasing" if delta <= -10 else "stable"
    risk["trend"] = trend
    risk["previous_score"] = prev["score"] if prev else None
    await db.students.update_one({"id": sid}, {"$set": {"risk": risk, "metrics": metrics, "risk_history": hist}})
    outcome = None
    if create_alerts and student.get("status", "active") == "active":
        outcome = await maybe_alert(student, risk, cfg, ref)
    return outcome


async def maybe_alert(student, risk, cfg, ref=None):
    level = risk["level"]
    detected = sorted(s["key"] for s in risk["signals"] if s["detected"])
    if LEVEL_RANK[level] < max(1, LEVEL_RANK[cfg["alert_min_level"]]) or not detected:
        return None
    ts = datetime.combine(ref, datetime.min.time(), tzinfo=timezone.utc).isoformat() if ref else now_iso()
    signature = f"{level}:{','.join(detected)}"
    sid = student["id"]
    open_alert = await db.risk_alerts.find_one({"student_id": sid, "status": {"$in": OPEN_ALERT}}, {"_id": 0}, sort=[("created_at", -1)])
    snap = {"score": risk["score"], "level": level, "confidence": risk["confidence"], "confidence_score": risk["confidence_score"],
            "signals": risk["signals"], "explanation": risk["explanation"], "recommended_actions": risk["recommended_actions"],
            "observation_days": risk["observation_days"], "baseline_days": risk["baseline_days"]}
    if open_alert:
        prev_keys = set(open_alert.get("detected_keys", []))
        escalated = (LEVEL_RANK[level] > LEVEL_RANK[open_alert["level"]]
                     or risk["score"] >= open_alert["score"] + cfg["escalation_delta"]
                     or bool(set(detected) - prev_keys))
        if not escalated:
            await db.risk_alerts.update_one({"id": open_alert["id"]}, {"$set": {"current_score": risk["score"], "last_evaluated_at": ts}})
            return None
        if cfg["suppress_duplicates"]:
            await db.risk_alerts.update_one({"id": open_alert["id"]}, {
                "$set": {**snap, "detected_keys": detected, "signature": signature, "current_score": risk["score"], "updated_at": ts, "last_evaluated_at": ts},
                "$push": {"history": {"at": ts, "by": "Risk engine", "action": "escalated",
                                      "note": f"Risk changed from {open_alert['score']} ({open_alert['level']}) to {risk['score']} ({level})"}}})
            await notify_faculty(student.get("mentor_id"), "Alert escalated", f"Risk for {student['name']} increased to {level} ({risk['score']}).",
                                 f"/alerts/{open_alert['id']}", "alert")
            return "escalated"
    else:
        cutoff = (datetime.fromisoformat(ts) - timedelta(days=cfg["cooldown_days"])).isoformat()
        recent_closed = await db.risk_alerts.find_one({"student_id": sid, "signature": signature, "updated_at": {"$gte": cutoff}}, {"_id": 1})
        if recent_closed:
            return None
    alert = {
        "id": new_id(), "student_id": sid, "mentor_id": student.get("mentor_id"), "department_id": student.get("department_id"),
        "course_ids": student.get("course_ids", []), **snap, "detected_keys": detected, "signature": signature,
        "current_score": risk["score"], "status": "new", "dismiss_reason": None,
        "history": [{"at": ts, "by": "Risk engine", "action": "created", "note": f"Detected {len(detected)} deteriorating signal(s)"}],
        "created_at": ts, "updated_at": ts, "last_evaluated_at": ts,
    }
    await db.risk_alerts.insert_one(alert)
    title = "New high-risk alert" if LEVEL_RANK[level] >= 2 else "New academic alert"
    await notify_faculty(student.get("mentor_id"), title, f"{student['name']}: {level} risk (score {risk['score']}).",
                         f"/alerts/{alert['id']}", "alert")
    return "created"


async def run_all(ref: date = None):
    cfg = await get_config()
    summary = {"evaluated": 0, "created": 0, "escalated": 0}
    async for s in db.students.find({"status": "active"}, {"_id": 0, "id": 1}):
        out = await evaluate_student(s["id"], True, ref, cfg)
        summary["evaluated"] += 1
        if out:
            summary[out] += 1
    return summary
