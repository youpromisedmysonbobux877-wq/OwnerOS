"use client";
import * as React from "react";

/**
 * Purely visual layers mounted once at the root:
 *  - AmbientField: the fixed gradient field behind every page.
 *  - CursorSpotlight: a soft light that follows fine pointers.
 *  - useMagneticButtons: delegated pointer listener that nudges the hovered button toward the cursor.
 * None of these intercept events (pointer-events: none / passive listeners) or touch app state.
 */

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function hasFinePointer() {
  return typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

export function AmbientField() {
  return <div aria-hidden className="ambient-field" />;
}

export function CursorSpotlight() {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || prefersReducedMotion() || !hasFinePointer()) return;
    let frame = 0;
    let x = 0;
    let y = 0;
    const paint = () => {
      frame = 0;
      el.style.setProperty("--sx", `${x}px`);
      el.style.setProperty("--sy", `${y}px`);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      x = e.clientX;
      y = e.clientY;
      if (el.dataset.active !== "true") el.dataset.active = "true";
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onLeave = () => {
      el.dataset.active = "false";
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return <div ref={ref} aria-hidden className="cursor-spotlight" data-active="false" />;
}

const MAGNET_SELECTOR = '[data-slot="button"]:not([disabled]):not([data-no-magnet])';
// Pull strength as a fraction of the cursor's offset from the button's center, and the hard cap in px.
const STRENGTH = 0.18;
const MAX_SHIFT = 4;

export function MagneticButtons() {
  React.useEffect(() => {
    if (prefersReducedMotion() || !hasFinePointer()) return;
    let current: HTMLElement | null = null;
    let frame = 0;
    let lastEvent: PointerEvent | null = null;

    const release = (el: HTMLElement | null) => {
      if (!el) return;
      el.style.removeProperty("--mx");
      el.style.removeProperty("--my");
      el.removeAttribute("data-magnet-active");
    };

    const paint = () => {
      frame = 0;
      const e = lastEvent;
      if (!e) return;
      const target = (e.target as Element | null)?.closest?.(MAGNET_SELECTOR) as HTMLElement | null;
      // Skip buttons inside menus and dense lists, where movement would feel jittery.
      const eligible = target && !target.closest('[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]') ? target : null;
      if (eligible !== current) {
        release(current);
        current = eligible;
        if (current) {
          current.setAttribute("data-magnetic", "");
          current.setAttribute("data-magnet-active", "");
        }
      }
      if (!current) return;
      const r = current.getBoundingClientRect();
      // Smaller buttons move less so icon buttons stay steady.
      const scale = Math.min(1, Math.max(0.35, r.width / 140));
      const dx = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, (e.clientX - (r.left + r.width / 2)) * STRENGTH * scale));
      const dy = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, (e.clientY - (r.top + r.height / 2)) * STRENGTH * scale));
      current.style.setProperty("--mx", `${dx.toFixed(2)}px`);
      current.style.setProperty("--my", `${dy.toFixed(2)}px`);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      lastEvent = e;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onLeaveDoc = () => {
      release(current);
      current = null;
    };
    const onDown = () => {
      // Settle the button under the cursor while it is pressed so clicks land exactly.
      if (current) {
        current.style.setProperty("--mx", "0px");
        current.style.setProperty("--my", "0px");
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeaveDoc);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.documentElement.removeEventListener("pointerleave", onLeaveDoc);
      if (frame) cancelAnimationFrame(frame);
      release(current);
    };
  }, []);
  return null;
}
