/**
 * «Te lo mandamos por email» (solo servidor). Se guarda lo mínimo: qué, talla
 * y cantidad. Los precios se leen siempre de la tienda al abrirlo.
 */
import { z } from "astro/zod";
import { getProductsByIds } from "../catalog/equipment";
import { findVariant } from "../catalog/equipment-mapper";
import { optionalRpc } from "../db";
import { emailField } from "../forms";
import type { NewLine } from "./cart";
import { lineFor } from "./cart-sync";
import { isUuid } from "./pricing";

const itemSchema = z.object({
  productId: z.string().max(64),
  color: z.string().max(60).nullable(),
  size: z.string().max(20).nullable(),
  quantity: z.number().int().min(1).max(99),
});
export type SavedItem = z.output<typeof itemSchema>;

export const saveCartSchema = z.object({
  email: emailField,
  items: z.array(itemSchema).min(1, "El carrito está vacío.").max(50),
  remind: z.boolean().default(false),
});

/** Líneas con el precio de ahora. Lo que ya no se vende se queda fuera. */
export async function linesOf(items: SavedItem[]): Promise<NewLine[]> {
  const products = await getProductsByIds(items.map((i) => i.productId));
  return items.flatMap((i) => {
    const p = products.find((x) => x.id === i.productId);
    return p && (!p.variants.length || findVariant(p, i.color, i.size)) ? [lineFor(p, i)] : [];
  });
}

export async function openSavedCart(id: string | null): Promise<NewLine[]> {
  if (!id || !isUuid(id)) return [];
  return linesOf((await optionalRpc<SavedItem[]>("get_saved_cart", { p_id: id })) ?? []);
}

export const savedCartUrl = (id: string, siteUrl: string): string => `${siteUrl}/carrito?g=${id}`;
