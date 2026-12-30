/** A tiny in-memory stand-in for the Supabase client: just the calls the finance sync makes, with real unique-key upserts. */
type Row = Record<string, unknown>;
export class FakeDb {
  constructor(public tables: Record<string, Row[]> = {}) {}
  writes = 0;
  private n = 0;
  from(name: string) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this;
    const rows = () => (db.tables[name] ??= []);
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "update" | "delete" = "select"; let patch: Row = {}; let single = false; let slice: [number, number] | null = null;
    const add = (r: Row) => { const row = { id: `${name}-${++db.n}`, ...r }; rows().push(row); db.writes++; return row; };
    const done = (data: unknown) => ({ data, error: null });
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return q; },
      neq: (k: string, v: unknown) => { filters.push((r) => r[k] !== v); return q; },
      in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return q; },
      is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q; },
      gte: (k: string, v: string) => { filters.push((r) => String(r[k]) >= v); return q; },
      like: (k: string, v: string) => { filters.push((r) => String(r[k]).startsWith(v.replace(/%$/, ""))); return q; },
      range: (a: number, b: number) => { slice = [a, b]; return q; },
      maybeSingle: () => { single = true; return q; }, single: () => { single = true; return q; },
      update: (p: Row) => { op = "update"; patch = p; return q; },
      delete: () => { op = "delete"; return q; },
      insert: (v: Row | Row[]) => { const out = (Array.isArray(v) ? v : [v]).map(add); const r = { select: () => r, single: () => Promise.resolve(done(out[0])), then: (f: (x: unknown) => unknown) => Promise.resolve(done(out)).then(f) }; return r; },
      upsert: (v: Row[], o: { onConflict: string }) => {
        const keys = o.onConflict.split(",");
        const out = v.map((x) => { const hit = rows().find((r) => keys.every((k) => r[k] === x[k])); if (hit) { Object.assign(hit, x); db.writes++; return hit; } return add(x); });
        const r = { select: () => r, then: (f: (x: unknown) => unknown) => Promise.resolve(done(out)).then(f) }; return r;
      },
      then: (f: (x: unknown) => unknown) => {
        let hit = rows().filter((r) => filters.every((t) => t(r)));
        if (op === "update") { hit.forEach((r) => Object.assign(r, patch)); db.writes += hit.length; }
        if (op === "delete") { db.tables[name] = rows().filter((r) => !hit.includes(r)); db.writes += hit.length; }
        if (slice) hit = hit.slice(slice[0], slice[1] + 1);
        return Promise.resolve(done(single ? hit[0] ?? null : hit.map((r) => ({ ...r })))).then(f);
      },
    };
    return q;
  }
}
