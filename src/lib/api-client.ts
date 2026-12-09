"use client";
import * as React from "react";
import { useSession } from "./session";

export interface ApiResult<T = Record<string, unknown>> { ok: boolean; status: number; body: T & { error?: string; missing?: string[] } }

/** Authenticated calls to OwnerOS server routes: bearer token + active business. Never carries provider secrets back. */
export function useApi() {
  const { accessToken, business } = useSession();
  const businessId = business?.id;
  return React.useCallback(async <T = Record<string, unknown>,>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<ApiResult<T>> => {
    const token = await accessToken();
    try {
      const res = await fetch(path, {
        method: init.method ?? (init.body ? "POST" : "GET"),
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), "X-Business-Id": businessId ?? "" },
        body: init.body ? JSON.stringify({ businessId, ...(init.body as object) }) : undefined,
        signal: init.signal,
      });
      const body = (await res.json().catch(() => ({}))) as ApiResult<T>["body"];
      return { ok: res.ok, status: res.status, body };
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      return { ok: false, status: 0, body: { error: "Couldn't reach OwnerOS. Check your connection." } as ApiResult<T>["body"] };
    }
  }, [accessToken, businessId]);
}
