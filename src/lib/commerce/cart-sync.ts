/**
 * Pone el carrito al día con lo que hay en la tienda: precio, stock y tallas.
 * Es solo para no dar sorpresas en pantalla; el servidor lo vuelve a comprobar
 * todo antes de cobrar (pricing.ts).
 */
import type { EquipmentProduct } from "../catalog/types";
import { formatPrice } from "../catalog/types";
import { findVariant, variantStock } from "../catalog/equipment-mapper";
import type { CartLine, CartState, NewLine } from "./cart";
import { STORE_CONFIG, type StoreConfig } from "./store-config";

/** Línea del carrito para un producto, con su color y su talla. */
export function lineFor(product: EquipmentProduct, { color, size, quantity = 1 }: { color: string | null; size: string | null; quantity?: number }): NewLine {
  const variant = findVariant(product, color, size);
  return {
    productId: product.id,
    sku: variant?.sku ?? product.sku,
    slug: product.slug,
    url: product.url,
    name: product.name,
    brand: product.brand,
    image: product.colors.find((c) => c.name === color)?.images?.[0] ?? product.images[0] ?? null,
    color,
    size,
    unitPrice: variant?.price ?? product.price ?? 0,
    compareAtPrice: product.compareAtPrice,
    quantity,
    maxQuantity: product.variants.length ? variantStock(product, color, size) : product.stock || null,
    leadDays: product.supplierLeadDays,
  };
}

/** gone: ya no se vende. sold_out: se ha agotado esa talla. */
export type LineProblem = "gone" | "sold_out";

export interface CartSync {
  lines: CartLine[];
  changed: boolean;
  problems: Record<string, LineProblem>;
  /** Avisos por línea: cambio de precio o de cantidad. */
  notes: Record<string, string>;
}

export function syncCart(state: Pick<CartState, "lines">, products: EquipmentProduct[], config: StoreConfig = STORE_CONFIG): CartSync {
  const problems: CartSync["problems"] = {};
  const notes: CartSync["notes"] = {};
  const lines = state.lines.map((l) => {
    const p = products.find((x) => x.id === l.productId);
    const v = p ? findVariant(p, l.color, l.size) : undefined;
    if (!p || (p.variants.length > 0 && !v)) {
      problems[l.lineId] = "gone";
      return l;
    }
    const stock = v ? v.stock : p.stock;
    const unitPrice = v?.price ?? p.price ?? l.unitPrice;
    const fresh = { ...l, sku: v?.sku ?? p.sku, name: p.name, brand: p.brand, url: p.url, unitPrice, compareAtPrice: p.compareAtPrice, maxQuantity: stock, leadDays: p.supplierLeadDays };
    if (stock <= 0) {
      problems[l.lineId] = "sold_out";
      return fresh;
    }
    const quantity = Math.min(l.quantity, stock, config.maxQuantityPerLine);
    if (quantity < l.quantity) notes[l.lineId] = `Solo ${stock === 1 ? "queda 1" : `quedan ${stock}`}: hemos ajustado la cantidad.`;
    else if (unitPrice !== l.unitPrice) notes[l.lineId] = `${unitPrice < l.unitPrice ? "Ha bajado de precio" : "Ha cambiado de precio"}: antes ${formatPrice(l.unitPrice)}.`;
    return { ...fresh, quantity };
  });
  const same = (a: CartLine, b: CartLine) => (Object.keys(b) as (keyof CartLine)[]).every((k) => a[k] === b[k]);
  return { lines, changed: lines.some((l, i) => !same(state.lines[i], l)), problems, notes };
}

/** El artículo que más tarda manda en la fecha de todo el pedido. */
export const leadDaysOf = (lines: Pick<CartLine, "leadDays">[]): number => Math.max(0, ...lines.map((l) => l.leadDays ?? 0));

/** IVA incluido en un importe, para enseñarlo desglosado. */
export function includedTax(amount: number, config: StoreConfig = STORE_CONFIG): number | null {
  const { rate, pricesIncludeTax } = config.tax;
  return rate != null && pricesIncludeTax ? Math.round((amount - amount / (1 + rate)) * 100) / 100 : null;
}
