"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronsLeft, ChevronsRight, ChevronsUpDown, LogOut, Menu, Plus, Settings, User, FlaskConical, Check, ArrowLeftRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSession } from "@/lib/session";
import { OWNER_NAV, EMPLOYEE_NAV, type NavItem } from "./nav";
import { Logo, LogoMark } from "./logo";
import { BrandHomeLink } from "./brand-home-link";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { ThemeToggle } from "./theme-toggle";
import { NotificationsBell } from "./notifications-bell";
import { CommandSearch } from "./command-search";
import { QuickActionsProvider, QuickCreateButton } from "@/components/forms/quick-actions";

function NavList({ items, collapsed, onNavigate }: { items: NavItem[]; collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav className="flex flex-col gap-0.5">
      {items.map((item, idx) => {
        const active = item.href === "/portal" ? pathname === "/portal" : pathname === item.href || pathname.startsWith(item.href + "/");
        const Icon = item.icon;
        const showGroup = !collapsed && item.group && item.group !== items[idx - 1]?.group;
        const link = (
          <Link
            href={item.href}
            onClick={onNavigate}
            className={cn(
              "group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-[color,background-color,box-shadow] duration-200 hover:bg-accent hover:text-foreground",
              active &&
                "bg-[linear-gradient(90deg,color-mix(in_oklab,var(--brand)_14%,transparent),color-mix(in_oklab,var(--brand)_3%,transparent))] text-foreground shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--brand)_18%,var(--border))] before:absolute before:top-1.5 before:bottom-1.5 before:left-0 before:w-[2px] before:rounded-full before:bg-brand before:shadow-[0_0_8px_var(--brand)]",
              collapsed && "justify-center px-0",
            )}
          >
            <Icon className={cn("size-[15px] shrink-0 transition-colors duration-200", active ? "text-brand" : "text-muted-foreground/80 group-hover:text-foreground")} />
            {!collapsed && <span className="truncate">{item.label}</span>}
          </Link>
        );
        return (
          <React.Fragment key={item.href}>
            {showGroup && <div className="px-2.5 pt-5 pb-1.5 text-[11px] font-medium tracking-[0.01em] text-muted-foreground/60 first:pt-1">{item.group}</div>}
            {collapsed ? (
              <Tooltip content={item.label} side="right">
                {link}
              </Tooltip>
            ) : (
              link
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

function BusinessSwitcher({ collapsed }: { collapsed: boolean }) {
  const { business, businesses, setActiveBusiness, mode } = useSession();
  const router = useRouter();
  if (!business) return null;
  const mark = business.logo_url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={business.logo_url} alt="" className="size-6 rounded-md object-cover ring-1 ring-border" />
  ) : (
    <span className="flex size-6 items-center justify-center rounded-md bg-primary text-[11px] font-semibold text-primary-foreground">{business.name[0]}</span>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={cn("flex w-full items-center gap-2 rounded-lg border border-transparent p-1.5 text-left transition duration-200 hover:border-border hover:bg-accent", collapsed && "justify-center")}>
          {mark}
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold">{business.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">{business.industry ?? "Business"}</span>
              </span>
              <ChevronsUpDown className="size-3.5 text-muted-foreground" />
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>Businesses</DropdownMenuLabel>
        {businesses.map((b) => (
          <DropdownMenuItem key={b.id} onSelect={() => setActiveBusiness(b.id)}>
            <span className="flex size-5 items-center justify-center rounded bg-secondary text-[10px] font-semibold text-foreground">{b.name[0]}</span>
            <span className="flex-1 truncate">{b.name}</span>
            {b.id === business.id && <Check className="size-3.5" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={mode === "demo"} onSelect={() => router.push("/onboarding?new=1")}>
          <Plus /> Add a business {mode === "demo" && <span className="ml-auto text-[10px]">account only</span>}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProfileMenu() {
  const { profile, signOut, role, mode, setDemoRole } = useSession();
  const router = useRouter();
  if (!profile) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Profile menu">
          <Avatar name={profile.full_name} src={profile.avatar_url} size={28} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <div className="px-2 py-1.5">
          <div className="text-[13px] font-medium">{profile.full_name}</div>
          <div className="truncate text-xs text-muted-foreground">{profile.email}</div>
          <div className="mt-1 text-[11px] font-medium capitalize text-muted-foreground">{role}</div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push(role === "employee" ? "/portal/profile" : "/settings?tab=profile")}>
          <User /> Profile
        </DropdownMenuItem>
        {role !== "employee" && (
          <DropdownMenuItem onSelect={() => router.push("/settings")}>
            <Settings /> Settings
          </DropdownMenuItem>
        )}
        {mode === "demo" && (
          <DropdownMenuItem
            onSelect={() => {
              const next = role === "employee" ? "owner" : "employee";
              setDemoRole(next);
              router.push(next === "employee" ? "/portal" : "/dashboard");
            }}
          >
            <ArrowLeftRight /> {role === "employee" ? "Switch to owner view" : "Switch to employee portal"}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={async () => {
            await signOut();
            router.push("/login");
          }}
        >
          <LogOut /> {mode === "demo" ? "Exit demo" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DemoBanner() {
  const { mode, role, setDemoRole } = useSession();
  const router = useRouter();
  if (mode !== "demo") return null;
  return (
    <div className="no-print flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b bg-warning-soft px-4 py-1.5 text-center text-[12px] text-warning">
      <span className="inline-flex items-center gap-1.5 font-medium">
        <FlaskConical className="size-3.5" /> Demo workspace — all figures are fictional sample data, stored only in this browser.
      </span>
      <button
        className="font-semibold underline underline-offset-2"
        onClick={() => {
          const next = role === "employee" ? "owner" : "employee";
          setDemoRole(next);
          router.push(next === "employee" ? "/portal" : "/dashboard");
        }}
      >
        {role === "employee" ? "View as owner" : "View the employee portal"}
      </button>
      <Link href="/signup" className="font-semibold underline underline-offset-2">
        Create your account
      </Link>
    </div>
  );
}

export function AppShell({ children, variant }: { children: React.ReactNode; variant: "owner" | "employee" }) {
  const { role } = useSession();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  React.useEffect(() => {
    setCollapsed(window.localStorage.getItem("owneros-sidebar") === "1");
  }, []);
  const toggle = () => {
    setCollapsed((c) => {
      window.localStorage.setItem("owneros-sidebar", c ? "0" : "1");
      return !c;
    });
  };
  const items = variant === "employee" ? EMPLOYEE_NAV : OWNER_NAV.filter((i) => i.roles.includes(role));

  const sidebar = (isMobile: boolean) => (
    <div className="flex h-full flex-col">
      <div className={cn("flex h-14 items-center px-3", collapsed && !isMobile ? "justify-center" : "justify-between")}>
        <BrandHomeLink href={variant === "employee" ? "/portal" : "/dashboard"} onNavigate={() => setMobileOpen(false)} aria-label="OwnerOS home">
          {collapsed && !isMobile ? <LogoMark /> : <Logo />}
        </BrandHomeLink>
      </div>
      <div className="px-2.5 pb-2">
        <BusinessSwitcher collapsed={collapsed && !isMobile} />
      </div>
      <div className="flex-1 overflow-y-auto px-2.5 pb-4 scrollbar-thin">
        {variant === "employee" && !collapsed && <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-muted-foreground/70">Employee portal</div>}
        <NavList items={items} collapsed={collapsed && !isMobile} onNavigate={() => setMobileOpen(false)} />
      </div>
      {!isMobile && (
        <div className="border-t p-2.5">
          <Button variant="ghost" size="sm" className={cn("w-full justify-start text-muted-foreground", collapsed && "justify-center")} onClick={toggle}>
            {collapsed ? <ChevronsRight /> : <ChevronsLeft />}
            {!collapsed && "Collapse"}
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <QuickActionsProvider>
      <div className="flex min-h-svh flex-col">
        <DemoBanner />
        <div className="flex flex-1">
          <aside
            className={cn(
              "no-print glass sticky top-0 hidden h-svh shrink-0 border-r bg-sidebar transition-[width] duration-300 ease-out-soft lg:block",
              collapsed ? "w-[60px]" : "w-[244px]",
            )}
          >
            {sidebar(false)}
          </aside>
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetContent side="left" className="w-72 bg-sidebar p-0">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              {sidebar(true)}
            </SheetContent>
          </Sheet>
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="no-print glass sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-[color-mix(in_oklab,var(--field-base)_62%,transparent)] px-4 sm:px-6">
              <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
                <Menu className="size-4" />
              </Button>
              <div className="flex flex-1 items-center">
                <CommandSearch />
              </div>
              {variant === "owner" && <QuickCreateButton />}
              <ThemeToggle />
              <NotificationsBell />
              <ProfileMenu />
            </header>
            <main data-brand-scroll-target className="mx-auto w-full max-w-[1400px] min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
              <div key={pathname} className="animate-page-in">
                {children}
              </div>
            </main>
          </div>
        </div>
      </div>
    </QuickActionsProvider>
  );
}
