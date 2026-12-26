import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, FileUp, CheckCircle2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, download, errMsg, fmtDateTime, labelize } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { PageHeader, Panel, Spinner, StatCard } from "@/components/common";
import { DataTable } from "@/components/DataTable";

const TYPES = [["students", "Students", true], ["faculty", "Faculty", true], ["attendance", "Attendance"], ["assessments", "Assessment results"], ["assignments", "Assignment submissions"], ["lms", "LMS engagement"]];

export default function ImportCenter() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const types = TYPES.filter((t) => !t[2] || user.role === "admin");
  const [type, setType] = useState(types[0][0]);
  const [file, setFile] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [preview, setPreview] = useState(null);
  const [summary, setSummary] = useState(null);
  const history = useQuery({ queryKey: ["imports"], queryFn: async () => (await api.get("/imports")).data });
  const form = (m) => { const f = new FormData(); f.append("type", type); f.append("file", file); if (m) f.append("mapping", JSON.stringify(m)); return f; };
  const prev = useMutation({ mutationFn: (m) => api.post("/imports/preview", form(m)), onSuccess: (r) => { setPreview(r.data); setMapping(r.data.mapping); setSummary(null); }, onError: (e) => toast.error(errMsg(e)) });
  const commit = useMutation({
    mutationFn: () => api.post("/imports/commit", form(mapping)),
    onSuccess: (r) => { setSummary(r.data); setPreview(null); toast.success(`Import complete: ${r.data.inserted} new, ${r.data.updated} updated`); qc.invalidateQueries(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const resetAll = (t) => { setType(t); setFile(null); setPreview(null); setMapping(null); setSummary(null); };
  return (
    <div data-testid="import-center">
      <PageHeader title="CSV import center" description="Upload, validate, map columns, preview and confirm. Duplicates are skipped (people) or updated in place (academic records). Risk is recalculated for affected students." />
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="1. Choose data type" testid="import-step-type">
          <Select value={type} onValueChange={resetAll}><SelectTrigger data-testid="import-type-select"><SelectValue /></SelectTrigger>
            <SelectContent>{types.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select>
          <Button variant="outline" size="sm" className="mt-3 w-full" onClick={() => download(`/imports/templates/${type}`, {}, `${type}-template.csv`)} data-testid="download-template-btn"><Download className="h-4 w-4" /> Download CSV template</Button>
        </Panel>
        <Panel title="2. Upload & validate" className="lg:col-span-2" testid="import-step-upload">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input type="file" accept=".csv,text/csv" onChange={(e) => { setFile(e.target.files?.[0] || null); setPreview(null); setSummary(null); }} data-testid="import-file-input" />
            <Button disabled={!file || prev.isPending} onClick={() => prev.mutate(null)} data-testid="import-preview-btn">{prev.isPending ? <Spinner /> : <FileUp className="h-4 w-4" />} Validate & preview</Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">UTF-8 CSV, max 5 MB / 20,000 rows.</p>
        </Panel>
      </div>
      {preview && (
        <div className="mt-4 space-y-4">
          <Panel title="3. Map columns" description="Match each field to a column in your file. Required fields are marked." testid="import-mapping">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{preview.fields.map((f) => (
              <div key={f}><p className="mb-1 text-xs font-medium">{f}{preview.required.includes(f) && <span className="text-destructive"> *</span>}</p>
                <Select value={mapping[f] || "__none"} onValueChange={(v) => setMapping({ ...mapping, [f]: v === "__none" ? null : v })}><SelectTrigger className="h-8" data-testid={`map-${f}`}><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="__none">— Not mapped —</SelectItem>{preview.headers.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}</SelectContent></Select></div>))}</div>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => prev.mutate(mapping)} data-testid="import-revalidate-btn">Re-validate with mapping</Button>
          </Panel>
          <div className="grid grid-cols-3 gap-3"><StatCard label="Rows" value={preview.total} /><StatCard label="Valid" value={preview.valid} tone="good" testid="import-valid-count" /><StatCard label="With errors" value={preview.invalid} tone={preview.invalid ? "danger" : "muted"} testid="import-invalid-count" /></div>
          {preview.errors.length > 0 && <Panel title="Validation errors" testid="import-errors"><ul className="max-h-60 space-y-1 overflow-y-auto text-sm">{preview.errors.map((e) => <li key={e.row} className="flex gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /><span>Row {e.row}: {e.errors.join("; ")}</span></li>)}</ul></Panel>}
          <Panel title="Preview (first 50 rows)" testid="import-preview-table">
            <div className="overflow-x-auto"><table className="w-full text-xs"><thead className="text-left uppercase text-muted-foreground"><tr><th className="px-2 py-1">Row</th>{preview.fields.map((f) => <th key={f} className="px-2 py-1">{f}</th>)}<th className="px-2 py-1">Result</th></tr></thead>
              <tbody>{preview.preview.map((r) => <tr key={r.row} className={`border-t ${r.errors.length ? "bg-red-50/60" : ""}`}><td className="px-2 py-1">{r.row}</td>{preview.fields.map((f) => <td key={f} className="px-2 py-1">{r.data[f] ?? ""}</td>)}<td className="px-2 py-1">{r.errors.length ? <span className="text-destructive">{r.errors.join("; ")}</span> : <span className="text-[hsl(var(--risk-low))]">OK</span>}</td></tr>)}</tbody></table></div>
          </Panel>
          <div className="flex justify-end"><Button disabled={!preview.valid || commit.isPending} onClick={() => commit.mutate()} data-testid="import-confirm-btn">{commit.isPending && <Spinner />} Confirm import of {preview.valid} valid rows</Button></div>
        </div>
      )}
      {summary && (
        <Panel title="Import summary" className="mt-4" testid="import-summary">
          <div className="flex items-center gap-2 text-sm"><CheckCircle2 className="h-5 w-5 text-[hsl(var(--risk-low))]" /> {summary.inserted} inserted · {summary.updated} updated · {summary.skipped} skipped · risk recalculated for {summary.risk_recalculated} students</div>
          {summary.errors.length > 0 && <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto text-xs text-muted-foreground">{summary.errors.map((e) => <li key={e.row}>Row {e.row}: {e.errors.join("; ")}</li>)}</ul>}
        </Panel>
      )}
      <h3 className="mb-3 mt-8 text-sm font-semibold">Import history</h3>
      <DataTable testid="import-history" rows={history.data?.items} loading={history.isLoading} columns={[
        { key: "created_at", label: "When", render: (r) => fmtDateTime(r.created_at) }, { key: "type", label: "Type", render: (r) => labelize(r.type) }, { key: "filename", label: "File" },
        { key: "by_name", label: "By" }, { key: "inserted", label: "Inserted" }, { key: "updated", label: "Updated" }, { key: "skipped", label: "Skipped" }]} />
    </div>
  );
}
