import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, errMsg, fmtDateTime, labelize } from "@/lib/api";
import { useOptions } from "@/context/AuthContext";
import { useListParams, useList } from "@/components/CrudPage";
import { DataTable } from "@/components/DataTable";
import { FilterBar } from "@/components/forms";
import { PageHeader, Panel, Spinner, BlockSkeleton, StatusBadge } from "@/components/common";

const n = (lo, hi) => z.coerce.number().min(lo, `Min ${lo}`).max(hi, `Max ${hi}`);
const riskSchema = z.object({
  weights: z.object({ attendance: n(0, 100), assessment: n(0, 100), assignment: n(0, 100), lms: n(0, 100) }),
  bands: z.object({ low: n(1, 97), moderate: n(2, 98), high: n(3, 99) }),
  observation_days: n(7, 90), baseline_days: n(14, 365),
  min_samples: z.object({ attendance: n(1, 100), assessment: n(1, 50), assignment: n(1, 50), lms: n(1, 50) }),
  min_signals: n(1, 4), signal_threshold_pct: n(1, 80), max_drop_pct: n(10, 100), multi_signal_boost_pct: n(0, 50),
  alert_min_level: z.enum(["moderate", "high", "critical"]), suppress_duplicates: z.boolean(), cooldown_days: n(0, 180), escalation_delta: n(1, 50),
}).refine((d) => d.weights.attendance + d.weights.assessment + d.weights.assignment + d.weights.lms === 100, { message: "Weights must add up to 100", path: ["weights"] })
  .refine((d) => d.bands.low < d.bands.moderate && d.bands.moderate < d.bands.high, { message: "Bands must be ascending", path: ["bands"] })
  .refine((d) => d.max_drop_pct > d.signal_threshold_pct, { message: "Max drop must exceed detection threshold", path: ["max_drop_pct"] })
  .refine((d) => d.baseline_days >= d.observation_days, { message: "Baseline must be at least as long as observation window", path: ["baseline_days"] });

function NumField({ register, name, label, help }) {
  return <div><Label className="text-xs">{label}</Label><Input type="number" step="any" className="mt-1 h-9" {...register(name)} data-testid={`cfg-${name.replace(".", "-")}`} />{help && <p className="mt-1 text-[11px] text-muted-foreground">{help}</p>}</div>;
}

function RiskConfig() {
  const { data } = useQuery({ queryKey: ["risk-config"], queryFn: async () => (await api.get("/settings/risk")).data });
  if (!data) return <BlockSkeleton />;
  return <RiskConfigForm data={data} />;
}

function RiskConfigForm({ data }) {
  const qc = useQueryClient();
  const { register, control, handleSubmit, watch, formState: { errors } } = useForm({ resolver: zodResolver(riskSchema), defaultValues: data });
  const save = useMutation({ mutationFn: (b) => api.put("/settings/risk", b), onSuccess: () => { toast.success("Risk configuration saved"); qc.invalidateQueries({ queryKey: ["risk-config"] }); }, onError: (e) => toast.error(errMsg(e)) });
  const run = useMutation({ mutationFn: () => api.post("/risk/run"), onSuccess: (r) => { toast.success(`Evaluated ${r.data.evaluated} students · ${r.data.created} new alerts · ${r.data.escalated} escalated`); qc.invalidateQueries(); }, onError: (e) => toast.error(errMsg(e)) });
  const w = watch("weights") || {};
  const total = ["attendance", "assessment", "assignment", "lms"].reduce((s, k) => s + Number(w[k] || 0), 0);
  const collect = (obj, path = "") => Object.entries(obj || {}).flatMap(([k, v]) => (v?.message ? [v.message] : typeof v === "object" && v && !v.ref ? collect(v, `${path}${k}.`) : []));
  const errs = collect(errors);
  return (
    <form onSubmit={handleSubmit((b) => save.mutate(b))} className="space-y-4" data-testid="risk-config-form">
      <Panel title="Signal weights" description={`Total: ${total} / 100`}>
        <div className="grid gap-3 sm:grid-cols-4">{["attendance", "assessment", "assignment", "lms"].map((k) => <NumField key={k} register={register} name={`weights.${k}`} label={`${k === "lms" ? "LMS engagement" : labelize(k)} (%)`} />)}</div>
      </Panel>
      <Panel title="Risk category boundaries" description="Upper bound for each level; scores above “High” are Critical.">
        <div className="grid gap-3 sm:grid-cols-3"><NumField register={register} name="bands.low" label="Low ≤" /><NumField register={register} name="bands.moderate" label="Moderate ≤" /><NumField register={register} name="bands.high" label="High ≤" /></div>
      </Panel>
      <Panel title="Windows & data requirements">
        <div className="grid gap-3 sm:grid-cols-3">
          <NumField register={register} name="observation_days" label="Recent observation window (days)" /><NumField register={register} name="baseline_days" label="Historical baseline window (days)" />
          <NumField register={register} name="min_signals" label="Minimum signals with sufficient data" />
          {["attendance", "assessment", "assignment", "lms"].map((k) => <NumField key={k} register={register} name={`min_samples.${k}`} label={`Min samples per window · ${k === "lms" ? "LMS" : k}`} />)}
        </div>
      </Panel>
      <Panel title="Detection sensitivity & duplicate alerts">
        <div className="grid gap-3 sm:grid-cols-3">
          <NumField register={register} name="signal_threshold_pct" label="Detection threshold (% drop)" help="Lower = more sensitive" />
          <NumField register={register} name="max_drop_pct" label="Drop for maximum signal score (%)" />
          <NumField register={register} name="multi_signal_boost_pct" label="Multi-signal boost (% per extra signal)" />
          <div><Label className="text-xs">Minimum level to raise an alert</Label>
            <Controller control={control} name="alert_min_level" render={({ field }) => <Select value={field.value} onValueChange={field.onChange}><SelectTrigger className="mt-1 h-9" data-testid="cfg-alert-min-level"><SelectValue /></SelectTrigger>
              <SelectContent>{["moderate", "high", "critical"].map((l) => <SelectItem key={l} value={l}>{labelize(l)}</SelectItem>)}</SelectContent></Select>} /></div>
          <NumField register={register} name="cooldown_days" label="Cooldown after closing (days)" help="Same pattern won't re-alert within this window" />
          <NumField register={register} name="escalation_delta" label="Escalation delta (score points)" />
          <div className="flex items-center gap-3 pt-5"><Controller control={control} name="suppress_duplicates" render={({ field }) => <Switch checked={!!field.value} onCheckedChange={field.onChange} data-testid="cfg-suppress-duplicates" />}/><Label className="text-sm">Update the open alert instead of creating duplicates</Label></div>
        </div>
      </Panel>
      {errs.length > 0 && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="cfg-errors">{errs.join(" · ")}</div>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => run.mutate()} disabled={run.isPending} data-testid="run-risk-engine-btn">{run.isPending ? <Spinner /> : <Play className="h-4 w-4" />} Run risk engine now</Button>
        <Button type="submit" disabled={save.isPending} data-testid="save-risk-config-btn">{save.isPending && <Spinner />} Save configuration</Button>
      </div>
    </form>
  );
}

function University() {
  const o = useOptions();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["university"], queryFn: async () => (await api.get("/settings/university")).data });
  const { register, control, handleSubmit, reset, formState: { errors } } = useForm({ resolver: zodResolver(z.object({ name: z.string().min(2), academic_year: z.string().regex(/^\d{4}-\d{2}$/, "Use format 2026-27"), current_semester_id: z.string().nullable().optional(), timezone: z.string() })) });
  useEffect(() => { if (data) reset(data); }, [data, reset]);
  const save = useMutation({ mutationFn: (b) => api.put("/settings/university", b), onSuccess: () => { toast.success("University settings saved"); qc.invalidateQueries(); }, onError: (e) => toast.error(errMsg(e)) });
  if (!data) return <BlockSkeleton />;
  return (
    <Panel title="University configuration">
      <form onSubmit={handleSubmit((b) => save.mutate(b))} className="grid gap-4 sm:grid-cols-2" data-testid="university-form">
        <div><Label className="text-xs">University name</Label><Input className="mt-1" {...register("name")} data-testid="uni-name" />{errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}</div>
        <div><Label className="text-xs">Academic year</Label><Input className="mt-1" {...register("academic_year")} data-testid="uni-year" />{errors.academic_year && <p className="text-xs text-destructive">{errors.academic_year.message}</p>}</div>
        <div><Label className="text-xs">Current academic semester</Label>
          <Controller control={control} name="current_semester_id" render={({ field }) => <Select value={field.value || ""} onValueChange={field.onChange}><SelectTrigger className="mt-1" data-testid="uni-semester"><SelectValue placeholder="Select semester" /></SelectTrigger>
            <SelectContent>{o.semesters.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent></Select>} /></div>
        <div><Label className="text-xs">Timezone</Label><Input className="mt-1" {...register("timezone")} /></div>
        <div className="sm:col-span-2 flex justify-end"><Button type="submit" disabled={save.isPending} data-testid="save-university-btn">Save</Button></div>
      </form>
    </Panel>
  );
}

function Accounts() {
  const qc = useQueryClient();
  const { values, set, reset } = useListParams();
  const { data, isLoading } = useList("/users", values);
  const toggle = useMutation({ mutationFn: ({ id, active }) => api.patch(`/users/${id}/active`, { active }), onSuccess: () => { toast.success("Account updated"); qc.invalidateQueries({ queryKey: ["list"] }); }, onError: (e) => toast.error(errMsg(e)) });
  return <>
    <FilterBar values={values} onChange={set} onReset={reset} searchPlaceholder="Search name or email" filters={[{ name: "role", label: "Role", options: ["admin", "mentor", "student"] }]} />
    <DataTable testid="accounts-table" rows={data?.items} loading={isLoading} pageInfo={data && { page: data.page, pages: data.pages, total: data.total }} onPage={(p) => set("page", p)} columns={[
      { key: "name", label: "Name" }, { key: "email", label: "Email" }, { key: "role", label: "Role", render: (r) => labelize(r.role) },
      { key: "last_login", label: "Last login", render: (r) => fmtDateTime(r.last_login) }, { key: "active", label: "Status", render: (r) => <StatusBadge status={r.active} /> },
      { key: "toggle", label: "Active", render: (r) => <Switch checked={r.active} onCheckedChange={(v) => toggle.mutate({ id: r.id, active: v })} data-testid={`account-toggle-${r.id}`} /> }]} />
  </>;
}

export function SettingsPage() {
  return (
    <div data-testid="settings-page">
      <PageHeader title="Settings" description="Configure the early-warning engine, university details and user accounts. All changes are audit logged." />
      <Tabs defaultValue="risk"><TabsList className="mb-4"><TabsTrigger value="risk" data-testid="settings-tab-risk">Risk engine</TabsTrigger><TabsTrigger value="university" data-testid="settings-tab-university">University</TabsTrigger><TabsTrigger value="accounts" data-testid="settings-tab-accounts">Accounts</TabsTrigger></TabsList>
        <TabsContent value="risk"><RiskConfig /></TabsContent><TabsContent value="university"><University /></TabsContent><TabsContent value="accounts"><Accounts /></TabsContent></Tabs>
    </div>
  );
}

export function AuditLogsPage() {
  const { values, set, reset } = useListParams();
  const { data, isLoading } = useList("/audit-logs", values);
  const [open, setOpen] = useState(null);
  return (
    <div data-testid="audit-logs-page">
      <PageHeader title="Audit logs" description="Sensitive actions across the platform. Passwords and tokens are never logged." />
      <FilterBar values={values} onChange={set} onReset={reset} searchPlaceholder="Search summary or actor" filters={[
        { name: "resource_type", label: "Resource", options: data?.resource_types || [] }, { name: "action", label: "Action", options: data?.actions || [] },
        { name: "date_from", label: "From", type: "date" }, { name: "date_to", label: "To", type: "date" }]} />
      <DataTable testid="audit-table" rows={data?.items} loading={isLoading} pageInfo={data && { page: data.page, pages: data.pages, total: data.total }} onPage={(p) => set("page", p)}
        onRowClick={(r) => setOpen(open === r.id ? null : r.id)} columns={[
          { key: "created_at", label: "Timestamp", render: (r) => fmtDateTime(r.created_at) }, { key: "actor_name", label: "Actor", render: (r) => <>{r.actor_name}<span className="block text-xs text-muted-foreground">{r.actor_role}</span></> },
          { key: "action", label: "Action", render: (r) => <span className="font-mono text-xs">{r.action}</span> }, { key: "resource_type", label: "Resource" },
          { key: "summary", label: "Summary", render: (r) => <div>{r.summary}{open === r.id && Object.keys(r.changes || {}).length > 0 && <pre className="mt-2 max-w-xl overflow-x-auto rounded bg-muted p-2 text-[11px]">{JSON.stringify(r.changes, null, 2)}</pre>}<span className="block font-mono text-[10px] text-muted-foreground">{r.resource_id}</span></div> }]} />
    </div>
  );
}
