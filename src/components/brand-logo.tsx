import Link from "next/link";
import { cn } from "@/lib/utils";

export function BrandLogo({
  href = "/",
  subtitle = "All-purpose app for snooker and pool houses",
  className,
}: {
  href?: string;
  subtitle?: string;
  className?: string;
}) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2.5 group min-w-0", className)}>
      <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-emerald-600 text-slate-950 shadow-lg shadow-emerald-500/20">
        <span className="text-base font-black tracking-tighter">C</span>
        <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-slate-950 bg-white" />
      </div>
      <div className="leading-tight min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-lg font-bold tracking-tight text-white group-hover:text-emerald-300 transition-colors">
            CuePay
          </span>
        </div>
        {subtitle && <span className="block text-[11px] text-slate-400 truncate max-w-[210px] sm:max-w-none">{subtitle}</span>}
      </div>
    </Link>
  );
}
