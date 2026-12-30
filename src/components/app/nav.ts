import {
  LayoutDashboard, Building2, LineChart, Sparkles, Users, Phone, Inbox, KanbanSquare, Briefcase, Activity,
  Target, FolderLock, Telescope, FileBarChart, Settings, Plug, Clock, CalendarCheck2, CalendarDays, ListChecks, FolderKanban, History, UserCircle, Timer, Zap,
} from "lucide-react";
import type { Role } from "@/lib/types";

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Role[];
  group?: string;
}

export const OWNER_NAV: NavItem[] = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard, roles: ["owner", "manager"], group: "Command" },
  { href: "/business", label: "My Business", icon: Building2, roles: ["owner"], group: "Command" },
  { href: "/financials", label: "Financials", icon: LineChart, roles: ["owner"], group: "Command" },
  { href: "/ai", label: "OwnerOS AI", icon: Sparkles, roles: ["owner", "manager"], group: "Command" },
  { href: "/clients", label: "Clients & Relationships", icon: Users, roles: ["owner", "manager"], group: "Relationships" },
  { href: "/quick-dial", label: "Quick Dial", icon: Phone, roles: ["owner", "manager"], group: "Relationships" },
  { href: "/booking", label: "Online Booking", icon: CalendarCheck2, roles: ["owner", "manager"], group: "Relationships" },
  { href: "/inbox", label: "Inbox Highlights", icon: Inbox, roles: ["owner", "manager"], group: "Relationships" },
  { href: "/tasks", label: "Tasks & Projects", icon: KanbanSquare, roles: ["owner", "manager"], group: "Operations" },
  { href: "/team", label: "Team Operations", icon: Briefcase, roles: ["owner", "manager"], group: "Operations" },
  { href: "/pulse", label: "Team Pulse", icon: Activity, roles: ["owner", "manager"], group: "Operations" },
  { href: "/automations", label: "Automations", icon: Zap, roles: ["owner"], group: "Operations" },
  { href: "/goals", label: "Goals & Growth", icon: Target, roles: ["owner", "manager"], group: "Growth" },
  { href: "/vault", label: "Business Vault", icon: FolderLock, roles: ["owner", "manager"], group: "Growth" },
  { href: "/growth", label: "Growth Intelligence", icon: Telescope, roles: ["owner"], group: "Growth" },
  { href: "/reports", label: "Reports", icon: FileBarChart, roles: ["owner", "manager"], group: "Growth" },
  { href: "/integrations", label: "Integrations", icon: Plug, roles: ["owner", "manager"], group: "System" },
  { href: "/settings", label: "Settings", icon: Settings, roles: ["owner", "manager"], group: "System" },
];

export const EMPLOYEE_NAV: NavItem[] = [
  { href: "/portal", label: "My Dashboard", icon: LayoutDashboard, roles: ["employee"] },
  { href: "/portal/tasks", label: "My Tasks", icon: ListChecks, roles: ["employee"] },
  { href: "/portal/projects", label: "My Projects", icon: FolderKanban, roles: ["employee"] },
  { href: "/portal/schedule", label: "My Schedule", icon: CalendarDays, roles: ["employee"] },
  { href: "/portal/time", label: "Time Clock", icon: Timer, roles: ["employee"] },
  { href: "/portal/timesheets", label: "My Timesheets", icon: Clock, roles: ["employee"] },
  { href: "/portal/activity", label: "My Activity", icon: History, roles: ["employee"] },
  { href: "/portal/profile", label: "Profile & Settings", icon: UserCircle, roles: ["employee"] },
];
