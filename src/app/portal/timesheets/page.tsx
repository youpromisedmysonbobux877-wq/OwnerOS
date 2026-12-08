"use client";
import * as React from "react";
import { PageHeader, EmptyState } from "@/components/app/primitives";
import { TimesheetWeek, WeekPicker, weekStartOf } from "@/components/time/timesheet";
import { useMe } from "@/components/portal/me";

export default function MyTimesheetsPage() {
  const { employeeId } = useMe();
  const [week, setWeek] = React.useState(() => weekStartOf(new Date()));
  if (!employeeId) return <EmptyState title="Your employee profile isn't linked yet" />;
  return (
    <>
      <PageHeader title="My Timesheets" description="Review each week, flag anything that's wrong, and submit for approval once the week ends." actions={<WeekPicker week={week} onChange={setWeek} />} />
      <TimesheetWeek key={week.toISOString()} employeeId={employeeId} week={week} mode="employee" />
    </>
  );
}
