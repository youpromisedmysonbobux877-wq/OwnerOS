import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** Blocks loopback, private, link-local, CGNAT and metadata addresses so user-supplied URLs can't reach internal services. */
function isPrivate(ip: string) {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return isPrivate(v.slice(7));
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

async function assertPublic(u: URL) {
  if (!/^https?:$/.test(u.protocol)) throw new Error("Only http and https links can be researched.");
  if (u.username || u.password || (u.port && !["80", "443"].includes(u.port))) throw new Error("That link isn't allowed.");
  const addrs = await lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivate(a.address))) throw new Error("That address isn't publicly reachable.");
}

/** Fetches a public web page as plain text (max ~400 KB read, 10 s, 3 redirects, each hop re-checked). */
export async function fetchPublicText(raw: string): Promise<{ url: string; title: string; text: string }> {
  let url = new URL(raw);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(url);
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "OwnerOS-Research/1.0", Accept: "text/html,text/plain" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { url = new URL(res.headers.get("location")!, url); continue; }
    if (!res.ok) throw new Error(`The page returned ${res.status}.`);
    const reader = res.body?.getReader();
    let html = "";
    if (reader) {
      const dec = new TextDecoder();
      while (html.length < 400_000) { const { done, value } = await reader.read(); if (done) break; html += dec.decode(value, { stream: true }); }
      void reader.cancel().catch(() => {});
    }
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() || url.hostname;
    const text = html
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
      .replace(/\s+/g, " ").trim();
    return { url: url.toString(), title, text: text.slice(0, 15_000) };
  }
  throw new Error("Too many redirects.");
}
