"use client";
import Link from "next/link";
import { Logo } from "./logo";

export function AuthCard({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="relative flex min-h-svh flex-col items-center justify-center px-4 py-12">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-96 bg-[radial-gradient(50%_60%_at_50%_0%,color-mix(in_oklab,var(--brand)_12%,transparent),transparent)]" />
      <Link href="/" className="relative mb-8"><Logo /></Link>
      <div className="relative w-full max-w-sm rounded-2xl border bg-card p-7 shadow-xl shadow-black/[0.03]">
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {footer && <div className="relative mt-5 text-sm text-muted-foreground">{footer}</div>}
    </div>
  );
}
