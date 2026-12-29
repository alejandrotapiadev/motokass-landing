/**
 * Lo que solo sabe la tienda de cada moto: cuántas hay para ver en Ávila y su
 * precio, si lo ha puesto en el panel (solo servidor).
 *
 * Se escribe encima del catálogo de los fabricantes, así que las listas, la
 * ficha y el buscador lo ven sin cambiar nada. Sin base de datos o sin la
 * migración 20261230 todo sigue como en los JSON.
 */
import { optionalRpc } from "../db";
import { getAllMotorcycles } from "./motorcycles";

export interface MotorcycleListing {
  slug: string;
  in_store: number;
  /** Unidades sin reservar. */
  free: number;
  price: number | null;
}

const TTL_MS = 60_000;
/** Precio del JSON: vuelve si el panel borra el suyo. */
const listPrice = new Map(getAllMotorcycles().map((m) => [m.slug, m.price]));
let loadedAt = 0;
let loading: Promise<void> | null = null;

export const catalogPrice = (slug: string): number | null => listPrice.get(slug) ?? null;

async function load(): Promise<void> {
  const rows = await optionalRpc<MotorcycleListing[]>("list_motorcycle_listings");
  loadedAt = Date.now();
  if (!rows) return;
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  for (const m of getAllMotorcycles()) {
    const l = bySlug.get(m.slug);
    m.inStore = l?.free ?? 0;
    m.price = l?.price != null ? Number(l.price) : catalogPrice(m.slug);
  }
}

/** Llamar antes de enseñar motos. Un minuto de caché por instancia; `force` tras guardar o reservar. */
export async function refreshMotorcycles(force = false): Promise<void> {
  if (!force && Date.now() - loadedAt < TTL_MS) return;
  loading ??= load().finally(() => { loading = null; });
  await loading;
}
