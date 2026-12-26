import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { UserPlus, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import CrudPage from "@/components/CrudPage";
import { FormDialog } from "@/components/forms";
import { RiskBadge, StatusBadge } from "@/components/common";
import { api, errMsg, pct, num } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

export const STUDENT_FIELDS = [
  { name: "student_code", label: "Student ID", required: true }, { name: "name", label: "Full name", required: true, minLength: 2 },
  { name: "email", label: "Email", type: "email", required: true }, { name: "department_id", label: "Department", type: "select", optionsKey: "departments", required: true },
  { name: "program", label: "Program", required: true }, { name: "year", label: "Year", type: "number", min: 1, max: 6, required: true },
  { name: "semester_id", label: "Semester", type: "select", optionsKey: "semesters" }, { name: "section", label: "Section", required: true },
  { name: "mentor_id", label: "Assigned mentor", type: "select", optionsKey: "mentors" },
  { name: "status", label: "Enrollment status", type: "select", options: ["active", "on_leave", "graduated", "inactive"], required: true, default: "active" },
  { name: "academic_year", label: "Academic year", required: true, pattern: /^\d{4}-\d{2}$/, patternMsg: "Use format 2026-27", default: "2026-27" },
  { name: "enrollment_date", label: "Enrollment date", type: "date", required: true },
  { name: "course_ids", label: "Enrolled courses", type: "multiselect", optionsKey: "courses", optionLabel: (o) => `${o.label} · ${o.name}` },
  { name: "password", label: "Initial password (optional)", type: "password", full: true, help: "Leave blank and use “Send setup link” to let the student choose their own password." },
];

function engagement(m) {
  if (!m?.lms_available) return <span className="text-xs text-muted-foreground">No data</span>;
  const c = m.engagement_change;
  const label = c === null || c === undefined ? "—" : c >= 10 ? "Rising" : c <= -10 ? "Declining" : "Steady";
  const color = label === "Declining" ? "text-[hsl(var(--risk-high))]" : label === "Rising" ? "text-[hsl(var(--risk-low))]" : "text-foreground";
  return <span className={`text-xs font-medium ${color}`}>{label} <span className="tabular text-muted-foreground">({num(m.engagement)})</span></span>;
}

function AssignMentor({ student, onClose }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (b) => api.post("/students-assign-mentor", { student_ids: [student.id], mentor_id: b.mentor_id }),
    onSuccess: () => { toast.success("Mentor assigned"); qc.invalidateQueries({ queryKey: ["list"] }); onClose(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  return <FormDialog open onOpenChange={(o) => !o && onClose()} title={`Assign mentor — ${student.name}`} description="Open alerts will be routed to the new mentor."
    fields={[{ name: "mentor_id", label: "Mentor", type: "select", optionsKey: "mentors", required: true }]} initial={{ mentor_id: student.mentor_id }} submitting={m.isPending} onSubmit={(b) => m.mutate(b)} submitLabel="Assign" />;
}

export default function StudentsPage() {
  const { user } = useAuth();
  const [assign, setAssign] = useState(null);
  const sendLink = async (s) => {
    try { const r = await api.post("/users/send-setup-link", { student_id: s.id }); toast.success(r.data.message); } catch (e) { toast.error(errMsg(e)); }
  };
  const columns = [
    { key: "name", label: "Student", sortable: true, render: (r) => <Link to={`/students/${r.id}`} className="block" onClick={(e) => e.stopPropagation()}><span className="font-medium hover:text-primary">{r.name}</span><span className="block font-mono text-xs text-muted-foreground">{r.student_code}</span></Link> },
    { key: "department_name", label: "Department", sortable: true, sortKey: "department_id" },
    { key: "attendance", label: "Attendance", sortable: true, sortKey: "metrics.attendance_pct", render: (r) => <span className="tabular">{pct(r.metrics?.attendance_pct)}</span> },
    { key: "assessment", label: "Assessment avg", sortable: true, sortKey: "metrics.assessment_avg", render: (r) => <span className="tabular">{pct(r.metrics?.assessment_avg)}</span> },
    { key: "completion", label: "Assignments", sortable: true, sortKey: "metrics.assignment_completion", render: (r) => <span className="tabular">{pct(r.metrics?.assignment_completion)}</span> },
    { key: "engagement", label: "Engagement", render: (r) => engagement(r.metrics) },
    { key: "risk", label: "Risk", sortable: true, sortKey: "risk.score", render: (r) => <RiskBadge level={r.risk?.level} score={r.risk?.score} /> },
    { key: "mentor_name", label: "Mentor", render: (r) => r.mentor_name || <span className="text-xs text-muted-foreground">Unassigned</span> },
    { key: "status", label: "Status", render: (r) => <StatusBadge status={r.status} /> },
  ];
  return (
    <>
      <CrudPage testid="students-page" title={user.role === "mentor" ? "My students" : "Students"} resource="Student" endpoint="/students"
        description={user.role === "mentor" ? "Only students assigned to you are shown." : "Manage enrolment, mentor assignment and accounts."}
        columns={columns} fields={STUDENT_FIELDS} deleteLabel="Deactivate" rowLink={(r) => `/students/${r.id}`} searchPlaceholder="Search name, ID or email"
        defaults={{ sort_by: "name", order: "asc" }}
        filters={[{ name: "department_id", label: "Department", optionsKey: "departments" }, { name: "course_id", label: "Course", optionsKey: "courses" },
          { name: "section", label: "Section", optionsKey: "sections" }, { name: "year", label: "Year", options: ["1", "2", "3", "4"] },
          ...(user.role === "admin" ? [{ name: "mentor_id", label: "Mentor", optionsKey: "mentors" }] : []),
          { name: "risk_level", label: "Risk level", options: ["low", "moderate", "high", "critical", "insufficient"] },
          { name: "status", label: "Status", options: ["active", "on_leave", "graduated", "inactive"] }]}
        extraActions={user.role === "admin" ? (r) => <>
          <Button variant="ghost" size="icon" className="h-8 w-8" title="Assign mentor" onClick={() => setAssign(r)} data-testid={`row-assign-mentor-${r.id}`}><UserPlus className="h-4 w-4" /></Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" title="Send password setup link" onClick={() => sendLink(r)} data-testid={`row-send-link-${r.id}`}><Mail className="h-4 w-4" /></Button>
        </> : undefined} />
      {assign && <AssignMentor student={assign} onClose={() => setAssign(null)} />}
    </>
  );
}
