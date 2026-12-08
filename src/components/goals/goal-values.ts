"use client";
import * as React from "react";
import type { Goal } from "@/lib/types";
import { useTable } from "@/lib/data/store";
import { useFinance } from "@/lib/hooks";
import { useSession } from "@/lib/session";

/** Goals linked to a metric update automatically from live data; manual goals keep their recorded value. */
export function useGoalValues() {
  const { role } = useSession();
  const { summary } = useFinance();
  const clients = useTable("clients").data;
  const employees = useTable("employees").data;
  return React.useCallback(
    (g: Goal): Goal & { auto: boolean } => {
      if (g.metric === "manual") return { ...g, auto: false };
      let v = g.current_value;
      if (g.metric === "monthly_revenue" && role === "owner") v = summary.lastMonthRevenue;
      if (g.metric === "profit_margin" && role === "owner") v = summary.monthMargin ?? 0;
      if (g.metric === "active_clients") v = clients.filter((c) => c.status === "active").length;
      if (g.metric === "employees") v = employees.filter((e) => e.status === "active").length;
      return { ...g, current_value: Math.round(v * 10) / 10, auto: true };
    },
    [summary, clients, employees, role],
  );
}
