/**
 * Acceso del cliente a «Mi pedido» sin crear una cuenta (solo servidor).
 *
 *  - Enlace firmado en los emails: /mi-pedido?pedido=<id>&clave=<firma>
 *  - Número de pedido + email en el formulario
 *  - Al volver de pagar (token de la página de confirmación)
 *
 * Los tres acaban igual: una cookie firmada, solo para ese pedido y para dos
 * horas, que no se puede leer desde JavaScript. Así la dirección del navegador
 * queda limpia y las subpáginas (cambios, factura, opinión) no llevan claves.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { AstroCookies } from "astro";
import { isUuid } from "./pricing";

const COOKIE = "mk_pedido";
const HOURS = 2;

export const sign = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex").slice(0, 48);

/** Compara dos firmas sin dar pistas por el tiempo que tarda. */
export function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Clave propia o, si no se ha configurado, una derivada de la de Supabase. */
export function orderSecret(env = import.meta.env as { ORDER_LINK_SECRET?: string; SUPABASE_SERVICE_ROLE_KEY?: string }): string | null {
  if (env.ORDER_LINK_SECRET) return env.ORDER_LINK_SECRET;
  return env.SUPABASE_SERVICE_ROLE_KEY ? sign(env.SUPABASE_SERVICE_ROLE_KEY, "motokass:enlaces-de-pedido") : null;
}

/* ── Enlace del email ── */

export function orderLink(orderId: string, siteUrl: string, secret: string | null, path = "/mi-pedido"): string {
  const base = `${siteUrl.replace(/\/$/, "")}/mi-pedido`;
  if (!secret) return base;
  const next = path === "/mi-pedido" ? "" : `&ir=${encodeURIComponent(path.replace("/mi-pedido/", ""))}`;
  return `${base}?pedido=${orderId}&clave=${sign(secret, `link:${orderId}`)}${next}`;
}

export const linkIsValid = (orderId: string, key: string, secret: string | null): boolean =>
  Boolean(secret) && isUuid(orderId) && same(sign(secret!, `link:${orderId}`), key);

/* ── Sesión de dos horas ── */

export function sessionValue(orderId: string, secret: string, now = Date.now()): string {
  const until = now + HOURS * 3_600_000;
  return `${orderId}.${until}.${sign(secret, `session:${orderId}:${until}`)}`;
}

export function readSession(value: string | undefined, secret: string | null, now = Date.now()): string | null {
  const [orderId, until, key] = (value ?? "").split(".");
  if (!secret || !orderId || !until || !key || !isUuid(orderId) || !(Number(until) > now)) return null;
  return same(sign(secret, `session:${orderId}:${until}`), key) ? orderId : null;
}

export function openOrder(cookies: AstroCookies, orderId: string, secret = orderSecret()): void {
  if (!secret) return;
  cookies.set(COOKIE, sessionValue(orderId, secret), { httpOnly: true, sameSite: "lax", secure: import.meta.env.PROD, path: "/", maxAge: HOURS * 3600 });
}

/** Id del pedido que el cliente tiene abierto, o null. */
export function currentOrder(cookies: AstroCookies, secret = orderSecret()): string | null {
  return readSession(cookies.get(COOKIE)?.value, secret);
}

export function closeOrder(cookies: AstroCookies): void {
  cookies.delete(COOKIE, { path: "/" });
}

/** Subpáginas a las que puede llevar un enlace de email. */
export const ORDER_PAGES = ["cambios", "opinion", "direccion"] as const;
