/** Buscar por código de barras y mover unidades (solo servidor). */
import type { RpcCaller } from "../commerce/orders-repo";

export interface StockMatch {
  productId: string;
  variantId: string | null;
  name: string;
  brand: string;
  image: string | null;
  color: string | null;
  size: string | null;
  sku: string | null;
  ean: string | null;
  /** Unidades a la venta. */
  stock: number;
  /** Vendidas que todavía están en la tienda. */
  reserved: number;
  active: boolean;
}

type Json = Record<string, any>;

export const mapMatch = (m: Json): StockMatch => ({
  productId: m.product_id, variantId: m.variant_id ?? null, name: m.name, brand: m.brand, image: m.image ?? null, color: m.color ?? null, size: m.size ?? null,
  sku: m.sku ?? null, ean: m.ean ?? null, stock: Number(m.stock), reserved: Number(m.reserved ?? 0), active: Boolean(m.active),
});

export async function findByCode(rpc: RpcCaller, code: string): Promise<StockMatch[]> {
  return (((await rpc("admin_find_by_code", { p_code: code })) as Json[] | null) ?? []).map(mapMatch);
}

/** Todas las tallas de los productos que encajan con un nombre. */
export async function findByName(rpc: RpcCaller, text: string, limit = 8): Promise<StockMatch[]> {
  const r = (await rpc("admin_list_products", { p_filter: "all", p_query: text, p_limit: limit, p_offset: 0 })) as Json;
  return ((r.products ?? []) as Json[]).flatMap((p) => {
    const base = { product_id: p.id, name: p.name, brand: p.brand, image: p.images?.[0], active: p.active };
    const variants = (p.variants ?? []) as Json[];
    return variants.length
      ? variants.map((v) => mapMatch({ ...base, ...v, variant_id: v.id, product_id: p.id, active: p.active }))
      : [mapMatch({ ...base, sku: p.sku, ean: p.ean, stock: p.stock, reserved: p.reserved })];
  });
}

export const STOCK_REASONS = { venta_tienda: "Venta en tienda", entrada: "Entrada de proveedor", recuento: "Recuento", merma: "Merma o rotura", ajuste: "Ajuste", alta: "Alta", devolucion: "Devolución", cambio: "Cambio" } as const;
export type StockReason = keyof typeof STOCK_REASONS;
