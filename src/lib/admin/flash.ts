/** Mensaje que sobrevive a la redirección tras guardar («Pedido enviado») y se enseña una sola vez. */
import type { AstroCookies } from "astro";

const COOKIE = "admin_aviso";

export interface Flash {
  ok: boolean;
  text: string;
}

export function setFlash(cookies: AstroCookies, flash: Flash): void {
  cookies.set(COOKIE, JSON.stringify({ ok: flash.ok, text: flash.text.slice(0, 600) }), { httpOnly: true, secure: import.meta.env.PROD, sameSite: "lax", maxAge: 60, path: "/admin" });
}

export function takeFlash(cookies: AstroCookies): Flash | null {
  const raw = cookies.get(COOKIE)?.value;
  if (!raw) return null;
  cookies.delete(COOKIE, { path: "/admin" });
  try {
    const f = JSON.parse(raw) as Flash;
    return typeof f.text === "string" ? { ok: Boolean(f.ok), text: f.text } : null;
  } catch {
    return null;
  }
}
