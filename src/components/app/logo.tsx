import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-7", className)} aria-hidden>
      <defs>
        <linearGradient id="oos-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2b2e45" />
          <stop offset="1" stopColor="#0a0b12" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#oos-g)" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="7.5" fill="none" stroke="#fff" strokeOpacity="0.12" />
      <circle cx="16" cy="16" r="7.2" fill="none" stroke="#fff" strokeWidth="2.4" />
      <circle cx="16" cy="16" r="2.4" fill="#8b8cf6" />
    </svg>
  );
}

export function Logo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark />
      {!compact && <span className="text-[15px] font-semibold tracking-[-0.02em]">OwnerOS</span>}
    </span>
  );
}
