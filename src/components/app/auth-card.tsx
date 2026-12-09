"use client";
import Link from "next/link";
import { Logo } from "./logo";

export function AuthCard({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="relative flex min-h-svh flex-col items-center justify-center px-4 py-12">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[480px] bg-[radial-gradient(50%_60%_at_50%_0%,color-mix(in_oklab,var(--brand)_18%,transparent),transparent_70%)]" />
      <Link href="/" className="relative mb-8 animate-page-in"><Logo /></Link>
      <div className="surface glass relative w-full max-w-sm animate-rise rounded-2xl border p-7">
        <span aria-hidden className="pointer-events-none absolute inset-x-10 -top-px h-px bg-[linear-gradient(90deg,transparent,color-mix(in_oklab,var(--brand)_80%,transparent),transparent)]" />
        <h1 className="text-[19px] font-semibold tracking-[-0.02em]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {footer && <div className="relative mt-5 text-sm text-muted-foreground">{footer}</div>}
    </div>
  );
}
