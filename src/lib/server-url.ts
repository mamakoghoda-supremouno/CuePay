import os from "node:os";

function isLoopbackUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0";
  } catch {
    return false;
  }
}

export function detectLocalLanIpv4(): string | null {
  try {
    const nets = os.networkInterfaces();
    const candidates: string[] = [];
    for (const [name, list] of Object.entries(nets)) {
      if (!list) continue;
      for (const info of list) {
        if (info.family === "IPv4" && !info.internal && info.address) {
          if (/wi-?fi|wlan|ethernet/i.test(name)) {
            candidates.unshift(info.address);
          } else {
            candidates.push(info.address);
          }
        }
      }
    }
    return candidates[0] || null;
  } catch {
    return null;
  }
}

/**
 * Server-side resolver for the public base URL used for table QRs and approval links.
 * Strictly reads NEXT_PUBLIC_BASE_URL (or Netlify's URL/DEPLOY_PRIME_URL in cloud deployments),
 * and falls back to dynamically detected LAN IPv4 during local dev — zero hardcoded IPs or localhost.
 */
export function getServerAppBaseUrl(): string {
  const configured = (
    process.env.NEXT_PUBLIC_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.URL ||
    process.env.DEPLOY_PRIME_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");

  if (configured && !isLoopbackUrl(configured)) {
    return configured;
  }

  const lanIp = detectLocalLanIpv4();
  const port = process.env.PORT || "3000";
  if (lanIp) {
    return `http://${lanIp}:${port}`;
  }

  return configured;
}
