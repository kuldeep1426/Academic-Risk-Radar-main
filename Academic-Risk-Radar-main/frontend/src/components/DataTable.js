import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/common";

function SortIcon({ active, order }) {
  if (!active) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
  return order === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />;
}

export function Pagination({ page, pages, total, onPage }) {
  if (!total) return null;
  return (
    <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-sm text-muted-foreground no-print" data-testid="pagination">
      <span className="tabular" data-testid="pagination-info">Page {page} of {pages} · {total} records</span>
      <div className="flex gap-1">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)} data-testid="pagination-prev"><ChevronLeft className="h-4 w-4" /></Button>
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)} data-testid="pagination-next"><ChevronRight className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

export function DataTable({ columns, rows, loading, error, onRetry, sort, onSort, pageInfo, onPage, onRowClick, empty, testid = "data-table" }) {
  if (error) return <ErrorState message={error} onRetry={onRetry} />;
  return (
    <div className="overflow-hidden rounded-xl border bg-card" data-testid={testid}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              {columns.map((c) => (
                <th key={c.key} className={`whitespace-nowrap px-4 py-3 font-medium ${c.className || ""}`}>
                  {c.sortable && onSort ? (
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => onSort(c.sortKey || c.key)} data-testid={`sort-${c.key}`}>
                      {c.label}<SortIcon active={sort?.by === (c.sortKey || c.key)} order={sort?.order} />
                    </button>
                  ) : c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && Array.from({ length: 6 }).map((_, i) => (
              <tr key={i} className="border-t">{columns.map((c) => <td key={c.key} className="px-4 py-3"><Skeleton className="h-4 w-full max-w-[140px]" /></td>)}</tr>
            ))}
            {!loading && rows?.map((r, i) => (
              <tr key={r.id || i} className={`border-t transition-colors hover:bg-accent/40 ${onRowClick ? "cursor-pointer" : ""}`} onClick={onRowClick ? () => onRowClick(r) : undefined} data-testid={`${testid}-row-${i}`}>
                {columns.map((c) => <td key={c.key} className={`px-4 py-3 align-middle ${c.className || ""}`}>{c.render ? c.render(r) : r[c.key] ?? "—"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!loading && !rows?.length && <div className="p-4"><EmptyState title={empty?.title || "No records found"} description={empty?.description || "Try adjusting your filters or search."} /></div>}
      {pageInfo && <Pagination {...pageInfo} onPage={onPage} />}
    </div>
  );
}
