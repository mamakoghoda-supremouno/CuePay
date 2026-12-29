import { useId } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export function CuePayLogoMark({ className = "h-9 w-9" }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  const bgId = `cuepay-bg-${uid}`;
  const ballId = `cuepay-ball-${uid}`;
  const shadowId = `cuepay-shadow-${uid}`;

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

        {/* Glossy snooker-ball red radial gradient */}
        <radialGradient id={ballId} cx="35%" cy="30%" r="68%" fx="32%" fy="26%">
          <stop offset="0%" stopColor="#ff8585" />
          <stop offset="28%" stopColor="#ef233c" />
          <stop offset="70%" stopColor="#b91c1c" />
          <stop offset="100%" stopColor="#6b0f1a" />
        </radialGradient>

        {/* Subtle drop shadow under the red sphere */}
        <filter id={shadowId} x="18" y="2" width="20" height="20" filterUnits="userSpaceOnUse">
          <feDropShadow dx="0" dy="1" stdDeviation="1" floodColor="#090d16" floodOpacity="0.28" />
        </filter>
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
        strokeOpacity="0.35"
        strokeWidth="1"
      />

      {/* Crisp black geometric C glyph */}
      <path
        d="M 27.6 13.8 A 10.4 10.4 0 1 0 27.8 27.8"
        stroke="#090d16"
        strokeWidth="4.6"
        strokeLinecap="round"
        fill="none"
      />

      {/* Glossy red snooker-ball sphere at the top */}
      <g filter={`url(#${shadowId})`}>
        <circle
          cx="28.2"
          cy="11.8"
          r="5.2"
          fill={`url(#${ballId})`}
          stroke="#090d16"
          strokeWidth="1.25"
        />
        {/* Crisp specular highlight */}
        <ellipse
          cx="26.4"
          cy="9.8"
          rx="1.85"
          ry="1.15"
          transform="rotate(-28 26.4 9.8)"
          fill="#ffffff"
          fillOpacity="0.78"
        />
        {/* Subtle secondary rim glint */}
        <circle cx="30.2" cy="14.2" r="0.7" fill="#fecaca" fillOpacity="0.45" />
      </g>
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
