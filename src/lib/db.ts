/**
 * Puerta única a las funciones SQL desde el servidor.
 *
 * La web tiene que funcionar aunque una migración aún no se haya aplicado:
 * `optionalRpc` devuelve null si no hay base de datos o si la función no existe.
 */
import { isMissingInDb, supabaseRpc, type RpcCaller } from "./commerce/orders-repo";

let caller: RpcCaller | null = null;

/** null si no hay base de datos configurada (desarrollo sin claves). */
export async function getRpc(): Promise<RpcCaller | null> {
  if (!import.meta.env.SUPABASE_URL || !import.meta.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  if (!caller) {
    const { default: supabase } = await import("./supabase");
    caller = supabaseRpc(supabase);
  }
  return caller;
}

/** Lectura que puede faltar: null si no hay base de datos, falta la función o falla la consulta. */
export async function optionalRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const rpc = await getRpc();
  if (!rpc) return null;
  try {
    return (await rpc(fn, args)) as T;
  } catch (e) {
    if (!isMissingInDb(e)) console.warn(`[bd] ${fn}:`, (e as Error).message);
    return null;
  }
}

/** Datos de demostración: solo en `astro dev` o con EQUIPMENT_USE_MOCK=true (nunca en Production). */
export function mockAllowed(): boolean {
  // Astro convierte "true" en booleano al inyectar la variable: comparar como string.
  return import.meta.env.DEV === true || String(import.meta.env.EQUIPMENT_USE_MOCK) === "true";
}
