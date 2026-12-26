import { useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Pencil, Plus, Trash2, Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, cleanParams, download, errMsg } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { DataTable } from "@/components/DataTable";
import { FilterBar, FormDialog } from "@/components/forms";
import { PageHeader, ConfirmDialog } from "@/components/common";

export function useListParams(defaults = {}) {
  const [sp, setSp] = useSearchParams();
  const values = { page: 1, ...defaults, ...Object.fromEntries(sp.entries()) };
  const set = (k, v) => {
    const next = { ...values, [k]: v };
    if (k !== "page") next.page = 1;
    setSp(cleanParams(next), { replace: true });
  };
  const reset = () => setSp({}, { replace: true });
  const onSort = (key) => {
    const order = values.sort_by === key && values.order === "asc" ? "desc" : "asc";
    setSp(cleanParams({ ...values, sort_by: key, order, page: 1 }), { replace: true });
  };
  return { values, set, reset, onSort };
}

export function useList(endpoint, values) {
  return useQuery({ queryKey: ["list", endpoint, values], queryFn: async () => (await api.get(endpoint, { params: cleanParams(values) })).data, placeholderData: keepPreviousData });
}

export default function CrudPage({ title, description, endpoint, resource, columns, filters = [], fields = [], writeRoles = ["admin"], deleteLabel = "Delete",
  exportable = true, rowLink, extraActions, headerActions, defaults = {}, searchPlaceholder, editInitial, testid }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { values, set, reset, onSort } = useListParams(defaults);
  const { data, isLoading, error, refetch } = useList(endpoint, values);
  const [form, setForm] = useState(null);
  const [del, setDel] = useState(null);
  const canWrite = writeRoles.includes(user.role);
  const done = (msg) => { toast.success(msg); qc.invalidateQueries({ queryKey: ["list"] }); qc.invalidateQueries({ queryKey: ["options"] }); };
  const save = useMutation({
    mutationFn: (body) => (form?.id ? api.put(`${endpoint}/${form.id}`, body) : api.post(endpoint, body)),
    onSuccess: () => { done(form?.id ? `${resource} updated` : `${resource} created`); setForm(null); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const remove = useMutation({
    mutationFn: (id) => api.delete(`${endpoint}/${id}`),
    onSuccess: () => { done(`${resource} ${deleteLabel === "Deactivate" ? "deactivated" : "deleted"}`); setDel(null); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const actions = {
    key: "_actions", label: "", className: "text-right w-[1%]",
    render: (r) => (
      <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        {extraActions?.(r)}
        {rowLink && <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => nav(rowLink(r))} data-testid={`row-view-${r.id}`} title="View"><Eye className="h-4 w-4" /></Button>}
        {canWrite && fields.length > 0 && <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setForm(editInitial ? editInitial(r) : r)} data-testid={`row-edit-${r.id}`} title="Edit"><Pencil className="h-4 w-4" /></Button>}
        {canWrite && deleteLabel && <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => setDel(r)} data-testid={`row-delete-${r.id}`} title={deleteLabel}><Trash2 className="h-4 w-4" /></Button>}
      </div>
    ),
  };
  return (
    <div data-testid={testid}>
      <PageHeader title={title} description={description} actions={<>
        {headerActions}
        {exportable && user.role !== "student" && <Button variant="outline" size="sm" onClick={() => download(`${endpoint}/export`, values, `${endpoint.slice(1)}.csv`).catch((e) => toast.error(errMsg(e)))} data-testid="export-csv-btn"><Download className="h-4 w-4" /> Export CSV</Button>}
        {canWrite && fields.length > 0 && <Button size="sm" onClick={() => setForm({})} data-testid="create-btn"><Plus className="h-4 w-4" /> New {resource.toLowerCase()}</Button>}
      </>} />
      <FilterBar filters={filters} values={values} onChange={set} onReset={reset} searchPlaceholder={searchPlaceholder} />
      <DataTable columns={[...columns, actions]} rows={data?.items} loading={isLoading} error={error && errMsg(error)} onRetry={refetch}
        sort={{ by: values.sort_by, order: values.order }} onSort={onSort} pageInfo={data && { page: data.page, pages: data.pages, total: data.total }}
        onPage={(p) => set("page", p)} onRowClick={rowLink ? (r) => nav(rowLink(r)) : undefined} />
      {form && <FormDialog open onOpenChange={(o) => !o && setForm(null)} title={form.id ? `Edit ${resource.toLowerCase()}` : `New ${resource.toLowerCase()}`}
        fields={fields} initial={form} submitting={save.isPending} onSubmit={(b) => save.mutate(b)} />}
      <ConfirmDialog open={!!del} onOpenChange={(o) => !o && setDel(null)} destructive title={`${deleteLabel} this ${resource.toLowerCase()}?`}
        description={deleteLabel === "Deactivate" ? "The account will be deactivated and the user will no longer be able to sign in. Records are kept." : "This action cannot be undone."}
        confirmLabel={deleteLabel} onConfirm={() => remove.mutate(del.id)} />
    </div>
  );
}
