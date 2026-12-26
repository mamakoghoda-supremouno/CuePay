"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

function handleEditableKeyDown<T extends HTMLInputElement | HTMLTextAreaElement>(
  e: React.KeyboardEvent<T>,
  userOnKeyDown?: React.KeyboardEventHandler<T>
) {
  const key = e.key.toLowerCase();
  const isShortcut = (e.ctrlKey || e.metaKey) && (key === "a" || key === "c" || key === "v" || key === "x" || key === "z");
  const isEditKey = e.key === "Backspace" || e.key === "Delete";

  if (isShortcut || isEditKey) {
    // Allow native browser select-all / copy / paste / backspace strictly inside this input
    e.stopPropagation();
  }

  userOnKeyDown?.(e);
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, onKeyDown, ...props }, ref) => (
    <input
      ref={ref}
      onKeyDown={(e) => handleEditableKeyDown(e, onKeyDown)}
      className={cn(
        "flex h-10 w-full select-text rounded-xl border border-slate-700/90 bg-slate-950/70 px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, onKeyDown, ...props }, ref) => (
    <textarea
      ref={ref}
      onKeyDown={(e) => handleEditableKeyDown(e, onKeyDown)}
      className={cn(
        "flex min-h-[88px] w-full select-text rounded-xl border border-slate-700/90 bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
);
Textarea.displayName = "Textarea";

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        "flex h-10 w-full rounded-xl border border-slate-700/90 bg-slate-950/90 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
);
Select.displayName = "Select";

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("block text-xs font-medium text-slate-300 mb-1.5", className)} {...props} />;
}
