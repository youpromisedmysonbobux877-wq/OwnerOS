"use client";
import * as React from "react";
import { toast } from "sonner";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function useSubmit<T>(fn: (v: T) => Promise<void>, success?: string) {
  const [pending, setPending] = React.useState(false);
  const run = async (v: T) => {
    setPending(true);
    try {
      await fn(v);
      if (success) toast.success(success);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong");
      return false;
    } finally {
      setPending(false);
    }
  };
  return { pending, run };
}

export function SimpleSelect({
  value,
  onChange,
  options,
  placeholder,
  className,
  allowNone,
}: {
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  className?: string;
  allowNone?: string;
}) {
  return (
    <Select value={value ?? (allowNone ? "__none" : undefined)} onValueChange={(v) => onChange(v === "__none" ? null : v)}>
      <SelectTrigger className={className}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {allowNone && <SelectItem value="__none">{allowNone}</SelectItem>}
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export const num = (v: string) => (v === "" ? null : Number(v));
