"use client";
import * as React from "react";
import { z } from "zod";
import { format } from "date-fns";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/app/primitives";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import type { Employee } from "@/lib/types";
import { SimpleSelect, useSubmit } from "./form-utils";

const schema = z.object({ full_name: z.string().trim().min(1, "Name is required"), email: z.union([z.literal(""), z.string().email("Enter a valid email")]) });

export function EmployeeForm({ open, onOpenChange, employee }: { open: boolean; onOpenChange: (o: boolean) => void; employee?: Employee | null }) {
  const store = useStore();
  const { role: myRole, mode, accessToken, business } = useSession();
  const employees = useTable("employees").data;
  const [v, setV] = React.useState<Partial<Employee>>({});
  const [invite, setInvite] = React.useState(true);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (open) {
      setV(employee ?? { status: "active", role: "employee", start_date: format(new Date(), "yyyy-MM-dd"), weekly_hours_target: 40 });
      setErrors({});
    }
  }, [open, employee]);
  const set = (k: keyof Employee, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const { pending, run } = useSubmit(async () => {
    const payload = {
      full_name: v.full_name!.trim(),
      title: v.title || null,
      department: v.department || null,
      email: v.email || null,
      phone: v.phone || null,
      status: v.status ?? "active",
      start_date: v.start_date || null,
      manager_id: v.manager_id ?? null,
      role: v.role ?? "employee",
      hourly_rate: v.hourly_rate ? Number(v.hourly_rate) : null,
      weekly_hours_target: v.weekly_hours_target ? Number(v.weekly_hours_target) : null,
    };
    let saved: Employee;
    if (employee) saved = await store.update("employees", employee.id, payload);
    else saved = await store.insert("employees", { ...payload, user_id: null, avatar_url: null });
    if (!employee && invite && saved.email && mode === "live") {
      const token = await accessToken();
      const res = await fetch("/api/team/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ businessId: business!.id, employeeId: saved.id, email: saved.email }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Employee saved, but the invite email could not be sent.");
    }
  }, employee ? "Employee updated" : mode === "live" && invite ? "Employee added and invited" : "Employee added");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = schema.safeParse({ full_name: v.full_name ?? "", email: v.email ?? "" });
    if (!r.success) return setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path[0], i.message])));
    if (await run(undefined)) onOpenChange(false);
  };

  const depts = Array.from(new Set(employees.map((e) => e.department).filter(Boolean))) as string[];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{employee ? "Edit employee" : "Add an employee"}</DialogTitle>
          <DialogDescription>Employees get their own portal for tasks, schedules, and the time clock.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Full name" error={errors.full_name}><Input value={v.full_name ?? ""} onChange={(e) => set("full_name", e.target.value)} autoFocus /></Field>
            <Field label="Job title"><Input value={v.title ?? ""} onChange={(e) => set("title", e.target.value)} /></Field>
            <Field label="Department"><Input value={v.department ?? ""} list="dept-list" onChange={(e) => set("department", e.target.value)} /><datalist id="dept-list">{depts.map((d) => <option key={d} value={d} />)}</datalist></Field>
            <Field label="Manager"><SimpleSelect value={v.manager_id} allowNone="No manager" onChange={(c) => set("manager_id", c)} options={employees.filter((e) => e.id !== employee?.id).map((e) => ({ value: e.id, label: e.full_name }))} /></Field>
            <Field label="Email" error={errors.email}><Input type="email" value={v.email ?? ""} onChange={(e) => set("email", e.target.value)} /></Field>
            <Field label="Phone"><Input value={v.phone ?? ""} onChange={(e) => set("phone", e.target.value)} /></Field>
            <Field label="Start date"><Input type="date" value={v.start_date ?? ""} onChange={(e) => set("start_date", e.target.value)} /></Field>
            <Field label="Status"><SimpleSelect value={v.status} onChange={(c) => set("status", c)} options={[{ value: "active", label: "Active" }, { value: "on_leave", label: "On leave" }, { value: "inactive", label: "Inactive" }]} /></Field>
            <Field label="Access role" hint="Managers can delegate and review time; employees see only their own work.">
              <SimpleSelect value={v.role} onChange={(c) => set("role", c)} options={[...(myRole === "owner" ? [{ value: "manager", label: "Manager" }] : []), { value: "employee", label: "Employee" }]} />
            </Field>
            <Field label="Hourly rate (optional)" hint="Used for labor-cost estimates. Visible to owners only.">
              <Input type="number" min={0} step="0.01" value={v.hourly_rate ?? ""} onChange={(e) => set("hourly_rate", e.target.value)} />
            </Field>
            <Field label="Scheduled hours / week"><Input type="number" min={0} value={v.weekly_hours_target ?? ""} onChange={(e) => set("weekly_hours_target", e.target.value)} /></Field>
          </div>
          {!employee && mode === "live" && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" checked={invite} onChange={(e) => setInvite(e.target.checked)} /> Email an invitation so they can create their employee login
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>{employee ? "Save" : "Add employee"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
