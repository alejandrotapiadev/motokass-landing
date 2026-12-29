/** Lo común a todas las páginas del panel: sesión, avisos, contadores y formularios (solo servidor). */
import type { AstroGlobal } from "astro";
import { isAdmin } from "../adminSession";
import { madridClock } from "../commerce/delivery";
import { isMissingInDb, type Dashboard } from "../commerce/orders-repo";
import { STORE_CONFIG } from "../commerce/store-config";
import { optionalRpc } from "../db";
import { setFlash, takeFlash, type Flash } from "./flash";

type Page = Pick<AstroGlobal, "cookies" | "url" | "redirect" | "request">;

export interface PanelCounts {
  /** null si falta la base de datos o alguna migración. */
  dashboard: Dashboard | null;
  /** Citas de taller sin confirmar, de hoy en adelante. */
  appointments: number;
}

export interface Panel {
  flash: Flash | null;
  counts: () => Promise<PanelCounts>;
}

export const hasDatabase = (): boolean => Boolean(import.meta.env.SUPABASE_URL && import.meta.env.SUPABASE_SERVICE_ROLE_KEY);

/** Una consulta que falla deja su hueco vacío, pero no tumba la página. */
export async function orNull<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (e) {
    if (!isMissingInDb(e)) console.warn("[panel]", (e as Error).message);
    return null;
  }
}

/** null si tarda demasiado: lo prescindible no hace esperar a la página. */
export const within = <T>(ms: number, work: Promise<T>): Promise<T | null> => Promise.race([work, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

async function pendingAppointments(): Promise<number> {
  if (!hasDatabase()) return 0;
  const { default: supabase } = await import("../supabase");
  const { count } = await supabase.from("citas").select("id", { count: "exact", head: true }).eq("estado", "pendiente").gte("fecha", madridClock().day);
  return count ?? 0;
}

async function loadCounts(): Promise<PanelCounts> {
  const [dashboard, appointments] = await Promise.all([
    optionalRpc<Dashboard>("admin_dashboard", { p_hold_days: STORE_CONFIG.pickup.holdDays }),
    orNull(pendingAppointments),
  ]);
  return { dashboard, appointments: appointments ?? 0 };
}

/** Primera línea de cada página del panel. Si devuelve una respuesta, hay que devolverla tal cual. */
export function openPanel({ cookies, url, redirect, request }: Page): Panel | Response {
  if (!isAdmin(cookies)) return redirect(`/admin?ir=${encodeURIComponent(url.pathname + url.search)}`, 303);
  if (request.method !== "GET") return { flash: null, counts: loadCounts };
  const counts = loadCounts(); // en paralelo con los datos de la página
  return { flash: takeFlash(cookies), counts: () => counts };
}

/** Procesa un formulario del panel: hace la acción, deja el aviso y vuelve a la página. */
export async function runAction({ cookies, url, redirect, request }: Page, action: (form: FormData) => Promise<Flash>, back = url.pathname + url.search): Promise<Response> {
  let result: Flash;
  try {
    result = await action(await request.formData());
  } catch (e) {
    console.error("[panel]", url.pathname, (e as Error).message);
    result = { ok: false, text: isMissingInDb(e) ? "Falta aplicar una migración en la base de datos. Míralo en Ajustes." : "No se ha podido guardar. Prueba otra vez." };
  }
  setFlash(cookies, result);
  return redirect(back, 303);
}

/** Número de página de la dirección (`?pagina=2`). */
export const pageNumber = (url: URL): number => Math.max(1, Math.trunc(Number(url.searchParams.get("pagina"))) || 1);

export const isUuid = (id: string | undefined): id is string => /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id ?? "");
