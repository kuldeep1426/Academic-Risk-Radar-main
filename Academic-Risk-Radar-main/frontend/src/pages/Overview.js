import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Users, GraduationCap, Building2, Library, Siren, AlertTriangle, ShieldCheck, HelpCircle, HeartHandshake, Clock, TrendingUp, TrendingDown, BellRing, CalendarClock } from "lucide-react";
import { api, cleanParams, errMsg, fmtDate, labelize, pct } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useListParams } from "@/components/CrudPage";
import { FilterBar } from "@/components/forms";
import { PageHeader, StatCard, Panel, CardsSkeleton, BlockSkeleton, ErrorState, RiskBadge, StatusBadge, EmptyState } from "@/components/common";
import { TrendChart, BarsChart, DonutChart, RISK_COLORS } from "@/components/charts";

export const ANALYTICS_FILTERS = [
  { name: "academic_year", label: "Academic year", optionsKey: "academic_years" }, { name: "semester_id", label: "Semester", optionsKey: "semesters" },
  { name: "department_id", label: "Department", optionsKey: "departments" }, { name: "course_id", label: "Course", optionsKey: "courses" },
  { name: "section", label: "Section", optionsKey: "sections" }, { name: "mentor_id", label: "Mentor", optionsKey: "mentors", adminOnly: true },
  { name: "risk_level", label: "Risk level", options: ["low", "moderate", "high", "critical", "insufficient"] },
];

function useOverview(values) {
  return useQuery({ queryKey: ["overview", values], queryFn: async () => (await api.get("/analytics/overview", { params: cleanParams(values) })).data });
}

function Filters({ values, set, reset }) {
  const { user } = useAuth();
  return <FilterBar search={false} filters={ANALYTICS_FILTERS.filter((f) => !f.adminOnly || user.role === "admin")} values={values} onChange={set} onReset={reset} />;
}

export function OverviewCharts({ data, full }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Panel title="Risk distribution" description="Current classification of filtered students" testid="chart-risk-distribution">
        <DonutChart data={data.risk_distribution} nameKey="level" colors={RISK_COLORS} />
      </Panel>
      <Panel title="Department-wise risk" description="Students per risk level" className="lg:col-span-2" testid="chart-department-risk">
        <BarsChart data={data.department_comparison} xKey="department" stacked bars={["low", "moderate", "high", "critical", "insufficient"].map((k) => ({ key: k, label: labelize(k), color: RISK_COLORS[k] }))} />
      </Panel>
      <Panel title="Attendance & assessment trend" description="Weekly averages (%)" className="lg:col-span-2" testid="chart-weekly-trend">
        <TrendChart data={data.weekly} yDomain={[0, 100]} lines={[{ key: "attendance", label: "Attendance %" }, { key: "assessment", label: "Assessment avg %" }, { key: "completion", label: "Assignment completion %" }]} />
      </Panel>
      <Panel title="Intervention status" testid="chart-intervention-status">
        <BarsChart data={data.intervention_status.map((d) => ({ ...d, status: labelize(d.status) }))} xKey="status" layout="vertical" bars={[{ key: "count", label: "Interventions" }]} />
      </Panel>
      {full && <>
        <Panel title="Risk alerts over time" description="New alerts per week by level" className="lg:col-span-2" testid="chart-alerts-over-time">
          <BarsChart data={data.alerts_over_time} xKey="week" stacked bars={["moderate", "high", "critical"].map((k) => ({ key: k, label: labelize(k), color: RISK_COLORS[k] }))} />
        </Panel>
        <Panel title="Engagement overview" description="LMS activity vs each student's baseline" testid="chart-engagement">
          <DonutChart data={data.engagement_overview} nameKey="label" colors={{ Increasing: "#2f8a4f", Stable: "#1d5fd1", Declining: "#d0611c", "No data": "#a5adbb" }} />
        </Panel>
        <Panel title="Academic performance distribution" description="Students by assessment average" className="lg:col-span-2" testid="chart-performance">
          <BarsChart data={data.performance_distribution} xKey="bucket" bars={[{ key: "count", label: "Students" }]} />
        </Panel>
        <Panel title="LMS engagement trend" description="Weekly activity per active student" testid="chart-lms-trend">
          <TrendChart data={data.weekly} lines={[{ key: "engagement", label: "Engagement index", color: "#0f9b8e" }]} />
        </Panel>
      </>}
    </div>
  );
}

function Kpis({ k, mentor }) {
  const items = mentor ? [
    ["Assigned students", k.total_students, Users, "default", "/students"], ["High / critical risk", k.high_risk, AlertTriangle, "danger", "/students?risk_level=high"],
    ["Moderate risk", k.moderate_risk, Siren, "warn", "/students?risk_level=moderate"], ["New alerts", k.new_alerts, BellRing, "default", "/alerts?status=new"],
    ["Pending interventions", k.active_interventions, HeartHandshake, "default", "/interventions?view=active"], ["Overdue follow-ups", k.overdue_interventions, Clock, "danger", "/interventions?view=overdue"],
    ["Risk increased", k.risk_increased, TrendingUp, "warn"], ["Improving", k.improving, TrendingDown, "good"],
  ] : [
    ["Total students", k.total_students, Users, "default", "/students"], ["Faculty", k.total_faculty, GraduationCap, "default", "/faculty"],
    ["Departments", k.total_departments, Building2, "muted", "/departments"], ["Courses", k.total_courses, Library, "muted", "/courses"],
    ["High / critical risk", k.high_risk, AlertTriangle, "danger", "/students?risk_level=high"], ["Moderate risk", k.moderate_risk, Siren, "warn", "/students?risk_level=moderate"],
    ["Low risk", k.low_risk, ShieldCheck, "good", "/students?risk_level=low"], ["Insufficient data", k.insufficient_data, HelpCircle, "muted", "/students?risk_level=insufficient"],
    ["Active interventions", k.active_interventions, HeartHandshake, "default", "/interventions?view=active"], ["Overdue follow-ups", k.overdue_interventions, Clock, "danger", "/interventions?view=overdue"],
    ["Risk recently increased", k.risk_increased, TrendingUp, "warn"], ["Improving students", k.improving, TrendingDown, "good"],
  ];
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
      {items.map(([label, v, icon, tone, to]) => <StatCard key={label} label={label} value={v} icon={icon} tone={tone} to={to} testid={`kpi-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`} />)}
    </div>
  );
}

export function AdminDashboard() {
  const { values, set, reset } = useListParams();
  const { data, isLoading, error, refetch } = useOverview(values);
  return (
    <div data-testid="admin-dashboard">
      <PageHeader title="University overview" description="Live early-warning metrics calculated from attendance, assessment, assignment and LMS records." />
      <Filters values={values} set={set} reset={reset} />
      {error ? <ErrorState message={errMsg(error)} onRetry={refetch} /> : isLoading ? <><CardsSkeleton n={8} /><div className="mt-4"><BlockSkeleton /></div></> : <>
        <Kpis k={data.kpis} />
        <OverviewCharts data={data} full />
      </>}
    </div>
  );
}

export function AnalyticsPage() {
  const { values, set, reset } = useListParams();
  const { data, isLoading, error, refetch } = useOverview(values);
  return (
    <div data-testid="analytics-page">
      <PageHeader title="Analytics" description="Explore academic risk, performance and engagement patterns across your authorised students." />
      <Filters values={values} set={set} reset={reset} />
      {error ? <ErrorState message={errMsg(error)} onRetry={refetch} /> : isLoading ? <BlockSkeleton h="h-96" /> : <>
        <OverviewCharts data={data} full />
        <Panel title="Department comparison" className="mt-4" testid="department-table">
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs uppercase text-muted-foreground"><tr>{["Department", "Low", "Moderate", "High", "Critical", "Insufficient", "Avg score"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody>{data.department_comparison.map((d) => <tr key={d.department} className="border-t"><td className="px-3 py-2 font-medium">{d.department_name}</td>{["low", "moderate", "high", "critical", "insufficient", "avg_score"].map((k) => <td key={k} className="px-3 py-2 tabular">{d[k] ?? "—"}</td>)}</tr>)}</tbody></table></div>
        </Panel>
      </>}
    </div>
  );
}

function StudentRow({ s, right }) {
  return (
    <Link to={s.alert ? `/alerts/${s.alert.id}` : `/students/${s.id}`} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-accent/30" data-testid={`priority-${s.id}`}>
      <div className="min-w-0"><p className="truncate text-sm font-medium">{s.name}</p><p className="truncate text-xs text-muted-foreground"><span className="font-mono">{s.student_code}</span> · Attendance {pct(s.metrics?.attendance_pct)} · Assessments {pct(s.metrics?.assessment_avg)}</p></div>
      {right}
    </Link>
  );
}

export function MentorDashboard() {
  const { user } = useAuth();
  const { values, set, reset } = useListParams();
  const ov = useOverview(values);
  const cl = useQuery({ queryKey: ["caseload", values], queryFn: async () => (await api.get("/analytics/caseload", { params: cleanParams(values) })).data });
  if (ov.error) return <ErrorState message={errMsg(ov.error)} onRetry={ov.refetch} />;
  return (
    <div data-testid="mentor-dashboard">
      <PageHeader title={`Welcome back, ${user.name}`} description="Your assigned students, open alerts and follow-ups needing attention." />
      <Filters values={values} set={set} reset={reset} />
      {ov.isLoading || cl.isLoading ? <CardsSkeleton n={8} /> : <>
        <Kpis k={ov.data.kpis} mentor />
        <div className="mb-4 grid gap-4 lg:grid-cols-3">
          <Panel title="Priority follow-up list" description="Ranked by priority: risk score plus weight for new alerts and overdue follow-ups" className="lg:col-span-2" testid="priority-list">
            {cl.data.priority.length ? <div className="space-y-2">{cl.data.priority.map((s) => <StudentRow key={s.id} s={s} right={<div className="flex shrink-0 items-center gap-2">{s.overdue > 0 && <span className="text-xs text-destructive">{s.overdue} overdue</span>}<RiskBadge level={s.risk.level} score={s.risk.score} /></div>} />)}</div>
              : <EmptyState title="No students need follow-up" description="New alerts and overdue follow-ups will appear here." />}
          </Panel>
          <div className="space-y-4">
            <Panel title="Upcoming follow-ups" testid="upcoming-followups">
              {cl.data.upcoming.length ? cl.data.upcoming.map((i) => <Link key={i.id} to={`/interventions/${i.id}`} className="flex items-center justify-between border-b py-2 text-sm last:border-0 hover:text-primary"><span className="truncate">{i.student_name}</span><span className="flex items-center gap-1 text-xs text-muted-foreground"><CalendarClock className="h-3 w-3" />{fmtDate(i.follow_up_date)}</span></Link>)
                : <p className="text-sm text-muted-foreground">No follow-ups in the next 14 days.</p>}
            </Panel>
            <Panel title="Overdue follow-ups" testid="overdue-followups">
              {cl.data.overdue.length ? cl.data.overdue.map((i) => <Link key={i.id} to={`/interventions/${i.id}`} className="flex items-center justify-between border-b py-2 text-sm last:border-0 hover:text-primary"><span className="truncate">{i.student_name}</span><span className="text-xs text-destructive">{fmtDate(i.follow_up_date)}</span></Link>)
                : <p className="text-sm text-muted-foreground">Nothing overdue.</p>}
            </Panel>
            <Panel title="Recently improved" testid="improved-students">
              {cl.data.improved.length ? cl.data.improved.map((s) => <Link key={s.id} to={`/students/${s.id}`} className="flex items-center justify-between border-b py-2 text-sm last:border-0 hover:text-primary"><span className="truncate">{s.name}</span><StatusBadge status="improving" /></Link>)
                : <p className="text-sm text-muted-foreground">No improvements detected yet.</p>}
            </Panel>
          </div>
        </div>
        <OverviewCharts data={ov.data} />
      </>}
    </div>
  );
}
