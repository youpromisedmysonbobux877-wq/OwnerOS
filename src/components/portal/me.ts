"use client";
import { useSession } from "@/lib/session";
import { useTable } from "@/lib/data/store";

/** The signed-in person's employee record and assigned tasks (row-level security already limits rows for employees). */
export function useMe() {
  const { employeeId, profile } = useSession();
  const employees = useTable("employees").data;
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const me = employees.find((e) => e.id === employeeId) ?? null;
  const myTaskIds = new Set(assignments.filter((a) => a.employee_id === employeeId).map((a) => a.task_id));
  return { me, employeeId, profile, myTasks: tasks.filter((t) => myTaskIds.has(t.id)) };
}
