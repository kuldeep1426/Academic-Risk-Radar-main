import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, cleanParams, download, errMsg, fmtDateTime } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useListParams } from "@/components/CrudPage";
import { FilterBar } from "@/components/forms";
import { PageHeader, Panel, BlockSkeleton, ErrorState, EmptyState } from "@/components/common";
import { BarsChart, TrendChart } from "@/components/charts";

const CHART = {
  "risk-distribution": ["level", ["students"]], attendance: ["course", ["attendance_pct"]], assessment: ["assessment", ["avg_pct"]],
  assignment: ["assignment", ["completion_pct"]], "department-risk": ["department_name", ["low", "moderate", "high", "critical"]],
  "mentor-interventions": ["group", ["active", "completed", "overdue"]], "intervention-outcomes": ["group", ["total", "completed"]],
};

export default function ReportsPage() {
  const { user } = useAuth();
  const { values, set, reset } = useListParams({ type: "risk-distribution" });
  const { type, page, ...filters } = values;
  const list = useQuery({ queryKey: ["reports-list"], queryFn: async () => (await api.get("/reports")).data });
  const rep = useQuery({ queryKey: ["report", type, filters], queryFn: async () => (await api.get(`/reports/${type}`, { params: cleanParams(filters) })).data });
  const chart = CHART[type];
  return (
    <div data-testid="reports-page">
      <PageHeader title="Reports" description="Generated live from database records. Export to CSV or print." actions={<>
        <Button variant="outline" size="sm" onClick={() => window.print()} data-testid="print-report-btn"><Printer className="h-4 w-4" /> Print</Button>
        <Button size="sm" onClick={() => download(`/reports/${type}`, { ...filters, format: "csv" }, `${type}-report.csv`).catch((e) => toast.error(errMsg(e)))} data-testid="export-report-btn"><Download className="h-4 w-4" /> Export CSV</Button></>} />
      <Tabs value={type} onValueChange={(v) => set("type", v)} className="mb-4 no-print">
        <TabsList className="h-auto flex-wrap justify-start">{list.data?.map((r) => <TabsTrigger key={r.key} value={r.key} data-testid={`report-tab-${r.key}`}>{r.title.replace(" report", "")}</TabsTrigger>)}</TabsList>
      </Tabs>
      <FilterBar search={false} values={values} onChange={set} onReset={reset} filters={[
        { name: "semester_id", label: "Semester", optionsKey: "semesters" }, { name: "department_id", label: "Department", optionsKey: "departments" },
        { name: "course_id", label: "Course", optionsKey: "courses" }, ...(user.role === "admin" ? [{ name: "mentor_id", label: "Mentor", optionsKey: "mentors" }] : []),
        { name: "date_from", label: "From", type: "date" }, { name: "date_to", label: "To", type: "date" }]} />
      {rep.error ? <ErrorState message={errMsg(rep.error)} onRetry={rep.refetch} /> : rep.isLoading ? <BlockSkeleton h="h-96" /> : (
        <div className="space-y-4">
          <Panel title={rep.data.title} description={`Generated ${fmtDateTime(rep.data.generated_at)} · ${rep.data.rows.length} rows`} testid="report-panel">
            {rep.data.rows.length > 0 && (type === "academic-trend"
              ? <TrendChart data={rep.data.rows} lines={[{ key: "attendance", label: "Attendance %" }, { key: "assessment", label: "Assessment %" }, { key: "completion", label: "Completion %" }]} />
              : chart && <BarsChart data={rep.data.rows.slice(0, 20)} xKey={chart[0]} stacked={type === "department-risk"} bars={chart[1].map((k) => ({ key: k, label: rep.data.columns.find((c) => c.key === k)?.label || k }))} />)}
          </Panel>
          {!rep.data.rows.length ? <EmptyState title="No data for these filters" /> : (
            <div className="overflow-x-auto rounded-xl border bg-card" data-testid="report-table">
              <table className="w-full text-sm"><thead className="bg-muted/60 text-left text-xs uppercase text-muted-foreground"><tr>{rep.data.columns.map((c) => <th key={c.key} className="whitespace-nowrap px-4 py-3 font-medium">{c.label}</th>)}</tr></thead>
                <tbody>{rep.data.rows.map((r, i) => <tr key={i} className="border-t">{rep.data.columns.map((c) => <td key={c.key} className="px-4 py-2.5 tabular capitalize-first">{r[c.key] ?? "—"}</td>)}</tr>)}</tbody></table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
