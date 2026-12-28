/** Búsquedas sin resultado (solo servidor): tabla search_misses. */
import { normalize } from "./search";
import { optionalRpc } from "../db";

/** Texto que merece guardarse: corto, con letras y sin datos personales evidentes. */
export function cleanMiss(q: string): string | null {
  if (/@/.test(q) || /\d{6,}/.test(q)) return null;
  const t = normalize(q).slice(0, 60);
  return /[a-z]{2,}/.test(t) ? t : null;
}

export async function logSearchMiss(q: string): Promise<void> {
  const term = cleanMiss(q);
  if (term) await optionalRpc("log_search_miss", { p_term: term });
}
