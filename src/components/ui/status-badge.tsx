import { cn } from "@/lib/utils";

const STATUS_STYLES: Record<string, string> = {
  available: "bg-emerald-500/15 text-emerald-300 border-emerald-500/35",
  active: "bg-sky-500/15 text-sky-300 border-sky-500/40",
  awaiting_payment: "bg-amber-500/20 text-amber-300 border-amber-500/45",
  paid: "bg-emerald-500/15 text-emerald-300 border-emerald-500/35",
  expired: "bg-rose-500/20 text-rose-300 border-rose-500/45",
  suspended: "bg-rose-500/20 text-rose-300 border-rose-500/45",
};

const LABELS: Record<string, string> = {
  available: "Available",
  active: "Active (Ticking)",
  awaiting_payment: "Awaiting Payment (Queued)",
  paid: "Paid",
};

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string;
  label?: string;
  className?: string;
}) {
  const key = status.toLowerCase();
  const style = STATUS_STYLES[key] || "bg-slate-800 text-slate-300 border-slate-700";
  const text = label || LABELS[key] || status.replace(/_/g, " ");

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-tight",
        style,
        className
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full bg-current",
          key === "active" || key === "awaiting_payment" ? "animate-pulse" : ""
        )}
      />
      {text}
    </span>
  );
}
