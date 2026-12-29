import { useId } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Clean, minimal CuePay emblem:
 * - Soft, lighter green rounded badge
 * - Crisp calligraphic cursive "C" in deep black (no sphere/ball)
 */
export function CuePayLogoMark({ className = "h-9 w-9" }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  const bgId = `cuepay-bg-${uid}`;

  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0 drop-shadow-sm", className)}
      aria-hidden="true"
    >
      <defs>
        {/* Soft, clean lighter green background gradient */}
        <linearGradient id={bgId} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#bbf7d0" />
          <stop offset="50%" stopColor="#86efac" />
          <stop offset="100%" stopColor="#4ade80" />
        </linearGradient>
      </defs>

      {/* Rounded badge with lighter green fill */}
      <rect x="1.5" y="1.5" width="37" height="37" rx="10" fill={`url(#${bgId})`} />
      <rect
        x="2"
        y="2"
        width="36"
        height="36"
        rx="9.5"
        stroke="#ffffff"
        strokeOpacity="0.38"
        strokeWidth="1"
      />

      {/* Stylish calligraphic cursive "C" centerpiece (tapered ribbon vector path) */}
      <path
        d="M 27.6 14.3 C 28.4 12.1 26.8 9.9 23.8 9.9 C 18.6 9.9 14.2 15.2 13.7 21.8 C 13.3 26.8 16.2 29.8 20.6 29.8 C 24.1 29.8 27.1 27.8 29.3 24.8 C 29.8 24.1 30.8 24.6 30.3 25.5 C 27.8 29.9 23.8 32.4 19.2 32.4 C 12.9 32.4 9.0 27.9 9.5 21.2 C 10.1 13.4 16.2 7.5 23.9 7.5 C 28.5 7.5 31.3 10.3 30.2 14.2 C 29.7 15.8 28.1 16.4 26.8 15.9 C 25.7 15.5 25.4 14.3 26.1 13.5 C 26.6 13.0 27.3 13.4 27.6 14.3 Z"
        fill="#090d16"
      />
    </svg>
  );
}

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
      <CuePayLogoMark className="h-9 w-9" />
      <div className="leading-tight min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-lg font-bold tracking-tight text-white group-hover:text-emerald-300 transition-colors">
            CuePay
          </span>
        </div>
        {subtitle && (
          <span className="block text-[11px] text-slate-400 truncate max-w-[210px] sm:max-w-none">
            {subtitle}
          </span>
        )}
      </div>
    </Link>
  );
}
