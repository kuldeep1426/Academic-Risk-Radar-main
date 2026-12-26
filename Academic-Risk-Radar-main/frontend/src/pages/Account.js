import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { ShieldAlert, Compass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, errMsg, fmtDateTime, labelize } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { useListParams, useList } from "@/components/CrudPage";
import { DataTable } from "@/components/DataTable";
import { PageHeader, Panel, KV, Spinner } from "@/components/common";

export function NotificationsPage() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const { values, set } = useListParams();
  const { data, isLoading } = useList("/notifications", values);
  const refresh = () => qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("notif") || q.queryKey[1] === "/notifications" });
  const all = useMutation({ mutationFn: () => api.post("/notifications/read-all"), onSuccess: () => { toast.success("All marked as read"); refresh(); } });
  const read = async (n, go) => { if (!n.read) await api.patch(`/notifications/${n.id}/read`); refresh(); if (go && n.link) nav(n.link); };
  return (
    <div data-testid="notifications-page">
      <PageHeader title="Notifications" actions={<>
        <Button variant={values.unread ? "default" : "outline"} size="sm" onClick={() => set("unread", values.unread ? "" : "true")} data-testid="filter-unread-btn">Unread only</Button>
        <Button variant="outline" size="sm" onClick={() => all.mutate()} data-testid="mark-all-read-btn">Mark all as read</Button></>} />
      <DataTable testid="notifications-table" rows={data?.items} loading={isLoading} pageInfo={data && { page: data.page, pages: data.pages, total: data.total }} onPage={(p) => set("page", p)}
        onRowClick={(n) => read(n, true)} empty={{ title: "No notifications" }} columns={[
          { key: "title", label: "Notification", render: (n) => <div className="flex gap-2">{!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" />}<div><p className={n.read ? "" : "font-semibold"}>{n.title}</p><p className="text-xs text-muted-foreground">{n.message}</p></div></div> },
          { key: "type", label: "Type", render: (n) => labelize(n.type) }, { key: "created_at", label: "Received", render: (n) => fmtDateTime(n.created_at) },
          { key: "act", label: "", render: (n) => !n.read && <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); read(n); }} data-testid={`mark-read-${n.id}`}>Mark read</Button> }]} />
    </div>
  );
}

const pwSchema = z.object({ current_password: z.string().min(1, "Required"), new_password: z.string().min(8, "At least 8 characters").regex(/[A-Za-z]/, "Include a letter").regex(/\d/, "Include a number"), confirm: z.string() })
  .refine((d) => d.new_password === d.confirm, { message: "Passwords do not match", path: ["confirm"] });

export function ProfilePage() {
  const { user, setUser } = useAuth();
  const name = useForm({ resolver: zodResolver(z.object({ name: z.string().min(2, "At least 2 characters") })), defaultValues: { name: user.name } });
  const pw = useForm({ resolver: zodResolver(pwSchema) });
  const saveName = async (d) => { try { setUser((await api.put("/auth/profile", d)).data); toast.success("Profile updated"); } catch (e) { toast.error(errMsg(e)); } };
  const savePw = async (d) => { try { await api.post("/auth/change-password", { current_password: d.current_password, new_password: d.new_password }); toast.success("Password changed"); pw.reset(); } catch (e) { toast.error(errMsg(e)); } };
  return (
    <div data-testid="profile-page">
      <PageHeader title="Your profile" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Account">
          <div className="mb-4 grid grid-cols-2 gap-4"><KV label="Email">{user.email}</KV><KV label="Role">{user.role === "admin" ? "Super Admin" : user.role === "mentor" ? "Faculty Mentor" : "Student"}</KV></div>
          <form onSubmit={name.handleSubmit(saveName)} className="flex items-end gap-2" data-testid="profile-name-form">
            <div className="flex-1"><Label className="text-xs">Display name</Label><Input className="mt-1" {...name.register("name")} data-testid="profile-name-input" /></div>
            <Button type="submit" disabled={name.formState.isSubmitting} data-testid="profile-name-save">Save</Button>
          </form>
          {name.formState.errors.name && <p className="mt-1 text-xs text-destructive">{name.formState.errors.name.message}</p>}
        </Panel>
        <Panel title="Change password">
          <form onSubmit={pw.handleSubmit(savePw)} className="space-y-3" data-testid="change-password-form">
            {[["current_password", "Current password"], ["new_password", "New password"], ["confirm", "Confirm new password"]].map(([k, l]) => (
              <div key={k}><Label className="text-xs">{l}</Label><Input type="password" className="mt-1" {...pw.register(k)} data-testid={`pw-${k}`} />{pw.formState.errors[k] && <p className="mt-1 text-xs text-destructive">{pw.formState.errors[k].message}</p>}</div>))}
            <Button type="submit" disabled={pw.formState.isSubmitting} data-testid="change-password-btn">{pw.formState.isSubmitting && <Spinner />} Update password</Button>
          </form>
        </Panel>
      </div>
    </div>
  );
}

function Message({ icon: Icon, title, text, testid }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center" data-testid={testid}>
      <Icon className="h-10 w-10 text-primary" />
      <h1 className="mt-4 text-2xl font-semibold">{title}</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">{text}</p>
      <Button asChild className="mt-6"><Link to="/dashboard">Back to dashboard</Link></Button>
    </div>
  );
}

export const UnauthorizedPage = () => <Message icon={ShieldAlert} title="Access restricted" text="Your role does not have permission to view this page. Contact an administrator if you believe this is a mistake." testid="unauthorized-page" />;
export const NotFoundPage = () => <Message icon={Compass} title="Page not found" text="The page you're looking for doesn't exist or has moved." testid="not-found-page" />;
