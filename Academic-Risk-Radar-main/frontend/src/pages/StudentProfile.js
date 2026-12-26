import { useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { HeartHandshake, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, errMsg, fmtDate, labelize, pct, num } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { PageHeader, Panel, StatCard, StatusBadge, RiskBadge, KV, BlockSkeleton, ErrorState, EmptyState } from "@/components/common";
import { TrendChart, BarsChart } from "@/components/charts";
import { FormDialog } from "@/components/forms";
import { SignalPanel } from "@/pages/Alerts";
import { InterventionDialog } from "@/pages/Interventions";
import { SESSION_FIELDS } from "@/pages/Resources";

function MiniTable({ cols, rows, empty = "No records" }) {
  if (!rows?.length) return <p className="py-4 text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs uppercase text-muted-foreground"><tr>{cols.map(([, l]) => <th key={l} className="px-2 py-2 font-medium">{l}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.id || i} className="border-t">{cols.map(([k, l, f]) => <td key={l} className="px-2 py-2">{f ? f(r) : r[k] ?? "—"}</td>)}</tr>)}</tbody></table></div>
  );
}

function OverviewTab({ d, staff }) {
  const s = d.student, m = d.metrics;
  const active = d.interventions.filter((i) => ["planned", "in_progress", "follow_up_required"].includes(i.status));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Attendance" value={pct(m.attendance_pct)} testid="profile-attendance" />
        <StatCard label="Assessment average" value={pct(m.assessment_avg)} testid="profile-assessment" />
        <StatCard label="Assignment completion" value={pct(m.assignment_completion)} testid="profile-assignments" />
        <StatCard label="LMS engagement" value={m.lms_available ? num(m.engagement) : "Data not available"} hint={m.lms_available && m.engagement_change != null ? `${m.engagement_change > 0 ? "+" : ""}${m.engagement_change}% vs baseline` : undefined} testid="profile-lms" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Academic information">
          <div className="grid grid-cols-2 gap-4">
            <KV label="Student ID"><span className="font-mono">{s.student_code}</span></KV><KV label="Department">{s.department_name}</KV>
            <KV label="Program">{s.program}</KV><KV label="Year / Section">{s.year} / {s.section}</KV>
            <KV label="Semester">{s.semester_name}</KV><KV label="Academic year">{s.academic_year}</KV>
            <KV label="Mentor">{s.mentor_name || "Unassigned"}</KV><KV label="Status"><StatusBadge status={s.status} /></KV>
            <KV label="Enrolled">{fmtDate(s.enrollment_date)}</KV><KV label="Active interventions">{active.length}</KV>
          </div>
        </Panel>
        {staff ? (
          <Panel title="Academic risk status" className="lg:col-span-2" testid="profile-risk-panel" actions={<div className="flex items-center gap-2"><RiskBadge level={d.risk.level} score={d.risk.score} />{d.risk.trend && <span className="text-xs capitalize text-muted-foreground">Trend: {d.risk.trend}</span>}</div>}>
            <SignalPanel risk={d.risk} history={d.risk_history} />
          </Panel>
        ) : (
          <Panel title="Your progress compared with earlier weeks" className="lg:col-span-2" testid="student-progress-panel">
            <div className="grid gap-3 sm:grid-cols-2">{d.progress.map((p) => (
              <div key={p.key} className="rounded-lg border p-3"><p className="text-sm font-medium">{p.label}</p>
                {p.available ? <p className="mt-1 text-sm text-muted-foreground">Earlier: <span className="tabular text-foreground">{p.key === "lms" ? p.earlier : pct(p.earlier)}</span> · Recent: <span className="tabular text-foreground">{p.key === "lms" ? p.recent : pct(p.recent)}</span></p>
                  : <p className="mt-1 text-sm text-muted-foreground">Not enough data yet</p>}</div>))}</div>
            <ul className="mt-4 space-y-2 text-sm">{d.guidance.map((g) => <li key={g} className="rounded-md bg-accent/50 p-3">{g}</li>)}</ul>
          </Panel>
        )}
      </div>
      <Panel title="Weekly trend"><TrendChart data={d.weekly} yDomain={[0, 100]} lines={[{ key: "attendance", label: "Attendance %" }, { key: "assessment", label: "Assessment %" }, { key: "completion", label: "Assignment completion %" }]} /></Panel>
    </div>
  );
}

function AttendanceTab({ a, weekly }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Panel title="Attendance by subject" className="lg:col-span-2"><BarsChart data={a.by_course} xKey="course" bars={[{ key: "attendance", label: "Attendance %" }]} /></Panel>
      <Panel title="Status counts"><div className="grid grid-cols-2 gap-3">{Object.entries(a.counts).map(([k, v]) => <div key={k} className="rounded-lg border p-3"><StatusBadge status={k} /><p className="mt-2 text-xl font-semibold tabular">{v}</p></div>)}</div></Panel>
      <Panel title="Attendance over time" className="lg:col-span-2"><TrendChart data={weekly} yDomain={[0, 100]} lines={[{ key: "attendance", label: "Attendance %" }]} /></Panel>
      <Panel title="Recent absences"><MiniTable rows={a.recent_absences} cols={[["date", "Date", (r) => fmtDate(r.date)], ["course", "Course"]]} empty="No absences recorded" /></Panel>
      <Panel title="Subject summary" className="lg:col-span-3"><MiniTable rows={a.by_course} cols={[["course", "Course"], ["course_name", "Name"], ["sessions", "Sessions"], ["absences", "Absences"], ["attendance", "Attendance", (r) => pct(r.attendance)]]} /></Panel>
      <Panel title="Recent records" className="lg:col-span-3"><MiniTable rows={a.records.slice(0, 25)} cols={[["date", "Date", (r) => fmtDate(r.date)], ["course_id", "Course", (r) => a.by_course.find((c) => c.course_id === r.course_id)?.course], ["status", "Status", (r) => <StatusBadge status={r.status} />]]} /></Panel>
    </div>
  );
}

function AssessmentsTab({ x, weekly }) {
  const recs = x.records;
  const prev = recs.length > 1 ? recs[1].pct : null;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="grid grid-cols-2 gap-3 lg:col-span-3 lg:grid-cols-4">
        <StatCard label="Assessments taken" value={recs.length} /><StatCard label="Average" value={pct(recs.length ? recs.reduce((s, r) => s + r.pct, 0) / recs.length : null)} />
        <StatCard label="Latest" value={pct(recs[0]?.pct)} /><StatCard label="Previous" value={pct(prev)} hint={prev != null && recs[0] ? `${recs[0].pct - prev >= 0 ? "+" : ""}${Math.round((recs[0].pct - prev) * 10) / 10} pts change` : undefined} />
      </div>
      <Panel title="Course-wise average" ><BarsChart data={x.by_course} xKey="course" bars={[{ key: "assessment_avg", label: "Average %" }]} /></Panel>
      <Panel title="Performance trend" className="lg:col-span-2"><TrendChart data={weekly} yDomain={[0, 100]} lines={[{ key: "assessment", label: "Assessment %" }]} /></Panel>
      <Panel title="Assessment history" className="lg:col-span-3"><MiniTable rows={recs} cols={[["date", "Date", (r) => fmtDate(r.date)], ["assessment_name", "Assessment"], ["course_name", "Course"], ["score", "Score", (r) => `${r.score} / ${r.max_marks}`], ["pct", "%", (r) => pct(r.pct)]]} /></Panel>
    </div>
  );
}

function AssignmentsTab({ x, weekly }) {
  const s = x.stats;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="grid grid-cols-2 gap-3 lg:col-span-3 lg:grid-cols-5">
        <StatCard label="Total" value={s.total} /><StatCard label="Submitted" value={s.submitted} tone="good" /><StatCard label="Late" value={s.late} tone="warn" />
        <StatCard label="Missing" value={s.missing} tone="danger" /><StatCard label="Completion rate" value={pct(s.completion_rate)} />
      </div>
      <Panel title="Assignment completion trend" className="lg:col-span-3"><TrendChart data={weekly} yDomain={[0, 100]} lines={[{ key: "completion", label: "Completion %" }]} /></Panel>
      <Panel title="Assignments" className="lg:col-span-3"><MiniTable rows={x.records} cols={[["due_date", "Due", (r) => fmtDate(r.due_date)], ["assignment_name", "Assignment"], ["course_name", "Course"], ["status", "Status", (r) => <StatusBadge status={r.status} />], ["submitted_at", "Submitted", (r) => fmtDate(r.submitted_at)], ["score", "Score"]]} /></Panel>
    </div>
  );
}

function LmsTab({ lms }) {
  if (!lms.available) return <EmptyState title="Data not available" description="No LMS engagement records have been imported or recorded for this student." />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Logins and resource views"><TrendChart data={lms.weekly} lines={[{ key: "logins", label: "Logins" }, { key: "resource_views", label: "Resource views" }]} /></Panel>
      <Panel title="Quizzes and discussions"><BarsChart data={lms.weekly} xKey="week" bars={[{ key: "quiz_attempts", label: "Quiz attempts" }, { key: "discussion_posts", label: "Discussion posts" }]} /></Panel>
      <Panel title="Weekly activity" className="lg:col-span-2"><MiniTable rows={[...lms.weekly].reverse()} cols={[["week", "Week ending", (r) => fmtDate(r.week)], ["logins", "Logins"], ["resource_views", "Resource views"], ["quiz_attempts", "Quizzes"], ["discussion_posts", "Discussions"], ["activity_minutes", "Minutes"]]} /></Panel>
    </div>
  );
}

function MentoringTab({ d, staff }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title={staff ? "Interventions" : "Support plans shared with you"}>
        {!d.interventions.length ? <p className="text-sm text-muted-foreground">No interventions{staff ? "" : " shared yet"}.</p> : d.interventions.map((i) => (
          <div key={i.id} className="border-b py-3 text-sm last:border-0">
            <div className="flex items-center justify-between gap-2"><p className="font-medium">{labelize(i.type)}</p><StatusBadge status={i.status} /></div>
            <p className="mt-1 text-muted-foreground">{staff ? i.description : i.shared_recommendation}</p>
            <p className="mt-1 text-xs text-muted-foreground">Meeting {fmtDate(i.meeting_date)} · Follow-up {fmtDate(i.follow_up_date)}</p>
            {staff && i.outcome && <p className="mt-1 text-xs"><span className="font-medium">Outcome:</span> {i.outcome}</p>}
            {staff && <a href={`/interventions/${i.id}`} className="mt-1 inline-block text-xs text-primary hover:underline">Open →</a>}
          </div>))}
      </Panel>
      <Panel title="Mentoring sessions">
        {!d.sessions.length ? <p className="text-sm text-muted-foreground">No sessions recorded.</p> : d.sessions.map((s) => (
          <div key={s.id} className="border-b py-3 text-sm last:border-0">
            <p className="font-medium">{fmtDate(s.date)} · {labelize(s.mode)} · {s.mentor_name}</p>
            {staff && <p className="mt-1">{s.summary}</p>}
            {s.shared_notes && <p className="mt-1 text-muted-foreground">{s.shared_notes}</p>}
            {staff && s.private_notes && <p className="mt-1 rounded bg-amber-50 p-2 text-xs text-amber-900"><span className="font-medium">Private:</span> {s.private_notes}</p>}
          </div>))}
      </Panel>
    </div>
  );
}

function HistoryTab({ items }) {
  if (!items.length) return <EmptyState title="No activity yet" />;
  return (
    <Panel><ol className="space-y-4 border-l-2 pl-5" data-testid="profile-history">{items.map((h, i) => (
      <li key={i} className="relative text-sm"><span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full border-2 border-white bg-primary" />
        <p className="text-xs text-muted-foreground">{fmtDate(h.date)} · {labelize(h.kind)}</p><p className="font-medium">{h.title}</p>{h.detail && <p className="text-muted-foreground">{h.detail}</p>}</li>))}</ol></Panel>
  );
}

export default function StudentProfile({ self }) {
  const params = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const sid = self ? "me" : params.id;
  const staff = user.role !== "student";
  const { data: d, isLoading, error, refetch } = useQuery({ queryKey: ["profile", sid], queryFn: async () => (await api.get(`/students/${sid}/profile`)).data });
  const [intv, setIntv] = useState(false);
  const [session, setSession] = useState(false);
  const addSession = useMutation({ mutationFn: (b) => api.post("/mentoring-sessions", b), onSuccess: () => { toast.success("Session recorded"); setSession(false); qc.invalidateQueries(); }, onError: (e) => toast.error(errMsg(e)) });
  if (error) return <ErrorState message={errMsg(error)} onRetry={refetch} />;
  if (isLoading) return <BlockSkeleton h="h-96" />;
  const tabs = [["overview", "Overview"], ["attendance", "Attendance"], ["assessments", "Assessments"], ["assignments", "Assignments"], ["lms", "LMS engagement"], ["mentoring", "Mentoring"], ["history", "History"]];
  return (
    <div data-testid="student-profile">
      <PageHeader title={d.student.name} description={`${d.student.student_code} · ${d.student.program} · Year ${d.student.year}`} actions={staff && <>
        <Button variant="outline" size="sm" onClick={() => setSession(true)} data-testid="profile-add-session-btn"><MessagesSquare className="h-4 w-4" /> Record session</Button>
        <Button size="sm" onClick={() => setIntv(true)} data-testid="profile-create-intervention-btn"><HeartHandshake className="h-4 w-4" /> Create intervention</Button></>} />
      <Tabs defaultValue="overview">
        <TabsList className="mb-4 h-auto flex-wrap justify-start">{tabs.map(([k, l]) => <TabsTrigger key={k} value={k} data-testid={`profile-tab-${k}`}>{l}</TabsTrigger>)}</TabsList>
        <TabsContent value="overview"><OverviewTab d={d} staff={staff} /></TabsContent>
        <TabsContent value="attendance"><AttendanceTab a={d.attendance} weekly={d.weekly} /></TabsContent>
        <TabsContent value="assessments"><AssessmentsTab x={d.assessments} weekly={d.weekly} /></TabsContent>
        <TabsContent value="assignments"><AssignmentsTab x={d.assignments} weekly={d.weekly} /></TabsContent>
        <TabsContent value="lms"><LmsTab lms={d.lms} /></TabsContent>
        <TabsContent value="mentoring"><MentoringTab d={d} staff={staff} /></TabsContent>
        <TabsContent value="history"><HistoryTab items={d.history} /></TabsContent>
      </Tabs>
      {intv && <InterventionDialog onClose={() => setIntv(false)} fixed={{ student_id: d.student.id, alert_id: d.alerts?.find((a) => !["resolved", "dismissed"].includes(a.status))?.id || null }} />}
      {session && <FormDialog open onOpenChange={(o) => !o && setSession(false)} title="Record mentoring session" submitting={addSession.isPending}
        fields={SESSION_FIELDS.filter((f) => f.name !== "student_id")} onSubmit={(b) => addSession.mutate({ ...b, student_id: d.student.id })} />}
    </div>
  );
}
