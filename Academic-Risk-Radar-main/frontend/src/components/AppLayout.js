import { useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard, Users, GraduationCap, Siren, HeartHandshake, CalendarCheck, ClipboardList, FileCheck2, BookOpen, Activity,
  BarChart3, FileText, Upload, Building2, Library, CalendarRange, Layers, Settings, ScrollText, Bell, Menu, LogOut, UserCircle, Search, Radar, MessagesSquare, ListChecks,
} from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth, useDebounce } from "@/context/AuthContext";
import { api, fmtDateTime, labelize } from "@/lib/api";
import { RiskBadge } from "@/components/common";

const NAV = [
  { group: "Overview", items: [{ to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["admin", "mentor", "student"] },
    { to: "/my-profile", label: "My academic profile", icon: GraduationCap, roles: ["student"] },
    { to: "/analytics", label: "Analytics", icon: BarChart3, roles: ["admin", "mentor"] }, { to: "/reports", label: "Reports", icon: FileText, roles: ["admin", "mentor"] }] },
  { group: "Early warning", items: [{ to: "/alerts", label: "Risk alerts", icon: Siren, roles: ["admin", "mentor"] },
    { to: "/interventions", label: "Interventions", icon: HeartHandshake, roles: ["admin", "mentor"] },
    { to: "/mentoring-sessions", label: "Mentoring sessions", icon: MessagesSquare, roles: ["admin", "mentor"] }] },
  { group: "People", items: [{ to: "/students", label: "Students", icon: Users, roles: ["admin", "mentor"] }, { to: "/faculty", label: "Faculty", icon: GraduationCap, roles: ["admin"] }] },
  { group: "Academic data", items: [{ to: "/attendance", label: "Attendance", icon: CalendarCheck, roles: ["admin", "mentor"] },
    { to: "/assessments", label: "Assessments", icon: ClipboardList, roles: ["admin", "mentor"] }, { to: "/assessment-results", label: "Assessment results", icon: ListChecks, roles: ["admin", "mentor"] },
    { to: "/assignments", label: "Assignments", icon: BookOpen, roles: ["admin", "mentor"] }, { to: "/submissions", label: "Submissions", icon: FileCheck2, roles: ["admin", "mentor"] },
    { to: "/lms-engagement", label: "LMS engagement", icon: Activity, roles: ["admin", "mentor"] }, { to: "/imports", label: "Import center", icon: Upload, roles: ["admin", "mentor"] }] },
  { group: "Administration", items: [{ to: "/departments", label: "Departments", icon: Building2, roles: ["admin"] }, { to: "/courses", label: "Courses", icon: Library, roles: ["admin"] },
    { to: "/semesters", label: "Semesters", icon: CalendarRange, roles: ["admin"] }, { to: "/sections", label: "Classes & sections", icon: Layers, roles: ["admin"] },
    { to: "/settings", label: "Settings", icon: Settings, roles: ["admin"] }, { to: "/audit-logs", label: "Audit logs", icon: ScrollText, roles: ["admin"] }] },
  { group: "Account", items: [{ to: "/notifications", label: "Notifications", icon: Bell, roles: ["admin", "mentor", "student"] }, { to: "/profile", label: "Profile", icon: UserCircle, roles: ["admin", "mentor", "student"] }] },
];
export const LABELS = Object.fromEntries(NAV.flatMap((g) => g.items.map((i) => [i.to.slice(1), i.label])));

function SidebarNav({ role, onNavigate }) {
  return (
    <div className="flex h-full flex-col bg-[hsl(222_47%_12%)] text-slate-300">
      <Link to="/dashboard" className="flex items-center gap-2.5 px-5 py-5" onClick={onNavigate} data-testid="sidebar-logo">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-white"><Radar className="h-4.5 w-4.5" /></span>
        <span className="text-[15px] font-semibold leading-tight text-white">Academic<br /><span className="text-xs font-medium text-slate-400">Risk Radar</span></span>
      </Link>
      <nav className="sidebar-scroll flex-1 space-y-5 overflow-y-auto px-3 pb-6">
        {NAV.map((g) => {
          const items = g.items.filter((i) => i.roles.includes(role));
          if (!items.length) return null;
          return (
            <div key={g.group}>
              <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">{g.group}</p>
              {items.map((i) => (
                <NavLink key={i.to} to={i.to} onClick={onNavigate} data-testid={`nav-${i.to.slice(1)}`}
                  className={({ isActive }) => `flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] transition-colors duration-150 ${isActive ? "bg-white/10 font-medium text-white" : "hover:bg-white/5 hover:text-white"}`}>
                  <i.icon className="h-4 w-4 shrink-0" />{i.label}
                </NavLink>
              ))}
            </div>
          );
        })}
      </nav>
    </div>
  );
}

function GlobalSearch({ role }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const dq = useDebounce(q);
  const nav = useNavigate();
  const { data } = useQuery({ queryKey: ["search", dq], queryFn: async () => (await api.get("/search", { params: { q: dq } })).data, enabled: dq.length >= 2 });
  const go = (to) => { setOpen(false); setQ(""); nav(to); };
  const groups = data ? [
    ["Students", data.students, (s) => `/students/${s.id}`, (s) => <><span>{s.name}</span><span className="font-mono text-xs text-muted-foreground">{s.student_code}</span></>],
    ["Faculty", data.faculty, () => `/faculty?q=${encodeURIComponent(dq)}`, (f) => <><span>{f.name}</span><span className="text-xs text-muted-foreground">{f.designation}</span></>],
    ["Courses", data.courses, () => `/courses?q=${encodeURIComponent(dq)}`, (c) => <><span>{c.name}</span><span className="font-mono text-xs text-muted-foreground">{c.code}</span></>],
    ["Alerts", data.alerts, (a) => `/alerts/${a.id}`, (a) => <><span>{a.student_name}</span><RiskBadge level={a.level} /></>],
    ["Interventions", data.interventions, (i) => `/interventions/${i.id}`, (i) => <><span>{i.student_name}</span><span className="text-xs text-muted-foreground">{labelize(i.type)}</span></>],
  ].filter((g) => g[1]?.length) : [];
  return (
    <Popover open={open && dq.length >= 2} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <div className="relative w-full max-w-md">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} placeholder={role === "student" ? "Search courses…" : "Search students, courses, alerts…"} className="h-9 bg-muted/50 pl-8" data-testid="global-search-input" />
        </div>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(92vw,420px)] p-2" onOpenAutoFocus={(e) => e.preventDefault()} data-testid="global-search-results">
        {!groups.length && <p className="p-3 text-sm text-muted-foreground">No matches for “{dq}”.</p>}
        {groups.map(([label, items, link, render]) => (
          <div key={label} className="mb-1">
            <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
            {items.map((it) => (
              <button key={it.id} onClick={() => go(link(it))} className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent" data-testid={`search-result-${it.id}`}>{render(it)}</button>
            ))}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function NotificationBell() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { data: count } = useQuery({ queryKey: ["notif-count"], queryFn: async () => (await api.get("/notifications/unread-count")).data.count, refetchInterval: 30000 });
  const { data } = useQuery({ queryKey: ["notif-list"], queryFn: async () => (await api.get("/notifications", { params: { page_size: 8 } })).data, refetchInterval: 30000 });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["notif-count"] }); qc.invalidateQueries({ queryKey: ["notif-list"] }); };
  const readAll = useMutation({ mutationFn: () => api.post("/notifications/read-all"), onSuccess: refresh });
  const open = async (n) => { if (!n.read) await api.patch(`/notifications/${n.id}/read`); refresh(); if (n.link) nav(n.link); };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" data-testid="notification-bell">
          <Bell className="h-5 w-5" />
          {count > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white" data-testid="notification-count">{count > 99 ? "99+" : count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,380px)] p-0" data-testid="notification-panel">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="text-sm font-semibold">Notifications</p>
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => readAll.mutate()} data-testid="notifications-mark-all-btn">Mark all read</Button>
        </div>
        <div className="max-h-96 overflow-y-auto">
          {!data?.items?.length && <p className="p-6 text-center text-sm text-muted-foreground">You're all caught up.</p>}
          {data?.items?.map((n) => (
            <button key={n.id} onClick={() => open(n)} className={`block w-full border-b px-4 py-3 text-left transition-colors hover:bg-accent/50 ${n.read ? "" : "bg-accent/30"}`} data-testid={`notification-item-${n.id}`}>
              <div className="flex items-start gap-2">
                {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                <div><p className="text-sm font-medium">{n.title}</p><p className="text-xs text-muted-foreground">{n.message}</p><p className="mt-1 text-[11px] text-muted-foreground">{fmtDateTime(n.created_at)}</p></div>
              </div>
            </button>
          ))}
        </div>
        <Link to="/notifications" className="block px-4 py-2.5 text-center text-xs font-medium text-primary hover:underline" data-testid="notifications-view-all">View all notifications</Link>
      </PopoverContent>
    </Popover>
  );
}

function Breadcrumbs() {
  const { pathname } = useLocation();
  const parts = pathname.split("/").filter(Boolean);
  return (
    <nav className="mb-4 flex items-center gap-1.5 text-xs text-muted-foreground no-print" data-testid="breadcrumbs">
      <Link to="/dashboard" className="hover:text-foreground">Home</Link>
      {parts.map((p, i) => (
        <span key={i} className="flex items-center gap-1.5"><span>/</span>
          {i < parts.length - 1 ? <Link to={`/${parts.slice(0, i + 1).join("/")}`} className="hover:text-foreground">{LABELS[p] || labelize(p)}</Link>
            : <span className="text-foreground">{LABELS[p] || (p.length > 20 ? "Details" : labelize(p))}</span>}
        </span>
      ))}
    </nav>
  );
}

export default function AppLayout() {
  const { user, logout } = useAuth();
  const [mobile, setMobile] = useState(false);
  const nav = useNavigate();
  const initials = user.name.split(" ").map((x) => x[0]).slice(-2).join("");
  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 lg:block no-print"><SidebarNav role={user.role} /></aside>
      <Sheet open={mobile} onOpenChange={setMobile}><SheetContent side="left" className="w-64 border-0 p-0"><SidebarNav role={user.role} onNavigate={() => setMobile(false)} /></SheetContent></Sheet>
      <div className="lg:pl-60 print-full">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b bg-white/85 px-4 backdrop-blur-md sm:px-6 no-print">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobile(true)} data-testid="mobile-menu-btn"><Menu className="h-5 w-5" /></Button>
          <GlobalSearch role={user.role} />
          <div className="ml-auto flex items-center gap-1">
            <NotificationBell />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 hover:bg-muted" data-testid="user-menu-trigger">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-[hsl(var(--navy))] text-xs font-semibold text-white">{initials}</span>
                  <span className="hidden text-left sm:block"><span className="block text-sm font-medium leading-tight">{user.name}</span><span className="block text-[11px] text-muted-foreground">{user.role === "admin" ? "Super Admin" : user.role === "mentor" ? "Faculty Mentor" : "Student"}</span></span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{user.email}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => nav("/profile")} data-testid="user-menu-profile"><UserCircle className="mr-2 h-4 w-4" /> Profile</DropdownMenuItem>
                <DropdownMenuItem onClick={() => nav("/notifications")}><Bell className="mr-2 h-4 w-4" /> Notifications</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={async () => { await logout(); nav("/login"); }} data-testid="logout-btn"><LogOut className="mr-2 h-4 w-4" /> Sign out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8"><Breadcrumbs /><Outlet /></main>
      </div>
    </div>
  );
}
