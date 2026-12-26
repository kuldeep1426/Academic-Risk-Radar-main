import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, ClipboardList, BookOpen, Activity, CalendarDays, Sparkles, Bell } from "lucide-react";
import { api, errMsg, fmtDate, fmtDateTime, labelize, pct, num } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { PageHeader, Panel, StatCard, StatusBadge, BlockSkeleton, ErrorState, CardsSkeleton } from "@/components/common";
import { TrendChart, BarsChart } from "@/components/charts";

export default function StudentDashboard() {
  const { user } = useAuth();
  const { data: d, isLoading, error, refetch } = useQuery({ queryKey: ["student-dashboard"], queryFn: async () => (await api.get("/analytics/me")).data });
  if (error) return <ErrorState message={errMsg(error)} onRetry={refetch} />;
  if (isLoading) return <><CardsSkeleton /><div className="mt-4"><BlockSkeleton /></div></>;
  const m = d.metrics;
  const sharedSessions = d.sessions;
  return (
    <div data-testid="student-dashboard">
      <PageHeader title={`Hi ${user.name.split(" ")[0]}, here's your progress`} description={`${d.university} · ${d.semester?.name || "Current semester"} · ${d.student.program}, Year ${d.student.year}`} />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Attendance" value={pct(m.attendance_pct)} icon={CalendarCheck} testid="student-attendance" />
        <StatCard label="Assessment average" value={pct(m.assessment_avg)} icon={ClipboardList} testid="student-assessment" />
        <StatCard label="Assignment completion" value={pct(m.assignment_completion)} icon={BookOpen} testid="student-assignments" />
        <StatCard label="Weekly LMS activity" value={m.lms_available ? num(m.engagement) : "Data not available"} icon={Activity} testid="student-lms" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Guidance for you" description="Based on your own recent weeks compared with earlier ones" className="lg:col-span-2" testid="student-guidance">
          <ul className="space-y-2">{d.guidance.map((g) => <li key={g} className="flex gap-2 rounded-lg bg-accent/50 p-3 text-sm"><Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{g}</li>)}</ul>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">{d.progress.filter((p) => p.available).map((p) => (
            <div key={p.key} className="rounded-lg border p-3 text-sm"><p className="font-medium">{p.label}</p><p className="text-muted-foreground">Earlier {p.key === "lms" ? p.earlier : pct(p.earlier)} → Recent {p.key === "lms" ? p.recent : pct(p.recent)}</p></div>))}</div>
        </Panel>
        <Panel title="Mentoring" description={`Your mentor: ${d.student.mentor_name || "not yet assigned"}`} testid="student-mentoring">
          {!d.interventions.length && !sharedSessions.length && <p className="text-sm text-muted-foreground">No appointments or recommendations shared yet.</p>}
          {d.interventions.map((i) => (
            <div key={i.id} className="border-b py-2.5 text-sm last:border-0">
              <div className="flex items-center justify-between"><p className="font-medium">{labelize(i.type)}</p><StatusBadge status={i.status} /></div>
              {i.shared_recommendation && <p className="mt-1 text-muted-foreground">{i.shared_recommendation}</p>}
              <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><CalendarDays className="h-3 w-3" /> Meeting {fmtDate(i.meeting_date)} · Next check-in {fmtDate(i.follow_up_date)}</p>
            </div>))}
          {sharedSessions.map((s) => <div key={s.id} className="border-b py-2.5 text-sm last:border-0"><p className="font-medium">Session on {fmtDate(s.date)}</p><p className="text-muted-foreground">{s.shared_notes}</p></div>)}
        </Panel>
        <Panel title="Progress over recent weeks" className="lg:col-span-2"><TrendChart data={d.weekly} yDomain={[0, 100]} lines={[{ key: "attendance", label: "Attendance %" }, { key: "assessment", label: "Assessment %" }, { key: "completion", label: "Assignments %" }]} /></Panel>
        <Panel title="Notifications" actions={<Link to="/notifications" className="text-xs text-primary hover:underline">View all</Link>}>
          {!d.notifications.length ? <p className="text-sm text-muted-foreground">No notifications.</p> : d.notifications.map((n) => (
            <div key={n.id} className="flex gap-2 border-b py-2 text-sm last:border-0"><Bell className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" /><div><p className="font-medium">{n.title}</p><p className="text-xs text-muted-foreground">{fmtDateTime(n.created_at)}</p></div></div>))}
        </Panel>
        <Panel title="My courses" className="lg:col-span-2" testid="student-courses"><BarsChart data={d.attendance.by_course.map((c) => ({ ...c, assessment_avg: d.assessments.by_course.find((x) => x.course_id === c.course_id)?.assessment_avg }))} xKey="course"
          bars={[{ key: "attendance", label: "Attendance %" }, { key: "assessment_avg", label: "Assessment %" }]} />
          <div className="mt-3 flex flex-wrap gap-2">{d.courses.map((c) => <span key={c.id} className="rounded-md border px-2 py-1 text-xs"><span className="font-mono">{c.code}</span> · {c.name}</span>)}</div>
        </Panel>
        <Panel title="Upcoming assignments">
          {!d.upcoming_assignments.length ? <p className="text-sm text-muted-foreground">Nothing pending right now.</p> : d.upcoming_assignments.map((a) => (
            <div key={a.id} className="flex justify-between border-b py-2 text-sm last:border-0"><span>{a.assignment_name}</span><span className="text-xs text-muted-foreground">Due {fmtDate(a.due_date)}</span></div>))}
          <Link to="/my-profile" className="mt-3 inline-block text-sm text-primary hover:underline" data-testid="student-view-profile-link">See full academic profile →</Link>
        </Panel>
      </div>
    </div>
  );
}
