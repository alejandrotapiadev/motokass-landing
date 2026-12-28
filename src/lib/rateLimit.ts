// Rate limiter en memoria por IP. Válido para instancias serverless de Vercel
// (cada función tiene su propio proceso; suficiente para frenar abusos básicos).

interface Bucket {
  count:     number;
  resetAt:   number;
}

const store = new Map<string, Bucket>();

interface RateLimitOptions {
  /** Máximo de peticiones permitidas en la ventana */
  max:        number;
  /** Duración de la ventana en milisegundos */
  windowMs:   number;
}

/**
 * Devuelve `true` si la clave ha superado el límite, `false` si puede continuar.
 * La clave empieza por el nombre del formulario (`contacto:1.2.3.4`): con la IP
 * sola compartirían contador y usar uno bloquearía los demás.
 */
export function isRateLimited(clave: string, opts: RateLimitOptions): boolean {
  const now = Date.now();
  const bucket = store.get(clave);

  if (!bucket || now > bucket.resetAt) {
    store.set(clave, { count: 1, resetAt: now + opts.windowMs });
    return false;
  }

  bucket.count += 1;
  if (bucket.count > opts.max) return true;

  return false;
}

/** Olvida los intentos de una clave, p. ej. tras un acceso correcto. */
export function resetRateLimit(clave: string): void {
  store.delete(clave);
}

/** Extrae la IP real teniendo en cuenta los headers de Vercel/proxies */
export function getClientIp(request: Request): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request.headers.get("x-real-ip") ??
    "unknown"
  );
}
