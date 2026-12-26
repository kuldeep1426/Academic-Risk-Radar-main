import { useEffect, useMemo, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Search, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/common";
import { useDebounce, useOptions } from "@/context/AuthContext";

const toStr = (v) => (v === null || v === undefined ? "" : String(v));

function fieldSchema(f) {
  if (f.type === "checkbox") return z.boolean();
  if (f.type === "multiselect") return z.array(z.string());
  if (f.type === "number") {
    let n = z.number({ invalid_type_error: `${f.label} must be a number` });
    if (f.min !== undefined) n = n.min(f.min, `${f.label} must be at least ${f.min}`);
    if (f.max !== undefined) n = n.max(f.max, `${f.label} must be at most ${f.max}`);
    return z.preprocess((v) => (v === "" || v === null || v === undefined ? undefined : Number(v)), f.required ? n : n.optional());
  }
  let s = z.string();
  if (f.type === "email") s = s.email("Enter a valid email");
  if (f.type === "date") s = s.regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");
  if (f.pattern) s = s.regex(f.pattern, f.patternMsg || "Invalid format");
  if (f.minLength) s = s.min(f.minLength, `${f.label} must be at least ${f.minLength} characters`);
  if (f.required) return z.string().min(1, `${f.label} is required`).pipe(s);
  return z.union([z.literal(""), s]).optional();
}

export function useFieldOptions(f, values) {
  const opts = useOptions();
  if (f.options) return f.options.map((o) => (typeof o === "string" ? { value: o, label: o.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) } : o));
  const list = opts[f.optionsKey] || [];
  const mapped = list.map((o) => (typeof o === "string" ? { value: o, label: o } : { ...o, label: f.optionLabel ? f.optionLabel(o) : o.label }));
  return f.optionFilter ? mapped.filter((o) => f.optionFilter(o, values || {})) : mapped;
}

function SelectField({ f, field, values }) {
  const options = useFieldOptions(f, values);
  return (
    <Select value={toStr(field.value) || "__none"} onValueChange={(v) => field.onChange(v === "__none" ? "" : v)}>
      <SelectTrigger data-testid={`field-${f.name}`}><SelectValue placeholder={`Select ${f.label.toLowerCase()}`} /></SelectTrigger>
      <SelectContent className="max-h-72">
        {!f.required && <SelectItem value="__none">— None —</SelectItem>}
        {options.map((o) => <SelectItem key={o.value} value={String(o.value)}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function MultiField({ f, field }) {
  const options = useFieldOptions(f);
  const val = field.value || [];
  return (
    <div className="grid max-h-40 grid-cols-2 gap-2 overflow-y-auto rounded-md border p-2" data-testid={`field-${f.name}`}>
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-2 text-sm">
          <Checkbox checked={val.includes(o.value)} onCheckedChange={(c) => field.onChange(c ? [...val, o.value] : val.filter((x) => x !== o.value))} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

function FieldInput({ f, control, register, values }) {
  if (f.type === "select") return <Controller name={f.name} control={control} render={({ field }) => <SelectField f={f} field={field} values={values} />} />;
  if (f.type === "multiselect") return <Controller name={f.name} control={control} render={({ field }) => <MultiField f={f} field={field} />} />;
  if (f.type === "checkbox") return <Controller name={f.name} control={control} render={({ field }) => <Switch checked={!!field.value} onCheckedChange={field.onChange} data-testid={`field-${f.name}`} />} />;
  if (f.type === "textarea") return <Textarea rows={3} {...register(f.name)} data-testid={`field-${f.name}`} />;
  return <Input type={f.type === "number" ? "number" : f.type || "text"} step={f.step || "any"} {...register(f.name)} placeholder={f.placeholder} data-testid={`field-${f.name}`} />;
}

export function FormDialog({ open, onOpenChange, title, description, fields, initial, onSubmit, submitting, submitLabel = "Save" }) {
  const schema = useMemo(() => z.object(Object.fromEntries(fields.map((f) => [f.name, fieldSchema(f)]))), [fields]);
  const defaults = useMemo(() => Object.fromEntries(fields.map((f) => {
    const v = initial?.[f.name] ?? f.default;
    if (f.type === "checkbox") return [f.name, !!v];
    if (f.type === "multiselect") return [f.name, v || []];
    return [f.name, toStr(v)];
  })), [fields, initial]);
  const { register, control, handleSubmit, reset, watch, formState: { errors } } = useForm({ resolver: zodResolver(schema), defaultValues: defaults });
  useEffect(() => { if (open) reset(defaults); }, [open, defaults, reset]);
  const values = watch();
  const submit = (data) => {
    const out = {};
    fields.forEach((f) => {
      const v = data[f.name];
      if (f.type === "password" && !v) return;
      out[f.name] = v === "" || v === undefined ? null : v;
    });
    onSubmit(out);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" data-testid="form-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={handleSubmit(submit)} className="grid grid-cols-1 gap-4 sm:grid-cols-2" data-testid="crud-form">
          {fields.filter((f) => !f.hidden || !f.hidden(values)).map((f) => (
            <div key={f.name} className={f.full || ["textarea", "multiselect"].includes(f.type) ? "sm:col-span-2" : ""}>
              <Label className="mb-1.5 block text-xs font-medium">{f.label}{f.required && <span className="text-destructive"> *</span>}</Label>
              <FieldInput f={f} control={control} register={register} values={values} />
              {f.help && <p className="mt-1 text-xs text-muted-foreground">{f.help}</p>}
              {errors[f.name] && <p className="mt-1 text-xs text-destructive" data-testid={`error-${f.name}`}>{errors[f.name].message}</p>}
            </div>
          ))}
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="form-cancel-btn">Cancel</Button>
            <Button type="submit" disabled={submitting} data-testid="form-submit-btn">{submitting && <Spinner />}{submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FilterSelect({ f, value, onChange }) {
  const options = useFieldOptions(f);
  return (
    <Select value={value || "all"} onValueChange={(v) => onChange(f.name, v)}>
      <SelectTrigger className="h-9 w-full sm:w-[170px]" data-testid={`filter-${f.name}`}><SelectValue placeholder={f.label} /></SelectTrigger>
      <SelectContent className="max-h-72">
        <SelectItem value="all">All {f.label.toLowerCase()}</SelectItem>
        {options.map((o) => <SelectItem key={o.value} value={String(o.value)}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export function FilterBar({ filters = [], values, onChange, search = true, searchPlaceholder = "Search…", onReset }) {
  const [q, setQ] = useState(values.q || "");
  const dq = useDebounce(q);
  useEffect(() => { if ((values.q || "") !== dq) onChange("q", dq); }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = filters.some((f) => values[f.name] && values[f.name] !== "all") || values.q;
  return (
    <div className="mb-4 flex flex-col flex-wrap gap-2 sm:flex-row sm:items-center no-print" data-testid="filter-bar">
      {search && (
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} className="h-9 pl-8" data-testid="filter-search" />
        </div>
      )}
      {filters.map((f) => f.type === "date"
        ? <Input key={f.name} type="date" value={values[f.name] || ""} onChange={(e) => onChange(f.name, e.target.value)} className="h-9 w-full sm:w-[160px]" title={f.label} data-testid={`filter-${f.name}`} />
        : <FilterSelect key={f.name} f={f} value={values[f.name]} onChange={onChange} />)}
      {active && <Button variant="ghost" size="sm" onClick={() => { setQ(""); onReset(); }} data-testid="filter-reset"><X className="h-4 w-4" /> Reset</Button>}
    </div>
  );
}
