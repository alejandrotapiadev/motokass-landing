export const prerender = false;
import type { APIRoute } from "astro";
import { isRateLimited, getClientIp } from "@/lib/rateLimit";
import { isSameOrigin, json, readJson } from "@/lib/commerce/server";
import { logSearchMiss } from "@/lib/catalog/search-misses";

/**
 * Apunta una búsqueda sin resultados para saber qué pide la gente y no
 * tenemos. Solo el texto: sin IP, cookies ni nada que identifique a nadie.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!isSameOrigin(request)) return json({ error: "Petición no válida." }, 403);
  if (isRateLimited(`busqueda:${getClientIp(request)}`, { max: 20, windowMs: 10 * 60_000 })) return json({ ok: true });
  try {
    const { q } = (await readJson(request, 1000)) as { q?: unknown };
    if (typeof q === "string") await logSearchMiss(q);
  } catch {
    /* no es importante para el visitante */
  }
  return json({ ok: true });
};
