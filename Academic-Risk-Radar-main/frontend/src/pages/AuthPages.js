import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { Radar, ShieldCheck, LineChart, HeartHandshake } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/common";
import { useAuth } from "@/context/AuthContext";
import { api, errMsg } from "@/lib/api";

const pwRule = z.string().min(8, "At least 8 characters").regex(/[A-Za-z]/, "Include a letter").regex(/\d/, "Include a number");

function Shell({ children }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden bg-[hsl(222_47%_12%)] p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-32 -top-32 h-[28rem] w-[28rem] rounded-full border border-white/10" />
        <div className="absolute -right-12 -top-12 h-[18rem] w-[18rem] rounded-full border border-white/10" />
        <div className="absolute right-20 top-20 h-[8rem] w-[8rem] rounded-full border border-primary/50 bg-primary/10" />
        <div className="flex items-center gap-2.5"><span className="grid h-9 w-9 place-items-center rounded-lg bg-primary"><Radar className="h-5 w-5" /></span><span className="text-lg font-semibold">Academic Risk Radar</span></div>
        <div className="relative max-w-lg">
          <h1 className="text-4xl font-semibold leading-tight sm:text-5xl">Notice academic change early. Support students sooner.</h1>
          <p className="mt-4 text-slate-300">Each student is compared with their own baseline across attendance, assessments, assignments and LMS activity. Every alert explains why it was raised, so mentors can review it and follow up.</p>
          <div className="mt-10 grid gap-4 text-sm text-slate-300">
            {[[LineChart, "Compares each student with their own baseline"], [ShieldCheck, "Role-based access for admins, mentors and students"], [HeartHandshake, "Mentoring workflows and follow-ups tracked from start to finish"]].map(([I, t]) => (
              <div key={t} className="flex items-center gap-3"><I className="h-4 w-4 text-primary" />{t}</div>
            ))}
          </div>
        </div>
        <p className="text-xs text-slate-500">Risk indicators support human review and are not diagnoses.</p>
      </div>
      <div className="flex items-center justify-center bg-background px-6 py-12">{children}</div>
    </div>
  );
}

export function LoginPage() {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [err, setErr] = useState("");
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(z.object({ email: z.string().email("Enter a valid email"), password: z.string().min(1, "Password is required") })),
  });
  if (user) return <Navigate to="/dashboard" replace />;
  const onSubmit = async (d) => {
    setErr("");
    try {
      await login(d.email, d.password);
      nav(loc.state?.from || "/dashboard", { replace: true });
    } catch (e) {
      setErr(errMsg(e));
    }
  };
  return (
    <Shell>
      <form onSubmit={handleSubmit(onSubmit)} className="w-full max-w-sm fade-up" data-testid="login-form">
        <div className="mb-8 flex items-center gap-2 lg:hidden"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-white"><Radar className="h-4 w-4" /></span><span className="font-semibold">Academic Risk Radar</span></div>
        <h2 className="text-2xl font-semibold text-[hsl(var(--navy))]">Sign in</h2>
        <p className="mt-1 text-sm text-muted-foreground">Use your university account to continue.</p>
        <div className="mt-8 space-y-4">
          <div><Label htmlFor="email">Email</Label><Input id="email" type="email" autoComplete="email" className="mt-1.5" {...register("email")} data-testid="login-email-input" />
            {errors.email && <p className="mt-1 text-xs text-destructive">{errors.email.message}</p>}</div>
          <div><div className="flex items-center justify-between"><Label htmlFor="password">Password</Label><Link to="/forgot-password" className="text-xs text-primary hover:underline" data-testid="forgot-password-link">Forgot password?</Link></div>
            <Input id="password" type="password" autoComplete="current-password" className="mt-1.5" {...register("password")} data-testid="login-password-input" />
            {errors.password && <p className="mt-1 text-xs text-destructive">{errors.password.message}</p>}</div>
          {err && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-testid="login-error">{err}</p>}
          <Button type="submit" className="w-full" disabled={isSubmitting} data-testid="login-submit-btn">{isSubmitting && <Spinner />} Sign in</Button>
        </div>
      </form>
    </Shell>
  );
}

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(z.object({ email: z.string().email("Enter a valid email") })) });
  const onSubmit = async (d) => {
    try { await api.post("/auth/forgot-password", d); setSent(true); } catch (e) { toast.error(errMsg(e)); }
  };
  return (
    <Shell>
      <div className="w-full max-w-sm fade-up">
        <h2 className="text-2xl font-semibold text-[hsl(var(--navy))]">Reset your password</h2>
        {sent ? <p className="mt-4 rounded-md border bg-accent/50 p-4 text-sm" data-testid="forgot-success">If an account exists for that email, we've sent a reset link. It expires in 60 minutes.</p> : (
          <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" data-testid="forgot-form">
            <div><Label>Email</Label><Input type="email" className="mt-1.5" {...register("email")} data-testid="forgot-email-input" />{errors.email && <p className="mt-1 text-xs text-destructive">{errors.email.message}</p>}</div>
            <Button type="submit" className="w-full" disabled={isSubmitting} data-testid="forgot-submit-btn">{isSubmitting && <Spinner />} Send reset link</Button>
          </form>
        )}
        <Link to="/login" className="mt-6 inline-block text-sm text-primary hover:underline">Back to sign in</Link>
      </div>
    </Shell>
  );
}

export function ResetPasswordPage() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(z.object({ password: pwRule, confirm: z.string() }).refine((d) => d.password === d.confirm, { message: "Passwords do not match", path: ["confirm"] })),
  });
  const onSubmit = async (d) => {
    try { await api.post("/auth/reset-password", { token: sp.get("token"), password: d.password }); toast.success("Password updated. Please sign in."); nav("/login"); }
    catch (e) { toast.error(errMsg(e)); }
  };
  return (
    <Shell>
      <form onSubmit={handleSubmit(onSubmit)} className="w-full max-w-sm space-y-4 fade-up" data-testid="reset-form">
        <h2 className="text-2xl font-semibold text-[hsl(var(--navy))]">Choose a new password</h2>
        <div><Label>New password</Label><Input type="password" className="mt-1.5" {...register("password")} data-testid="reset-password-input" />{errors.password && <p className="mt-1 text-xs text-destructive">{errors.password.message}</p>}</div>
        <div><Label>Confirm password</Label><Input type="password" className="mt-1.5" {...register("confirm")} data-testid="reset-confirm-input" />{errors.confirm && <p className="mt-1 text-xs text-destructive">{errors.confirm.message}</p>}</div>
        <Button type="submit" className="w-full" disabled={isSubmitting || !sp.get("token")} data-testid="reset-submit-btn">{isSubmitting && <Spinner />} Update password</Button>
        {!sp.get("token") && <p className="text-xs text-destructive">This link is missing its reset token.</p>}
      </form>
    </Shell>
  );
}
