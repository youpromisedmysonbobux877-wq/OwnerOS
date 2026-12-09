"use client";
import * as React from "react";
import { AlertDialog as A } from "radix-ui";
import { buttonVariants } from "./button";
import { cn } from "@/lib/utils";

/** Confirmation dialog used before consequential or destructive actions. */
function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel = "Confirm",
  destructive,
  onConfirm,
  open,
  onOpenChange,
}: {
  trigger?: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
}) {
  return (
    <A.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <A.Trigger asChild>{trigger}</A.Trigger>}
      <A.Portal>
        <A.Overlay className="fixed inset-0 z-50 bg-[#04050a]/55 backdrop-blur-[3px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <A.Content className="fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-3 rounded-xl border floating p-6 shadow-2xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]">
          <A.Title className="text-base font-semibold">{title}</A.Title>
          {description && <A.Description className="text-sm text-muted-foreground">{description}</A.Description>}
          <div className="mt-2 flex justify-end gap-2">
            <A.Cancel className={buttonVariants({ variant: "outline", size: "sm" })}>Cancel</A.Cancel>
            <A.Action
              className={cn(buttonVariants({ variant: destructive ? "destructive" : "default", size: "sm" }))}
              onClick={() => void onConfirm()}
            >
              {confirmLabel}
            </A.Action>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}
export { ConfirmDialog };
