import "@/App.css";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import AppLayout from "@/components/AppLayout";
import { LoginPage, ForgotPasswordPage, ResetPasswordPage } from "@/pages/AuthPages";
import { AdminDashboard, MentorDashboard, AnalyticsPage } from "@/pages/Overview";
import StudentDashboard from "@/pages/StudentDashboard";
import StudentsPage from "@/pages/Students";
import StudentProfile from "@/pages/StudentProfile";
import * as R from "@/pages/Resources";
import { AlertsPage, AlertDetail } from "@/pages/Alerts";
import { InterventionsPage, InterventionDetail } from "@/pages/Interventions";
import ReportsPage from "@/pages/Reports";
import ImportCenter from "@/pages/Imports";
import { SettingsPage, AuditLogsPage } from "@/pages/Admin";
import { NotificationsPage, ProfilePage, UnauthorizedPage, NotFoundPage } from "@/pages/Account";
import { Loader2 } from "lucide-react";

function Protected({ roles, children }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="grid min-h-screen place-items-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/unauthorized" replace />;
  return children;
}

function Dashboard() {
  const { user } = useAuth();
  if (user.role === "admin") return <AdminDashboard />;
  if (user.role === "mentor") return <MentorDashboard />;
  return <StudentDashboard />;
}

const A = ["admin"];
const S = ["admin", "mentor"];
const routes = [
  ["dashboard", <Dashboard />], ["my-profile", <StudentProfile self />, ["student"]],
  ["students", <StudentsPage />, S], ["students/:id", <StudentProfile />, S], ["faculty", <R.FacultyPage />, A],
  ["departments", <R.DepartmentsPage />, A], ["courses", <R.CoursesPage />, A], ["semesters", <R.SemestersPage />, A], ["sections", <R.SectionsPage />, A],
  ["attendance", <R.AttendancePage />, S], ["assessments", <R.AssessmentsPage />, S], ["assessment-results", <R.ResultsPage />, S],
  ["assignments", <R.AssignmentsPage />, S], ["submissions", <R.SubmissionsPage />, S], ["lms-engagement", <R.LmsPage />, S],
  ["mentoring-sessions", <R.SessionsPage />, S], ["alerts", <AlertsPage />, S], ["alerts/:id", <AlertDetail />, S],
  ["interventions", <InterventionsPage />, S], ["interventions/:id", <InterventionDetail />, S], ["analytics", <AnalyticsPage />, S],
  ["reports", <ReportsPage />, S], ["imports", <ImportCenter />, S], ["settings", <SettingsPage />, A], ["audit-logs", <AuditLogsPage />, A],
  ["notifications", <NotificationsPage />], ["profile", <ProfilePage />], ["unauthorized", <UnauthorizedPage />],
];

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route element={<Protected><AppLayout /></Protected>}>
            {routes.map(([path, el, roles]) => <Route key={path} path={path} element={roles ? <Protected roles={roles}>{el}</Protected> : el} />)}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
        <Toaster richColors position="top-right" />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
