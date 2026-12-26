import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarDays, Download, LayoutList, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, cleanParams, download, errMsg, fmtDate, fmtDateTime, labelize, pct, today } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useListParams, useList } from "@/components/CrudPage";
import { DataTable } from "@/components/DataTable";
import { FilterBar, FormDialog } from "@/components/forms";
import { PageHeader, Panel, StatusBadge, RiskBadge, KV, BlockSkeleton, ErrorState, EmptyState } from "@/components/common";
import { SESSION_FIELDS } from "@/pages/Resources";

export const INT_TYPES = ["academic_counselling", "attendance_follow_up", "assignment_support", "study_planning", "faculty_discussion", "peer_learning_support", "other"];
export const INT_STATUSES = ["planned", "in_progress", "follow_up_required", "completed", "cancelled"];

export function interventionFields(role, fixedStudent) {
  return [
    ...(fixedStudent ? [] : [{ name: "student_id", label: "Student", type: "select", optionsKey: "students", optionLabel: (o) => `${o.label} (${o.student_code})`, required: true }]),
    ...(role === "admin" ? [{ name: "mentor_id", label: "Mentor (defaults to assigned mentor)", type: "select", optionsKey: "mentors" }] : []),
    { name: "type", label: "Intervention type", type: "select", options: INT_TYPES, required: true, default: "academic_counselling" },
    { name: "status", label: "Status", type: "select", options: INT_STATUSES, required: true, default: "planned" },
    { name: "description", label: "Description", type: "textarea", required: true, minLength: 3 }, { name: "action_plan", label: "Action plan", type: "textarea" },
    { name: "meeting_date", label: "Meeting date", type: "date" }, { name: "follow_up_date", label: "Follow-up date", type: "date" },
    { name: "outcome", label: "Outcome", type: "textarea" }, { name: "notes", label: "Mentor notes (private)", type: "textarea" },
    { name: "shared_with_student", label: "Share a recommendation with the student", type: "checkbox" },
    { name: "shared_recommendation", label: "Recommendation visible to student", type: "textarea", hidden: (v) => !v.shared_with_student },
  ];
}

export function InterventionDialog({ onClose, initial = {}, fixed = {} }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const m = useMutation({
    mutationFn: (b) => (initial.id ? api.put(`/interventions/${initial.id}`, b) : api.post("/interventions", { ...b, ...fixed })),
    onSuccess: (r) => {
      toast.success(initial.id ? "Intervention updated" : "Intervention created");
      qc.invalidateQueries();
      onClose();
      if (!initial.id) nav(`/interventions/${r.data.id}`);
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  return <FormDialog open onOpenChange={(o) => !o && onClose()} title={initial.id ? "Edit intervention" : "Create intervention"}
    fields={interventionFields(user.role, !!fixed.student_id || !!initial.id)} initial={initial} submitting={m.isPending} onSubmit={(b) => m.mutate(b)} />;
}

const VIEWS = [["all", "All"], ["active", "Active"], ["upcoming", "Upcoming"], ["overdue", "Overdue"], ["timeline", "Calendar"]];

function Timeline({ values }) {
  const { data, isLoading } = useQuery({ queryKey: ["int-timeline", values], queryFn: async () => (await api.get("/interventions", { params: cleanParams({ ...values, view: "active", page_size: 200, sort_by: "follow_up_date", order: "asc" }) })).data });
  if (isLoading) return <BlockSkeleton />;
  const groups = {};
  (data?.items || []).filter((i) => i.follow_up_date).forEach((i) => { const k = i.follow_up_date.slice(0, 7); (groups[k] = groups[k] || []).push(i); });
  if (!Object.keys(groups).length) return <EmptyState title="No scheduled follow-ups" />;
  const t = today();
  return (
    <div className="space-y-6" data-testid="intervention-timeline">
      {Object.entries(groups).map(([month, items]) => (
        <div key={month}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</p>
          <div className="relative space-y-2 border-l-2 border-border pl-5">
            {items.map((i) => (
              <Link key={i.id} to={`/interventions/${i.id}`} className="relative flex flex-col gap-1 rounded-lg border bg-card p-3 transition-colors hover:border-primary/40 sm:flex-row sm:items-center sm:justify-between">
                <span className={`absolute -left-[27px] top-4 h-3 w-3 rounded-full border-2 border-white ${i.follow_up_date < t ? "bg-destructive" : "bg-primary"}`} />
                <div><p className="text-sm font-medium">{i.student_name} · {labelize(i.type)}</p><p className="text-xs text-muted-foreground">{i.mentor_name}</p></div>
                <div className="flex items-center gap-2"><span className={`text-xs tabular ${i.follow_up_date < t ? "font-medium text-destructive" : "text-muted-foreground"}`}>{fmtDate(i.follow_up_date)}</span><StatusBadge status={i.status} /></div>
              </Link>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function InterventionsPage() {
  const { user } = useAuth();
  const nav = useNavigate();
  const { values, set, reset, onSort } = useListParams({ view: "all" });
  const listVals = { ...values, view: values.view === "all" || values.view === "timeline" ? undefined : values.view };
  const { data, isLoading, error, refetch } = useList("/interventions", listVals);
  const [create, setCreate] = useState(false);
  const t = today();
  const columns = [
    { key: "student_name", label: "Student", render: (r) => <><span className="font-medium">{r.student_name}</span><span className="block font-mono text-xs text-muted-foreground">{r.student_code}</span></> },
    { key: "type", label: "Type", render: (r) => labelize(r.type) }, { key: "mentor_name", label: "Mentor" },
    { key: "status", label: "Status", render: (r) => <StatusBadge status={r.status} /> },
    { key: "meeting_date", label: "Meeting", sortable: true, render: (r) => fmtDate(r.meeting_date) },
    { key: "follow_up_date", label: "Follow-up", sortable: true, render: (r) => <span className={r.follow_up_date && r.follow_up_date < t && !["completed", "cancelled"].includes(r.status) ? "font-medium text-destructive" : ""}>{fmtDate(r.follow_up_date)}</span> },
    { key: "created_at", label: "Created", sortable: true, render: (r) => fmtDate(r.created_at) },
  ];
  return (
    <div data-testid="interventions-page">
      <PageHeader title="Interventions" description="Plan, track and follow up mentoring interventions." actions={<>
        <Button variant="outline" size="sm" onClick={() => download("/interventions/export", listVals, "interventions.csv")} data-testid="export-csv-btn"><Download className="h-4 w-4" /> Export CSV</Button>
        <Button size="sm" onClick={() => setCreate(true)} data-testid="create-intervention-btn"><Plus className="h-4 w-4" /> New intervention</Button></>} />
      <Tabs value={values.view} onValueChange={(v) => set("view", v)} className="mb-4">
        <TabsList>{VIEWS.map(([k, l]) => <TabsTrigger key={k} value={k} data-testid={`view-${k}`}>{k === "timeline" ? <CalendarDays className="mr-1 h-3.5 w-3.5" /> : k === "all" ? <LayoutList className="mr-1 h-3.5 w-3.5" /> : null}{l}</TabsTrigger>)}</TabsList>
      </Tabs>
      <FilterBar values={values} onChange={set} onReset={reset} searchPlaceholder="Search student or description"
        filters={[...(values.view === "all" ? [{ name: "status", label: "Status", options: INT_STATUSES }] : []), { name: "type", label: "Type", options: INT_TYPES }, ...(user.role === "admin" ? [{ name: "mentor_id", label: "Mentor", optionsKey: "mentors" }] : [])]} />
      {values.view === "timeline" ? <Timeline values={{ type: values.type, mentor_id: values.mentor_id, q: values.q }} /> :
        <DataTable columns={columns} rows={data?.items} loading={isLoading} error={error && errMsg(error)} onRetry={refetch} sort={{ by: values.sort_by, order: values.order }} onSort={onSort}
          pageInfo={data && { page: data.page, pages: data.pages, total: data.total }} onPage={(p) => set("page", p)} onRowClick={(r) => nav(`/interventions/${r.id}`)} />}
      {create && <InterventionDialog onClose={() => setCreate(false)} />}
    </div>
  );
}

function Delta({ before, after, invert }) {
  if (before == null || after == null) return <span className="text-muted-foreground">—</span>;
  const d = Math.round((after - before) * 10) / 10;
  const good = invert ? d < 0 : d > 0;
  return <span className={`tabular font-medium ${d === 0 ? "" : good ? "text-[hsl(var(--risk-low))]" : "text-[hsl(var(--risk-high))]"}`}>{d > 0 ? "+" : ""}{d}</span>;
}

export function InterventionDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { data: i, isLoading, error, refetch } = useQuery({ queryKey: ["intervention", id], queryFn: async () => (await api.get(`/interventions/${id}`)).data });
  const [edit, setEdit] = useState(false);
  const [fu, setFu] = useState(false);
  const [session, setSession] = useState(false);
  const inv = () => qc.invalidateQueries();
  const addFu = useMutation({ mutationFn: (b) => api.post(`/interventions/${id}/follow-ups`, b), onSuccess: () => { toast.success("Follow-up recorded"); setFu(false); inv(); }, onError: (e) => toast.error(errMsg(e)) });
  const addSession = useMutation({ mutationFn: (b) => api.post("/mentoring-sessions", b), onSuccess: () => { toast.success("Session recorded"); setSession(false); inv(); }, onError: (e) => toast.error(errMsg(e)) });
  const setStatus = useMutation({ mutationFn: (s) => api.put(`/interventions/${id}`, { status: s }), onSuccess: () => { toast.success("Status updated"); inv(); }, onError: (e) => toast.error(errMsg(e)) });
  if (error) return <ErrorState message={errMsg(error)} onRetry={refetch} />;
  if (isLoading) return <BlockSkeleton h="h-96" />;
  const mb = i.metrics_at_creation || {}, ma = i.current_metrics || {};
  return (
    <div data-testid="intervention-detail">
      <PageHeader title={`${labelize(i.type)} — ${i.student_name}`} description={`Mentor: ${i.mentor_name || "—"} · Created ${fmtDate(i.created_at)}`} actions={<>
        <Button variant="outline" size="sm" onClick={() => setSession(true)} data-testid="add-session-btn">Record session</Button>
        <Button variant="outline" size="sm" onClick={() => setFu(true)} data-testid="add-followup-btn">Add follow-up</Button>
        <Button size="sm" onClick={() => setEdit(true)} data-testid="edit-intervention-btn">Edit</Button></>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Details" className="lg:col-span-2">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <KV label="Status"><StatusBadge status={i.status} /></KV><KV label="Meeting">{fmtDate(i.meeting_date)}</KV>
            <KV label="Follow-up">{fmtDate(i.follow_up_date)}</KV><KV label="Student"><Link className="text-primary hover:underline" to={`/students/${i.student_id}`}>{i.student_code}</Link></KV>
          </div>
          <div className="mt-5 space-y-4 text-sm">
            <div><p className="text-xs text-muted-foreground">Description</p><p className="mt-1 whitespace-pre-line">{i.description}</p></div>
            <div><p className="text-xs text-muted-foreground">Action plan</p><p className="mt-1 whitespace-pre-line">{i.action_plan || "—"}</p></div>
            <div><p className="text-xs text-muted-foreground">Outcome</p><p className="mt-1 whitespace-pre-line">{i.outcome || "—"}</p></div>
            <div><p className="text-xs text-muted-foreground">Private notes</p><p className="mt-1 whitespace-pre-line">{i.notes || "—"}</p></div>
            {i.shared_with_student && <div className="rounded-lg border bg-accent/40 p-3"><p className="text-xs text-muted-foreground">Shared with student</p><p className="mt-1">{i.shared_recommendation || "—"}</p></div>}
            {i.alert_id && <Link to={`/alerts/${i.alert_id}`} className="inline-block text-primary hover:underline">View originating alert →</Link>}
          </div>
          <div className="mt-5 flex flex-wrap gap-2">{INT_STATUSES.filter((s) => s !== i.status).map((s) => <Button key={s} variant="outline" size="sm" onClick={() => setStatus.mutate(s)} data-testid={`set-status-${s}`}>Mark {labelize(s).toLowerCase()}</Button>)}</div>
        </Panel>
        <Panel title="Progress since intervention" description="Current values compared with when the intervention was created" testid="intervention-progress">
          <div className="space-y-3 text-sm">
            <div className="flex justify-between"><span>Risk score</span><span>{i.risk_score_at_creation ?? "—"} → {i.current_risk?.score ?? "—"} (<Delta before={i.risk_score_at_creation} after={i.current_risk?.score} invert />)</span></div>
            {[["Attendance", "attendance_pct"], ["Assessment avg", "assessment_avg"], ["Assignment completion", "assignment_completion"]].map(([l, k]) => (
              <div key={k} className="flex justify-between"><span>{l}</span><span>{pct(mb[k])} → {pct(ma[k])} (<Delta before={mb[k]} after={ma[k]} />)</span></div>))}
            <div className="pt-2"><RiskBadge level={i.current_risk?.level} score={i.current_risk?.score} /></div>
          </div>
        </Panel>
        <Panel title="Follow-ups" className="lg:col-span-2" testid="followups-list">
          {!i.follow_ups?.length ? <p className="text-sm text-muted-foreground">No follow-ups recorded.</p> : i.follow_ups.slice().reverse().map((f) => (
            <div key={f.id} className="border-b py-2 text-sm last:border-0"><p className="font-medium">{fmtDate(f.date)} · {f.by}</p><p className="text-muted-foreground">{f.note}</p></div>))}
          <p className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Mentoring sessions</p>
          {!i.sessions?.length ? <p className="text-sm text-muted-foreground">No sessions linked.</p> : i.sessions.map((s) => (
            <div key={s.id} className="border-b py-2 text-sm last:border-0"><p className="font-medium">{fmtDate(s.date)} · {labelize(s.mode)}</p><p className="text-muted-foreground">{s.summary}</p></div>))}
        </Panel>
        <Panel title="History" testid="intervention-history">
          <ol className="space-y-3 border-l pl-4">{(i.history || []).slice().reverse().map((h, k) => (
            <li key={k} className="text-sm"><p className="font-medium">{labelize(h.action.replace("status:", "status → "))}</p><p className="text-xs text-muted-foreground">{h.by} · {fmtDateTime(h.at)}</p>{h.note && <p className="text-xs">{h.note}</p>}</li>))}</ol>
        </Panel>
      </div>
      {edit && <InterventionDialog initial={i} onClose={() => setEdit(false)} />}
      {fu && <FormDialog open onOpenChange={(o) => !o && setFu(false)} title="Add follow-up" submitting={addFu.isPending} onSubmit={(b) => addFu.mutate(b)}
        fields={[{ name: "date", label: "Date", type: "date", required: true, default: today() }, { name: "status", label: "Update status", type: "select", options: INT_STATUSES },
          { name: "note", label: "Follow-up note", type: "textarea", required: true, minLength: 2 }, { name: "next_follow_up_date", label: "Next follow-up date", type: "date" }]} />}
      {session && <FormDialog open onOpenChange={(o) => !o && setSession(false)} title="Record mentoring session" submitting={addSession.isPending}
        fields={SESSION_FIELDS.filter((f) => !["student_id", "intervention_id"].includes(f.name))} onSubmit={(b) => addSession.mutate({ ...b, student_id: i.student_id, intervention_id: id })} />}
    </div>
  );
}
