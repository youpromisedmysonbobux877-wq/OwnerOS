"use client";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let cancelActive: (() => void) | null = null;
// Module-level so the pull still runs when the clicked instance unmounts (e.g. the mobile sheet closing);
// any mounted brand link picks it up once the route changes.
let pendingHref: string | null = null;

/**
 * Returns the window to the top with a gentle "pulled back" feel: the scroll eases in and out while the content
 * trails a few pixels behind and settles, without overshoot or bounce. Any wheel, touch or key input cancels it.
 */
export function dragScrollToTop(target?: HTMLElement | null) {
  cancelActive?.();
  const from = window.scrollY;
  const reset = () => { if (target) { target.style.transform = ""; target.style.willChange = ""; } };
  if (from <= 1) return;
  if (reducedMotion()) { window.scrollTo({ top: 0, behavior: "instant" }); return; }

  const duration = Math.min(900, Math.max(420, 360 + from * 0.18));
  const lag = Math.min(14, 4 + from / 160); // px the content trails behind, at most 14
  const start = performance.now();
  let raf = 0;
  const stop = () => { cancelAnimationFrame(raf); reset(); cancelActive = null; for (const e of ["wheel", "touchstart", "keydown"]) window.removeEventListener(e, stop); };
  cancelActive = stop;
  for (const e of ["wheel", "touchstart", "keydown"]) window.addEventListener(e, stop, { passive: true, once: true });
  if (target) target.style.willChange = "transform";

  const step = (now: number) => {
    const t = Math.min(1, (now - start) / duration);
    // "instant": the page sets scroll-behavior: smooth, which would otherwise animate every frame against this one.
    window.scrollTo({ top: Math.round(from * (1 - easeInOutCubic(t))), behavior: "instant" });
    // Content lags behind the pull, peaking mid-way and easing back to rest exactly at the end.
    if (target) target.style.transform = `translate3d(0, ${(Math.sin(Math.PI * t) * lag).toFixed(2)}px, 0)`;
    if (t < 1) raf = requestAnimationFrame(step);
    else stop();
  };
  raf = requestAnimationFrame(step);
}

/**
 * The OwnerOS brand as a link home. Already home: smooth drag back to the top. Elsewhere: client-side navigation home
 * (no reload), keeping the scroll position for a moment, then the same pull back to the top once the page is in.
 */
export function BrandHomeLink({ href, children, className, onNavigate, "aria-label": ariaLabel }: { href: string; children: React.ReactNode; className?: string; onNavigate?: () => void; "aria-label"?: string }) {
  const pathname = usePathname();
  const router = useRouter();
  React.useEffect(() => {
    if (pendingHref !== pathname) return;
    pendingHref = null;
    requestAnimationFrame(() => dragScrollToTop(document.querySelector<HTMLElement>("[data-brand-scroll-target]")));
  }, [pathname]);

  return (
    <Link
      href={href}
      scroll={false}
      aria-label={ariaLabel ?? "OwnerOS home"}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; // new tab etc. behave normally
        e.preventDefault();
        onNavigate?.();
        if (pathname === href) { dragScrollToTop(document.querySelector<HTMLElement>("[data-brand-scroll-target]")); return; }
        pendingHref = href;
        router.push(href, { scroll: false });
      }}
    >
      {children}
    </Link>
  );
}
