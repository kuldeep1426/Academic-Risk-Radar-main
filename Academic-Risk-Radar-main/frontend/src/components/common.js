import { Link } from "react-router-dom";
import { AlertTriangle, Inbox, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { labelize } from "@/lib/api";

export function PageHeader({ title, description, actions }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between fade-up">
      <div>
        <h1 className="text-2xl font-semibold text-[hsl(var(--navy))]" data-testid="page-title">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 no-print">{actions}</div>}
    </div>
  );
}

const TONES = {
  default: "text-primary bg-accent",
  danger: "text-[hsl(var(--risk-critical))] bg-[hsl(355_80%_95%)]",
  warn: "text-[hsl(var(--risk-moderate))] bg-[hsl(42_90%_94%)]",
  good: "text-[hsl(var(--risk-low))] bg-[hsl(145_55%_95%)]",
  muted: "text-muted-foreground bg-muted",
};

export function StatCard({ label, value, icon: Icon, tone = "default", hint, testid, to }) {
  const body = (
    <div className="group h-full rounded-xl border bg-card p-4 transition-[border-color,box-shadow] duration-200 hover:border-primary/40 hover:shadow-sm" data-testid={testid}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        {Icon && <span className={`rounded-lg p-1.5 ${TONES[tone]}`}><Icon className="h-4 w-4" /></span>}
      </div>
      <p className="mt-2 text-2xl font-semibold tabular text-[hsl(var(--navy))]" data-testid={testid ? `${testid}-value` : undefined}>{value ?? "—"}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
  return to ? <Link to={to} className="block h-full">{body}</Link> : body;
}

export function RiskBadge({ level, score }) {
  const lv = level || "insufficient";
  return (
    <span className={`risk-${lv} inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium`} data-testid="risk-badge">
      {lv === "insufficient" ? "Insufficient data" : labelize(lv)}
      {score !== undefined && score !== null && <span className="tabular opacity-80">· {score}</span>}
    </span>
  );
}

const STATUS_STYLE = {
  new: "bg-blue-50 text-blue-700 border-blue-200", acknowledged: "bg-indigo-50 text-indigo-700 border-indigo-200",
  intervention_planned: "bg-violet-50 text-violet-700 border-violet-200", monitoring: "bg-amber-50 text-amber-800 border-amber-200",
  resolved: "bg-emerald-50 text-emerald-700 border-emerald-200", dismissed: "bg-slate-100 text-slate-600 border-slate-200",
  planned: "bg-blue-50 text-blue-700 border-blue-200", in_progress: "bg-indigo-50 text-indigo-700 border-indigo-200",
  follow_up_required: "bg-amber-50 text-amber-800 border-amber-200", completed: "bg-emerald-50 text-emerald-700 border-emerald-200",
  cancelled: "bg-slate-100 text-slate-600 border-slate-200", present: "bg-emerald-50 text-emerald-700 border-emerald-200",
  absent: "bg-red-50 text-red-700 border-red-200", late: "bg-amber-50 text-amber-800 border-amber-200", excused: "bg-slate-100 text-slate-600 border-slate-200",
  submitted: "bg-emerald-50 text-emerald-700 border-emerald-200", missing: "bg-red-50 text-red-700 border-red-200", pending: "bg-slate-100 text-slate-600 border-slate-200",
  active: "bg-emerald-50 text-emerald-700 border-emerald-200", inactive: "bg-slate-100 text-slate-600 border-slate-200",
};

export function StatusBadge({ status }) {
  const s = status === true ? "active" : status === false ? "inactive" : status;
  return <Badge variant="outline" className={`whitespace-nowrap font-medium ${STATUS_STYLE[s] || ""}`} data-testid="status-badge">{labelize(s)}</Badge>;
}

export function EmptyState({ title = "Nothing here yet", description, action }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-card/50 px-6 py-12 text-center" data-testid="empty-state">
      <Inbox className="h-8 w-8 text-muted-foreground/60" />
      <p className="mt-3 font-medium">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-red-200 bg-red-50/60 px-6 py-10 text-center" data-testid="error-state">
      <AlertTriangle className="h-7 w-7 text-red-600" />
      <p className="mt-2 font-medium text-red-800">Could not load data</p>
      <p className="mt-1 text-sm text-red-700/80">{message}</p>
      {onRetry && <Button variant="outline" size="sm" className="mt-4" onClick={onRetry} data-testid="error-retry-btn">Try again</Button>}
    </div>
  );
}

export function CardsSkeleton({ n = 4 }) {
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {Array.from({ length: n }).map((_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}
    </div>
  );
}

export function BlockSkeleton({ h = "h-64" }) {
  return <Skeleton className={`${h} w-full rounded-xl`} />;
}

export function Spinner() {
  return <Loader2 className="h-4 w-4 animate-spin" />;
}

export function Panel({ title, description, actions, children, className = "", testid }) {
  return (
    <section className={`rounded-xl border bg-card p-5 fade-up ${className}`} data-testid={testid}>
      {(title || actions) && (
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            {title && <h3 className="text-sm font-semibold text-[hsl(var(--navy))]">{title}</h3>}
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = "Confirm", onConfirm, destructive }) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent data-testid="confirm-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="confirm-cancel-btn">Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className={destructive ? "bg-destructive hover:bg-destructive/90" : ""} data-testid="confirm-ok-btn">{confirmLabel}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function KV({ label, children }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-medium">{children ?? "—"}</p>
    </div>
  );
}
