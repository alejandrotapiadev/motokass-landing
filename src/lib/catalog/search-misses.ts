/** Búsquedas sin resultado (solo servidor): tabla search_misses. */
import { normalize } from "./search";

/** Texto que merece guardarse: corto, con letras y sin datos personales evidentes. */
export function cleanMiss(q: string): string | null {
  if (/@/.test(q) || /\d{6,}/.test(q)) return null;
  const t = normalize(q).slice(0, 60);
  return /[a-z]{2,}/.test(t) ? t : null;
}

export async function logSearchMiss(q: string): Promise<void> {
  const term = cleanMiss(q);
  if (!term || !import.meta.env.SUPABASE_URL) return;
  const { default: supabase } = await import("../supabase");
  const { error } = await supabase.rpc("log_search_miss", { p_term: term });
  // La función no existe hasta aplicar la migración 20261228: no es un error para nadie.
  if (error && !/log_search_miss/.test(error.message)) console.warn("[search] no se pudo guardar la búsqueda", error.message);
}
