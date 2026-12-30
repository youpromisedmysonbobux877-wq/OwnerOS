"use client";
import * as React from "react";
import type { Business, Membership, Profile, Role } from "./types";
import { DataStore, StoreProvider } from "./data/store";
import { DemoAdapter } from "./data/demo-adapter";
import { SupabaseAdapter } from "./data/supabase-adapter";
import { getSupabase, supabaseConfigured } from "./data/supabase-client";
import { getPendingInvite } from "./client-portal";
import { DEMO_BUSINESS_ID, DEMO_EMPLOYEE_USER_ID, DEMO_OWNER_USER_ID, DEFAULT_SETTINGS, demoBusiness } from "./data/seed";

export type Mode = "demo" | "live";
const MODE_KEY = "owneros-mode";
const DEMO_ROLE_KEY = "owneros-demo-role";
const DEMO_BIZ_KEY = "owneros-demo-business";
const ACTIVE_BIZ_KEY = "owneros-active-business";

export interface SessionValue {
  status: "loading" | "signed_out" | "needs_onboarding" | "client_portal" | "ready"; // client_portal: a client of a business, with no business of their own
  mode: Mode;
  profile: Profile | null;
  businesses: Business[];
  business: Business | null;
  membership: Membership | null;
  role: Role;
  employeeId: string | null;
  store: DataStore | null;
  setActiveBusiness: (id: string) => void;
  updateBusiness: (patch: Partial<Business>) => Promise<void>;
  updateProfile: (patch: Partial<Profile>) => Promise<void>;
  createBusiness: (b: Partial<Business>) => Promise<Business>;
  signOut: () => Promise<void>;
  startDemo: (role?: Role) => void;
  setDemoRole: (role: Role) => void;
  accessToken: () => Promise<string | null>;
  refresh: () => Promise<void>;
}

const Ctx = React.createContext<SessionValue | null>(null);

export function useSession() {
  const v = React.useContext(Ctx);
  if (!v) throw new Error("useSession must be used inside SessionProvider");
  return v;
}

export function getStoredMode(): Mode {
  if (typeof window === "undefined") return "demo";
  const m = window.localStorage.getItem(MODE_KEY);
  if (m === "live" && supabaseConfigured) return "live";
  if (m === "demo") return "demo";
  return supabaseConfigured ? "live" : "demo";
}

export function setStoredMode(m: Mode) {
  window.localStorage.setItem(MODE_KEY, m);
}

function readDemoBusiness(): Business {
  try {
    const raw = window.localStorage.getItem(DEMO_BIZ_KEY);
    if (raw) return { ...demoBusiness(), ...JSON.parse(raw) };
  } catch {}
  return demoBusiness();
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = React.useState<Mode>("demo");
  const [status, setStatus] = React.useState<SessionValue["status"]>("loading");
  const [profile, setProfile] = React.useState<Profile | null>(null);
  const [businesses, setBusinesses] = React.useState<Business[]>([]);
  const [memberships, setMemberships] = React.useState<Membership[]>([]);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [demoRole, setDemoRoleState] = React.useState<Role>("owner");
  const [version, setVersion] = React.useState(0);

  const loadLive = React.useCallback(async () => {
    const sb = getSupabase();
    const { data: auth } = await sb.auth.getUser();
    if (!auth.user) {
      setStatus("signed_out");
      setProfile(null);
      return;
    }
    const u = auth.user;
    const { data: prof } = await sb.from("profiles").select("*").eq("id", u.id).maybeSingle();
    setProfile(
      (prof as Profile) ?? {
        id: u.id,
        full_name: (u.user_metadata?.full_name as string) ?? u.email ?? "Owner",
        email: u.email ?? "",
        avatar_url: null,
        phone: null,
        preferences: {},
      },
    );
    const { data: mems, error } = await sb.from("business_members").select("*, businesses(*)").eq("user_id", u.id);
    if (error) throw error;
    const ms = (mems ?? []) as (Membership & { businesses: Business })[];
    setMemberships(ms.map(({ businesses: _b, ...m }) => m));
    const bs = ms.map((m) => ({ ...m.businesses, settings: { ...DEFAULT_SETTINGS, ...(m.businesses.settings ?? {}) } }));
    setBusinesses(bs);
    if (!bs.length) {
      // Clients of a business land in the client portal, not in "create your business".
      const { data: portals } = await sb.rpc("client_portal_list");
      if (getPendingInvite() || (Array.isArray(portals) && portals.length)) {
        setStatus("client_portal");
        return;
      }
      setStatus("needs_onboarding");
      return;
    }
    const stored = window.localStorage.getItem(ACTIVE_BIZ_KEY);
    setActiveId(bs.find((b) => b.id === stored)?.id ?? bs[0].id);
    setStatus("ready");
  }, []);

  const loadDemo = React.useCallback(() => {
    const role = (window.localStorage.getItem(DEMO_ROLE_KEY) as Role) || "owner";
    setDemoRoleState(role);
    const b = readDemoBusiness();
    setBusinesses([b]);
    setActiveId(b.id);
    setMemberships([
      {
        id: "m-demo",
        business_id: DEMO_BUSINESS_ID,
        user_id: role === "employee" ? DEMO_EMPLOYEE_USER_ID : DEMO_OWNER_USER_ID,
        role,
        employee_id: role === "employee" ? "e-maya" : "e-alex",
        created_at: b.created_at,
      },
    ]);
    setProfile(
      role === "employee"
        ? { id: DEMO_EMPLOYEE_USER_ID, full_name: "Maya Chen", email: "maya@halcyon.example", avatar_url: null, phone: null, preferences: {} }
        : { id: DEMO_OWNER_USER_ID, full_name: "Alex Morgan", email: "alex@halcyon.example", avatar_url: null, phone: null, preferences: {} },
    );
    setStatus("ready");
  }, []);

  const init = React.useCallback(async () => {
    const m = getStoredMode();
    setMode(m);
    if (m === "demo") {
      if (window.localStorage.getItem(MODE_KEY) !== "demo") {
        setStatus("signed_out");
        return;
      }
      loadDemo();
      return;
    }
    try {
      await loadLive();
    } catch {
      setStatus("signed_out");
    }
  }, [loadDemo, loadLive]);

  React.useEffect(() => {
    void init();
    if (!supabaseConfigured) return;
    const { data } = getSupabase().auth.onAuthStateChange((event) => {
      if (getStoredMode() !== "live") return;
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") void init();
    });
    return () => data.subscription.unsubscribe();
  }, [init, version]);

  const business = businesses.find((b) => b.id === activeId) ?? null;
  const membership = memberships.find((m) => m.business_id === activeId) ?? null;
  const role: Role = mode === "demo" ? demoRole : membership?.role ?? "employee";

  const store = React.useMemo(() => {
    if (!business) return null;
    return new DataStore(mode === "demo" ? new DemoAdapter({ role: demoRole, employeeId: demoRole === "employee" ? "e-maya" : "e-alex" }) : new SupabaseAdapter(), business.id);
    // re-create the store when the business, mode, or demo role changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business?.id, mode, demoRole, version]);

  const value: SessionValue = {
    status,
    mode,
    profile,
    businesses,
    business,
    membership,
    role,
    employeeId: membership?.employee_id ?? null,
    store,
    setActiveBusiness: (id) => {
      window.localStorage.setItem(ACTIVE_BIZ_KEY, id);
      setActiveId(id);
    },
    updateBusiness: async (patch) => {
      if (!business) return;
      const next = { ...business, ...patch };
      if (mode === "demo") {
        window.localStorage.setItem(DEMO_BIZ_KEY, JSON.stringify(next));
      } else {
        const clean = { ...patch } as Record<string, unknown>;
        delete clean.id;
        delete clean.owner_id;
        const { error } = await getSupabase().from("businesses").update(clean).eq("id", business.id);
        if (error) throw new Error(error.message);
      }
      setBusinesses((bs) => bs.map((b) => (b.id === business.id ? next : b)));
    },
    updateProfile: async (patch) => {
      if (!profile) return;
      const next = { ...profile, ...patch };
      if (mode === "live") {
        const { error } = await getSupabase().from("profiles").upsert({ ...next });
        if (error) throw new Error(error.message);
      }
      setProfile(next);
    },
    createBusiness: async (b) => {
      if (mode === "demo") throw new Error("Creating businesses needs an account. Demo mode uses a sample business.");
      const { data, error } = await getSupabase().rpc("create_business", {
        p_business: { ...b, settings: { ...DEFAULT_SETTINGS, ...(b.settings ?? {}) } },
      });
      if (error) throw new Error(error.message);
      const created = data as Business;
      window.localStorage.setItem(ACTIVE_BIZ_KEY, created.id);
      await loadLive();
      return created;
    },
    signOut: async () => {
      if (mode === "live") await getSupabase().auth.signOut();
      window.localStorage.removeItem(MODE_KEY);
      setStatus("signed_out");
      setBusinesses([]);
      setProfile(null);
    },
    startDemo: (r = "owner") => {
      setStoredMode("demo");
      window.localStorage.setItem(DEMO_ROLE_KEY, r);
      setMode("demo");
      loadDemo();
      setVersion((v) => v + 1);
    },
    setDemoRole: (r) => {
      window.localStorage.setItem(DEMO_ROLE_KEY, r);
      loadDemo();
      setVersion((v) => v + 1);
    },
    accessToken: async () => {
      if (mode !== "live") return null;
      const { data } = await getSupabase().auth.getSession();
      return data.session?.access_token ?? null;
    },
    refresh: init,
  };

  return (
    <Ctx.Provider value={value}>
      {store ? <StoreProvider store={store}>{children}</StoreProvider> : children}
    </Ctx.Provider>
  );
}
