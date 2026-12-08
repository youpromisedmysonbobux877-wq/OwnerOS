import * as React from "react";
import { cn, initials } from "@/lib/utils";

const tones = [
  "bg-[#e8eefb] text-[#1b4f9c] dark:bg-[#17233a] dark:text-[#8fb6f0]",
  "bg-[#fdeee4] text-[#9a3f10] dark:bg-[#2d1c12] dark:text-[#f0a57a]",
  "bg-[#e2f6f0] text-[#0b6b55] dark:bg-[#0f2620] dark:text-[#6fd4b8]",
  "bg-[#f1ecfd] text-[#4b34b0] dark:bg-[#211a36] dark:text-[#b4a6f3]",
  "bg-[#fcebf2] text-[#9b2d5b] dark:bg-[#2c1520] dark:text-[#ee9cc0]",
];

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function Avatar({
  name,
  src,
  className,
  size = 32,
}: {
  name: string;
  src?: string | null;
  className?: string;
  size?: number;
}) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-medium select-none ring-1 ring-border",
        !src && tones[hash(name) % tones.length],
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.36) }}
      aria-label={name}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={name} className="size-full object-cover" />
      ) : (
        initials(name)
      )}
    </span>
  );
}
export { Avatar };
