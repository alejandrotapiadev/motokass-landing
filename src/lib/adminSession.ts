/**
 * Sesión del panel: un token con caducidad firmado con ADMIN_PASSWORD
 * (HMAC-SHA256). Cambiar la contraseña cierra todas las sesiones abiertas.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { AstroCookies } from "astro";

const COOKIE = "admin_session";
/** Una jornada entera, con la pausa de mediodía incluida. */
const HOURS = 12;

// Astro puede convertir el valor al inyectarlo: siempre como texto
const adminPassword = (): string => String(import.meta.env.ADMIN_PASSWORD ?? "");

const hmac = (text: string, key: string) => createHmac("sha256", key).update(text).digest("hex");

/** Compara sin que el tiempo de respuesta delate cuántas letras coinciden. */
function sameText(a: string, b: string): boolean {
  const digest = (s: string) => createHmac("sha256", "motokass:comparar").update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}

export function isAdminPassword(value: string, password = adminPassword()): boolean {
  return password.length > 0 && sameText(value, password);
}

export function createAdminToken(now = Date.now(), password = adminPassword()): string {
  const until = String(now + HOURS * 3_600_000);
  return `${until}.${hmac(`motokass-admin-v2:${until}`, password)}`;
}

/** Sin contraseña configurada no hay sesión válida: el panel se queda cerrado. */
export function isAdminToken(token: string | undefined, now = Date.now(), password = adminPassword()): boolean {
  if (!token || !password) return false;
  const [until, signature = ""] = token.split(".");
  return Number(until) > now && sameText(signature, hmac(`motokass-admin-v2:${until}`, password));
}

export const isAdmin = (cookies: AstroCookies): boolean => isAdminToken(cookies.get(COOKIE)?.value);

export function openAdminSession(cookies: AstroCookies): void {
  cookies.set(COOKIE, createAdminToken(), { httpOnly: true, secure: import.meta.env.PROD, sameSite: "lax", maxAge: HOURS * 3600, path: "/admin" });
}

export function closeAdminSession(cookies: AstroCookies): void {
  cookies.delete(COOKIE, { path: "/admin" });
}

/** Página del panel a la que volver tras entrar; cualquier otra cosa lleva a «Hoy». */
export function adminReturnPath(value: string | null | undefined): string {
  return value && /^\/admin\/(?!logout|api\/)[\w\-./?=&%+]*$/.test(value) && !value.includes("//") ? value : "/admin/hoy";
}
