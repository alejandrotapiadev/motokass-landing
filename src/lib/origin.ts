/**
 * Protección CSRF: astro.config tiene checkOrigin desactivado, así que las
 * rutas que modifican datos comprueban que la petición sale de la propia web.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set([new URL(request.url).origin]);
  if (import.meta.env.SITE_URL) allowed.add(new URL(import.meta.env.SITE_URL).origin);
  return allowed.has(origin);
}
