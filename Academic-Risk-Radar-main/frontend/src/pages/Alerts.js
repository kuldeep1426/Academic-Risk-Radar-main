import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, CheckCircle2, Eye, XCircle, HeartHandshake, UserCog, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, download, errMsg, fmtDate, fmtDateTime, labelize, pct } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useListParams, useList } from "@/components/CrudPage";
import { DataTable } from "@/components/DataTable";
import { FilterBar, FormDialog } from "@/components/forms";
import { PageHeader, Panel, StatusBadge, RiskBadge, KV, BlockSkeleton, ErrorState } from "@/components/common";
import { BarsChart, TrendChart } from "@/components/charts";
import { InterventionDialog } from "@/pages/Interventions";

const ALERT_STATUSES = ["new", "acknowledged", "intervention_planned", "monitoring", "resolved", "dismissed"];

export function AlertsPage() {
  const { user } = useAuth();
  const nav = useNavigate();
  const { values, set, reset, onSort } = useListParams();
  const { data, isLoading, error, refetch } = useList("/alerts", values);
  const columns = [
    { key: "student_name", label: "Student", render: (r) => <><span className="font-medium">{r.student_name}</span><span className="block font-mono text-xs text-muted-foreground">{r.student_code}</span></> },
    { key: "score", label: "Risk", sortable: true, render: (r) => <RiskBadge level={r.level} score={r.score} /> },
    { key: "signals", label: "Detected signals", render: (r) => <div className="flex flex-wrap gap-1">{r.detected_keys?.map((k) => <span key={k} className="rounded bg-muted px-1.5 py-0.5 text-[11px] capitalize">{k === "lms" ? "LMS" : k}</span>)}</div> },
    { key: "confidence", label: "Confidence", render: (r) => <span className="text-xs capitalize">{r.confidence} ({r.confidence_score}%)</span> },
    { key: "department_name", label: "Department" }, { key: "mentor_name", label: "Mentor" },
    { key: "status", label: "Status", render: (r) => <StatusBadge status={r.status} /> },
    { key: "created_at", label: "Detected", sortable: true, render: (r) => fmtDate(r.created_at) },
  ];
  return (
    <div data-testid="alerts-page">
      <PageHeader title="Risk alerts" description="Explainable alerts generated when a student's recent performance deteriorates relative to their own baseline." actions={
        <Button variant="outline" size="sm" onClick={() => download("/alerts/export", values, "alerts.csv").catch((e) => toast.error(errMsg(e)))} data-testid="export-csv-btn"><Download className="h-4 w-4" /> Export CSV</Button>} />
      <FilterBar values={values} onChange={set} onReset={reset} searchPlaceholder="Search student"
        filters={[{ name: "level", label: "Risk level", options: ["moderate", "high", "critical"] }, { name: "status", label: "Status", options: ALERT_STATUSES },
          { name: "department_id", label: "Department", optionsKey: "departments" }, { name: "course_id", label: "Course", optionsKey: "courses" },
          ...(user.role === "admin" ? [{ name: "mentor_id", label: "Mentor", optionsKey: "mentors" }] : []),
          { name: "date_from", label: "Detected from", type: "date" }, { name: "date_to", label: "Detected to", type: "date" }]} />
      <DataTable testid="alerts-table" columns={columns} rows={data?.items} loading={isLoading} error={error && errMsg(error)} onRetry={refetch} sort={{ by: values.sort_by, order: values.order }} onSort={onSort}
        pageInfo={data && { page: data.page, pages: data.pages, total: data.total }} onPage={(p) => set("page", p)} onRowClick={(r) => nav(`/alerts/${r.id}`)}
        empty={{ title: "No alerts match", description: "Alerts appear when the risk engine detects meaningful deterioration." }} />
    </div>
  );
}

function SignalTable({ signals }) {
  return (
    <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="signal-table">
      <thead className="text-left text-xs uppercase text-muted-foreground"><tr>{["Signal", "Baseline", "Recent", "Change", "Samples (base / recent)", "Signal score", ""].map((h) => <th key={h} className="px-2 py-2 font-medium">{h}</th>)}</tr></thead>
      <tbody>{signals.map((s) => (
        <tr key={s.key} className="border-t">
          <td className="px-2 py-2 font-medium">{s.label}</td>
          <td className="px-2 py-2 tabular">{s.key === "lms" ? s.baseline ?? "—" : pct(s.baseline)}</td>
          <td className="px-2 py-2 tabular">{s.key === "lms" ? s.recent ?? "—" : pct(s.recent)}</td>
          <td className={`px-2 py-2 tabular ${s.change_pct < 0 ? "text-[hsl(var(--risk-high))]" : ""}`}>{s.change_pct == null ? "—" : `${s.change_pct > 0 ? "+" : ""}${s.change_pct}%`}</td>
          <td className="px-2 py-2 tabular text-muted-foreground">{s.n_baseline} / {s.n_recent}</td>
          <td className="px-2 py-2 tabular">{s.available ? s.score : "—"}</td>
          <td className="px-2 py-2">{!s.available ? <span className="text-xs text-muted-foreground">Insufficient data</span> : s.detected ? <span className="text-xs font-medium text-[hsl(var(--risk-high))]">Deterioration detected</span> : <span className="text-xs text-muted-foreground">Within normal range</span>}</td>
        </tr>))}</tbody>
    </table></div>
  );
}

export function SignalPanel({ risk, history }) {
  const comp = (risk.signals || []).filter((s) => s.key !== "lms" && s.available).map((s) => ({ signal: s.label.replace(" performance", "").replace(" completion", ""), Baseline: s.baseline, Recent: s.recent }));
  return (
    <>
      <div className="rounded-lg border-l-4 border-primary bg-accent/40 p-4 text-sm leading-relaxed" data-testid="risk-explanation">{risk.explanation}</div>
      <div className="mt-4"><SignalTable signals={risk.signals || []} /></div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div><p className="mb-2 text-xs font-medium text-muted-foreground">Baseline vs recent (%)</p><BarsChart data={comp} xKey="signal" height={220} bars={[{ key: "Baseline", label: "Historical baseline", color: "#94a3b8" }, { key: "Recent", label: "Recent window", color: "#1d5fd1" }]} /></div>
        <div><p className="mb-2 text-xs font-medium text-muted-foreground">Risk score history</p><TrendChart data={(history || []).filter((h) => h.score != null)} xKey="date" height={220} yDomain={[0, 100]} lines={[{ key: "score", label: "Risk score", color: "#c22f3d" }]} /></div>
      </div>
      <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />Recent window: last {risk.observation_days} days · Baseline: the {risk.baseline_days} days before that. This score is an indicator for human review. It is not a diagnosis and does not show a cause.</p>
    </>
  );
}

export function AlertDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const { data: a, isLoading, error, refetch } = useQuery({ queryKey: ["alert", id], queryFn: async () => (await api.get(`/alerts/${id}`)).data });
  const [dismiss, setDismiss] = useState(false);
  const [assign, setAssign] = useState(false);
  const [intv, setIntv] = useState(false);
  const status = useMutation({
    mutationFn: (b) => api.patch(`/alerts/${id}/status`, b),
    onSuccess: () => { toast.success("Alert updated"); setDismiss(false); qc.invalidateQueries(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const assignM = useMutation({ mutationFn: (b) => api.patch(`/alerts/${id}/assign`, b), onSuccess: () => { toast.success("Alert assigned"); setAssign(false); qc.invalidateQueries(); }, onError: (e) => toast.error(errMsg(e)) });
  if (error) return <ErrorState message={errMsg(error)} onRetry={refetch} />;
  if (isLoading) return <BlockSkeleton h="h-96" />;
  const closed = ["resolved", "dismissed"].includes(a.status);
  return (
    <div data-testid="alert-detail">
      <PageHeader title={`Alert · ${a.student_name}`} description={`Detected ${fmtDateTime(a.created_at)} · Mentor: ${a.mentor_name || "Unassigned"}`} actions={<>
        {a.status === "new" && <Button variant="outline" size="sm" onClick={() => status.mutate({ status: "acknowledged" })} data-testid="alert-acknowledge-btn"><CheckCircle2 className="h-4 w-4" /> Acknowledge</Button>}
        {!closed && <Button variant="outline" size="sm" onClick={() => status.mutate({ status: "monitoring" })} data-testid="alert-monitor-btn"><Eye className="h-4 w-4" /> Monitor</Button>}
        {!closed && <Button variant="outline" size="sm" onClick={() => status.mutate({ status: "resolved" })} data-testid="alert-resolve-btn"><CheckCircle2 className="h-4 w-4" /> Resolve</Button>}
        {!closed && <Button variant="outline" size="sm" onClick={() => setDismiss(true)} data-testid="alert-dismiss-btn"><XCircle className="h-4 w-4" /> Dismiss</Button>}
        {closed && <Button variant="outline" size="sm" onClick={() => status.mutate({ status: "monitoring", note: "Reopened" })} data-testid="alert-reopen-btn">Reopen</Button>}
        {user.role === "admin" && <Button variant="outline" size="sm" onClick={() => setAssign(true)} data-testid="alert-assign-btn"><UserCog className="h-4 w-4" /> Assign</Button>}
        <Button size="sm" onClick={() => setIntv(true)} data-testid="alert-create-intervention-btn"><HeartHandshake className="h-4 w-4" /> Create intervention</Button></>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Why this alert was generated" className="lg:col-span-2" testid="alert-explanation-panel">
          <SignalPanel risk={a} history={a.student?.risk_history} />
        </Panel>
        <div className="space-y-4">
          <Panel title="Summary">
            <div className="grid grid-cols-2 gap-4">
              <KV label="Risk"><RiskBadge level={a.level} score={a.score} /></KV><KV label="Status"><StatusBadge status={a.status} /></KV>
              <KV label="Confidence"><span className="capitalize">{a.confidence} ({a.confidence_score}%)</span></KV><KV label="Current score">{a.current_score ?? a.score}</KV>
              <KV label="Student"><Link className="text-primary hover:underline" to={`/students/${a.student_id}`}>{a.student_code}</Link></KV><KV label="Department">{a.department_name}</KV>
            </div>
            {a.dismiss_reason && <p className="mt-4 rounded-md bg-muted p-3 text-sm"><span className="font-medium">Dismissed:</span> {a.dismiss_reason}</p>}
          </Panel>
          <Panel title="Recommended follow-up" testid="alert-recommendations">
            <ul className="list-disc space-y-1.5 pl-5 text-sm">{a.recommended_actions?.map((r) => <li key={r}>{r}</li>)}</ul>
          </Panel>
          <Panel title="Interventions">
            {!a.interventions?.length ? <p className="text-sm text-muted-foreground">No intervention linked yet.</p> : a.interventions.map((i) => (
              <Link key={i.id} to={`/interventions/${i.id}`} className="flex items-center justify-between border-b py-2 text-sm last:border-0 hover:text-primary"><span>{labelize(i.type)}</span><StatusBadge status={i.status} /></Link>))}
          </Panel>
          <Panel title="Alert history" testid="alert-history">
            <ol className="space-y-3 border-l pl-4">{a.history?.slice().reverse().map((h, k) => (
              <li key={k} className="text-sm"><p className="font-medium">{labelize(h.action.replace("status:", "status → "))}</p><p className="text-xs text-muted-foreground">{h.by} · {fmtDateTime(h.at)}</p>{h.note && <p className="text-xs">{h.note}</p>}</li>))}</ol>
          </Panel>
        </div>
      </div>
      {dismiss && <FormDialog open onOpenChange={(o) => !o && setDismiss(false)} title="Dismiss alert" description="A documented reason is required and will be kept in the alert history."
        fields={[{ name: "dismiss_reason", label: "Reason", type: "textarea", required: true, minLength: 5 }]} submitLabel="Dismiss alert" submitting={status.isPending} onSubmit={(b) => status.mutate({ status: "dismissed", dismiss_reason: b.dismiss_reason })} />}
      {assign && <FormDialog open onOpenChange={(o) => !o && setAssign(false)} title="Assign alert" fields={[{ name: "mentor_id", label: "Mentor", type: "select", optionsKey: "mentors", required: true }]}
        initial={{ mentor_id: a.mentor_id }} submitLabel="Assign" submitting={assignM.isPending} onSubmit={(b) => assignM.mutate(b)} />}
      {intv && <InterventionDialog onClose={() => setIntv(false)} fixed={{ student_id: a.student_id, alert_id: a.id }}
        initial={{ type: a.detected_keys?.includes("attendance") ? "attendance_follow_up" : a.detected_keys?.includes("assignment") ? "assignment_support" : "academic_counselling", description: a.explanation, action_plan: a.recommended_actions?.join("\n") }} />}
    </div>
  );
}
