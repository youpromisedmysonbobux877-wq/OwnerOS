"use client";
import * as React from "react";
import Link from "next/link";
import { Bell, CheckCheck } from "lucide-react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

export function useMyNotifications() {
  const { role, employeeId } = useSession();
  const { data } = useTable("notifications");
  return React.useMemo(
    () =>
      data
        .filter((n) => (role === "employee" ? n.employee_id === employeeId : n.employee_id == null))
        .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [data, role, employeeId],
  );
}

export function NotificationsBell() {
  const store = useStore();
  const { role } = useSession();
  const list = useMyNotifications();
  const unread = list.filter((n) => !n.read);
  const markAll = async () => {
    await Promise.all(unread.map((n) => store.update("notifications", n.id, { read: true })));
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Notifications" className="relative">
          <Bell className="size-4" />
          {unread.length > 0 && (
            <span className="absolute top-1 right-1 flex size-3.5 items-center justify-center rounded-full bg-brand text-[9px] font-semibold text-brand-foreground">
              {unread.length > 9 ? "9+" : unread.length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[22rem] p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div className="text-sm font-semibold">Notifications</div>
          <Button size="xs" variant="ghost" onClick={markAll} disabled={!unread.length}>
            <CheckCheck className="size-3.5" /> Mark all read
          </Button>
        </div>
        <div className="max-h-96 overflow-y-auto scrollbar-thin">
          {list.length === 0 && <div className="px-4 py-10 text-center text-sm text-muted-foreground">You&apos;re all caught up.</div>}
          {list.slice(0, 30).map((n) => (
            <Link
              key={n.id}
              href={n.link ?? "#"}
              onClick={() => !n.read && store.update("notifications", n.id, { read: true })}
              className={cn("flex gap-3 border-b px-4 py-3 text-sm transition last:border-0 hover:bg-muted/60", !n.read && "bg-brand-soft/40")}
            >
              <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-brand")} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium leading-snug">{n.title}</span>
                {n.body && <span className="mt-0.5 block text-xs text-muted-foreground">{n.body}</span>}
                <span className="mt-1 block text-[11px] text-muted-foreground">{formatDistanceToNow(parseISO(n.created_at), { addSuffix: true })}</span>
              </span>
            </Link>
          ))}
        </div>
        <div className="border-t px-4 py-2.5 text-right">
          <Link href={role === "employee" ? "/portal/activity" : "/settings?tab=notifications"} className="text-xs font-medium text-brand hover:underline">
            Notification settings
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
