import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import CrudPage from "@/components/CrudPage";
import { StatusBadge, Spinner } from "@/components/common";
import { api, errMsg, fmtDate, today } from "@/lib/api";
import { useAuth, useOptions } from "@/context/AuthContext";

const opt = (key, extra = {}) => ({ type: "select", optionsKey: key, ...extra });
const courseLabel = (o) => `${o.label} · ${o.name}`;
const studentLabel = (o) => `${o.label} (${o.student_code})`;
const STAFF = ["admin", "mentor"];

export function FacultyPage() {
  const sendLink = async (r) => { try { toast.success((await api.post("/users/send-setup-link", { faculty_id: r.id })).data.message); } catch (e) { toast.error(errMsg(e)); } };
  return <CrudPage testid="faculty-page" title="Faculty" resource="Faculty member" endpoint="/faculty" description="Faculty mentors and their accounts." deleteLabel="Deactivate"
    defaults={{ sort_by: "name", order: "asc" }} searchPlaceholder="Search name, email or ID"
    columns={[{ key: "name", label: "Name", sortable: true, render: (r) => <><span className="font-medium">{r.name}</span><span className="block font-mono text-xs text-muted-foreground">{r.employee_id}</span></> },
      { key: "email", label: "Email" }, { key: "department_name", label: "Department" }, { key: "designation", label: "Designation" }, { key: "active", label: "Status", render: (r) => <StatusBadge status={r.active} /> }]}
    filters={[{ name: "department_id", label: "Department", optionsKey: "departments" }, { name: "active", label: "Status", options: [{ value: "true", label: "Active" }, { value: "false", label: "Inactive" }] }]}
    fields={[{ name: "employee_id", label: "Employee ID", required: true }, { name: "name", label: "Full name", required: true }, { name: "email", label: "Email", type: "email", required: true },
      { name: "department_id", label: "Department", ...opt("departments"), required: true }, { name: "designation", label: "Designation", default: "Assistant Professor" },
      { name: "active", label: "Active", type: "checkbox", default: true }, { name: "password", label: "Initial password (optional)", type: "password", help: "Leave blank and send a setup link instead." }]}
    extraActions={(r) => <Button variant="ghost" size="icon" className="h-8 w-8" title="Send password setup link" onClick={() => sendLink(r)} data-testid={`row-send-link-${r.id}`}><Mail className="h-4 w-4" /></Button>} />;
}

export const DepartmentsPage = () => <CrudPage testid="departments-page" title="Departments" resource="Department" endpoint="/departments" defaults={{ sort_by: "code", order: "asc" }}
  columns={[{ key: "code", label: "Code", sortable: true, render: (r) => <span className="font-mono">{r.code}</span> }, { key: "name", label: "Name", sortable: true }, { key: "description", label: "Description" }]}
  fields={[{ name: "code", label: "Code", required: true }, { name: "name", label: "Name", required: true }, { name: "description", label: "Description", type: "textarea" }]} />;

export const CoursesPage = () => <CrudPage testid="courses-page" title="Courses" resource="Course" endpoint="/courses" defaults={{ sort_by: "code", order: "asc" }}
  columns={[{ key: "code", label: "Code", sortable: true, render: (r) => <span className="font-mono">{r.code}</span> }, { key: "name", label: "Name", sortable: true }, { key: "department_name", label: "Department" }, { key: "credits", label: "Credits" }, { key: "semester_name", label: "Semester" }]}
  filters={[{ name: "department_id", label: "Department", optionsKey: "departments" }, { name: "semester_id", label: "Semester", optionsKey: "semesters" }]}
  fields={[{ name: "code", label: "Code", required: true }, { name: "name", label: "Name", required: true }, { name: "department_id", label: "Department", ...opt("departments"), required: true },
    { name: "credits", label: "Credits", type: "number", min: 1, max: 10, default: 3, required: true }, { name: "semester_id", label: "Semester", ...opt("semesters") }]} />;

export const SemestersPage = () => <CrudPage testid="semesters-page" title="Academic semesters" resource="Semester" endpoint="/semesters"
  columns={[{ key: "name", label: "Name", sortable: true }, { key: "academic_year", label: "Academic year" }, { key: "start_date", label: "Start", render: (r) => fmtDate(r.start_date) }, { key: "end_date", label: "End", render: (r) => fmtDate(r.end_date) },
    { key: "is_current", label: "Current", render: (r) => r.is_current ? <StatusBadge status="active" /> : "—" }]}
  fields={[{ name: "name", label: "Name", required: true }, { name: "academic_year", label: "Academic year", required: true, pattern: /^\d{4}-\d{2}$/, patternMsg: "Use format 2026-27" },
    { name: "start_date", label: "Start date", type: "date", required: true }, { name: "end_date", label: "End date", type: "date", required: true }, { name: "is_current", label: "Current semester", type: "checkbox" }]} />;

export const SectionsPage = () => <CrudPage testid="sections-page" title="Classes & sections" resource="Section" endpoint="/sections" defaults={{ sort_by: "name", order: "asc" }}
  columns={[{ key: "name", label: "Section", sortable: true }, { key: "department_name", label: "Department" }, { key: "year", label: "Year", sortable: true }, { key: "academic_year", label: "Academic year" }]}
  filters={[{ name: "department_id", label: "Department", optionsKey: "departments" }, { name: "year", label: "Year", options: ["1", "2", "3", "4"] }]}
  fields={[{ name: "name", label: "Section name", required: true }, { name: "department_id", label: "Department", ...opt("departments"), required: true },
    { name: "year", label: "Year", type: "number", min: 1, max: 6, required: true }, { name: "academic_year", label: "Academic year", required: true, default: "2026-27", pattern: /^\d{4}-\d{2}$/ }]} />;

const studentCol = { key: "student_name", label: "Student", render: (r) => <><span className="font-medium">{r.student_name}</span><span className="block font-mono text-xs text-muted-foreground">{r.student_code}</span></> };
const courseCol = { key: "course_name", label: "Course", render: (r) => <span className="font-mono text-xs">{r.course_name}</span> };
const dateFilters = [{ name: "date_from", label: "From", type: "date" }, { name: "date_to", label: "To", type: "date" }];
const studentField = { name: "student_id", label: "Student", ...opt("students", { optionLabel: studentLabel }), required: true };
const courseField = { name: "course_id", label: "Course", ...opt("courses", { optionLabel: courseLabel }), required: true };

function BulkAttendance({ onClose }) {
  const o = useOptions();
  const qc = useQueryClient();
  const [course, setCourse] = useState("");
  const [date, setDate] = useState(today());
  const [session, setSession] = useState("1");
  const [marks, setMarks] = useState({});
  const roster = o.students.filter((s) => (s.course_ids || []).includes(course));
  const m = useMutation({
    mutationFn: () => api.post("/attendance-bulk", { course_id: course, date, session: session || "1", records: roster.map((s) => ({ student_id: s.value, status: marks[s.value] || "present" })) }),
    onSuccess: (r) => { toast.success(`Saved: ${r.data.inserted} new, ${r.data.updated} updated`); qc.invalidateQueries({ queryKey: ["list"] }); onClose(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="bulk-attendance-dialog">
        <DialogHeader><DialogTitle>Bulk attendance entry</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><Label className="text-xs">Course</Label><Select value={course} onValueChange={setCourse}><SelectTrigger data-testid="bulk-course-select"><SelectValue placeholder="Select course" /></SelectTrigger>
            <SelectContent>{o.courses.map((c) => <SelectItem key={c.value} value={c.value}>{courseLabel(c)}</SelectItem>)}</SelectContent></Select></div>
          <div><Label className="text-xs">Date</Label><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} data-testid="bulk-date-input" /></div>
          <div><Label className="text-xs">Session ID</Label><Input value={session} onChange={(e) => setSession(e.target.value)} data-testid="bulk-session-input" /></div>
        </div>
        {course && <div className="mt-2 divide-y rounded-lg border" data-testid="bulk-roster">
          {!roster.length && <p className="p-4 text-sm text-muted-foreground">No authorised students are enrolled in this course.</p>}
          {roster.map((s) => (
            <div key={s.value} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="text-sm">{s.label} <span className="font-mono text-xs text-muted-foreground">{s.student_code}</span></span>
              <div className="flex gap-1">{["present", "late", "absent", "excused"].map((st) => (
                <button key={st} type="button" onClick={() => setMarks({ ...marks, [s.value]: st })} data-testid={`bulk-${s.value}-${st}`}
                  className={`rounded-md border px-2 py-1 text-xs capitalize transition-colors ${(marks[s.value] || "present") === st ? "border-primary bg-primary text-white" : "hover:bg-muted"}`}>{st}</button>))}</div>
            </div>
          ))}
        </div>}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!course || !roster.length || m.isPending} onClick={() => m.mutate()} data-testid="bulk-save-btn">{m.isPending && <Spinner />}Save attendance</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function AttendancePage() {
  const [bulk, setBulk] = useState(false);
  return <>
    <CrudPage testid="attendance-page" title="Attendance" resource="Attendance record" endpoint="/attendance" writeRoles={STAFF} defaults={{ sort_by: "date", order: "desc" }}
      description="Record and correct attendance. Every edit is written to the audit log; duplicates for the same student, course, date and session are blocked."
      searchPlaceholder="Search student" headerActions={<Button variant="outline" size="sm" onClick={() => setBulk(true)} data-testid="bulk-attendance-btn">Bulk entry</Button>}
      columns={[studentCol, courseCol, { key: "date", label: "Date", sortable: true, render: (r) => fmtDate(r.date) }, { key: "session", label: "Session" }, { key: "status", label: "Status", render: (r) => <StatusBadge status={r.status} /> }]}
      filters={[{ name: "course_id", label: "Course", optionsKey: "courses" }, { name: "status", label: "Status", options: ["present", "absent", "late", "excused"] }, ...dateFilters]}
      fields={[studentField, courseField, { name: "date", label: "Date", type: "date", required: true, default: today() },
        { name: "status", label: "Status", type: "select", options: ["present", "absent", "late", "excused"], required: true, default: "present" }, { name: "session", label: "Session ID", default: "1", help: "Use a different session ID for multiple classes on the same day." }]} />
    {bulk && <BulkAttendance onClose={() => setBulk(false)} />}
  </>;
}

export const AssessmentsPage = () => <CrudPage testid="assessments-page" title="Assessments" resource="Assessment" endpoint="/assessments" writeRoles={STAFF} defaults={{ sort_by: "date", order: "desc" }}
  columns={[{ key: "title", label: "Title", sortable: true }, courseCol, { key: "type", label: "Type", render: (r) => <span className="capitalize">{r.type}</span> }, { key: "max_marks", label: "Max marks" }, { key: "date", label: "Date", sortable: true, render: (r) => fmtDate(r.date) }]}
  filters={[{ name: "course_id", label: "Course", optionsKey: "courses" }, { name: "type", label: "Type", options: ["quiz", "test", "midterm", "final", "lab", "project", "other"] }, ...dateFilters]}
  fields={[{ name: "title", label: "Title", required: true }, courseField, { name: "type", label: "Type", type: "select", options: ["quiz", "test", "midterm", "final", "lab", "project", "other"], required: true, default: "quiz" },
    { name: "max_marks", label: "Maximum marks", type: "number", min: 1, max: 1000, required: true }, { name: "date", label: "Date", type: "date", required: true }, { name: "semester_id", label: "Semester", ...opt("semesters") }]} />;

export const ResultsPage = () => <CrudPage testid="results-page" title="Assessment results" resource="Result" endpoint="/assessment-results" writeRoles={STAFF} defaults={{ sort_by: "date", order: "desc" }}
  description="Scores are validated against the assessment's maximum marks." searchPlaceholder="Search student"
  columns={[studentCol, { key: "assessment_name", label: "Assessment" }, courseCol, { key: "date", label: "Date", sortable: true, render: (r) => fmtDate(r.date) },
    { key: "score", label: "Score", render: (r) => <span className="tabular">{r.score} / {r.max_marks}</span> }, { key: "pct", label: "%", sortable: true, render: (r) => <span className="tabular">{r.pct}%</span> }]}
  filters={[{ name: "course_id", label: "Course", optionsKey: "courses" }, { name: "assessment_id", label: "Assessment", optionsKey: "assessments" }, ...dateFilters]}
  fields={[{ name: "assessment_id", label: "Assessment", ...opt("assessments", { optionLabel: (o) => `${o.label} (max ${o.max_marks})` }), required: true },
    studentField, { name: "score", label: "Score", type: "number", min: 0, required: true }]} />;

export const AssignmentsPage = () => <CrudPage testid="assignments-page" title="Assignments" resource="Assignment" endpoint="/assignments" writeRoles={STAFF} defaults={{ sort_by: "due_date", order: "desc" }}
  columns={[{ key: "title", label: "Title", sortable: true }, courseCol, { key: "due_date", label: "Due", sortable: true, render: (r) => fmtDate(r.due_date) }, { key: "max_marks", label: "Max marks" }]}
  filters={[{ name: "course_id", label: "Course", optionsKey: "courses" }, ...dateFilters]}
  fields={[{ name: "title", label: "Title", required: true }, courseField, { name: "due_date", label: "Due date", type: "date", required: true },
    { name: "max_marks", label: "Maximum marks", type: "number", min: 1, max: 1000, default: 10, required: true }, { name: "description", label: "Description", type: "textarea" }]} />;

export const SubmissionsPage = () => <CrudPage testid="submissions-page" title="Assignment submissions" resource="Submission" endpoint="/submissions" writeRoles={STAFF} defaults={{ sort_by: "due_date", order: "desc" }}
  searchPlaceholder="Search student"
  columns={[studentCol, { key: "assignment_name", label: "Assignment" }, courseCol, { key: "due_date", label: "Due", sortable: true, render: (r) => fmtDate(r.due_date) },
    { key: "status", label: "Status", render: (r) => <StatusBadge status={r.status} /> }, { key: "submitted_at", label: "Submitted", render: (r) => fmtDate(r.submitted_at) }, { key: "score", label: "Score" }]}
  filters={[{ name: "course_id", label: "Course", optionsKey: "courses" }, { name: "assignment_id", label: "Assignment", optionsKey: "assignments" }, { name: "status", label: "Status", options: ["submitted", "late", "missing", "pending"] }, ...dateFilters]}
  fields={[{ name: "assignment_id", label: "Assignment", ...opt("assignments"), required: true }, studentField,
    { name: "status", label: "Status", type: "select", options: ["submitted", "late", "missing", "pending"], required: true, default: "submitted" },
    { name: "submitted_at", label: "Submission date", type: "date" }, { name: "score", label: "Score", type: "number", min: 0 }]} />;

export const LmsPage = () => <CrudPage testid="lms-page" title="LMS engagement" resource="Engagement record" endpoint="/lms-engagement" writeRoles={STAFF} defaults={{ sort_by: "date", order: "desc" }}
  description="Weekly engagement records entered manually or imported from CSV. No live LMS connection is configured; CSV import is the integration method." searchPlaceholder="Search student"
  columns={[studentCol, courseCol, { key: "date", label: "Week ending", sortable: true, render: (r) => fmtDate(r.date) }, { key: "logins", label: "Logins", sortable: true }, { key: "resource_views", label: "Resource views" },
    { key: "quiz_attempts", label: "Quizzes" }, { key: "discussion_posts", label: "Discussions" }, { key: "activity_minutes", label: "Minutes" }, { key: "source", label: "Source", render: (r) => <span className="text-xs uppercase text-muted-foreground">{r.source}</span> }]}
  filters={[{ name: "course_id", label: "Course", optionsKey: "courses" }, { name: "source", label: "Source", options: ["manual", "csv"] }, ...dateFilters]}
  fields={[studentField, courseField, { name: "date", label: "Week ending", type: "date", required: true, default: today() },
    ...["logins", "resource_views", "quiz_attempts", "discussion_posts", "activity_minutes"].map((k) => ({ name: k, label: k.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), type: "number", min: 0, default: 0, required: true }))]} />;

export const SESSION_FIELDS = [studentField, { name: "intervention_id", label: "Linked intervention ID (optional)" }, { name: "date", label: "Session date", type: "date", required: true, default: today() },
  { name: "mode", label: "Mode", type: "select", options: ["in_person", "online", "phone"], required: true, default: "in_person" }, { name: "summary", label: "Session summary", type: "textarea", required: true, minLength: 2 },
  { name: "private_notes", label: "Private mentor notes", type: "textarea", help: "Visible only to you and administrators — never shown to the student." },
  { name: "shared_notes", label: "Notes shared with student", type: "textarea" }, { name: "next_steps", label: "Next steps", type: "textarea" },
  { name: "shared_with_student", label: "Share this session with the student", type: "checkbox" }];

export function SessionsPage() {
  const { user } = useAuth();
  return <CrudPage testid="sessions-page" title="Mentoring sessions" resource="Session" endpoint="/mentoring-sessions" writeRoles={STAFF} defaults={{ sort_by: "date", order: "desc" }}
    searchPlaceholder="Search student or summary"
    columns={[studentCol, { key: "date", label: "Date", sortable: true, render: (r) => fmtDate(r.date) }, { key: "mode", label: "Mode", render: (r) => <span className="capitalize">{r.mode.replace("_", " ")}</span> },
      { key: "mentor_name", label: "Mentor" }, { key: "summary", label: "Summary", render: (r) => <span className="line-clamp-2 max-w-sm">{r.summary}</span> },
      { key: "shared_with_student", label: "Shared", render: (r) => (r.shared_with_student ? "Yes" : "No") }]}
    filters={[...(user.role === "admin" ? [{ name: "mentor_id", label: "Mentor", optionsKey: "mentors" }] : []), { name: "mode", label: "Mode", options: ["in_person", "online", "phone"] }, ...dateFilters]}
    fields={SESSION_FIELDS} />;
}
